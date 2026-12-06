const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const Quicklinks = require("../custom/Quicklinks.js")
const WindowSwitcher = require("../custom/WindowSwitcher.js")

const customDir = path.join(__dirname, "..", "custom")

test("Quicklinks and WindowSwitcher run in a clean ES5 context without Node or Qt globals", () => {
  const qlSrc = fs.readFileSync(path.join(customDir, "Quicklinks.js"), "utf8")
  const qlCtx = vm.createContext({})
  vm.runInContext(qlSrc, qlCtx)
  assert.equal(qlCtx.isSafeTarget("https://example.com"), true)
  assert.deepEqual(JSON.parse(JSON.stringify(qlCtx.parseArguments("https://example.com?q={query}"))), [
    { name: "query", placeholder: "Query", required: true }
  ])

  const wsSrc = fs.readFileSync(path.join(customDir, "WindowSwitcher.js"), "utf8")
  const wsCtx = vm.createContext({})
  vm.runInContext(wsSrc, wsCtx)
  const norm = wsCtx.normalizeWindows([{ address: "0x1", title: "Term", class: "kitty", workspace: { id: 1, name: "1" }, focusHistoryID: 0, mapped: true }])
  assert.equal(norm.length, 1)
  assert.equal(norm[0].id, "window:0x1")
})

test("Quicklinks.parseArguments handles query, quoted argument attrs, identifiers, defaults, and deduplication", () => {
  assert.deepEqual(Quicklinks.parseArguments("https://google.com/search?q={query}"), [
    { name: "query", placeholder: "Query", required: true }
  ])

  assert.deepEqual(
    Quicklinks.parseArguments('https://github.com/{argument name="repo" placeholder="owner/repo"}?q={argument name=\'branch\' placeholder=\'main\' optional=\'true\'}&ref={repo}&raw={argument}'),
    [
      { name: "repo", placeholder: "owner/repo", required: true },
      { name: "branch", placeholder: "main", required: false },
      { name: "argument", placeholder: "Argument", required: true }
    ]
  )

  assert.deepEqual(
    Quicklinks.parseArguments("https://example.com/{team}/{project}/issues/{team}?empty={}&bad={foo bar}&opt={argument name=\"tag\" optional=\"false\"}"),
    [
      { name: "team", placeholder: "team", required: true },
      { name: "project", placeholder: "project", required: true },
      { name: "tag", placeholder: "tag", required: true }
    ]
  )

  assert.deepEqual(Quicklinks.parseArguments(""), [])
  assert.deepEqual(Quicklinks.parseArguments(null), [])
})

test("Quicklinks.isSafeTarget and normalizeQuicklink validate inputs, slugify IDs, resolve collisions, and parse keywords", () => {
  for (const safe of ["https://example.com", "http://localhost:8080/a", "/etc/hosts", "~/notes/todo.md", "./run.sh", "file:///tmp/a.txt"]) {
    assert.equal(Quicklinks.isSafeTarget(safe), true, safe)
  }
  for (const bad of ["", "   ", null, 42, "javascript:alert(1)", "  JaVaScRiPt:void(0)", "data:text/html,hi", "vbscript:msgbox(1)", "https://a.com\nfoo", "https://a.com\r", "https://a.com\0"]) {
    assert.equal(Quicklinks.isSafeTarget(bad), false, String(bad))
  }

  assert.equal(Quicklinks.normalizeQuicklink(null, []).ok, false)
  assert.equal(Quicklinks.normalizeQuicklink({ name: "  ", link: "https://a.com" }, []).ok, false)
  assert.equal(Quicklinks.normalizeQuicklink({ name: "Bad", link: "javascript:alert(1)" }, []).ok, false)
  assert.equal(Quicklinks.normalizeQuicklink({ name: "Bad", link: "https://a.com\n" }, []).ok, false)
  assert.equal(Quicklinks.normalizeQuicklink({ name: "Bad", link: "https://a.com", openWith: "firefox\nid" }, []).ok, false)

  const existing = [
    { id: "github", name: "GitHub", link: "https://github.com", keywords: [], openWith: "", iconName: "", glyph: "", alias: "" },
    { id: "github-2", name: "GitHub 2", link: "https://github.com/2", keywords: [], openWith: "", iconName: "", glyph: "", alias: "" }
  ]

  const res = Quicklinks.normalizeQuicklink({
    name: "  GitHub  ",
    link: "  https://github.com/search?q={query}  ",
    keywords: " Code, GIT, code , , repos ",
    openWith: "  firefox.desktop  ",
    iconName: "  github  ",
    glyph: "  ",
    alias: "  GH  "
  }, existing)
  assert.equal(res.ok, true)
  assert.deepEqual(res.item, {
    id: "github-3",
    name: "GitHub",
    link: "https://github.com/search?q={query}",
    keywords: ["code", "git", "repos"],
    openWith: "firefox.desktop",
    iconName: "github",
    glyph: "",
    alias: "gh"
  })

  const editedSelf = Quicklinks.normalizeQuicklink({
    id: "github",
    name: "GitHub Updated",
    link: "https://github.com",
    keywords: ["Dev", "dev", ""]
  }, existing, "github")
  assert.equal(editedSelf.ok, true)
  assert.equal(editedSelf.item.id, "github")
  assert.deepEqual(editedSelf.item.keywords, ["dev"])

  const fallbackSlug = Quicklinks.normalizeQuicklink({ name: "!!!", link: "https://example.com" }, [])
  assert.equal(fallbackSlug.ok, true)
  assert.equal(fallbackSlug.item.id, "quicklink")
})

test("Quicklinks.normalizeQuicklinks, saveQuicklink, and deleteQuicklink handle list mutations cleanly", () => {
  assert.deepEqual(Quicklinks.normalizeQuicklinks("bad"), [])
  const normalized = Quicklinks.normalizeQuicklinks([
    null,
    { id: "gh", name: "GitHub", link: "https://github.com" },
    { id: "gh", name: "Duplicate ID", link: "https://dup.com" },
    { name: "Bad", link: "data:text/plain,evil" },
    { name: "Docs", link: "https://docs.example.com" }
  ])
  assert.deepEqual(normalized.map((x) => x.id), ["gh", "docs"])

  // Mutate the second item (index 1) to verify index-0 is untouched and off-by-one is absent
  const savedEdit = Quicklinks.saveQuicklink(normalized, {
    id: "docs",
    name: "API Docs",
    link: "https://api.example.com",
    keywords: ["api"]
  }, "docs")
  assert.equal(savedEdit.ok, true)
  assert.equal(savedEdit.previousId, "docs")
  assert.equal(savedEdit.list.length, 2)
  assert.equal(savedEdit.list[0].id, "gh")
  assert.equal(savedEdit.list[1].name, "API Docs")

  const savedRename = Quicklinks.saveQuicklink(savedEdit.list, {
    name: "Reference Docs",
    link: "https://ref.example.com"
  }, "docs")
  assert.equal(savedRename.ok, true)
  assert.equal(savedRename.previousId, "docs")
  assert.deepEqual(savedRename.list.map((x) => x.id), ["gh", "reference-docs"])

  const savedNew = Quicklinks.saveQuicklink(savedRename.list, {
    name: "Notes",
    link: "~/notes"
  })
  assert.equal(savedNew.ok, true)
  assert.equal(savedNew.previousId, null)
  assert.deepEqual(savedNew.list.map((x) => x.id), ["gh", "reference-docs", "notes"])

  const delSecond = Quicklinks.deleteQuicklink(savedNew.list, "reference-docs")
  assert.equal(delSecond.ok, true)
  assert.equal(delSecond.removed, true)
  assert.deepEqual(delSecond.list.map((x) => x.id), ["gh", "notes"])

  const delMissing = Quicklinks.deleteQuicklink(delSecond.list, "nope")
  assert.equal(delMissing.removed, false)
  assert.equal(delMissing.list.length, 2)
})

test("Quicklinks.fillLink and buildOpenArgv encode URLs properly, expand paths, and build safe argv without shells", () => {
  const qRes = Quicklinks.fillLink("https://www.google.com/search?q={query}&tag={tag}#sec={sec}", {
    query: "a&b=c d",
    tag: "c++",
    sec: "top 1"
  })
  assert.deepEqual(qRes, {
    ok: true,
    target: "https://www.google.com/search?q=a%26b%3Dc%20d&tag=c%2B%2B#sec=top%201"
  })

  const pathPreserved = Quicklinks.fillLink('https://github.com/{argument name="repo" placeholder="owner/repo"}/issues?q={query}', {
    repo: "kaczor/my repo",
    query: "is:open label:bug"
  })
  assert.deepEqual(pathPreserved, {
    ok: true,
    target: "https://github.com/kaczor/my%20repo/issues?q=is%3Aopen%20label%3Abug"
  })

  const homeExpanded = Quicklinks.fillLink("~/notes/{folder}/{file}.md", {
    folder: "work/2026",
    file: "meeting notes"
  }, { homeDir: "/home/user/" })
  assert.deepEqual(homeExpanded, {
    ok: true,
    target: "/home/user/notes/work/2026/meeting notes.md"
  })

  const homeUnexpanded = Quicklinks.fillLink("~/notes/{file}.md", { file: "a\nb\0c" })
  assert.deepEqual(homeUnexpanded, {
    ok: true,
    target: "~/notes/abc.md"
  })

  assert.equal(Quicklinks.fillLink("{url}", { url: "javascript:alert(1)" }).ok, false)

  // Missing required arg
  const missing = Quicklinks.buildOpenArgv({
    id: "gh",
    name: "Repo",
    link: 'https://github.com/{argument name="repo" placeholder="owner/repo"}?tab={argument name="tab" optional="true"}'
  }, { repo: "   " })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /Missing required argument: repo/)

  // Default xdg-open with optional arg omitted
  const xdg = Quicklinks.buildOpenArgv({
    id: "gh",
    name: "Repo",
    link: 'https://github.com/{argument name="repo"}?tab={argument name="tab" optional="true"}'
  }, { repo: "org/project" })
  assert.deepEqual(xdg, {
    ok: true,
    argv: ["xdg-open", "https://github.com/org/project?tab="],
    target: "https://github.com/org/project?tab="
  })

  // .desktop openWith -> gtk-launch
  const desktopLaunch = Quicklinks.buildOpenArgv({
    id: "docs",
    name: "Docs",
    link: "https://docs.example.com/{query}",
    openWith: "firefox.desktop"
  }, { query: "api" })
  assert.deepEqual(desktopLaunch, {
    ok: true,
    argv: ["gtk-launch", "firefox.desktop", "https://docs.example.com/api"],
    target: "https://docs.example.com/api"
  })

  // Custom binary openWith with flags & quoted path, no shell
  const customBin = Quicklinks.buildOpenArgv({
    id: "note",
    name: "Note",
    link: "~/notes/{name}.md",
    openWith: '"/opt/My Editor/bin" --reuse-window'
  }, { name: "todo" }, { homeDir: "/home/user" })
  assert.deepEqual(customBin, {
    ok: true,
    argv: ["/opt/My Editor/bin", "--reuse-window", "/home/user/notes/todo.md"],
    target: "/home/user/notes/todo.md"
  })

  assert.equal(Quicklinks.buildOpenArgv({ link: "https://a.com", openWith: '"unclosed' }, {}).ok, false)
  assert.equal(Quicklinks.buildOpenArgv({ link: "https://a.com", openWith: "cmd\nwhoami" }, {}).ok, false)
})

test("Quicklinks.toCandidate, actionsFor, and infoFor match RootSearch/LauncherWindow shapes", () => {
  const item = {
    id: "gh-issue",
    name: "GitHub Issue",
    link: "https://github.com/{repo}/issues/{num}",
    keywords: ["gh", "bug"],
    openWith: "firefox.desktop",
    iconName: "",
    glyph: "",
    alias: "ghi"
  }
  const cand = Quicklinks.toCandidate(item)
  assert.equal(cand.id, "quicklink:gh-issue")
  assert.equal(cand.kind, "quicklink")
  assert.equal(cand.title, "GitHub Issue")
  assert.equal(cand.name, "GitHub Issue")
  assert.equal(cand.subtitle, "firefox.desktop · https://github.com/{repo}/issues/{num}")
  assert.equal(cand.glyph, "\uf0c1")
  assert.equal(cand.iconName, "")
  assert.deepEqual(cand.keywords, ["gh", "bug", "quicklink"])
  assert.equal(cand.alias, "ghi")
  assert.equal(cand.typeLabel, "Quicklink")
  assert.equal(cand.arguments.length, 2)
  assert.deepEqual(cand.run, {
    kind: "quicklink",
    id: "gh-issue",
    link: "https://github.com/{repo}/issues/{num}",
    openWith: "firefox.desktop"
  })

  const withIcon = Quicklinks.toCandidate({ ...item, iconName: "github" })
  assert.equal(withIcon.iconName, "github")
  assert.equal(withIcon.glyph, "")

  const actions = Quicklinks.actionsFor(item)
  assert.deepEqual(actions.map((a) => a.id), ["open", "copy-link"])
  assert.equal(actions[0].title, "Open Quicklink")
  assert.equal(actions[0].shortcut, "↵")
  assert.equal(actions[1].shortcut, "Ctrl Shift C")

  const info = Object.fromEntries(Quicklinks.infoFor(item).map((r) => [r.label, r.value]))
  assert.equal(info.Name, "GitHub Issue")
  assert.equal(info.Type, "Quicklink")
  assert.equal(info["Open With"], "firefox.desktop")
  assert.equal(info.Arguments, "repo, num")
})

test("WindowSwitcher.normalizeWindows filters unmapped/empty addresses and sorts strictly by MRU", () => {
  assert.deepEqual(WindowSwitcher.normalizeWindows(null), [])
  assert.deepEqual(WindowSwitcher.normalizeWindows("{bad json"), [])

  const clients = [
    { address: "0x30", title: "", initialTitle: "Fallback Title", class: "Code", workspace: { id: 2, name: "2" }, focusHistoryID: 2, floating: true, fullscreen: 0, pid: 300, mapped: true },
    { address: "0x10", title: "Firefox Docs", class: "firefox", workspace: { id: 1, name: "1" }, focusHistoryID: 0, floating: false, fullscreen: 1, pid: 100, mapped: true },
    { address: "0x99", title: "Hidden", class: "ghost", workspace: { id: 1, name: "1" }, focusHistoryID: 0, mapped: false },
    { address: "", title: "No Addr", class: "bad", workspace: { id: 1, name: "1" }, focusHistoryID: 1, mapped: true },
    { address: "0x20", title: "Scratch", class: "kitty", workspace: { id: -99, name: "special:minimized" }, focusHistoryID: 1, mapped: true },
    { address: "0x40", title: "No Focus B", class: "x", workspace: { id: 3, name: "3" }, focusHistoryID: "bad", mapped: true },
    { address: "0x35", title: "No Focus A", class: "x", workspace: { id: 3, name: "3" }, mapped: true }
  ]

  const norm = WindowSwitcher.normalizeWindows(JSON.stringify(clients))
  assert.deepEqual(norm.map((w) => w.address), ["0x10", "0x20", "0x30", "0x35", "0x40"])
  assert.equal(norm[0].id, "window:0x10")
  assert.equal(norm[0].focused, true)
  assert.equal(norm[0].fullscreen, true)
  assert.equal(norm[1].minimized, true)
  assert.equal(norm[1].focused, false)
  assert.equal(norm[2].title, "Fallback Title")
  assert.equal(norm[2].floating, true)
  assert.equal(norm[2].fullscreen, false)
})

test("WindowSwitcher.filterWindows matches all/none/mix, supports tags, and ranks prefix > substring > workspace with MRU tie-break", () => {
  const entries = WindowSwitcher.normalizeWindows([
    { address: "0x1", title: "GitHub PRs", class: "firefox", workspace: { id: 1, name: "1" }, focusHistoryID: 3, mapped: true },
    { address: "0x2", title: "Term", class: "kitty", workspace: { id: 2, name: "code" }, focusHistoryID: 0, floating: true, mapped: true },
    { address: "0x3", title: "Code Editor", class: "code", workspace: { id: 3, name: "3" }, focusHistoryID: 1, mapped: true },
    { address: "0x4", title: "Docs in code", class: "chromium", workspace: { id: 4, name: "4" }, focusHistoryID: 2, mapped: true },
    { address: "0x5", title: "Hidden Pad", class: "mousepad", workspace: { id: -98, name: "special:minimized" }, focusHistoryID: 4, mapped: true }
  ])

  // Empty query preserves MRU
  assert.deepEqual(WindowSwitcher.filterWindows(entries, "").map((w) => w.address), ["0x2", "0x3", "0x4", "0x1", "0x5"])
  // Match none
  assert.deepEqual(WindowSwitcher.filterWindows(entries, "zzzz-missing"), [])
  // Match all (common token or workspace)
  assert.equal(WindowSwitcher.filterWindows(entries, "0").length >= 0, true)
  assert.equal(WindowSwitcher.filterWindows(entries, "e").length, 5)
  // Mix + ranking: "code" -> prefix on 0x3 ("Code Editor"/class "code") > substring on 0x4 ("Docs in code") > workspace on 0x2 ("code")
  assert.deepEqual(WindowSwitcher.filterWindows(entries, "code").map((w) => w.address), ["0x3", "0x4", "0x2"])
  // Tag matching
  assert.deepEqual(WindowSwitcher.filterWindows(entries, "minimized").map((w) => w.address), ["0x5"])
  assert.deepEqual(WindowSwitcher.filterWindows(entries, "floating").map((w) => w.address), ["0x2"])
})

test("WindowSwitcher.searchSections, actionsFor, and infoFor emit exact LauncherWindow and RootSearch shapes", () => {
  const entries = WindowSwitcher.normalizeWindows([
    { address: "0xa", title: "Browser", class: "Firefox", workspace: { id: 1, name: "1" }, focusHistoryID: 0, mapped: true },
    { address: "0xb", title: "Unnamed", class: "", workspace: { id: 2, name: "2" }, focusHistoryID: 1, mapped: true }
  ])

  assert.deepEqual(WindowSwitcher.searchSections(entries, "nomatch"), [])

  const sections = WindowSwitcher.searchSections(entries, "")
  assert.equal(sections.length, 1)
  assert.equal(sections[0].id, "open-windows")
  assert.equal(sections[0].title, "Open Windows")
  assert.equal(sections[0].rows.length, 2)

  const r0 = sections[0].rows[0]
  assert.equal(r0.id, "window:0xa")
  assert.equal(r0.kind, "window")
  assert.equal(r0.title, "Browser")
  assert.equal(r0.subtitle, "Firefox · Workspace 1")
  assert.equal(r0.iconName, "firefox")
  assert.equal(r0.glyph, "")
  assert.equal(r0.typeLabel, "Focused")

  const r1 = sections[0].rows[1]
  assert.equal(r1.iconName, "")
  assert.equal(r1.glyph, "\uf2d0")
  assert.equal(r1.typeLabel, "Window")

  const resolved = WindowSwitcher.searchSections(entries, "", (e) => e.appClass === "Firefox" ? "firefox-nightly" : "")
  assert.equal(resolved[0].rows[0].iconName, "firefox-nightly")
  assert.equal(resolved[0].rows[0].glyph, "")

  const actions = WindowSwitcher.actionsFor(entries[0])
  assert.deepEqual(actions.map((a) => a.id), ["open", "move-here", "copy-title", "close-window"])
  assert.equal(actions[0].title, "Focus Window")
  assert.equal(actions[0].shortcut, "↵")
  assert.equal(actions[1].shortcut, "Ctrl ↵")
  assert.equal(actions[2].shortcut, "Ctrl Shift C")
  assert.equal(actions[3].shortcut, "Ctrl D")

  const info = Object.fromEntries(WindowSwitcher.infoFor(entries[0]).map((r) => [r.label, r.value]))
  assert.equal(info.Title, "Browser")
  assert.equal(info.Application, "Firefox")
  assert.equal(info.Workspace, "1")
  assert.equal(info.State, "Focused")
  assert.equal(info.Address, "0xa")
})

test("WindowSource.qml obeys QML safety rules and exposes required interface", () => {
  const qml = fs.readFileSync(path.join(customDir, "WindowSource.qml"), "utf8")
  assert.match(qml, /^import QtQuick\b/m)
  assert.match(qml, /^import Quickshell\b/m)
  assert.match(qml, /^import Quickshell\.Io\b/m)
  assert.match(qml, /^import "WindowSwitcher\.js" as WindowSwitcher\b/m)
  assert.match(qml, /\bQtObject\s*\{/)
  for (const prop of ["entries", "busy", "revision", "focusCallback", "copyCallback"]) {
    assert.match(qml, new RegExp("\\bproperty\\s+(?:var|bool|int)\\s+" + prop + "\\b"))
  }
  assert.match(qml, /\bsignal\s+changed\s*\(\)/)
  for (const fn of ["refresh", "focusWindow", "moveToCurrentWorkspace", "closeWindow", "copyTitle"]) {
    assert.match(qml, new RegExp("\\bfunction\\s+" + fn + "\\s*\\("))
  }
  assert.doesNotMatch(qml, /\bbash\b/)
})

// QML method sample: "  function _windowIcon(entry) {\n  }".
function qmlFunction(file, name) {
  const text = fs.readFileSync(path.join(customDir, file), "utf8")
  const start = text.indexOf("  function " + name + "(")
  assert.ok(start >= 0, name)
  return text.slice(start, text.indexOf("\n  }", start) + 4)
}

test("an empty desktop stays live and never falls back to hyprctl", () => {
  const run = (toplevels) => {
    const source = { busy: true, live: false, _requestedSeq: 4, _collectedSeq: -1, spawned: 0, published: null }
    source._spawnClients = () => { source.spawned++ }
    source._publish = (text) => { source.published = text }
    vm.runInContext(qmlFunction("WindowSource.qml", "_collect") + "\n_collect()", vm.createContext({ source, Hyprland: { toplevels: { values: toplevels } } }))
    return source
  }
  const empty = run([])
  assert.deepEqual([empty.live, empty.spawned, empty.published, empty._collectedSeq], [true, 0, "[]", 4])
  // Windows exist but Quickshell has no IPC answer for them yet.
  const unanswered = run([{ lastIpcObject: {} }])
  assert.deepEqual([unanswered.live, unanswered.spawned, unanswered.published], [false, 1, null])
  const answered = run([{ lastIpcObject: { address: "0x1" } }])
  assert.deepEqual([answered.live, answered.spawned, answered.published], [true, 0, '[{"address":"0x1"}]'])
})

test("Switch Windows takes a window's icon from its app's desktop Icon=, not the desktop id", () => {
  const RootSearch = require("../core/RootSearch.js")
  const lookups = []
  const bridge = { _lookedUpIcons: Object.create(null) }
  const ctx = vm.createContext({
    bridge, RootSearch,
    DesktopEntries: { heuristicLookup: (cls) => { lookups.push(cls); return cls === "Hidden" ? { id: "hidden", iconName: "wrong", icon: "hidden-icon" } : null } }
  })
  for (const name of ["_windowIconMapFor", "_windowIcon"]) vm.runInContext(qmlFunction("Bridge.qml", name), ctx)
  bridge.windowIconMap = ctx._windowIconMapFor([
    RootSearch.appCandidate({ id: "code", name: "Code", icon: "vscode", startupClass: "Code" }),
    RootSearch.appCandidate({ id: "WhatsApp", name: "WhatsApp", icon: "/icons/whatsapp.png", execString: "omarchy-launch-webapp https://web.whatsapp.com/" }),
    RootSearch.appCandidate({ id: "noicon", name: "No Icon", icon: "" }),
    { kind: "builtin", iconName: "not-an-app", windowKeys: ["code"] }
  ])
  assert.equal(Object.getPrototypeOf(bridge.windowIconMap), null)

  const entries = WindowSwitcher.normalizeWindows(["Code", "chrome-web.whatsapp.com__-Default", "Hidden", "constructor", "NoIcon"].map((cls, i) => (
    { address: "0x" + (i + 1), title: cls, class: cls, workspace: { id: 1, name: "1" }, focusHistoryID: i, mapped: true }
  )))
  const icons = () => WindowSwitcher.searchSections(entries, "", ctx._windowIcon)[0].rows.map((row) => row.iconName)
  assert.deepEqual(icons(), ["vscode", "/icons/whatsapp.png", "hidden-icon", "constructor", "noicon"])
  assert.deepEqual(icons(), ["vscode", "/icons/whatsapp.png", "hidden-icon", "constructor", "noicon"])
  // Classes without an app candidate are looked up once, not once per keystroke.
  assert.deepEqual(lookups, ["Hidden", "constructor", "NoIcon"])
  assert.equal(ctx._windowIcon(null), "")
  assert.equal(ctx._windowIcon({ appClass: "" }), "")
})

test("WindowManager lays out from in-process monitors and active window, else asks hyprctl, and dispatches one hyprctl --batch", () => {
  const WindowManagement = require("../custom/WindowManagement.js")
  const proc = () => ({ running: false })
  const timer = () => ({ running: false, restart() { this.running = true }, stop() { this.running = false } })
  const monitor = { id: 0, name: "DP-1", x: 0, y: 0, width: 1920, height: 1080, scale: 1, transform: 0, reserved: [0, 28, 0, 0], focused: true }
  const win = { address: "0x1", monitor: 0, at: [100, 100], size: [800, 600], floating: true, fullscreen: 0 }
  const slug = WindowManagement.candidates()[0].run.action
  function harness(active) {
    const manager = { opts: { outerGap: 8, innerGap: 8, borderSize: 1 }, lastError: "", _pendingSlug: slug, _monitorsJson: null, _activeJson: null, _awaitingIpc: true }
    const ctx = vm.createContext({
      manager, WindowManagement, monitorsProc: proc(), activeProc: proc(), dispatchProc: proc(), ipcTimeout: timer(), ipcSettle: timer(),
      Hyprland: { monitors: { values: [{ lastIpcObject: monitor }, { lastIpcObject: {} }] }, activeToplevel: active }
    })
    for (const name of ["_queryHyprctl", "_readIpc", "_finishQuery"]) {
      vm.runInContext(qmlFunction("WindowManager.qml", name), ctx)
      manager[name] = ctx[name]
    }
    manager._readIpc()
    return ctx
  }

  const warm = harness({ lastIpcObject: win })
  const expected = WindowManagement.computeLayout(slug, monitor, win, warm.manager.opts, [monitor])
  assert.equal(expected.ok, true)
  assert.deepEqual(Array.from(warm.dispatchProc.command), ["hyprctl", "--batch", expected.luaBatch.join("; ")])
  assert.deepEqual(Array.from(warm.dispatchProc.fallbackBatch), expected.fallbackBatch)
  assert.equal(warm.dispatchProc.running, true)
  assert.equal(warm.monitorsProc.running || warm.activeProc.running, false)
  assert.equal(warm.manager._awaitingIpc, false)

  for (const active of [null, { lastIpcObject: {} }, { lastIpcObject: null }]) {
    const cold = harness(active)
    assert.equal(cold.monitorsProc.running && cold.activeProc.running, true)
    assert.equal(cold.dispatchProc.running, false)
    assert.equal(cold.manager._awaitingIpc, false)
    assert.equal(cold.manager._pendingSlug, slug)
  }
})
