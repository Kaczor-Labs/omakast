const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const root = path.join(__dirname, "..")
const script = path.join(root, "bin/omacast-kbd-backlight")
const CustomConfig = require("../custom/CustomConfig.js")

function makeFixture(t, initialPct) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-kbd-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const pctFile = path.join(dir, "pct")
  fs.writeFileSync(pctFile, String(initialPct) + "\n")
  const fake = path.join(dir, "brightnessctl")
  fs.writeFileSync(fake, `#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == "-m" && "$2" == "-c" && "$4" == "--list" ]]; then
  echo "input13::capslock,leds,0,0%,1"
  echo "kbd_backlight,leds,88,$(cat "${pctFile}")%,255"
  exit 0
fi
if [[ "$1" == "-m" && "$2" == "-d" ]]; then
  echo "kbd_backlight,leds,88,$(cat "${pctFile}")%,255"
  exit 0
fi
if [[ "$1" == "-q" && "$2" == "-d" && "$4" == "set" ]]; then
  val="\${5%%%}"
  printf '%s\n' "$val" > "${pctFile}"
  exit 0
fi
exit 1
`, { mode: 0o755 })
  return {
    dir,
    pctFile,
    env: { ...process.env, XDG_STATE_HOME: path.join(dir, "state"), OMACAST_BRIGHTNESSCTL_BIN: fake }
  }
}

test("kbd-backlight toggle turns off, remembers level, and restores it on second toggle", (t) => {
  const fx = makeFixture(t, 35)
  const off = spawnSync(script, ["toggle"], { env: fx.env, encoding: "utf8" })
  assert.equal(off.status, 0, off.stderr)
  assert.deepEqual(JSON.parse(off.stdout), { ok: true, percent: 0, state: "off", previous: 35 })
  assert.equal(fs.readFileSync(fx.pctFile, "utf8").trim(), "0")

  const on = spawnSync(script, ["toggle"], { env: fx.env, encoding: "utf8" })
  assert.equal(on.status, 0, on.stderr)
  assert.deepEqual(JSON.parse(on.stdout), { ok: true, percent: 35, state: "on" })
  assert.equal(fs.readFileSync(fx.pctFile, "utf8").trim(), "35")
})

test("kbd-backlight set accepts 0-100 (with optional %) and rejects invalid input", (t) => {
  const fx = makeFixture(t, 10)
  const r = spawnSync(script, ["set", "75%"], { env: fx.env, encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), { ok: true, percent: 75, state: "on" })
  assert.equal(fs.readFileSync(fx.pctFile, "utf8").trim(), "75")

  // Turning off via set 0 still lets toggle restore the remembered 75%.
  const z = spawnSync(script, ["set", "0"], { env: fx.env, encoding: "utf8" })
  assert.equal(z.status, 0, z.stderr)
  assert.equal(JSON.parse(z.stdout).state, "off")
  const restored = spawnSync(script, ["toggle"], { env: fx.env, encoding: "utf8" })
  assert.equal(restored.status, 0, restored.stderr)
  assert.equal(JSON.parse(restored.stdout).percent, 75)

  for (const bad of ["101", "-5", "abc", ""]) {
    const err = spawnSync(script, ["set", bad], { env: fx.env, encoding: "utf8" })
    assert.equal(err.status, 2)
    assert.equal(JSON.parse(err.stdout).ok, false)
  }
})

test("kbd-backlight built-in commands are registered in CustomConfig", () => {
  const ids = CustomConfig.KBD_BACKLIGHT_BUILTINS.map((c) => c.id)
  assert.deepEqual(ids, ["builtin:kbd-backlight-toggle", "builtin:kbd-backlight-set"])
  const setCmd = CustomConfig.KBD_BACKLIGHT_BUILTINS[1]
  assert.equal(setCmd.arguments.length, 1)
  assert.equal(setCmd.arguments[0].name, "percent")
})
