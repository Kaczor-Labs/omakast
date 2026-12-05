function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function hasControlChars(value) {
  return typeof value === "string" && /[\x00-\x1f\x7f]/.test(value)
}

function isSafeTarget(target) {
  if (typeof target !== "string") return false
  if (hasControlChars(target)) return false
  var trimmed = target.replace(/^\s+|\s+$/g, "")
  if (!trimmed) return false
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return false
  return true
}

function defaultPlaceholder(name) {
  if (name === "query") return "Query"
  if (name === "argument") return "Argument"
  return name
}

function unescapeAttr(val) {
  return String(val || "").replace(/\\(.)/g, "$1")
}

function parseArgumentAttrs(rawAttrs) {
  var attrs = {}
  var text = String(rawAttrs || "")
  var re = /([A-Za-z_][A-Za-z0-9_-]*)(?:\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s"']+)))?/g
  var m
  while ((m = re.exec(text)) !== null) {
    var key = m[1].toLowerCase()
    var val
    if (m[2] !== undefined) val = unescapeAttr(m[2])
    else if (m[3] !== undefined) val = unescapeAttr(m[3])
    else if (m[4] !== undefined) val = m[4]
    else val = ""
    attrs[key] = val
  }
  var name = attrs.name !== undefined ? String(attrs.name).trim() : ""
  if (!name) name = "argument"
  var placeholder = attrs.placeholder !== undefined ? String(attrs.placeholder).trim() : ""
  if (!placeholder) placeholder = defaultPlaceholder(name)
  var required = true
  if (Object.prototype.hasOwnProperty.call(attrs, "optional")) {
    var opt = String(attrs.optional).trim().toLowerCase()
    if (opt === "" || opt === "true" || opt === "1" || opt === "yes") required = false
  }
  return { name: name, placeholder: placeholder, required: required }
}

function parsePlaceholderToken(inner) {
  if (!inner) return null
  var argMatch = /^argument(?:\s+([\s\S]*))?$/.exec(inner)
  if (argMatch) return parseArgumentAttrs(argMatch[1] || "")
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(inner)) {
    return {
      name: inner,
      placeholder: defaultPlaceholder(inner),
      required: true
    }
  }
  return null
}

function parseArguments(template) {
  if (typeof template !== "string" || !template) return []
  var out = []
  var seen = {}
  var re = /\{([^{}\r\n]+)\}/g
  var m
  while ((m = re.exec(template)) !== null) {
    var def = parsePlaceholderToken(m[1])
    if (!def) continue
    if (Object.prototype.hasOwnProperty.call(seen, def.name)) continue
    seen[def.name] = true
    out.push(def)
  }
  return out
}

function slugifyId(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function uniqueId(base, existingList, editingId) {
  var used = {}
  var list = Array.isArray(existingList) ? existingList : []
  var edit = typeof editingId === "string" ? editingId : ""
  for (var i = 0; i < list.length; i++) {
    var entry = list[i]
    if (!entry || typeof entry.id !== "string" || !entry.id) continue
    if (edit && entry.id === edit) continue
    used[entry.id] = true
  }
  if (!used[base]) return base
  var suffix = 2
  while (used[base + "-" + suffix]) suffix++
  return base + "-" + suffix
}

function normalizeKeywords(raw) {
  var parts = []
  if (Array.isArray(raw)) {
    for (var i = 0; i < raw.length; i++) {
      if (typeof raw[i] === "string" || typeof raw[i] === "number") parts.push(String(raw[i]))
    }
  } else if (typeof raw === "string") {
    parts = raw.split(",")
  }
  var out = []
  var seen = {}
  for (var j = 0; j < parts.length; j++) {
    var kw = parts[j].replace(/[\x00-\x1f\x7f]/g, "").trim().toLowerCase()
    if (!kw || seen[kw]) continue
    seen[kw] = true
    out.push(kw)
  }
  return out
}

function normalizeQuicklink(raw, existingList, editingId) {
  if (!isPlainObject(raw)) return { ok: false, error: "Quicklink must be an object" }
  if (typeof raw.name !== "string") return { ok: false, error: "Quicklink name is required" }
  var name = raw.name.replace(/[\x00-\x1f\x7f]+/g, " ").trim()
  if (!name) return { ok: false, error: "Quicklink name is required" }

  if (typeof raw.link !== "string") return { ok: false, error: "Quicklink link is required" }
  if (!isSafeTarget(raw.link)) return { ok: false, error: "Quicklink link is empty or unsafe" }
  var link = raw.link.trim()

  var openWithRaw = raw.openWith !== undefined && raw.openWith !== null ? String(raw.openWith) : ""
  if (hasControlChars(openWithRaw)) return { ok: false, error: "openWith contains control characters" }
  var openWith = openWithRaw.trim()

  var rawId = typeof raw.id === "string" ? raw.id.trim() : ""
  var baseId = rawId ? slugifyId(rawId) : slugifyId(name)
  if (!baseId && rawId) baseId = slugifyId(name)
  if (!baseId) baseId = "quicklink"
  var id = uniqueId(baseId, existingList, editingId)

  var iconName = typeof raw.iconName === "string" ? raw.iconName.replace(/[\x00-\x1f\x7f]/g, "").trim() : ""
  var glyph = typeof raw.glyph === "string" ? raw.glyph.replace(/[\x00-\x1f\x7f]/g, "").trim() : ""
  var alias = typeof raw.alias === "string" ? raw.alias.replace(/[\x00-\x1f\x7f]/g, "").trim().toLowerCase() : ""

  return {
    ok: true,
    item: {
      id: id,
      name: name,
      link: link,
      keywords: normalizeKeywords(raw.keywords),
      openWith: openWith,
      iconName: iconName,
      glyph: glyph,
      alias: alias
    }
  }
}

function normalizeQuicklinks(rawList) {
  if (!Array.isArray(rawList)) return []
  var out = []
  var seenIds = {}
  for (var i = 0; i < rawList.length; i++) {
    var entry = rawList[i]
    if (!isPlainObject(entry)) continue
    var explicitId = typeof entry.id === "string" && entry.id.trim() ? slugifyId(entry.id.trim()) : ""
    if (explicitId && seenIds[explicitId]) continue
    var res = normalizeQuicklink(entry, out, null)
    if (!res.ok) continue
    if (seenIds[res.item.id]) continue
    seenIds[res.item.id] = true
    out.push(res.item)
  }
  return out
}

function saveQuicklink(list, raw, editingId) {
  var current = Array.isArray(list) ? list.slice() : []
  var editId = typeof editingId === "string" && editingId ? editingId : ""
  var res = normalizeQuicklink(raw, current, editId)
  if (!res.ok) return { ok: false, error: res.error }

  var idx = -1
  if (editId) {
    for (var i = 0; i < current.length; i++) {
      if (current[i] && current[i].id === editId) {
        idx = i
        break
      }
    }
  }

  var previousId = null
  if (idx >= 0) {
    previousId = editId
    current[idx] = res.item
  } else {
    current.push(res.item)
  }

  return { ok: true, list: current, item: res.item, previousId: previousId }
}

function deleteQuicklink(list, id) {
  var current = Array.isArray(list) ? list : []
  var targetId = typeof id === "string" ? id : ""
  var filtered = []
  var removed = false
  for (var i = 0; i < current.length; i++) {
    var entry = current[i]
    if (entry && entry.id === targetId) {
      removed = true
    } else {
      filtered.push(entry)
    }
  }
  return { ok: true, list: filtered, removed: removed }
}

function isLocalPath(target) {
  var s = String(target || "").replace(/^\s+/, "")
  return s.indexOf("/") === 0 || s.indexOf("~/") === 0 || s === "~" || s.indexOf("./") === 0 || /^file:\/\//i.test(s)
}

function fillLink(template, values, opts) {
  if (!isSafeTarget(template)) return { ok: false, error: "Unsafe or empty quicklink target" }
  var rawTemplate = String(template).trim()
  var vals = values && typeof values === "object" ? values : {}
  var localPath = isLocalPath(rawTemplate)
  var re = /\{([^{}\r\n]+)\}/g
  var filled = rawTemplate.replace(re, function(match, inner, offset) {
    var def = parsePlaceholderToken(inner)
    if (!def) return match
    var rawVal = Object.prototype.hasOwnProperty.call(vals, def.name) && vals[def.name] !== undefined && vals[def.name] !== null
      ? String(vals[def.name])
      : ""
    var cleaned = rawVal.replace(/[\r\n\0]/g, "").trim()
    if (localPath) return cleaned
    var prefix = rawTemplate.slice(0, offset)
    if (prefix.indexOf("?") >= 0 || prefix.indexOf("#") >= 0) return encodeURIComponent(cleaned)
    return encodeURI(cleaned)
  })

  if (localPath && opts && typeof opts.homeDir === "string" && opts.homeDir) {
    var home = opts.homeDir.replace(/\/+$/, "")
    if (filled.indexOf("~/") === 0) filled = home + filled.slice(1)
    else if (filled === "~") filled = home
  }

  if (!isSafeTarget(filled)) return { ok: false, error: "Unsafe or empty quicklink target" }
  return { ok: true, target: filled }
}

function splitCommand(cmd) {
  var tokens = []
  var cur = ""
  var hasToken = false
  var quote = ""
  var str = String(cmd || "")
  for (var i = 0; i < str.length; i++) {
    var ch = str.charAt(i)
    if (quote) {
      if (ch === "\\" && quote === "\"" && i + 1 < str.length) {
        cur += str.charAt(++i)
      } else if (ch === quote) {
        quote = ""
      } else {
        cur += ch
      }
      continue
    }
    if (ch === "'" || ch === "\"") {
      quote = ch
      hasToken = true
      continue
    }
    if (ch === "\\" && i + 1 < str.length) {
      cur += str.charAt(++i)
      hasToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur)
        cur = ""
        hasToken = false
      }
      continue
    }
    cur += ch
    hasToken = true
  }
  if (quote) return { ok: false, error: "Unclosed quote in openWith command" }
  if (hasToken) tokens.push(cur)
  if (tokens.length === 0) return { ok: false, error: "Empty openWith command" }
  return { ok: true, tokens: tokens }
}

function buildOpenArgv(item, values, opts) {
  if (!item || typeof item.link !== "string") return { ok: false, error: "Invalid quicklink" }
  var args = parseArguments(item.link)
  var vals = values && typeof values === "object" ? values : {}
  for (var i = 0; i < args.length; i++) {
    if (!args[i].required) continue
    var rawVal = Object.prototype.hasOwnProperty.call(vals, args[i].name) && vals[args[i].name] !== undefined && vals[args[i].name] !== null
      ? String(vals[args[i].name])
      : ""
    var cleaned = rawVal.replace(/[\r\n\0]/g, "").trim()
    if (!cleaned) return { ok: false, error: "Missing required argument: " + args[i].name }
  }

  var filled = fillLink(item.link, vals, opts)
  if (!filled.ok) return { ok: false, error: filled.error }

  var openWith = typeof item.openWith === "string" ? item.openWith.trim() : ""
  if (!openWith) {
    return { ok: true, argv: ["xdg-open", filled.target], target: filled.target }
  }
  if (hasControlChars(openWith)) {
    return { ok: false, error: "openWith contains control characters" }
  }
  var parsed = splitCommand(openWith)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  if (parsed.tokens.length === 1 && /\.desktop$/i.test(parsed.tokens[0])) {
    return { ok: true, argv: ["gtk-launch", parsed.tokens[0], filled.target], target: filled.target }
  }
  return { ok: true, argv: parsed.tokens.concat([filled.target]), target: filled.target }
}

function toCandidate(item) {
  var q = item || {}
  var keywords = Array.isArray(q.keywords) ? q.keywords.slice() : []
  if (keywords.indexOf("quicklink") < 0) keywords.push("quicklink")
  var iconName = q.iconName || ""
  var glyph = q.glyph ? q.glyph : (iconName ? "" : "\uf0c1")
  return {
    id: "quicklink:" + String(q.id || ""),
    type: "quicklink",
    kind: "quicklink",
    title: String(q.name || ""),
    name: String(q.name || ""),
    subtitle: q.openWith ? q.openWith + " · " + q.link : String(q.link || ""),
    iconName: iconName,
    glyph: glyph,
    glyphFont: "",
    keywords: keywords,
    alias: q.alias || "",
    arguments: parseArguments(q.link),
    typeLabel: "Quicklink",
    quicklink: q,
    run: {
      kind: "quicklink",
      id: String(q.id || ""),
      link: String(q.link || ""),
      openWith: q.openWith || ""
    },
    rootSearch: { when: "always" }
  }
}

function actionsFor(item) {
  return [
    { id: "open", title: "Open Quicklink", shortcut: "↵", section: "primary", icon: "\uf0c1" },
    { id: "copy-link", title: "Copy Link", shortcut: "Ctrl Shift C", section: "copy", icon: "" }
  ]
}

function infoFor(item) {
  var q = item && item.quicklink ? item.quicklink : (item || {})
  var rows = []
  function add(label, value) {
    if (value !== undefined && value !== null && String(value) !== "") rows.push({ label: label, value: String(value) })
  }
  var args = parseArguments(q.link || "")
  add("Name", q.name || q.title)
  add("Type", "Quicklink")
  add("Link", q.link)
  add("Open With", q.openWith)
  add("Arguments", args.map(function(a) { return a.name + (a.required ? "" : " (optional)") }).join(", "))
  add("Keywords", Array.isArray(q.keywords) ? q.keywords.join(", ") : "")
  add("Alias", q.alias)
  add("ID", q.id ? "quicklink:" + q.id : "")
  return rows
}

if (typeof module !== "undefined") {
  module.exports = {
    isSafeTarget: isSafeTarget,
    parseArguments: parseArguments,
    normalizeQuicklink: normalizeQuicklink,
    normalizeQuicklinks: normalizeQuicklinks,
    saveQuicklink: saveQuicklink,
    deleteQuicklink: deleteQuicklink,
    isLocalPath: isLocalPath,
    fillLink: fillLink,
    buildOpenArgv: buildOpenArgv,
    toCandidate: toCandidate,
    actionsFor: actionsFor,
    infoFor: infoFor
  }
}
