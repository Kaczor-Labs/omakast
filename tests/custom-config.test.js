const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const CustomConfig = require("../custom/CustomConfig.js")
const Schema = require("../core/Schema.js")

const root = path.join(__dirname, "..")
const customDir = path.join(root, "custom")

test("CustomConfig runs in a clean ES5 context without Node or Qt globals", () => {
  const src = fs.readFileSync(path.join(customDir, "CustomConfig.js"), "utf8")
  const ctx = vm.createContext({})
  vm.runInContext(src, ctx)
  assert.equal(ctx.isValidCommandId("builtin:omakast-settings"), true)
  assert.equal(ctx.normalizeCombo("meta + space"), "SUPER + SPACE")
})

test("constants and defaults match expected Omakast catalog", () => {
  assert.deepEqual(CustomConfig.FEATURE_KEYS, [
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
  ])
  assert.deepEqual(CustomConfig.GLOBAL_SHORTCUT_IDS, [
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
  ])
  for (const id of CustomConfig.GLOBAL_SHORTCUT_IDS) {
    assert.equal(typeof CustomConfig.GLOBAL_SHORTCUT_TITLES[id], "string")
    assert.ok(CustomConfig.GLOBAL_SHORTCUT_TITLES[id].length > 0)
  }
  assert.equal(CustomConfig.SETTINGS_BUILTIN.id, "builtin:omakast-settings")
  assert.equal(CustomConfig.SETTINGS_BUILTIN.run.customAction, "open-settings")
  assert.equal(CustomConfig.SWITCH_WINDOWS_BUILTIN.id, "builtin:switch-windows")
  assert.equal(CustomConfig.SWITCH_WINDOWS_BUILTIN.run.push.kind, "windows")
  assert.equal(CustomConfig.DEFAULTS.version, 1)
  assert.equal(CustomConfig.DEFAULTS.features.superwhisperHelper, false)
  assert.equal(CustomConfig.DEFAULTS.features.quicklinks, true)
  assert.equal(CustomConfig.DEFAULTS.features.windowSwitcher, true)
  assert.deepEqual(CustomConfig.DEFAULTS.quicklinks, [])
  assert.equal(CustomConfig.DEFAULTS.hotkeys["omacast:toggle"], "SUPER + SPACE")
  assert.deepEqual(CustomConfig.MODIFIER_ORDER, ["SUPER", "CTRL", "ALT", "SHIFT"])
})

test("isValidCommandId accepts safe IDs and rejects injection payloads", () => {
  for (const valid of [
    "omacast:toggle",
    "app:org.gnome.Files",
    "omarchy:appearance.theme",
    "builtin:omakast-settings",
    "script:/home/u/.config/omacast/script-commands/my_cmd-1@v2.sh"
  ]) {
    assert.equal(CustomConfig.isValidCommandId(valid), true, valid)
  }
  for (const bad of [
    "",
    null,
    undefined,
    123,
    {},
    "foo bar",
    "foo; rm -rf /",
    "foo' && id",
    'foo" .. os.execute() .. "',
    "foo\nbar",
    "foo\\bar",
    "foo$(id)",
    "foo`id`"
  ]) {
    assert.equal(CustomConfig.isValidCommandId(bad), false, String(bad))
  }
})

test("normalizeCombo and isValidCombo canonicalize aliases, order modifiers, and reject malformed combos", () => {
  assert.equal(CustomConfig.normalizeCombo("meta + space"), "SUPER + SPACE")
  assert.equal(CustomConfig.normalizeCombo("win+control+mod1+shift+a"), "SUPER + CTRL + ALT + SHIFT + A")
  assert.equal(CustomConfig.normalizeCombo("cmd + mod4 + return"), "SUPER + RETURN")
  assert.equal(CustomConfig.normalizeCombo("shift + alt + super + ctrl + f12"), "SUPER + CTRL + ALT + SHIFT + F12")
  assert.equal(CustomConfig.normalizeCombo("SUPER + SUPER + SPACE"), "SUPER + SPACE")
  assert.equal(CustomConfig.normalizeCombo("print"), "PRINT")
  assert.equal(CustomConfig.normalizeCombo("ctrl + COMMA"), "CTRL + comma")
  assert.equal(CustomConfig.normalizeCombo("super + Period"), "SUPER + period")
  assert.equal(CustomConfig.normalizeCombo("alt + SLASH"), "ALT + slash")
  assert.equal(CustomConfig.normalizeCombo("ctrl + semicolon"), "CTRL + semicolon")
  assert.equal(CustomConfig.normalizeCombo("ctrl + apostrophe"), "CTRL + apostrophe")
  assert.equal(CustomConfig.normalizeCombo("ctrl + bracketleft"), "CTRL + bracketleft")
  assert.equal(CustomConfig.normalizeCombo("ctrl + bracketright"), "CTRL + bracketright")
  assert.equal(CustomConfig.normalizeCombo("ctrl + minus"), "CTRL + minus")
  assert.equal(CustomConfig.normalizeCombo("ctrl + equal"), "CTRL + equal")
  assert.equal(CustomConfig.normalizeCombo("ctrl + grave"), "CTRL + grave")
  assert.equal(CustomConfig.normalizeCombo("ctrl + backslash"), "CTRL + backslash")
  assert.equal(CustomConfig.normalizeCombo("alt + backspace"), "ALT + BACKSPACE")
  assert.equal(CustomConfig.normalizeCombo("alt + tab"), "ALT + TAB")
  assert.equal(CustomConfig.normalizeCombo("escape"), "ESCAPE")
  assert.equal(CustomConfig.normalizeCombo("super + delete"), "SUPER + Delete")
  assert.equal(CustomConfig.normalizeCombo("super + left"), "SUPER + Left")
  assert.equal(CustomConfig.normalizeCombo("super + right"), "SUPER + Right")
  assert.equal(CustomConfig.normalizeCombo("super + up"), "SUPER + Up")
  assert.equal(CustomConfig.normalizeCombo("super + down"), "SUPER + Down")
  assert.equal(CustomConfig.normalizeCombo("super + home"), "SUPER + Home")
  assert.equal(CustomConfig.normalizeCombo("super + end"), "SUPER + End")
  assert.equal(CustomConfig.normalizeCombo("super + page_up"), "SUPER + Page_Up")
  assert.equal(CustomConfig.normalizeCombo("super + page_down"), "SUPER + Page_Down")
  assert.equal(CustomConfig.normalizeCombo("super + 9"), "SUPER + 9")

  for (const bad of [
    "",
    null,
    undefined,
    "SUPER",
    "SUPER + ",
    "+ A",
    "SUPER + A + B",
    "SUPER + foo bar",
    'SUPER + "SPACE"',
    "SUPER + 'SPACE'",
    "SUPER + SPACE\nos.execute()",
    "SUPER + a..b",
    "SUPER + ;",
    "SUPER + ,"
  ]) {
    assert.equal(CustomConfig.normalizeCombo(bad), "", String(bad))
    assert.equal(CustomConfig.isValidCombo(bad), false, String(bad))
  }
  assert.equal(CustomConfig.isValidCombo("alt + space"), true)
})

test("formatHyprKey maps Qt keys and modifiers and rejects bare modifiers", () => {
  const SHIFT = 0x02000000
  const CTRL = 0x04000000
  const ALT = 0x08000000
  const META = 0x10000000

  assert.equal(CustomConfig.formatHyprKey(0x20, META), "SUPER + SPACE")
  assert.equal(CustomConfig.formatHyprKey(0x2c, CTRL), "CTRL + comma")
  assert.equal(CustomConfig.formatHyprKey(0x2e, ALT | SHIFT), "ALT + SHIFT + period")
  assert.equal(CustomConfig.formatHyprKey(0x3c, SHIFT), "SHIFT + comma")
  assert.equal(CustomConfig.formatHyprKey(0x01000030, CTRL), "CTRL + F1")
  assert.equal(CustomConfig.formatHyprKey(0x0100003b, META | ALT), "SUPER + ALT + F12")
  assert.equal(CustomConfig.formatHyprKey(0x61, CTRL | SHIFT), "CTRL + SHIFT + A")
  assert.equal(CustomConfig.formatHyprKey(0x41, META | CTRL | ALT | SHIFT), "SUPER + CTRL + ALT + SHIFT + A")
  assert.equal(CustomConfig.formatHyprKey(0x35, ALT), "ALT + 5")
  assert.equal(CustomConfig.formatHyprKey(0x01000004, META), "SUPER + RETURN")
  assert.equal(CustomConfig.formatHyprKey(0x01000009, 0), "PRINT")
  assert.equal(CustomConfig.formatHyprKey(0x01000007, CTRL), "CTRL + Delete")
  assert.equal(CustomConfig.formatHyprKey(0x01000012, META), "SUPER + Left")
  assert.equal(CustomConfig.formatHyprKey(0x01000016, CTRL), "CTRL + Page_Up")

  for (const bare of [0x01000020, 0x01000021, 0x01000022, 0x01000023, 0x01000024, 0x01000053, 0x01000054, 0x01001103]) {
    assert.equal(CustomConfig.formatHyprKey(bare, META | CTRL), "")
  }
  assert.equal(CustomConfig.formatHyprKey(NaN, 0), "")
  assert.equal(CustomConfig.formatHyprKey(null, 0), "")
  assert.equal(CustomConfig.formatHyprKey(0x01009999, CTRL), "")
})

test("normalize handles null, malformed, partial, and explicit empty hotkeys", () => {
  for (const input of [null, undefined, "bad", 42, []]) {
    const out = CustomConfig.normalize(input)
    assert.equal(out.version, 1)
    assert.deepEqual(out.features, CustomConfig.DEFAULTS.features)
    assert.deepEqual(out.hotkeys, CustomConfig.DEFAULTS.hotkeys)
    assert.deepEqual(out.quicklinks, [])
  }

  const withLinks = CustomConfig.normalize({
    quicklinks: [{ id: "gh", name: "GitHub", link: "https://github.com/search?q={query}" }, "bad-entry"]
  })
  assert.equal(withLinks.quicklinks.length, 1)
  assert.equal(withLinks.quicklinks[0].id, "gh")

  const partial = CustomConfig.normalize({
    version: 99,
    features: { calculator: false, superwhisperHelper: "yes", unknownFeature: true },
    hotkeys: {
      "omacast:toggle": "meta+space",
      "app:firefox": "ctrl + shift + f",
      "bad id": "SUPER + A",
      "app:badcombo": "SUPER + ;"
    }
  })
  assert.equal(partial.version, 1)
  assert.equal(partial.features.calculator, false)
  assert.equal(partial.features.superwhisperHelper, false)
  assert.equal("unknownFeature" in partial.features, false)
  assert.deepEqual(partial.hotkeys, {
    "omacast:toggle": "SUPER + SPACE",
    "app:firefox": "CTRL + SHIFT + F"
  })

  const cleared = CustomConfig.normalize({ features: {}, hotkeys: {} })
  assert.deepEqual(cleared.hotkeys, {})
})

test("isCandidateEnabled and sourceGroupFor classify and gate candidates accurately", () => {
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:clipboard-history" }, null), true)
  const allOff = {
    calculator: false,
    clipboardHistory: false,
    emojiPicker: false,
    switchTheme: false,
    omarchyMenu: false,
    webFallbacks: false,
    scriptCommands: false,
    superwhisperHelper: false,
    quicklinks: false,
    windowSwitcher: false,
    downloads: false,
    distill: false,
    torrents: false
  }
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:omakast-settings" }, allOff), true)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:clipboard-history" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:emoji-picker" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:switch-theme" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:calculator-history" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:switch-windows" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "quicklink:gh", kind: "quicklink" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "download:video", kind: "download", featureKey: "downloads" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "download:queue-link", kind: "download", featureKey: "distill" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "download:torrent", kind: "download", featureKey: "torrents" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:google-search" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "builtin:duckduckgo-search" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "script:/tmp/a.sh", kind: "script" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "omarchy:system.lock", kind: "omarchy-action" }, allOff), false)
  assert.equal(CustomConfig.isCandidateEnabled({ id: "app:firefox", kind: "app" }, allOff), true)

  assert.equal(CustomConfig.sourceGroupFor({ kind: "app" }), "app")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "script" }), "script")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "quicklink" }), "quicklink")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "snippet" }), "snippet")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "wm" }), "wm")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "download" }), "download")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "omarchy-menu" }), "omarchy")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "omarchy-action" }), "omarchy")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "builtin" }), "builtin")
  assert.equal(CustomConfig.sourceGroupFor({ kind: "fallback" }), "builtin")
})

test("findHotkeyConflicts detects duplicate normalized combos deterministically", () => {
  assert.deepEqual(CustomConfig.findHotkeyConflicts({
    "omacast:toggle": "SUPER + SPACE",
    "app:firefox": "ALT + F"
  }), {})

  assert.deepEqual(CustomConfig.findHotkeyConflicts({
    "app:z": "meta + space",
    "omacast:toggle": "SUPER + SPACE",
    "app:a": "CTRL + comma",
    "app:b": "control + COMMA",
    "bad id": "SUPER + SPACE"
  }), {
    "CTRL + comma": ["app:a", "app:b"],
    "SUPER + SPACE": ["app:z", "omacast:toggle"]
  })
})

test("luaString and renderHyprlandLua escape unsafe strings and reject injection payloads", () => {
  assert.equal(CustomConfig.luaString('a\\b"c\nd\re\0f'), '"a\\\\b\\"c\\nd\\re\\000f"')
  assert.equal(CustomConfig.luaString("\x001"), '"\\0001"')
  assert.equal(CustomConfig.luaString("\x01"), '"\\001"')

  const lua = CustomConfig.renderHyprlandLua(
    {
      "app:firefox": "super + f",
      "omacast:emoji": "super + ctrl + space",
      "omacast:toggle": "alt + space",
      "omarchy:appearance.theme": "super + shift + t"
    },
    {
      "app:firefox": 'Firefox "Nightly"\nos.execute("bad")'
    }
  )

  const lines = lua.trimEnd().split("\n")
  assert.equal(lines[0], "-- Managed by Omakast Settings. Edit in Omakast Settings; manual edits are overwritten on sync.")
  assert.equal(lines[1], 'hl.unbind("ALT + SPACE")')
  assert.equal(lines[2], 'o.bind("ALT + SPACE", "Omakast Launcher", hl.dsp.global("omacast:toggle"), { submap_universal = true })')
  assert.equal(lines[3], 'hl.unbind("SUPER + CTRL + SPACE")')
  assert.equal(lines[4], 'o.bind("SUPER + CTRL + SPACE", "Omakast Emoji & Symbols", hl.dsp.global("omacast:emoji"), { submap_universal = true })')
  assert.equal(lines[5], 'hl.unbind("SUPER + F")')
  assert.equal(lines[6], 'o.bind("SUPER + F", "Firefox \\"Nightly\\"\\nos.execute(\\"bad\\")", "omacast run \'app:firefox\'")')
  assert.equal(lines[7], 'hl.unbind("SUPER + SHIFT + T")')
  assert.equal(lines[8], 'o.bind("SUPER + SHIFT + T", "omarchy:appearance.theme", "omacast run \'omarchy:appearance.theme\'")')

  assert.throws(() => CustomConfig.renderHyprlandLua({ "foo; rm -rf /": "SUPER + A" }), /Unsafe command id/)
  assert.throws(() => CustomConfig.renderHyprlandLua({ 'a" .. os.execute() .. "': "SUPER + A" }), /Unsafe command id/)
  assert.throws(() => CustomConfig.renderHyprlandLua({ "app:a": 'SUPER + SPACE"; os.execute("id")' }), /Invalid hotkey combo/)
  assert.throws(() => CustomConfig.renderHyprlandLua("not-an-object"), /hotkeys must be an object/)
})

test("mergeConfigPatch validates keys, types, choices, and preserves valid values", () => {
  const current = Schema.withConfigDefaults({ remToPxRate: 14, clockFormat: "24h" })
  const updated = CustomConfig.mergeConfigPatch(current, { workHoursPerDay: 6, currencyRates: false }, Schema)
  assert.equal(updated.remToPxRate, 14)
  assert.equal(updated.clockFormat, "24h")
  assert.equal(updated.workHoursPerDay, 6)
  assert.equal(updated.currencyRates, false)

  assert.throws(() => CustomConfig.mergeConfigPatch(current, null, Schema), /must be an object/)
  assert.throws(() => CustomConfig.mergeConfigPatch(current, { unknownKey: true }, Schema), /Unknown config key/)
  assert.throws(() => CustomConfig.mergeConfigPatch(current, { remToPxRate: "16" }, Schema), /must be a number/)
  assert.throws(() => CustomConfig.mergeConfigPatch(current, { remToPxRate: 0 }, Schema), /positive finite number/)
  assert.throws(() => CustomConfig.mergeConfigPatch(current, { clockFormat: "99h" }, Schema), /Invalid value/)
  assert.throws(() => CustomConfig.mergeConfigPatch(current, { clipboardHistoryDuration: "P99Y" }, Schema), /Invalid value/)
  assert.throws(() => CustomConfig.mergeConfigPatch(current, { clipboardDisabledApplications: [123] }, Schema), /array of strings/)
})

function listQmlFiles(dir, prefix = "") {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + "/" + entry.name : entry.name
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listQmlFiles(full, rel))
    else if (entry.name.endsWith(".qml")) out.push({ rel, full })
  }
  return out
}

function stripLineComments(source) {
  return source.split("\n").map((line) => line.replace(/(^|\s)\/\/.*$/, "")).join("\n")
}

function findTextBlocks(source) {
  const blocks = []
  const re = /\bText\s*\{/g
  let m
  while ((m = re.exec(source)) !== null) {
    let depth = 0
    let i = source.indexOf("{", m.index)
    const start = i
    for (; i < source.length; i++) {
      if (source[i] === "{") depth++
      else if (source[i] === "}") {
        depth--
        if (depth === 0) {
          blocks.push(source.slice(start, i + 1))
          break
        }
      }
    }
  }
  return blocks
}

test("all QML files under custom/ import every Quickshell module used and obey QML safety rules", () => {
  const files = listQmlFiles(customDir)
  const rels = files.map((f) => f.rel).sort()
  for (const required of ["Bridge.qml", "CustomStore.qml", "HotkeyService.qml", "WindowSource.qml"]) {
    assert.ok(rels.includes(required), `missing custom/${required}`)
  }

  const moduleChecks = {
    "Quickshell.Hyprland": /\bHyprland\.|\b(GlobalShortcut|HyprlandFocusGrab)\s*\{/,
    "Quickshell.Wayland": /\b(WlrLayer|WlrKeyboardFocus|WlrLayershell|ToplevelManager)\b/,
    "Quickshell.Io": /\b(Process|IpcHandler|FileView|StdioCollector|SplitParser|Socket)\s*\{|\bFileViewError\b/,
    "Quickshell": /\bQuickshell\.(env|execDetached|screens|clipboardText)\b/
  }
  const jsGlobals = new Set([
    "escape", "unescape", "eval", "isNaN", "isFinite", "parseInt", "parseFloat",
    "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent",
    "String", "Number", "Boolean", "Array", "Object", "Function", "Math",
    "JSON", "Date", "RegExp", "Error", "Promise", "Map", "Set"
  ])

  for (const { rel, full } of files) {
    const raw = fs.readFileSync(full, "utf8")
    const code = stripLineComments(raw)
    const imports = new Set([...code.matchAll(/^import\s+([\w.]+)/gm)].map((m) => m[1]))

    const bodyWithoutImports = code.replace(/^import\s+[^\n]*$/gm, "")

    for (const [mod, pattern] of Object.entries(moduleChecks)) {
      if (pattern.test(bodyWithoutImports)) {
        assert.ok(imports.has(mod), `custom/${rel} uses ${mod} without importing it`)
      }
    }

    for (const m of code.matchAll(/\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
      assert.ok(!jsGlobals.has(m[1]), `custom/${rel} names method "${m[1]}" after a JS global`)
    }

    for (const block of findTextBlocks(code)) {
      const textProp = block.match(/\btext\s*:\s*([^\n;]+)/)
      if (!textProp) continue
      const rhs = textProp[1].trim()
      const isStaticLiteral = /^("[^"\\]*"|'[^'\\]*')$/.test(rhs)
      if (!isStaticLiteral) {
        assert.match(block, /\btextFormat\s*:\s*Text\.PlainText\b/, `custom/${rel} has dynamic Text without textFormat: Text.PlainText`)
      }
    }
  }
})

test("LauncherWindow Never timeout guard and GeneralTab dead-knob removal hold", () => {
  const launcherWindow = fs.readFileSync(path.join(root, "ui/LauncherWindow.qml"), "utf8")
  assert.match(launcherWindow, /if\s*\(\s*seconds\s*===\s*0\s*\)\s*window\.popToRoot\(\)/)
  assert.match(launcherWindow, /else if\s*\(\s*seconds\s*>\s*0\s*\)/)

  const generalTab = fs.readFileSync(path.join(customDir, "tabs/GeneralTab.qml"), "utf8")
  assert.doesNotMatch(generalTab, /windowPresentationMode/)
  assert.doesNotMatch(generalTab, /showFavoritesInCompactMode/)
})

test("all scrollable launcher and settings surfaces wire qs.Ui.WheelScroll and CommandsTab reuses delegates", () => {
  const scrollTargets = [
    "ui/LauncherWindow.qml",
    "ui/ActionPanel.qml",
    "custom/tabs/GeneralTab.qml",
    "custom/tabs/FeaturesTab.qml",
    "custom/tabs/CommandsTab.qml",
    "custom/tabs/QuicklinksTab.qml",
    "custom/tabs/HotkeysTab.qml",
    "custom/tabs/SystemTab.qml"
  ]
  for (const rel of scrollTargets) {
    const src = fs.readFileSync(path.join(root, rel), "utf8")
    assert.match(src, /^import qs\.Ui\b/m, `${rel} must import qs.Ui`)
    assert.match(src, /\bWheelScroll\s*\{/, `${rel} must instantiate WheelScroll`)
  }

  const commandsTab = fs.readFileSync(path.join(customDir, "tabs/CommandsTab.qml"), "utf8")
  assert.match(commandsTab, /\breuseItems:\s*true\b/)
  assert.match(commandsTab, /\bListView\.onReused\b/)
  assert.match(commandsTab, /\bheight:\s*Style\.space\(54\)/)
  assert.doesNotMatch(commandsTab, /rowLayout\.implicitHeight/)
})

test("Logo uses monochrome Omarchy glyph, Launcher title is Omakast, and Bridge guards omacast submap", () => {
  const logoQml = fs.readFileSync(path.join(root, "ui/Logo.qml"), "utf8")
  assert.match(logoQml, /font\.family:\s*"omarchy"/)
  assert.match(logoQml, /\\ue900/)
  assert.doesNotMatch(logoQml, /logo\.svg/)

  const launcherWin = fs.readFileSync(path.join(root, "ui/LauncherWindow.qml"), "utf8")
  assert.match(launcherWin, /title:\s*"Omakast"/)
  assert.doesNotMatch(launcherWin, /title:\s*"omacast"/)

  const bridgeQml = fs.readFileSync(path.join(customDir, "Bridge.qml"), "utf8")
  assert.match(bridgeQml, /^import Quickshell\.Hyprland\b/m)
  assert.match(bridgeQml, /onRawEvent/)
  assert.match(bridgeQml, /submap/)
})

test("filterAndSortCommands filters status/source/query and builds sorted sections", () => {
  const mk = (overrides) => Object.assign({
    cmdId: "cmd",
    title: "Cmd",
    subtitle: "",
    typeLabel: "",
    cmdEnabled: true,
    moduleEnabled: true,
    isFavorite: false,
    favoriteOrder: 999999,
    frecency: 1,
    alias: "",
    hotkey: "",
    sourceGroup: "app",
    _haystack: ""
  }, overrides)

  const sample = [
    mk({ cmdId: "builtin:switch-theme", title: "Switch Theme", sourceGroup: "builtin", isFavorite: true, favoriteOrder: 1, frecency: 3.5 }),
    mk({ cmdId: "quicklink:gh", title: "GitHub Issues", sourceGroup: "quicklink", alias: "gh", frecency: 9.0 }),
    mk({ cmdId: "app:firefox", title: "Firefox", sourceGroup: "app", hotkey: "SUPER + B", frecency: 6.0 }),
    mk({ cmdId: "app:beta", title: "Alpha Disabled", sourceGroup: "app", cmdEnabled: false, frecency: 2.0 }),
    mk({ cmdId: "omarchy:menu", title: "Module Off Cmd", sourceGroup: "omarchy", moduleEnabled: false, isFavorite: true, favoriteOrder: 0, frecency: 1.0 })
  ]

  const def = CustomConfig.filterAndSortCommands(sample, {
    query: "",
    sourceFilter: "all",
    statusFilter: "all",
    sortMode: "status"
  })
  assert.deepEqual(def.counts, { all: 5, enabled: 3, disabled: 2, customized: 4 })
  assert.equal(def.totalEnabled, 3)
  assert.equal(def.totalDisabled, 2)
  assert.deepEqual(def.rows.map((r) => r.cmdId), [
    "builtin:switch-theme",
    "quicklink:gh",
    "app:firefox",
    "app:beta",
    "omarchy:menu"
  ])
  assert.deepEqual(def.rows.map((r) => r.sectionTitle), [
    "Favorites · 1",
    "Enabled · 2",
    "Enabled · 2",
    "Disabled · 2",
    "Disabled · 2"
  ])

  const dis = CustomConfig.filterAndSortCommands(sample, {
    query: "",
    sourceFilter: "all",
    statusFilter: "disabled",
    sortMode: "status"
  })
  assert.equal(dis.rows.length, 2)
  assert.ok(dis.rows.every((r) => r.sectionTitle === ""))

  const enNoFav = CustomConfig.filterAndSortCommands(sample.filter((c) => !c.isFavorite), {
    query: "",
    sourceFilter: "all",
    statusFilter: "enabled",
    sortMode: "status"
  })
  assert.equal(enNoFav.rows.length, 2)
  assert.ok(enNoFav.rows.every((r) => r.sectionTitle === ""))

  const customOnly = CustomConfig.filterAndSortCommands(sample, {
    query: "",
    sourceFilter: "all",
    statusFilter: "customized",
    sortMode: "status"
  })
  assert.deepEqual(customOnly.rows.map((r) => r.cmdId), [
    "builtin:switch-theme",
    "quicklink:gh",
    "app:firefox",
    "omarchy:menu"
  ])

  const byCategory = CustomConfig.filterAndSortCommands(sample, {
    query: "",
    sourceFilter: "all",
    statusFilter: "all",
    sortMode: "category"
  })
  assert.deepEqual(byCategory.rows.map((r) => r.sectionTitle), [
    "Built-ins · 1",
    "Quicklinks · 1",
    "Apps · 2",
    "Apps · 2",
    "Omarchy · 1"
  ])
  assert.equal(byCategory.rows[2].cmdId, "app:firefox")
  assert.equal(byCategory.rows[3].cmdId, "app:beta")

  const byFrecency = CustomConfig.filterAndSortCommands(sample, {
    query: "",
    sourceFilter: "all",
    statusFilter: "all",
    sortMode: "frecency"
  })
  assert.deepEqual(byFrecency.rows.map((r) => r.cmdId), [
    "quicklink:gh",
    "app:firefox",
    "builtin:switch-theme",
    "app:beta",
    "omarchy:menu"
  ])
  assert.ok(byFrecency.rows.every((r) => r.sectionTitle === ""))

  const byName = CustomConfig.filterAndSortCommands(sample, {
    query: "",
    sourceFilter: "app",
    statusFilter: "all",
    sortMode: "name"
  })
  assert.equal(byName.counts.all, 2)
  assert.equal(byName.totalDisabled, 2)
  assert.deepEqual(byName.rows.map((r) => r.cmdId), ["app:beta", "app:firefox"])
})

test("DEFAULTS.hyperKey, normalize hyperKey, and displayCombo handle Hyper Key symbol formatting", () => {
  assert.deepEqual(CustomConfig.DEFAULTS.hyperKey, { displaySymbol: true })
  assert.deepEqual(CustomConfig.normalize(null).hyperKey, { displaySymbol: true })
  assert.deepEqual(CustomConfig.normalize({ hyperKey: { displaySymbol: false } }).hyperKey, { displaySymbol: false })
  assert.deepEqual(CustomConfig.normalize({ hyperKey: { displaySymbol: "no" } }).hyperKey, { displaySymbol: true })

  assert.equal(CustomConfig.displayCombo("SUPER + CTRL + ALT + SHIFT + W", true), "\u2726 W")
  assert.equal(CustomConfig.displayCombo("shift + alt + super + ctrl + space", true), "\u2726 SPACE")
  assert.equal(CustomConfig.displayCombo("SUPER + CTRL + ALT + SHIFT + W", false), "SUPER + CTRL + ALT + SHIFT + W")
  assert.equal(CustomConfig.displayCombo("SUPER + SPACE", true), "SUPER + SPACE")
  assert.equal(CustomConfig.displayCombo("", true), "")
})

test("direct non-anchored children of RowLayout/ColumnLayout define implicit or Layout.preferred sizing", () => {
  const files = listQmlFiles(customDir)
  const violations = []
  for (const { rel, full } of files) {
    const lines = fs.readFileSync(full, "utf8").split("\n")
    const stack = []
    for (let i = 0; i < lines.length; i++) {
      const clean = lines[i].replace(/\/\/.*$/, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "\"\"")
      const top = stack[stack.length - 1]
      if (top) {
        if (/^\s*width\s*:/.test(clean)) top.widthLine = i + 1
        if (/^\s*height\s*:/.test(clean)) top.heightLine = i + 1
        if (/^\s*Layout\.preferredWidth\s*:/.test(clean)) top.hasPrefW = true
        if (/^\s*Layout\.preferredHeight\s*:/.test(clean)) top.hasPrefH = true
        if (/^\s*implicitWidth\s*:/.test(clean)) top.hasImplW = true
        if (/^\s*implicitHeight\s*:/.test(clean)) top.hasImplH = true
        if (/^\s*Layout\.fillWidth\s*:\s*true\b/.test(clean)) top.hasFillW = true
        if (/^\s*Layout\.fillHeight\s*:\s*true\b/.test(clean)) top.hasFillH = true
        if (/^\s*anchors\.(fill|left|right|top|bottom|centerIn)\s*:/.test(clean)) top.hasAnchors = true
      }
      const tokens = clean.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\{|\{|\}/g)
      for (const tok of tokens) {
        if (tok[0] === "}") {
          const done = stack.pop()
          if (done && (done.parentType === "RowLayout" || done.parentType === "ColumnLayout") && !done.hasAnchors && done.type !== "Repeater") {
            if (done.widthLine && !done.hasPrefW && !done.hasImplW && !done.hasFillW) {
              violations.push(`custom/${rel}:${done.widthLine} (${done.type} in ${done.parentType} sets width without Layout.preferredWidth/implicitWidth)`)
            }
            if (done.heightLine && !done.hasPrefH && !done.hasImplH && !done.hasFillH) {
              violations.push(`custom/${rel}:${done.heightLine} (${done.type} in ${done.parentType} sets height without Layout.preferredHeight/implicitHeight)`)
            }
          }
        } else {
          const parent = stack[stack.length - 1]
          stack.push({
            type: tok[1] || "{",
            parentType: parent ? parent.type : "",
            widthLine: 0,
            heightLine: 0,
            hasPrefW: false,
            hasPrefH: false,
            hasImplW: false,
            hasImplH: false,
            hasFillW: false,
            hasFillH: false,
            hasAnchors: false
          })
        }
      }
    }
  }
  assert.deepEqual(violations, [])
})
