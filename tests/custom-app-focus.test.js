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
