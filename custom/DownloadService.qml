import QtQuick
import Quickshell
import Quickshell.Io
import "Downloads.js" as Downloads

Item {
  id: service

  required property var store
  required property var backend

  readonly property string workerPath: decodeURIComponent(Qt.resolvedUrl("download-worker.mjs").toString().replace(/^file:\/\//, ""))
  property var statusData: ({ tools: {}, interfaces: [], bondedPair: null, usbmuxdActive: false, netMerge: { installed: false, active: false, summary: "Checking..." }, queue: [], jobs: [], paths: {} })
  property bool refreshing: false
  property string lastError: ""
  property int revision: 0

  signal finished(string style, string title, string detail)

  function _emitChanged() {
    service.revision++
    if (service.backend && service.backend.emit) {
      service.backend.emit("downloads.stateChanged", { revision: service.revision })
    }
  }

  function refreshStatus() {
    if (statusProc.running) return false
    service.refreshing = true
    statusProc.outText = ""
    statusProc.pendingText = JSON.stringify(service.store ? service.store.downloads : {})
    statusProc.command = ["node", service.workerPath, "status"]
    statusProc.stdinEnabled = true
    statusProc.running = true
    return true
  }

  function runCommand(action, inlineSource) {
    var clean = String(action || "").trim()
    var trimmed = String(inlineSource || "").trim()
    if (clean === "bonding-status") {
      service.refreshStatus()
      return { push: { kind: "downloads", title: "Downloads & Distill" } }
    }
    // "cancel-torrents" is the old name: a stored hotkey or script may still send it.
    if (clean === "cancel-active" || clean === "cancel-torrents") {
      service._startAction("cancel-active", "")
      return { close: true, toast: { style: "success", title: "Stopping active downloads…" } }
    }
    if (clean === "run-distill") {
      var payload = JSON.stringify({ config: service.store ? service.store.downloads : {} })
      service._startAction("distill-run", payload)
      return { close: true, hud: "Running Distill Queue…" }
    }
    if (trimmed) {
      return service._dispatchWithSource(clean, trimmed)
    }
    // No inline URL argument: read clipboard cleanly over stdout -> worker stdin (never argv).
    clipReadProc.pendingAction = clean
    clipReadProc.outText = ""
    clipReadProc.running = false
    clipReadProc.running = true
    return clean === "queue-link"
      ? { toast: { style: "success", title: "Reading clipboard links…" } }
      : { close: true, hud: "Starting download…" }
  }

  function _dispatchWithSource(action, sourceText) {
    if (!String(sourceText || "").trim()) {
      var err = "Clipboard is empty — copy a link first"
      service.lastError = err
      service.finished("failure", err, "")
      return { toast: { style: "failure", title: err } }
    }
    if (action === "queue-link") {
      service._startAction("queue-add", String(sourceText))
      return { close: true, hud: "Link queued for Distill" }
    }
    var payload = JSON.stringify({
      kind: action,
      source: String(sourceText),
      config: service.store ? service.store.downloads : {}
    })
    service._startAction("run", payload)
    return { close: true, hud: action === "transcript" ? "Started transcript (captions or local STT)" : ("Started " + action + " download") }
  }

  function queueMutate(subcmd, arg) {
    var argv = arg ? ["node", service.workerPath, subcmd, String(arg)] : ["node", service.workerPath, subcmd]
    mutateProc.outText = ""
    mutateProc.command = argv
    mutateProc.running = false
    mutateProc.running = true
  }

  // A Distill run exits 0 even when links failed: the toast must say so.
  function _resultToast(subcmd, parsed) {
    var p = parsed || {}
    var saved = p.succeeded || 0
    var failed = p.failed || 0
    if (subcmd === "queue-add") return { style: "success", title: "Queued " + (p.addedCount || 0) + " link(s)" }
    if (subcmd === "distill-run") {
      if (failed > 0) return { style: "failure", title: "Distilled " + saved + "/" + (p.processed || (saved + failed)) + " (" + failed + " failed)" }
      return { style: "success", title: "Distill: " + saved + " saved" }
    }
    if (subcmd === "cancel-active" || subcmd === "cancel-torrents") {
      return { style: "success", title: (p.cancelled || 0) > 0 ? ("Cancelled " + p.cancelled + " active job(s)") : "Nothing to cancel" }
    }
    return { style: "success", title: "Download finished" }
  }

  function _startAction(subcmd, stdinPayload) {
    var comp = jobRunnerComponent.createObject(service, {
      workerPath: service.workerPath,
      subcmd: subcmd,
      stdinPayload: stdinPayload
    })
    if (!comp) service.lastError = "Could not spawn download runner"
  }

  Component.onCompleted: service.refreshStatus()

  Connections {
    target: service.store
    ignoreUnknownSignals: true
    function onDownloadsChanged() { service.refreshStatus() }
  }

  Component {
    id: jobRunnerComponent
    Process {
      id: runner
      property string workerPath: ""
      property string subcmd: ""
      property string stdinPayload: ""
      property string outText: ""
      property string errText: ""
      property int code: 0
      property bool exited: false
      property bool outDone: false
      property bool errDone: false
      property bool finished: false
      // Runs once the exit code and the end of both streams are in: the result is read only then.
      function tryFinish() {
        if (runner.finished || !runner.exited || !runner.outDone || !runner.errDone) return
        runner.finished = true
        var parsed = null
        try { parsed = JSON.parse(runner.outText || "{}") } catch (e) {}
        // 143, 130, 129: the worker was stopped by a signal (cancel-active). The canceller reports that.
        var stopped = runner.code === 143 || runner.code === 130 || runner.code === 129
        if (!stopped && (runner.code !== 0 || (parsed && parsed.ok === false))) {
          var msg = (parsed && parsed.error) || runner.errText.trim() || ("Worker failed (" + runner.code + ")")
          service.lastError = msg
          service.finished("failure", "Download failed", msg)
        } else if (!stopped) {
          var toast = service._resultToast(runner.subcmd, parsed)
          service.lastError = toast.style === "failure" ? toast.title : ""
          service.finished(toast.style, toast.title, "")
        }
        service.refreshStatus()
        runner.destroy()
      }
      command: ["node", workerPath, subcmd]
      stdinEnabled: stdinPayload.length > 0
      stdout: StdioCollector { onStreamFinished: { runner.outText = String(text || ""); runner.outDone = true; runner.tryFinish() } }
      stderr: StdioCollector { onStreamFinished: { runner.errText = String(text || ""); runner.errDone = true; runner.tryFinish() } }
      onStarted: {
        if (runner.stdinEnabled) {
          write(runner.stdinPayload)
          runner.stdinPayload = ""
          runner.stdinEnabled = false
        }
      }
      onExited: function(exitCode) { runner.code = exitCode; runner.exited = true; runner.tryFinish() }
      Component.onCompleted: runner.running = true
    }
  }

  Process {
    id: clipReadProc
    property string pendingAction: ""
    property string outText: ""
    property bool exited: false
    property bool outDone: false
    property bool finished: false
    // Runs once the exit and the end of stdout are both in: an early exit must not read an empty clipboard.
    function tryFinish() {
      if (clipReadProc.finished || !clipReadProc.exited || !clipReadProc.outDone) return
      clipReadProc.finished = true
      var act = clipReadProc.pendingAction
      var txt = clipReadProc.outText
      clipReadProc.pendingAction = ""
      clipReadProc.outText = ""
      if (act) service._dispatchWithSource(act, txt)
    }
    command: ["wl-paste", "--no-newline"]
    stdout: StdioCollector { onStreamFinished: { clipReadProc.outText = String(text || ""); clipReadProc.outDone = true; clipReadProc.tryFinish() } }
    onStarted: { clipReadProc.exited = false; clipReadProc.outDone = false; clipReadProc.finished = false }
    onExited: function() { clipReadProc.exited = true; clipReadProc.tryFinish() }
  }

  Process {
    id: statusProc
    property string pendingText: ""
    property string outText: ""
    property int code: 0
    property bool exited: false
    property bool outDone: false
    property bool finished: false
    // Runs once the exit code and the end of stdout are both in: the status JSON is read only then.
    function tryFinish() {
      if (statusProc.finished || !statusProc.exited || !statusProc.outDone) return
      statusProc.finished = true
      service.refreshing = false
      if (statusProc.code === 0 && statusProc.outText) {
        try {
          service.statusData = JSON.parse(statusProc.outText)
          service.lastError = ""
          service._emitChanged()
        } catch (e) {
          service.lastError = "Invalid status JSON"
        }
      }
    }
    stdout: StdioCollector { onStreamFinished: { statusProc.outText = String(text || ""); statusProc.outDone = true; statusProc.tryFinish() } }
    onStarted: {
      statusProc.exited = false
      statusProc.outDone = false
      statusProc.finished = false
      if (statusProc.stdinEnabled) {
        write(statusProc.pendingText)
        statusProc.pendingText = ""
        statusProc.stdinEnabled = false
      }
    }
    onExited: function(exitCode) { statusProc.code = exitCode; statusProc.exited = true; statusProc.tryFinish() }
  }

  Process {
    id: mutateProc
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: mutateProc.outText = String(text || "") }
    onExited: function() { service.refreshStatus() }
  }
}
