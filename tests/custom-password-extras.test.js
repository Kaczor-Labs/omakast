const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const vm = require("node:vm")
const { spawnSync } = require("node:child_process")

const root = path.join(__dirname, "..")
const PG = require("../custom/PasswordGenerator.js")
const Extras = require("../custom/OmarchyExtras.js")
const WM = require("../custom/WindowManagement.js")

const pgSrc = fs.readFileSync(path.join(root, "custom/PasswordGenerator.js"), "utf8")
const extrasSrc = fs.readFileSync(path.join(root, "custom/OmarchyExtras.js"), "utf8")
const wmQml = fs.readFileSync(path.join(root, "custom/WindowManager.qml"), "utf8")
const watcherSrc = fs.readFileSync(path.join(root, "services/ClipboardWatcher.qml"), "utf8")
const helper = path.join(root, "bin/omacast-copy-secret")

const fresh = () => crypto.randomBytes(PG.ENTROPY_BYTES)
const byId = (list) => Object.fromEntries(list.map((r) => [r.id, r]))

// ------------------------------------------------------- password generator

test("PasswordGenerator runs in a clean VM context without Node or Qt globals", () => {
  const ctx = vm.createContext({})
  vm.runInContext(pgSrc, ctx)
  assert.equal(ctx.PRESETS.length, 6)
  const out = vm.runInContext("generateAll", ctx)(Array.from(fresh()))
  assert.equal(out.length, 6)
})

test("generation never touches Math.random", (t) => {
  assert.doesNotMatch(pgSrc, /Math\s*\.\s*random|Date\.now|new Date/)
  t.mock.method(Math, "random", () => { throw new Error("Math.random was called") })
  for (let i = 0; i < 20; i++) PG.generateAll(fresh())
  PG.rows(fresh())
})

test("generation refuses missing, short or non-byte entropy instead of falling back", () => {
  assert.throws(() => PG.generateAll(), /CSPRNG bytes/)
  assert.throws(() => PG.generateAll(null), /CSPRNG bytes/)
  assert.throws(() => PG.generateAll("abcdef"), /CSPRNG bytes/)
  assert.throws(() => PG.generate("uuid", new Uint8Array(15)), /ran out of CSPRNG bytes/)
  assert.throws(() => PG.generate("pin", [1, 2, 3]), /ran out of CSPRNG bytes/)
  assert.throws(() => PG.generate("pin", [1, 2, 256, 4, 5, 6]), /non-byte/)
  assert.throws(() => PG.generate("pin", [1, 2, 0.5, 4, 5, 6]), /non-byte/)
  assert.throws(() => PG.generate("pin", ["1", "2", "3", "4", "5", "6"]), /non-byte/)
  // A stuck source (all zeros) can never satisfy the character classes.
  assert.throws(() => PG.generate("strong", new Uint8Array(PG.ENTROPY_BYTES)), /ran out of CSPRNG bytes/)
  assert.throws(() => PG.generate("nope", fresh()), /Unknown password preset/)
})

test("index sampling is unbiased: out-of-range bytes are rejected, not folded", () => {
  const all = Array.from({ length: 256 }, (_, i) => i)
  const r = PG.reader(all)
  const hits = new Array(10).fill(0)
  for (let i = 0; i < 250; i++) hits[r.below(10)]++
  assert.deepEqual(hits, new Array(10).fill(25))
  assert.throws(() => r.below(10), /ran out of CSPRNG bytes/)

  // 250..255 would fold onto 0..5 with a plain modulo.
  assert.equal(PG.generate("pin", [250, 255, 1, 251, 2, 3, 252, 4, 5, 6]).value, "123456")
  // Two bytes per pick above 256 choices; 65535 is past the last full bucket of 1000.
  const wide = PG.reader([255, 255, 0x03, 0xe9])
  assert.equal(wide.below(1000), 1)
  assert.throws(() => PG.reader([1]).below(0), /range/)
  assert.throws(() => PG.reader([1]).below(65537), /range/)
})

test("presets keep their length and character-set guarantees", () => {
  const ambiguous = /[Il1O0o|`'";:,.]/
  for (let i = 0; i < 300; i++) {
    const out = byId(PG.generateAll(fresh()))
    assert.match(out.strong.value, /^[A-Za-z0-9!@#$%^&*()\-_=+[\]{}?]{20}$/)
    assert.doesNotMatch(out.strong.value, ambiguous)
    assert.match(out.long.value, /^[A-Za-z0-9!@#$%^&*()\-_=+[\]{};:,.?]{32}$/)
    for (const id of ["strong", "long"]) {
      for (const cls of [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/]) assert.match(out[id].value, cls, id)
    }
    assert.match(out.pin.value, /^[0-9]{6}$/)
    assert.match(out.alphanumeric.value, /^[A-Za-z0-9]{16}$/)
    for (const cls of [/[A-Z]/, /[a-z]/, /[0-9]/]) assert.match(out.alphanumeric.value, cls)
    assert.match(out.uuid.value, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.match(out.passphrase.value, /^([A-Z][a-z]{3,5}-){4}[0-9]$/)
    for (const word of out.passphrase.value.split("-").slice(0, 4)) assert.ok(PG.WORDS.includes(word.toLowerCase()), word)
  }
})

test("the preset list is the documented one, in order", () => {
  assert.deepEqual(PG.PRESETS.map((p) => [p.id, PG.presetLabel(p)]), [
    ["strong", "Strong Password (20 chars)"],
    ["long", "Long Password (32 chars)"],
    ["passphrase", "Memorable Passphrase (4 words)"],
    ["pin", "PIN (6 digits)"],
    ["alphanumeric", "Alphanumeric (16 chars)"],
    ["uuid", "UUID v4"]
  ])
})

test("the word list is 1024 unique short lowercase words", () => {
  assert.equal(PG.WORDS.length, 1024)
  assert.equal(new Set(PG.WORDS).size, 1024)
  for (const w of PG.WORDS) assert.match(w, /^[a-z]{4,6}$/)
})

test("UUID v4 sets the version and variant bits and nothing else", () => {
  assert.equal(PG.generate("uuid", new Uint8Array(16).fill(0xff)).value, "ffffffff-ffff-4fff-bfff-ffffffffffff")
  assert.equal(PG.generate("uuid", new Uint8Array(16)).value, "00000000-0000-4000-8000-000000000000")
})

test("every regenerate gives different values and uses each byte once", () => {
  const seen = new Set()
  for (let i = 0; i < 200; i++) for (const r of PG.generateAll(fresh())) if (r.id !== "pin") seen.add(r.value)
  assert.equal(seen.size, 200 * 5)
  // One buffer feeds all rows: the two character passwords must not mirror each other.
  const out = byId(PG.generateAll(fresh()))
  assert.notEqual(out.long.value.slice(0, 16), out.strong.value.slice(0, 16))
  const bytes = fresh()
  assert.deepEqual(PG.generateAll(bytes), PG.generateAll(bytes))
})

test("entropy counts the real search space and labels strength from it", () => {
  const out = byId(PG.generateAll(fresh()))
  const log2 = Math.log2
  assert.equal(out.pin.entropyBits, Math.floor(6 * log2(10)))
  assert.equal(out.uuid.entropyBits, 122)
  assert.equal(out.passphrase.entropyBits, Math.floor(4 * log2(1024) + log2(10)))
  // Requiring every class removes a few candidates: below the naive figure, never above.
  assert.ok(PG.entropyOf("strong") < 20 * log2(75) && PG.entropyOf("strong") > 20 * log2(75) - 1)
  assert.ok(PG.entropyOf("long") < 32 * log2(85) && PG.entropyOf("long") > 32 * log2(85) - 1)
  assert.ok(PG.entropyOf("alphanumeric") < 16 * log2(62) && PG.entropyOf("alphanumeric") > 16 * log2(62) - 1)
  // Exact for a case small enough to count: 2 chars from {a, 1}, both classes required -> "a1", "1a".
  assert.equal(PG.charsEntropy([1, 1], 2), 1)

  assert.deepEqual([0, 39.9, 40, 63.9, 64, 99.9, 100, 256].map(PG.strength),
    ["Weak", "Weak", "Fair", "Fair", "Strong", "Strong", "Very Strong", "Very Strong"])
  assert.equal(PG.badge(128), "128-bit · Very Strong")
  assert.equal(out.strong.badge, "124-bit · Very Strong")
  assert.equal(out.long.badge, "205-bit · Very Strong")
  assert.equal(out.alphanumeric.badge, "95-bit · Strong")
  assert.equal(out.passphrase.badge, "43-bit · Fair")
  assert.equal(out.pin.badge, "19-bit · Weak")
  assert.equal(out.uuid.badge, "122-bit · Very Strong")
})

test("overrides are clamped to safe ranges", () => {
  assert.equal(PG.generate("strong", fresh(), { length: 64 }).value.length, 64)
  assert.equal(PG.generate("strong", fresh(), { length: 1 }).value.length, 8)
  assert.equal(PG.generate("strong", fresh(), { length: 9999 }).value.length, 128)
  assert.equal(PG.generate("pin", fresh(), { length: 4 }).value.length, 4)
  assert.equal(PG.generate("pin", fresh(), { length: "x" }).value.length, 6)
  assert.equal(PG.generate("passphrase", fresh(), { words: 6 }).value.split("-").length, 7)
  assert.equal(PG.generate("passphrase", fresh(), { words: 1 }).value.split("-").length, 4)
  const plain = Array.from({ length: 50 }, () => PG.generate("strong", fresh(), { unambiguous: false }))
  assert.ok(plain.some((p) => /[Il1O0o;:,.]/.test(p.value)))
  assert.ok(plain[0].entropyBits > PG.entropyOf("strong"))
  assert.equal(PG.entropyOf("strong", { unambiguous: false, length: 32 }), PG.entropyOf("long"))
})

test("view rows show the value, the preset and the strength badge", () => {
  const rows = PG.rows(fresh())
  assert.deepEqual(rows.map((r) => r.id), ["password:strong", "password:long", "password:passphrase", "password:pin", "password:alphanumeric", "password:uuid"])
  const strong = rows[0]
  assert.equal(strong.kind, "password")
  assert.equal(strong.title, strong.value)
  assert.equal(strong.title.length, 20)
  assert.equal(strong.subtitle, "Strong Password (20 chars) · 124-bit")
  assert.equal(strong.typeLabel, "Very Strong")
  assert.equal(strong.accessory, "124-bit · Very Strong")
  assert.deepEqual(strong.rootSearch, { when: "never" })
  // The value is copied over stdin; a row must not carry it in a ready-made command line.
  assert.equal(strong.run, undefined)
  assert.deepEqual(PG.actionsFor(strong).map((a) => [a.id, a.shortcut]), [["copy-secret", "↵"], ["regenerate", "Ctrl R"]])
  assert.equal(PG.COPY_HELPER, "omacast-copy-secret")
})

test("the entropy command reads the OS CSPRNG and round-trips through bytesFromHex", () => {
  const argv = PG.entropyArgv()
  assert.deepEqual(argv, ["od", "-An", "-v", "-tx1", "-N", String(PG.ENTROPY_BYTES), "/dev/urandom"])
  const r = spawnSync(argv[0], argv.slice(1), { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  const bytes = PG.bytesFromHex(r.stdout)
  assert.equal(bytes.length, PG.ENTROPY_BYTES)
  assert.equal(PG.rows(bytes).length, 6)

  assert.deepEqual(PG.bytesFromHex(" 00 ff\n 7f 80\n"), [0, 255, 127, 128])
  for (const bad of ["", "   ", "0", "zz", "00 f", "*", null, undefined]) assert.throws(() => PG.bytesFromHex(bad), /CSPRNG bytes/, String(bad))
})

// ---------------------------------------------------------- secret copying

// Stub wl-copy/wl-paste come first in PATH and WAYLAND_DISPLAY is unset, so
// the real clipboard is never read or written. The stubs model wl-clipboard
// 2.3: --sensitive adds x-kde-passwordManagerHint to the offered types.
function sandbox(t, opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-secret-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bin = path.join(dir, "bin")
  fs.mkdirSync(bin)
  fs.mkdirSync(path.join(dir, "clip"))
  fs.writeFileSync(path.join(bin, "wl-copy"), `#!/bin/bash
printf 'wl-copy' >>"$LOG"; printf ' [%s]' "$@" >>"$LOG"; echo >>"$LOG"
printf 'fds %s %s\\n' "$(readlink /proc/$$/fd/1)" "$(readlink /proc/$$/fd/2)" >>"$LOG"
types=text/plain
for a in "$@"; do
  case $a in
    --sensitive) [[ \${WL_COPY_OLD:-} ]] && { echo "wl-copy: unrecognized option '--sensitive'" >&2; exit 1; }
      types+=$'\\n'x-kde-passwordManagerHint ;;
  esac
done
cat >"$LOG.clipboard"
printf '%s\\n' "$types" >"$LOG.types"
exit "\${WL_COPY_RC:-0}"
`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, "wl-paste"), `#!/bin/bash
[[ $1 == --list-types ]] && { cat "$LOG.types" 2>/dev/null; exit 0; }
cat "$LOG.clipboard"
`, { mode: 0o755 })
  const log = path.join(dir, "log")
  const env = Object.assign({ PATH: bin + ":/usr/bin:/bin", LOG: log, XDG_RUNTIME_DIR: dir, HOME: dir }, opts)
  const which = spawnSync("bash", ["-c", "command -v wl-copy wl-paste"], { env, encoding: "utf8" })
  assert.deepEqual(which.stdout.trim().split("\n"), [path.join(bin, "wl-copy"), path.join(bin, "wl-paste")])
  return {
    dir, env,
    run: (args, input) => spawnSync(helper, args, { env, input: input === undefined ? "" : input, encoding: "utf8" }),
    calls: () => fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : [],
    clipboard: () => fs.existsSync(log + ".clipboard") ? fs.readFileSync(log + ".clipboard", "utf8") : null,
    capture: (state, input) => {
      const script = /readonly property string captureScript: '\n([\s\S]*?)\n'\n/.exec(watcherSrc)[1].replace(/\\'/g, "'")
      return spawnSync("bash", ["-c", script, "omacast-clipboard", path.join(dir, "clip")],
        { env: Object.assign({}, env, { CLIPBOARD_STATE: state }), input: input, encoding: "utf8" })
    }
  }
}

test("copy helper is executable and has no secret-bearing options", () => {
  assert.ok(fs.statSync(helper).mode & 0o111)
  const src = fs.readFileSync(helper, "utf8")
  assert.doesNotMatch(src, /\$1|\$@|\$\*|\becho\b[^\n]*\$secret|wl-copy[^\n]*"\$secret"/)
})

test("copy helper sends stdin to wl-copy --sensitive byte for byte, never through argv", (t) => {
  const s = sandbox(t)
  const secret = "pä$$ `w0rd` \"q\" 'x' \\ $(id)\n two\n\n"
  const r = s.run([], secret)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, "")
  assert.equal(s.clipboard(), secret)
  assert.deepEqual(s.calls(), ["wl-copy [--sensitive] [--type] [text/plain]", "fds /dev/null /dev/null"])
})

test("copy helper refuses arguments, so a secret cannot be passed in argv", (t) => {
  const s = sandbox(t)
  for (const args of [["hunter2"], ["--", "hunter2"], ["--type", "text/html"], [""]]) {
    const r = s.run(args, "stdin-secret")
    assert.equal(r.status, 2, JSON.stringify(args))
    assert.match(r.stderr, /usage: omacast-copy-secret/)
    assert.doesNotMatch(r.stderr, /hunter2/)
  }
  assert.deepEqual(s.calls(), [])
  assert.equal(s.clipboard(), null)
})

test("copy helper leaves the clipboard alone when stdin is empty", (t) => {
  const s = sandbox(t)
  assert.equal(s.run([], "").status, 2)
  assert.deepEqual(s.calls(), [])
})

test("copy helper fails closed when wl-copy cannot mark the copy sensitive", (t) => {
  const old = sandbox(t, { WL_COPY_OLD: "1" })
  assert.notEqual(old.run([], "secret").status, 0)
  assert.equal(old.clipboard(), null)
  assert.deepEqual(old.calls().filter((l) => l.startsWith("wl-copy")), ["wl-copy [--sensitive] [--type] [text/plain]"])
  const failing = sandbox(t, { WL_COPY_RC: "1" })
  assert.equal(failing.run([], "secret").status, 1)
})

test("Clipboard History skips a helper copy, by state and by MIME type", (t) => {
  const s = sandbox(t)
  assert.equal(s.run([], "generated-secret").status, 0)
  // wl-paste --watch reports the hint as CLIPBOARD_STATE=sensitive...
  assert.equal(s.capture("sensitive", "generated-secret").stdout, '{"type":"disarm"}\n')
  // ...and the watcher also checks the offered types itself.
  assert.equal(s.capture("data", "generated-secret").stdout, '{"type":"disarm"}\n')
  assert.deepEqual(fs.readdirSync(path.join(s.dir, "clip")), [])

  // Control: the same text copied without the hint is recorded.
  const plain = spawnSync("wl-copy", ["--type", "text/plain"], { env: s.env, input: "generated-secret" })
  assert.equal(plain.status, 0)
  const recorded = JSON.parse(s.capture("data", "generated-secret").stdout)
  assert.equal(recorded.type, "text")
  assert.equal(recorded.text, "generated-secret")
})

// --------------------------------------------------------- omarchy extras

const EXPECTED = [
  ["builtin:mic-mute", "Toggle Microphone Mute", "Audio", "omarchy-audio-input-mute", ["mic", "microphone", "mute", "unmute", "audio", "input"]],
  ["builtin:audio-output-switch", "Switch Audio Output", "Audio", "omarchy-audio-output-switch", ["audio", "output", "speaker", "headphones", "airpods", "sink"]],
  ["builtin:capture-screenshot", "Take Screenshot", "Capture", "omarchy-capture-screenshot", ["screenshot", "omasnap", "capture", "snap", "region"]],
  ["builtin:capture-screenrecord", "Toggle Screen Recording", "Capture", "omarchy-capture-screenrecording", ["record", "screen", "video", "screenrecording", "capture"]],
  ["builtin:capture-color", "Pick Color", "Capture", "pkill hyprpicker || hyprpicker -a", ["color", "picker", "hex", "eyedropper", "hyprpicker"]],
  ["builtin:capture-ocr", "Extract Text (OCR)", "Capture", "omarchy-capture-text", ["ocr", "text", "extract", "screenshot", "scan"]],
  ["builtin:capture-qr", "Scan QR Code", "Capture", "omarchy-capture-qr", ["qr", "barcode", "scan", "decode"]],
  ["builtin:generate-password", "Generate Password", "Security", "", ["password", "passphrase", "secret", "uuid", "pin", "generate"]]
]

test("OmarchyExtras runs in a clean VM context without Node or Qt globals", () => {
  const ctx = vm.createContext({})
  vm.runInContext(extrasSrc, ctx)
  assert.equal(vm.runInContext("commands()", ctx).length, 8)
})

test("the command pack is the documented one and delegates to Omarchy's own commands", () => {
  const list = Extras.commands()
  assert.deepEqual(list.map((c) => [c.id, c.title, c.subtitle, c.run.command || "", c.keywords]), EXPECTED)
  for (const c of list) {
    assert.equal(c.type, "command")
    assert.equal(c.kind, "extra")
    assert.equal(c.typeLabel, "Command")
    assert.deepEqual(c.rootSearch, { when: "always" })
    assert.equal(Array.from(c.glyph).length, 1, c.id)
    assert.ok(c.glyph.codePointAt(0) >= 0xe000, c.id)
    assert.ok(Extras.FEATURE_KEYS.includes(c.featureKey), c.id)
    // A kind starting with "omarchy-" would fall under the Omarchy menu switch.
    assert.doesNotMatch(c.kind, /^omarchy-/)
  }
  assert.deepEqual(byId(list)["builtin:generate-password"].run, { kind: "view", view: "password-generator" })
  assert.deepEqual(byId(list)["builtin:mic-mute"].run, { kind: "shell", command: "omarchy-audio-input-mute" })
})

test("every delegated command exists on an Omarchy machine", { skip: !fs.existsSync("/usr/share/omarchy/bin") && "Omarchy is not installed" }, () => {
  for (const c of Extras.commands()) {
    if (!c.run.command) continue
    for (const word of c.run.command.split(/\s*\|\|\s*/).map((part) => part.split(" ")[0])) {
      if (word === "pkill" || word === "hyprpicker") continue
      assert.ok(fs.existsSync("/usr/share/omarchy/bin/" + word), word)
    }
  }
})

test("commands() returns fresh copies", () => {
  const first = Extras.commands()
  first[0].keywords.push("mutated")
  first[0].run.command = "rm"
  assert.deepEqual(Extras.commands()[0].keywords, EXPECTED[0][4])
  assert.equal(Extras.commands()[0].run.command, "omarchy-audio-input-mute")
})

test("feature switches gate their commands; unknown or missing switches leave them on", () => {
  assert.deepEqual(Extras.FEATURE_KEYS, ["micMute", "audioOutputSwitch", "captureSuite", "passwordGenerator"])
  assert.deepEqual(Extras.FEATURE_DEFAULTS, { micMute: true, audioOutputSwitch: true, captureSuite: true, passwordGenerator: true })
  assert.deepEqual(Object.keys(Extras.FEATURE_LABELS), Extras.FEATURE_KEYS)
  const ids = (features) => Extras.commands(features).map((c) => c.id)
  const all = EXPECTED.map((e) => e[0])
  for (const none of [undefined, null, {}, [], "x", { other: false }]) assert.deepEqual(ids(none), all)
  assert.deepEqual(ids({ micMute: false }), all.filter((id) => id !== "builtin:mic-mute"))
  assert.deepEqual(ids({ audioOutputSwitch: false }), all.filter((id) => id !== "builtin:audio-output-switch"))
  assert.deepEqual(ids({ captureSuite: false }), all.filter((id) => !id.startsWith("builtin:capture-")))
  assert.deepEqual(ids({ passwordGenerator: false }), all.filter((id) => id !== "builtin:generate-password"))
  assert.deepEqual(ids({ micMute: false, audioOutputSwitch: false, captureSuite: false, passwordGenerator: false }), [])

  const mic = Extras.commandById("builtin:mic-mute")
  assert.equal(Extras.isEnabled(mic, { micMute: false }), false)
  assert.equal(Extras.isEnabled(mic, { micMute: true }), true)
  assert.equal(Extras.isEnabled(mic, null), true)
  assert.equal(Extras.isEnabled({ id: "builtin:clipboard-history" }, { micMute: false }), true)
})

test("commandById finds pack commands only", () => {
  assert.equal(Extras.commandById("builtin:capture-qr").title, "Scan QR Code")
  for (const id of ["builtin:clipboard-history", "capture-qr", "", null, undefined, "constructor", "__proto__"]) assert.equal(Extras.commandById(id), null)
  assert.equal(Extras.isExtra("builtin:capture-qr"), true)
  assert.equal(Extras.isExtra("toString"), false)
})

test("hotkey specs name the two global shortcuts and their gates", () => {
  assert.deepEqual(Extras.hotkeySpecs(), [
    { id: "omacast:mic-mute", title: "Omakast Toggle Microphone Mute", commandId: "builtin:mic-mute", featureKey: "micMute" },
    { id: "omacast:password-generator", title: "Omakast Generate Password", commandId: "builtin:generate-password", featureKey: "passwordGenerator" }
  ])
  assert.equal(Extras.commandById("builtin:mic-mute").hotkeyId, "omacast:mic-mute")
  assert.equal(Extras.commandById("builtin:generate-password").hotkeyId, "omacast:password-generator")
  assert.equal(Extras.commandForHotkey("omacast:mic-mute").id, "builtin:mic-mute")
  assert.equal(Extras.commandForHotkey("omacast:toggle"), null)
  const CustomConfig = require("../custom/CustomConfig.js")
  for (const spec of Extras.hotkeySpecs()) assert.equal(CustomConfig.isValidCommandId(spec.id), true, spec.id)
})

// ------------------------------------------------------ window manager HUD

function qmlBlock(signature, close) {
  const start = wmQml.indexOf(signature)
  assert.ok(start >= 0, signature)
  const end = wmQml.indexOf("\n  " + close, start)
  assert.ok(end > start, signature)
  return wmQml.slice(start + signature.length, end)
}

function hud(execLog) {
  const labels = vm.runInNewContext("({" + qmlBlock("readonly property var hudLabels: ({", "})") + "})")
  const manager = { hudLabels: labels, showHud: true }
  const Quickshell = { execDetached: (argv) => execLog.push(argv) }
  const fn = (name, args) => vm.runInNewContext(
    "(function(" + args + ") {" + qmlBlock("function " + name + "(" + args + ") {", "}") + "})", { manager, Quickshell })
  manager.hudArgv = fn("hudArgv", "slug")
  manager._showHud = fn("_showHud", "slug")
  return manager
}

test("every window action has a short HUD label", () => {
  const m = hud([])
  const expected = {
    "maximize": "Maximize", "almost-maximize": "Almost Maximize", "left-half": "Left Half", "right-half": "Right Half",
    "center-half": "Center Half", "first-third": "First Third", "center-third": "Center Third", "last-third": "Last Third",
    "first-two-thirds": "First Two Thirds", "center-two-thirds": "Center Two Thirds", "last-two-thirds": "Last Two Thirds",
    "cozy": "Cozy", "mini": "Mini", "center": "Center", "toggle-float": "Toggle Floating", "toggle-fullscreen": "Toggle Fullscreen",
    "next-monitor": "Next Display", "previous-monitor": "Previous Display"
  }
  assert.deepEqual(Object.assign({}, m.hudLabels), expected)
  for (const c of WM.COMMANDS) assert.ok(m.hudLabels[c.slug], c.slug)
})

test("the HUD is one omarchy-shell call with a JSON payload and no shell", () => {
  const m = hud([])
  const argv = Array.from(m.hudArgv("left-half"))
  assert.deepEqual(argv.slice(0, 4), ["omarchy-shell", "-q", "osd", "show"])
  assert.equal(argv.length, 5)
  assert.deepEqual(JSON.parse(argv[4]), { icon: "", message: "Left Half", duration: 850 })
  assert.equal(JSON.parse(m.hudArgv("next-monitor")[4]).icon, "")
  assert.equal(JSON.parse(m.hudArgv("next-monitor")[4]).message, "Next Display")
  for (const slug of Object.keys(m.hudLabels)) {
    for (const word of m.hudArgv(slug)) assert.doesNotMatch(word, /^(ba)?sh$|^-l?c$/)
  }
  for (const slug of ["", "nope", "constructor", "__proto__", "toString", "left-half; reboot", null, undefined]) assert.equal(m.hudArgv(slug), null, String(slug))
})

test("showHud gates the HUD and defaults to on", () => {
  assert.match(wmQml, /\n  property bool showHud: true\n/)
  const log = []
  const m = hud(log)
  m._showHud("cozy")
  assert.equal(log.length, 1)
  assert.equal(JSON.parse(log[0][4]).message, "Cozy")
  m._showHud("nope")
  m.showHud = false
  m._showHud("cozy")
  assert.equal(log.length, 1)
})

test("the HUD follows a successful dispatch only, and the fast path is intact", () => {
  const handler = (id) => {
    const block = qmlBlock("    id: " + id + "\n", "}")
    const open = "onExited: function(exitCode) {"
    return block.slice(block.indexOf(open) + open.length, block.lastIndexOf("\n    }"))
  }
  const exit = (id, exitCode, outText, fallbackBatch) => {
    const shown = []
    const dispatchProc = { outText, fallbackBatch, slug: "left-half" }
    const fallbackProc = { slug: id === "fallbackProc" ? "cozy" : "", command: null, running: false }
    const manager = { _showHud: (slug) => shown.push(slug) }
    vm.runInNewContext("(function(exitCode) {" + handler(id) + "})", { dispatchProc, fallbackProc, manager })(exitCode)
    return { shown, fallbackProc }
  }
  assert.deepEqual(exit("dispatchProc", 0, "ok\nok", []).shown, ["left-half"])
  assert.deepEqual(exit("dispatchProc", 1, "", []).shown, [])
  assert.deepEqual(exit("dispatchProc", 0, "Invalid dispatcher", []).shown, [])
  const retried = exit("dispatchProc", 0, "Invalid dispatcher", ["dispatch a", "dispatch b"])
  assert.deepEqual(retried.shown, [])
  assert.equal(retried.fallbackProc.running, true)
  assert.equal(retried.fallbackProc.slug, "left-half")
  assert.deepEqual(Array.from(retried.fallbackProc.command), ["hyprctl", "--batch", "dispatch a; dispatch b"])
  assert.deepEqual(exit("fallbackProc", 0).shown, ["cozy"])
  assert.deepEqual(exit("fallbackProc", 1).shown, [])
  assert.match(wmQml, /\n    dispatchProc\.slug = slug\n/)
  assert.doesNotMatch(wmQml, /bash|"sh"|-lc/)
  for (const kept of [
    "if (manager.inProcess && Hyprland.monitors.values.length > 0) {",
    "Hyprland.refreshToplevels()",
    "Hyprland.refreshMonitors()",
    "target: manager._awaitingIpc ? (Hyprland.monitors.values[0] || null) : null",
    'dispatchProc.command = ["hyprctl", "--batch", (plan.luaBatch || []).join("; ")]'
  ]) assert.ok(wmQml.includes(kept), kept)
})
