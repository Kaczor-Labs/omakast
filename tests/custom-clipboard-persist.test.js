const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const vm = require("node:vm")
const { spawnSync } = require("node:child_process")
const ClipboardHistory = require("../core/ClipboardHistory.js")

const root = path.join(__dirname, "..")
const helper = path.join(root, "bin/omacast-clipboard-persist")
const backendSrc = fs.readFileSync(path.join(root, "Backend.qml"), "utf8")
const watcherSrc = fs.readFileSync(path.join(root, "services/ClipboardWatcher.qml"), "utf8")

// Every process in this file runs with stub wl-copy/wl-paste first in PATH
// and no WAYLAND_DISPLAY, so the real clipboard is never read or written.
// The wl-paste stub answers --list-types with $WL_TYPES and exit $WL_PASTE_RC,
// and swallows stdin when told to, as a careless helper would let it.
function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-persist-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bin = path.join(dir, "bin")
  fs.mkdirSync(bin)
  fs.mkdirSync(path.join(dir, "clip"))
  fs.writeFileSync(path.join(bin, "wl-paste"), `#!/bin/bash
printf 'wl-paste %s\\n' "$*" >>"$LOG"
if [[ $1 == --list-types ]]; then
  [[ \${WL_PASTE_EATS_STDIN:-} ]] && cat >/dev/null
  [[ \${WL_TYPES:-} ]] && printf '%s\\n' "$WL_TYPES"
  exit "\${WL_PASTE_RC:-0}"
fi
printf %s "\${WL_DATA:-}"
`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, "wl-copy"), `#!/bin/bash
printf 'wl-copy' >>"$LOG"; printf ' [%s]' "$@" >>"$LOG"; echo >>"$LOG"
cat >"$LOG.clipboard"
exit "\${WL_COPY_RC:-0}"
`, { mode: 0o755 })
  const log = path.join(dir, "log")
  const env = { PATH: bin + ":/usr/bin:/bin", LOG: log, XDG_RUNTIME_DIR: dir, HOME: dir }
  const which = spawnSync("bash", ["-c", "command -v wl-copy wl-paste"], { env, encoding: "utf8" })
  assert.deepEqual(which.stdout.trim().split("\n"), [path.join(bin, "wl-copy"), path.join(bin, "wl-paste")])
  return {
    dir, clip: path.join(dir, "clip"), env,
    run: (args, input, extra) => spawnSync(helper, args, { env: Object.assign({}, env, extra), input: input === undefined ? "" : input }),
    calls: () => fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [],
    clipboard: () => fs.existsSync(log + ".clipboard") ? fs.readFileSync(log + ".clipboard") : null
  }
}

const EMPTY = { WL_PASTE_RC: "1", WL_PASTE_EATS_STDIN: "1" }

test("helper is executable", () => {
  assert.ok(fs.statSync(helper).mode & 0o111)
})

test("helper leaves a clipboard that holds data, or cannot be read, alone", (t) => {
  const s = sandbox(t)
  const file = path.join(s.clip, "a.png")
  fs.writeFileSync(file, "png")
  // 0: data is there. 124: timeout fired. 2, 127: wl-paste failed some other way.
  for (const rc of ["0", "124", "2", "127"]) {
    assert.equal(s.run(["text"], "secret", { WL_PASTE_RC: rc }).status, 2, "text rc " + rc)
    assert.equal(s.run(["file", "image/png", file], undefined, { WL_PASTE_RC: rc }).status, 2, "file rc " + rc)
  }
  assert.equal(s.clipboard(), null)
  assert.deepEqual(s.calls(), Array(8).fill("wl-paste --list-types"))
})

test("text mode pipes stdin to wl-copy byte for byte and keeps it out of argv", (t) => {
  const s = sandbox(t)
  const text = "  zażółć gęślą jaźń 🙂\n\tsecond line\n\n\n"
  const r = s.run(["text"], text, EMPTY)
  assert.equal(r.status, 0, String(r.stderr))
  assert.equal(s.clipboard().toString("utf8"), text)
  assert.deepEqual(s.calls(), ["wl-paste --list-types", "wl-copy [--type] [text/plain]"])

  assert.equal(s.run(["text", "text/uri-list"], "file:///tmp/a%20b", EMPTY).status, 0)
  assert.equal(s.clipboard().toString("utf8"), "file:///tmp/a%20b")
  assert.equal(s.calls()[3], "wl-copy [--type] [text/uri-list]")
})

test("file mode feeds the file to wl-copy on stdin with its MIME type", (t) => {
  const s = sandbox(t)
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a, 0xff, 0x0a, 0x0a])
  const file = path.join(s.clip, "-odd name $(id).png")
  fs.writeFileSync(file, bytes)
  const r = s.run(["file", "image/png", file], "ignored stdin", EMPTY)
  assert.equal(r.status, 0, String(r.stderr))
  assert.deepEqual(s.clipboard(), bytes)
  assert.deepEqual(s.calls(), ["wl-paste --list-types", "wl-copy [--type] [image/png]"])
})

test("helper reports a failed wl-copy", (t) => {
  const s = sandbox(t)
  assert.equal(s.run(["text"], "x", Object.assign({ WL_COPY_RC: "1" }, EMPTY)).status, 1)
})

test("helper rejects bad arguments and unreadable files before touching the clipboard", (t) => {
  const s = sandbox(t)
  const file = path.join(s.clip, "a.png")
  fs.writeFileSync(file, "png")
  const usage = [
    [], ["image", "image/png", file], ["text", "text/plain", "extra"], ["text", "--clear"], ["text", "plain"],
    ["text", "text/plain\n--foo"], ["text", "text/$(id)"], ["file"], ["file", "image/png"], ["file", "", file],
    ["file", "-n", file], ["file", "image/png", file, "extra"]
  ]
  for (const args of usage) {
    const r = s.run(args, "secret", EMPTY)
    assert.equal(r.status, 64, JSON.stringify(args))
    assert.match(String(r.stderr), /^usage: /)
  }
  const locked = path.join(s.clip, "locked.png")
  fs.writeFileSync(locked, "png", { mode: 0o000 })
  const unreadable = [path.join(s.clip, "missing.png"), s.clip, "a.png", ""]
  if (process.getuid() !== 0) unreadable.push(locked)
  for (const p of unreadable) assert.equal(s.run(["file", "image/png", p], undefined, EMPTY).status, 66, p)
  assert.deepEqual(s.calls(), [])
  assert.equal(s.clipboard(), null)
})

// ------------------------------------------------------------ capture script

const captureScript = /readonly property string captureScript: '\n([\s\S]*?)\n'\n/.exec(watcherSrc)[1]
  .replace(/\\\n/g, "").replace(/\\'/g, "'")

function capture(s, state, input, extra) {
  const env = Object.assign({}, s.env, extra)
  if (state !== null) env.CLIPBOARD_STATE = state
  const r = spawnSync("bash", ["-c", captureScript, "omacast-clipboard", s.clip], { env, input: input || "", encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}

test("capture script reports an emptied clipboard and disarms on sensitive, cleared and uncaptured copies", (t) => {
  const s = sandbox(t)
  assert.equal(capture(s, "nil"), '{"type":"empty"}\n')
  assert.equal(capture(s, "sensitive", "hunter2"), '{"type":"disarm"}\n')
  assert.equal(capture(s, "clear"), '{"type":"disarm"}\n')
  assert.equal(capture(s, null, "x"), "")
  assert.equal(capture(s, "future-state", "x"), "")
  assert.deepEqual(s.calls(), [], "nothing is read from the clipboard for these states")

  assert.equal(capture(s, "data", "hunter2", { WL_TYPES: "text/plain\nx-kde-passwordManagerHint" }), '{"type":"disarm"}\n')
  assert.equal(capture(s, "data", "blob", { WL_TYPES: "application/x-thing" }), '{"type":"disarm"}\n')
  assert.equal(capture(s, "data", "", { WL_TYPES: "text/plain" }), '{"type":"disarm"}\n')
  assert.deepEqual(fs.readdirSync(s.clip), [], "nothing is left on disk")

  const obs = JSON.parse(capture(s, "data", "hello\n", { WL_TYPES: "text/plain" }))
  assert.deepEqual(obs, { type: "text", text: "hello\n", mime: "text/plain", hash: "b1946ac92492d2347c6235b4d2611184", bytes: 6 })
})

test("capture script reads an image copy once, by its image type", (t) => {
  const s = sandbox(t)
  fs.writeFileSync(path.join(s.dir, "bin/cat"), '#!/bin/bash\necho cat >>"$LOG"\nexec /usr/bin/cat "$@"\n', { mode: 0o755 })
  const obs = JSON.parse(capture(s, "data", "the default type", { WL_TYPES: "text/html\nimage/png", WL_DATA: "PNG" }))
  assert.deepEqual([obs.type, obs.mime, obs.bytes], ["image", "image/png", 3])
  assert.equal(fs.readFileSync(obs.path, "utf8"), "PNG")
  assert.deepEqual(s.calls(), ["wl-paste --list-types", "wl-paste --type image/png"])
  assert.deepEqual(JSON.parse(capture(s, "data", "hello", { WL_TYPES: "text/plain" })).text, "hello")
  assert.equal(s.calls().filter((c) => c === "cat").length, 1, "text still comes from stdin")
})

// ------------------------------------------------------- QML logic under vm

function qmlFunction(source, pattern, anchor) {
  const from = anchor ? source.indexOf(anchor) : 0
  assert.ok(from >= 0, anchor)
  const m = new RegExp("\\n( *)" + pattern + "\\(([^)]*)\\) \\{").exec(source.slice(from))
  assert.ok(m, pattern)
  const open = from + m.index + m[0].length
  const line = source.slice(open, source.indexOf("\n", open))
  const body = line.trim().endsWith("}") ? line.slice(0, line.lastIndexOf("}")) : source.slice(open, source.indexOf("\n" + m[1] + "}", open))
  return "(function(" + m[2] + ") {" + body + "\n})"
}

test("watcher routes empty, disarm and capture lines", () => {
  const events = []
  const watcher = {
    fresh: true,
    captured: (o) => events.push(["captured", o]),
    clipboardEmptied: () => events.push(["empty"]),
    sensitiveOrCleared: () => events.push(["disarm"]),
    message: (level) => events.push(["message", level])
  }
  const onRead = vm.runInContext(qmlFunction(watcherSrc, "onRead: function"), vm.createContext({ watcher }))
  onRead('{"type":"empty"}')
  assert.equal(watcher.fresh, false, "an empty clipboard at start uses up the initial mark")
  onRead('{"type":"text","hash":"h"}')
  onRead('{"type":"disarm"}')
  onRead("not json")
  watcher.fresh = true
  onRead('{"type":"text","hash":"h"}')
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    ["empty"], ["captured", { type: "text", hash: "h", initial: false }], ["disarm"],
    ["message", "warning"], ["disarm"], ["captured", { type: "text", hash: "h", initial: true }]
  ])
  assert.match(watcherSrc, /onExited: function\(exitCode\) \{\n[^\n]*\n\s+watcher\.sensitiveOrCleared\(\)\n\s+if \(!watcher\.wanted\) return/)
})

const CLIP = "/state/clipboard"
const SCRIPT = "/plugin/bin/omacast-clipboard-persist"

function backendHarness() {
  const removed = []
  const state = { app: { appId: "firefox", name: "Firefox" } }
  const clipboardStore = {
    loaded: true, doc: { entries: [] },
    update(mutate) { const next = JSON.parse(JSON.stringify(this.doc)); mutate(next); this.doc = next }
  }
  const persistProc = { running: false, text: "", stdinEnabled: false, command: [] }
  const backend = {
    paths: { clipboard: CLIP }, persistScriptPath: SCRIPT,
    config: { clipboardHistoryDuration: "unlimited", clipboardDisabledApplications: ["org.keepassxc.KeePassXC"] },
    persistableEntry: null, expectingPersistedHash: "", clipboardSelfHash: "", clipboardSelfAt: 0, _suppressedClipboardHashes: {},
    activeApp: () => state.app, emit() {}, log: (level, area, text) => removed.push("log " + text)
  }
  const context = vm.createContext({
    backend, clipboardStore, persistProc, ClipboardHistory,
    Quickshell: { execDetached: (argv) => removed.push(argv.join(" ")) }
  })
  for (const name of ["clipboardEntries", "clipboardEntry", "isClipboardFile", "deleteClipboardFiles", "inClipboardHistory",
    "updateClipboard", "isClipboardHashSuppressed", "recordClipboard", "disarmClipboardPersist", "persistClipboard", "clipboardAction"])
    backend[name] = vm.runInContext(qmlFunction(backendSrc, "function " + name), context)
  const exited = vm.runInContext(qmlFunction(backendSrc, "onExited: function", "id: persistProc"), context)
  return {
    backend, persistProc, removed, state,
    entries: () => JSON.parse(JSON.stringify(clipboardStore.doc.entries)),
    copy: (obs) => backend.recordClipboard(Object.assign({ type: "text", mime: "text/plain", bytes: 1 }, obs)),
    // What the helper was started with; null when it was not started.
    launch() {
      if (!persistProc.running) return null
      return { command: Array.from(persistProc.command), stdin: persistProc.stdinEnabled ? persistProc.text : null }
    },
    exit(code) { persistProc.running = false; exited(code) }
  }
}

test("a copy is re-offered once when the clipboard empties, and its echo is not a new copy", () => {
  const h = backendHarness()
  h.copy({ text: "hello\n", hash: "h1" })
  const before = h.entries()
  h.backend.persistClipboard()
  assert.deepEqual(h.launch(), { command: [SCRIPT, "text", "text/plain"], stdin: "hello\n" })
  assert.equal(h.backend.expectingPersistedHash, "h1")
  h.exit(0)
  h.copy({ text: "hello\n", hash: "h1" })
  assert.deepEqual(h.entries(), before, "no new copy count, timestamp or position")
  assert.equal(h.backend.expectingPersistedHash, "")
  assert.equal(h.backend.persistableEntry, null, "the echo does not re-arm")
  h.backend.persistClipboard()
  assert.equal(h.launch(), null)
})

test("saved images and long text are re-offered by path, only from the clipboard directory", () => {
  const h = backendHarness()
  h.copy({ type: "image", mime: "image/png", path: CLIP + "/abc.png", hash: "img" })
  h.backend.persistClipboard()
  assert.deepEqual(h.launch(), { command: [SCRIPT, "file", "image/png", CLIP + "/abc.png"], stdin: null })
  h.exit(0)

  h.copy({ text: "head", mime: "text/uri-list", path: CLIP + "/file-long.txt", hash: "long" })
  h.backend.persistClipboard()
  assert.deepEqual(h.launch(), { command: [SCRIPT, "file", "text/uri-list", CLIP + "/file-long.txt"], stdin: null })
  h.exit(0)

  for (const p of ["/etc/passwd", CLIP + "/../secret", CLIP + "-other/x.png"]) {
    h.copy({ type: "image", mime: "image/png", path: p, hash: "out" + p })
    h.backend.persistClipboard()
    assert.equal(h.launch(), null, p)
    assert.equal(h.backend.expectingPersistedHash, "")
  }
})

test("a sensitive, cleared, excluded or blank copy leaves nothing to re-offer", () => {
  const h = backendHarness()
  h.copy({ text: "old", hash: "old" })
  h.backend.disarmClipboardPersist()
  h.backend.persistClipboard()
  assert.equal(h.launch(), null, "after a disarm")

  h.copy({ text: "old", hash: "old" })
  h.state.app = { appId: "org.keepassxc.KeePassXC", name: "KeePassXC" }
  h.copy({ text: "hunter2", hash: "pw" })
  assert.equal(h.backend.persistableEntry, null)
  h.backend.persistClipboard()
  assert.equal(h.launch(), null, "after a copy from an excluded app")
  assert.deepEqual(h.entries().map((e) => e.hash), ["old"])

  h.state.app = { appId: "firefox", name: "Firefox" }
  h.copy({ text: "old", hash: "old" })
  h.copy({ text: " \n", hash: "blank" })
  h.backend.persistClipboard()
  assert.equal(h.launch(), null, "after a blank copy that never reached the history")
})

test("deleted entries are never brought back", () => {
  const h = backendHarness()
  h.copy({ text: "one", hash: "one" })
  h.backend.clipboardAction("delete-entry", h.entries()[0].id, true)
  assert.equal(h.backend.persistableEntry, null)
  h.backend.persistClipboard()
  assert.equal(h.launch(), null, "after delete-entry")

  h.copy({ text: "two", hash: "two" })
  h.backend.clipboardAction("delete-all-entries", "", true)
  assert.equal(h.backend.persistableEntry, null)
  h.backend.persistClipboard()
  assert.equal(h.launch(), null, "after delete-all-entries")

  // Deleted while the re-offer was in flight: the echo stays out and its file goes.
  h.copy({ type: "image", mime: "image/png", path: CLIP + "/gone.png", hash: "gone" })
  h.backend.persistClipboard()
  assert.ok(h.launch())
  h.backend.clipboardAction("delete-entry", h.entries()[0].id, true)
  h.exit(0)
  h.removed.length = 0
  h.copy({ type: "image", mime: "image/png", path: CLIP + "/gone.png", hash: "gone" })
  assert.deepEqual(h.entries(), [])
  assert.deepEqual(h.removed, ["rm -f -- " + CLIP + "/gone.png"])
  assert.equal(h.backend.persistableEntry, null)
})

test("a skipped or failed re-offer expects no echo, and one never overlaps another", () => {
  const h = backendHarness()
  h.copy({ text: "same", hash: "same" })
  h.backend.persistClipboard()
  h.exit(2)
  assert.equal(h.backend.expectingPersistedHash, "")
  assert.deepEqual(h.removed, [], "a skip is not worth a log line")
  h.copy({ text: "same", hash: "same" })
  assert.equal(h.entries()[0].copyCount, 2, "the same text copied again is a real copy")
  assert.equal(h.backend.persistableEntry.hash, "same")

  h.backend.persistClipboard()
  assert.ok(h.launch())
  h.copy({ text: "next", hash: "next" })
  const running = h.launch()
  h.backend.persistClipboard()
  assert.deepEqual(h.launch(), running, "no second helper while one runs")
  assert.equal(h.backend.persistableEntry, null)
  h.exit(66)
  assert.deepEqual(h.removed, ["log could not re-offer the clipboard (66)"])
})

test("the selection found at startup is armed without counting as a copy", () => {
  const h = backendHarness()
  h.copy({ text: "kept", hash: "kept" })
  const before = h.entries()
  h.backend.disarmClipboardPersist()
  h.copy({ text: "kept", hash: "kept", initial: true })
  assert.deepEqual(h.entries(), before)
  h.backend.persistClipboard()
  assert.deepEqual(h.launch(), { command: [SCRIPT, "text", "text/plain"], stdin: "kept" })
})

test("Backend wires the watcher to the helper beside it and both files lint", (t) => {
  assert.ok(backendSrc.includes('Qt.resolvedUrl("bin/omacast-clipboard-persist")'))
  assert.ok(backendSrc.includes("onClipboardEmptied: backend.persistClipboard()"))
  assert.ok(backendSrc.includes("onSensitiveOrCleared: backend.disarmClipboardPersist()"))
  assert.match(backendSrc, /id: persistProc\n\s+property string text: ""\n\s+onStarted: \{\n\s+if \(!persistProc\.stdinEnabled\) return\n\s+write\(persistProc\.text\)/)
  assert.ok(watcherSrc.includes("signal clipboardEmptied()") && watcherSrc.includes("signal sensitiveOrCleared()"))
  const qmllint = ["qmllint", "/usr/lib/qt6/bin/qmllint"].find((bin) => spawnSync(bin, ["--version"]).status === 0)
  if (!qmllint) return t.skip("qmllint is not installed")
  const r = spawnSync(qmllint, ["services/ClipboardWatcher.qml", "Backend.qml"], { cwd: root, encoding: "utf8" })
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-2000))
})
