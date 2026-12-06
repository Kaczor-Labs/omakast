const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const { spawnSync } = require("node:child_process")
const path = require("node:path")
const vm = require("node:vm")

const source = fs.readFileSync(path.join(__dirname, "../ui/LauncherWindow.qml"), "utf8")

function body(signature, text = source) {
  const start = text.indexOf(signature)
  assert.ok(start >= 0, signature)
  const open = text.indexOf("{", start) + 1
  const end = text.indexOf("\n  }", open)
  return "(function() {\n" + text.slice(open, end) + "\n})()"
}

function harness(text) {
  let next = 16
  const Qt = new Proxy({ NoModifier: 0, ControlModifier: 1, ShiftModifier: 2, AltModifier: 4, MetaModifier: 8 }, {
    get(target, key) { if (!(key in target)) target[key] = next++; return target[key] }
  })
  const changes = []
  const window = {
    query: "prefix ", actionPanelOpen: false, view: { kind: "root" }, historyIndex: 0, argFocus: -1, argDefs: [],
    rebuild: reset => changes.push(reset), isTyping: () => false,
    isActionPanelKey: () => false, direction: () => 0, superOnly: () => false
  }
  const actionPanel = { item: { filter: "" } }
  const clipboardInput = { text: "", clear() { this.text = "" }, paste() { this.text = text } }
  const context = vm.createContext({ Qt, window, actionPanel, clipboardInput, Util: { editsFilter: () => false } })
  window.setQuery = next => {
    context.next = next
    vm.runInContext(body("function setQuery(next)"), context)
  }
  window.pasteClipboard = () => vm.runInContext(body("function pasteClipboard()"), context)
  window.insertText = text => {
    context.text = text
    vm.runInContext(body("function insertText(text)"), context)
  }
  return {
    Qt, window, actionPanel, clipboardInput, changes,
    press(key, modifiers) {
      context.event = { key: Qt["Key_" + key], modifiers }
      return vm.runInContext(body("function handleKey(event)"), context)
    }
  }
}

test("both Omarchy paste shortcuts insert text once without activating a result", () => {
  for (const [key, modifier] of [["V", "ControlModifier"], ["Insert", "ShiftModifier"]]) {
    const h = harness("12+34")
    assert.equal(h.press(key, h.Qt[modifier]), true)
    assert.equal(h.window.query, "prefix 12+34")
    assert.equal(h.window.historyIndex, -1)
    assert.deepEqual(h.changes, [true])
    assert.equal(h.clipboardInput.text, "")
  }
})

test("Ctrl+Shift+V pastes like Ctrl+V", () => {
  const h = harness("12+34")
  assert.equal(h.press("V", h.Qt.ControlModifier | h.Qt.ShiftModifier), true)
  assert.equal(h.window.query, "prefix 12+34")
})

test("paste goes into a focused argument pill, not the query", () => {
  const h = harness("oma cast")
  h.window.argFocus = 0
  h.window.argDefs = [{ name: "query" }]
  h.window.argValues = { query: "about " }
  h.press("V", h.Qt.ControlModifier)
  assert.equal(h.window.argValues.query, "about oma cast")
  assert.equal(h.window.query, "prefix ")
})

test("paste keeps Unicode and markup literal and flattens line breaks", () => {
  const h = harness("<b>你好</b> $(id)\r\nsecond\nthird\u2028fourth\u2029fifth")
  h.press("V", h.Qt.ControlModifier)
  assert.equal(h.window.query, "prefix <b>你好</b> $(id) second third fourth fifth")
})

test("empty or non-text clipboard leaves the query and history unchanged", () => {
  const h = harness("")
  assert.equal(h.press("Insert", h.Qt.ShiftModifier), true)
  assert.equal(h.window.query, "prefix ")
  assert.equal(h.window.historyIndex, 0)
  assert.deepEqual(h.changes, [])
})

test("clipboard paste also works in submenu queries and alias editing", () => {
  const h = harness("some text\nwith\tspaces")
  h.window.view.kind = "menu"
  h.press("V", h.Qt.ControlModifier)
  assert.equal(h.window.query, "prefix some text with\tspaces")
  h.window.view.kind = "alias"
  h.window.query = ""
  h.press("Insert", h.Qt.ShiftModifier)
  assert.equal(h.window.query, "sometextwithspaces")
})

test("action-panel paste edits its filter without changing the query", () => {
  const h = harness("Copy\nResult")
  h.window.actionPanelOpen = true
  h.actionPanel.item.filter = "Find "
  h.press("V", h.Qt.ControlModifier)
  assert.equal(h.actionPanel.item.filter, "Find Copy Result")
  assert.equal(h.window.query, "prefix ")
  assert.deepEqual(h.changes, [])
})

test("unrelated V and Insert shortcuts never read the clipboard", () => {
  for (const [key, modifier] of [["V", "NoModifier"], ["V", "AltModifier"], ["V", "MetaModifier"], ["Insert", "ControlModifier"]]) {
    const h = harness("must not paste")
    h.press(key, h.Qt[modifier])
    assert.equal(h.window.query, "prefix ")
    assert.deepEqual(h.changes, [])
  }
})

test("input-method text (fcitx5, dictation) inserts like a paste, without the clipboard", () => {
  const h = harness("clipboard stays out of it")
  h.window.insertText("Ask not what\nyour country can do.")
  assert.equal(h.window.query, "prefix Ask not what your country can do.")
  assert.deepEqual(h.changes, [true])
  h.window.insertText("")
  assert.deepEqual(h.changes, [true])
})

// ------------------------------------------------------- ClipboardWriter

const writerSource = fs.readFileSync(path.join(__dirname, "../services/ClipboardWriter.qml"), "utf8")

function writerHarness(launcherHasKeyboard) {
  const failures = []
  const writer = { launcherHasKeyboard, queued: null, awaitingHandoff: false, copyScript: "COPY", pasteScript: "PASTE", failed: m => failures.push(m) }
  const proc = { running: false }
  const keys = { running: false }
  const handoffTimeout = { armed: false, restart() { this.armed = true }, stop() { this.armed = false } }
  const context = vm.createContext({ writer, proc, keys, handoffTimeout })
  for (const [name, param] of [["send", "item"], ["copied", "exitCode"], ["sendKeys", ""], ["next", ""]]) {
    writer[name] = arg => {
      if (param) context[param] = arg
      return vm.runInContext(body("function " + name + "(" + param + ")", writerSource), context)
    }
  }
  const paste = () => {
    writer.send({ text: "hi", mime: "", paste: true })
    assert.deepEqual([...proc.command], ["bash", "-c", "COPY", "omacast-copy", "", ""], "the copy starts at once, without a login shell")
    assert.equal(proc.running, true)
    proc.running = false
  }
  return { writer, proc, keys, handoffTimeout, failures, paste }
}

test("a paste copies at once and sends its keystroke when the launcher gives the keyboard back", () => {
  const h = writerHarness(true)
  h.paste()
  h.writer.copied(0)
  assert.equal(h.keys.running, false, "the launcher still holds the keyboard")
  assert.equal(h.handoffTimeout.armed, true, "a handoff that never reports back is covered")
  h.writer.send({ text: "later", mime: "", paste: false })
  assert.equal(h.proc.running, false, "a copy made meanwhile waits behind the keystroke")
  h.writer.launcherHasKeyboard = false
  h.writer.sendKeys()
  assert.equal(h.keys.running, true)
  assert.equal(h.handoffTimeout.armed, false)
  h.keys.running = false
  h.writer.next()
  assert.equal(h.proc.running, true)
  assert.equal(h.writer.queued, null)
  assert.match(writerSource, /onLauncherHasKeyboardChanged: if \(!writer\.launcherHasKeyboard\) writer\.sendKeys\(\)/)
  assert.match(writerSource, /id: handoffTimeout\n\s+interval: 250\n\s+onTriggered: writer\.sendKeys\(\)/)

  const released = writerHarness(false)
  released.paste()
  released.writer.copied(0)
  assert.equal(released.keys.running, true, "nothing to wait for")
  released.keys.running = false
  released.writer.sendKeys()
  assert.equal(released.keys.running, false, "one keystroke per paste")

  const failed = writerHarness(true)
  failed.paste()
  failed.writer.copied(1)
  assert.deepEqual(failed.failures, ["Could not copy to the clipboard"])
  assert.deepEqual([failed.keys.running, failed.writer.awaitingHandoff, failed.handoffTimeout.armed], [false, false, false])

  const copy = writerHarness(true)
  copy.writer.send({ text: "hi", mime: "", paste: false })
  copy.proc.running = false
  copy.writer.copied(0)
  assert.deepEqual([copy.keys.running, copy.writer.awaitingHandoff], [false, false], "a plain copy sends no key")
})

// Stub wl-copy and wtype come first in PATH: no real clipboard, no real keys.
test("the keystroke step sends the paste key without copying again", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-paste-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const tool of ["wl-copy", "wtype"]) fs.writeFileSync(path.join(dir, tool), `#!/bin/bash\necho "${tool} $*" >>"$LOG"\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, "hyprctl"), "#!/bin/bash\necho '{\"class\":\"kitty\"}'\n", { mode: 0o755 })
  const script = writerSource.match(/property string pasteScript: '([^']*)'/)[1]
  const r = spawnSync("bash", ["-c", script, "omacast-paste"], {
    input: "", encoding: "utf8",
    env: { ...process.env, LOG: path.join(dir, "log"), OMACAST_COPIED: "1", WAYLAND_DISPLAY: "", PATH: dir + ":" + process.env.PATH }
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readFileSync(path.join(dir, "log"), "utf8"), "wtype -M ctrl -M shift -k v -m shift -m ctrl\n")
  assert.doesNotMatch(script, /sleep/, "no fixed wait before the key")
  assert.match(writerSource, /id: keys\n\s+command: \["bash", "-c", writer\.pasteScript, "omacast-paste"\]\n\s+environment: \(\{ OMACAST_COPIED: "1" \}\)/)
})
