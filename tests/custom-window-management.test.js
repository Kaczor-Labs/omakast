const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const WM = require("../custom/WindowManagement.js")

test("WindowManagement runs in clean ES5 VM context without Node or Qt globals", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "custom", "WindowManagement.js"), "utf8")
  const ctx = vm.createContext({})
  vm.runInContext(src, ctx)
  assert.equal(ctx.COMMANDS.length, 17)
})

test("computeLayout matches HiDPI Retina workArea, reserved bar, and gap math", () => {
  const mbaMonitor = {
    id: 0,
    name: "eDP-1",
    x: 0,
    y: 0,
    width: 2560,
    height: 1664,
    scale: 2.0,
    transform: 0,
    reserved: [0, 32, 0, 0]
  }
  const active = { address: "0x123", monitor: 0, floating: false, fullscreen: 0, size: [900, 600], at: [100, 100] }

  const area = WM.workArea(mbaMonitor, 8)
  // Logical: 1280x832, minus top 32 bar -> 800, minus 2*8 gaps -> 1264x784 at (8, 40)
  assert.deepEqual(area, { x: 8, y: 40, width: 1264, height: 784 })

  const maxRes = WM.computeLayout("maximize", mbaMonitor, active, { outerGap: 8, innerGap: 8, borderSize: 1 })
  assert.equal(maxRes.ok, true)
  assert.equal(maxRes.x, 9)
  assert.equal(maxRes.y, 41)
  assert.equal(maxRes.w, 1262)
  assert.equal(maxRes.h, 782)
  assert.ok(maxRes.luaBatch.some((c) => c.includes('float({ action = "set" })')))

  const leftRes = WM.computeLayout("left-half", mbaMonitor, active, { outerGap: 8, innerGap: 8, borderSize: 1 })
  const rightRes = WM.computeLayout("right-half", mbaMonitor, active, { outerGap: 8, innerGap: 8, borderSize: 1 })
  // Left width + border*2 + innerGap + Right width + border*2 == 1264
  assert.equal((leftRes.w + 2) + 8 + (rightRes.w + 2), 1264)
})

test("computeLayout supports rotated displays, fullscreen unset, toggle commands, and next-monitor", () => {
  const m1 = { id: 0, x: 0, y: 0, width: 1920, height: 1080, scale: 1, transform: 0, reserved: [0, 0, 0, 0] }
  const m2 = { id: 1, x: 1920, y: 0, width: 1080, height: 1920, scale: 1, transform: 1, reserved: [0, 0, 0, 0] }
  const win = { address: "0xabc", monitor: 0, floating: true, fullscreen: 2, at: [960, 0], size: [900, 500] }

  const rotatedArea = WM.workArea(m2, 0)
  assert.deepEqual(rotatedArea, { x: 1920, y: 0, width: 1920, height: 1080 })

  const nextRes = WM.computeLayout("next-monitor", m1, win, { outerGap: 8, innerGap: 8, borderSize: 1 }, [m1, m2])
  assert.equal(nextRes.ok, true)
  assert.ok(nextRes.x >= 1928)
  assert.ok(nextRes.luaBatch[0].includes('fullscreen({ mode = "fullscreen", action = "unset" })'))

  const tog = WM.computeLayout("toggle-float", m1, win)
  assert.equal(tog.type, "toggle-float")
  assert.equal(WM.computeLayout("maximize", m1, {}).ok, false)
})
