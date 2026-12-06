const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const vm = require("node:vm")
const { spawnSync } = require("node:child_process")

const root = path.join(__dirname, "..")
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8")
const CustomConfig = require("../custom/CustomConfig.js")
const Extras = require("../custom/OmarchyExtras.js")
const Editor = require("../custom/EditorCommands.js")
const PG = require("../custom/PasswordGenerator.js")
const Dictation = require("../custom/Dictation.js")
const RootSearch = require("../core/RootSearch.js")
const ClipboardHistory = require("../core/ClipboardHistory.js")

const backendSrc = read("Backend.qml")
const launcherSrc = read("Launcher.qml")
const bridgeSrc = read("custom/Bridge.qml")
const storeSrc = read("custom/CustomStore.qml")
const hotkeyServiceSrc = read("custom/HotkeyService.qml")
const featuresTabSrc = read("custom/tabs/FeaturesTab.qml")
const hotkeysTabSrc = read("custom/tabs/HotkeysTab.qml")

const NEW_FEATURES = ["dictation", "micMute", "audioOutputSwitch", "captureSuite", "passwordGenerator", "windowManagementHud", "markdownEditor"]
const NEW_SHORTCUTS = {
  "omacast:dictation": "dictation",
  "omacast:mic-mute": "micMute",
  "omacast:password-generator": "passwordGenerator",
  "omacast:new-note": "markdownEditor"
}

// A QML function or handler as a JS function: `pattern(args) {` up to the
// closing brace at the same indent, optionally after `anchor`.
function qmlFunction(source, pattern, anchor) {
  const from = anchor ? source.indexOf(anchor) : 0
  assert.ok(from >= 0, anchor)
  const m = new RegExp("\\n( *)" + pattern + "\\(([^)]*)\\) \\{").exec(source.slice(from))
  assert.ok(m, pattern)
  const open = from + m.index + m[0].length
  const line = source.slice(open, source.indexOf("\n", open))
  const body = line.trim().endsWith("}") ? line.slice(0, line.lastIndexOf("}")) : source.slice(open, source.indexOf("\n" + m[1] + "}", open))
  return "(function(" + m[2] + ") {" + body + "\n})"
}

// The text of one `Type { … }` block that holds `marker`.
function qmlBlock(source, opener, marker) {
  let at = -1
  for (;;) {
    at = source.indexOf(opener, at + 1)
    assert.ok(at >= 0, opener + " with " + marker)
    let depth = 0
    let end = at
    for (let i = source.indexOf("{", at); i < source.length; i++) {
      if (source[i] === "{") depth++
      else if (source[i] === "}" && --depth === 0) { end = i + 1; break }
    }
    const block = source.slice(at, end)
    if (block.includes(marker)) return block
  }
}

// What is between the braces of the block that `opener` (ending in "{") starts.
function braceBody(source, opener) {
  const open = source.indexOf(opener)
  assert.ok(open >= 0, opener)
  let depth = 0
  for (let i = open + opener.length - 1; i < source.length; i++) {
    if (source[i] === "{") depth++
    else if (source[i] === "}" && --depth === 0) return source.slice(open + opener.length, i)
  }
  assert.fail("unbalanced " + opener)
}

// --------------------------------------------------------------- CustomConfig

test("the new feature switches default on and stay a known key each", () => {
  for (const key of NEW_FEATURES) {
    assert.equal(CustomConfig.DEFAULTS.features[key], true, key)
    assert.ok(CustomConfig.FEATURE_KEYS.includes(key), key)
  }
  assert.deepEqual(CustomConfig.FEATURE_KEYS.slice().sort(), Object.keys(CustomConfig.DEFAULTS.features).sort())
  assert.equal(new Set(CustomConfig.FEATURE_KEYS).size, CustomConfig.FEATURE_KEYS.length)
  // CustomConfig cannot import OmarchyExtras or EditorCommands: its copies must equal theirs.
  for (const key of Extras.FEATURE_KEYS) assert.equal(CustomConfig.DEFAULTS.features[key], Extras.FEATURE_DEFAULTS[key], key)
  assert.ok(CustomConfig.FEATURE_KEYS.includes(Editor.FEATURE_KEY))
  assert.equal(CustomConfig.DEFAULTS.features.superwhisperHelper, false)
})

test("normalize keeps the new switches boolean and drops anything else", () => {
  const defaults = CustomConfig.normalize(null)
  for (const key of NEW_FEATURES) assert.equal(defaults.features[key], true, key)
  const off = {}
  for (const key of NEW_FEATURES) off[key] = false
  assert.deepEqual(NEW_FEATURES.map((k) => CustomConfig.normalize({ features: off }).features[k]), NEW_FEATURES.map(() => false))
  const junk = CustomConfig.normalize({ features: { dictation: "no", windowManagementHud: 0, markdownEditor: null, micMute: [] } })
  for (const key of ["dictation", "windowManagementHud", "markdownEditor", "micMute"]) assert.equal(junk.features[key], true, key)
  // An omakast.json written before these switches existed gains them, on.
  const old = CustomConfig.normalize({ features: { calculator: false }, hotkeys: {} })
  assert.equal(old.features.calculator, false)
  for (const key of NEW_FEATURES) assert.equal(old.features[key], true, key)
})

test("dictation settings default, and normalize clamps every field", () => {
  const defaults = { mode: "toggle", destination: "paste", playsSounds: true, idleReleaseSec: 300, micTarget: "" }
  assert.deepEqual(CustomConfig.DEFAULTS.dictation, defaults)
  for (const raw of [null, undefined, {}, { dictation: null }, { dictation: [] }, { dictation: "x" }, { dictation: 7 }]) {
    assert.deepEqual(CustomConfig.normalize(raw).dictation, defaults)
  }
  const n = (dictation) => CustomConfig.normalize({ dictation }).dictation
  assert.deepEqual(n({ mode: "pushToTalk", destination: "both", playsSounds: false, idleReleaseSec: 45, micTarget: "alsa_input.usb-mic" }),
    { mode: "pushToTalk", destination: "both", playsSounds: false, idleReleaseSec: 45, micTarget: "alsa_input.usb-mic" })
  for (const mode of ["hold", "", "TOGGLE", null, 1, ["toggle"]]) assert.equal(n({ mode }).mode, "toggle")
  for (const destination of ["type", "", "Paste", null, {}]) assert.equal(n({ destination }).destination, "paste")
  assert.equal(n({ destination: "copy" }).destination, "copy")
  for (const playsSounds of ["false", 0, null, undefined]) assert.equal(n({ playsSounds }).playsSounds, true)
  assert.deepEqual([9, 10, 10.4, 3600, 3601, -5, 1e9].map((idleReleaseSec) => n({ idleReleaseSec }).idleReleaseSec), [10, 10, 10, 3600, 3600, 10, 3600])
  for (const idleReleaseSec of ["60", null, NaN, Infinity, {}, true]) assert.equal(n({ idleReleaseSec }).idleReleaseSec, 300)
  assert.equal(n({ micTarget: "  52\n--target evil\u0000 " }).micTarget, "52--target evil")
  assert.equal(n({ micTarget: 52 }).micTarget, "")
  assert.equal(n({ micTarget: "x".repeat(400) }).micTarget.length, 256)
  assert.deepEqual(Object.keys(n({ extra: 1, mode: "toggle" })).sort(), Object.keys(defaults).sort())
  // What normalize accepts is what the service and the capture arguments accept.
  assert.deepEqual(CustomConfig.DICTATION_MODES, ["toggle", "pushToTalk"])
  for (const destination of CustomConfig.DICTATION_DESTINATIONS) assert.equal(Dictation.injectMode(destination), destination)
  for (const mode of CustomConfig.DICTATION_MODES) assert.equal(Dictation.transition(Dictation.initial(), "start", { mode }).machine.mode, mode)
  assert.deepEqual(Dictation.daemonArgs("bin", n({ idleReleaseSec: 1 }).idleReleaseSec).slice(-2), ["--idle-timeout", "10"])
  assert.equal(JSON.stringify(CustomConfig.normalize(CustomConfig.normalize({ dictation: { mode: "pushToTalk" } })).dictation),
    JSON.stringify(n({ mode: "pushToTalk" })))
})

test("the four new global shortcuts are known, titled and gated by their feature", () => {
  const ids = Object.keys(NEW_SHORTCUTS)
  // Spotify and Tailnet shortcuts came later; their own suites cover them.
  const later = (id) => id.startsWith("omacast:spotify") || id.startsWith("omacast:tailnet-")
  assert.deepEqual(CustomConfig.GLOBAL_SHORTCUT_IDS.filter((id) => !later(id)).slice(-ids.length), ids)
  assert.equal(new Set(CustomConfig.GLOBAL_SHORTCUT_IDS).size, CustomConfig.GLOBAL_SHORTCUT_IDS.length)
  for (const id of CustomConfig.GLOBAL_SHORTCUT_IDS) {
    assert.equal(CustomConfig.isValidCommandId(id), true, id)
    assert.match(CustomConfig.GLOBAL_SHORTCUT_TITLES[id], /^Omakast \S/, id)
  }
  assert.deepEqual(Object.keys(CustomConfig.GLOBAL_SHORTCUT_TITLES).sort(), CustomConfig.GLOBAL_SHORTCUT_IDS.slice().sort())
  assert.deepEqual(Object.fromEntries(Object.entries(CustomConfig.FEATURE_GATED_HOTKEYS).filter(([id]) => !later(id))), Object.assign({ "omacast:paste-plain-text": "pastePlainText" }, NEW_SHORTCUTS))
  for (const key of Object.values(CustomConfig.FEATURE_GATED_HOTKEYS)) assert.ok(CustomConfig.FEATURE_KEYS.includes(key), key)
  // The copies of OmarchyExtras.hotkeySpecs() and EditorCommands.HOTKEY_ID stay equal to their source.
  assert.equal(Extras.hotkeySpecs().length, 2)
  for (const spec of Extras.hotkeySpecs()) {
    assert.ok(CustomConfig.GLOBAL_SHORTCUT_IDS.includes(spec.id), spec.id)
    assert.equal(CustomConfig.GLOBAL_SHORTCUT_TITLES[spec.id], spec.title)
    assert.equal(CustomConfig.FEATURE_GATED_HOTKEYS[spec.id], spec.featureKey)
  }
  assert.equal(CustomConfig.FEATURE_GATED_HOTKEYS[Editor.HOTKEY_ID], Editor.FEATURE_KEY)
  // No new shortcut takes a key combination by default.
  assert.deepEqual(Object.keys(CustomConfig.DEFAULTS.hotkeys), ["omacast:toggle", "omacast:paste-plain-text"])
  for (const key of ["quitProtection", "pastePlainText", "dictation", "micMute", "passwordGenerator", "markdownEditor"]) {
    assert.equal(CustomConfig.featureGatesHotkeys(key), true, key)
  }
  for (const key of ["calculator", "captureSuite", "audioOutputSwitch", "windowManagementHud", "", "toString", undefined]) {
    assert.equal(CustomConfig.featureGatesHotkeys(key), false, String(key))
  }
})

test("HotkeyService renders the new shortcuts as global dispatches and drops them with their feature", () => {
  const bound = {
    "omacast:dictation": "SUPER + CTRL + D",
    "omacast:mic-mute": "SUPER + CTRL + M",
    "omacast:password-generator": "SUPER + CTRL + P",
    "omacast:new-note": "SUPER + CTRL + N",
    "builtin:generate-password": "SUPER + ALT + P"
  }
  const allOn = CustomConfig.normalize(null).features
  const lua = CustomConfig.renderHyprlandLua(CustomConfig.hotkeysForFeatures(bound, allOn), {})
  for (const id of Object.keys(NEW_SHORTCUTS)) {
    const title = CustomConfig.GLOBAL_SHORTCUT_TITLES[id]
    assert.ok(lua.includes(`hl.unbind("${bound[id]}")\no.bind("${bound[id]}", "${title}", hl.dsp.global("${id}"), { submap_universal = true })\n`), id)
  }
  // A command id is not a global shortcut: it runs through the CLI.
  assert.ok(lua.includes(`o.bind("SUPER + ALT + P", "builtin:generate-password", "omacast run 'builtin:generate-password'")`))
  assert.ok(lua.indexOf("omacast:dictation") < lua.indexOf("omacast:mic-mute"))
  assert.ok(lua.indexOf("omacast:password-generator") < lua.indexOf("omacast:new-note"))

  for (const [id, feature] of Object.entries(NEW_SHORTCUTS)) {
    const features = Object.assign({}, allOn, { [feature]: false })
    const gated = CustomConfig.hotkeysForFeatures(bound, features)
    assert.equal(id in gated, false, id)
    assert.equal(Object.keys(gated).length, Object.keys(bound).length - 1)
    assert.ok(!CustomConfig.renderHyprlandLua(gated, {}).includes(`"${id}"`), id)
  }
  // The service renders through that gate, and a gating switch rewrites the file at once.
  assert.match(hotkeyServiceSrc, /CustomConfig\.renderHyprlandLua\(CustomConfig\.hotkeysForFeatures\(service\.store \? service\.store\.hotkeys : \{\}, features\)/)
  assert.match(bridgeSrc, /if \(CustomConfig\.featureGatesHotkeys\(key\)\) hotkeyService\.syncAndReload\(\)/)
})

test("root candidates of the new packs follow their feature switch", () => {
  const allOn = CustomConfig.normalize(null).features
  const dictation = RootSearch.builtinCandidate(CustomConfig.DICTATION_BUILTIN)
  assert.deepEqual([dictation.id, dictation.title, dictation.subtitle, dictation.glyph, dictation.kind],
    ["builtin:dictation", "Start Dictation", "Dictation", "", "builtin"])
  assert.deepEqual(dictation.keywords, ["dictate", "dictation", "voice", "speech", "parakeet", "stt", "mic"])
  assert.deepEqual(dictation.run, { bridgeAction: "dictation-toggle" })
  assert.equal(CustomConfig.isCandidateEnabled(dictation, allOn), true)
  assert.equal(CustomConfig.isCandidateEnabled(dictation, Object.assign({}, allOn, { dictation: false })), false)

  // kind "extra" gives the same answer as OmarchyExtras.isEnabled, for every switch.
  const extras = Extras.commands()
  assert.equal(extras.length, 8)
  const states = [allOn, {}, ...Extras.FEATURE_KEYS.map((k) => Object.assign({}, allOn, { [k]: false })),
    Object.assign({}, allOn, Object.fromEntries(Extras.FEATURE_KEYS.map((k) => [k, false])))]
  for (const features of states) {
    for (const c of extras) {
      assert.equal(c.kind, "extra")
      assert.equal(CustomConfig.isCandidateEnabled(c, features), Extras.isEnabled(c, features), c.id)
    }
    assert.deepEqual(extras.filter((c) => CustomConfig.isCandidateEnabled(c, features)).map((c) => c.id), Extras.commands(features).map((c) => c.id))
  }
  assert.equal(CustomConfig.isCandidateEnabled({ id: "x", kind: "extra" }, { micMute: false }), true)
  assert.equal(CustomConfig.sourceGroupFor(extras[0]), "builtin")

  const editor = Editor.commands().map(RootSearch.builtinCandidate)
  for (const c of editor) {
    assert.equal(CustomConfig.isCandidateEnabled(c, allOn), true, c.id)
    assert.equal(CustomConfig.isCandidateEnabled(c, Object.assign({}, allOn, { markdownEditor: false })), false, c.id)
  }
  // The older packs are untouched by the new switches.
  const newOff = Object.assign({}, allOn, Object.fromEntries(NEW_FEATURES.map((k) => [k, false])))
  for (const c of [{ id: "builtin:clipboard-history" }, { id: "builtin:paste-plain-text" }, { id: "wm:left-half", kind: "wm" }, { id: "app:firefox", kind: "app" }]) {
    assert.equal(CustomConfig.isCandidateEnabled(c, newOff), true, c.id)
  }
})

// ------------------------------------------------------------- EditorCommands

test("EditorCommands runs in a clean VM context without Node or Qt globals", () => {
  const ctx = vm.createContext({})
  vm.runInContext(read("custom/EditorCommands.js"), ctx)
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.parseRecent('{"version":1,"entries":[{"path":"/n/a.md","title":"A","openedAt":5}]}'))),
    [{ path: "/n/a.md", title: "A", openedAt: 5 }])
  assert.equal(ctx.commands().length, 4)
})

test("the editor command pack is the documented one and follows its switch", () => {
  assert.deepEqual(Editor.commands().map((c) => [c.id, c.title, c.subtitle, c.glyph]), [
    ["builtin:editor-new-note", "New Note", "Editor", ""],
    ["builtin:editor-recent", "Notes & Recent Files", "Editor", ""],
    ["builtin:editor-open-file", "Open File in Editor", "Editor", ""],
    ["builtin:editor-notes-folder", "Open Notes Folder", "Editor", ""]
  ])
  assert.deepEqual(Editor.commands().map((c) => c.run), [
    { bridgeAction: "editor-new-note" },
    { push: { kind: "editor-recent", title: "Notes & Recent Files" } },
    { bridgeAction: "editor-open-file" },
    { bridgeAction: "editor-notes-folder" }
  ])
  for (const c of Editor.commands()) {
    assert.deepEqual(c.rootSearch, { when: "always" })
    assert.ok(c.keywords.length > 0)
    assert.equal(CustomConfig.isValidCommandId(c.id), true)
    assert.equal(RootSearch.builtinCandidate(c).kind, "builtin")
  }
  for (const on of [undefined, null, {}, [], "x", { markdownEditor: true }, { other: false }]) assert.equal(Editor.commands(on).length, 4)
  assert.deepEqual(Editor.commands({ markdownEditor: false }), [])
  // Fresh copies: a caller cannot change the pack.
  const first = Editor.commands()
  first[1].run.push.kind = "root"
  first[0].keywords.push("x")
  assert.equal(Editor.commands()[1].run.push.kind, "editor-recent")
  assert.ok(!Editor.commands()[0].keywords.includes("x"))
  assert.equal(Editor.commandById("builtin:editor-recent").title, "Notes & Recent Files")
  for (const id of ["builtin:dictation", "", null, undefined, "constructor", "__proto__"]) assert.equal(Editor.commandById(id), null)
  assert.equal(Editor.isEditorCommand("builtin:editor-new-note"), true)
  assert.equal(Editor.HOTKEY_ID, "omacast:new-note")
  assert.equal(Editor.RECENT_VIEW, "editor-recent")
})

test("recent.json v1 parses newest first with each path once", () => {
  const doc = { version: 1, entries: [
    { path: "/home/u/Notes/old.md", title: "Old", openedAt: 100 },
    { path: "/home/u/Notes/new.md", title: "New", openedAt: 300 },
    { path: "/home/u/Notes/old.md", title: "Old again", openedAt: 250 },
    { path: "/home/u/Notes/mid.md", title: "Mid", openedAt: 200 },
    { path: "/home/u/Notes/new.md", title: "Stale title", openedAt: 10 }
  ] }
  assert.deepEqual(Editor.parseRecent(JSON.stringify(doc)), [
    { path: "/home/u/Notes/new.md", title: "New", openedAt: 300 },
    { path: "/home/u/Notes/old.md", title: "Old again", openedAt: 250 },
    { path: "/home/u/Notes/mid.md", title: "Mid", openedAt: 200 }
  ])
  // Equal times keep the file's order; a missing title is the file name; a missing time sorts last.
  assert.deepEqual(Editor.parseRecent(JSON.stringify({ version: 1, entries: [
    { path: "/a/b.txt", openedAt: 5 }, { path: "/a/c.txt", title: "  ", openedAt: 5 }, { path: "/a/none.md", title: "No time" },
    { path: "/a/line.md", title: "two\nlines\u0000", openedAt: 9 }
  ] })), [
    { path: "/a/line.md", title: "two lines", openedAt: 9 },
    { path: "/a/b.txt", title: "b.txt", openedAt: 5 },
    { path: "/a/c.txt", title: "c.txt", openedAt: 5 },
    { path: "/a/none.md", title: "No time", openedAt: 0 }
  ])
})

test("a missing, corrupt or foreign recent.json is an empty list, never a throw", () => {
  const bad = [undefined, null, "", "   ", "{", "not json", "null", "[]", "42", '"x"', "{}", '{"version":1}', '{"version":1,"entries":{}}',
    '{"version":1,"entries":"x"}', '{"version":2,"entries":[{"path":"/a","openedAt":1}]}', '{"version":"1","entries":[{"path":"/a","openedAt":1}]}',
    '{"entries":[{"path":"/a","openedAt":1}]}', Buffer.from([0xff, 0xfe, 0x00]).toString("latin1"), 12, {}, []]
  for (const text of bad) assert.deepEqual(Editor.parseRecent(text), [], String(text))
  // Entries that are not a usable absolute path are skipped one by one.
  const mixed = { version: 1, entries: [null, 5, "x", [], {}, { path: 7 }, { path: "" }, { path: "relative/a.md" }, { path: "~/a.md" },
    { path: "/a\nb.md" }, { path: "/a\u0000.md" }, { path: "/" }, { path: "/" + "x".repeat(5000) },
    { path: "/ok/keep.md", title: 9, openedAt: "soon" }, { path: "/ok/neg.md", openedAt: -4 }, { path: "/ok/inf.md", openedAt: 1e999 }] }
  assert.deepEqual(Editor.parseRecent(JSON.stringify(mixed)), [
    { path: "/ok/keep.md", title: "keep.md", openedAt: 0 },
    { path: "/ok/neg.md", title: "neg.md", openedAt: 0 },
    { path: "/ok/inf.md", title: "inf.md", openedAt: 0 }
  ])
  assert.deepEqual(Editor.parseRecent('{"version":1,"entries":[{"path":"/__proto__","openedAt":1},{"path":"/constructor","openedAt":2}]}').map((e) => e.path),
    ["/constructor", "/__proto__"])
  const many = { version: 1, entries: Array.from({ length: 120 }, (_, i) => ({ path: "/n/" + i + ".md", openedAt: i + 1 })) }
  const capped = Editor.parseRecent(JSON.stringify(many))
  assert.equal(capped.length, 50)
  assert.equal(capped[0].path, "/n/119.md")
})

test("the recent list and the notes folder resolve as the editor resolves them", () => {
  assert.equal(Editor.recentPath("/home/u", ""), "/home/u/.local/state/omacast-editor/recent.json")
  assert.equal(Editor.recentPath("/home/u/", undefined), "/home/u/.local/state/omacast-editor/recent.json")
  assert.equal(Editor.recentPath("/home/u", "/var/state/"), "/var/state/omacast-editor/recent.json")
  assert.equal(Editor.recentPath("/home/u", "relative/state"), "/home/u/.local/state/omacast-editor/recent.json")
  assert.equal(Editor.recentPath("", ""), "")
  assert.equal(Editor.recentPath("home", ""), "")
  assert.equal(Editor.notesDir("/home/u/"), "/home/u/Notes")
  assert.equal(Editor.notesDir(""), "")
})

test("the notes folder listing parses to notes, newest first", (t) => {
  assert.deepEqual(Editor.parseNotesListing("100.5\t/n/a.md\n300.0\t/n/b c.md\njunk\n\n200\t/n/not-md.txt\n250\trelative.md\n300.0\t/n/b c.md\n"), [
    { path: "/n/b c.md", title: "b c", openedAt: 300 },
    { path: "/n/a.md", title: "a", openedAt: 100 }
  ])
  for (const text of [undefined, null, "", "\n\n", 5]) assert.deepEqual(Editor.parseNotesListing(text), [])
  assert.throws(() => Editor.notesListArgv("Notes"), /absolute/)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-notes-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, "sub.md"))
  fs.writeFileSync(path.join(dir, "sub.md", "deep.md"), "x")
  fs.writeFileSync(path.join(dir, "plain.txt"), "x")
  fs.writeFileSync(path.join(dir, "first.md"), "x")
  fs.writeFileSync(path.join(dir, "it's $(id) \"q\".md"), "x")
  fs.writeFileSync(path.join(dir, "two\nlines.md"), "x")
  fs.utimesSync(path.join(dir, "first.md"), 1000, 1000)
  fs.utimesSync(path.join(dir, "it's $(id) \"q\".md"), 2000, 2000)
  const argv = Editor.notesListArgv(dir)
  const out = spawnSync(argv[0], argv.slice(1), { encoding: "utf8" })
  assert.equal(out.status, 0, out.stderr)
  assert.deepEqual(Editor.parseNotesListing(out.stdout), [
    { path: path.join(dir, "it's $(id) \"q\".md"), title: "it's $(id) \"q\"", openedAt: 2000 },
    { path: path.join(dir, "first.md"), title: "first", openedAt: 1000 }
  ])
  // A folder that does not exist yet is an empty list.
  const missing = Editor.notesListArgv(path.join(dir, "nope"))
  assert.deepEqual(Editor.parseNotesListing(spawnSync(missing[0], missing.slice(1), { encoding: "utf8" }).stdout), [])
})

test("the view lists recent files, then other notes, and searches both", () => {
  const recent = [{ path: "/home/u/Notes/plan.md", title: "Quarter plan", openedAt: 300 }, { path: "/srv/doc/readme.txt", title: "readme", openedAt: 200 }]
  const notes = [{ path: "/home/u/Notes/ideas.md", title: "ideas", openedAt: 400 }, { path: "/home/u/Notes/plan.md", title: "plan", openedAt: 100 }]
  const all = Editor.sections(recent, notes, "", "/home/u")
  assert.deepEqual(all.map((s) => [s.id, s.title, s.rows.map((r) => r.id)]), [
    ["editor-recent", "Recent Files", ["editorfile:/home/u/Notes/plan.md", "editorfile:/srv/doc/readme.txt"]],
    ["editor-notes", "Notes", ["editorfile:/home/u/Notes/ideas.md"]]
  ])
  const row = all[0].rows[0]
  assert.deepEqual([row.title, row.subtitle, row.typeLabel, row.kind, row.path], ["Quarter plan", "~/Notes/plan.md", "Recent", "editor-file", "/home/u/Notes/plan.md"])
  assert.equal(all[0].rows[1].subtitle, "/srv/doc/readme.txt")
  assert.equal(all[1].rows[0].typeLabel, "Note")
  assert.deepEqual(row.rootSearch, { when: "never" })
  assert.equal(row.run, undefined)
  assert.deepEqual(Editor.sections(recent, notes, "  NOTES plan ", "/home/u").map((s) => s.rows.map((r) => r.title)), [["Quarter plan"]])
  assert.deepEqual(Editor.sections(recent, notes, "ideas", "/home/u").map((s) => s.id), ["editor-notes"])
  assert.deepEqual(Editor.sections(recent, notes, "nothing-matches", "/home/u"), [])
  assert.deepEqual(Editor.sections([], [], "", "/home/u"), [])
  assert.deepEqual(Editor.sections(null, undefined, "", ""), [])

  // Only a listed file can be opened by row id.
  assert.equal(Editor.fileForRow("editorfile:/home/u/Notes/ideas.md", recent, notes).title, "ideas")
  assert.equal(Editor.fileForRow("editorfile:/srv/doc/readme.txt", recent, notes).path, "/srv/doc/readme.txt")
  for (const id of ["editorfile:/etc/passwd", "editorfile:", "/home/u/Notes/ideas.md", "password:strong", "", null, undefined]) {
    assert.equal(Editor.fileForRow(id, recent, notes), null, String(id))
  }
  assert.deepEqual(Editor.actionsFor().map((a) => [a.id, a.shortcut]), [["open", "↵"], ["show-in-folder", "Ctrl ↵"]])
  assert.deepEqual(Editor.infoFor(recent[0], "/home/u"), [{ label: "Title", value: "Quarter plan" }, { label: "Path", value: "~/Notes/plan.md" }])
  assert.deepEqual(Editor.infoFor(null), [])
  assert.equal(Editor.dirName("/home/u/Notes/plan.md"), "/home/u/Notes")
  assert.equal(Editor.dirName("/plan.md"), "/")
})

test("editor arguments are fixed flags or one file after --", () => {
  assert.deepEqual(Editor.editorArgs("new-note"), ["--new-note"])
  assert.deepEqual(Editor.editorArgs("open-dialog"), ["--open-dialog"])
  assert.deepEqual(Editor.editorArgs("open", "/n/-rf --new-note.md"), ["--", "/n/-rf --new-note.md"])
  for (const bad of [undefined, "", "notes/a.md", "--new-note", "/a\nb", 5, null]) assert.throws(() => Editor.editorArgs("open", bad), /absolute/)
  assert.throws(() => Editor.editorArgs("delete", "/a"), /Unknown editor action/)
  const argv = Editor.launchArgv("open", "/n/a.md")
  assert.deepEqual(argv.slice(0, 2), ["sh", "-c"])
  assert.equal(argv[3], "omacast-editor")
  assert.deepEqual(JSON.parse(argv[4]), { icon: "", message: "omacast-editor is not installed", duration: 2500 })
  assert.deepEqual(argv.slice(5), ["--", "/n/a.md"])
  // The script is one constant: no path, flag or message is spliced into it.
  assert.equal(argv[2], Editor.launchArgv("new-note")[2])
  assert.ok(!argv[2].includes("/n/a.md"))
})

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-editor-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bin = path.join(dir, "bin")
  fs.mkdirSync(bin)
  const log = path.join(dir, "log")
  const stub = (name) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n{ printf '%s' "${name}"; for a in "$@"; do printf '\\t%s' "$a"; done; printf '\\n'; } >> "${log}"\n`, { mode: 0o755 })
  const run = (argv) => spawnSync(argv[0], argv.slice(1), { encoding: "utf8", env: { PATH: bin + ":/usr/bin:/bin", HOME: dir } })
  return { dir, log, stub, run, lines: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : []) }
}

test("launching without omacast-editor installed shows one clear OSD and starts nothing else", { skip: spawnSync("sh", ["-c", "command -v omacast-editor"], { env: { PATH: "/usr/bin:/bin" } }).status === 0 && "omacast-editor is installed system-wide" }, (t) => {
  const box = sandbox(t)
  box.stub("omarchy-shell")
  const out = box.run(Editor.launchArgv("open", "/n/a.md"))
  assert.equal(out.status, 0, out.stderr)
  const lines = box.lines()
  assert.equal(lines.length, 1)
  assert.deepEqual(lines[0].slice(0, 4), ["omarchy-shell", "-q", "osd", "show"])
  assert.equal(JSON.parse(lines[0][4]).message, "omacast-editor is not installed")
  assert.equal(lines[0].length, 5)
})

test("launching with omacast-editor installed hands it the arguments untouched", (t) => {
  const box = sandbox(t)
  box.stub("omarchy-shell")
  box.stub("omacast-editor")
  const nasty = "/n/it's $(touch " + path.join(box.dir, "pwned") + ") `id` \"q\" ;x *.md"
  for (const argv of [Editor.launchArgv("new-note"), Editor.launchArgv("open-dialog"), Editor.launchArgv("open", nasty)]) assert.equal(box.run(argv).status, 0)
  assert.deepEqual(box.lines(), [
    ["omacast-editor", "--new-note"],
    ["omacast-editor", "--open-dialog"],
    ["omacast-editor", "--", nasty]
  ])
  assert.equal(fs.existsSync(path.join(box.dir, "pwned")), false)
})

test("Open Notes Folder creates the folder, keeps an existing one as it is, and opens it", (t) => {
  const box = sandbox(t)
  box.stub("xdg-open")
  const notes = path.join(box.dir, "My Notes $(id)")
  assert.equal(box.run(Editor.notesFolderArgv(notes)).status, 0)
  assert.equal(fs.statSync(notes).isDirectory(), true)
  fs.chmodSync(notes, 0o750)
  assert.equal(box.run(Editor.notesFolderArgv(notes)).status, 0)
  assert.equal(fs.statSync(notes).mode & 0o777, 0o750)
  assert.deepEqual(box.lines(), [["xdg-open", notes], ["xdg-open", notes]])
  assert.throws(() => Editor.notesFolderArgv("Notes"), /absolute/)
})

// ------------------------------------------- Backend: clipboard suppression

function clipboardBackend() {
  const clock = { now: 1_000_000 }
  const removed = []
  const clipboardStore = {
    loaded: true, doc: { entries: [] },
    update(mutate) { const next = JSON.parse(JSON.stringify(this.doc)); mutate(next); this.doc = next }
  }
  const backend = {
    paths: { clipboard: "/clip" }, _suppressedClipboardHashes: {},
    config: { clipboardHistoryDuration: "unlimited", clipboardDisabledApplications: [] },
    persistableEntry: null, expectingPersistedHash: "", clipboardSelfHash: "", clipboardSelfAt: 0,
    activeApp: () => ({ appId: "kitty", name: "Kitty" }), emit() {}, log() {}
  }
  const context = vm.createContext({
    backend, clipboardStore, ClipboardHistory, Date: { now: () => clock.now },
    Quickshell: { execDetached: (argv) => removed.push(argv.join(" ")) }
  })
  for (const name of ["clipboardEntries", "isClipboardFile", "deleteClipboardFiles", "inClipboardHistory", "updateClipboard",
    "suppressClipboardHash", "isClipboardHashSuppressed", "recordClipboard"]) {
    backend[name] = vm.runInContext(qmlFunction(backendSrc, "function " + name), context)
  }
  return {
    backend, clock, removed, clipboardStore,
    hashes: () => clipboardStore.doc.entries.map((e) => e.hash),
    copy: (obs) => backend.recordClipboard(Object.assign({ type: "text", mime: "text/plain", bytes: 1, text: "t" }, obs))
  }
}

const H1 = "a".repeat(32)
const H2 = "b".repeat(32)
const H3 = "0123456789abcdef0123456789abcdef"

test("a suppressed clipboard hash never becomes a Clipboard History entry", () => {
  const b = clipboardBackend()
  b.copy({ hash: H3, text: "by the user" })
  assert.deepEqual(b.hashes(), [H3])
  const armed = JSON.stringify(b.backend.persistableEntry)

  b.backend.suppressClipboardHash(H1)
  b.backend.suppressClipboardHash(H2)
  b.copy({ hash: H1, text: "dictated text" })
  b.copy({ hash: H2, text: "the clipboard put back" })
  assert.deepEqual(b.hashes(), [H3])
  // Nothing else moved: the user's last copy is still the one to re-offer.
  assert.equal(JSON.stringify(b.backend.persistableEntry), armed)
  assert.deepEqual(b.removed, [])
  // Restoring a copy that is in the history neither counts as a copy nor moves it.
  const before = JSON.stringify(b.clipboardStore.doc.entries)
  b.backend.suppressClipboardHash(H3)
  b.clock.now += 50
  b.copy({ hash: H3, text: "by the user" })
  assert.equal(JSON.stringify(b.clipboardStore.doc.entries), before)
  // One suppression covers one write: the same text copied by the user right after is recorded.
  assert.deepEqual(Object.keys(b.backend._suppressedClipboardHashes), [])
  b.copy({ hash: H1, text: "dictated text" })
  assert.deepEqual(b.hashes().sort(), [H3, H1].sort())
})

test("the suppression is checked before anything else in recordClipboard and expires after 8 s", () => {
  const body = qmlFunction(backendSrc, "function recordClipboard")
  const first = body.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("//") && !l.startsWith("(function"))[0]
  assert.match(first, /^if \(obs && backend\.isClipboardHashSuppressed\(obs\.hash\)\)/)
  assert.match(backendSrc, /map\[hash\] = now \+ 8000\n/)

  const b = clipboardBackend()
  b.backend.suppressClipboardHash(H1)
  assert.equal(b.backend._suppressedClipboardHashes[H1], b.clock.now + 8000)
  b.clock.now += 7999
  b.copy({ hash: H1 })
  assert.deepEqual(b.hashes(), [])
  b.clock.now += 1
  assert.equal(b.backend.isClipboardHashSuppressed(H1), false)
  b.copy({ hash: H1 })
  assert.deepEqual(b.hashes(), [H1], "the same text copied by the user later is recorded")
  // Expired hashes leave the map on the next call; live ones stay.
  assert.deepEqual(Object.keys(b.backend._suppressedClipboardHashes), [])
  b.backend.suppressClipboardHash(H2)
  b.clock.now += 5000
  b.backend.suppressClipboardHash(H3)
  b.clock.now += 3000
  b.backend.suppressClipboardHash(H1)
  assert.deepEqual(Object.keys(b.backend._suppressedClipboardHashes).sort(), [H3, H1].sort())
  // A second suppress of one hash starts its window again.
  b.clock.now += 6000
  b.backend.suppressClipboardHash(H1)
  b.clock.now += 6000
  assert.equal(b.backend.isClipboardHashSuppressed(H1), true)
})

test("only an md5 can be suppressed, and a hash that was never suppressed records as before", () => {
  const b = clipboardBackend()
  for (const bad of [undefined, null, "", "abc", H1.toUpperCase(), H1 + "0", H1.slice(1), "__proto__", "constructor", "toString", 5, {}, [H1]]) {
    b.backend.suppressClipboardHash(bad)
  }
  assert.deepEqual(Object.keys(b.backend._suppressedClipboardHashes), [])
  for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty", undefined, null, ""]) {
    assert.equal(b.backend.isClipboardHashSuppressed(key), false, String(key))
  }
  b.copy({ hash: H1 })
  assert.deepEqual(b.hashes(), [H1])
  b.backend.recordClipboard(null)
  b.backend.recordClipboard({})
  assert.deepEqual(b.hashes(), [H1])
})

test("a suppressed copy that came as a file leaves no orphan and never removes a file in use", () => {
  const b = clipboardBackend()
  b.backend.suppressClipboardHash(H1)
  b.copy({ hash: H1, path: "/clip/file-" + H1 + ".txt" })
  assert.deepEqual(b.removed, ["rm -f -- /clip/file-" + H1 + ".txt"])
  // The clipboard that is put back may be an image the history already holds.
  b.copy({ hash: H2, type: "image", mime: "image/png", path: "/clip/" + H2 + ".png", text: "" })
  assert.deepEqual(b.hashes(), [H2])
  b.removed.length = 0
  b.backend.suppressClipboardHash(H2)
  b.copy({ hash: H2, type: "image", mime: "image/png", path: "/clip/" + H2 + ".png", text: "" })
  assert.deepEqual(b.removed, [])
  assert.deepEqual(b.hashes(), [H2])
})

test("DictationService reaches Backend.suppressClipboardHash through the bridge", () => {
  const service = qmlBlock(bridgeSrc, "DictationService {", "id: dictationService")
  assert.match(service, /suppressClipboardHash: function\(md5\) \{ if \(bridge\.backend\) bridge\.backend\.suppressClipboardHash\(md5\) \}/)
  // The service suppresses the paste before it starts and the restore when it is announced.
  const dictation = read("custom/DictationService.qml")
  assert.match(dictation, /if \(mode === "paste"\) service\._suppress\(Qt\.md5\(text\)\)/)
  assert.match(dictation, /if \(typeof service\.suppressClipboardHash === "function"\) service\.suppressClipboardHash\(hash\)/)
})

// ----------------------------------------------- Backend: password generator

function passwordBackend() {
  const calls = []
  const logs = []
  const secretCopyProc = { running: false, secret: "", stdinEnabled: false, command: ["<helper>"] }
  const entropyProc = { running: false, hex: null, exitCodeVal: null }
  const backend = {
    passwordRows: [], passwordStale: true, _passwordPending: null, passwordWords: 6,
    log: (level, area, text) => logs.push([level, area, text]),
    emit: (method, data) => calls.push(["emit", method, data]),
    callSync: (method, data) => ({ ok: true, data: backend.passwordSections(data.query) })
  }
  const context = vm.createContext({
    backend, secretCopyProc, entropyProc, PasswordGenerator: PG, OmarchyExtras: Extras,
    nativeSearch: { cancel() { calls.push(["cancel"]) } }, emojiSearch: { cancel() {} }
  })
  for (const name of ["invalidatePasswords", "passwordRow", "passwordSections", "passwordAction", "finishPasswordEntropy", "searchAsync", "cancelSearch"]) {
    backend[name] = vm.runInContext(qmlFunction(backendSrc, "function " + name), context)
  }
  const started = vm.runInContext(qmlFunction(backendSrc, "onStarted: function", "id: secretCopyProc"), context)
  const exited = vm.runInContext(qmlFunction(backendSrc, "onExited: function", "id: secretCopyProc"), context)
  const entropy = () => {
    const argv = PG.entropyArgv()
    return spawnSync(argv[0], argv.slice(1), { encoding: "utf8" }).stdout
  }
  // What the od process delivers, in either order of its two signals.
  const deliver = (hex, exitCode, exitFirst) => {
    entropyProc.running = false
    const steps = [() => { entropyProc.hex = hex; backend.finishPasswordEntropy() }, () => { entropyProc.exitCodeVal = exitCode; backend.finishPasswordEntropy() }]
    for (const step of exitFirst ? steps.reverse() : steps) step()
  }
  return { backend, secretCopyProc, entropyProc, calls, logs, entropy, deliver, started, exited }
}

const VIEW = { kind: "password-generator", title: "Generate Password" }

test("opening the view reads 1024 CSPRNG bytes through a Process and answers with six rows", { skip: !fs.existsSync("/dev/urandom") && "no /dev/urandom" }, () => {
  assert.deepEqual(PG.entropyArgv(), ["od", "-An", "-v", "-tx1", "-N", "1024", "/dev/urandom"])
  assert.match(qmlBlock(backendSrc, "Process {", "id: entropyProc"), /command: PasswordGenerator\.entropyArgv\(\)\n/)
  assert.doesNotMatch(backendSrc, /Math\.random\(\)[^\n]*assword/)

  const p = passwordBackend()
  const answers = []
  p.backend.searchAsync({ query: "", view: VIEW }, (r) => answers.push(r))
  assert.equal(p.entropyProc.running, true, "a stale view starts the entropy process")
  assert.deepEqual(answers, [], "and answers only once the bytes are in")
  p.deliver(p.entropy(), 0, false)
  assert.equal(answers.length, 1)
  assert.equal(answers[0].ok, true)
  const rows = answers[0].data[0].rows
  assert.deepEqual(rows.map((r) => r.id), ["password:strong", "password:long", "password:passphrase", "password:pin", "password:alphanumeric", "password:uuid"])
  for (const r of rows) assert.equal(r.title, r.value)
  // The passphrase default is six words and a digit, and the row says so.
  const phrase = rows[2]
  assert.match(phrase.value, /^([A-Z][a-z]+-){6}\d$/)
  assert.equal(phrase.subtitle, "Memorable Passphrase (6 words) · " + Math.floor(PG.entropyOf("passphrase", { words: 6 })) + "-bit")
  assert.equal(phrase.entropyBits, 63)
  assert.equal(p.backend.passwordStale, false)

  // A fresh view answers at once, and a query filters by preset, never by the secret.
  p.backend.searchAsync({ query: "pin", view: VIEW }, (r) => answers.push(r))
  assert.equal(p.entropyProc.running, false)
  assert.deepEqual(answers[1].data[0].rows.map((r) => r.preset), ["pin"])
  p.backend.searchAsync({ query: rows[0].value.slice(0, 6), view: VIEW }, (r) => answers.push(r))
  assert.equal(answers[2].data.length, 0)

  // Regenerate keeps the window open and the next search brings other values.
  assert.deepEqual(JSON.parse(JSON.stringify(p.backend.passwordAction("regenerate", "password:strong"))), {})
  assert.equal(p.backend.passwordRows.length, 0)
  p.backend.searchAsync({ query: "", view: VIEW }, (r) => answers.push(r))
  assert.equal(p.entropyProc.running, true)
  p.deliver(p.entropy(), 0, true)
  const again = answers[3].data[0].rows
  assert.equal(again.length, 6)
  for (let i = 0; i < 6; i++) assert.notEqual(again[i].value, rows[i].value)
})

test("failed or cancelled entropy never yields rows, and no fallback generator steps in", () => {
  const p = passwordBackend()
  const answers = []
  for (const [hex, code] of [["", 1], ["zz", 0], ["00 01", 0], ["", 0]]) {
    p.backend.searchAsync({ query: "", view: VIEW }, (r) => answers.push(r))
    p.deliver(hex, code, false)
    const last = answers[answers.length - 1]
    assert.equal(last.ok, false)
    assert.match(last.error, /random bytes/)
    assert.equal(p.backend.passwordRows.length, 0)
    assert.equal(p.backend.passwordStale, true)
  }
  assert.equal(p.logs.length, 4)
  for (const entry of p.logs) assert.equal(entry[0], "error")
  // A search the launcher cancelled gets no answer, and its bytes are dropped unused.
  p.backend.searchAsync({ query: "", view: VIEW }, (r) => answers.push(r))
  p.backend.cancelSearch()
  p.deliver("00 ".repeat(1024), 0, false)
  assert.equal(answers.length, 4)
  assert.equal(p.backend.passwordRows.length, 0)
  assert.equal(p.backend.passwordStale, true)
  // Other views are not held back by the generator.
  p.backend.searchAsync({ query: "", view: { kind: "clipboard" } }, (r) => answers.push(r))
  assert.equal(answers.length, 5)
})

test("a new search drops the earlier password waiter, and each entropy run starts clean", () => {
  // Fixed bytes the generator accepts: the test is about the waiting, not the values.
  const bytes = Array.from({ length: 1024 }, (_, i) => ((i * 37 + 11) % 256).toString(16).padStart(2, "0")).join(" ")
  // An exit code or output left by an earlier run never pairs with the next run's half.
  for (const [left, exitFirst] of [[{ exitCodeVal: 1 }, false], [{ hex: "zz" }, true]]) {
    const p = passwordBackend()
    const answers = []
    Object.assign(p.entropyProc, left)
    p.backend.searchAsync({ query: "", view: VIEW }, (r) => answers.push(r))
    assert.deepEqual([p.entropyProc.hex, p.entropyProc.exitCodeVal, p.entropyProc.running], [null, null, true])
    p.deliver(bytes, 0, exitFirst)
    assert.equal(answers.length, 1)
    assert.equal(answers[0].ok, true)
    assert.equal(p.backend.passwordRows.length, 6)
  }
  // The user moved on before the bytes came in: only the new search is answered.
  const p = passwordBackend()
  const answers = []
  p.backend.searchAsync({ query: "", view: VIEW }, () => answers.push("generator"))
  p.backend.searchAsync({ query: "", view: { kind: "clipboard" } }, () => answers.push("clipboard"))
  assert.equal(p.backend._passwordPending, null)
  p.deliver(bytes, 0, false)
  assert.deepEqual(answers, ["clipboard"])
  assert.equal(p.backend.passwordRows.length, 0)
  assert.equal(p.backend.passwordStale, true)
})

test("Enter hands the secret to omacast-copy-secret on stdin only", () => {
  const p = passwordBackend()
  p.backend.passwordRows = PG.rows(Array.from({ length: 1024 }, (_, i) => (i * 37 + 11) & 255), { passphrase: { words: 6 } })
  p.backend.passwordStale = false
  const secret = p.backend.passwordRows[0].value
  for (const action of ["open", "copy-secret"]) {
    p.backend.passwordRows = PG.rows(Array.from({ length: 1024 }, (_, i) => (i * 37 + 11) & 255), { passphrase: { words: 6 } })
    p.secretCopyProc.running = false
    const outcome = JSON.parse(JSON.stringify(p.backend.passwordAction(action, "password:strong")))
    assert.deepEqual(outcome, { close: true }, "the OSD waits for the helper's exit code")
    assert.equal(p.secretCopyProc.running, true)
    assert.equal(p.secretCopyProc.stdinEnabled, true)
    assert.equal(p.secretCopyProc.secret, secret)
    assert.deepEqual(p.secretCopyProc.command, ["<helper>"], "the action never rebuilds the command line")
    assert.ok(!JSON.stringify(outcome).includes(secret))
    // The rows leave memory with the copy.
    assert.equal(p.backend.passwordRows.length, 0)
    assert.equal(p.backend.passwordStale, true)

    const written = []
    p.secretCopyProc.write = (text) => written.push(text)
    p.started()
    assert.deepEqual(written, [secret])
    assert.equal(p.secretCopyProc.secret, "")
    assert.equal(p.secretCopyProc.stdinEnabled, false, "stdin closes, so the helper reads to the end")
  }
  assert.ok(!JSON.stringify(p.calls).includes(secret))
  assert.ok(!JSON.stringify(p.logs).includes(secret))

  // The helper's exit code decides what the OSD says.
  p.calls.length = 0
  p.exited(0)
  p.exited(1)
  assert.deepEqual(JSON.parse(JSON.stringify(p.calls)), [
    ["emit", "passwordGenerator.copied", { ok: true, title: "Password copied (not saved to history)" }],
    ["emit", "passwordGenerator.copied", { ok: false, title: "Could not copy the password" }]
  ])
  assert.equal(p.logs.length, 1)

  // A row that is gone, a copy still running or an unknown action copies nothing.
  p.secretCopyProc.running = false
  assert.throws(() => p.backend.passwordAction("open", "password:strong"), /Regenerate/)
  p.backend.passwordRows = PG.rows(Array.from({ length: 1024 }, (_, i) => (i * 37 + 11) & 255))
  assert.throws(() => p.backend.passwordAction("open", "password:nope"), /Regenerate/)
  assert.throws(() => p.backend.passwordAction("paste", "password:strong"), /Unknown action/)
  p.secretCopyProc.running = true
  assert.throws(() => p.backend.passwordAction("open", "password:strong"), /still being copied/)
  assert.equal(p.secretCopyProc.secret, "")
})

test("the copy helper's command line is a constant path, and no QML here talks to wl-copy", () => {
  const proc = qmlBlock(backendSrc, "Process {", "id: secretCopyProc")
  assert.match(proc, /\n    command: \[backend\.copySecretPath\]\n/)
  assert.match(proc, /secretCopyProc\.write\(secretCopyProc\.secret\)/)
  assert.match(backendSrc, /readonly property string copySecretPath: decodeURIComponent\(Qt\.resolvedUrl\("bin\/" \+ PasswordGenerator\.COPY_HELPER\)/)
  // The only assignments to the process are its stdin text and its start.
  assert.deepEqual([...backendSrc.matchAll(/secretCopyProc\.(\w+) = /g)].map((m) => m[1]).sort(),
    ["running", "secret", "secret", "secret", "stdinEnabled", "stdinEnabled"])
  assert.doesNotMatch(backendSrc, /secretCopyProc\.command/)
  for (const [name, source] of [["Backend.qml", backendSrc], ["Launcher.qml", launcherSrc], ["EditorCommands.js", read("custom/EditorCommands.js")]]) {
    assert.doesNotMatch(source, /wl-copy|wl-paste/, name)
  }
  assert.doesNotMatch(bridgeSrc, /wl-copy/)
  // Rows, actions, info and Enter of a password row all go to the generator, not to a root command.
  assert.match(backendSrc, /if \(rowId\.indexOf\("password:"\) === 0\) return PasswordGenerator\.actionsFor\(backend\.passwordRow\(rowId\)\)/)
  assert.match(backendSrc, /if \(data && String\(data\.id\)\.indexOf\("password:"\) === 0\) return backend\.passwordAction\(String\(data\.action \|\| "open"\), String\(data\.id\)\)/)
  const info = qmlFunction(backendSrc, "function passwordInfo")
  assert.doesNotMatch(info, /\.value\b|\.title\b/, "the About panel never repeats the secret")
  // Hiding the launcher drops the generated values.
  assert.match(backendSrc, /if \(method === "window\.visibilityChanged" && data && !data\.visible\) backend\.invalidatePasswords\(\)/)
})

// ------------------------------------------------------------ wiring in QML

test("Backend lists the dictation, editor and Omarchy command packs as root candidates", () => {
  assert.match(backendSrc, /^import "custom\/OmarchyExtras\.js" as OmarchyExtras/m)
  assert.match(backendSrc, /^import "custom\/PasswordGenerator\.js" as PasswordGenerator/m)
  assert.match(backendSrc, /^import "custom\/EditorCommands\.js" as EditorCommands/m)
  const rebuild = qmlFunction(backendSrc, "function rebuildCandidates")
  assert.match(rebuild, /next\.push\(RootSearch\.builtinCandidate\(CustomConfig\.DICTATION_BUILTIN\)\)/)
  assert.match(rebuild, /next = next\.concat\(EditorCommands\.commands\(\)\.map\(RootSearch\.builtinCandidate\)\)/)
  assert.match(rebuild, /next = next\.concat\(OmarchyExtras\.commands\(\)\)/)
  // Every pack is listed whole, so Settings can show a switched-off command; the switch filters after that.
  assert.ok(rebuild.indexOf("OmarchyExtras.commands()") < rebuild.indexOf("backend.allCandidates = next.slice()"))
  assert.ok(rebuild.indexOf("backend.allCandidates = next.slice()") < rebuild.indexOf("CustomConfig.isCandidateEnabled(c, backend.customFeatures)"))

  // An extra runs its constant command or opens its view; a switched-off one does neither.
  const perform = qmlFunction(backendSrc, "function performAction")
  const extra = perform.slice(perform.indexOf('case "extra":'), perform.indexOf('case "fallback":'))
  assert.match(extra, /if \(!CustomConfig\.isCandidateEnabled\(candidate, backend\.customFeatures\)\) throw new Error/)
  assert.match(extra, /return \{ push: \{ kind: candidate\.run\.view, title: candidate\.title \} \}/)
  assert.match(extra, /backend\.runShell\(candidate\.run\.command\)/)
  for (const c of Extras.commands()) assert.ok(c.run.kind === "shell" ? typeof c.run.command === "string" : c.run.view === "password-generator", c.id)

  const search = backendSrc.slice(backendSrc.indexOf('Rpc.register(backend.registry, "rootSearch"'), backendSrc.indexOf("getActions: function"))
  assert.match(search, /view\.kind === OmarchyExtras\.PASSWORD_VIEW\) sections = backend\.passwordSections\(query\)/)
  assert.match(search, /view\.kind === EditorCommands\.RECENT_VIEW\) sections = backend\.customBridge \? backend\.customBridge\.editorSearch\(query\) : \[\]/)
  assert.equal(Extras.PASSWORD_VIEW, "password-generator")
})

test("Launcher wires the dictation pill and the four global shortcuts", () => {
  assert.match(launcherSrc, /\n  Custom\.DictationPill \{\n    service: customBridge\.dictation\n  \}\n/)
  const shortcut = (name) => qmlBlock(launcherSrc, "GlobalShortcut {", 'name: "' + name + '"')
  for (const id of Object.keys(NEW_SHORTCUTS)) {
    const block = shortcut(id.slice("omacast:".length))
    assert.match(block, /appid: "omacast"\n/)
    assert.ok(block.includes('description: "' + CustomConfig.GLOBAL_SHORTCUT_TITLES[id] + '"'), id)
  }
  const dictation = shortcut("dictation")
  assert.match(dictation, /if \(customBridge\.dictationMode === "pushToTalk"\) customBridge\.dictationPress\(\)\n\s+else customBridge\.dictationToggle\(\)/)
  assert.match(dictation, /onReleased: customBridge\.dictationRelease\(\)\n/)
  // Release only ends a push-to-talk session, so a toggle session ignores it.
  const started = Dictation.transition(Dictation.initial(), "toggle").machine
  assert.equal(Dictation.transition(started, "release").machine, started)
  const held = Dictation.transition(Dictation.transition(Dictation.initial(), "press").machine, "captureReady", { sessionId: 1 }).machine
  assert.equal(Dictation.transition(held, "release").machine.state, "transcribing")

  assert.match(shortcut("mic-mute"), /if \(root\.featureOn\("micMute"\)\) root\.run\(OmarchyExtras\.commandForHotkey\("omacast:mic-mute"\)\.id\)/)
  assert.match(shortcut("password-generator"), /if \(root\.featureOn\("passwordGenerator"\)\) root\.toggleView\(OmarchyExtras\.commandForHotkey\("omacast:password-generator"\)\.id, OmarchyExtras\.PASSWORD_VIEW\)/)
  // A new note closes an open launcher, as every other command that leaves it does.
  assert.match(shortcut("new-note"), /onPressed: \{\n\s+var res = customBridge\.editorNewNote\(\)\n\s+if \(res && res\.close\) root\.hide\(\)\n\s+\}\n/)
  assert.equal(Extras.commandForHotkey("omacast:mic-mute").id, "builtin:mic-mute")
  assert.equal(Extras.commandForHotkey("omacast:password-generator").run.view, "password-generator")
  assert.match(launcherSrc, /^import "custom\/OmarchyExtras\.js" as OmarchyExtras/m)

  // The copy result becomes the OSD; a hidden generator view leaves the screen for good.
  assert.match(launcherSrc, /if \(method === "passwordGenerator\.copied"\) \{ launcher\.hud\(data\.title\); return \}/)
  assert.match(launcherSrc, /method === "window\.visibilityChanged" && data && !data\.visible && launcher\.view\.kind === OmarchyExtras\.PASSWORD_VIEW\) \{ launcher\.popToRoot\(\); return \}/)
  assert.match(launcherSrc, /if \(method === "editor\.filesChanged"\)/)
})

test("leaving Generate Password drops its rows at once, and the two views name what they search", () => {
  const windowSrc = read("ui/LauncherWindow.qml")
  const leave = (top, how, backend) => {
    const calls = []
    const window = {
      stack: [{ kind: "root" }, top], query: "typed", backend: backend || { invalidatePasswords: () => calls.push("invalidate") },
      get view() { return this.stack[this.stack.length - 1] }, get atRoot() { return this.stack.length === 1 },
      forgetPending() {}, closePopups() {}, rebuild() { calls.push("rebuild") }
    }
    const context = vm.createContext({ window, popTimer: { stop() {} } })
    for (const name of ["pop", "popToRoot", "openView"]) window[name] = vm.runInContext(qmlFunction(windowSrc, "function " + name), context)
    how(window)
    return calls
  }
  const ways = { pop: (w) => w.pop(), popToRoot: (w) => w.popToRoot(), openView: (w) => w.openView({ kind: "clipboard" }) }
  for (const name in ways) {
    // The secrets go before the next list is built.
    assert.deepEqual(leave({ kind: "password-generator" }, ways[name]), ["invalidate", "rebuild"], name)
    assert.deepEqual(leave({ kind: "clipboard" }, ways[name]), ["rebuild"], name)
    assert.deepEqual(leave({ kind: "password-generator" }, ways[name], {}), ["rebuild"], name + " with a backend that has no generator")
  }

  const from = windowSrc.indexOf("readonly property string placeholder: ") + "readonly property string placeholder: ".length
  const expression = "(" + windowSrc.slice(from, windowSrc.indexOf("\n\n", from)) + ")"
  const placeholder = (kind) => vm.runInNewContext(expression, { window: { view: { kind, title: "T" }, clipboardView: false, snippetsView: false, downloadsView: false, grid: false } })
  assert.equal(placeholder(Extras.PASSWORD_VIEW), "Filter passwords…")
  assert.equal(placeholder(Editor.RECENT_VIEW), "Search notes and recent files…")
  assert.equal(placeholder("root"), "Search for apps and commands…")
})

test("the alert and the action panel stay readable on light themes, and key caps follow the zoom", () => {
  const alertSrc = read("ui/Alert.qml")
  const panelSrc = read("ui/ActionPanel.qml")
  // Text on the destructive button is the theme colour farther from it in lightness.
  const onDanger = /\n  readonly property color onDanger: ([^\n]+)\n/.exec(alertSrc)[1]
  const pick = (background, foreground, urgent) => vm.runInNewContext(onDanger, { Math, alert: { look: {
    background: { hslLightness: background, name: "background" }, foreground: { hslLightness: foreground, name: "foreground" }, urgent: { hslLightness: urgent }
  } } }).name
  assert.equal(pick(0.95, 0.15, 0.45), "background", "a light theme with a mid-dark red")
  assert.equal(pick(0.95, 0.15, 0.75), "foreground", "a light theme with a pale red")
  assert.equal(pick(0.10, 0.90, 0.60), "background", "a dark theme with a bright red")
  assert.equal(pick(0.10, 0.90, 0.30), "foreground", "a dark theme with a deep red")

  for (const [name, source, owner, alpha] of [["Alert.qml", alertSrc.slice(alertSrc.indexOf("id: box")), "alert", "0\\.45"], ["ActionPanel.qml", panelSrc, "panel", "0\\.38"]]) {
    // The lift tint paints over the opaque fill and under the content; below z 0 the fill would hide it.
    const tint = new RegExp("\\n( +)Rectangle \\{\\n\\s+z: 0\\n[^}]*color: Util\\.alpha\\(" + owner + "\\.look\\.foreground, 0\\.04\\)\\n\\1\\}").exec(source)
    assert.ok(tint, name + " lift tint at z 0")
    assert.ok(tint.index < source.search(/\n +(MouseArea|ListView|Column) \{/), name + ": the tint is the first visual child")
    assert.doesNotMatch(source, /z: -1\b/, name)
    // The shadow is the theme's scrim: a light background would draw a bright halo.
    assert.match(source, new RegExp("z: -2\\n[^}]*color: Util\\.alpha\\(" + owner + "\\.look\\.scrim, " + alpha + "\\)\\n"), name)
  }

  // A blank placeholder icon is no icon: the gutter closes.
  const body = braceBody(panelSrc, "readonly property bool hasAnyIcon: {")
  const hasAnyIcon = (icons) => vm.runInNewContext("(function() {" + body + "})()", { String, panel: { visibleActions: icons.map((icon) => ({ icon })) } })
  assert.equal(hasAnyIcon([" ", " "]), false)
  assert.equal(hasAnyIcon([undefined, "", null]), false)
  assert.equal(hasAnyIcon([" ", "✓"]), true)

  const hint = read("ui/KeyHint.qml")
  assert.match(hint, /\n  property int pixelSize: Style\.font\.caption\n/)
  assert.match(hint, /\n        font\.pixelSize: Math\.round\(hint\.pixelSize \* hint\.zoom\)\n/)
})

test("Bridge binds DictationService and WindowManager to the stored settings and exposes the RPC", () => {
  const service = qmlBlock(bridgeSrc, "DictationService {", "id: dictationService")
  for (const line of [
    "enabled: !customStore.features || customStore.features.dictation !== false",
    'destination: customStore.dictation ? customStore.dictation.destination : "paste"',
    "playsSounds: customStore.dictation ? customStore.dictation.playsSounds : true",
    "idleReleaseSec: customStore.dictation ? customStore.dictation.idleReleaseSec : 300",
    'micTarget: customStore.dictation ? customStore.dictation.micTarget : ""'
  ]) assert.ok(service.includes("\n    " + line + "\n"), line)
  assert.match(bridgeSrc, /\n  readonly property var dictation: dictationService\n/)
  assert.match(bridgeSrc, /\n  readonly property string dictationMode: customStore\.dictation\.mode\n/)
  assert.ok(qmlBlock(bridgeSrc, "WindowManager {", "id: windowManager").includes("\n    showHud: !customStore.features || customStore.features.windowManagementHud !== false\n"))
  assert.match(storeSrc, /\n  readonly property var dictation: data\.dictation \|\| CustomConfig\.normalizeDictation\(null\)\n/)
  assert.match(storeSrc, /\n  function setDictation\(patch\) \{/)

  for (const method of ["setDictation: function(data) { return bridge.setDictation(data) }"]) assert.ok(bridgeSrc.includes(method), method)
  const rpc = bridgeSrc.slice(bridgeSrc.indexOf('Rpc.register(bridge.backend.registry, "dictation"'))
  for (const name of ["toggle", "start", "stop", "cancel", "probe", "status"]) assert.match(rpc, new RegExp("\\n      " + name + ": function\\("), name)
  assert.match(bridgeSrc, /Rpc\.unregister\(bridge\.backend\.registry, "dictation"\)/)
  // The status never carries what was said.
  assert.doesNotMatch(qmlFunction(bridgeSrc, "function dictationStatus"), /lastText/)

  const builtin = qmlFunction(bridgeSrc, "function runBuiltinAction")
  assert.match(builtin, /if \(action === "dictation-toggle"\) \{\n\s+bridge\.dictationToggle\(\)\n\s+return \{ close: true \}/)
  for (const action of Editor.commands().map((c) => c.run.bridgeAction).filter(Boolean)) assert.ok(builtin.includes('"' + action + '"'), action)
  assert.match(bridgeSrc, /Util\.execArgv\(EditorCommands\.launchArgv\(/)
  assert.match(bridgeSrc, /Util\.execArgv\(EditorCommands\.notesFolderArgv\(/)
})

test("Settings shows every new feature and shortcut", () => {
  for (const [title, key] of [["Dictation", "dictation"], ["Password Generator", "passwordGenerator"], ["Microphone Mute", "micMute"],
    ["Audio Output Switch", "audioOutputSwitch"], ["Capture Suite", "captureSuite"], ["Markdown & Text Editor", "markdownEditor"]]) {
    const row = qmlBlock(featuresTabSrc, "Components.FeatureRow {", 'title: "' + title + '"')
    assert.ok(row.includes("checked: root.features." + key + " !== false"), title)
    assert.ok(row.includes('root.saveFeature("' + key + '", enabled)'), title)
  }
  for (const [key, label] of Object.entries(Extras.FEATURE_LABELS)) assert.ok(featuresTabSrc.includes('title: "' + label + '"'), key)

  const dictation = qmlBlock(featuresTabSrc, "Components.FeatureRow {", 'title: "Dictation"')
  for (const piece of ['{ value: "toggle", label: "Toggle" }', '{ value: "pushToTalk", label: "Push to Talk" }',
    '{ value: "paste", label: "Paste" }', '{ value: "copy", label: "Copy" }', '{ value: "both", label: "Both" }',
    "root.saveDictation({ mode: v })", "root.saveDictation({ destination: v })", "root.saveDictation({ playsSounds: v })",
    'title: "Play Sounds"', 'title: "Engine"', 'hotkeyId: "omacast:dictation"']) assert.ok(dictation.includes(piece), piece)
  assert.match(featuresTabSrc, /callSync\("custom\.setDictation", patch\)/)
  assert.equal(Dictation.modelLabel({ model: "parakeet-tdt-0.6b-v3-ultra", quantization: "int8" }), "Parakeet Ultra int8")
  assert.match(featuresTabSrc, /Local speech-to-text is not installed/)

  const wm = qmlBlock(featuresTabSrc, "Components.FeatureRow {", 'title: "Window Management"')
  const hud = qmlBlock(wm, "Components.SettingRow {", 'title: "Snap HUD overlay"')
  assert.ok(hud.includes("checked: root.features.windowManagementHud !== false"))
  assert.ok(hud.includes('root.saveFeature("windowManagementHud", v)'))
  assert.ok(qmlBlock(featuresTabSrc, "Components.FeatureRow {", 'title: "Capture Suite"').toLowerCase().includes("screenshot, screen recording, color picker, ocr and qr"))

  for (const id of Object.keys(NEW_SHORTCUTS)) {
    assert.match(hotkeysTabSrc, new RegExp('\\{ id: "' + id + '", title: "[^"]+", subtitle: "[^"]*" \\}'), id)
    assert.ok(featuresTabSrc.includes('hotkeyId: "' + id + '"'), id)
  }
  // Every built-in shortcut of the Hotkeys tab is one Hyprland can dispatch.
  const listed = [...hotkeysTabSrc.matchAll(/\{ id: "(omacast:[a-z-]+)", title:/g)].map((m) => m[1])
  assert.deepEqual(listed.slice().sort(), CustomConfig.GLOBAL_SHORTCUT_IDS.slice().sort())
})

test("CustomStore never overwrites omakast.json it could not read or has not read yet", () => {
  const ctx = vm.createContext({
    CustomConfig,
    Quicklinks: require("../custom/Quicklinks.js"),
    Snippets: require("../custom/Snippets.js"),
    Downloads: require("../custom/Downloads.js"),
    QuitProtection: require("../custom/QuitProtection.js"),
    SpotifyModel: (() => {
      const sandbox = { module: { exports: {} } }
      vm.runInNewContext(read("custom/spotify/SpotifyModel.js").replace(/^\.pragma library\n/, "\n"), sandbox)
      return sandbox.module.exports
    })(),
    Tailnet: require("../custom/Tailnet.js")
  })
  const writes = []
  const store = {
    data: CustomConfig.normalize(null), loaded: false, readOnly: false, lastError: "", path: "/cfg/omakast.json",
    _filesInitialized: true, _dirty: false, _lastWritten: "", revision: 0, quicklinksRevision: 0, snippetsRevision: 0,
    backend: { log() {} },
    changed() {},
    get features() { return this.data.features }
  }
  ctx.store = store
  ctx.customFile = { setText: (text) => writes.push(text) }
  for (const m of storeSrc.matchAll(/\n  function (\w+)\(/g)) {
    store[m[1]] = vm.runInContext(qmlFunction(storeSrc, "function " + m[1]), ctx)
  }

  assert.throws(() => store.setFeature("quicklinks", false))
  assert.deepEqual(writes, [], "a write before the first read replaces the file with defaults")

  store._ingest('{ "quicklinks": [], }')
  assert.equal(store.readOnly, true)
  assert.match(store.lastError, /unreadable/)
  assert.throws(() => store.setFeature("quicklinks", false))
  assert.equal(store.saveSnippet({ name: "x", content: "y" }).ok, false)
  store._writeCustom()
  assert.deepEqual(writes, [], "an unparseable file is left untouched")

  store._ingest(JSON.stringify({ quicklinks: [{ id: "gh", name: "GitHub", link: "https://github.com" }] }))
  assert.equal(store.readOnly, false)
  store.setFeature("quicklinks", false)
  assert.equal(writes.length, 1)
  assert.equal(JSON.parse(writes[0]).quicklinks[0].id, "gh")
})
