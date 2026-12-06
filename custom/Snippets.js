function slugifyId(text) {
  var s = String(text || "").trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return s || "snippet"
}

function uniqueId(base, used) {
  var clean = slugifyId(base)
  if (!used[clean]) return clean
  var n = 2
  while (used[clean + "-" + n]) n++
  return clean + "-" + n
}

function normalizeKeyword(raw) {
  return String(raw === undefined || raw === null ? "" : raw).trim().replace(/\s+/g, "-").toLowerCase()
}

function parseTagsList(raw) {
  if (Array.isArray(raw)) {
    var out = []
    for (var i = 0; i < raw.length; i++) {
      var s = String(raw[i] || "").trim()
      if (s && out.indexOf(s) < 0) out.push(s)
    }
    return out
  }
  var parts = String(raw || "").split(",")
  var res = []
  for (var j = 0; j < parts.length; j++) {
    var t = parts[j].trim()
    if (t && res.indexOf(t) < 0) res.push(t)
  }
  return res
}

function normalizeSnippet(raw, nowMs) {
  if (!raw || typeof raw !== "object") return null
  var name = String(raw.name || raw.title || "").trim()
  var content = String(raw.content !== undefined ? raw.content : (raw.text !== undefined ? raw.text : ""))
  if (!name || !content) return null
  var ts = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : 0
  return {
    id: slugifyId(raw.id || name),
    name: name,
    keyword: normalizeKeyword(raw.keyword || raw.alias || ""),
    content: content,
    tags: parseTagsList(raw.tags),
    createdAt: typeof raw.createdAt === "number" && isFinite(raw.createdAt) ? raw.createdAt : ts,
    updatedAt: typeof raw.updatedAt === "number" && isFinite(raw.updatedAt) ? raw.updatedAt : ts
  }
}

function normalizeSnippets(list) {
  var arr = Array.isArray(list) ? list : []
  var used = {}
  var out = []
  for (var i = 0; i < arr.length; i++) {
    var item = normalizeSnippet(arr[i], 0)
    if (!item) continue
    var id = uniqueId(item.id || item.name, used)
    used[id] = true
    item.id = id
    out.push(item)
  }
  return out
}

function saveSnippet(list, raw, editingId, nowMs) {
  var ts = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now()
  var arr = normalizeSnippets(list)
  var name = String(raw && (raw.name || raw.title) || "").trim()
  var content = String(raw && raw.content !== undefined ? raw.content : (raw && raw.text !== undefined ? raw.text : ""))
  if (!name) return { ok: false, error: "Snippet name is required" }
  if (!content) return { ok: false, error: "Snippet content cannot be empty" }
  var keyword = normalizeKeyword(raw && (raw.keyword || raw.alias) || "")
  var tags = parseTagsList(raw && raw.tags)

  var editKey = String(editingId || "").replace(/^snippet:/, "").trim()
  var existingIdx = -1
  for (var i = 0; i < arr.length; i++) {
    if (arr[i].id === editKey) existingIdx = i
    if (keyword && arr[i].keyword === keyword && arr[i].id !== editKey) {
      return { ok: false, error: "Keyword '" + keyword + "' is already used by " + arr[i].name }
    }
  }

  var used = {}
  for (var j = 0; j < arr.length; j++) {
    if (j !== existingIdx) used[arr[j].id] = true
  }
  var nextId = existingIdx >= 0 ? arr[existingIdx].id : uniqueId(raw && raw.id ? raw.id : name, used)
  var item = {
    id: nextId,
    name: name,
    keyword: keyword,
    content: content,
    tags: tags,
    createdAt: existingIdx >= 0 && arr[existingIdx].createdAt ? arr[existingIdx].createdAt : ts,
    updatedAt: ts
  }
  var nextList = arr.slice()
  if (existingIdx >= 0) nextList[existingIdx] = item
  else nextList.push(item)
  return {
    ok: true,
    list: nextList,
    item: item,
    previousId: existingIdx >= 0 ? arr[existingIdx].id : ""
  }
}

function deleteSnippet(list, id) {
  var targetId = String(id || "").replace(/^snippet:/, "").trim()
  var arr = normalizeSnippets(list)
  var nextList = []
  var removed = false
  for (var i = 0; i < arr.length; i++) {
    if (arr[i].id === targetId) removed = true
    else nextList.push(arr[i])
  }
  return { ok: removed, list: nextList, removed: removed, id: targetId }
}

function _unquote(s) {
  if (!s || s.length < 2) return s
  var first = s.charAt(0)
  var last = s.charAt(s.length - 1)
  if ((first === '"' && last === '"') || (first === "'" && last === "'") || (first === "`" && last === "`")
      || (first === "\u201C" && last === "\u201D") || (first === "\u2018" && last === "\u2019")) {
    return s.slice(1, -1).replace(/\\(.)/g, "$1")
  }
  return s
}

function _splitArgsSection(str) {
  var tokens = []
  var cur = ""
  var quote = ""
  for (var i = 0; i < str.length; i++) {
    var ch = str.charAt(i)
    if (quote) {
      if (ch === "\\" && i + 1 < str.length) {
        cur += ch + str.charAt(++i)
      } else if ((quote === '"' && ch === '"') || (quote === "'" && ch === "'") || (quote === "`" && ch === "`")
          || (quote === "\u201C" && ch === "\u201D") || (quote === "\u2018" && ch === "\u2019")) {
        cur += ch
        quote = ""
      } else {
        cur += ch
      }
    } else if (ch === '"' || ch === "'" || ch === "`" || ch === "\u201C" || ch === "\u2018") {
      quote = ch
      cur += ch
    } else if (/\s/.test(ch)) {
      if (cur) { tokens.push(cur); cur = "" }
    } else {
      cur += ch
    }
  }
  if (cur) tokens.push(cur)
  return tokens
}

function parsePlaceholderInner(inner) {
  var segments = []
  var cur = ""
  var quote = ""
  for (var i = 0; i < inner.length; i++) {
    var ch = inner.charAt(i)
    if (quote) {
      if (ch === "\\" && i + 1 < inner.length) {
        cur += ch + strChar(inner, ++i)
      } else if ((quote === '"' && ch === '"') || (quote === "'" && ch === "'") || (quote === "`" && ch === "`")
          || (quote === "\u201C" && ch === "\u201D") || (quote === "\u2018" && ch === "\u2019")) {
        cur += ch
        quote = ""
      } else {
        cur += ch
      }
    } else if (ch === '"' || ch === "'" || ch === "`" || ch === "\u201C" || ch === "\u2018") {
      quote = ch
      cur += ch
    } else if (ch === "|") {
      segments.push(cur.trim())
      cur = ""
    } else {
      cur += ch
    }
  }
  segments.push(cur.trim())
  if (!segments[0]) return null
  var headTokens = _splitArgsSection(segments[0])
  if (!headTokens.length) return null
  var keyword = headTokens[0].toLowerCase()
  var options = {}
  var positional = []
  for (var t = 1; t < headTokens.length; t++) {
    var tok = headTokens[t]
    var eq = tok.indexOf("=")
    if (eq > 0 && tok.charAt(0) !== '"' && tok.charAt(0) !== "'") {
      var k = tok.slice(0, eq).toLowerCase()
      options[k] = _unquote(tok.slice(eq + 1))
    } else {
      positional.push(_unquote(tok))
    }
  }
  var modifiers = []
  for (var m = 1; m < segments.length; m++) {
    var mod = segments[m].trim().toLowerCase()
    if (mod) modifiers.push(mod)
  }
  return { keyword: keyword, options: options, positional: positional, modifiers: modifiers }
}

function strChar(s, idx) {
  return s.charAt(idx)
}

function _pad2(n) {
  return n < 10 ? "0" + n : String(n)
}

function _pad4(n) {
  if (n < 10) return "000" + n
  if (n < 100) return "00" + n
  if (n < 1000) return "0" + n
  return String(n)
}

function _applyOffsetDate(baseMs, offsetStr) {
  var d = new Date(baseMs)
  var spec = String(offsetStr || "").trim()
  if (!spec) return d
  var re = /([+-]?\d+)\s*([mhdMy])/g
  var m
  while ((m = re.exec(spec)) !== null) {
    var delta = parseInt(m[1], 10)
    var unit = m[2]
    if (!isFinite(delta)) continue
    if (unit === "m") d.setMinutes(d.getMinutes() + delta)
    else if (unit === "h") d.setHours(d.getHours() + delta)
    else if (unit === "d") d.setDate(d.getDate() + delta)
    else if (unit === "M") d.setMonth(d.getMonth() + delta)
    else if (unit === "y") d.setFullYear(d.getFullYear() + delta)
  }
  return d
}

var DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
var DAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
var MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
var MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

function _formatDatePattern(d, pattern) {
  var out = ""
  var i = 0
  while (i < pattern.length) {
    var rest = pattern.slice(i)
    if (rest.indexOf("yyyy") === 0) { out += _pad4(d.getFullYear()); i += 4 }
    else if (rest.indexOf("yy") === 0) { out += _pad2(d.getFullYear() % 100); i += 2 }
    else if (rest.indexOf("MMMM") === 0) { out += MONTHS_LONG[d.getMonth()]; i += 4 }
    else if (rest.indexOf("MMM") === 0) { out += MONTHS_SHORT[d.getMonth()]; i += 3 }
    else if (rest.indexOf("MM") === 0) { out += _pad2(d.getMonth() + 1); i += 2 }
    else if (rest.indexOf("M") === 0) { out += String(d.getMonth() + 1); i += 1 }
    else if (rest.indexOf("dd") === 0) { out += _pad2(d.getDate()); i += 2 }
    else if (rest.indexOf("d") === 0) { out += String(d.getDate()); i += 1 }
    else if (rest.indexOf("EEEE") === 0) { out += DAYS_LONG[d.getDay()]; i += 4 }
    else if (rest.indexOf("EEE") === 0) { out += DAYS_SHORT[d.getDay()]; i += 3 }
    else if (rest.indexOf("HH") === 0) { out += _pad2(d.getHours()); i += 2 }
    else if (rest.indexOf("H") === 0) { out += String(d.getHours()); i += 1 }
    else if (rest.indexOf("hh") === 0) { var h12 = d.getHours() % 12 || 12; out += _pad2(h12); i += 2 }
    else if (rest.indexOf("h") === 0) { out += String(d.getHours() % 12 || 12); i += 1 }
    else if (rest.indexOf("mm") === 0) { out += _pad2(d.getMinutes()); i += 2 }
    else if (rest.indexOf("m") === 0) { out += String(d.getMinutes()); i += 1 }
    else if (rest.indexOf("ss") === 0) { out += _pad2(d.getSeconds()); i += 2 }
    else if (rest.indexOf("s") === 0) { out += String(d.getSeconds()); i += 1 }
    else if (rest.indexOf("a") === 0) { out += d.getHours() >= 12 ? "PM" : "AM"; i += 1 }
    else { out += pattern.charAt(i); i++ }
  }
  return out
}

function _applyModifiers(val, modifiers) {
  var s = String(val === undefined || val === null ? "" : val)
  for (var i = 0; i < (modifiers || []).length; i++) {
    switch (modifiers[i]) {
      case "uppercase": s = s.toUpperCase(); break
      case "lowercase": s = s.toLowerCase(); break
      case "trim": s = s.trim(); break
      case "percent-encode": s = encodeURIComponent(s); break
      case "json-stringify": s = JSON.stringify(s); break
      case "raw": break
    }
  }
  return s
}

function _randomUuid() {
  var hex = "0123456789abcdef"
  var out = ""
  for (var i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += "-"
    else if (i === 14) out += "4"
    else if (i === 19) out += hex.charAt((Math.floor(Math.random() * 16) & 0x3) | 0x8)
    else out += hex.charAt(Math.floor(Math.random() * 16))
  }
  return out
}

function _placeholderSpans(content) {
  var str = String(content || "")
  var spans = []
  var i = 0
  while (i < str.length) {
    if (str.charAt(i) === "\\" && i + 1 < str.length && (str.charAt(i + 1) === "{" || str.charAt(i + 1) === "}")) {
      i += 2
      continue
    }
    if (str.charAt(i) !== "{") {
      i++
      continue
    }
    var quote = ""
    var end = -1
    for (var j = i + 1; j < str.length; j++) {
      var ch = str.charAt(j)
      if (ch === "\n" || ch === "\r") break
      if (quote) {
        if (ch === "\\" && j + 1 < str.length) { j++; continue }
        if ((quote === '"' && ch === '"') || (quote === "'" && ch === "'") || (quote === "`" && ch === "`")
            || (quote === "\u201C" && ch === "\u201D") || (quote === "\u2018" && ch === "\u2019")) {
          quote = ""
        }
      } else if (ch === '"' || ch === "'" || ch === "`" || ch === "\u201C" || ch === "\u2018") {
        quote = ch
      } else if (ch === "}") {
        end = j
        break
      }
    }
    if (end > i) {
      spans.push({ start: i, end: end + 1, inner: str.slice(i + 1, end) })
      i = end + 1
    } else {
      i++
    }
  }
  return spans
}

function _parseArgOptions(raw) {
  if (!raw) return null
  var parts = String(raw).split(",")
  var data = []
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i].trim()
    if (!part) continue
    var colon = part.indexOf(":")
    if (colon > 0) data.push({ title: part.slice(0, colon).trim(), value: part.slice(colon + 1).trim() })
    else data.push({ title: part, value: part })
  }
  return data.length ? data : null
}

function extractArguments(content) {
  var spans = _placeholderSpans(content)
  var defs = []
  var seen = {}
  for (var i = 0; i < spans.length; i++) {
    var parsed = parsePlaceholderInner(spans[i].inner)
    if (!parsed || parsed.keyword !== "argument") continue
    var name = String(parsed.options.name || parsed.positional[0] || ("arg" + (defs.length + 1))).trim()
    if (!name || seen[name]) continue
    if (defs.length >= 3) break
    seen[name] = true
    var defVal = parsed.options["default"] !== undefined ? String(parsed.options["default"]) : ""
    var dropdownData = _parseArgOptions(parsed.options.options)
    defs.push({
      name: name,
      placeholder: parsed.options.placeholder || name,
      defaultValue: defVal,
      required: defVal === "",
      type: dropdownData ? "dropdown" : "text",
      data: dropdownData || undefined
    })
  }
  return defs
}

function needsClipboard(content) {
  var spans = _placeholderSpans(content)
  for (var i = 0; i < spans.length; i++) {
    var p = parsePlaceholderInner(spans[i].inner)
    if (p && p.keyword === "clipboard") return true
  }
  return false
}

function _snippetsMap(listOrMap) {
  if (!listOrMap) return {}
  if (!Array.isArray(listOrMap) && typeof listOrMap === "object") return listOrMap
  var map = {}
  for (var i = 0; i < listOrMap.length; i++) {
    var s = listOrMap[i]
    if (s && s.name) map[String(s.name).trim().toLowerCase()] = s.content
  }
  return map
}

function expandSnippet(content, opts, _state) {
  var o = opts && typeof opts === "object" ? opts : {}
  var st = _state || { depth: 0, visited: {}, cursorOffset: -1 }
  var str = String(content === undefined || content === null ? "" : content)
  var spans = _placeholderSpans(str)
  var nowMs = typeof o.nowMs === "number" && isFinite(o.nowMs) ? o.nowMs : Date.now()
  var argValues = o.arguments && typeof o.arguments === "object" ? o.arguments : {}
  var snipMap = _snippetsMap(o.snippetsByName || o.snippets)

  var out = ""
  var last = 0
  for (var i = 0; i < spans.length; i++) {
    var sp = spans[i]
    out += str.slice(last, sp.start)
    last = sp.end
    var parsed = parsePlaceholderInner(sp.inner)
    if (!parsed) {
      out += str.slice(sp.start, sp.end)
      continue
    }
    var kw = parsed.keyword
    var replaced = str.slice(sp.start, sp.end)
    if (kw === "cursor") {
      if (st.depth === 0 && st.cursorOffset < 0) st.cursorOffset = out.length
      replaced = ""
    } else if (kw === "clipboard") {
      var histIdx = parsed.options.offset !== undefined ? parseInt(parsed.options.offset, 10) : 0
      var clipText = histIdx > 0 && Array.isArray(o.clipboardHistory)
        ? String(o.clipboardHistory[histIdx] || "")
        : String(o.clipboard !== undefined ? o.clipboard : "")
      replaced = _applyModifiers(clipText, parsed.modifiers)
    } else if (kw === "uuid") {
      var u = typeof o.uuid === "function" ? o.uuid() : (o.uuid !== undefined ? String(o.uuid) : _randomUuid())
      replaced = _applyModifiers(u, parsed.modifiers)
    } else if (kw === "argument") {
      var argName = String(parsed.options.name || parsed.positional[0] || "").trim()
      var fallbackVal = parsed.options["default"] !== undefined ? String(parsed.options["default"]) : ""
      var picked = (argName && argValues[argName] !== undefined && String(argValues[argName]) !== "")
        ? String(argValues[argName])
        : fallbackVal
      replaced = _applyModifiers(picked, parsed.modifiers)
    } else if (kw === "date" || kw === "time" || kw === "datetime" || kw === "day") {
      var fmt = parsed.options.format
      var off = parsed.options.offset
      if (fmt === undefined && parsed.positional.length > 0) {
        for (var p = 0; p < parsed.positional.length; p++) {
          var pv = parsed.positional[p]
          if (/^[+-]\d+\s*[mhdMy]/.test(pv)) off = pv
          else if (!fmt) fmt = pv
        }
      }
      if (!fmt) {
        if (kw === "date") fmt = "yyyy-MM-dd"
        else if (kw === "time") fmt = "HH:mm"
        else if (kw === "day") fmt = "EEEE"
        else fmt = "yyyy-MM-dd HH:mm"
      }
      var d = _applyOffsetDate(nowMs, off)
      replaced = _applyModifiers(_formatDatePattern(d, fmt), parsed.modifiers)
    } else if (kw === "snippet" && st.depth < 5) {
      var targetName = String(parsed.options.name || parsed.positional[0] || "").trim().toLowerCase()
      if (targetName && !st.visited[targetName] && Object.prototype.hasOwnProperty.call(snipMap, targetName)) {
        var nextVisited = Object.assign({}, st.visited)
        nextVisited[targetName] = true
        var nested = expandSnippet(snipMap[targetName], o, { depth: st.depth + 1, visited: nextVisited, cursorOffset: -1 })
        replaced = _applyModifiers(nested.text, parsed.modifiers)
      }
    }
    out += replaced
  }
  out += str.slice(last)
  out = out.replace(/\\([{}])/g, "$1")
  return {
    text: out,
    cursorOffset: st.cursorOffset >= 0 ? st.cursorOffset : out.length
  }
}

var PREVIEW_MAX = 200
var TITLE_MAX = 1000
var KEYWORDS_MAX = 64

// Cuts text to at most max UTF-16 units without ending on half a surrogate pair.
function capText(text, max) {
  var s = String(text || "").slice(0, max)
  var last = s.charCodeAt(s.length - 1)
  return last >= 0xD800 && last <= 0xDBFF ? s.slice(0, -1) : s
}

// Capped so one long snippet stays far below the search helper's 16 KiB field limit.
function previewLine(content) {
  var line = capText(String(content || "").replace(/^\s+/, ""), PREVIEW_MAX * 4).replace(/\s+/g, " ").trim()
  return line.length > PREVIEW_MAX ? capText(line, PREVIEW_MAX) + "\u2026" : line
}

function toCandidate(snippet) {
  if (!snippet || !snippet.id) return null
  return {
    id: "snippet:" + snippet.id,
    type: "command",
    kind: "snippet",
    title: capText(snippet.name || snippet.id, TITLE_MAX),
    subtitle: previewLine(snippet.content),
    keywords: Array.isArray(snippet.tags) ? snippet.tags.slice(0, KEYWORDS_MAX).map(function(t) { return capText(t, PREVIEW_MAX) }) : [],
    typeLabel: "Snippet",
    glyph: "\uf044",
    glyphFont: "",
    alias: snippet.keyword || "",
    arguments: extractArguments(snippet.content),
    snippet: snippet,
    run: { id: snippet.id },
    rootSearch: { when: "always" }
  }
}

function searchSections(list, query) {
  var items = normalizeSnippets(list)
  var q = String(query || "").trim().toLowerCase()
  var matched = []
  for (var i = 0; i < items.length; i++) {
    var s = items[i]
    var nameLow = s.name.toLowerCase()
    var kwLow = s.keyword.toLowerCase()
    var bodyLow = s.content.toLowerCase()
    var tagsLow = s.tags.join(" ").toLowerCase()
    var rank = 99
    if (!q) {
      rank = 10
    } else if (kwLow && kwLow === q) {
      rank = 0
    } else if (nameLow === q) {
      rank = 1
    } else if (nameLow.indexOf(q) === 0 || (kwLow && kwLow.indexOf(q) === 0)) {
      rank = 2
    } else if (nameLow.indexOf(q) >= 0 || kwLow.indexOf(q) >= 0 || tagsLow.indexOf(q) >= 0 || bodyLow.indexOf(q) >= 0) {
      rank = 3
    } else {
      continue
    }
    matched.push({ rank: rank, snippet: s })
  }
  matched.sort(function(a, b) {
    if (a.rank !== b.rank) return a.rank - b.rank
    var na = a.snippet.name.toLowerCase()
    var nb = b.snippet.name.toLowerCase()
    return na < nb ? -1 : (na > nb ? 1 : 0)
  })
  return [{
    id: "snippets",
    title: "",
    rows: matched.map(function(m) { return toCandidate(m.snippet) })
  }]
}

function actionsFor(snippet) {
  return [
    { id: "open", title: "Paste Snippet", shortcut: "↵", section: "primary", icon: "" },
    { id: "copy-snippet", title: "Copy Snippet", shortcut: "Ctrl Shift C", section: "primary", icon: "" },
    { id: "edit-snippets", title: "Edit in Settings", shortcut: "", section: "configure", icon: "" }
  ]
}

function detailFor(snippet, expandedText) {
  if (!snippet) return null
  var info = []
  if (snippet.keyword) info.push({ label: "Keyword", value: snippet.keyword })
  if (snippet.tags && snippet.tags.length) info.push({ label: "Tags", value: snippet.tags.join(", ") })
  var args = extractArguments(snippet.content)
  if (args.length) info.push({ label: "Arguments", value: args.map(function(a) { return a.name }).join(", ") })
  info.push({ label: "Characters", value: String((expandedText !== undefined ? expandedText : snippet.content).length) })
  return {
    text: String(expandedText !== undefined ? expandedText : snippet.content),
    info: info
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    slugifyId: slugifyId,
    normalizeKeyword: normalizeKeyword,
    normalizeSnippet: normalizeSnippet,
    normalizeSnippets: normalizeSnippets,
    saveSnippet: saveSnippet,
    deleteSnippet: deleteSnippet,
    extractArguments: extractArguments,
    needsClipboard: needsClipboard,
    expandSnippet: expandSnippet,
    toCandidate: toCandidate,
    searchSections: searchSections,
    actionsFor: actionsFor,
    detailFor: detailFor
  }
}
