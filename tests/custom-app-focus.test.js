const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const AppFocus = require("../custom/AppFocus.js")

test("AppFocus runs in clean ES5 VM context without Node or Qt globals", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "custom", "AppFocus.js"), "utf8")
  const ctx = vm.createContext({})
  vm.runInContext(src, ctx)
  const picked = ctx.pickAppWindow(
    [{ address: "0xaa", class: "firefox", focusHistoryID: 1, mapped: true }],
    ["firefox"],
    true
  )
  assert.deepEqual(JSON.parse(JSON.stringify(picked)), {
    address: "0xaa",
    minimized: false,
    count: 1
  })
})

test("pickAppWindow picks MRU window or cycles when app is already focused", () => {
  const clients = [
    { address: "0x10", class: "foot", focusHistoryID: 0, mapped: true, workspace: { name: "2" }, pid: 100 },
    { address: "0x20", class: "foot", focusHistoryID: 3, mapped: true, workspace: { name: "special:minimized" }, pid: 101 },
    { address: "0x30", class: "zen", focusHistoryID: 1, mapped: true, workspace: { name: "1" }, pid: 200 }
  ]

  assert.deepEqual(AppFocus.pickAppWindow(clients, ["zen"], true), {
    address: "0x30",
    minimized: false,
    count: 1
  })

  assert.deepEqual(AppFocus.pickAppWindow(clients, ["foot"], true), {
    address: "0x20",
    minimized: true,
    count: 2
  })

  assert.deepEqual(AppFocus.pickAppWindow(clients, ["foot"], false), {
    address: "0x10",
    minimized: false,
    count: 2
  })
})

test("runningAppClassSet, isAppRunning, and appTargets detect webapps and valid targets", () => {
  const clients = [
    { address: "0x1", class: "chrome-example.org__app-Default", focusHistoryID: 0, mapped: true, pid: 500 },
    { address: "bad", class: "firefox", focusHistoryID: 1, mapped: true, pid: 1 },
    { address: "0x2", class: "firefox", focusHistoryID: 2, mapped: true, pid: 501 },
    { address: "0x3", class: "hiddenapp", mapped: false, pid: 502 }
  ]
  const running = AppFocus.runningAppClassSet(clients)
  assert.equal(AppFocus.isAppRunning({ kind: "app", windowKeys: ["webapp:example.org/app"] }, running), true)
  assert.equal(AppFocus.isAppRunning({ kind: "app", windowKeys: ["hiddenapp"] }, running), false)
  assert.equal(AppFocus.isAppRunning({ kind: "builtin", windowKeys: ["firefox"] }, running), false)

  assert.deepEqual(AppFocus.appTargets(clients, ["firefox"]), {
    addresses: ["0x2"],
    pids: [501]
  })
})

// QML method sample: "  function open(candidate) {\n  }".
function qmlFunction(text, name) {
  const start = text.indexOf("  function " + name + "(")
  assert.ok(start >= 0, name)
  return text.slice(start, text.indexOf("\n  }", start) + 4)
}

function focuserHarness(warmClients) {
  const text = fs.readFileSync(path.join(__dirname, "..", "services", "AppFocuser.qml"), "utf8")
  const dispatched = []
  const launched = []
  const Hyprland = { dispatch: (d) => dispatched.push(d), activeToplevel: null, focusedMonitor: { activeWorkspace: { id: 3 } } }
  const focusRetry = { running: false, restart() { this.running = true }, stop() { this.running = false } }
  const clients = { running: false }
  const service = {
    focusExisting: true, cycleWhenFocused: true, pending: null, queued: null, launcherHasKeyboard: false,
    focusing: null, classicDispatch: false, windowBridge: { warmClients },
    launchRequested: (candidate) => launched.push(candidate.id)
  }
  const ctx = vm.createContext({ service, Hyprland, AppFocus, clients, focusRetry, handoffTimeout: { stop() {}, restart() {} } })
  for (const name of ["open", "resolve", "focusWindow", "flush", "drop", "dispatchFocus", "sendFocus", "focusLanded", "checkFocus"]) {
    vm.runInContext(qmlFunction(text, name), ctx)
    service[name] = ctx[name]
  }
  return { service, Hyprland, focusRetry, clients, dispatched, launched }
}

test("AppFocuser picks from the warm window list without hyprctl and asks hyprctl when it is not warm", () => {
  let warm = [
    { address: "0xAB", class: "foot", focusHistoryID: 2, mapped: true, workspace: { name: "special:minimized" } },
    { address: "0xcd", class: "zen", focusHistoryID: 0, mapped: true, workspace: { name: "1" } }
  ]
  const asked = []
  const h = focuserHarness((maxAgeMs) => { asked.push(maxAgeMs); return warm })
  h.service.open({ id: "app:foot", windowKeys: ["foot"] })
  assert.deepEqual(asked, [1000])
  assert.equal(h.clients.running, false)
  assert.deepEqual(h.dispatched, [
    'hl.dsp.window.move({ workspace = "3", window = "address:0xAB" })',
    'hl.dsp.focus({ window = "address:0xAB" })'
  ])
  assert.equal(h.focusRetry.running, true)
  // Quickshell reports the address without 0x; another window turning active changes nothing.
  h.Hyprland.activeToplevel = { address: "cd" }
  h.service.checkFocus(false)
  assert.equal(h.dispatched.length, 2)
  h.Hyprland.activeToplevel = { address: "ab" }
  h.service.checkFocus(false)
  assert.equal(h.dispatched[2], 'hl.dsp.window.alter_zorder({ mode = "top", window = "address:0xAB" })')
  assert.equal(h.focusRetry.running, false)
  assert.equal(h.service.focusing, null)
  assert.equal(h.service.classicDispatch, false)

  h.service.open({ id: "app:gone", windowKeys: ["gone"] })
  assert.deepEqual(h.launched, ["app:gone"])
  assert.equal(h.clients.running, false)

  warm = null
  h.service.open({ id: "app:zen", windowKeys: ["zen"] })
  assert.equal(h.clients.running, true)
  assert.equal(h.service.pending.id, "app:zen")
  assert.equal(h.dispatched.length, 3)
})

test("AppFocuser retries with the classic dispatcher, remembers the form that landed, and gives up after ten tries", () => {
  const h = focuserHarness(() => null)
  h.service.dispatchFocus("0x1", false)
  h.service.checkFocus(true)
  assert.deepEqual(h.dispatched, ['hl.dsp.focus({ window = "address:0x1" })', "focuswindow address:0x1"])
  h.Hyprland.activeToplevel = { address: "0x1" }
  h.service.checkFocus(true)
  assert.equal(h.dispatched[2], "alterzorder top,address:0x1")
  assert.equal(h.service.classicDispatch, true)

  h.dispatched.length = 0
  h.service.dispatchFocus("0x2", true)
  assert.deepEqual(h.dispatched, ["movetoworkspacesilent 3,address:0x2", "focuswindow address:0x2"])
  for (let tick = 0; tick < 12; tick++) h.service.checkFocus(true)
  assert.equal(h.dispatched.filter((d) => /focus/.test(d)).length, 10)
  assert.equal(h.dispatched.filter((d) => /zorder/.test(d)).length, 0)
  assert.equal(h.service.focusing, null)
  assert.equal(h.focusRetry.running, false)

  h.dispatched.length = 0
  for (const bad of ['0x1" }) hl.exec("x', "0xZZ", "", null]) h.service.dispatchFocus(bad, false)
  assert.deepEqual(h.dispatched, [])
})
