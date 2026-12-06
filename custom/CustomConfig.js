var FEATURE_KEYS = [
  "calculator",
  "clipboardHistory",
  "emojiPicker",
  "switchTheme",
  "omarchyMenu",
  "webFallbacks",
  "scriptCommands",
  "superwhisperHelper",
  "quicklinks",
  "windowSwitcher",
  "snippets",
  "windowManagement",
  "downloads",
  "distill",
  "torrents",
  "quitProtection",
  "pastePlainText",
  "dictation",
  "micMute",
  "audioOutputSwitch",
  "captureSuite",
  "passwordGenerator",
  "windowManagementHud",
  "markdownEditor",
  "spotify",
  "tailnetSend",
  "tailnetReceive"
]

var GLOBAL_SHORTCUT_IDS = [
  "omacast:toggle",
  "omacast:settings",
  "omacast:theme",
  "omacast:clipboard",
  "omacast:emoji",
  "omacast:windows",
  "omacast:snippets",
  "omacast:downloads",
  "omacast:paste-plain-text",
  "omacast:dictation",
  "omacast:mic-mute",
  "omacast:password-generator",
  "omacast:new-note",
  "omacast:spotify",
  "omacast:spotify-play-pause",
  "omacast:spotify-next",
  "omacast:spotify-prev",
  "omacast:tailnet-send-clipboard",
  "omacast:tailnet-send-file",
  "omacast:tailnet-cancel-transfer",
  "omacast:tailnet-reveal-last-received"
]

var GLOBAL_SHORTCUT_TITLES = {
  "omacast:toggle": "Omakast Launcher",
  "omacast:settings": "Omakast Settings",
  "omacast:theme": "Omakast Switch Theme",
  "omacast:clipboard": "Omakast Clipboard History",
  "omacast:emoji": "Omakast Emoji & Symbols",
  "omacast:windows": "Omakast Switch Windows",
  "omacast:snippets": "Omakast Search Snippets",
  "omacast:downloads": "Omakast Downloads & Distill",
  "omacast:paste-plain-text": "Omakast Paste Plain Text",
  "omacast:dictation": "Omakast Dictation",
  "omacast:mic-mute": "Omakast Toggle Microphone Mute",
  "omacast:password-generator": "Omakast Generate Password",
  "omacast:new-note": "Omakast New Note",
  "omacast:spotify": "Omakast Spotify",
  "omacast:spotify-play-pause": "Omakast Spotify Play/Pause",
  "omacast:spotify-next": "Omakast Spotify Next",
  "omacast:spotify-prev": "Omakast Spotify Previous",
  "omacast:tailnet-send-clipboard": "Omakast Tailnet: Send Copied Files",
  "omacast:tailnet-send-file": "Omakast Tailnet: Send File",
  "omacast:tailnet-cancel-transfer": "Omakast Tailnet: Cancel Transfer",
  "omacast:tailnet-reveal-last-received": "Omakast Tailnet: Reveal Last Received"
}

// Global shortcut id -> the feature whose switch removes its binding.
// The mic-mute and password-generator rows mirror OmarchyExtras.hotkeySpecs()
// and new-note mirrors EditorCommands.HOTKEY_ID: a module here never imports
// another one, and tests/custom-m2-wiring.test.js keeps the copies equal.
var FEATURE_GATED_HOTKEYS = {
  "omacast:paste-plain-text": "pastePlainText",
  "omacast:dictation": "dictation",
  "omacast:mic-mute": "micMute",
  "omacast:password-generator": "passwordGenerator",
  "omacast:new-note": "markdownEditor",
  "omacast:spotify": "spotify",
  "omacast:spotify-play-pause": "spotify",
  "omacast:spotify-next": "spotify",
  "omacast:spotify-prev": "spotify",
  "omacast:tailnet-send-clipboard": "tailnetSend",
  "omacast:tailnet-send-file": "tailnetSend",
  "omacast:tailnet-cancel-transfer": "tailnetSend",
  "omacast:tailnet-reveal-last-received": "tailnetReceive"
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

var SWITCH_WINDOWS_BUILTIN = {
  id: "builtin:switch-windows",
  title: "Switch Windows",
  subtitle: "Focus, move, or close open Hyprland windows",
  glyph: "\uf2d2",
  keywords: ["windows", "switch", "alt-tab", "clients", "hyprland"],
  run: { push: { kind: "windows", title: "Switch Windows" } },
  rootSearch: { when: "always" }
}

var SEARCH_SNIPPETS_BUILTIN = {
  id: "builtin:search-snippets",
  title: "Search Snippets",
  subtitle: "Snippets",
  glyph: "\uf044",
  keywords: ["snippets", "templates", "text", "paste", "placeholders"],
  run: { push: { kind: "snippets", title: "Search Snippets" } },
  rootSearch: { when: "always" }
}

var PASTE_PLAIN_TEXT_BUILTIN = {
  id: "builtin:paste-plain-text",
  title: "Paste Plain Text",
  subtitle: "Clipboard",
  glyph: "\uf0ea",
  keywords: ["paste", "plain", "text", "strip", "formatting", "unformatted", "clipboard"],
  run: { bridgeAction: "paste-plain-text" },
  rootSearch: { when: "always" }
}

var QUIT_PROTECTION_BUILTIN = {
  id: "builtin:toggle-quit-protection",
  title: "Toggle Quit Protection",
  subtitle: "Quit Protection",
  glyph: "\uf132",
  keywords: ["quit", "protection", "close", "super+q", "cmd+q", "safety", "toggle"],
  run: { bridgeAction: "toggle-quit-protection" },
  rootSearch: { when: "always" }
}

var DICTATION_BUILTIN = {
  id: "builtin:dictation",
  title: "Start Dictation",
  subtitle: "Dictation",
  glyph: "\uf130",
  keywords: ["dictate", "dictation", "voice", "speech", "parakeet", "stt", "mic"],
  run: { bridgeAction: "dictation-toggle" },
  rootSearch: { when: "always" }
}

// The pushed views mirror spotify/SpotifyModel.js viewFor(): a module here
// never imports another one, and tests/custom-spotify.test.js keeps them equal.
function spotifyBuiltin(id, title, glyph, keywords, run) {
  return { id: id, title: title, subtitle: "Spotify", glyph: glyph, keywords: ["spotify", "music"].concat(keywords), run: run, rootSearch: { when: "always" } }
}

var SPOTIFY_BUILTINS = [
  spotifyBuiltin("builtin:spotify", "Spotify", "\uf001", ["song", "track", "album", "playlist", "artist"], { push: { kind: "spotify", title: "Spotify", route: "home" } }),
  spotifyBuiltin("builtin:spotify-play-pause", "Spotify: Play / Pause", "\uf04b", ["play", "pause", "resume", "toggle"], { bridgeAction: "spotify-play-pause" }),
  spotifyBuiltin("builtin:spotify-next", "Spotify: Next Track", "\uf051", ["next", "skip"], { bridgeAction: "spotify-next" }),
  spotifyBuiltin("builtin:spotify-prev", "Spotify: Previous Track", "\uf048", ["previous", "back"], { bridgeAction: "spotify-prev" }),
  spotifyBuiltin("builtin:spotify-liked", "Spotify: Liked Songs", "\uf004", ["liked", "saved", "favorites"], { push: { kind: "spotify", title: "Liked Songs", route: "liked" } }),
  spotifyBuiltin("builtin:spotify-playlists", "Spotify: Playlists", "\uf03a", ["playlists", "library"], { push: { kind: "spotify", title: "Playlists", route: "playlists" } }),
  spotifyBuiltin("builtin:spotify-devices", "Spotify: Switch Device", "\uf108", ["device", "speaker", "output", "connect"], { push: { kind: "spotify", title: "Devices", route: "devices" } })
]

// Mirrors Tailnet.js BUILTINS: a module here never imports another one,
// and tests/custom-tailnet.test.js keeps the copies equal.
function tailnetBuiltin(slug, title, glyph, switchId, action) {
  return {
    id: "builtin:" + slug,
    title: title,
    subtitle: "Tailnet",
    glyph: glyph,
    keywords: ["tailscale", "taildrop", "tailnet", "send", "share", "device", "transfer"],
    featureKey: switchId,
    run: { bridgeAction: action },
    rootSearch: { when: "always" }
  }
}

var TAILNET_BUILTINS = [
  tailnetBuiltin("tailnet-send-selection", "Send Selected Files to Device", "\uf1d8", "tailnetSend", "tailnet-send-selection"),
  tailnetBuiltin("tailnet-send-clipboard", "Send Copied Files to Device", "\uf0ea", "tailnetSend", "tailnet-send-clipboard"),
  tailnetBuiltin("tailnet-send-file", "Send File to Device\u2026", "\uf07b", "tailnetSend", "tailnet-send-file"),
  tailnetBuiltin("tailnet-cancel-transfer", "Cancel Tailnet Transfer", "\uf057", "tailnetSend", "tailnet-cancel-transfer"),
  tailnetBuiltin("tailnet-reveal-last-received", "Reveal Last Received File", "\uf019", "tailnetReceive", "tailnet-reveal-last-received")
]

var KBD_BACKLIGHT_BUILTINS = [
  {
    id: "builtin:kbd-backlight-toggle",
    title: "Toggle Keyboard Backlight",
    subtitle: "Keyboard",
    glyph: "\uf11c",
    keywords: ["keyboard", "backlight", "brightness", "light", "lighting", "toggle", "kbd", "led"],
    run: { bridgeAction: "kbd-backlight-toggle" },
    rootSearch: { when: "always" }
  },
  {
    id: "builtin:kbd-backlight-set",
    title: "Set Keyboard Backlight",
    subtitle: "Keyboard",
    glyph: "\uf185",
    keywords: ["keyboard", "backlight", "brightness", "light", "lighting", "percent", "set", "kbd", "led"],
    arguments: [{ name: "percent", placeholder: "0–100%", required: true }],
    run: { bridgeAction: "kbd-backlight-set" },
    rootSearch: { when: "always" }
  }
]

var DICTATION_MODES = ["toggle", "pushToTalk"]
var DICTATION_DESTINATIONS = ["paste", "copy", "both"]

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
    superwhisperHelper: false,
    quicklinks: true,
    windowSwitcher: true,
    snippets: true,
    windowManagement: true,
    downloads: true,
    distill: true,
    torrents: true,
    quitProtection: true,
    pastePlainText: true,
    dictation: true,
    micMute: true,
    audioOutputSwitch: true,
    captureSuite: true,
    passwordGenerator: true,
    windowManagementHud: true,
    markdownEditor: true,
    spotify: false,
    tailnetSend: false,
    tailnetReceive: false
  },
  hotkeys: {
    "omacast:toggle": "SUPER + SPACE",
    "omacast:paste-plain-text": "SUPER + SHIFT + V"
  },
  quicklinks: [],
  snippets: [],
  windowManagement: {
    outerGap: 8,
    innerGap: 8,
    borderSize: 1
  },
  downloads: {
    downloadDir: "",
    markdownDir: "",
    distillDir: "",
    fastDownloads: true,
    timestamps: false,
    audioFormat: "m4a",
    bonding: true
  },
  quitProtection: {
    mode: "doublePress",
    doublePressWindowMs: 1000,
    holdDurationMs: 800,
    excludedApps: []
  },
  dictation: {
    mode: "toggle",
    destination: "paste",
    playsSounds: true,
    idleReleaseSec: 300,
    micTarget: ""
  },
  spotify: {
    deviceName: "Omakast",
    idleTimeoutSec: 300
  },
  tailnet: {
    defaultDeviceId: "",
    receiveDir: ""
  },
  hyperKey: {
    displaySymbol: true
  },
  behavior: {
    focusExistingApp: true,
    cycleAppWindows: true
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

function normalizeDictation(raw) {
  var src = isPlainObject(raw) ? raw : {}
  var d = DEFAULTS.dictation
  var idle = typeof src.idleReleaseSec === "number" && isFinite(src.idleReleaseSec) ? Math.round(src.idleReleaseSec) : d.idleReleaseSec
  return {
    mode: DICTATION_MODES.indexOf(src.mode) >= 0 ? src.mode : d.mode,
    destination: DICTATION_DESTINATIONS.indexOf(src.destination) >= 0 ? src.destination : d.destination,
    playsSounds: typeof src.playsSounds === "boolean" ? src.playsSounds : d.playsSounds,
    idleReleaseSec: Math.max(10, Math.min(3600, idle)),
    // A PipeWire source name or serial: one line, no control characters.
    micTarget: typeof src.micTarget === "string" ? src.micTarget.replace(/[\x00-\x1f\x7f]/g, "").replace(/^\s+|\s+$/g, "").slice(0, 256) : d.micTarget
  }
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
  var quicklinks = []
  if (src && Array.isArray(src.quicklinks)) {
    for (var q = 0; q < src.quicklinks.length; q++) {
      if (isPlainObject(src.quicklinks[q])) quicklinks.push(Object.assign({}, src.quicklinks[q]))
    }
  }
  var snippets = []
  if (src && Array.isArray(src.snippets)) {
    for (var sn = 0; sn < src.snippets.length; sn++) {
      if (isPlainObject(src.snippets[sn])) snippets.push(Object.assign({}, src.snippets[sn]))
    }
  }
  var hyperKey = {
    displaySymbol: !(src && isPlainObject(src.hyperKey) && src.hyperKey.displaySymbol === false)
  }
  var behavior = {
    focusExistingApp: !(src && isPlainObject(src.behavior) && src.behavior.focusExistingApp === false),
    cycleAppWindows: !(src && isPlainObject(src.behavior) && src.behavior.cycleAppWindows === false)
  }
  function clampGap(val, fallback, maxVal) {
    var n = Number(val)
    return isFinite(n) ? Math.max(0, Math.min(maxVal, Math.round(n))) : fallback
  }
  var wmSrc = src && isPlainObject(src.windowManagement) ? src.windowManagement : {}
  var windowManagement = {
    outerGap: clampGap(wmSrc.outerGap, 8, 64),
    innerGap: clampGap(wmSrc.innerGap, 8, 64),
    borderSize: clampGap(wmSrc.borderSize, 1, 8)
  }
  var dlSrc = src && isPlainObject(src.downloads) ? src.downloads : {}
  var dlAudio = String(dlSrc.audioFormat || "m4a").toLowerCase()
  if (dlAudio !== "m4a" && dlAudio !== "mp3" && dlAudio !== "opus") dlAudio = "m4a"
  var downloads = {
    downloadDir: typeof dlSrc.downloadDir === "string" ? dlSrc.downloadDir.trim() : "",
    markdownDir: typeof dlSrc.markdownDir === "string" ? dlSrc.markdownDir.trim() : "",
    distillDir: typeof dlSrc.distillDir === "string" ? dlSrc.distillDir.trim() : "",
    fastDownloads: dlSrc.fastDownloads !== false,
    timestamps: dlSrc.timestamps === true,
    audioFormat: dlAudio,
    bonding: dlSrc.bonding !== false
  }
  var qpSrc = src && isPlainObject(src.quitProtection) ? src.quitProtection : DEFAULTS.quitProtection
  var quitProtection = Object.assign({}, qpSrc)
  quitProtection.excludedApps = Array.isArray(qpSrc.excludedApps) ? qpSrc.excludedApps.slice() : []
  return {
    version: 1,
    features: features,
    hotkeys: hotkeys,
    quicklinks: quicklinks,
    snippets: snippets,
    hyperKey: hyperKey,
    behavior: behavior,
    windowManagement: windowManagement,
    downloads: downloads,
    quitProtection: quitProtection,
    dictation: normalizeDictation(src ? src.dictation : null),
    // CustomStore.qml runs spotify/SpotifyModel.js normalizeSettings() over this copy.
    spotify: Object.assign({}, src && isPlainObject(src.spotify) ? src.spotify : DEFAULTS.spotify),
    // CustomStore.qml runs Tailnet.js normalizeSettings() over this copy.
    tailnet: Object.assign({}, src && isPlainObject(src.tailnet) ? src.tailnet : DEFAULTS.tailnet)
  }
}

// A settings patch from Settings or the RPC. A wrong key or value is an
// error here: normalize() would quietly turn it into the default.
function mergeDictationPatch(current, patch) {
  if (!isPlainObject(patch)) throw new Error("dictation patch must be an object")
  var next = normalizeDictation(current)
  for (var key in patch) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS.dictation, key)) throw new Error("Unknown dictation setting: " + key)
    var val = patch[key]
    var want = typeof DEFAULTS.dictation[key]
    if (typeof val !== want || (want === "number" && !isFinite(val))) throw new Error("Dictation setting " + key + " must be a " + want)
    if (key === "mode" && DICTATION_MODES.indexOf(val) < 0) throw new Error("Dictation mode must be one of " + DICTATION_MODES.join(", "))
    if (key === "destination" && DICTATION_DESTINATIONS.indexOf(val) < 0) throw new Error("Dictation destination must be one of " + DICTATION_DESTINATIONS.join(", "))
    next[key] = val
  }
  return normalizeDictation(next)
}

// True when switching this feature adds or removes a line in the hotkeys file.
function featureGatesHotkeys(key) {
  if (key === "quitProtection") return true
  for (var id in FEATURE_GATED_HOTKEYS) {
    if (Object.prototype.hasOwnProperty.call(FEATURE_GATED_HOTKEYS, id) && FEATURE_GATED_HOTKEYS[id] === key) return true
  }
  return false
}

function isCandidateEnabled(candidate, features) {
  if (!features) return true
  if (!candidate) return false
  if (candidate.id === SETTINGS_BUILTIN.id) return true
  if (candidate.id === "builtin:clipboard-history") return features.clipboardHistory !== false
  if (candidate.id === "builtin:emoji-picker") return features.emojiPicker !== false
  if (candidate.id === "builtin:switch-theme") return features.switchTheme !== false
  if (candidate.id === "builtin:calculator-history") return features.calculator !== false
  if (candidate.id === SWITCH_WINDOWS_BUILTIN.id) return features.windowSwitcher !== false
  if (candidate.id === SEARCH_SNIPPETS_BUILTIN.id) return features.snippets !== false
  if (candidate.id === PASTE_PLAIN_TEXT_BUILTIN.id) return features.pastePlainText !== false
  if (candidate.id === DICTATION_BUILTIN.id) return features.dictation !== false
  // Off unless switched on: a missing switch hides Spotify and Tailnet.
  if (typeof candidate.id === "string" && (candidate.id === "builtin:spotify" || candidate.id.indexOf("builtin:spotify-") === 0)) return features.spotify === true
  if (typeof candidate.id === "string" && candidate.id.indexOf("builtin:tailnet-") === 0) {
    var tKey = candidate.featureKey || (candidate.id === "builtin:tailnet-reveal-last-received" ? "tailnetReceive" : "tailnetSend")
    return features[tKey] === true
  }
  if (typeof candidate.id === "string" && candidate.id.indexOf("builtin:editor-") === 0) return features.markdownEditor !== false
  // As OmarchyExtras.isEnabled: an extra carries the key of its own switch.
  if (candidate.kind === "extra") return !candidate.featureKey || features[candidate.featureKey] !== false
  if (candidate.id === "builtin:google-search" || candidate.id === "builtin:duckduckgo-search") {
    return features.webFallbacks !== false
  }
  if (candidate.kind === "quicklink") return features.quicklinks !== false
  if (candidate.kind === "snippet") return features.snippets !== false
  if (candidate.kind === "wm") return features.windowManagement !== false
  if (candidate.kind === "download") {
    var dlFk = candidate.featureKey || "downloads"
    return features[dlFk] !== false
  }
  if (candidate.kind === "script") return features.scriptCommands !== false
  if (candidate.kind && candidate.kind.indexOf("omarchy-") === 0) return features.omarchyMenu !== false
  return true
}

function sourceGroupFor(candidate) {
  if (candidate && candidate.kind === "quicklink") return "quicklink"
  if (candidate && candidate.kind === "snippet") return "snippet"
  if (candidate && candidate.kind === "wm") return "wm"
  if (candidate && candidate.kind === "download") return "download"
  if (candidate && candidate.kind === "app") return "app"
  if (candidate && candidate.kind === "script") return "script"
  if (candidate && candidate.kind && candidate.kind.indexOf("omarchy-") === 0) return "omarchy"
  return "builtin"
}

var COMMAND_GROUP_ORDER = ["builtin", "quicklink", "snippet", "wm", "download", "app", "script", "omarchy"]
var COMMAND_GROUP_RANK = { builtin: 0, quicklink: 1, snippet: 2, wm: 3, download: 4, app: 5, script: 6, omarchy: 7 }
var COMMAND_GROUP_LABELS = {
  builtin: "Built-ins",
  quicklink: "Quicklinks",
  snippet: "Snippets",
  wm: "Window",
  download: "Downloads",
  app: "Apps",
  script: "Scripts",
  omarchy: "Omarchy"
}

function isCommandActive(cmd) {
  return !!cmd && cmd.cmdEnabled !== false && cmd.moduleEnabled !== false
}

function isCommandCustomized(cmd) {
  if (!cmd) return false
  if (cmd.isFavorite) return true
  if (String(cmd.alias || "").trim().length > 0) return true
  if (String(cmd.hotkey || "").trim().length > 0) return true
  return false
}

function commandHaystack(cmd) {
  if (cmd && typeof cmd._haystack === "string" && cmd._haystack.length > 0) return cmd._haystack
  return (
    String(cmd && cmd.title || "") + "\n"
    + String(cmd && cmd.subtitle || "") + "\n"
    + String(cmd && cmd.alias || "") + "\n"
    + String(cmd && (cmd.cmdId || cmd.id) || "") + "\n"
    + String(cmd && cmd.hotkey || "")
  ).toLowerCase()
}

function compareByTitleAndId(a, b) {
  var ta = String(a.title || "").toLowerCase()
  var tb = String(b.title || "").toLowerCase()
  if (ta !== tb) return ta < tb ? -1 : 1
  var ia = String(a.cmdId || a.id || "")
  var ib = String(b.cmdId || b.id || "")
  return ia < ib ? -1 : (ia > ib ? 1 : 0)
}

function compareByGroupThenTitle(a, b) {
  var ga = Object.prototype.hasOwnProperty.call(COMMAND_GROUP_RANK, a.sourceGroup) ? COMMAND_GROUP_RANK[a.sourceGroup] : 99
  var gb = Object.prototype.hasOwnProperty.call(COMMAND_GROUP_RANK, b.sourceGroup) ? COMMAND_GROUP_RANK[b.sourceGroup] : 99
  if (ga !== gb) return ga - gb
  return compareByTitleAndId(a, b)
}

function filterAndSortCommands(commands, opts) {
  var list = Array.isArray(commands) ? commands : []
  var cfg = isPlainObject(opts) ? opts : {}
  var query = String(cfg.query || "").trim().toLowerCase()
  var terms = query.length > 0 ? query.split(/\s+/) : []
  var sourceFilter = String(cfg.sourceFilter || "all")
  var statusFilter = String(cfg.statusFilter || "all")
  var sortMode = String(cfg.sortMode || "status")

  var totalEnabled = 0
  var totalDisabled = 0
  var scoped = []
  var counts = { all: 0, enabled: 0, disabled: 0, customized: 0 }

  for (var i = 0; i < list.length; i++) {
    var c = list[i]
    if (!c) continue
    var activeAll = isCommandActive(c)
    if (activeAll) totalEnabled++
    else totalDisabled++

    if (sourceFilter !== "all" && c.sourceGroup !== sourceFilter) continue
    if (terms.length > 0) {
      var hay = commandHaystack(c)
      var matched = true
      for (var t = 0; t < terms.length; t++) {
        if (hay.indexOf(terms[t]) < 0) {
          matched = false
          break
        }
      }
      if (!matched) continue
    }

    counts.all++
    if (activeAll) counts.enabled++
    else counts.disabled++
    if (isCommandCustomized(c)) counts.customized++

    if (statusFilter === "enabled" && !activeAll) continue
    if (statusFilter === "disabled" && activeAll) continue
    if (statusFilter === "customized" && !isCommandCustomized(c)) continue
    scoped.push(c)
  }

  function withSection(item, sectionTitle) {
    return Object.assign({}, item, { sectionTitle: sectionTitle })
  }

  var rows = []
  if (sortMode === "category") {
    var buckets = {}
    var extraGroups = []
    for (var j = 0; j < scoped.length; j++) {
      var grp = String(scoped[j].sourceGroup || "other")
      if (!buckets[grp]) {
        buckets[grp] = []
        if (COMMAND_GROUP_ORDER.indexOf(grp) < 0) extraGroups.push(grp)
      }
      buckets[grp].push(scoped[j])
    }
    var orderedGroups = COMMAND_GROUP_ORDER.concat(extraGroups.sort())
    for (var g = 0; g < orderedGroups.length; g++) {
      var groupKey = orderedGroups[g]
      var groupRows = buckets[groupKey]
      if (!groupRows || groupRows.length === 0) continue
      groupRows.sort(function(a, b) {
        var aa = isCommandActive(a)
        var ba = isCommandActive(b)
        if (aa !== ba) return aa ? -1 : 1
        if (!!a.isFavorite !== !!b.isFavorite) return a.isFavorite ? -1 : 1
        if (a.isFavorite && b.isFavorite && Number(a.favoriteOrder) !== Number(b.favoriteOrder)) {
          return Number(a.favoriteOrder) - Number(b.favoriteOrder)
        }
        return compareByTitleAndId(a, b)
      })
      var groupTitle = (COMMAND_GROUP_LABELS[groupKey] || groupKey) + " · " + groupRows.length
      for (var k = 0; k < groupRows.length; k++) rows.push(withSection(groupRows[k], groupTitle))
    }
  } else if (sortMode === "frecency") {
    var byFreq = scoped.slice().sort(function(a, b) {
      var fa = Number(a.frecency || 0)
      var fb = Number(b.frecency || 0)
      if (fb !== fa) return fb - fa
      var aa = isCommandActive(a)
      var ba = isCommandActive(b)
      if (aa !== ba) return aa ? -1 : 1
      if (!!a.isFavorite !== !!b.isFavorite) return a.isFavorite ? -1 : 1
      return compareByTitleAndId(a, b)
    })
    for (var f = 0; f < byFreq.length; f++) rows.push(withSection(byFreq[f], ""))
  } else if (sortMode === "name") {
    var byName = scoped.slice().sort(compareByTitleAndId)
    for (var n = 0; n < byName.length; n++) rows.push(withSection(byName[n], ""))
  } else {
    var favs = []
    var enabled = []
    var disabled = []
    for (var s = 0; s < scoped.length; s++) {
      var item = scoped[s]
      if (!isCommandActive(item)) disabled.push(item)
      else if (item.isFavorite) favs.push(item)
      else enabled.push(item)
    }
    favs.sort(function(a, b) {
      var fa = Number(a.favoriteOrder)
      var fb = Number(b.favoriteOrder)
      if (isFinite(fa) && isFinite(fb) && fa !== fb) return fa - fb
      return compareByTitleAndId(a, b)
    })
    enabled.sort(compareByGroupThenTitle)
    disabled.sort(compareByGroupThenTitle)

    var showEnabledHeaders = statusFilter !== "enabled" || favs.length > 0
    var favHeader = favs.length > 0 ? ("Favorites · " + favs.length) : ""
    var enHeader = showEnabledHeaders && enabled.length > 0 ? ("Enabled · " + enabled.length) : ""
    var disHeader = statusFilter === "disabled" ? "" : (disabled.length > 0 ? ("Disabled · " + disabled.length) : "")

    for (var fi = 0; fi < favs.length; fi++) rows.push(withSection(favs[fi], favHeader))
    for (var ei = 0; ei < enabled.length; ei++) rows.push(withSection(enabled[ei], enHeader))
    for (var di = 0; di < disabled.length; di++) rows.push(withSection(disabled[di], disHeader))
  }

  return {
    rows: rows,
    counts: counts,
    totalEnabled: totalEnabled,
    totalDisabled: totalDisabled
  }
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

function hotkeysForFeatures(hotkeys, features) {
  var out = {}
  if (!isPlainObject(hotkeys)) return out
  for (var id in hotkeys) {
    if (!Object.prototype.hasOwnProperty.call(hotkeys, id)) continue
    var fk = Object.prototype.hasOwnProperty.call(FEATURE_GATED_HOTKEYS, id) ? FEATURE_GATED_HOTKEYS[id] : ""
    if (fk && isPlainObject(features) && features[fk] === false) continue
    out[id] = hotkeys[id]
  }
  return out
}

function renderHyprlandLua(hotkeys, titlesById, extraLua) {
  if (hotkeys !== undefined && hotkeys !== null && !isPlainObject(hotkeys)) {
    throw new Error("hotkeys must be an object")
  }
  var map = hotkeys || {}
  var lines = ["-- Managed by Omakast Settings. Edit in Omakast Settings; manual edits are overwritten on sync."]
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
  var out = lines.join("\n") + "\n"
  if (typeof extraLua === "string" && extraLua) out += "\n" + extraLua
  return out
}

function displayCombo(combo, useHyperSymbol) {
  var norm = normalizeCombo(combo)
  if (!norm) return ""
  var prefix = "SUPER + CTRL + ALT + SHIFT + "
  if (useHyperSymbol !== false && norm.indexOf(prefix) === 0) {
    return "\u2726 " + norm.slice(prefix.length)
  }
  return norm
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
    SWITCH_WINDOWS_BUILTIN: SWITCH_WINDOWS_BUILTIN,
    SEARCH_SNIPPETS_BUILTIN: SEARCH_SNIPPETS_BUILTIN,
    PASTE_PLAIN_TEXT_BUILTIN: PASTE_PLAIN_TEXT_BUILTIN,
    QUIT_PROTECTION_BUILTIN: QUIT_PROTECTION_BUILTIN,
    DICTATION_BUILTIN: DICTATION_BUILTIN,
    SPOTIFY_BUILTINS: SPOTIFY_BUILTINS,
    TAILNET_BUILTINS: TAILNET_BUILTINS,
    KBD_BACKLIGHT_BUILTINS: KBD_BACKLIGHT_BUILTINS,
    DICTATION_MODES: DICTATION_MODES,
    DICTATION_DESTINATIONS: DICTATION_DESTINATIONS,
    FEATURE_GATED_HOTKEYS: FEATURE_GATED_HOTKEYS,
    DEFAULTS: DEFAULTS,
    MODIFIER_ORDER: MODIFIER_ORDER,
    isValidCommandId: isValidCommandId,
    normalizeCombo: normalizeCombo,
    isValidCombo: isValidCombo,
    displayCombo: displayCombo,
    normalize: normalize,
    normalizeDictation: normalizeDictation,
    mergeDictationPatch: mergeDictationPatch,
    featureGatesHotkeys: featureGatesHotkeys,
    isCandidateEnabled: isCandidateEnabled,
    sourceGroupFor: sourceGroupFor,
    filterAndSortCommands: filterAndSortCommands,
    formatHyprKey: formatHyprKey,
    findHotkeyConflicts: findHotkeyConflicts,
    luaString: luaString,
    hotkeysForFeatures: hotkeysForFeatures,
    renderHyprlandLua: renderHyprlandLua,
    mergeConfigPatch: mergeConfigPatch
  }
}
