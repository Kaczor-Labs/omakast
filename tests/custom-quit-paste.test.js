const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const { spawnSync } = require("node:child_process")
const os = require("node:os")
const QuitProtection = require("../custom/QuitProtection.js")
const CustomConfig = require("../custom/CustomConfig.js")

const root = path.join(__dirname, "..")
const hasLua = spawnSync("lua", ["-v"]).status === 0

// Runs generated Lua against a mocked hl/o. Timers never fire on their own:
// the scenario fires them by index, so no test waits on real time.
const HARNESS = `
local out = {}
local function log(s) out[#out + 1] = s end
timers = {}
active = { address = "0xaaa", class = "org.gnome.Nautilus", initial_class = "org.gnome.Nautilus" }
bound = {}
key_cb = nil
down = {}
hl = {
  is_key_down = function(c) return down[c] == true end,
  unbind = function(k) log("unbind " .. k) end,
  get_active_window = function() return active end,
  dispatch = function(d) log("dispatch " .. d) end,
  dsp = { window = { close = function(opts) return "close " .. ((opts and opts.window) or "active") end } },
  exec_cmd = function(c) log("exec " .. c) end,
  timer = function(fn, opts) timers[#timers + 1] = fn; log("timer " .. opts.timeout .. " " .. opts.type) end,
  on = function(ev, fn) log("on " .. ev); key_cb = fn end,
}
o = { bind = function(keys, desc, fn) bound[keys] = fn; log("bind " .. keys .. " | " .. desc) end }
function press() bound["SUPER + Q"]() end
function fire(i) timers[i]() end
function key(evdev, state) key_cb(evdev + 8, 0, state); down[evdev + 8] = state ~= 0 end
function flush() io.write(table.concat(out, "\\n")) end
`

function runLua(generated, scenario) {
  const r = spawnSync("lua", ["-"], { input: HARNESS + generated + "\n" + scenario + "\nflush()\n", encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.split("\n").filter(Boolean)
}

const closes = (lines) => lines.filter((l) => l.startsWith("dispatch close"))

test("QuitProtection runs in a clean ES5 context without Node or Qt globals", () => {
  const ctx = vm.createContext({})
  vm.runInContext(fs.readFileSync(path.join(root, "custom", "QuitProtection.js"), "utf8"), ctx)
  assert.equal(ctx.normalizeQuitProtection(null).mode, "doublePress")
})

test("normalizeQuitProtection clamps timings, falls back on mode, and sanitizes excludedApps", () => {
  assert.deepEqual(QuitProtection.normalizeQuitProtection(null), {
    mode: "doublePress", doublePressWindowMs: 1000, holdDurationMs: 800, excludedApps: []
  })
  assert.deepEqual(QuitProtection.normalizeQuitProtection({ mode: "hold", doublePressWindowMs: 10, holdDurationMs: 99999 }), {
    mode: "hold", doublePressWindowMs: 300, holdDurationMs: 2500, excludedApps: []
  })
  const odd = QuitProtection.normalizeQuitProtection({ mode: "HOLD", doublePressWindowMs: "1234.6", holdDurationMs: true })
  assert.equal(odd.mode, "doublePress")
  assert.equal(odd.doublePressWindowMs, 1235)
  assert.equal(odd.holdDurationMs, 800)
  assert.equal(QuitProtection.normalizeQuitProtection({ doublePressWindowMs: NaN }).doublePressWindowMs, 1000)
  assert.equal(QuitProtection.normalizeQuitProtection({ doublePressWindowMs: Infinity }).doublePressWindowMs, 1000)

  const apps = QuitProtection.normalizeQuitProtection({
    excludedApps: ["  Alacritty ", "alacritty", "", "   ", 42, null, "kitty\n", "Ki\u0000tty", "org.keepassxc.KeePassXC"]
  }).excludedApps
  assert.deepEqual(apps, ["Alacritty", "kitty", "org.keepassxc.KeePassXC"])

  const many = Array.from({ length: 100 }, (_, i) => "app" + i)
  assert.equal(QuitProtection.normalizeQuitProtection({ excludedApps: many }).excludedApps.length, 64)
  assert.equal(QuitProtection.normalizeQuitProtection({ excludedApps: ["x".repeat(500)] }).excludedApps[0].length, 128)
})

test("renderQuitProtectionLua leaves SUPER + Q alone when disabled", () => {
  assert.equal(QuitProtection.renderQuitProtectionLua(false, { mode: "hold" }, {}), "")
})

test("renderQuitProtectionLua emits scoped hl.timer Lua and never os.clock", () => {
  for (const mode of ["doublePress", "hold"]) {
    const lua = QuitProtection.renderQuitProtectionLua(true, { mode }, {})
    assert.match(lua, /^-- Quit Protection[^\n]*\ndo\n/)
    assert.match(lua, /\nend\n$/)
    assert.doesNotMatch(lua, /os\.clock|os\.time|os\.execute|io\.popen/)
    assert.match(lua, /hl\.timer\(function\(\)/)
    assert.match(lua, /type = "oneshot"/)
    assert.match(lua, /hl\.unbind\("SUPER \+ Q"\)/)
    assert.equal(/hl\.on\("input\.keyboard\.key"/.test(lua), mode === "hold")
  }
})

test("double press arms on the first press and closes the same window on the second", { skip: !hasLua }, () => {
  const lua = QuitProtection.renderQuitProtectionLua(true, { mode: "doublePress", doublePressWindowMs: 1200 }, { "org.gnome.nautilus": "Files" })
  const first = runLua(lua, "press()")
  assert.ok(first.includes("unbind SUPER + Q"))
  assert.ok(first.includes("bind SUPER + Q | Quit Protection (Cmd+Q)"))
  assert.ok(first.includes("timer 1200 oneshot"))
  assert.equal(closes(first).length, 0)
  assert.ok(first.some((l) => l.startsWith("exec omarchy-shell osd show ") && l.includes("Press Cmd+Q again to quit Files")))

  assert.deepEqual(closes(runLua(lua, "press() press()")), ["dispatch close address:0xaaa"])
  assert.deepEqual(closes(runLua(lua, "press() fire(1) press()")), [], "an expired arm needs two fresh presses")
  // A stale timer from window A must not disarm the later arm on window B.
  assert.deepEqual(closes(runLua(lua, `press() active = { address = "0xbbb", class = "kitty" } press() fire(1) press()`)), ["dispatch close address:0xbbb"])
  assert.deepEqual(closes(runLua(lua, "active = nil press()")), ["dispatch close active"])
})

test("hold closes only after an unbroken hold and cancels on Q or Super release", { skip: !hasLua }, () => {
  const lua = QuitProtection.renderQuitProtectionLua(true, { mode: "hold", holdDurationMs: 900 }, {})
  const held = runLua(lua, "key(125, 1) press() fire(1)")
  assert.ok(held.includes("on input.keyboard.key"))
  assert.ok(held.includes("timer 900 oneshot"))
  assert.ok(held.some((l) => l.includes("Hold Cmd+Q to quit Nautilus")))
  assert.deepEqual(closes(held), ["dispatch close address:0xaaa"])

  assert.deepEqual(closes(runLua(lua, "key(125, 1) press() key(16, 0) fire(1)")), [])
  assert.deepEqual(closes(runLua(lua, "key(125, 1) press() key(125, 0) fire(1)")), [])
  assert.deepEqual(closes(runLua(lua, "key(125, 1) key(126, 1) press() key(125, 0) fire(1)")), ["dispatch close address:0xaaa"], "the other Super still holds the chord")
  assert.deepEqual(closes(runLua(lua, "key(125, 1) press() key(16, 0) press() fire(1)")), [], "the first timer is stale")
  assert.deepEqual(closes(runLua(lua, "key(125, 1) press() key(16, 0) press() fire(1) fire(2)")), ["dispatch close address:0xaaa"])
})

test("hold cancels on any layout's chord key and reads Super from hl.is_key_down", { skip: !hasLua }, () => {
  const lua = QuitProtection.renderQuitProtectionLua(true, { mode: "hold" }, {})
  const one = ["dispatch close address:0xaaa"]
  // Q sits on evdev 16 on QWERTY and on evdev 30 on AZERTY.
  for (const q of [16, 30]) assert.deepEqual(closes(runLua(lua, `key(125, 1) key(${q}, 1) press() key(${q}, 0) fire(1)`)), [], "evdev " + q)
  // A Super press the script never saw still holds the chord.
  assert.deepEqual(closes(runLua(lua, "down[134] = true key(125, 1) press() key(125, 0) fire(1)")), one)
  // A Super that Hyprland dropped (keyboard gone) does not.
  assert.deepEqual(closes(runLua(lua, "key(125, 1) key(126, 1) press() down[134] = false key(125, 0) fire(1)")), [])
  assert.deepEqual(closes(runLua(lua, "key(125, 1) press() down[133] = false fire(1)")), [], "no Super is down when the timer fires")
  // Without hl.is_key_down every Super release cancels.
  assert.deepEqual(closes(runLua(lua, "hl.is_key_down = nil key(125, 1) key(126, 1) press() key(125, 0) fire(1)")), [])
  assert.deepEqual(closes(runLua(lua, "hl.is_key_down = nil key(125, 1) press() fire(1)")), one)
})

test("excluded apps close at once and adversarial strings stay inert in Lua and shell", { skip: !hasLua }, () => {
  const evil = [
    "\"] os.execute('touch /nonexistent') --",
    "]] .. os.exit(9) .. [[",
    "a\\\" .. os.exit(9) .. \"",
    "line\nbreak'$(echo PWNED)'"
  ]
  const lua = QuitProtection.renderQuitProtectionLua(true, { excludedApps: evil, mode: "hold" }, { "evil\"]=1,": "N\\\"ame']" })
  assert.equal(spawnSync("luac", ["-p", "-"], { input: lua }).status, 0)
  const opts = QuitProtection.normalizeQuitProtection({ excludedApps: evil })
  for (const app of opts.excludedApps) {
    const cls = app.toUpperCase().replace(/[\\"]/g, (c) => "\\" + c)
    assert.deepEqual(closes(runLua(lua, `active = { address = "0xccc", class = "${cls}" } press()`)), ["dispatch close address:0xccc"], app)
  }

  // A hostile window class reaches the OSD only inside one shell word.
  const dbl = QuitProtection.renderQuitProtectionLua(true, {}, {})
  const lines = runLua(dbl, `active = { address = "0xddd", class = "x'; echo PWNED; '\\"$(echo PWNED)" } press()`)
  const cmd = lines.find((l) => l.startsWith("exec omarchy-shell osd show "))
  const word = cmd.slice("exec omarchy-shell osd show ".length)
  const r = spawnSync("bash", ["-c", "printf '%s' " + word], { encoding: "utf8" })
  assert.equal(r.status, 0)
  const payload = JSON.parse(r.stdout)
  assert.equal(payload.message, "Press Cmd+Q again to quit X'; echo PWNED; '\"$(echo PWNED)")
  assert.equal(payload.duration, 1000)
})

test("CustomConfig carries quitProtection and pastePlainText defaults and gating", () => {
  assert.ok(CustomConfig.FEATURE_KEYS.includes("quitProtection"))
  assert.ok(CustomConfig.FEATURE_KEYS.includes("pastePlainText"))
  assert.equal(CustomConfig.DEFAULTS.features.quitProtection, true)
  assert.equal(CustomConfig.DEFAULTS.features.pastePlainText, true)
  assert.deepEqual(CustomConfig.DEFAULTS.quitProtection, QuitProtection.QUIT_PROTECTION_DEFAULTS)
  assert.equal(CustomConfig.DEFAULTS.hotkeys["omacast:paste-plain-text"], "SUPER + SHIFT + V")
  assert.equal(CustomConfig.GLOBAL_SHORTCUT_TITLES["omacast:paste-plain-text"], "Omakast Paste Plain Text")

  const norm = CustomConfig.normalize({ features: { quitProtection: false }, quitProtection: { mode: "hold", excludedApps: ["kitty"] } })
  assert.equal(norm.features.quitProtection, false)
  assert.equal(norm.features.pastePlainText, true)
  assert.deepEqual(norm.quitProtection, { mode: "hold", excludedApps: ["kitty"] })
  assert.deepEqual(CustomConfig.normalize(null).quitProtection, CustomConfig.DEFAULTS.quitProtection)

  const paste = { id: CustomConfig.PASTE_PLAIN_TEXT_BUILTIN.id, kind: "builtin" }
  assert.equal(CustomConfig.PASTE_PLAIN_TEXT_BUILTIN.run.bridgeAction, "paste-plain-text")
  assert.equal(CustomConfig.isCandidateEnabled(paste, { pastePlainText: false }), false)
  assert.equal(CustomConfig.isCandidateEnabled(paste, { pastePlainText: true }), true)
  assert.equal(CustomConfig.isCandidateEnabled({ id: CustomConfig.QUIT_PROTECTION_BUILTIN.id, kind: "builtin" }, { quitProtection: false }), true)

  const hk = { "omacast:toggle": "SUPER + SPACE", "omacast:paste-plain-text": "SUPER + SHIFT + V" }
  assert.deepEqual(CustomConfig.hotkeysForFeatures(hk, { pastePlainText: false }), { "omacast:toggle": "SUPER + SPACE" })
  assert.deepEqual(CustomConfig.hotkeysForFeatures(hk, { pastePlainText: true }), hk)
})

test("renderHyprlandLua binds omacast:paste-plain-text globally and appends quit protection", () => {
  const quit = QuitProtection.renderQuitProtectionLua(true, {}, {})
  const lua = CustomConfig.renderHyprlandLua(CustomConfig.DEFAULTS.hotkeys, {}, quit)
  assert.ok(lua.includes('hl.unbind("SUPER + SHIFT + V")\no.bind("SUPER + SHIFT + V", "Omakast Paste Plain Text", hl.dsp.global("omacast:paste-plain-text"), { submap_universal = true })'))
  assert.ok(lua.indexOf('hl.dsp.global("omacast:toggle")') < lua.indexOf("-- Quit Protection"))
  assert.ok(lua.endsWith(quit))
  assert.equal(CustomConfig.renderHyprlandLua(CustomConfig.DEFAULTS.hotkeys, {}, ""), CustomConfig.renderHyprlandLua(CustomConfig.DEFAULTS.hotkeys, {}))
  if (hasLua) assert.equal(spawnSync("luac", ["-p", "-"], { input: lua }).status, 0)
})

// omacast-paste-plain runs against mock binaries only: PATH is one temp dir, so
// the live clipboard and compositor are out of reach.
function pasteRun(t, { types, text = "", universal = ["ok", 0], keys = "ok", active = "{}", retrigger = false, probeCooldown = false }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-paste-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bin = path.join(dir, "bin")
  fs.mkdirSync(bin)
  for (const tool of ["bash", "grep", "jq", "cat", "readlink", "flock"]) {
    fs.symlinkSync(spawnSync("bash", ["-c", "command -v " + tool], { encoding: "utf8" }).stdout.trim(), path.join(bin, tool))
  }
  const mock = (name, body) => fs.writeFileSync(path.join(bin, name), "#!/bin/bash\n" + body + "\n", { mode: 0o755 })
  mock("timeout", 'T=$1; shift; UNDER_TIMEOUT=$T exec "$@"')
  mock("wl-paste", 'echo "wl-paste t=${UNDER_TIMEOUT:-none} $*" >>"$M/log"\nif [[ $1 == --list-types ]]; then cat "$M/types"; else cat "$M/text"; fi')
  // wl-copy stays alive as the selection owner: an inherited lock fd would block every later paste.
  mock("wl-copy", 'echo "wl-copy $* fd1=$(readlink /proc/$$/fd/1) fd2=$(readlink /proc/$$/fd/2)" >>"$M/log"\nfor f in /proc/$$/fd/*; do [[ $(readlink "$f") == */omacast-paste-plain-*.lock ]] && echo "wl-copy inherited the lock" >>"$M/log"; done\ncat >"$M/copied"')
  mock("hyprctl", 'echo "hyprctl $*" >>"$M/log"\ncase "$*" in\n"dispatch o.universal_paste") cat "$M/universal"; exit "$(cat "$M/universal.rc")" ;;\n"activewindow -j") cat "$M/active" ;;\n*) cat "$M/keys" ;;\nesac')
  mock("omarchy-shell", 'echo "omarchy-shell $*" >>"$M/log"')
  // retrigger: the sent chord is also this command's hotkey, so the keystroke starts the script again.
  mock("wtype", 'echo "wtype $*" >>"$M/log"' + (retrigger ? '\nn=$(cat "$M/depth")\nif ((n < 5)); then echo $((n + 1)) >"$M/depth"; "$SCRIPT" --delay 0; fi' : ""))
  mock("sleep", probeCooldown ? 'if [[ $1 == 0.15 ]]; then if flock -n "$XDG_RUNTIME_DIR/omacast-paste-plain-$UID.lock" true; then echo "cooldown unlocked" >>"$M/log"; else echo "cooldown locked" >>"$M/log"; fi; fi' : "exit 0")
  const files = { types, text, universal: universal[0], "universal.rc": String(universal[1]), keys, active, log: "", depth: "0" }
  for (const name in files) fs.writeFileSync(path.join(dir, name), files[name])
  const script = path.join(root, "bin", "omacast-paste-plain")
  // XDG_RUNTIME_DIR is the temp dir: the lock file never lands in the real runtime dir.
  const r = spawnSync(script, ["--delay", "0"], { env: { PATH: bin, M: dir, SCRIPT: script, XDG_RUNTIME_DIR: dir }, encoding: "utf8" })
  const log = fs.readFileSync(path.join(dir, "log"), "utf8").split("\n").filter(Boolean)
  return { status: r.status, log, locks: fs.readdirSync(dir).filter((f) => f.endsWith(".lock")), depth: Number(fs.readFileSync(path.join(dir, "depth"), "utf8")), copied: fs.existsSync(path.join(dir, "copied")) ? fs.readFileSync(path.join(dir, "copied"), "utf8") : null }
}

test("paste-plain never re-copies a password-manager entry or a clipboard that is already plain", (t) => {
  const secret = pasteRun(t, { types: "text/html\ntext/plain\nx-kde-passwordManagerHint\n", text: "hunter2" })
  assert.equal(secret.status, 0)
  assert.equal(secret.copied, null)
  assert.deepEqual(secret.log, ["wl-paste t=2 --list-types", "hyprctl dispatch o.universal_paste"], "the secret is not even read")

  const plain = pasteRun(t, { types: "text/plain;charset=utf-8\ntext/plain\nUTF8_STRING\nSTRING\nTEXT\n", text: "hello" })
  assert.equal(plain.copied, null)
  assert.deepEqual(plain.log, ["wl-paste t=2 --list-types", "hyprctl dispatch o.universal_paste"])
})

test("paste-plain re-copies rich content as text/plain without lending wl-copy the caller's pipes", (t) => {
  const r = pasteRun(t, { types: "text/html\ntext/plain;charset=utf-8\n", text: "Hello  world\n\n" })
  assert.equal(r.status, 0)
  assert.equal(r.copied, "Hello  world\n\n")
  assert.deepEqual(r.log, [
    "wl-paste t=2 --list-types",
    "wl-paste t=2 --no-newline --type text/plain;charset=utf-8",
    "wl-copy --type text/plain fd1=/dev/null fd2=/dev/null",
    "hyprctl dispatch o.universal_paste"
  ])
})

test("paste-plain falls back when hyprctl reports a failed dispatch with exit 0", (t) => {
  const send = (mods, state) => `hyprctl dispatch hl.dsp.send_key_state({ mods = "${mods}", key = "V", state = "${state}" })`
  const types = "text/plain\n"
  const gui = pasteRun(t, { types, universal: ["Invalid dispatcher", 0], active: '{"class":"firefox","tags":[]}' })
  assert.deepEqual(gui.log.slice(1), ["hyprctl dispatch o.universal_paste", "hyprctl activewindow -j", send("CTRL", "down"), send("CTRL", "up")])
  for (const active of ['{"class":"anything","tags":["terminal*"]}', '{"class":"com.mitchellh.ghostty"}']) {
    const term = pasteRun(t, { types, universal: ["error: no such function", 7], active })
    assert.deepEqual(term.log.slice(3), [send("CTRL SHIFT", "down"), send("CTRL SHIFT", "up")], active)
  }
  const last = pasteRun(t, { types, universal: ["Invalid dispatcher", 0], keys: "Invalid dispatcher", active: '{"class":"kitty"}' })
  assert.equal(last.log.at(-1), "wtype -M ctrl -M shift -k v -m shift -m ctrl")
  assert.equal(pasteRun(t, { types, universal: ["ok", 0] }).log.length, 2, "a good dispatch pastes once")
})

test("paste-plain cannot re-enter itself when its own paste chord is its hotkey", (t) => {
  const failed = { types: "text/plain\n", universal: ["Invalid dispatcher", 0], keys: "Invalid dispatcher", active: '{"class":"kitty"}' }
  const loop = pasteRun(t, { ...failed, retrigger: true })
  assert.equal(loop.status, 0)
  assert.equal(loop.depth, 1, "the keystroke re-triggered the script once")
  assert.deepEqual(loop.log.filter((l) => l.startsWith("wtype")), ["wtype -M ctrl -M shift -k v -m shift -m ctrl"], "the re-entered run sends no second keystroke")
  assert.deepEqual(loop.log.filter((l) => l.includes("--list-types")), ["wl-paste t=2 --list-types"], "the re-entered run exits before it reads the clipboard")

  const cool = pasteRun(t, { types: "text/plain\n", probeCooldown: true })
  assert.deepEqual(cool.log.slice(-2), ["hyprctl dispatch o.universal_paste", "cooldown locked"], "the lock is held through the 150 ms cooldown")
  // One lock per user: in the /tmp fallback another user's file is never opened.
  assert.deepEqual(cool.locks, ["omacast-paste-plain-" + process.getuid() + ".lock"])
  const src = fs.readFileSync(path.join(root, "bin", "omacast-paste-plain"), "utf8")
  assert.ok(src.includes('lock="${XDG_RUNTIME_DIR:-/tmp}/omacast-paste-plain-${UID:-$(id -u)}.lock"'), "lock path carries the uid")
  assert.equal(src.trimEnd().split("\n").pop(), "sleep 0.15", "150 ms cooldown")
})

function hotkeyService(t) {
  const qml = fs.readFileSync(path.join(root, "custom", "HotkeyService.qml"), "utf8")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-hotkeys-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, "hyprctl"), '#!/bin/bash\necho "$*" >>"$R"\n', { mode: 0o755 })
  const service = { targetPath: path.join(dir, "hypr", "omacast-hotkeys.lua"), store: { loaded: true }, updatePreview: () => "-- Managed by Omakast Settings. new\n" }
  const syncProc = { running: false }
  const settleTimer = { running: false, restarts: 0, restart() { this.running = true; this.restarts++ } }
  const ctx = vm.createContext({ service, syncProc, settleTimer })
  for (const name of ["_startWrite", "syncAndReload", "_maybeInitialSync", "_settledSync"]) {
    const start = qml.indexOf("  function " + name + "(")
    assert.ok(start >= 0, name)
    vm.runInContext(qml.slice(start, qml.indexOf("\n  }", start) + 4), ctx)
    service[name] = ctx[name]
  }
  const reloads = path.join(dir, "reloads")
  return {
    service, syncProc, settleTimer, target: service.targetPath,
    // Runs the command the service just started, the way Process would.
    run() {
      const [cmd, ...args] = syncProc.command
      const r = spawnSync(cmd, args, {
        input: syncProc.pendingText, encoding: "utf8",
        env: { PATH: dir + ":" + process.env.PATH, HYPRLAND_INSTANCE_SIGNATURE: "test", R: reloads }
      })
      assert.equal(r.status, 0, r.stderr)
      syncProc.running = false
      const n = fs.existsSync(reloads) ? fs.readFileSync(reloads, "utf8").split("\n").filter(Boolean).length : 0
      fs.rmSync(reloads, { force: true })
      return n
    }
  }
}

test("startup sync updates a stale managed hotkeys file and leaves a hand-written one alone", (t) => {
  const h = hotkeyService(t)
  const fresh = "-- Managed by Omakast Settings. new\n"
  h.service._maybeInitialSync()
  h.service._maybeInitialSync()
  assert.equal(h.settleTimer.restarts, 1, "the write waits for the candidates to settle")
  assert.equal(h.syncProc.running, false)

  h.service._settledSync()
  assert.equal(h.run(), 1, "a missing file is created and loaded")
  assert.equal(fs.readFileSync(h.target, "utf8"), fresh)

  const inode = fs.statSync(h.target).ino
  h.service._settledSync()
  assert.equal(h.run(), 0, "an unchanged file is neither rewritten nor reloaded")
  assert.equal(fs.statSync(h.target).ino, inode)

  // An upgrade that turns Quit Protection on renders new Lua for an old managed file.
  fs.writeFileSync(h.target, "-- Managed by Omakast Settings. Edit in Omakast Settings or here cleanly.\nold()\n")
  h.service._settledSync()
  assert.equal(h.run(), 1)
  assert.equal(fs.readFileSync(h.target, "utf8"), fresh)

  const own = "-- my own bindings\n-- Managed by Omakast Settings. new\n"
  fs.writeFileSync(h.target, own)
  h.service._settledSync()
  assert.equal(h.run(), 0)
  assert.equal(fs.readFileSync(h.target, "utf8"), own)
  assert.deepEqual(fs.readdirSync(path.dirname(h.target)), ["omacast-hotkeys.lua"], "no temp file is left behind")

  // A guarded write that queues behind a running one stays guarded.
  h.syncProc.running = true
  h.service._settledSync()
  assert.equal(h.service._pendingGuarded, true)
  h.service.syncAndReload()
  assert.equal(h.service._pendingGuarded, false, "an explicit save still overwrites")
  h.syncProc.running = false
  h.service.syncAndReload()
  assert.equal(h.run(), 1)
  assert.equal(fs.readFileSync(h.target, "utf8"), fresh)
})
