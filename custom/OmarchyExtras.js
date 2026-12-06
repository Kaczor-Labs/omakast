// Built-in commands that hand straight over to Omarchy's own commands. Each
// `command` is a constant: no user text is ever added to it. The same strings
// are what Omarchy's menu and key bindings run.

var FEATURE_KEYS = ["micMute", "audioOutputSwitch", "captureSuite", "passwordGenerator"]

var FEATURE_DEFAULTS = {
  micMute: true,
  audioOutputSwitch: true,
  captureSuite: true,
  passwordGenerator: true
}

var FEATURE_LABELS = {
  micMute: "Microphone Mute",
  audioOutputSwitch: "Audio Output Switch",
  captureSuite: "Capture Suite",
  passwordGenerator: "Password Generator"
}

var PASSWORD_VIEW = "password-generator"

var COMMANDS = [
  { id: "builtin:mic-mute", title: "Toggle Microphone Mute", subtitle: "Audio", featureKey: "micMute", glyph: "󰍬",
    command: "omarchy-audio-input-mute", hotkeyId: "omacast:mic-mute",
    keywords: ["mic", "microphone", "mute", "unmute", "audio", "input"] },
  { id: "builtin:audio-output-switch", title: "Switch Audio Output", subtitle: "Audio", featureKey: "audioOutputSwitch", glyph: "",
    command: "omarchy-audio-output-switch",
    keywords: ["audio", "output", "speaker", "headphones", "airpods", "sink"] },
  { id: "builtin:capture-screenshot", title: "Take Screenshot", subtitle: "Capture", featureKey: "captureSuite", glyph: "",
    command: "omarchy-capture-screenshot",
    keywords: ["screenshot", "omasnap", "capture", "snap", "region"] },
  // Starts a recording, or stops the one that is running.
  { id: "builtin:capture-screenrecord", title: "Toggle Screen Recording", subtitle: "Capture", featureKey: "captureSuite", glyph: "",
    command: "omarchy-capture-screenrecording",
    keywords: ["record", "screen", "video", "screenrecording", "capture"] },
  { id: "builtin:capture-color", title: "Pick Color", subtitle: "Capture", featureKey: "captureSuite", glyph: "󰃉",
    command: "pkill hyprpicker || hyprpicker -a",
    keywords: ["color", "picker", "hex", "eyedropper", "hyprpicker"] },
  { id: "builtin:capture-ocr", title: "Extract Text (OCR)", subtitle: "Capture", featureKey: "captureSuite", glyph: "󰴑",
    command: "omarchy-capture-text",
    keywords: ["ocr", "text", "extract", "screenshot", "scan"] },
  { id: "builtin:capture-qr", title: "Scan QR Code", subtitle: "Capture", featureKey: "captureSuite", glyph: "󰐲",
    command: "omarchy-capture-qr",
    keywords: ["qr", "barcode", "scan", "decode"] },
  { id: "builtin:generate-password", title: "Generate Password", subtitle: "Security", featureKey: "passwordGenerator", glyph: "",
    view: PASSWORD_VIEW, hotkeyId: "omacast:password-generator",
    keywords: ["password", "passphrase", "secret", "uuid", "pin", "generate"] }
]

function toCandidate(c) {
  var out = {
    id: c.id,
    type: "command",
    kind: "extra",
    title: c.title,
    subtitle: c.subtitle,
    keywords: c.keywords.slice(),
    typeLabel: "Command",
    glyph: c.glyph,
    glyphFont: "",
    featureKey: c.featureKey,
    run: c.view ? { kind: "view", view: c.view } : { kind: "shell", command: c.command },
    rootSearch: { when: "always" }
  }
  if (c.hotkeyId) out.hotkeyId = c.hotkeyId
  return out
}

function featureOn(features, key) {
  return !features || typeof features !== "object" || features[key] !== false
}

// Root-search candidates; a feature set to false drops its commands.
function commands(features) {
  var out = []
  for (var i = 0; i < COMMANDS.length; i++) {
    if (featureOn(features, COMMANDS[i].featureKey)) out.push(toCandidate(COMMANDS[i]))
  }
  return out
}

function commandById(id) {
  for (var i = 0; i < COMMANDS.length; i++) if (COMMANDS[i].id === id) return toCandidate(COMMANDS[i])
  return null
}

function isExtra(id) {
  return commandById(id) !== null
}

// For CustomConfig.isCandidateEnabled: candidates of other packs stay enabled.
function isEnabled(candidate, features) {
  var c = candidate ? commandById(candidate.id) : null
  return !c || featureOn(features, c.featureKey)
}

// Global shortcuts: `id` is the GlobalShortcut name, `commandId` what it runs,
// `featureKey` the switch that removes the binding.
function hotkeySpecs() {
  var out = []
  for (var i = 0; i < COMMANDS.length; i++) {
    var c = COMMANDS[i]
    if (c.hotkeyId) out.push({ id: c.hotkeyId, title: "Omakast " + c.title, commandId: c.id, featureKey: c.featureKey })
  }
  return out
}

function commandForHotkey(hotkeyId) {
  for (var i = 0; i < COMMANDS.length; i++) if (COMMANDS[i].hotkeyId && COMMANDS[i].hotkeyId === hotkeyId) return toCandidate(COMMANDS[i])
  return null
}

if (typeof module !== "undefined") {
  module.exports = {
    FEATURE_KEYS: FEATURE_KEYS,
    FEATURE_DEFAULTS: FEATURE_DEFAULTS,
    FEATURE_LABELS: FEATURE_LABELS,
    PASSWORD_VIEW: PASSWORD_VIEW,
    commands: commands,
    commandById: commandById,
    isExtra: isExtra,
    isEnabled: isEnabled,
    hotkeySpecs: hotkeySpecs,
    commandForHotkey: commandForHotkey
  }
}
