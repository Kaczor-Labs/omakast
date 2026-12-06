const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const vm = require("node:vm")
const { once } = require("node:events")
const { spawn, spawnSync } = require("node:child_process")

const Dictation = require("../custom/Dictation.js")

const root = path.join(__dirname, "..")
const bin = (name) => path.join(root, "bin", name)
const mode = (p) => fs.statSync(p).mode & 0o777

function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

// Resolves with the next stdout line, so no test polls or sleeps.
function lineReader(stream) {
  let buf = ""
  const lines = []
  const waiters = []
  stream.setEncoding("utf8")
  stream.on("data", (d) => {
    buf += d
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (waiters.length) waiters.shift()(line)
      else lines.push(line)
    }
  })
  return () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((resolve) => waiters.push(resolve)))
}

function wavHeader(dataBytes) {
  const h = Buffer.alloc(44)
  h.write("RIFF", 0)
  h.writeUInt32LE(36 + dataBytes, 4)
  h.write("WAVEfmt ", 8)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(16000, 24)
  h.writeUInt32LE(32000, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write("data", 36)
  h.writeUInt32LE(dataBytes, 40)
  return h
}

// ------------------------------------------------------------ Dictation.js

function drive(events) {
  let machine = Dictation.initial()
  const effects = []
  for (const [event, payload] of events) {
    const r = Dictation.transition(machine, event, payload)
    machine = r.machine
    effects.push(...r.effects.map((e) => e.type + (e.name ? ":" + e.name : "")))
  }
  return { machine, effects }
}

test("Dictation runs in a clean ES5 VM context without Node or Qt globals", () => {
  const ctx = vm.createContext({})
  vm.runInContext(fs.readFileSync(path.join(root, "custom", "Dictation.js"), "utf8"), ctx)
  assert.equal(ctx.BAR_COUNT, 21)
  assert.equal(ctx.transition(ctx.initial(), "toggle").machine.state, "starting")
})

test("a toggle session walks idle -> starting -> listening -> transcribing -> delivering -> idle", () => {
  const states = []
  let m = Dictation.initial()
  const step = (event, payload) => {
    const r = Dictation.transition(m, event, payload)
    m = r.machine
    states.push(m.state)
    return r.effects
  }
  assert.deepEqual(step("toggle"), [{ type: "cue", name: "start" }, { type: "startCapture", sessionId: 1 }])
  assert.deepEqual(step("captureReady", { sessionId: 1 }), [])
  assert.deepEqual(step("toggle"), [{ type: "cue", name: "stop" }, { type: "stopCapture", sessionId: 1 }])
  assert.deepEqual(step("captureDone", { sessionId: 1, ok: true, durationSec: 2.4 }), [{ type: "transcribe", sessionId: 1 }])
  assert.deepEqual(step("transcribed", { sessionId: 1, ok: true, text: "  Hello \n world. " }), [{ type: "deliver", sessionId: 1, text: "Hello world." }])
  assert.deepEqual(step("delivered", { sessionId: 1, ok: true }), [{ type: "cue", name: "done" }, { type: "done", sessionId: 1 }, { type: "cleanup", sessionId: 1 }])
  assert.deepEqual(states, ["starting", "listening", "transcribing", "transcribing", "delivering", "idle"])
  assert.deepEqual(m, { state: "idle", sessionId: 1, mode: "", finishWhenStarted: false, captured: false })
  // The next session gets the next token.
  assert.equal(Dictation.transition(m, "start", { mode: "toggle" }).machine.sessionId, 2)
})

test("push to talk: release finishes, and a release while starting finishes as soon as the microphone is up", () => {
  const held = drive([["press"], ["captureReady", { sessionId: 1 }], ["release"]])
  assert.equal(held.machine.state, "transcribing")
  assert.deepEqual(held.effects, ["cue:start", "startCapture", "cue:stop", "stopCapture"])

  const early = Dictation.transition(Dictation.transition(Dictation.initial(), "press").machine, "release")
  assert.equal(early.machine.state, "starting")
  assert.equal(early.machine.finishWhenStarted, true)
  assert.deepEqual(early.effects, [])
  const ready = Dictation.transition(early.machine, "captureReady", { sessionId: 1 })
  assert.equal(ready.machine.state, "transcribing")
  assert.equal(ready.machine.finishWhenStarted, false)
  assert.deepEqual(ready.effects, [{ type: "stopCapture", sessionId: 1 }])

  // A release belongs to push to talk only: it never stops a toggle session.
  const toggled = drive([["toggle"], ["captureReady", { sessionId: 1 }], ["release"]])
  assert.equal(toggled.machine.state, "listening")
  // A second press or start while a session runs changes nothing.
  assert.equal(drive([["press"], ["press"], ["start", { mode: "toggle" }]]).machine.sessionId, 1)
  assert.equal(drive([["toggle"], ["toggle"]]).machine.finishWhenStarted, true)
})

test("events of an earlier session are rejected as stale and change nothing", () => {
  const first = drive([["toggle"], ["captureReady", { sessionId: 1 }], ["cancel"]])
  assert.equal(first.machine.state, "idle")
  assert.deepEqual(first.effects.slice(2), ["abortCapture", "abortTranscribe", "cleanup"])

  // The cancelled capture's exit arrives while nothing runs.
  const idle = Dictation.transition(first.machine, "captureDone", { sessionId: 1, ok: true, durationSec: 3 })
  assert.deepEqual([idle.stale, idle.effects, idle.machine], [true, [], first.machine])

  // ... and again after a new session began.
  const second = Dictation.transition(first.machine, "toggle").machine
  assert.equal(second.sessionId, 2)
  for (const [event, payload] of [
    ["captureReady", { sessionId: 1 }],
    ["captureDone", { sessionId: 1, ok: false, error: "old" }],
    ["transcribed", { sessionId: 1, ok: true, text: "old words" }],
    ["delivered", { sessionId: 1, ok: true }],
    ["fail", { sessionId: 1, message: "old" }],
    ["captureReady", {}]
  ]) {
    const r = Dictation.transition(second, event, payload)
    assert.equal(r.stale, true, event)
    assert.deepEqual(r.effects, [], event)
    assert.deepEqual(r.machine, second, event)
  }
  assert.equal(Dictation.transition(second, "captureReady", { sessionId: 2 }).stale, false)
})

test("short audio, silence, failures, the limit and cancel all end in idle with a cleanup", () => {
  const listening = [["toggle"], ["captureReady", { sessionId: 1 }]]
  const stopped = listening.concat([["stop"]])

  const short = drive(stopped.concat([["captureDone", { sessionId: 1, ok: true, durationSec: 0.3 }]]))
  assert.equal(short.machine.state, "idle")
  assert.deepEqual(short.effects.slice(-2), ["notice", "cleanup"])
  assert.equal(Dictation.isTooShort(0.49), true)
  assert.equal(Dictation.isTooShort(Dictation.MIN_AUDIO_SEC), false)
  assert.equal(Dictation.isTooShort(null), false, "an unknown length is left to the transcriber")
  assert.equal(drive(stopped.concat([["captureDone", { sessionId: 1, ok: true, durationSec: null }]])).machine.state, "transcribing")

  const captured = stopped.concat([["captureDone", { sessionId: 1, ok: true, durationSec: 2 }]])
  const silent = drive(captured.concat([["transcribed", { sessionId: 1, ok: true, text: " \n " }]]))
  assert.deepEqual([silent.machine.state, silent.effects.slice(-2)], ["idle", ["notice", "cleanup"]])

  const micDied = Dictation.transition(drive(listening).machine, "captureDone", { sessionId: 1, ok: false, error: "no microphone" })
  assert.equal(micDied.machine.state, "idle")
  assert.deepEqual(micDied.effects.map((e) => e.type), ["abortCapture", "abortTranscribe", "cue", "error", "cleanup"])
  assert.equal(micDied.effects[3].message, "no microphone")

  const sttFailed = drive(captured.concat([["transcribed", { sessionId: 1, ok: false, error: "model gone" }]]))
  assert.deepEqual([sttFailed.machine.state, sttFailed.effects.slice(-2)], ["idle", ["error", "cleanup"]])
  // A second answer for the same session (daemon and fallback both replied) is ignored.
  const twice = drive(captured.concat([["transcribed", { sessionId: 1, ok: true, text: "a" }], ["transcribed", { sessionId: 1, ok: true, text: "b" }]]))
  assert.deepEqual(twice.effects.filter((e) => e === "deliver"), ["deliver"])
  // A transcript cannot arrive before the audio is in hand.
  assert.equal(drive(stopped.concat([["transcribed", { sessionId: 1, ok: true, text: "early" }]])).machine.state, "transcribing")

  const pasteFailed = drive(captured.concat([["transcribed", { sessionId: 1, ok: true, text: "hi" }], ["delivered", { sessionId: 1, ok: false, error: "no keystroke" }]]))
  assert.deepEqual([pasteFailed.machine.state, pasteFailed.effects.slice(-3)], ["idle", ["cue:error", "error", "cleanup"]])

  const limit = drive(listening.concat([["captureLimit", { sessionId: 1 }], ["captureDone", { sessionId: 1, ok: true, durationSec: 300 }]]))
  assert.deepEqual([limit.machine.state, limit.effects.slice(-2)], ["transcribing", ["cue:stop", "transcribe"]])

  const timedOut = drive([["toggle"], ["fail", { sessionId: 1, message: "The microphone did not start" }]])
  assert.deepEqual([timedOut.machine.state, timedOut.effects.slice(-3)], ["idle", ["cue:error", "error", "cleanup"]])

  // Cancel while delivering lets the paste finish and only cleans up.
  const lateCancel = drive(captured.concat([["transcribed", { sessionId: 1, ok: true, text: "hi" }], ["cancel"]]))
  assert.deepEqual([lateCancel.machine.state, lateCancel.effects.slice(-2)], ["idle", ["deliver", "cleanup"]])
  assert.deepEqual(drive([["cancel"], ["stop"], ["release"]]), { machine: Dictation.initial(), effects: [] })
})

test("spectrum lines become exactly 21 levels in 0..1, and the bars taper toward the edges", () => {
  assert.deepEqual(Dictation.silentLevels(), new Array(21).fill(0))
  const wild = Dictation.parseCaptureLine(JSON.stringify({ levels: [0.5, -1, 7, "x", null].concat(new Array(30).fill(0.25)) }))
  assert.equal(wild.kind, "levels")
  assert.equal(wild.levels.length, 21)
  assert.deepEqual(wild.levels.slice(0, 6), [0.5, 0, 1, 0, 0, 0.25])
  assert.deepEqual(Dictation.normalizeLevels([0.2]), [0.2].concat(new Array(20).fill(0)))
  assert.deepEqual(Dictation.normalizeLevels("nope"), new Array(21).fill(0))

  assert.deepEqual(Dictation.parseCaptureLine('{"ready":true}'), { kind: "ready" })
  assert.deepEqual(Dictation.parseCaptureLine('{"limit":true}'), { kind: "limit" })
  assert.deepEqual(Dictation.parseCaptureLine('{"done":true,"durationSec":1.25}'), { kind: "done", durationSec: 1.25 })
  assert.deepEqual(Dictation.parseCaptureLine('{"done":true}'), { kind: "done", durationSec: null })
  assert.deepEqual(Dictation.parseCaptureLine('{"error":"pw-record stopped"}'), { kind: "error", message: "pw-record stopped" })
  for (const junk of ["", "ready", "[1,2]", '{"levels"', "null", '{"other":1}']) assert.equal(Dictation.parseCaptureLine(junk), null, junk)

  const full = new Array(21).fill(1)
  const heights = full.map((_, i) => Dictation.barLevel(full, i, 21))
  assert.ok(Math.abs(heights[10] - 1) < 1e-9, "the middle bar reaches full height")
  assert.ok(heights[0] < 0.55 && heights[0] > 0.4)
  assert.ok(Math.abs(heights[0] - heights[20]) < 1e-9, "the taper is symmetric")
  for (let i = 1; i <= 10; i++) assert.ok(heights[i] > heights[i - 1])
  assert.equal(Dictation.barLevel([], 3, 21), 0)

  // The transcribing wave stays inside the pill and moves with its phase.
  for (const phase of [0, 1, 2.5, 6]) {
    for (let i = 0; i < 21; i++) {
      const h = Dictation.waveLevel(i, 21, phase)
      assert.ok(h > 0 && h <= 1, `bar ${i} at ${phase}: ${h}`)
    }
  }
  assert.notEqual(Dictation.waveLevel(5, 21, 0), Dictation.waveLevel(5, 21, 1))
  assert.ok(Math.abs(Dictation.waveLevel(5, 21, 0) - Dictation.waveLevel(5, 21, 2 * Math.PI)) < 1e-9)
})

test("daemon, one-shot and inject lines parse into payloads; arguments are clamped", () => {
  assert.deepEqual(Dictation.parseDaemonLine('{"ready":true,"engine":"onnx-asr","model":"parakeet-tdt-0.6b-v3-ultra","quantization":"int8"}'),
    { kind: "ready", engine: "onnx-asr", model: "parakeet-tdt-0.6b-v3-ultra", quantization: "int8" })
  assert.deepEqual(Dictation.parseDaemonLine('{"id":"k:3","ok":true,"text":"Dzień dobry.","durationSec":1.5}'),
    { kind: "result", id: "k:3", ok: true, text: "Dzień dobry.", error: "", durationSec: 1.5 })
  assert.deepEqual(Dictation.parseDaemonLine('{"id":null,"ok":false,"error":"bad"}'),
    { kind: "result", id: "", ok: false, text: "", error: "bad", durationSec: 0 })
  assert.equal(Dictation.parseDaemonLine("Traceback (most recent call last):"), null)
  assert.equal(Dictation.parseDaemonLine('{"id":"x"}'), null)

  const odd = "/run/user/1000/omacast/a \"b\"\\c.wav"
  const req = Dictation.daemonRequest("k:3", odd)
  assert.ok(req.endsWith("\n") && req.indexOf("\n") === req.length - 1, "one line per request")
  assert.deepEqual(JSON.parse(req), { id: "k:3", path: odd, timestamps: false })

  assert.deepEqual(Dictation.parseOneShot('{"text":"hi","segments":[]}\n', "", 0), { ok: true, text: "hi", error: "" })
  assert.deepEqual(Dictation.parseOneShot("", "warning\nomacast-transcribe: ffmpeg is not installed\n", 3), { ok: false, text: "", error: "ffmpeg is not installed" })
  assert.equal(Dictation.parseOneShot("not json", "", 0).error, "Transcription failed")

  assert.equal(Dictation.parseRestoreLine('{"restoring":"d41d8cd98f00b204e9800998ecf8427e"}'), "d41d8cd98f00b204e9800998ecf8427e")
  assert.equal(Dictation.parseRestoreLine('{"restoring":"$(rm -rf)"}'), "")

  assert.equal(Dictation.wavPath("/run/user/1000/omacast/", 7, "k1z/../x"), "/run/user/1000/omacast/dictation-k1zx-7.wav")
  assert.deepEqual(Dictation.captureArgs("/b/cap", "/r/d.wav", 99999, " mic\n1"), ["/b/cap", "--out", "/r/d.wav", "--max-sec", "3600", "--target", " mic1"])
  assert.deepEqual(Dictation.captureArgs("/b/cap", "/r/d.wav", "x", ""), ["/b/cap", "--out", "/r/d.wav", "--max-sec", "300"])
  assert.deepEqual(Dictation.daemonArgs("/b/stt", 2), ["/b/stt", "--daemon", "--idle-timeout", "10"])
  assert.deepEqual(Dictation.daemonArgs("/b/stt", undefined), ["/b/stt", "--daemon", "--idle-timeout", "300"])
  assert.deepEqual(["paste", "copy", "both", "argv", undefined].map(Dictation.injectMode), ["paste", "copy", "both", "paste", "paste"])
  assert.equal(Dictation.modelLabel({ model: "parakeet-tdt-0.6b-v3-ultra", quantization: "int8" }), "Parakeet Ultra int8")
  assert.equal(Dictation.modelLabel(null), "")
  assert.match(Dictation.cuePath("start"), /^\/usr\/share\/sounds\/freedesktop\/stereo\/[a-z-]+\.oga$/)
  assert.equal(Dictation.cuePath("constructor"), "")
})

// ------------------------------------------------- omacast-dictate-inject

// Mock binaries only: PATH is one temp dir, so the live clipboard and
// compositor are out of reach. "clip" is the mock clipboard's content.
function injectRun(t, args, { stdin = "", types = "", text = "", universal = ["ok", 0], keys = "ok", active = "{}", wtypeRc = 0 } = {}) {
  const dir = tempDir(t, "omacast-inject-")
  const binDir = path.join(dir, "bin")
  const run = path.join(dir, "run")
  fs.mkdirSync(binDir)
  fs.mkdirSync(run)
  for (const tool of ["bash", "grep", "jq", "cat", "readlink", "md5sum", "mktemp", "rm", "stat"]) {
    fs.symlinkSync(spawnSync("bash", ["-c", "command -v " + tool], { encoding: "utf8" }).stdout.trim(), path.join(binDir, tool))
  }
  const mock = (name, body) => fs.writeFileSync(path.join(binDir, name), "#!/bin/bash\n" + body + "\n", { mode: 0o755 })
  mock("timeout", 'T=$1; shift; UNDER_TIMEOUT=$T exec "$@"')
  mock("wl-paste", 'if [[ $1 == --list-types ]]; then echo "wl-paste t=${UNDER_TIMEOUT:-none} $*" >>"$M/log"; cat "$M/types"\nelse echo "wl-paste t=${UNDER_TIMEOUT:-none} $* into=$(stat -L -c %a /proc/$$/fd/1)" >>"$M/log"; cat "$M/text"; fi')
  mock("wl-copy", 'echo "wl-copy $* fd1=$(readlink /proc/$$/fd/1) fd2=$(readlink /proc/$$/fd/2)" >>"$M/log"\ncat "$M/out" >"$M/out-at-copy"\n[[ $1 == --clear ]] && exit 0\ncat >"$M/clip"; cat "$M/clip" >>"$M/history"; printf "\\x1e" >>"$M/history"')
  mock("hyprctl", 'echo "hyprctl $*" >>"$M/log"\ncase "$*" in\n"dispatch o.universal_paste") cat "$M/universal"; exit "$(cat "$M/universal.rc")" ;;\n"activewindow -j") cat "$M/active" ;;\n*) cat "$M/keys" ;;\nesac')
  mock("wtype", 'echo "wtype $*" >>"$M/log"\n[[ $1 == - ]] && cat >"$M/typed"\nexit "$(cat "$M/wtype.rc")"')
  mock("sleep", 'echo "sleep $*" >>"$M/log"\ncat "$M/out" >"$M/out-at-sleep"')
  const files = { types, text, universal: universal[0], "universal.rc": String(universal[1]), keys, active, "wtype.rc": String(wtypeRc), log: "", history: "", out: "" }
  for (const name in files) fs.writeFileSync(path.join(dir, name), files[name])
  // stdout goes to a file, so a mock can see what was announced before it ran.
  const out = fs.openSync(path.join(dir, "out"), "a")
  const r = spawnSync(bin("omacast-dictate-inject"), args, { input: stdin, stdio: ["pipe", out, "pipe"], env: { PATH: binDir, M: dir, XDG_RUNTIME_DIR: run }, encoding: "utf8" })
  fs.closeSync(out)
  const read = (name) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8") : null)
  const log = read("log").split("\n").filter(Boolean)
  return {
    status: r.status, stdout: read("out"), stderr: r.stderr, log,
    outAtLastSleep: read("out-at-sleep"), outAtLastCopy: read("out-at-copy"),
    calls: log.filter((l) => !l.startsWith("sleep ")),
    copies: read("history").split("\x1e").slice(0, -1),
    clip: read("clip"), typed: read("typed"), leftovers: fs.readdirSync(run)
  }
}

const COPY = "wl-copy --type text/plain fd1=/dev/null fd2=/dev/null"
const PASTE = "hyprctl dispatch o.universal_paste"
const md5 = (s) => crypto.createHash("md5").update(s).digest("hex")

test("inject paste saves the clipboard, pastes the text and puts the clipboard back", (t) => {
  const said = "Zażółć gęślą jaźń,  two  spaces\n"
  const old = "earlier copy\n\n"
  const r = injectRun(t, ["--mode", "paste"], { stdin: said, types: "text/html\ntext/plain;charset=utf-8\ntext/plain\n", text: old })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.log, [
    "wl-paste t=2 --list-types",
    "wl-paste t=2 --no-newline --type text/plain;charset=utf-8 into=600",
    COPY,
    "sleep 0.04",
    PASTE,
    "sleep 0.22",
    "sleep 0.06",
    "wl-copy --type text/plain;charset=utf-8 fd1=/dev/null fd2=/dev/null"
  ])
  assert.deepEqual(r.copies, [said, old], "the text is copied byte for byte, then the old clipboard returns")
  assert.equal(r.clip, old)
  const announced = JSON.stringify({ restoring: md5(old) }) + "\n"
  assert.equal(r.stdout, announced)
  // The watcher's owner hears of the restore, and gets a pause to note it, before the old clipboard returns.
  assert.equal(r.outAtLastSleep, announced)
  assert.equal(r.outAtLastCopy, announced)
  assert.deepEqual(r.leftovers, [], "the 0600 snapshot is removed")

  // The saved type follows the order: an image, a file copy, plain text, text/html, first other.
  const pick = (types) => injectRun(t, ["--mode=paste"], { stdin: "x", types, text: "old" }).calls[1]
  assert.match(pick("text/plain\ntext/html\nimage/png\n"), /--type image\/png into=600$/)
  assert.match(pick("text/html\ntext/plain\n"), /--type text\/plain into=600$/, "a rich-text copy returns as plain text, not as raw HTML")
  assert.match(pick("text/html\ntext/plain\nimage/webp\n"), /--type image\/webp into=600$/)
  assert.match(pick("image/gif\ntext/html\nimage/jpeg\n"), /--type image\/jpeg into=600$/)
  assert.match(pick("text/plain\nimage/gif\n"), /--type image\/gif into=600$/)
  assert.match(pick("text/plain;charset=utf-8\ntext/plain\ntext/uri-list\n"), /--type text\/uri-list into=600$/, "a file copy stays a file copy")
  assert.match(pick("text/uri-list\nimage/png\n"), /--type image\/png into=600$/)
  assert.match(pick("TARGETS\napplication/x-thing\ntext/html\n"), /--type text\/html into=600$/, "HTML only when there is no plain text")
  assert.match(pick("TARGETS\ntext/plain\ntext/plain;charset=utf-8\n"), /--type text\/plain;charset=utf-8 into=600$/)
  assert.match(pick("UTF8_STRING\ntext/plain\n"), /--type text\/plain into=600$/)
  assert.match(pick("TARGETS\nSAVE_TARGETS\napplication/x-thing\nSTRING\n"), /--type application\/x-thing into=600$/)
})

test("inject paste never reads a password-manager clipboard: it types the text, or pastes nothing", (t) => {
  const types = "text/plain\nx-kde-passwordManagerHint\n"
  const typed = injectRun(t, ["--mode", "paste"], { stdin: "dictated words", types, text: "hunter2" })
  assert.equal(typed.status, 0, typed.stderr)
  assert.deepEqual(typed.log, ["wl-paste t=2 --list-types", "wtype -"], "the secret is not read and the clipboard is not written")
  assert.equal(typed.typed, "dictated words")
  assert.equal(typed.clip, null)
  assert.deepEqual(typed.leftovers, [])

  const stuck = injectRun(t, ["--mode", "paste"], { stdin: "dictated words", types, text: "hunter2", wtypeRc: 1 })
  assert.equal(stuck.status, 4)
  assert.match(stuck.stderr, /password-manager entry/)
  assert.deepEqual(stuck.log, ["wl-paste t=2 --list-types", "wtype -"])
  assert.equal(stuck.clip, null, "the secret stays on the clipboard")
})

test("inject copy only copies; both copies and pastes without touching the earlier clipboard", (t) => {
  const copy = injectRun(t, ["--mode", "copy"], { stdin: "note to self", types: "text/plain\n", text: "old" })
  assert.equal(copy.status, 0, copy.stderr)
  assert.deepEqual(copy.log, [COPY])
  assert.equal(copy.clip, "note to self")
  assert.equal(copy.stdout, "")

  const both = injectRun(t, ["--mode", "both"], { stdin: "note to self", types: "text/plain\n", text: "old" })
  assert.equal(both.status, 0, both.stderr)
  assert.deepEqual(both.log, [COPY, "sleep 0.04", PASTE])
  assert.deepEqual(both.copies, ["note to self"], "nothing is put back")
  assert.equal(both.stdout, "")
})

test("inject falls back when hyprctl reports Invalid dispatcher with exit 0, and still restores", (t) => {
  const send = (mods, state) => `hyprctl dispatch hl.dsp.send_key_state({ mods = "${mods}", key = "V", state = "${state}" })`
  const base = { stdin: "words", types: "text/plain\n", text: "old" }
  const gui = injectRun(t, ["--mode", "paste"], { ...base, universal: ["Invalid dispatcher", 0], active: '{"class":"firefox","tags":[]}' })
  assert.equal(gui.status, 0, gui.stderr)
  assert.deepEqual(gui.calls.slice(2), [COPY, PASTE, "hyprctl activewindow -j", send("CTRL", "down"), send("CTRL", "up"), COPY])
  assert.deepEqual(gui.copies, ["words", "old"])

  for (const active of ['{"class":"anything","tags":["terminal*"]}', '{"class":"com.mitchellh.ghostty"}']) {
    const term = injectRun(t, ["--mode", "paste"], { ...base, universal: ["error: no such function", 7], active })
    assert.deepEqual(term.calls.slice(5, 7), [send("CTRL SHIFT", "down"), send("CTRL SHIFT", "up")], active)
  }

  const last = injectRun(t, ["--mode", "both"], { ...base, universal: ["Invalid dispatcher", 0], keys: "Invalid dispatcher", active: '{"class":"kitty"}' })
  assert.equal(last.status, 0, last.stderr)
  assert.equal(last.calls.at(-1), "wtype -M ctrl -M shift -k v -m shift -m ctrl")

  // No keystroke at all: the text stays on the clipboard for a manual paste.
  const none = injectRun(t, ["--mode", "paste"], { ...base, universal: ["Invalid dispatcher", 0], keys: "Invalid dispatcher", wtypeRc: 1 })
  assert.equal(none.status, 5)
  assert.equal(none.clip, "words")
  assert.deepEqual(none.leftovers, [])
})

test("inject clears an empty clipboard again and keeps the text when the snapshot cannot be read", (t) => {
  const empty = injectRun(t, ["--mode", "paste"], { stdin: "words", types: "" })
  assert.equal(empty.status, 0, empty.stderr)
  assert.deepEqual(empty.calls, ["wl-paste t=2 --list-types", COPY, PASTE, "wl-copy --clear fd1=/dev/null fd2=/dev/null"])

  // The owner offered a type and then delivered nothing: there is no snapshot to put back.
  const unread = injectRun(t, ["--mode", "paste"], { stdin: "words", types: "text/plain\n", text: "" })
  assert.equal(unread.status, 0, unread.stderr)
  assert.deepEqual(unread.copies, ["words"])
  assert.equal(unread.stdout, "")
  assert.deepEqual(unread.leftovers, [])
})

test("inject takes the text from stdin only: it never reaches an argv", (t) => {
  const secret = "my private dictated sentence 7006652"
  for (const mode of ["paste", "copy", "both"]) {
    const r = injectRun(t, ["--mode", mode], { stdin: secret, types: "text/plain\n", text: "old", universal: ["Invalid dispatcher", 0], keys: "Invalid dispatcher" })
    assert.equal(r.status, 0, r.stderr)
    assert.ok(r.copies.includes(secret), mode)
    assert.ok(!r.log.join("\n").includes("private"), mode + ": no mock saw the text in its arguments")
  }
  const argv = injectRun(t, ["--mode", "copy", secret], { stdin: "" })
  assert.equal(argv.status, 2)
  assert.deepEqual(argv.log, [])
  assert.equal(injectRun(t, ["--mode", "copy"], { stdin: "" }).status, 1, "no text is an error, not an empty copy")
  for (const bad of [[], ["--mode"], ["--mode", "type"], ["copy"]]) assert.equal(injectRun(t, bad, { stdin: "x" }).status, 2, bad.join(" "))
})

// ---------------------------------------------- omacast-transcribe --daemon

// A stand-in for the venv python: it answers the install check, then shows
// what the script handed it. No model, so this part runs everywhere.
function fakeStt(t) {
  const dir = tempDir(t, "omacast-daemon-")
  const model = path.join(dir, "models", "parakeet-tdt-0.6b-v3-ultra-int8")
  for (const d of [model, path.join(dir, "venv", "bin"), path.join(dir, "scratch")]) fs.mkdirSync(d, { recursive: true })
  for (const f of ["encoder-model.int8.onnx", "decoder_joint-model.int8.onnx", "nemo128.onnx", "vocab.txt", "config.json"]) fs.writeFileSync(path.join(model, f), "x")
  fs.writeFileSync(path.join(dir, "venv", "bin", "python"), `#!/bin/bash
[[ $2 == -c ]] && exit 0
cat >/dev/null
echo daemon-up >&2
while IFS= read -r line <&4; do printf 'idle=%s chunk=%s src=[%s] line=%s\\n' "\${14}" "$5" "$3" "$line" >&3; done
`, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, "venv", "bin", "ffmpeg"), "#!/bin/bash\nexit 0\n", { mode: 0o755 })
  return {
    dir, scratch: path.join(dir, "scratch"),
    env: { PATH: path.join(dir, "venv", "bin") + ":" + process.env.PATH, HOME: dir, OMACAST_STT_VENV: path.join(dir, "venv"), OMACAST_STT_MODELS: path.join(dir, "models"), OMACAST_STT_TMPDIR: path.join(dir, "scratch") }
  }
}

test("transcribe --daemon hands stdin and the idle timeout to the engine and rejects one-shot arguments", (t) => {
  const fx = fakeStt(t)
  const run = (args, input = "") => spawnSync(bin("omacast-transcribe"), args, { env: fx.env, cwd: fx.dir, input, encoding: "utf8" })

  const served = run(["--daemon", "--idle-timeout", "42", "--chunk-sec=30"], '{"id":"a"}\n{"id":"b"}\n')
  assert.equal(served.status, 0, served.stderr)
  assert.equal(served.stdout, 'idle=42 chunk=30 src=[] line={"id":"a"}\nidle=42 chunk=30 src=[] line={"id":"b"}\n')
  assert.equal(run(["--daemon"], "x\n").stdout, "idle=300 chunk=60 src=[] line=x\n")
  assert.deepEqual(fs.readdirSync(fx.scratch), [], "stdin EOF ends the daemon and its scratch dir")

  fs.writeFileSync(path.join(fx.dir, "talk.wav"), "x")
  for (const args of [["--daemon", "talk.wav"], ["--daemon", "--json"], ["--timestamps", "--daemon"]]) {
    const r = run(args)
    assert.equal(r.status, 2, args.join(" "))
    assert.match(r.stderr, /--daemon takes no input file/)
  }
  for (const value of ["9", "3601", "abc", "", "1e2"]) {
    const r = run(["--daemon", "--idle-timeout", value])
    assert.equal(r.status, 2, value)
    assert.match(r.stderr, /--idle-timeout must be an integer between 10 and 3600/)
  }
  assert.match(run(["--idle-timeout", "30", "talk.wav"]).stderr, /--idle-timeout needs --daemon/)
  assert.deepEqual(fs.readdirSync(fx.scratch), [])
})

test("transcribe --daemon exits 0 on SIGTERM and leaves no engine process or scratch dir", { timeout: 20000 }, async (t) => {
  const fx = fakeStt(t)
  const child = spawn(bin("omacast-transcribe"), ["--daemon"], { env: fx.env, stdio: ["pipe", "pipe", "pipe"] })
  t.after(() => child.kill("SIGKILL"))
  const stderr = lineReader(child.stderr)
  assert.equal(await stderr(), "daemon-up")
  const engine = spawnSync("pgrep", ["-f", fx.dir + "/venv/bin/python"], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean).map(Number)
  assert.equal(engine.length, 1)
  child.kill("SIGTERM")
  const [code] = await once(child, "exit")
  assert.equal(code, 0)
  assert.throws(() => process.kill(engine[0], 0), { code: "ESRCH" })
  assert.deepEqual(fs.readdirSync(fx.scratch), [])
})

// The live part needs the installed model and recorded speech; CI has neither.
const benchDir = process.env.OMACAST_BENCH_AUDIO || path.join(os.homedir(), "agents", "parakeet-bench", "audio")
const benchClips = ["pl.wav", "en.wav"].map((f) => path.join(benchDir, f))
const sttInstalled = spawnSync(bin("omacast-transcribe"), ["--probe"], { encoding: "utf8" }).status === 0
const liveSkip = !sttInstalled ? "Parakeet is not installed" : (benchClips.every((f) => fs.existsSync(f)) ? false : "no speech clips in " + benchDir)

function startDaemon(t, args) {
  const scratch = tempDir(t, "omacast-live-")
  const child = spawn(bin("omacast-transcribe"), ["--daemon", ...args], { env: { ...process.env, OMACAST_STT_TMPDIR: scratch }, stdio: ["pipe", "pipe", "ignore"] })
  t.after(() => child.kill("SIGKILL"))
  const next = lineReader(child.stdout)
  const ask = async (req) => {
    const at = process.hrtime.bigint()
    child.stdin.write(typeof req === "string" ? req : JSON.stringify(req) + "\n")
    const reply = JSON.parse(await next())
    return { reply, ms: Number(process.hrtime.bigint() - at) / 1e6 }
  }
  return { child, next, ask, scratch }
}

test("live daemon: one model load answers Polish and English requests warm, then leaves when idle", { skip: liveSkip, timeout: 90000 }, async (t) => {
  const started = process.hrtime.bigint()
  const d = startDaemon(t, ["--idle-timeout", "10"])
  assert.deepEqual(JSON.parse(await d.next()), { ready: true, engine: "onnx-asr", model: "parakeet-tdt-0.6b-v3-ultra", quantization: "int8" })
  t.diagnostic(`model load ${(Number(process.hrtime.bigint() - started) / 1e6).toFixed(0)} ms`)

  // Six seconds of each clip stand in for a dictation: already 16 kHz mono PCM, like the capture writes.
  const clips = tempDir(t, "omacast-clips-")
  const short = benchClips.map((src) => {
    const buf = fs.readFileSync(src)
    const at = buf.indexOf("data") + 8
    const pcm = buf.subarray(at, at + 6 * 32000)
    const dest = path.join(clips, path.basename(src))
    fs.writeFileSync(dest, Buffer.concat([wavHeader(pcm.length), pcm]))
    return dest
  })

  await d.ask({ id: "warm-up", path: short[0] })
  const expect = [/kadłub statku/i, /machine that the world has seen/i]
  for (const [i, clip] of short.entries()) {
    const { reply, ms } = await d.ask({ id: "short-" + i, path: clip, timestamps: false })
    assert.deepEqual(Object.keys(reply), ["id", "ok", "text", "durationSec"])
    assert.deepEqual([reply.id, reply.ok, reply.durationSec], ["short-" + i, true, 6])
    assert.match(reply.text, expect[i])
    assert.ok(fs.existsSync(clip), "a recording that needs no decoding is read in place, never removed")
    assert.ok(ms < 3000, `a warm 6 s dictation took ${ms.toFixed(0)} ms`)
    t.diagnostic(`warm ${path.basename(clip)} 6 s: ${ms.toFixed(0)} ms`)
  }
  for (const [i, clip] of benchClips.entries()) {
    const { reply, ms } = await d.ask({ id: i, path: clip, timestamps: true })
    assert.deepEqual([reply.id, reply.ok], [i, true])
    assert.match(reply.text, expect[i])
    assert.ok(reply.segments.length > 1 && reply.segments.every((s) => s.end >= s.start && s.text))
    assert.ok(ms < reply.durationSec * 1000 / 2, `${ms.toFixed(0)} ms for ${reply.durationSec} s of audio is not warm`)
    t.diagnostic(`warm ${path.basename(clip)} ${reply.durationSec} s: ${ms.toFixed(0)} ms`)
  }

  // Bad requests are answered and the daemon lives on.
  assert.deepEqual((await d.ask({ id: "gone", path: path.join(clips, "missing.wav") })).reply,
    { id: "gone", ok: false, error: "input file not found or unreadable: " + path.join(clips, "missing.wav") })
  assert.deepEqual((await d.ask({ id: "rel", path: "pl.wav" })).reply, { id: "rel", ok: false, error: "path must be an absolute file path" })
  const junk = (await d.ask("not json\n")).reply
  assert.deepEqual([junk.id, junk.ok], [null, false])
  fs.writeFileSync(path.join(clips, "noise.wav"), "this is not audio")
  const undecodable = (await d.ask({ id: "noise", path: path.join(clips, "noise.wav") })).reply
  assert.deepEqual([undecodable.id, undecodable.ok], ["noise", false])
  assert.equal((await d.ask({ id: "again", path: short[1] })).reply.ok, true)
  assert.deepEqual(fs.readdirSync(d.scratch).flatMap((s) => fs.readdirSync(path.join(d.scratch, s))), [], "each request's decoded audio is removed")

  // The idle exit is a real 10 s timer in the daemon (its smallest setting);
  // the test's own timeout caps the wait.
  const idleFrom = process.hrtime.bigint()
  const [code] = await once(d.child, "exit")
  const idleSec = Number(process.hrtime.bigint() - idleFrom) / 1e9
  assert.equal(code, 0)
  assert.ok(idleSec > 9 && idleSec < 20, `left after ${idleSec.toFixed(1)} s without a request`)
  assert.deepEqual(fs.readdirSync(d.scratch), [])
})

test("live daemon: stdin EOF ends it with exit 0 and an empty scratch dir", { skip: liveSkip, timeout: 60000 }, async (t) => {
  const d = startDaemon(t, [])
  assert.equal(JSON.parse(await d.next()).ready, true)
  d.child.stdin.end()
  const [code] = await once(d.child, "exit")
  assert.equal(code, 0)
  assert.deepEqual(fs.readdirSync(d.scratch), [])
})

// ------------------------------------------------ omacast-dictate-capture

// The capture needs numpy from the STT venv; pw-record is a mock that plays
// a synthetic tone, so no microphone is opened.
const sttVenv = process.env.OMACAST_STT_VENV || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "omacast", "stt-venv")
const captureSkip = spawnSync(path.join(sttVenv, "bin", "python"), ["-I", "-c", "import numpy"]).status === 0 ? false : "no venv with numpy at " + sttVenv

// 1 kHz sits exactly on FFT bin 32, inside band 14 of the 21 log-spaced bands.
function tone(seconds, amplitude = 0.25) {
  const pcm = Buffer.alloc(Math.round(seconds * 16000) * 2)
  for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(amplitude * 32767 * Math.sin(2 * Math.PI * 1000 * i / 16000)), i * 2)
  return pcm
}

function captureFixture(t, pcm, exitCode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-capture-"))
  // The mock goes before its pid file does, so a failed test cannot leave it holding the runner's pipes.
  t.after(() => {
    try { process.kill(Number(fs.readFileSync(path.join(dir, "pid"), "utf8")), "SIGKILL") } catch {}
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const binDir = path.join(dir, "bin")
  fs.mkdirSync(binDir)
  fs.writeFileSync(path.join(dir, "pcm"), pcm)
  if (exitCode !== undefined) fs.writeFileSync(path.join(dir, "exit"), String(exitCode))
  // Plays the PCM, then either exits or blocks like a live stream until it is signalled.
  fs.writeFileSync(path.join(binDir, "pw-record"), `#!/bin/bash
printf '%s\\n' "$*" >"$M/args"
echo $$ >"$M/pid"
cat "$M/pcm"
[[ -e $M/exit ]] && exit "$(cat "$M/exit")"
mkfifo "$M/never"
read -r _ <"$M/never"
`, { mode: 0o755 })
  const out = path.join(dir, "rec", "dictation-1.wav")
  const env = { ...process.env, PATH: binDir + ":" + process.env.PATH, M: dir, OMACAST_STT_VENV: sttVenv }
  return { dir, out, env, pid: () => Number(fs.readFileSync(path.join(dir, "pid"), "utf8")) }
}

function assertWav(file, pcm) {
  const buf = fs.readFileSync(file)
  assert.deepEqual(buf.subarray(0, 44), wavHeader(pcm.length), "a 16 kHz mono s16le RIFF/WAVE header with the final sizes")
  assert.ok(buf.subarray(44).equals(pcm), "the samples follow unchanged")
  assert.equal(mode(file), 0o600)
  assert.ok(!fs.existsSync(file + ".part"))
}

test("capture turns a 1 kHz tone into 21 levels with one hot band and stops at --max-sec with a valid WAV", { skip: captureSkip, timeout: 20000 }, (t) => {
  const pcm = tone(2)
  const fx = captureFixture(t, pcm)
  const r = spawnSync(bin("omacast-dictate-capture"), ["--out", fx.out, "--target", "mic 1", "--max-sec", "1"], { env: fx.env, encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l))
  assert.deepEqual(lines[0], { ready: true })
  assert.deepEqual(lines.slice(-2), [{ limit: true }, { done: true, durationSec: 1 }])
  const spectra = lines.slice(1, -2).map((l) => l.levels)
  assert.equal(spectra.length, 49, "one 512-sample spectrum per 20 ms hop")
  for (const levels of spectra) {
    assert.equal(levels.length, 21)
    assert.ok(levels.every((v) => typeof v === "number" && v >= 0 && v <= 1))
    assert.equal(levels.indexOf(Math.max(...levels)), 14)
    // amp 0.25 -> level (sqrt(0.25) - 0.025) * 15 = 7.125 -> 7.125 / sqrt(1 + 7.125^2)
    assert.ok(Math.abs(levels[14] - 0.99) < 0.005, String(levels[14]))
    assert.ok(levels.every((v, i) => i === 14 || v < 0.05), "the other bands stay silent: " + levels.join(" "))
    assert.deepEqual(Dictation.parseCaptureLine(JSON.stringify({ levels })).levels, levels)
  }
  assertWav(fx.out, pcm.subarray(0, 32000))
  assert.equal(mode(path.dirname(fx.out)), 0o700)
  assert.equal(fs.readFileSync(path.join(fx.dir, "args"), "utf8"), "--rate=16000 --channels=1 --format=s16 --raw --latency=20ms --target mic 1 -\n")
  assert.throws(() => process.kill(fx.pid(), 0), { code: "ESRCH" }, "pw-record is stopped at the limit")
})

test("capture finalizes the WAV on SIGTERM and SIGINT, exits 0 and leaves no pw-record behind", { skip: captureSkip, timeout: 20000 }, async (t) => {
  for (const signal of ["SIGTERM", "SIGINT"]) {
    const pcm = tone(0.5, 0.01)
    const fx = captureFixture(t, pcm)
    const child = spawn(bin("omacast-dictate-capture"), ["--out", fx.out], { env: fx.env, stdio: ["ignore", "pipe", "inherit"] })
    t.after(() => child.kill("SIGKILL"))
    const next = lineReader(child.stdout)
    assert.deepEqual(JSON.parse(await next()), { ready: true })
    // 24 overlapping spectra cover the whole half second (512-sample window, 320-sample hop).
    for (let i = 0; i < 24; i++) {
      const { levels } = JSON.parse(await next())
      // amp 0.01 -> (0.1 - 0.025) * 15 = 1.125 -> 0.747
      assert.ok(Math.abs(levels[14] - 0.747) < 0.01, String(levels[14]))
    }
    assert.ok(fs.existsSync(fx.out + ".part") && !fs.existsSync(fx.out), "the WAV appears only when it is complete")
    assert.equal(mode(fx.out + ".part"), 0o600)
    child.kill(signal)
    assert.deepEqual(JSON.parse(await next()), { done: true, durationSec: 0.5 })
    const [code] = await once(child, "exit")
    assert.equal(code, 0, signal)
    assertWav(fx.out, pcm)
    assert.throws(() => process.kill(fx.pid(), 0), { code: "ESRCH" }, signal + ": pw-record is gone")
  }
})

test("capture takes pw-record down with it even when it is killed outright", { skip: captureSkip, timeout: 20000 }, async (t) => {
  const fx = captureFixture(t, tone(0.5))
  const child = spawn(bin("omacast-dictate-capture"), ["--out", fx.out], { env: fx.env, stdio: ["ignore", "pipe", "pipe"] })
  t.after(() => child.kill("SIGKILL"))
  assert.deepEqual(JSON.parse(await lineReader(child.stdout)()), { ready: true })
  child.stderr.resume()
  child.kill("SIGKILL")
  // The mock inherited this stderr and never writes: the pipe ends only when it has exited too.
  await once(child.stderr, "end")
  assert.ok(!fs.existsSync(fx.out), "no finished WAV claims to exist")
})

test("capture reports a pw-record that dies on its own and rejects bad arguments", { skip: captureSkip, timeout: 20000 }, (t) => {
  const pcm = tone(0.25).subarray(0, 7999) // an odd byte count: the half sample is dropped
  const fx = captureFixture(t, pcm, 3)
  const r = spawnSync(bin("omacast-dictate-capture"), ["--out=" + fx.out], { env: fx.env, encoding: "utf8" })
  assert.equal(r.status, 1)
  const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l))
  assert.deepEqual(lines.slice(-2), [{ error: "pw-record stopped on its own (exit 3)" }, { done: true, durationSec: 0.25 }])
  assertWav(fx.out, pcm.subarray(0, 7998))

  const bad = (...args) => spawnSync(bin("omacast-dictate-capture"), args, { env: fx.env, encoding: "utf8" }).status
  assert.equal(bad(), 2)
  assert.equal(bad("--out", "relative.wav"), 2)
  assert.equal(bad("--out", fx.out, "--max-sec", "0"), 2)
  assert.equal(bad("--out", fx.out, "--max-sec", "3601"), 2)
  assert.equal(bad("--out", fx.out, "extra"), 2)
})

// ------------------------------------------------------------------- QML

// The text of the `{ … }` block that starts at the first `opener` in `source`.
function braceBlock(source, opener) {
  const at = source.indexOf(opener)
  assert.ok(at >= 0, opener)
  let depth = 0
  for (let i = source.indexOf("{", at); i < source.length; i++) {
    if (source[i] === "{") depth++
    else if (source[i] === "}" && --depth === 0) return source.slice(at, i + 1)
  }
  assert.fail("unbalanced " + opener)
}

test("a dictation process finishes once, after its exit code and the end of its streams, in any order", () => {
  const source = fs.readFileSync(path.join(root, "custom", "DictationService.qml"), "utf8")
  const orders = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.filter((_, j) => j !== i)).map((rest) => [x, ...rest])))
  const cases = [
    { component: "oneShotComponent", id: "shot", event: "transcribed", exitCode: 0, streams: { stdout: '{"text":"hello"}\n', stderr: "" }, want: { ok: true, text: "hello", error: "" } },
    { component: "oneShotComponent", id: "shot", event: "transcribed", exitCode: 1, streams: { stdout: "", stderr: "omacast-transcribe: no model\n" }, want: { ok: false, text: "", error: "no model" } },
    { component: "injectComponent", id: "inj", event: "delivered", exitCode: 5, streams: { stderr: "omacast-dictate-inject: no paste keystroke\n" }, want: { ok: false, error: "no paste keystroke" } },
    { component: "captureComponent", id: "cap", event: "captureDone", exitCode: 1, streams: { stderr: "omacast-dictate-capture: no microphone\n" }, want: { ok: false, durationSec: 1.5, error: "no microphone" } }
  ]
  for (const c of cases) {
    const block = braceBlock(source, "Component {\n    id: " + c.component + "\n")
    const finish = "(" + braceBlock(block, "function tryFinish() {") + ")"
    const onExited = /\n      onExited: (function\(exitCode\) \{[^\n]*\})\n/.exec(block)
    assert.ok(onExited, c.component + " onExited")
    const handlers = { exit: onExited[1] }
    for (const name in c.streams) {
      const m = new RegExp("\\n      " + name + ": StdioCollector \\{ onStreamFinished: \\{ ([^\\n]*) \\} \\}\\n").exec(block)
      assert.ok(m, c.component + " " + name + " ends with onStreamFinished")
      handlers[name] = "function(text) { " + m[1] + " }"
    }
    for (const order of orders(Object.keys(handlers))) {
      const label = c.component + " " + order.join(" > ")
      const proc = { sessionId: 7, wavPath: "/w.wav", durationSec: 1.5, errorText: "", errText: "", outText: "", code: 0, exited: false, outDone: false, errDone: false, finished: false, destroyed: 0, destroy() { this.destroyed++ } }
      const service = { _oneShot: proc, _capture: proc, _machine: { sessionId: 7 }, state: "listening", sent: [], _send(name, payload) { this.sent.push([name, payload]); return true }, _removeWav() {} }
      const context = vm.createContext({ Dictation, service, [c.id]: proc })
      proc.tryFinish = vm.runInContext(finish, context)
      const fire = (name) => vm.runInContext("(" + handlers[name] + ")", context)(name === "exit" ? c.exitCode : c.streams[name])
      order.forEach((name, i) => {
        assert.deepEqual([service.sent.length, proc.destroyed], [0, 0], label + ": nothing before " + name)
        assert.equal(service._oneShot, proc, label)
        fire(name)
        if (i < order.length - 1) assert.equal(proc.finished, false, label + ": not after " + name)
      })
      // A signal that comes twice changes nothing.
      order.forEach(fire)
      assert.deepEqual([service.sent.length, proc.destroyed], [1, 1], label)
      assert.equal(service.sent[0][0], c.event)
      assert.equal(service.sent[0][1].sessionId, 7)
      for (const key in c.want) assert.equal(service.sent[0][1][key], c.want[key], label + ": " + key)
    }
  }
  // A SplitParser has no end signal to wait for; a handler for one would stop the service from loading.
  assert.doesNotMatch(source, /SplitParser \{[^}]*onStreamFinished/)
})

test("the dictation QML imports the Quickshell modules it uses and keeps the pill off the keyboard", () => {
  const read = (f) => fs.readFileSync(path.join(root, "custom", f), "utf8")
  const service = read("DictationService.qml")
  const pill = read("DictationPill.qml")
  for (const source of [service, pill]) {
    const imports = new Set([...source.matchAll(/^import\s+([\w.]+)/gm)].map((m) => m[1]))
    if (/\bHyprland\./.test(source)) assert.ok(imports.has("Quickshell.Hyprland"))
    if (/\b(WlrLayer|WlrKeyboardFocus|WlrLayershell)\b/.test(source)) assert.ok(imports.has("Quickshell.Wayland"))
    if (/\b(Process|StdioCollector|SplitParser)\s*\{/.test(source)) assert.ok(imports.has("Quickshell.Io"))
  }
  assert.match(pill, /WlrLayershell\.keyboardFocus: WlrKeyboardFocus\.None\n/)
  assert.match(pill, /WlrLayershell\.layer: WlrLayer\.Overlay\n/)
  assert.ok(!/Exclusive|OnDemand/.test(pill), "the pill never asks for the keyboard")
  // The dictated text reaches the inject script on stdin, and no OSD or argv carries it.
  assert.match(service, /command: \[service\.binDir \+ "\/omacast-dictate-inject", "--mode", mode\]/)
  assert.match(service, /inj\.write\(inj\.text\)/)
  for (const api of ["toggle", "start", "stop", "cancel", "press", "release", "probe"]) assert.match(service, new RegExp("\\n  function " + api + "\\("), api)
  for (const prop of ["state", "levels", "lastError", "lastText", "available", "modelLabel"]) assert.match(service, new RegExp("\\n  property \\w+ " + prop + ":"), prop)
})
