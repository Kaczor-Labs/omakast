var COMMANDS = [
  { slug: "maximize", title: "Maximize Window", keywords: ["wm", "window", "maximize", "full"] },
  { slug: "almost-maximize", title: "Almost Maximize Window", keywords: ["wm", "window", "almost", "95"] },
  { slug: "left-half", title: "Window Left Half", keywords: ["wm", "window", "left", "half", "split"] },
  { slug: "right-half", title: "Window Right Half", keywords: ["wm", "window", "right", "half", "split"] },
  { slug: "center-half", title: "Window Center Half", keywords: ["wm", "window", "center", "half"] },
  { slug: "first-third", title: "Window First Third", keywords: ["wm", "window", "third", "left"] },
  { slug: "center-third", title: "Window Center Third", keywords: ["wm", "window", "third", "center"] },
  { slug: "last-third", title: "Window Last Third", keywords: ["wm", "window", "third", "right"] },
  { slug: "first-two-thirds", title: "Window First Two Thirds", keywords: ["wm", "window", "two", "thirds", "left"] },
  { slug: "center-two-thirds", title: "Window Center Two Thirds", keywords: ["wm", "window", "two", "thirds", "center"] },
  { slug: "last-two-thirds", title: "Window Last Two Thirds", keywords: ["wm", "window", "two", "thirds", "right"] },
  { slug: "cozy", title: "Window Cozy (60x90%)", keywords: ["wm", "window", "cozy", "comfortable"] },
  { slug: "mini", title: "Window Mini (20x75%)", keywords: ["wm", "window", "mini", "compact"] },
  { slug: "center", title: "Center Window", keywords: ["wm", "window", "center"] },
  { slug: "toggle-float", title: "Toggle Floating Window", keywords: ["wm", "window", "float", "tile"] },
  { slug: "toggle-fullscreen", title: "Toggle Fullscreen Window", keywords: ["wm", "window", "fullscreen"] },
  { slug: "next-monitor", title: "Move Window to Next Monitor", keywords: ["wm", "window", "monitor", "display", "screen"] }
]

function normalizeOptions(raw) {
  var src = raw && typeof raw === "object" ? raw : {}
  function clampInt(val, fallback, min, max) {
    var n = Number(val)
    if (!isFinite(n)) return fallback
    return Math.max(min, Math.min(max, Math.round(n)))
  }
  return {
    outerGap: clampInt(src.outerGap, 8, 0, 64),
    innerGap: clampInt(src.innerGap, 8, 0, 64),
    borderSize: clampInt(src.borderSize, 1, 0, 8)
  }
}

function candidates() {
  return COMMANDS.map(function(c) {
    return {
      id: "wm:" + c.slug,
      type: "command",
      kind: "wm",
      title: c.title,
      subtitle: "Window Management",
      keywords: c.keywords.slice(),
      typeLabel: "Window",
      glyph: "\uf2d0",
      glyphFont: "",
      run: { action: c.slug },
      rootSearch: { when: "always" }
    }
  })
}

function workArea(monitor, outerGap) {
  if (!monitor || typeof monitor !== "object") return null
  var scale = Number(monitor.scale)
  if (!isFinite(scale) || scale <= 0) scale = 1
  var physW = Number(monitor.width) || 0
  var physH = Number(monitor.height) || 0
  if (physW <= 0 || physH <= 0) return null
  var mw = Math.round(physW / scale)
  var mh = Math.round(physH / scale)
  var tf = Number(monitor.transform || 0)
  if (tf === 1 || tf === 3 || tf === 5 || tf === 7) {
    var tmp = mw
    mw = mh
    mh = tmp
  }
  var res = Array.isArray(monitor.reserved) ? monitor.reserved : [0, 0, 0, 0]
  var rl = Number(res[0]) || 0
  var rt = Number(res[1]) || 0
  var rr = Number(res[2]) || 0
  var rb = Number(res[3]) || 0
  var gap = Math.max(0, Number(outerGap) || 0)
  var ux = (Number(monitor.x) || 0) + rl + gap
  var uy = (Number(monitor.y) || 0) + rt + gap
  var uw = Math.max(120, mw - rl - rr - 2 * gap)
  var uh = Math.max(120, mh - rt - rb - 2 * gap)
  return { x: ux, y: uy, width: uw, height: uh }
}

function computeRect(slug, area, curW, curH, innerGap) {
  var ux = area.x
  var uy = area.y
  var uw = area.width
  var uh = area.height
  var gap = Math.max(0, Number(innerGap) || 0)
  var halfW = Math.floor((uw - gap) / 2)
  var thirdW = Math.floor((uw - 2 * gap) / 3)
  var twoThirdsW = thirdW * 2 + gap

  switch (slug) {
    case "maximize":
      return { x: ux, y: uy, width: uw, height: uh }
    case "left-half":
      return { x: ux, y: uy, width: halfW, height: uh }
    case "right-half":
      return { x: ux + halfW + gap, y: uy, width: uw - halfW - gap, height: uh }
    case "center-half": {
      var chw = Math.floor(uw / 2)
      return { x: ux + Math.floor((uw - chw) / 2), y: uy, width: chw, height: uh }
    }
    case "first-third":
      return { x: ux, y: uy, width: thirdW, height: uh }
    case "center-third":
      return { x: ux + thirdW + gap, y: uy, width: thirdW, height: uh }
    case "last-third":
      return { x: ux + 2 * (thirdW + gap), y: uy, width: uw - 2 * (thirdW + gap), height: uh }
    case "first-two-thirds":
      return { x: ux, y: uy, width: twoThirdsW, height: uh }
    case "center-two-thirds":
      return { x: ux + Math.floor((uw - twoThirdsW) / 2), y: uy, width: twoThirdsW, height: uh }
    case "last-two-thirds":
      return { x: ux + uw - twoThirdsW, y: uy, width: twoThirdsW, height: uh }
    case "almost-maximize": {
      var amw = Math.round(uw * 0.95)
      var amh = Math.round(uh * 0.95)
      return { x: ux + Math.floor((uw - amw) / 2), y: uy + Math.floor((uh - amh) / 2), width: amw, height: amh }
    }
    case "cozy": {
      var cw = Math.round(uw * 0.60)
      var ch = Math.round(uh * 0.90)
      return { x: ux + Math.floor((uw - cw) / 2), y: uy + Math.floor((uh - ch) / 2), width: cw, height: ch }
    }
    case "mini": {
      var mw = Math.round(uw * 0.20)
      var mh = Math.round(uh * 0.75)
      return { x: ux + Math.floor((uw - mw) / 2), y: uy + Math.floor((uh - mh) / 2), width: mw, height: mh }
    }
    case "center": {
      var w = Math.min(curW || uw, uw)
      var h = Math.min(curH || uh, uh)
      return { x: ux + Math.floor((uw - w) / 2), y: uy + Math.floor((uh - h) / 2), width: w, height: h }
    }
    default:
      return null
  }
}

function findNextMonitor(monitors, currentMonitor) {
  var list = (Array.isArray(monitors) ? monitors : []).filter(function(m) {
    return m && m.name !== "FALLBACK" && (Number(m.width) || 0) > 0
  })
  if (list.length <= 1) return currentMonitor || list[0] || null
  list.sort(function(a, b) {
    if ((Number(a.x) || 0) !== (Number(b.x) || 0)) return (Number(a.x) || 0) - (Number(b.x) || 0)
    if ((Number(a.y) || 0) !== (Number(b.y) || 0)) return (Number(a.y) || 0) - (Number(b.y) || 0)
    return (Number(a.id) || 0) - (Number(b.id) || 0)
  })
  var idx = -1
  for (var i = 0; i < list.length; i++) {
    if (currentMonitor && list[i].id === currentMonitor.id) { idx = i; break }
  }
  return list[(idx + 1) % list.length]
}

function computeLayout(slug, monitor, activeWindow, opts, monitors) {
  if (!activeWindow || !activeWindow.address) return { ok: false, error: "No active window" }
  var options = normalizeOptions(opts)

  if (slug === "toggle-float") {
    return {
      ok: true,
      type: "toggle-float",
      luaBatch: ['dispatch hl.dsp.window.float({ action = "toggle" })'],
      fallbackBatch: ["dispatch togglefloating activewindow"]
    }
  }
  if (slug === "toggle-fullscreen") {
    return {
      ok: true,
      type: "toggle-fullscreen",
      luaBatch: ['dispatch hl.dsp.window.fullscreen({ mode = "fullscreen" })'],
      fallbackBatch: ["dispatch fullscreen 0"]
    }
  }

  var targetMonitor = monitor
  if (slug === "next-monitor") {
    var nextMon = findNextMonitor(monitors, monitor)
    if (!nextMon) return { ok: false, error: "No monitor found" }
    targetMonitor = nextMon
  }

  var area = workArea(targetMonitor, options.outerGap)
  if (!area) return { ok: false, error: "Could not resolve monitor geometry" }

  var sizeArr = Array.isArray(activeWindow.size) ? activeWindow.size : [area.width, area.height]
  var atArr = Array.isArray(activeWindow.at) ? activeWindow.at : [area.x, area.y]
  var curW = (Number(sizeArr[0]) || area.width) + 2 * options.borderSize
  var curH = (Number(sizeArr[1]) || area.height) + 2 * options.borderSize

  var visual
  if (slug === "next-monitor") {
    var srcArea = workArea(monitor, options.outerGap) || area
    var rx = (Number(atArr[0]) - srcArea.x) / Math.max(1, srcArea.width)
    var ry = (Number(atArr[1]) - srcArea.y) / Math.max(1, srcArea.height)
    var rw = curW / Math.max(1, srcArea.width)
    var rh = curH / Math.max(1, srcArea.height)
    var nw = Math.max(120, Math.min(area.width, Math.round(area.width * rw)))
    var nh = Math.max(120, Math.min(area.height, Math.round(area.height * rh)))
    var nx = Math.max(area.x, Math.min(area.x + area.width - nw, area.x + Math.round(area.width * rx)))
    var ny = Math.max(area.y, Math.min(area.y + area.height - nh, area.y + Math.round(area.height * ry)))
    visual = { x: nx, y: ny, width: nw, height: nh }
  } else {
    visual = computeRect(slug, area, curW, curH, options.innerGap)
  }
  if (!visual) return { ok: false, error: "Unknown window action: " + slug }

  var x = Math.round(visual.x + options.borderSize)
  var y = Math.round(visual.y + options.borderSize)
  var w = Math.max(100, Math.round(visual.width - 2 * options.borderSize))
  var h = Math.max(100, Math.round(visual.height - 2 * options.borderSize))

  var luaCmds = []
  var fbCmds = []
  var fs = Number(activeWindow.fullscreen || 0)
  if (fs === 1) {
    luaCmds.push('dispatch hl.dsp.window.fullscreen({ mode = "maximized", action = "unset" })')
    fbCmds.push("dispatch fullscreen 1")
  } else if (fs !== 0) {
    luaCmds.push('dispatch hl.dsp.window.fullscreen({ mode = "fullscreen", action = "unset" })')
    fbCmds.push("dispatch fullscreen 0")
  }
  if (!activeWindow.floating) {
    luaCmds.push('dispatch hl.dsp.window.float({ action = "set" })')
    fbCmds.push("dispatch setfloating activewindow")
  }
  luaCmds.push("dispatch hl.dsp.window.resize({ x = " + w + ", y = " + h + ", relative = false })")
  luaCmds.push("dispatch hl.dsp.window.move({ x = " + x + ", y = " + y + ", relative = false })")
  fbCmds.push("dispatch resizeactive exact " + w + " " + h)
  fbCmds.push("dispatch moveactive exact " + x + " " + y)

  return {
    ok: true,
    type: "rect",
    x: x,
    y: y,
    w: w,
    h: h,
    luaBatch: luaCmds,
    fallbackBatch: fbCmds
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    COMMANDS: COMMANDS,
    normalizeOptions: normalizeOptions,
    candidates: candidates,
    workArea: workArea,
    computeRect: computeRect,
    findNextMonitor: findNextMonitor,
    computeLayout: computeLayout
  }
}
