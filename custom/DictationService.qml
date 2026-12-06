import QtQuick
import Quickshell
import Quickshell.Io
import "Dictation.js" as Dictation

// Local dictation: microphone -> Parakeet (warm omacast-transcribe --daemon)
// -> the focused window or the clipboard. Dictation.js holds the state
// machine; this file runs its effects as processes.
//
// The daemon starts with the first dictation, so the model loads while the
// user is still speaking, and leaves on its own after idleReleaseSec without
// a request: unused dictation costs no memory.
Scope {
  id: service

  // Settings, bound by the owner.
  property bool enabled: true
  property string destination: "paste" // paste | copy | both
  property bool playsSounds: false
  property int idleReleaseSec: 300
  property int maxSec: 300
  property string micTarget: "" // PipeWire source name or serial; empty is the default source
  // function(md5): called before a clipboard write that is not a copy by the
  // user. ClipboardWatcher hashes with md5, so this is the hash it will see.
  property var suppressClipboardHash: null

  property string state: "idle"
  property var levels: Dictation.silentLevels()
  property string lastError: ""
  property string lastText: ""
  property bool available: false
  property bool probed: false
  property string modelLabel: ""
  readonly property bool active: service.state !== "idle"
  readonly property bool daemonWarm: daemon.ready

  // The transcript is about to sit on the clipboard only until the paste is
  // done (destination "paste"), or the earlier clipboard is about to return.
  signal willWriteTempClipboard(string hash)
  signal delivered(string text)
  signal failed(string message)
  signal notice(string message)

  readonly property string binDir: decodeURIComponent(Qt.resolvedUrl("../bin").toString().replace(/^file:\/\//, ""))
  readonly property string transcribeBin: service.binDir + "/omacast-transcribe"
  readonly property string runtimeDir: (Quickshell.env("XDG_RUNTIME_DIR") || (Quickshell.env("HOME") + "/.cache")) + "/omacast"
  // Keeps a daemon answer or a WAV of an earlier plugin instance apart from ours.
  readonly property string instanceToken: Date.now().toString(36)

  property var _machine: Dictation.initial()
  property var _capture: null
  property var _oneShot: null
  // The request the transcriber owes an answer to: { id, sessionId, path, sent }.
  property var _pending: null

  function toggle() { return service._user("toggle") }
  function start() { return service._user("start", { mode: "toggle" }) }
  function press() { return service._user("press") }
  function stop() { return service._send("stop") }
  function release() { return service._send("release") }
  function cancel() { return service._send("cancel") }

  function probe() {
    if (probeProc.running) return false
    probeProc.running = true
    return true
  }

  // An event that may begin a session.
  function _user(event, payload) {
    if (service.state !== "idle") return service._send(event, payload)
    if (!service.enabled) return false
    if (service.probed && !service.available) {
      // Look again, so an install made after the shell started is picked up.
      service.probe()
      service._fail("Local speech-to-text is not installed")
      return false
    }
    return service._send(event, payload)
  }

  function _send(event, payload) {
    var r = Dictation.transition(service._machine, event, payload || {})
    service._machine = r.machine
    if (service.state !== r.machine.state) {
      service.state = r.machine.state
      if (service.state !== "listening") service.levels = Dictation.silentLevels()
      if (service.state !== "starting") startTimer.stop()
      // Covers the capture's last second as well as the transcription itself.
      if (service.state === "transcribing") transcribeTimer.restart()
      else transcribeTimer.stop()
    }
    for (var i = 0; i < r.effects.length; i++) service._run(r.effects[i])
    return !r.stale
  }

  function _run(effect) {
    switch (effect.type) {
      case "startCapture": service._startCapture(effect.sessionId); break
      case "stopCapture": if (service._capture) service._capture.signal(15); break
      case "abortCapture":
        if (service._capture) service._capture.signal(15)
        break
      case "transcribe": service._transcribe(effect.sessionId); break
      case "abortTranscribe":
        service._pending = null
        if (service._oneShot) service._oneShot.running = false
        break
      case "deliver": service._deliver(effect.sessionId, effect.text); break
      case "done":
        service.lastError = ""
        service.delivered(service.lastText)
        if (service.destination === "copy") service._osd("Dictation copied")
        break
      case "cleanup": service._removeWav(Dictation.wavPath(service.runtimeDir, effect.sessionId, service.instanceToken)); break
      case "cue": service._cue(effect.name); break
      case "notice":
        service.notice(effect.message)
        service._osd(effect.message)
        break
      case "error": service._fail(effect.message); break
    }
  }

  function _fail(message) {
    var text = String(message)
    service.lastError = text.charAt(0).toUpperCase() + text.slice(1)
    service.failed(service.lastError)
    service._osd(service.lastError)
  }

  // Messages are fixed strings and tool errors, never the dictated text.
  function _osd(message) {
    Quickshell.execDetached(["omarchy-shell", "-q", "osd", "show", JSON.stringify({ icon: "", message: String(message), duration: 1800 })])
  }

  function _cue(name) {
    var path = service.playsSounds ? Dictation.cuePath(name) : ""
    if (path) Quickshell.execDetached(["sh", "-c", '[ -r "$1" ] && exec pw-play "$1" >/dev/null 2>&1', "sh", path])
  }

  function _removeWav(path) {
    if (path) Quickshell.execDetached(["rm", "-f", "--", path, path + ".part"])
  }

  function _suppress(hash) {
    service.willWriteTempClipboard(hash)
    if (typeof service.suppressClipboardHash === "function") service.suppressClipboardHash(hash)
  }

  function _startCapture(sessionId) {
    var wav = Dictation.wavPath(service.runtimeDir, sessionId, service.instanceToken)
    service._capture = captureComponent.createObject(service, {
      sessionId: sessionId,
      wavPath: wav,
      command: Dictation.captureArgs(service.binDir + "/omacast-dictate-capture", wav, service.maxSec, service.micTarget)
    })
    if (!service._capture) {
      service._send("fail", { sessionId: sessionId, message: "Could not start the microphone capture" })
      return
    }
    startTimer.restart()
    service._warmDaemon()
  }

  function _warmDaemon() {
    if (daemon.running) return
    daemon.ready = false
    daemon.lastErr = ""
    daemon.command = Dictation.daemonArgs(service.transcribeBin, service.idleReleaseSec)
    daemon.running = true
  }

  function _transcribe(sessionId) {
    service._pending = {
      id: service.instanceToken + ":" + sessionId,
      sessionId: sessionId,
      path: Dictation.wavPath(service.runtimeDir, sessionId, service.instanceToken),
      sent: false
    }
    transcribeTimer.restart()
    service._warmDaemon()
    service._flushPending()
  }

  function _flushPending() {
    var p = service._pending
    if (!p || p.sent || !daemon.ready || !daemon.running) return
    p.sent = true
    daemon.write(Dictation.daemonRequest(p.id, p.path))
  }

  function _daemonLine(line) {
    var msg = Dictation.parseDaemonLine(line)
    if (!msg) return
    if (msg.kind === "ready") {
      daemon.ready = true
      service._flushPending()
      return
    }
    var p = service._pending
    if (!p || msg.id !== p.id) return
    service._pending = null
    service._send("transcribed", { sessionId: p.sessionId, ok: msg.ok, text: msg.text, error: msg.error })
  }

  // The daemon left while it owed an answer (crash, missing install, idle
  // exit racing a request): the one-shot CLI answers instead.
  function _daemonGone() {
    daemon.ready = false
    var p = service._pending
    if (!p) return
    service._pending = null
    service._oneShot = oneShotComponent.createObject(service, {
      sessionId: p.sessionId,
      command: [service.transcribeBin, "--json", "--", p.path]
    })
    if (!service._oneShot) service._send("transcribed", { sessionId: p.sessionId, ok: false, error: daemon.lastErr || "Transcription failed" })
  }

  function _deliver(sessionId, text) {
    var mode = Dictation.injectMode(service.destination)
    service.lastText = text
    if (mode === "paste") service._suppress(Qt.md5(text))
    var inj = injectComponent.createObject(service, {
      sessionId: sessionId,
      text: text,
      command: [service.binDir + "/omacast-dictate-inject", "--mode", mode]
    })
    if (!inj) service._send("delivered", { sessionId: sessionId, ok: false, error: "Could not start the text delivery" })
  }

  onEnabledChanged: {
    if (service.enabled) return
    service.cancel()
    daemon.running = false
  }

  Component.onCompleted: {
    service.probe()
    // Recordings an earlier instance could not remove (a crash, a kill).
    Quickshell.execDetached(["sh", "-c", 'rm -f -- "$1"/dictation-*.wav "$1"/dictation-*.wav.part', "sh", service.runtimeDir])
  }
  Component.onDestruction: service.cancel()

  Timer {
    id: startTimer
    interval: 5000
    onTriggered: if (service.state === "starting") service._send("fail", { sessionId: service._machine.sessionId, message: "The microphone did not start" })
  }

  Timer {
    id: transcribeTimer
    interval: 120000
    onTriggered: if (service.state === "transcribing") service._send("fail", { sessionId: service._machine.sessionId, message: "Transcription timed out" })
  }

  Process {
    id: probeProc
    command: [service.transcribeBin, "--probe"]
    stdout: StdioCollector {
      onStreamFinished: {
        var info = null
        try { info = JSON.parse(String(text || "")) } catch (e) {}
        service.available = !!(info && info.available)
        service.modelLabel = Dictation.modelLabel(info)
        service.probed = true
      }
    }
  }

  Process {
    id: daemon
    property bool ready: false
    property string lastErr: ""
    stdinEnabled: true
    stdout: SplitParser { onRead: function(line) { service._daemonLine(line) } }
    stderr: SplitParser { onRead: function(line) { if (line.trim()) daemon.lastErr = Dictation.lastLine(line, "omacast-transcribe") } }
    onExited: service._daemonGone()
  }

  Component {
    id: captureComponent
    Process {
      id: cap
      property int sessionId: 0
      property string wavPath: ""
      property var durationSec: null
      property string errorText: ""
      property int code: 0
      property bool exited: false
      property bool outDone: false
      property bool errDone: false
      property bool finished: false
      // Runs once the exit code and the end of the streams are all in, whichever comes last.
      function tryFinish() {
        if (cap.finished || !cap.exited || !cap.outDone || !cap.errDone) return
        cap.finished = true
        if (service._capture === cap) service._capture = null
        var live = service._send("captureDone", { sessionId: cap.sessionId, ok: cap.code === 0, durationSec: cap.durationSec, error: cap.errorText })
        // A cancelled capture writes its WAV after the session's cleanup ran.
        if (!live || service._machine.sessionId !== cap.sessionId || service.state === "idle") service._removeWav(cap.wavPath)
        cap.destroy()
      }
      stdout: SplitParser {
        onRead: function(line) {
          var ev = Dictation.parseCaptureLine(line)
          if (!ev) return
          if (ev.kind === "levels") {
            if (service.state === "listening" && cap.sessionId === service._machine.sessionId) service.levels = ev.levels
          } else if (ev.kind === "ready") service._send("captureReady", { sessionId: cap.sessionId })
          else if (ev.kind === "limit") service._send("captureLimit", { sessionId: cap.sessionId })
          else if (ev.kind === "done") cap.durationSec = ev.durationSec
          else if (ev.kind === "error") cap.errorText = ev.message
        }
      }
      stderr: StdioCollector { onStreamFinished: { if (!cap.errorText) cap.errorText = Dictation.lastLine(text, "omacast-dictate-capture"); cap.errDone = true; cap.tryFinish() } }
      // A SplitParser has no end signal: Quickshell hands it the rest of its stream before exited.
      onExited: function(exitCode) { cap.code = exitCode; cap.exited = true; cap.outDone = true; cap.tryFinish() }
      Component.onCompleted: cap.running = true
    }
  }

  Component {
    id: oneShotComponent
    Process {
      id: shot
      property int sessionId: 0
      property string outText: ""
      property string errText: ""
      property int code: 0
      property bool exited: false
      property bool outDone: false
      property bool errDone: false
      property bool finished: false
      // Runs once the exit code and the end of both streams are in: the transcript is read only then.
      function tryFinish() {
        if (shot.finished || !shot.exited || !shot.outDone || !shot.errDone) return
        shot.finished = true
        if (service._oneShot === shot) service._oneShot = null
        var res = Dictation.parseOneShot(shot.outText, shot.errText, shot.code)
        service._send("transcribed", { sessionId: shot.sessionId, ok: res.ok, text: res.text, error: res.error })
        shot.destroy()
      }
      stdout: StdioCollector { onStreamFinished: { shot.outText = String(text || ""); shot.outDone = true; shot.tryFinish() } }
      stderr: StdioCollector { onStreamFinished: { shot.errText = String(text || ""); shot.errDone = true; shot.tryFinish() } }
      onExited: function(exitCode) { shot.code = exitCode; shot.exited = true; shot.tryFinish() }
      Component.onCompleted: shot.running = true
    }
  }

  Component {
    id: injectComponent
    Process {
      id: inj
      property int sessionId: 0
      property string text: ""
      property string errText: ""
      property int code: 0
      property bool exited: false
      property bool outDone: false
      property bool errDone: false
      property bool finished: false
      // Runs once the exit code and the end of the streams are all in, whichever comes last.
      function tryFinish() {
        if (inj.finished || !inj.exited || !inj.outDone || !inj.errDone) return
        inj.finished = true
        service._send("delivered", { sessionId: inj.sessionId, ok: inj.code === 0, error: Dictation.lastLine(inj.errText, "omacast-dictate-inject") })
        inj.destroy()
      }
      stdinEnabled: true
      stdout: SplitParser {
        onRead: function(line) {
          var hash = Dictation.parseRestoreLine(line)
          if (hash) service._suppress(hash)
        }
      }
      stderr: StdioCollector { onStreamFinished: { inj.errText = String(text || ""); inj.errDone = true; inj.tryFinish() } }
      // The text goes over stdin, never argv; closing stdin is what lets the script go on.
      onStarted: {
        inj.write(inj.text)
        inj.text = ""
        inj.stdinEnabled = false
      }
      // A SplitParser has no end signal: Quickshell hands it the rest of its stream before exited.
      onExited: function(exitCode) { inj.code = exitCode; inj.exited = true; inj.outDone = true; inj.tryFinish() }
      Component.onCompleted: inj.running = true
    }
  }
}
