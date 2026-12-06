// Launcher commands for omacast-editor, the Markdown and text editor, and the
// reader of its recent-files list. Pure logic: no Qt or Node APIs, so QML
// imports it and node tests require it (hence no `.pragma library`).
//
// The editor writes $XDG_STATE_HOME/omacast-editor/recent.json:
//   { "version": 1, "entries": [{ "path": "/abs/file.md", "title": "…", "openedAt": <unix seconds> }] }

var FEATURE_KEY = "markdownEditor"
var BINARY = "omacast-editor"
var RECENT_VIEW = "editor-recent"
var ROW_PREFIX = "editorfile:"
var HOTKEY_ID = "omacast:new-note"
var MISSING_MESSAGE = "omacast-editor is not installed"
var RECENT_LIMIT = 50
var NOTES_LIMIT = 500

var COMMANDS = [
  { id: "builtin:editor-new-note", title: "New Note", subtitle: "Editor", glyph: "",
    keywords: ["note", "new", "write", "markdown", "editor", "text"],
    run: { bridgeAction: "editor-new-note" } },
  { id: "builtin:editor-recent", title: "Notes & Recent Files", subtitle: "Editor", glyph: "",
    keywords: ["notes", "recent", "files", "markdown", "editor", "open"],
    run: { push: { kind: RECENT_VIEW, title: "Notes & Recent Files" } } },
  { id: "builtin:editor-open-file", title: "Open File in Editor", subtitle: "Editor", glyph: "",
    keywords: ["open", "file", "editor", "markdown", "text", "edit"],
    run: { bridgeAction: "editor-open-file" } },
  { id: "builtin:editor-notes-folder", title: "Open Notes Folder", subtitle: "Editor", glyph: "",
    keywords: ["notes", "folder", "directory", "files", "editor"],
    run: { bridgeAction: "editor-notes-folder" } }
]

function featureOn(features) {
  return !features || typeof features !== "object" || features[FEATURE_KEY] !== false
}

function toDef(c) {
  var run = {}
  for (var k in c.run) run[k] = c.run[k]
  if (run.push) run.push = { kind: run.push.kind, title: run.push.title }
  return {
    id: c.id,
    title: c.title,
    subtitle: c.subtitle,
    glyph: c.glyph,
    keywords: c.keywords.slice(),
    run: run,
    rootSearch: { when: "always" }
  }
}

// Built-in definitions for RootSearch.builtinCandidate; none when the feature is off.
function commands(features) {
  return featureOn(features) ? COMMANDS.map(toDef) : []
}

function commandById(id) {
  for (var i = 0; i < COMMANDS.length; i++) if (COMMANDS[i].id === id) return toDef(COMMANDS[i])
  return null
}

function isEditorCommand(id) {
  return commandById(id) !== null
}

// An absolute path one argv entry and one list row can carry.
function isAbsolutePath(value) {
  return typeof value === "string" && value.length > 1 && value.length <= 4096 && value.charAt(0) === "/" && !/[\x00-\x1f\x7f]/.test(value)
}

function baseName(path) {
  var p = String(path).replace(/\/+$/, "")
  return p.slice(p.lastIndexOf("/") + 1)
}

function dirName(path) {
  var p = String(path).replace(/\/+$/, "")
  var cut = p.lastIndexOf("/")
  return cut <= 0 ? "/" : p.slice(0, cut)
}

function cleanTitle(value) {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/^\s+|\s+$/g, "").slice(0, 200) : ""
}

function cleanHome(home) {
  var h = String(home || "").replace(/\/+$/, "")
  return h.charAt(0) === "/" ? h : ""
}

// As the editor resolves it: a relative or empty XDG_STATE_HOME falls back to ~/.local/state.
function recentPath(home, stateHome) {
  var state = String(stateHome || "")
  var base = state.charAt(0) === "/" ? state.replace(/\/+$/, "") : (cleanHome(home) ? cleanHome(home) + "/.local/state" : "")
  return base ? base + "/" + BINARY + "/recent.json" : ""
}

function notesDir(home) {
  return cleanHome(home) ? cleanHome(home) + "/Notes" : ""
}

function byNewest(a, b) {
  if (b.openedAt !== a.openedAt) return b.openedAt - a.openedAt
  return a.order - b.order
}

function strip(list, limit) {
  return list.sort(byNewest).slice(0, limit).map(function(e) { return { path: e.path, title: e.title, openedAt: e.openedAt } })
}

// recent.json version 1 as [{ path, title, openedAt }], newest first, each
// path once. Anything else (missing, corrupt, another version) is an empty list.
function parseRecent(text) {
  var doc = null
  try { doc = JSON.parse(String(text === null || text === undefined ? "" : text)) } catch (e) { return [] }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || doc.version !== 1 || !Array.isArray(doc.entries)) return []
  var seen = Object.create(null)
  var out = []
  for (var i = 0; i < doc.entries.length && i < 1000; i++) {
    var e = doc.entries[i]
    if (!e || typeof e !== "object" || !isAbsolutePath(e.path)) continue
    var at = typeof e.openedAt === "number" && isFinite(e.openedAt) && e.openedAt > 0 ? e.openedAt : 0
    var title = cleanTitle(e.title) || baseName(e.path)
    var known = seen[e.path]
    if (known) {
      if (at > known.openedAt) { known.openedAt = at; known.title = title }
      continue
    }
    known = { path: e.path, title: title, openedAt: at, order: i }
    seen[e.path] = known
    out.push(known)
  }
  return strip(out, RECENT_LIMIT)
}

// The Markdown files directly in the notes folder, with their mtime.
// A name with a newline would not survive the line format, so it is left out.
function notesListArgv(dir) {
  if (!isAbsolutePath(dir)) throw new Error("The notes folder must be an absolute path")
  return ["find", dir, "-maxdepth", "1", "-type", "f", "-name", "*.md", "!", "-name", "*\n*", "-printf", "%T@\t%p\n"]
}

function parseNotesListing(text) {
  var lines = String(text === null || text === undefined ? "" : text).split("\n")
  var seen = Object.create(null)
  var out = []
  for (var i = 0; i < lines.length; i++) {
    var m = /^(\d+(?:\.\d+)?)\t(\/.+\.md)$/.exec(lines[i])
    if (!m || !isAbsolutePath(m[2]) || seen[m[2]]) continue
    seen[m[2]] = true
    out.push({ path: m[2], title: baseName(m[2]).replace(/\.md$/, ""), openedAt: Math.floor(Number(m[1])), order: i })
  }
  return strip(out, NOTES_LIMIT)
}

function displayPath(path, home) {
  var h = cleanHome(home)
  return h && (path === h || path.indexOf(h + "/") === 0) ? "~" + path.slice(h.length) : path
}

function toRow(entry, label, home) {
  return {
    id: ROW_PREFIX + entry.path,
    type: "file",
    kind: "editor-file",
    title: entry.title,
    subtitle: displayPath(entry.path, home),
    typeLabel: label,
    glyph: "",
    glyphFont: "",
    keywords: [],
    path: entry.path,
    openedAt: entry.openedAt,
    rootSearch: { when: "never" }
  }
}

// Recent files first, then the notes that are not among them.
function sections(recent, notes, query, home) {
  var terms = String(query || "").toLowerCase().split(/\s+/).filter(function(t) { return t })
  function matches(e) {
    var hay = (e.title + "\n" + e.path).toLowerCase()
    for (var t = 0; t < terms.length; t++) if (hay.indexOf(terms[t]) < 0) return false
    return true
  }
  var listed = Object.create(null)
  var recentRows = []
  var noteRows = []
  var i
  for (i = 0; i < (recent || []).length; i++) {
    listed[recent[i].path] = true
    if (matches(recent[i])) recentRows.push(toRow(recent[i], "Recent", home))
  }
  for (i = 0; i < (notes || []).length; i++) {
    if (listed[notes[i].path]) continue
    listed[notes[i].path] = true
    if (matches(notes[i])) noteRows.push(toRow(notes[i], "Note", home))
  }
  var out = []
  if (recentRows.length) out.push({ id: "editor-recent", title: "Recent Files", rows: recentRows })
  if (noteRows.length) out.push({ id: "editor-notes", title: "Notes", rows: noteRows })
  return out
}

// The listed file a row id names, or null: only a path the lists hold is opened.
function fileForRow(rowId, recent, notes) {
  var id = String(rowId || "")
  if (id.indexOf(ROW_PREFIX) !== 0) return null
  var path = id.slice(ROW_PREFIX.length)
  var lists = [recent || [], notes || []]
  for (var l = 0; l < lists.length; l++) {
    for (var i = 0; i < lists[l].length; i++) if (lists[l][i].path === path) return lists[l][i]
  }
  return null
}

function actionsFor() {
  return [
    { id: "open", title: "Open in Editor", shortcut: "↵", section: "primary", icon: "" },
    { id: "show-in-folder", title: "Show in File Manager", shortcut: "Ctrl ↵", section: "primary", icon: "" }
  ]
}

function infoFor(entry, home) {
  if (!entry) return []
  return [
    { label: "Title", value: entry.title },
    { label: "Path", value: displayPath(entry.path, home) }
  ]
}

// The editor's own arguments. A file follows "--", so its name is never an option.
function editorArgs(action, path) {
  if (action === "new-note") return ["--new-note"]
  if (action === "open-dialog") return ["--open-dialog"]
  if (action === "open") {
    if (!isAbsolutePath(path)) throw new Error("The file must be an absolute path")
    return ["--", path]
  }
  throw new Error("Unknown editor action " + action)
}

// One detached command: the editor when it is installed, else an OSD that
// says it is not. The script is constant; every value is a positional argument.
var LAUNCH_SCRIPT = 'if command -v "$0" >/dev/null 2>&1; then shift; exec "$0" "$@"; fi; exec omarchy-shell -q osd show "$1"'

function launchArgv(action, path) {
  var osd = JSON.stringify({ icon: "", message: MISSING_MESSAGE, duration: 2500 })
  return ["sh", "-c", LAUNCH_SCRIPT, BINARY, osd].concat(editorArgs(action, path))
}

// Opens the notes folder, creating it first. An existing folder keeps its mode.
function notesFolderArgv(dir) {
  if (!isAbsolutePath(dir)) throw new Error("The notes folder must be an absolute path")
  return ["sh", "-c", 'mkdir -p -- "$1" && exec xdg-open "$1"', "omacast-notes-folder", dir]
}

if (typeof module !== "undefined") {
  module.exports = {
    FEATURE_KEY: FEATURE_KEY,
    BINARY: BINARY,
    RECENT_VIEW: RECENT_VIEW,
    ROW_PREFIX: ROW_PREFIX,
    HOTKEY_ID: HOTKEY_ID,
    MISSING_MESSAGE: MISSING_MESSAGE,
    commands: commands,
    commandById: commandById,
    isEditorCommand: isEditorCommand,
    isAbsolutePath: isAbsolutePath,
    dirName: dirName,
    recentPath: recentPath,
    notesDir: notesDir,
    parseRecent: parseRecent,
    notesListArgv: notesListArgv,
    parseNotesListing: parseNotesListing,
    sections: sections,
    fileForRow: fileForRow,
    actionsFor: actionsFor,
    infoFor: infoFor,
    editorArgs: editorArgs,
    launchArgv: launchArgv,
    notesFolderArgv: notesFolderArgv
  }
}
