function firstNonEmpty() {
  for (var i = 0; i < arguments.length; i++) {
    var v = arguments[i]
    if (v !== undefined && v !== null) {
      var s = String(v).trim()
      if (s) return s
    }
  }
  return ""
}

function normalizeWindows(clients, opts) {
  var raw = clients
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw) } catch (e) { return [] }
  }
  if (!Array.isArray(raw)) return []

  var out = []
  for (var i = 0; i < raw.length; i++) {
    var c = raw[i]
    if (!c || typeof c !== "object" || c.mapped === false) continue
    var address = c.address !== undefined && c.address !== null ? String(c.address).trim() : ""
    if (!address) continue

    var appClass = firstNonEmpty(c.class, c.initialClass)
    var title = firstNonEmpty(c.title, c.initialTitle, appClass, address)
    var workspaceId = null
    var workspaceName = ""
    if (c.workspace && typeof c.workspace === "object") {
      if (typeof c.workspace.id === "number" && isFinite(c.workspace.id)) workspaceId = c.workspace.id
      if (c.workspace.name !== undefined && c.workspace.name !== null) workspaceName = String(c.workspace.name)
      else if (workspaceId !== null) workspaceName = String(workspaceId)
    } else if (typeof c.workspace === "number" && isFinite(c.workspace)) {
      workspaceId = c.workspace
      workspaceName = String(c.workspace)
    }

    var focusHistoryID = typeof c.focusHistoryID === "number" && isFinite(c.focusHistoryID) ? c.focusHistoryID : null
    var pid = typeof c.pid === "number" && isFinite(c.pid) ? c.pid : null

    out.push({
      id: "window:" + address,
      address: address,
      title: title,
      appClass: appClass,
      workspaceId: workspaceId,
      workspaceName: workspaceName,
      minimized: workspaceName === "special:minimized",
      floating: !!c.floating,
      fullscreen: !!c.fullscreen,
      focusHistoryID: focusHistoryID,
      focused: focusHistoryID === 0,
      pid: pid
    })
  }

  out.sort(function(a, b) {
    var aHasF = a.focusHistoryID !== null
    var bHasF = b.focusHistoryID !== null
    if (aHasF !== bHasF) return aHasF ? -1 : 1
    if (aHasF && a.focusHistoryID !== b.focusHistoryID) return a.focusHistoryID - b.focusHistoryID

    var aHasW = a.workspaceId !== null
    var bHasW = b.workspaceId !== null
    if (aHasW !== bHasW) return aHasW ? -1 : 1
    if (aHasW && a.workspaceId !== b.workspaceId) return a.workspaceId - b.workspaceId

    return a.address < b.address ? -1 : (a.address > b.address ? 1 : 0)
  })

  return out
}

function appNameMap(appLibrary) {
  var map = {}
  if (!appLibrary) return map
  try {
    var rows = typeof appLibrary.sortedEntries === "function" ? appLibrary.sortedEntries("") : null
    if (!Array.isArray(rows)) return map
    for (var i = 0; i < rows.length; i++) {
      var entry = rows[i] && rows[i].entry ? rows[i].entry : rows[i]
      if (!entry || !entry.name) continue
      if (entry.id) map[String(entry.id).toLowerCase()] = String(entry.name)
      if (entry.startupClass) map[String(entry.startupClass).toLowerCase()] = String(entry.name)
    }
  } catch (e) {}
  return map
}

function compareMru(a, b) {
  var aHas = typeof a.focusHistoryID === "number" && isFinite(a.focusHistoryID)
  var bHas = typeof b.focusHistoryID === "number" && isFinite(b.focusHistoryID)
  if (aHas !== bHas) return aHas ? -1 : 1
  if (aHas && a.focusHistoryID !== b.focusHistoryID) return a.focusHistoryID - b.focusHistoryID
  return a.idx - b.idx
}

function filterWindows(entries, query, appLibrary) {
  if (!Array.isArray(entries)) return []
  var q = String(query || "").trim().toLowerCase()
  if (!q) return entries.slice()

  var tokens = q.split(/\s+/).filter(function(t) { return t.length > 0 })
  var namesByClass = appNameMap(appLibrary)
  var matched = []

  for (var i = 0; i < entries.length; i++) {
    var e = entries[i]
    if (!e) continue
    var titleL = String(e.title || "").toLowerCase()
    var classL = String(e.appClass || "").toLowerCase()
    var wsL = String(e.workspaceName || "").toLowerCase()
    var appNameL = classL && namesByClass[classL] ? namesByClass[classL].toLowerCase() : ""
    var tags = []
    if (e.minimized) tags.push("minimized")
    if (e.floating) tags.push("floating")
    if (e.fullscreen) tags.push("fullscreen")

    var fields = [titleL, classL, wsL]
    if (appNameL) fields.push(appNameL)
    for (var t = 0; t < tags.length; t++) fields.push(tags[t])

    var allMatch = true
    for (var k = 0; k < tokens.length; k++) {
      var tok = tokens[k]
      var tokOk = false
      for (var f = 0; f < fields.length; f++) {
        if (fields[f].indexOf(tok) >= 0) {
          tokOk = true
          break
        }
      }
      if (!tokOk) {
        allMatch = false
        break
      }
    }
    if (!allMatch) continue

    var tier = 0
    if (titleL.indexOf(q) === 0 || classL.indexOf(q) === 0 || (appNameL && appNameL.indexOf(q) === 0)) {
      tier = 4
    } else if (titleL.indexOf(q) >= 0 || classL.indexOf(q) >= 0 || (appNameL && appNameL.indexOf(q) >= 0)) {
      tier = 3
    } else if (tokens.every(function(tok) { return titleL.indexOf(tok) >= 0 || classL.indexOf(tok) >= 0 || (appNameL && appNameL.indexOf(tok) >= 0) })) {
      tier = 3
    } else if (wsL && (wsL.indexOf(q) >= 0 || tokens.some(function(tok) { return wsL.indexOf(tok) >= 0 }))) {
      tier = 2
    } else {
      tier = 1
    }

    matched.push({
      entry: e,
      tier: tier,
      focusHistoryID: e.focusHistoryID,
      idx: i
    })
  }

  matched.sort(function(a, b) {
    if (a.tier !== b.tier) return b.tier - a.tier
    return compareMru(a, b)
  })

  return matched.map(function(m) { return m.entry })
}

function windowSubtitle(e) {
  var parts = []
  if (e.appClass) parts.push(e.appClass)
  if (e.minimized) {
    parts.push("Minimized")
  } else if (e.workspaceName) {
    parts.push(/^\d+$/.test(e.workspaceName) ? "Workspace " + e.workspaceName : e.workspaceName)
  }
  if (e.floating) parts.push("Floating")
  return parts.join(" · ")
}

function resolveWindowIcon(e, iconResolver) {
  var iconName = ""
  var glyph = ""
  var glyphFont = ""
  if (typeof iconResolver === "function") {
    var resolved = iconResolver(e)
    if (typeof resolved === "string") {
      iconName = resolved.trim()
    } else if (resolved && typeof resolved === "object") {
      iconName = resolved.iconName ? String(resolved.iconName).trim() : ""
      glyph = resolved.glyph ? String(resolved.glyph) : ""
      glyphFont = resolved.glyphFont ? String(resolved.glyphFont) : ""
    }
  }
  if (!iconName && !glyph && e.appClass) {
    iconName = String(e.appClass).toLowerCase()
  }
  if (!iconName && !glyph) {
    glyph = "\uf2d0"
  }
  return { iconName: iconName, glyph: glyph, glyphFont: glyphFont }
}

function searchSections(entries, query, iconResolver) {
  var filtered = filterWindows(entries, query)
  if (filtered.length === 0) return []
  var rows = filtered.map(function(e) {
    var icon = resolveWindowIcon(e, iconResolver)
    return {
      id: e.id,
      type: "window",
      kind: "window",
      title: e.title,
      subtitle: windowSubtitle(e),
      iconName: icon.iconName,
      glyph: icon.glyph,
      glyphFont: icon.glyphFont,
      typeLabel: e.focused ? "Focused" : (e.minimized ? "Minimized" : (e.floating ? "Floating" : "Window")),
      address: e.address,
      appClass: e.appClass,
      workspaceId: e.workspaceId,
      workspaceName: e.workspaceName,
      minimized: !!e.minimized,
      floating: !!e.floating,
      fullscreen: !!e.fullscreen,
      focused: !!e.focused,
      focusHistoryID: e.focusHistoryID,
      window: e
    }
  })
  return [{ id: "open-windows", title: "Open Windows", rows: rows }]
}

function actionsFor(entry) {
  return [
    { id: "open", title: "Focus Window", shortcut: "↵", section: "primary", icon: "\uf2d0" },
    { id: "move-here", title: "Move to Current Workspace", shortcut: "Ctrl ↵", section: "primary", icon: "\uf064" },
    { id: "copy-title", title: "Copy Window Title", shortcut: "Ctrl Shift C", section: "copy", icon: "" },
    { id: "close-window", title: "Close Window", shortcut: "Ctrl D", section: "delete", icon: "" }
  ]
}

function infoFor(entry) {
  var e = entry && entry.window ? entry.window : (entry || {})
  var rows = []
  function add(label, value) {
    if (value !== undefined && value !== null && String(value) !== "") rows.push({ label: label, value: String(value) })
  }
  var states = []
  if (e.focused) states.push("Focused")
  if (e.minimized) states.push("Minimized")
  if (e.floating) states.push("Floating")
  if (e.fullscreen) states.push("Fullscreen")

  add("Title", e.title)
  add("Application", e.appClass)
  add("Workspace", e.workspaceName)
  add("State", states.length ? states.join(", ") : "Normal")
  if (e.pid !== null && e.pid !== undefined) add("PID", String(e.pid))
  add("Address", e.address)
  if (e.focusHistoryID !== null && e.focusHistoryID !== undefined) add("Focus History", "#" + e.focusHistoryID)
  return rows
}

if (typeof module !== "undefined") {
  module.exports = {
    normalizeWindows: normalizeWindows,
    filterWindows: filterWindows,
    searchSections: searchSections,
    actionsFor: actionsFor,
    infoFor: infoFor
  }
}
