const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const source = fs.readFileSync(path.join(__dirname, "../ui/LauncherWindow.qml"), "utf8")

// The launcher's own functions against a stand-in window. A search answers when the test calls answer().
function harness() {
  const clock = { now: 1000 }, searches = [], requests = [], model = []
  const rows = { get count() { return model.length }, get: i => model[i] }
  const window = {
    stack: [{ kind: "root", title: "Omakast", query: "" }], query: "", rootFilter: "all", activeFilter: "all", grid: false,
    searchSerial: 0, searchPending: false, builtRootKey: "", queuedPerform: null, queryArmed: false, historyIndex: -1,
    selectedIndex: -1, selectedRow: null, actionPanelOpen: false, actions: [], argDefs: [], argValues: {},
    alert: null, aboutOpen: false, dropdownOpen: false, toastPanelOpen: false,
    shown: false, contentDirty: false, viewFresh: false, clipboardFilter: "all", argFocus: -1,
    closePopups() {}, refreshRunning() {}, nextSelectable() { return -1 },
    get view() { return this.stack[this.stack.length - 1] },
    get atRoot() { return this.stack.length === 1 },
    backend: {
      candidatesRevision: 1, storeRevision: 1,
      cancelSearch() {},
      searchAsync(data, callback) { searches.push(callback) },
      callSync() { return { ok: true, data: [{ id: "open" }, { id: "copy" }] } }
    },
    select(index) { this.selectedIndex = index; this.selectedRow = index >= 0 ? { ...model[index] } : null },
    applySearch(result) {
      model.splice(0, model.length, ...result.data.map(id => ({ rowKind: "item", itemId: id })))
      this.select(model.length ? 0 : -1)
    },
    request(payload) { requests.push(payload.id + " " + payload.action + " " + payload.query) }
  }
  const context = vm.createContext({ window, rows, Rows: { update() {} }, pointerGate: { reset() {} }, actionPanel: { item: null }, popTimer: { stop() {} }, Qt: { callLater() {} }, Date: { now: () => clock.now } })
  for (const name of ["rootKey", "rebuild", "forgetPending", "queuePerform", "runQueued", "actionsForSelected", "perform", "performNth", "performIfOffered", "toggleActionPanel", "setQuery", "isSelectable", "nthItem", "prepare", "openView", "popToRoot", "insertText"]) {
    const start = source.indexOf("  function " + name + "(")
    assert.ok(start >= 0, "missing function: " + name)
    vm.runInContext(source.slice(start, source.indexOf("\n  }", start) + 4).trim(), context)
    window[name] = context[name]
  }
  return { window, clock, requests, searches, answer: ids => searches.at(-1)({ ok: true, data: ids }) }
}

test("↵ pressed while a search is in flight runs once, on that search's answer", () => {
  const h = harness()
  h.window.setQuery("fir")
  h.window.performNth(0)
  assert.deepEqual(h.requests, [], "nothing runs on the rows of the previous query")
  h.answer(["app:firefox", "app:files"])
  h.answer(["app:firefox", "app:files"])
  assert.deepEqual(h.requests, ["app:firefox open fir"])
})

test("a queued ↵ follows a refresh of its query and dies with a new query or a late answer", () => {
  const h = harness()
  h.window.setQuery("fir")
  h.window.performNth(1)
  h.window.backend.candidatesRevision++
  h.window.rebuild(false)
  h.searches[0]({ ok: true, data: ["app:stale"] })
  assert.deepEqual(h.requests, [], "the cancelled search cannot run it")
  h.answer(["app:firefox"])
  assert.deepEqual(h.requests, ["app:firefox copy fir"])

  h.window.setQuery("fire")
  h.window.performNth(0)
  h.window.setQuery("firef")
  h.answer(["app:firefox"])
  h.window.setQuery("firefo")
  h.window.performNth(0)
  h.clock.now += 1000
  h.answer(["app:firefox"])
  assert.equal(h.requests.length, 1, "a new query and a one-second-old ↵ are both dropped")
})

test("Ctrl+K, Ctrl+1–9 and a row's own action wait for the answer too", () => {
  const h = harness()
  h.window.setQuery("a")
  h.window.toggleActionPanel()
  assert.equal(h.window.actionPanelOpen, false)
  h.answer(["app:a", "app:b"])
  assert.equal(h.window.actionPanelOpen, true)
  assert.equal(h.window.actions.length, 2)
  h.window.actionPanelOpen = false

  h.window.rebuild(false)
  h.window.queuePerform("action", { actionId: "open", nth: 2 })
  h.answer(["app:c", "app:d"])
  assert.deepEqual(h.requests, ["app:d open a"], "Ctrl+2 opens the second row of the answer")

  h.window.rebuild(false)
  h.window.perform("copy", 1)
  h.answer(["app:e", "app:d"])
  h.window.rebuild(false)
  h.window.perform("copy", 0)
  h.answer(["app:f"])
  assert.deepEqual(h.requests.slice(1), ["app:d copy a"], "a row's action runs only while the answer still holds that row")
})

test("a view hotkey builds its view once, and a reopen rebuilds only what can have gone stale", () => {
  const h = harness()
  const reopen = () => { h.window.prepare({}); return h.searches.length }
  h.window.openView({ kind: "clipboard", title: "Clipboard History" })
  assert.equal(h.window.stack.length, 2)
  assert.equal(reopen(), 1, "showing the window adds no second build")
  h.answer(["clip:1"])
  assert.equal(reopen(), 2, "a kept Clipboard History may hold a new copy")

  h.window.openView({ kind: "emoji", title: "Emoji & Symbols" })
  h.answer([])
  assert.equal(reopen(), 3)
  assert.equal(reopen(), 3, "an emoji list cannot go stale")
  h.window.contentDirty = true
  assert.equal(reopen(), 4, "unless something changed while hidden")
  assert.equal(h.window.contentDirty, false)

  h.window.popToRoot()
  h.answer(["app:a"])
  assert.equal(reopen(), 5, "an unchanged empty root is reused")
  assert.equal(h.window.queryArmed, false)
  h.window.setQuery("time in tokyo")
  h.answer(["calc"])
  assert.equal(reopen(), 7, "a kept query gets a fresh answer")
})

test("a reopened query is selected: typed or pasted text replaces it", () => {
  const h = harness()
  h.window.setQuery("fire")
  h.answer(["app:firefox"])
  h.window.prepare({})
  assert.equal(h.window.queryArmed, true)
  h.window.insertText("term")
  assert.equal(h.window.query, "term")
  assert.equal(h.window.queryArmed, false)
  h.window.insertText("inal")
  assert.equal(h.window.query, "terminal")
})
