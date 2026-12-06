const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const vm = require("node:vm")
const { spawn, spawnSync } = require("node:child_process")

const root = path.join(__dirname, "..")
const vectors = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/tailnet-vectors.json"), "utf8"))
const Tailnet = require("../custom/Tailnet.js")
const CustomConfig = require("../custom/CustomConfig.js")
const workerPath = path.join(root, "custom/tailnet-worker.mjs")

function makeTemp(t, prefix = "omacast-tailnet-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeExec(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 })
  return filePath
}

function runWorker(subcmd, stdinObj, envExtra = {}) {
  const r = spawnSync(process.execPath, [workerPath, subcmd], {
    input: stdinObj === undefined ? "" : (typeof stdinObj === "string" ? stdinObj : JSON.stringify(stdinObj)),
    encoding: "utf8",
    timeout: 8000,
    env: { ...process.env, OMACAST_NO_NOTIFY: "1", ...envExtra }
  })
  return r
}

// ------------------------------------------------------------------ Model / Vectors

test("Tailnet.js runs in a clean ES5/QML context without Node or Qt globals", () => {
  const src = fs.readFileSync(path.join(root, "custom/Tailnet.js"), "utf8")
  const ctx = vm.createContext({})
  vm.runInContext(src, ctx)
  assert.equal(ctx.sanitizeFileName(".env"), "_env")
  assert.equal(ctx.targetAddress("192.0.2.1"), "192.0.2.1:")
})

test("shared vectors: peer filtering, sorting, and relayed detection", () => {
  const parsed = Tailnet.parseStatus(JSON.stringify(vectors.peerStatus.statusJson))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.isRunning, true)
  assert.deepEqual(
    parsed.peers.map((p) => ({ id: p.id, name: p.name, os: p.os, address: p.address, isRelayed: p.isRelayed })),
    vectors.peerStatus.expected
  )
  const stopped = Tailnet.parseStatus(JSON.stringify({ BackendState: "Stopped", Self: { UserID: 1 }, Peer: {} }))
  assert.equal(stopped.ok, true)
  assert.equal(stopped.isRunning, false)
})

test("shared vectors: filename sanitization, UTF-8 byte cap, and collision names", () => {
  for (const v of vectors.fileNames) {
    assert.equal(Tailnet.sanitizeFileName(v.input), v.expected, JSON.stringify(v.input))
  }
  const longStem = "a".repeat(260) + ".pdf"
  const cut = Tailnet.sanitizeFileName(longStem)
  assert.ok(Buffer.byteLength(cut, "utf8") <= 255)
  assert.ok(cut.endsWith(".pdf"))

  const multiByte = "\u0142".repeat(150) + ".txt"
  const cutMb = Tailnet.sanitizeFileName(multiByte)
  assert.ok(Buffer.byteLength(cutMb, "utf8") <= 255)
  assert.ok(cutMb.endsWith(".txt"))

  for (const v of vectors.collisionNames) {
    assert.equal(Tailnet.collisionName(v.name, v.index), v.expected)
  }
  const longCollision = Tailnet.collisionName("x".repeat(251) + ".pdf", 2)
  assert.ok(Buffer.byteLength(longCollision, "utf8") <= 255)
  assert.ok(longCollision.endsWith(" (2).pdf"))
})

test("shared vectors: argument builders and address validation", () => {
  for (const v of vectors.arguments.targetValid) {
    assert.equal(Tailnet.targetAddress(v.address), v.expected)
  }
  for (const bad of vectors.arguments.targetInvalid) {
    assert.equal(Tailnet.targetAddress(bad), null, bad)
  }
  assert.deepEqual(
    Tailnet.sendArgv(vectors.arguments.send.name, vectors.arguments.send.address),
    vectors.arguments.send.expected
  )
  assert.deepEqual(
    Tailnet.sendArgv(vectors.arguments.sendIpv6.name, vectors.arguments.sendIpv6.address),
    vectors.arguments.sendIpv6.expected
  )
  assert.equal(Tailnet.sendArgv("a.txt", "bad;ip"), null)
  assert.deepEqual(
    Tailnet.folderArchiveArgv(vectors.arguments.folderArchive.parent, vectors.arguments.folderArchive.folder),
    vectors.arguments.folderArchive.expected
  )
  assert.deepEqual(
    Tailnet.waiterArgv(vectors.arguments.waiter.socket, vectors.arguments.waiter.waitSec),
    vectors.arguments.waiter.expected
  )
  assert.deepEqual(
    Tailnet.moverArgv(vectors.arguments.mover.stageDir),
    vectors.arguments.mover.expected
  )
  assert.deepEqual(
    Tailnet.r1WaiterArgv(vectors.arguments.r1Waiter.stageDir),
    vectors.arguments.r1Waiter.expected
  )
})

test("shared vectors: waiter outcome classification and staged recovery table", () => {
  for (const v of vectors.waiterOutcomes) {
    const res = Tailnet.parseWaiterOutput(v.stdout, v.exitCode)
    assert.equal(res.action, v.expectedAction, `${v.exitCode}:${v.stdout}`)
    assert.equal(res.files.length, v.expectedCount)
  }
  const rec = Tailnet.classifyStagedRecovery(
    vectors.recovery.staged,
    vectors.recovery.inbox,
    vectors.recovery.manifest
  )
  const map = Object.fromEntries(rec.map((r) => [r.name, r.action]))
  assert.deepEqual(map, vectors.recovery.expected)

  const wrote = Tailnet.parseVerboseWroteLines("wrote report.pdf (1234 bytes)\nwrote a b.txt (5 bytes)\n")
  assert.deepEqual(wrote, { "report.pdf": 1234, "a b.txt": 5 })
})

test("shared vectors: text/uri-list parsing and switches default off", () => {
  for (const v of vectors.uriList) {
    assert.deepEqual(Tailnet.parseUriList(v.input), v.expected)
  }
  assert.equal(CustomConfig.DEFAULTS.features.tailnetSend, false)
  assert.equal(CustomConfig.DEFAULTS.features.tailnetReceive, false)
  assert.equal(CustomConfig.normalize(null).features.tailnetSend, false)
  assert.equal(CustomConfig.normalize(null).features.tailnetReceive, false)

  const sendCmd = Tailnet.BUILTINS.find((c) => c.id === "builtin:tailnet-send-clipboard")
  const revealCmd = Tailnet.BUILTINS.find((c) => c.id === "builtin:tailnet-reveal-last-received")
  assert.equal(CustomConfig.isCandidateEnabled(sendCmd, { tailnetSend: false, tailnetReceive: true }), false)
  assert.equal(CustomConfig.isCandidateEnabled(sendCmd, { tailnetSend: true, tailnetReceive: false }), true)
  assert.equal(CustomConfig.isCandidateEnabled(revealCmd, { tailnetSend: true, tailnetReceive: false }), false)
  assert.equal(CustomConfig.isCandidateEnabled(revealCmd, { tailnetSend: false, tailnetReceive: true }), true)
  assert.deepEqual(CustomConfig.TAILNET_BUILTINS, Tailnet.BUILTINS)
  const bridgeSrc = fs.readFileSync(path.join(root, "custom/Bridge.qml"), "utf8")
  assert.match(bridgeSrc, /id:\s*tailnetLoader[\s\S]*TailnetService\.qml/)
  const launcherSrc = fs.readFileSync(path.join(root, "Launcher.qml"), "utf8")
  assert.match(launcherSrc, /TailnetPill\.qml/)
})

// ------------------------------------------------------------------ Worker E2E (loopback, fake tools)

test("worker plan uses lstat only, handles folders, skips symlinks", (t) => {
  const dir = makeTemp(t)
  const f1 = path.join(dir, "hello.txt")
  fs.writeFileSync(f1, "hello world")
  const sub = path.join(dir, "-L")
  fs.mkdirSync(sub)
  fs.writeFileSync(path.join(sub, "inner.bin"), "12345")
  fs.symlinkSync(f1, path.join(sub, "link-inside"))
  const topLink = path.join(dir, "top-link")
  fs.symlinkSync(f1, topLink)

  const r = runWorker("plan", { paths: [f1, sub, topLink, path.join(dir, "missing")] })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.ok, true)
  assert.equal(out.items.length, 2)
  assert.equal(out.items[0].kind, "file")
  assert.equal(out.items[0].size, 11)
  assert.equal(out.items[1].kind, "folder")
  assert.equal(out.items[1].name, "-L")
  assert.equal(out.items[1].size, 5)
  assert.equal(out.skippedCount, 2)
})

test("worker send streams regular file via stdin with O_NOFOLLOW and verifies inode", (t) => {
  const dir = makeTemp(t)
  const src = path.join(dir, "sample.bin")
  const payload = Buffer.alloc(128 * 1024, 0x61)
  fs.writeFileSync(src, payload)
  const outDir = path.join(dir, "received")
  fs.mkdirSync(outDir)

  const fakeTs = writeExec(path.join(dir, "tailscale"), `#!/bin/bash
if [[ "$1" == "file" && "$2" == "cp" ]]; then
  printf '%s\n' "$@" > "${outDir}/argv.txt"
  cat > "${outDir}/body.bin"
  exit 0
fi
exit 1
`)
  const planRes = JSON.parse(runWorker("plan", { paths: [src] }).stdout)
  const sendRes = runWorker("send", {
    peer: { id: "node-mac", name: "mac-1", address: "192.0.2.11" },
    items: planRes.items
  }, { OMACAST_TAILSCALE_BIN: fakeTs })
  assert.equal(sendRes.status, 0, sendRes.stderr)
  const events = sendRes.stdout.trim().split("\n").map((l) => JSON.parse(l))
  const done = events.find((e) => e.type === "done")
  assert.ok(done && done.sentCount === 1 && done.skippedCount === 0)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(outDir, "body.bin")), payload), 0)
  const argv = fs.readFileSync(path.join(outDir, "argv.txt"), "utf8").trim().split("\n")
  assert.deepEqual(argv, ["file", "cp", "--name=sample.bin", "-", "192.0.2.11:"])

  // Swap file for a symlink after planning: worker must skip it instead of following.
  fs.unlinkSync(src)
  const secret = path.join(dir, "secret.txt")
  fs.writeFileSync(secret, "do-not-send")
  fs.symlinkSync(secret, src)
  const swappedRes = runWorker("send", {
    peer: { id: "node-mac", name: "mac-1", address: "192.0.2.11" },
    items: planRes.items
  }, { OMACAST_TAILSCALE_BIN: fakeTs })
  assert.equal(swappedRes.status, 0, swappedRes.stderr)
  const swappedEvents = swappedRes.stdout.trim().split("\n").map((l) => JSON.parse(l))
  const swappedDone = swappedEvents.find((e) => e.type === "done")
  assert.equal(swappedDone.sentCount, 0)
  assert.equal(swappedDone.skippedCount, 1)
})

test("worker send streams a folder named -L via bsdtar stored zip", (t) => {
  const dir = makeTemp(t)
  const folder = path.join(dir, "-L")
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, "a.txt"), "alpha-content")
  const outDir = path.join(dir, "received")
  fs.mkdirSync(outDir)

  const fakeTs = writeExec(path.join(dir, "tailscale"), `#!/bin/bash
if [[ "$1" == "file" && "$2" == "cp" ]]; then
  printf '%s\n' "$@" > "${outDir}/argv.txt"
  cat > "${outDir}/archive.zip"
  exit 0
fi
exit 1
`)
  const planRes = JSON.parse(runWorker("plan", { paths: [folder] }).stdout)
  const hasBsdtar = spawnSync("bsdtar", ["--version"], { encoding: "utf8" }).status === 0
  if (hasBsdtar) {
    const sendRes = runWorker("send", {
      peer: { id: "node-mac", name: "mac-1", address: "192.0.2.11" },
      items: planRes.items
    }, { OMACAST_TAILSCALE_BIN: fakeTs })
    assert.equal(sendRes.status, 0, sendRes.stderr)
    const argv = fs.readFileSync(path.join(outDir, "argv.txt"), "utf8").trim().split("\n")
    assert.deepEqual(argv, ["file", "cp", "--name=-L.zip", "-", "192.0.2.11:"])
    const list = spawnSync("bsdtar", ["-tf", path.join(outDir, "archive.zip")], { encoding: "utf8" })
    assert.equal(list.status, 0, list.stderr)
    assert.match(list.stdout, /-L\/a\.txt/)
  } else {
    const fakeTar = writeExec(path.join(dir, "bsdtar"), `#!/bin/bash
printf '%s\n' "$@" > "${outDir}/tar-argv.txt"
printf 'FAKEZIPDATA'
`)
    const sendRes = runWorker("send", {
      peer: { id: "node-mac", name: "mac-1", address: "192.0.2.11" },
      items: planRes.items
    }, { OMACAST_TAILSCALE_BIN: fakeTs, OMACAST_BSDTAR_BIN: fakeTar })
    assert.equal(sendRes.status, 0, sendRes.stderr)
    const argv = fs.readFileSync(path.join(outDir, "argv.txt"), "utf8").trim().split("\n")
    assert.deepEqual(argv, ["file", "cp", "--name=-L.zip", "-", "192.0.2.11:"])
    const tarArgv = fs.readFileSync(path.join(outDir, "tar-argv.txt"), "utf8").trim().split("\n")
    assert.deepEqual(tarArgv, ["--format", "zip", "--options", "zip:compression=store", "-cf", "-", "-C", dir, "--", "-L"])
    assert.equal(fs.readFileSync(path.join(outDir, "archive.zip"), "utf8"), "FAKEZIPDATA")
  }
})

test("worker publish clears exec bits, refuses hostile entries, resolves collisions, and supports cross-volume copy", (t) => {
  const dir = makeTemp(t)
  const stateHome = path.join(dir, "state")
  const receiveDir = path.join(dir, "Downloads")
  fs.mkdirSync(receiveDir, { recursive: true })
  const stageDir = path.join(stateHome, "omacast/tailnet/incoming/batch-1")
  fs.mkdirSync(stageDir, { recursive: true, mode: 0o700 })

  // Pre-existing file to force collision rename.
  fs.writeFileSync(path.join(receiveDir, "report.pdf"), "old-version")

  // Staged entries: colliding executable file, dotfile, symlink, subdirectory, hardlink.
  fs.writeFileSync(path.join(stageDir, "report.pdf"), "new-version", { mode: 0o755 })
  fs.writeFileSync(path.join(stageDir, ".profile"), "echo hi", { mode: 0o755 })
  fs.symlinkSync("/etc/hostname", path.join(stageDir, "evil-link"))
  fs.mkdirSync(path.join(stageDir, "evil-dir"))
  const multi = path.join(dir, "outside-hardlink")
  fs.writeFileSync(multi, "hl")
  fs.linkSync(multi, path.join(stageDir, "hardlinked.txt"))

  const r = runWorker("publish-stage", { stageDir, receiveDir }, { XDG_STATE_HOME: stateHome })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.ok, true)
  assert.equal(out.refusedCount, 3)
  assert.equal(out.published.length, 2)

  // Original untouched, new file published as "report (2).pdf" with exec bits stripped.
  assert.equal(fs.readFileSync(path.join(receiveDir, "report.pdf"), "utf8"), "old-version")
  const colPath = path.join(receiveDir, "report (2).pdf")
  assert.equal(fs.readFileSync(colPath, "utf8"), "new-version")
  assert.equal(fs.statSync(colPath).mode & 0o111, 0)

  // Dotfile sanitized to _profile with exec bits stripped.
  const dotPath = path.join(receiveDir, "_profile")
  assert.equal(fs.readFileSync(dotPath, "utf8"), "echo hi")
  assert.equal(fs.statSync(dotPath).mode & 0o111, 0)

  // Stage dir cleaned up.
  assert.equal(fs.existsSync(stageDir), false)

  // Simulated EXDEV cross-volume publish path.
  const stage2 = path.join(stateHome, "omacast/tailnet/incoming/batch-2")
  fs.mkdirSync(stage2, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(stage2, "cross.bin"), "cross-vol-data", { mode: 0o755 })
  const r2 = runWorker("publish-stage", { stageDir: stage2, receiveDir, forceExdev: true }, { XDG_STATE_HOME: stateHome })
  assert.equal(r2.status, 0, r2.stderr)
  const crossPath = path.join(receiveDir, "cross.bin")
  assert.equal(fs.readFileSync(crossPath, "utf8"), "cross-vol-data")
  assert.equal(fs.statSync(crossPath).mode & 0o111, 0)
})

test("worker receive-daemon pauses immediately on 403 and runs happy-path R2 move + publish", async (t) => {
  const dir = makeTemp(t)
  const stateHome = path.join(dir, "state")
  const receiveDir = path.join(dir, "Downloads")
  fs.mkdirSync(receiveDir, { recursive: true })

  // Create a real local Unix socket so probe's connect() succeeds.
  const net = require("node:net")
  const sockPath = path.join(dir, "tailscaled.sock")
  const srv = net.createServer((s) => s.end())
  await new Promise((resolve) => srv.listen(sockPath, resolve))
  t.after(() => srv.close())

  // Case 1: 403 -> immediate paused-permission, no retry, no R1.
  const fakeCurl403 = writeExec(path.join(dir, "curl-403"), "#!/bin/bash\nprintf 'forbidden\\n403'\n")
  const fakeTs = writeExec(path.join(dir, "tailscale"), `#!/bin/bash
if [[ "$1" == "file" && "$2" == "get" ]]; then
  dest="\${@: -1}"
  printf 'from-peer' > "\${dest}/hello.txt"
  chmod 0755 "\${dest}/hello.txt"
  echo "wrote hello.txt (9 bytes)"
  exit 0
fi
exit 0
`)
  const events403 = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerPath, "receive-daemon"], {
      env: {
        ...process.env,
        XDG_STATE_HOME: stateHome,
        OMACAST_NO_NOTIFY: "1",
        OMACAST_TAILSCALE_BIN: fakeTs,
        OMACAST_CURL_BIN: fakeCurl403
      },
      stdio: ["pipe", "pipe", "pipe"]
    })
    const got = []
    let buf = ""
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8")
      let idx
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line) continue
        const ev = JSON.parse(line)
        got.push(ev)
        if (ev.type === "status" && ev.state === "paused-permission") {
          child.kill("SIGTERM")
        }
      }
    })
    child.on("close", () => resolve(got))
    child.on("error", reject)
    child.stdin.write(JSON.stringify({ receiveDir, socketPath: sockPath, pollWaitSec: 5 }) + "\n")
  })
  const perm = events403.find((e) => e.type === "status" && e.state === "paused-permission")
  assert.ok(perm, JSON.stringify(events403))
  assert.match(perm.detail, /tailscale set --operator/)

  // Case 2: R2 returns 200 with one file, then mover writes it, publisher publishes it non-executable.
  const counterFile = path.join(dir, "curl-count")
  fs.writeFileSync(counterFile, "0")
  const fakeCurlOk = writeExec(path.join(dir, "curl-ok"), `#!/bin/bash
n=$(cat "${counterFile}")
echo $((n + 1)) > "${counterFile}"
if [[ "$n" == "0" ]]; then
  printf '[{"Name":"hello.txt","Size":9}]\\n200'
else
  printf 'forbidden\\n403'
fi
`)
  const eventsOk = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerPath, "receive-daemon"], {
      env: {
        ...process.env,
        XDG_STATE_HOME: stateHome,
        OMACAST_NO_NOTIFY: "1",
        OMACAST_TAILSCALE_BIN: fakeTs,
        OMACAST_CURL_BIN: fakeCurlOk
      },
      stdio: ["pipe", "pipe", "pipe"]
    })
    const got = []
    let buf = ""
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8")
      let idx
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line) continue
        const ev = JSON.parse(line)
        got.push(ev)
        if (ev.type === "received") {
          child.kill("SIGTERM")
        }
      }
    })
    child.on("close", () => resolve(got))
    child.on("error", reject)
    child.stdin.write(JSON.stringify({ receiveDir, socketPath: sockPath, pollWaitSec: 5 }) + "\n")
  })
  const recEv = eventsOk.find((e) => e.type === "received")
  assert.ok(recEv && recEv.count === 1, JSON.stringify(eventsOk))
  assert.equal(fs.readFileSync(path.join(receiveDir, "hello.txt"), "utf8"), "from-peer")
  assert.equal(fs.statSync(path.join(receiveDir, "hello.txt")).mode & 0o111, 0)
})

test("worker publish-stage copies when link() is unsupported and reports files it could not save", (t) => {
  const dir = makeTemp(t)
  const stateHome = path.join(dir, "state")
  const receiveDir = path.join(dir, "usb")
  fs.mkdirSync(receiveDir)
  fs.writeFileSync(path.join(receiveDir, "report.pdf"), "old")
  const preload = path.join(dir, "no-link.cjs")
  // A FAT/exFAT receive dir: every link() fails like the kernel does there.
  fs.writeFileSync(preload, `const fs = require("fs")
fs.linkSync = () => { const e = new Error("link: " + process.env.LINK_ERR); e.code = process.env.LINK_ERR; throw e }
`)
  const publish = (code, batch) => {
    const stageDir = path.join(stateHome, "omacast/tailnet/incoming", batch)
    fs.mkdirSync(stageDir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(stageDir, "report.pdf"), "new-" + code, { mode: 0o755 })
    const r = runWorker("publish-stage", { stageDir, receiveDir }, { XDG_STATE_HOME: stateHome, LINK_ERR: code, NODE_OPTIONS: "--require=" + preload })
    assert.equal(r.status, 0, r.stderr)
    return { out: JSON.parse(r.stdout), stageDir }
  }

  for (const [i, code] of ["EPERM", "EOPNOTSUPP"].entries()) {
    const { out, stageDir } = publish(code, "b" + i)
    const want = path.join(receiveDir, `report (${i + 2}).pdf`)
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.deepEqual(out.published, [want])
    assert.equal(fs.readFileSync(want, "utf8"), "new-" + code)
    assert.equal(fs.statSync(want).mode & 0o111, 0)
    assert.equal(fs.existsSync(stageDir), false)
  }
  assert.equal(fs.readFileSync(path.join(receiveDir, "report.pdf"), "utf8"), "old")
  assert.deepEqual(fs.readdirSync(receiveDir).filter((f) => f.startsWith(".")), [])

  const { out } = publish("EIO", "b-err")
  assert.equal(out.ok, false)
  assert.equal(out.errors.length, 1)
  assert.match(out.error, /Could not save 1 received file/)
})

test("worker receive-daemon recovers on its own when the tailscaled socket dir appears later", { timeout: 10000 }, async (t) => {
  const dir = makeTemp(t)
  const net = require("node:net")
  const sockDir = path.join(dir, "run", "tailscale")
  const sockPath = path.join(sockDir, "tailscaled.sock")
  const fakeTs = writeExec(path.join(dir, "tailscale"), "#!/bin/bash\nexit 0\n")
  const fakeCurl = writeExec(path.join(dir, "curl"), "#!/bin/bash\nprintf 'forbidden\\n403'\n")
  let srv = null
  t.after(() => { if (srv) srv.close() })
  const events = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerPath, "receive-daemon"], {
      env: { ...process.env, XDG_STATE_HOME: path.join(dir, "state"), OMACAST_NO_NOTIFY: "1", OMACAST_TAILSCALE_BIN: fakeTs, OMACAST_CURL_BIN: fakeCurl },
      stdio: ["pipe", "pipe", "pipe"]
    })
    t.after(() => child.kill("SIGKILL"))
    const got = []
    let buf = ""
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8")
      let idx
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line) continue
        const ev = JSON.parse(line)
        got.push(ev)
        if (ev.type !== "status") continue
        if (ev.state === "not-running" && !srv) {
          fs.mkdirSync(sockDir, { recursive: true })
          srv = net.createServer((s) => s.end()).listen(sockPath)
        } else if (ev.state !== "not-running") child.kill("SIGTERM")
      }
    })
    child.on("close", () => resolve(got))
    child.on("error", reject)
    child.stdin.write(JSON.stringify({ receiveDir: path.join(dir, "Downloads"), socketPath: sockPath, notRunningRetryMs: 20 }) + "\n")
  })
  const states = events.filter((e) => e.type === "status").map((e) => e.state)
  assert.equal(states[0], "not-running")
  assert.ok(states.some((s) => s === "waiting" || s === "paused-permission"), JSON.stringify(states))
})

test("clampRetryMs keeps the not-running retry delay a finite timer value", () => {
  assert.equal(Tailnet.clampRetryMs(Infinity, 5000), 5000)
  assert.equal(Tailnet.clampRetryMs(-1, 5000), 5000)
  assert.equal(Tailnet.clampRetryMs("abc", 5000), 5000)
  assert.equal(Tailnet.clampRetryMs(undefined, 5000), 5000)
  assert.equal(Tailnet.clampRetryMs(1e12, 5000), 86400000)
  assert.equal(Tailnet.clampRetryMs(0.2, 5000), 1)
  assert.equal(Tailnet.clampRetryMs(20, 5000), 20)
})

// Spawns receive-daemon and calls onEvent(ev, child) per JSON line until it exits.
function runDaemon(t, env, config, onEvent) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerPath, "receive-daemon"], {
      env: { ...process.env, OMACAST_NO_NOTIFY: "1", ...env },
      stdio: ["pipe", "pipe", "pipe"]
    })
    t.after(() => child.kill("SIGKILL"))
    const got = []
    let buf = ""
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8")
      let idx
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line) continue
        const ev = JSON.parse(line)
        got.push(ev)
        onEvent(ev, child)
      }
    })
    child.on("close", () => resolve(got))
    child.on("error", reject)
    child.stdin.write(JSON.stringify(config) + "\n")
  })
}

test("worker receive-daemon recovers when the socket appears without a watch event", { timeout: 10000 }, async (t) => {
  const dir = makeTemp(t)
  const net = require("node:net")
  // The watched dir holds only a symlink, so the socket appearing behind it fires
  // no watch event: the same as a socket created between the probe and the watch.
  const watched = path.join(dir, "run")
  const real = path.join(dir, "real")
  fs.mkdirSync(watched)
  fs.mkdirSync(real)
  const sockPath = path.join(watched, "tailscaled.sock")
  fs.symlinkSync(path.join(real, "tailscaled.sock"), sockPath)
  const fakeTs = writeExec(path.join(dir, "tailscale"), "#!/bin/bash\nexit 0\n")
  const fakeCurl = writeExec(path.join(dir, "curl"), "#!/bin/bash\nprintf 'forbidden\\n403'\n")
  let srv = null
  t.after(() => { if (srv) srv.close() })
  const events = await runDaemon(t,
    { XDG_STATE_HOME: path.join(dir, "state"), OMACAST_TAILSCALE_BIN: fakeTs, OMACAST_CURL_BIN: fakeCurl },
    { receiveDir: path.join(dir, "Downloads"), socketPath: sockPath, notRunningRetryMs: 20 },
    (ev, child) => {
      if (ev.type !== "status") return
      if (ev.state === "not-running" && !srv) srv = net.createServer((s) => s.end()).listen(path.join(real, "tailscaled.sock"))
      else if (ev.state !== "not-running") child.kill("SIGTERM")
    })
  const states = events.filter((e) => e.type === "status").map((e) => e.state)
  assert.equal(states[0], "not-running")
  assert.ok(states.some((s) => s === "waiting" || s === "paused-permission"), JSON.stringify(states))
})

test("worker receive-daemon keeps a file it could not publish and publishes it on Retry", { timeout: 10000 }, async (t) => {
  const dir = makeTemp(t)
  const net = require("node:net")
  const stateHome = path.join(dir, "state")
  const receiveDir = path.join(dir, "Downloads")
  fs.mkdirSync(receiveDir)
  const sockPath = path.join(dir, "tailscaled.sock")
  const srv = net.createServer((s) => s.end())
  await new Promise((resolve) => srv.listen(sockPath, resolve))
  t.after(() => srv.close())
  const failFlag = path.join(dir, "fail-link")
  fs.writeFileSync(failFlag, "")
  const preload = path.join(dir, "flaky-link.cjs")
  fs.writeFileSync(preload, `const fs = require("fs")
const link = fs.linkSync
fs.linkSync = (...a) => {
  if (fs.existsSync(${JSON.stringify(failFlag)})) { const e = new Error("EIO: i/o error, link"); e.code = "EIO"; throw e }
  return link(...a)
}
`)
  const counter = path.join(dir, "curl-count")
  fs.writeFileSync(counter, "0")
  const fakeCurl = writeExec(path.join(dir, "curl"), `#!/bin/bash
n=$(cat "${counter}")
echo $((n + 1)) > "${counter}"
if [[ "$n" == "0" ]]; then printf '[{"Name":"hello.txt","Size":9}]\\n200'; else printf 'forbidden\\n403'; fi
`)
  const fakeTs = writeExec(path.join(dir, "tailscale"), `#!/bin/bash
if [[ "$1" == "file" && "$2" == "get" ]]; then
  dest="\${@: -1}"
  printf 'from-peer' > "\${dest}/hello.txt"
  echo "wrote hello.txt (9 bytes)"
fi
exit 0
`)
  const incoming = path.join(stateHome, "omacast/tailnet/incoming")
  let manifestKept = null
  const events = await runDaemon(t,
    { XDG_STATE_HOME: stateHome, OMACAST_TAILSCALE_BIN: fakeTs, OMACAST_CURL_BIN: fakeCurl, NODE_OPTIONS: "--require=" + preload },
    { receiveDir, socketPath: sockPath, pollWaitSec: 5 },
    (ev, child) => {
      if (ev.type === "status" && ev.state === "error" && manifestKept === null) {
        manifestKept = fs.readdirSync(incoming).some((b) => fs.existsSync(path.join(incoming, b, ".manifest")))
        fs.rmSync(failFlag)
        child.stdin.write(JSON.stringify({ type: "retry" }) + "\n")
      } else if (ev.type === "received" || (ev.type === "status" && ev.state === "paused-permission")) {
        child.kill("SIGTERM")
      }
    })
  assert.equal(manifestKept, true, JSON.stringify(events))
  const rec = events.find((e) => e.type === "received")
  assert.ok(rec && rec.count === 1, JSON.stringify(events))
  assert.equal(fs.readFileSync(path.join(receiveDir, "hello.txt"), "utf8"), "from-peer")
  assert.deepEqual(fs.readdirSync(incoming), [])
})
