var FEATURE_KEYS = [
  "calculator",
  "clipboardHistory",
  "emojiPicker",
  "switchTheme",
  "omarchyMenu",
  "webFallbacks",
  "scriptCommands",
  "superwhisperHelper"
]

var GLOBAL_SHORTCUT_IDS = [
  "omacast:toggle",
  "omacast:settings",
  "omacast:theme",
  "omacast:clipboard",
  "omacast:emoji"
]

var GLOBAL_SHORTCUT_TITLES = {
  "omacast:toggle": "Omakast Launcher",
  "omacast:settings": "Omakast Settings",
  "omacast:theme": "Omakast Switch Theme",
  "omacast:clipboard": "Omakast Clipboard History",
  "omacast:emoji": "Omakast Emoji & Symbols"
}

var SETTINGS_BUILTIN = {
  id: "builtin:omakast-settings",
  title: "Omakast Settings",
  subtitle: "Omakast",
  glyph: "\uf013",
  keywords: ["settings", "preferences", "config", "shortcuts", "hotkeys", "aliases", "features", "omakast"],
  run: { customAction: "open-settings" },
  rootSearch: { when: "always" }
}

var DEFAULTS = {
  version: 1,
  features: {
    calculator: true,
    clipboardHistory: true,
    emojiPicker: true,
    switchTheme: true,
    omarchyMenu: true,
    webFallbacks: true,
    scriptCommands: true,
    superwhisperHelper: false
  },
  hotkeys: {
    "omacast:toggle": "SUPER + SPACE"
  }
}

var MODIFIER_ORDER = ["SUPER", "CTRL", "ALT", "SHIFT"]

var MODIFIER_ALIASES = {
  SUPER: "SUPER",
  META: "SUPER",
  WIN: "SUPER",
  MOD4: "SUPER",
  CMD: "SUPER",
  CTRL: "CTRL",
  CONTROL: "CTRL",
  ALT: "ALT",
  MOD1: "ALT",
  SHIFT: "SHIFT"
}

var KEY_CANONICAL = {
  space: "SPACE",
  "return": "RETURN",
  enter: "RETURN",
  backspace: "BACKSPACE",
  tab: "TAB",
  backtab: "TAB",
  escape: "ESCAPE",
  esc: "ESCAPE",
  print: "PRINT",
  "delete": "Delete",
  left: "Left",
  right: "Right",
  up: "Up",
  down: "Down",
  home: "Home",
  end: "End",
  page_up: "Page_Up",
  pageup: "Page_Up",
  page_down: "Page_Down",
  pagedown: "Page_Down",
  comma: "comma",
  period: "period",
  slash: "slash",
  semicolon: "semicolon",
  apostrophe: "apostrophe",
  bracketleft: "bracketleft",
  bracketright: "bracketright",
  minus: "minus",
  equal: "equal",
  grave: "grave",
  backslash: "backslash"
}

var BARE_MODIFIER_KEYS = {
  0x01000020: true, // Key_Shift
  0x01000021: true, // Key_Control
  0x01000022: true, // Key_Meta
  0x01000023: true, // Key_Alt
  0x01000024: true, // Key_CapsLock
  0x01000025: true, // Key_NumLock
  0x01000026: true, // Key_ScrollLock
  0x01000053: true, // Key_Super_L
  0x01000054: true, // Key_Super_R
  0x01000056: true, // Key_Hyper_L
  0x01000057: true, // Key_Hyper_R
  0x01001103: true  // Key_AltGr
}

var QT_KEY_MAP = {
  0x20: "SPACE",
  0x01000000: "ESCAPE",
  0x01000001: "TAB",
  0x01000002: "TAB",
  0x01000003: "BACKSPACE",
  0x01000004: "RETURN",
  0x01000005: "RETURN",
  0x01000006: "Insert",
  0x01000007: "Delete",
  0x01000009: "PRINT",
  0x01000010: "Home",
  0x01000011: "End",
  0x01000012: "Left",
  0x01000013: "Up",
  0x01000014: "Right",
  0x01000015: "Down",
  0x01000016: "Page_Up",
  0x01000017: "Page_Down",
  0x2c: "comma",
  0x2e: "period",
  0x2f: "slash",
  0x3b: "semicolon",
  0x27: "apostrophe",
  0x5b: "bracketleft",
  0x5d: "bracketright",
  0x2d: "minus",
  0x3d: "equal",
  0x60: "grave",
  0x5c: "backslash",
  0x3c: "comma",       // <
  0x3e: "period",      // >
  0x3f: "slash",       // ?
  0x3a: "semicolon",   // :
  0x22: "apostrophe",  // "
  0x7b: "bracketleft", // {
  0x7d: "bracketright",// }
  0x5f: "minus",       // _
  0x2b: "equal",       // +
  0x7e: "grave",       // ~
  0x7c: "backslash",   // |
  0x21: "1",           // !
  0x40: "2",           // @
  0x23: "3",           // #
  0x24: "4",           // $
  0x25: "5",           // %
  0x5e: "6",           // ^
  0x26: "7",           // &
  0x2a: "8",           // *
  0x28: "9",           // (
  0x29: "0"            // )
}

var QT_SHIFT_MODIFIER = 0x02000000
var QT_CONTROL_MODIFIER = 0x04000000
var QT_ALT_MODIFIER = 0x08000000
var QT_META_MODIFIER = 0x10000000

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function isValidCommandId(id) {
  return typeof id === "string" && id.length > 0 && /^[A-Za-z0-9._:@/-]+$/.test(id)
}

function canonicalKeyToken(token) {
  if (typeof token !== "string" || !token) return ""
  if (token.indexOf("..") >= 0) return ""
  if (!/^[A-Za-z0-9_]+$/.test(token)) return ""
  var lower = token.toLowerCase()
  if (Object.prototype.hasOwnProperty.call(KEY_CANONICAL, lower)) return KEY_CANONICAL[lower]
  if (/^[A-Za-z]$/.test(token)) return token.toUpperCase()
  if (/^[0-9]$/.test(token)) return token
  if (/^[fF]([1-9]|1[0-9]|2[0-4])$/.test(token)) return "F" + token.slice(1)
  return token
}

function normalizeCombo(combo) {
  if (typeof combo !== "string") return ""
  var trimmed = combo.replace(/^\s+|\s+$/g, "")
  if (!trimmed) return ""
  var parts = trimmed.split("+")
  var mods = {}
  var keys = []
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i].replace(/^\s+|\s+$/g, "")
    if (!part) return ""
    var upper = part.toUpperCase()
    if (Object.prototype.hasOwnProperty.call(MODIFIER_ALIASES, upper)) {
      mods[MODIFIER_ALIASES[upper]] = true
    } else {
      keys.push(part)
    }
  }
  if (keys.length !== 1) return ""
  var keyName = canonicalKeyToken(keys[0])
  if (!keyName) return ""
  var ordered = []
  for (var j = 0; j < MODIFIER_ORDER.length; j++) {
    var mod = MODIFIER_ORDER[j]
    if (mods[mod] === true) ordered.push(mod)
  }
  ordered.push(keyName)
  return ordered.join(" + ")
}

function isValidCombo(combo) {
  return Boolean(normalizeCombo(combo))
}

function cloneDefaultHotkeys() {
  var out = {}
  for (var id in DEFAULTS.hotkeys) {
    if (Object.prototype.hasOwnProperty.call(DEFAULTS.hotkeys, id)) {
      out[id] = DEFAULTS.hotkeys[id]
    }
  }
  return out
}

function normalize(raw) {
  var features = {}
  for (var i = 0; i < FEATURE_KEYS.length; i++) {
    var fk = FEATURE_KEYS[i]
    features[fk] = Boolean(DEFAULTS.features[fk])
  }
  var src = isPlainObject(raw) ? raw : null
  if (src && isPlainObject(src.features)) {
    for (var j = 0; j < FEATURE_KEYS.length; j++) {
      var key = FEATURE_KEYS[j]
      if (typeof src.features[key] === "boolean") features[key] = src.features[key]
    }
  }
  var hotkeys
  if (src && isPlainObject(src.hotkeys)) {
    hotkeys = {}
    for (var id in src.hotkeys) {
      if (!Object.prototype.hasOwnProperty.call(src.hotkeys, id)) continue
      if (id === "__proto__" || !isValidCommandId(id)) continue
      var norm = normalizeCombo(src.hotkeys[id])
      if (norm) hotkeys[id] = norm
    }
  } else {
    hotkeys = cloneDefaultHotkeys()
  }
  return {
    version: 1,
    features: features,
    hotkeys: hotkeys
  }
}

function isCandidateEnabled(candidate, features) {
  if (!features) return true
  if (!candidate) return false
  if (candidate.id === SETTINGS_BUILTIN.id) return true
  if (candidate.id === "builtin:clipboard-history") return features.clipboardHistory !== false
  if (candidate.id === "builtin:emoji-picker") return features.emojiPicker !== false
  if (candidate.id === "builtin:switch-theme") return features.switchTheme !== false
  if (candidate.id === "builtin:calculator-history") return features.calculator !== false
  if (candidate.id === "builtin:google-search" || candidate.id === "builtin:duckduckgo-search") {
    return features.webFallbacks !== false
  }
  if (candidate.kind === "script") return features.scriptCommands !== false
  if (candidate.kind && candidate.kind.indexOf("omarchy-") === 0) return features.omarchyMenu !== false
  return true
}

function sourceGroupFor(candidate) {
  if (candidate && candidate.kind === "app") return "app"
  if (candidate && candidate.kind === "script") return "script"
  if (candidate && candidate.kind && candidate.kind.indexOf("omarchy-") === 0) return "omarchy"
  return "builtin"
}

function keyNameFromQtKey(qtKey) {
  if (typeof qtKey !== "number" || !isFinite(qtKey)) return ""
  if (BARE_MODIFIER_KEYS[qtKey]) return ""
  if (Object.prototype.hasOwnProperty.call(QT_KEY_MAP, qtKey)) return QT_KEY_MAP[qtKey]
  if (qtKey >= 0x41 && qtKey <= 0x5a) return String.fromCharCode(qtKey)
  if (qtKey >= 0x61 && qtKey <= 0x7a) return String.fromCharCode(qtKey - 32)
  if (qtKey >= 0x30 && qtKey <= 0x39) return String.fromCharCode(qtKey)
  if (qtKey >= 0x01000030 && qtKey <= 0x01000047) return "F" + (qtKey - 0x01000030 + 1)
  return ""
}

function formatHyprKey(qtKey, qtModifiers) {
  var keyName = keyNameFromQtKey(qtKey)
  if (!keyName) return ""
  var m = typeof qtModifiers === "number" && isFinite(qtModifiers) ? qtModifiers : 0
  var parts = []
  if (m & QT_META_MODIFIER) parts.push("SUPER")
  if (m & QT_CONTROL_MODIFIER) parts.push("CTRL")
  if (m & QT_ALT_MODIFIER) parts.push("ALT")
  if (m & QT_SHIFT_MODIFIER) parts.push("SHIFT")
  parts.push(keyName)
  return parts.join(" + ")
}

function findHotkeyConflicts(hotkeys) {
  var conflicts = {}
  if (!isPlainObject(hotkeys)) return conflicts
  var byCombo = {}
  var ids = Object.keys(hotkeys).sort()
  for (var i = 0; i < ids.length; i++) {
    var id = ids[i]
    if (!isValidCommandId(id)) continue
    var combo = normalizeCombo(hotkeys[id])
    if (!combo) continue
    if (!byCombo[combo]) byCombo[combo] = []
    byCombo[combo].push(id)
  }
  var combos = Object.keys(byCombo).sort()
  for (var j = 0; j < combos.length; j++) {
    var c = combos[j]
    if (byCombo[c].length >= 2) conflicts[c] = byCombo[c]
  }
  return conflicts
}

function luaString(s) {
  var str = String(s === undefined || s === null ? "" : s)
  var out = ""
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i)
    var ch = str.charAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === "\"") out += "\\\""
    else if (ch === "\n") out += "\\n"
    else if (ch === "\r") out += "\\r"
    else if (ch === "\t") out += "\\t"
    else if (code === 0) out += "\\000"
    else if (code < 32 || code === 127) {
      var dec = String(code)
      while (dec.length < 3) dec = "0" + dec
      out += "\\" + dec
    } else {
      out += ch
    }
  }
  return "\"" + out + "\""
}

function orderedHotkeyIds(hotkeys) {
  var present = {}
  var ids = Object.keys(hotkeys)
  for (var i = 0; i < ids.length; i++) present[ids[i]] = true
  var out = []
  var used = {}
  for (var g = 0; g < GLOBAL_SHORTCUT_IDS.length; g++) {
    var gid = GLOBAL_SHORTCUT_IDS[g]
    if (present[gid]) {
      out.push(gid)
      used[gid] = true
    }
  }
  var rest = ids.filter(function(id) { return !used[id] }).sort()
  var extraGlobals = []
  var commandIds = []
  for (var j = 0; j < rest.length; j++) {
    if (rest[j].indexOf("omacast:") === 0) extraGlobals.push(rest[j])
    else commandIds.push(rest[j])
  }
  return out.concat(extraGlobals, commandIds)
}

function renderHyprlandLua(hotkeys, titlesById) {
  if (hotkeys !== undefined && hotkeys !== null && !isPlainObject(hotkeys)) {
    throw new Error("hotkeys must be an object")
  }
  var map = hotkeys || {}
  var lines = ["-- Managed by Omakast Settings. Edit in Omakast Settings or here cleanly."]
  var ids = orderedHotkeyIds(map)
  var i
  for (i = 0; i < ids.length; i++) {
    var id = ids[i]
    if (!isValidCommandId(id)) throw new Error("Unsafe command id: " + id)
    if (!normalizeCombo(map[id])) throw new Error("Invalid hotkey combo for " + id)
  }
  for (i = 0; i < ids.length; i++) {
    var cmdId = ids[i]
    var combo = normalizeCombo(map[cmdId])
    var title = (titlesById && Object.prototype.hasOwnProperty.call(titlesById, cmdId) && titlesById[cmdId])
      || GLOBAL_SHORTCUT_TITLES[cmdId]
      || cmdId
    lines.push("hl.unbind(" + luaString(combo) + ")")
    if (GLOBAL_SHORTCUT_IDS.indexOf(cmdId) >= 0) {
      lines.push("o.bind(" + luaString(combo) + ", " + luaString(title) + ", hl.dsp.global(" + luaString(cmdId) + "), { submap_universal = true })")
    } else {
      lines.push("o.bind(" + luaString(combo) + ", " + luaString(title) + ", " + luaString("omacast run '" + cmdId + "'") + ")")
    }
  }
  return lines.join("\n") + "\n"
}

function mergeConfigPatch(current, patch, Schema) {
  if (!Schema || !isPlainObject(Schema.configDefaults) || typeof Schema.withConfigDefaults !== "function") {
    throw new Error("Schema with configDefaults and withConfigDefaults is required")
  }
  if (!isPlainObject(patch)) {
    throw new Error("Config patch must be an object")
  }
  var defaults = Schema.configDefaults
  var merged = Schema.withConfigDefaults(current)
  for (var key in patch) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue
    if (!Object.prototype.hasOwnProperty.call(defaults, key)) {
      throw new Error("Unknown config key: " + key)
    }
    var val = patch[key]
    var def = defaults[key]
    if (Array.isArray(def)) {
      if (!Array.isArray(val) || !val.every(function(item) { return typeof item === "string" })) {
        throw new Error("Config key " + key + " must be an array of strings")
      }
      val = val.slice()
    } else if (typeof val !== typeof def) {
      throw new Error("Config key " + key + " must be a " + typeof def)
    } else if (typeof val === "number" && (!isFinite(val) || val <= 0)) {
      throw new Error("Config key " + key + " must be a positive finite number")
    }
    var probe = {}
    probe[key] = val
    var validated = Schema.withConfigDefaults(probe)[key]
    if (JSON.stringify(validated) !== JSON.stringify(val)) {
      throw new Error("Invalid value for config key " + key + ": " + val)
    }
    merged[key] = val
  }
  return Schema.withConfigDefaults(merged)
}

if (typeof module !== "undefined") {
  module.exports = {
    FEATURE_KEYS: FEATURE_KEYS,
    GLOBAL_SHORTCUT_IDS: GLOBAL_SHORTCUT_IDS,
    GLOBAL_SHORTCUT_TITLES: GLOBAL_SHORTCUT_TITLES,
    SETTINGS_BUILTIN: SETTINGS_BUILTIN,
    DEFAULTS: DEFAULTS,
    MODIFIER_ORDER: MODIFIER_ORDER,
    isValidCommandId: isValidCommandId,
    normalizeCombo: normalizeCombo,
    isValidCombo: isValidCombo,
    normalize: normalize,
    isCandidateEnabled: isCandidateEnabled,
    sourceGroupFor: sourceGroupFor,
    formatHyprKey: formatHyprKey,
    findHotkeyConflicts: findHotkeyConflicts,
    luaString: luaString,
    renderHyprlandLua: renderHyprlandLua,
    mergeConfigPatch: mergeConfigPatch
  }
}
