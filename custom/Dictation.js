// Local dictation: the session state machine, the line protocols of
// omacast-dictate-capture / omacast-transcribe --daemon / omacast-dictate-inject,
// and the pill's bar shapes. Pure logic: no Qt or Node APIs.
//
//   idle -> starting -> listening -> transcribing -> delivering -> idle
//
// transition() never touches the world: it returns the next machine and a
// list of effects for DictationService.qml to run. Every event that comes
// back from a process carries the sessionId it belongs to, so a late exit of
// a cancelled session cannot move a newer one.

var BAR_COUNT = 21
// omacast-transcribe returns nothing for less than half a second of audio.
var MIN_AUDIO_SEC = 0.5
var MODES = ["toggle", "pushToTalk"]
var DESTINATIONS = ["paste", "copy", "both"]
var SOUND_DIR = "/usr/share/sounds/freedesktop/stereo/"
var CUES = { start: "device-added.oga", stop: "device-removed.oga", done: "complete.oga", error: "dialog-error.oga" }

function initial() {
  return { state: "idle", sessionId: 0, mode: "", finishWhenStarted: false, captured: false }
}

function copyMachine(m, changes) {
  var out = { state: m.state, sessionId: m.sessionId, mode: m.mode, finishWhenStarted: m.finishWhenStarted, captured: m.captured }
  for (var k in changes) out[k] = changes[k]
  return out
}

function result(machine, effects) { return { machine: machine, effects: effects || [], stale: false } }

function begin(m, mode) {
  var id = m.sessionId + 1
  return result(
    { state: "starting", sessionId: id, mode: mode, finishWhenStarted: false, captured: false },
    [{ type: "cue", name: "start" }, { type: "startCapture", sessionId: id }])
}

function finish(m) {
  if (m.state === "listening") {
    return result(copyMachine(m, { state: "transcribing" }), [{ type: "cue", name: "stop" }, { type: "stopCapture", sessionId: m.sessionId }])
  }
  // Released or toggled before the microphone delivered a frame: stop as soon as it does.
  if (m.state === "starting") return result(copyMachine(m, { finishWhenStarted: true }))
  return result(m)
}

function end(m, effects) {
  return result(copyMachine(m, { state: "idle", mode: "", finishWhenStarted: false, captured: false }),
    effects.concat([{ type: "cleanup", sessionId: m.sessionId }]))
}

function abort(m, message) {
  return end(m, [
    { type: "abortCapture", sessionId: m.sessionId },
    { type: "abortTranscribe", sessionId: m.sessionId },
    { type: "cue", name: "error" },
    { type: "error", message: message }
  ])
}

// Events from the user: start {mode}, stop, toggle, press, release, cancel.
// Events from processes, all with {sessionId}: captureReady, captureLimit,
// captureDone {ok, durationSec, error}, transcribed {ok, text, error},
// delivered {ok, error}, fail {message}.
function transition(machine, event, payload) {
  var m = machine || initial()
  var p = payload || {}
  var s = m.state

  switch (event) {
    case "start":
      return s === "idle" ? begin(m, MODES.indexOf(p.mode) >= 0 ? p.mode : "toggle") : result(m)
    case "press":
      return s === "idle" ? begin(m, "pushToTalk") : result(m)
    case "toggle":
      return s === "idle" ? begin(m, "toggle") : finish(m)
    case "stop":
      return finish(m)
    case "release":
      return m.mode === "pushToTalk" ? finish(m) : result(m)
    case "cancel":
      if (s === "idle") return result(m)
      // A delivery already under way is left to finish: half a paste helps nobody.
      if (s === "delivering") return end(m, [])
      return end(m, [{ type: "abortCapture", sessionId: m.sessionId }, { type: "abortTranscribe", sessionId: m.sessionId }])
  }

  if (s === "idle" || p.sessionId !== m.sessionId) return { machine: m, effects: [], stale: true }

  switch (event) {
    case "captureReady":
      if (s !== "starting") return result(m)
      if (m.finishWhenStarted) {
        return result(copyMachine(m, { state: "transcribing", finishWhenStarted: false }), [{ type: "stopCapture", sessionId: m.sessionId }])
      }
      return result(copyMachine(m, { state: "listening" }))
    case "captureLimit":
      // The capture stops itself at its limit; its captureDone follows.
      return s === "listening" ? result(copyMachine(m, { state: "transcribing" }), [{ type: "cue", name: "stop" }]) : result(m)
    case "captureDone":
      if (m.captured || s === "delivering") return result(m)
      if (p.ok === false) return abort(m, p.error || "Microphone capture failed")
      if (isTooShort(p.durationSec)) return end(m, [{ type: "notice", message: "Recording too short" }])
      return result(copyMachine(m, { state: "transcribing", captured: true }), [{ type: "transcribe", sessionId: m.sessionId }])
    case "transcribed":
      if (s !== "transcribing" || !m.captured) return result(m)
      if (p.ok === false) return abort(m, p.error || "Transcription failed")
      var text = cleanTranscript(p.text)
      if (!text) return end(m, [{ type: "notice", message: "No speech detected" }])
      return result(copyMachine(m, { state: "delivering" }), [{ type: "deliver", sessionId: m.sessionId, text: text }])
    case "delivered":
      if (s !== "delivering") return result(m)
      if (p.ok === false) return end(m, [{ type: "cue", name: "error" }, { type: "error", message: p.error || "Could not deliver the text" }])
      return end(m, [{ type: "cue", name: "done" }, { type: "done", sessionId: m.sessionId }])
    case "fail":
      return abort(m, p.message || "Dictation failed")
  }
  return result(m)
}

// An unknown duration is not too short: the transcriber decides.
function isTooShort(durationSec) {
  var n = Number(durationSec)
  return durationSec !== null && durationSec !== undefined && isFinite(n) && n < MIN_AUDIO_SEC
}

function cleanTranscript(text) {
  return String(text === null || text === undefined ? "" : text).replace(/\s+/g, " ").replace(/^ | $/g, "")
}

function clampInt(value, lo, hi, fallback) {
  var n = Math.round(Number(value))
  if (!isFinite(n)) return fallback
  return Math.min(hi, Math.max(lo, n))
}

function injectMode(destination) {
  return DESTINATIONS.indexOf(destination) >= 0 ? destination : "paste"
}

function silentLevels() {
  var out = []
  for (var i = 0; i < BAR_COUNT; i++) out.push(0)
  return out
}

// Always BAR_COUNT numbers in 0..1, whatever the capture printed.
function normalizeLevels(list) {
  var out = silentLevels()
  if (!list || typeof list.length !== "number") return out
  for (var i = 0; i < BAR_COUNT && i < list.length; i++) {
    var n = Number(list[i])
    out[i] = isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
  }
  return out
}

function parseJsonObject(line) {
  var text = String(line || "")
  if (text.charAt(0) !== "{") return null
  try {
    var parsed = JSON.parse(text)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null
  } catch (e) {
    return null
  }
}

// One stdout line of omacast-dictate-capture.
function parseCaptureLine(line) {
  var o = parseJsonObject(line)
  if (!o) return null
  if (o.levels) return { kind: "levels", levels: normalizeLevels(o.levels) }
  if (o.ready === true) return { kind: "ready" }
  if (o.limit === true) return { kind: "limit" }
  if (o.done === true) {
    var sec = Number(o.durationSec)
    return { kind: "done", durationSec: isFinite(sec) && sec >= 0 ? sec : null }
  }
  if (typeof o.error === "string") return { kind: "error", message: o.error }
  return null
}

// One stdout line of omacast-transcribe --daemon.
function parseDaemonLine(line) {
  var o = parseJsonObject(line)
  if (!o) return null
  if (o.ready === true) return { kind: "ready", engine: String(o.engine || ""), model: String(o.model || ""), quantization: String(o.quantization || "") }
  if (typeof o.ok !== "boolean") return null
  return {
    kind: "result",
    id: o.id === null || o.id === undefined ? "" : String(o.id),
    ok: o.ok,
    text: o.ok ? String(o.text || "") : "",
    error: o.ok ? "" : String(o.error || "Transcription failed"),
    durationSec: Number(o.durationSec) || 0
  }
}

function daemonRequest(id, path) {
  return JSON.stringify({ id: String(id), path: String(path), timestamps: false }) + "\n"
}

// The answer of one-shot `omacast-transcribe --json`, as a transcribed payload.
function parseOneShot(stdout, stderr, exitCode) {
  var o = exitCode === 0 ? parseJsonObject(String(stdout || "").replace(/^\s+|\s+$/g, "")) : null
  if (o && typeof o.text === "string") return { ok: true, text: o.text, error: "" }
  return { ok: false, text: "", error: lastLine(stderr, "omacast-transcribe") || "Transcription failed" }
}

// omacast-dictate-inject announces the md5 of the clipboard it puts back.
function parseRestoreLine(line) {
  var o = parseJsonObject(line)
  return o && /^[0-9a-f]{32}$/.test(String(o.restoring || "")) ? o.restoring : ""
}

// The last non-empty line of a tool's stderr, without its "tool: " prefix.
function lastLine(text, tool) {
  var lines = String(text || "").split("\n")
  for (var i = lines.length - 1; i >= 0; i--) {
    var l = lines[i].replace(/^\s+|\s+$/g, "")
    if (!l) continue
    return tool && l.indexOf(tool + ": ") === 0 ? l.slice(tool.length + 2) : l
  }
  return ""
}

function wavPath(dir, sessionId, token) {
  return String(dir).replace(/\/+$/, "") + "/dictation-" + String(token).replace(/[^A-Za-z0-9]/g, "") + "-" + Math.floor(Number(sessionId) || 0) + ".wav"
}

function captureArgs(bin, wav, maxSec, target) {
  var args = [String(bin), "--out", String(wav), "--max-sec", String(clampInt(maxSec, 1, 3600, 300))]
  var t = String(target || "").replace(/[\r\n]/g, "")
  if (t) args.push("--target", t)
  return args
}

function daemonArgs(bin, idleSec) {
  return [String(bin), "--daemon", "--idle-timeout", String(clampInt(idleSec, 10, 3600, 300))]
}

function cuePath(name) {
  return Object.prototype.hasOwnProperty.call(CUES, name) ? SOUND_DIR + CUES[name] : ""
}

// From `omacast-transcribe --probe`.
function modelLabel(probe) {
  if (!probe || !probe.model) return ""
  var name = probe.model === "parakeet-tdt-0.6b-v3-ultra" ? "Parakeet Ultra" : String(probe.model)
  return probe.quantization ? name + " " + probe.quantization : name
}

// The pill's bars are shorter toward both ends: 1 in the middle, 0.45 at the edges.
function barTaper(index, count) {
  var n = count || BAR_COUNT
  if (n <= 1) return 1
  return 0.45 + 0.55 * Math.sin(Math.PI * (index + 0.5) / n)
}

// Height of one bar while listening, 0..1.
function barLevel(levels, index, count) {
  var n = Number(levels && levels[index])
  return (isFinite(n) ? Math.min(1, Math.max(0, n)) : 0) * barTaper(index, count)
}

// Height of one bar of the travelling wave shown while transcribing, 0..1.
// phase is in radians and moves the wave to the right as it grows.
function waveLevel(index, count, phase) {
  var n = count || BAR_COUNT
  var wave = 0.5 + 0.5 * Math.sin((Number(phase) || 0) - index * (3 * Math.PI / n))
  return (0.18 + 0.72 * wave) * barTaper(index, n)
}

if (typeof module !== "undefined") {
  module.exports = {
    BAR_COUNT: BAR_COUNT,
    MIN_AUDIO_SEC: MIN_AUDIO_SEC,
    initial: initial,
    transition: transition,
    isTooShort: isTooShort,
    cleanTranscript: cleanTranscript,
    clampInt: clampInt,
    injectMode: injectMode,
    silentLevels: silentLevels,
    normalizeLevels: normalizeLevels,
    parseCaptureLine: parseCaptureLine,
    parseDaemonLine: parseDaemonLine,
    daemonRequest: daemonRequest,
    parseOneShot: parseOneShot,
    parseRestoreLine: parseRestoreLine,
    lastLine: lastLine,
    wavPath: wavPath,
    captureArgs: captureArgs,
    daemonArgs: daemonArgs,
    cuePath: cuePath,
    modelLabel: modelLabel,
    barTaper: barTaper,
    barLevel: barLevel,
    waveLevel: waveLevel
  }
}
