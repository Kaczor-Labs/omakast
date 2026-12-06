#!/usr/bin/env node
import fs from "node:fs"
import os from "node:os"
import net from "node:net"
import path from "node:path"
import crypto from "node:crypto"
import { spawn, spawnSync, execFile } from "node:child_process"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const Tailnet = require("./Tailnet.js")

const MAX_STATUS_BYTES = 4 * 1024 * 1024
const MAX_WAITER_BYTES = 1024 * 1024
const SEND_STALL_MS = 300 * 1000
const SEND_WAIT_MS = 3 * 1000
const MOVE_STALL_MS = 120 * 1000

const activeChildren = new Set()
const shutdownHooks = new Set()
let shuttingDown = false

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n")
}

function resolveBin(name, envVar) {
  const override = envVar && process.env[envVar]
  if (override) return fs.existsSync(override) ? override : ""
  const candidates = [`/usr/bin/${name}`, `/usr/local/bin/${name}`]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  const pathEnv = (process.env.PATH || "").split(":").filter(Boolean)
  for (const dir of pathEnv) {
    const p = path.join(dir, name)
    if (fs.existsSync(p)) return p
  }
  return ""
}

function stateRoot() {
  const xdg = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local/share/state")
  const base = process.env.XDG_STATE_HOME
    ? path.join(xdg, "omacast/tailnet")
    : path.join(os.homedir(), ".local/state/omacast/tailnet")
  fs.mkdirSync(base, { recursive: true, mode: 0o700 })
  try { fs.chmodSync(base, 0o700) } catch {}
  return base
}

function defaultReceiveDir() {
  return path.join(os.homedir(), "Downloads")
}

function resolveReceiveDir(raw) {
  const s = String(raw || "").trim()
  if (!s) return defaultReceiveDir()
  if (s === "~") return os.homedir()
  if (s.startsWith("~/")) return path.join(os.homedir(), s.slice(2))
  return path.resolve(s)
}

function killGroup(child, graceMs = 250) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return
  try { process.kill(-child.pid, "SIGTERM") } catch {
    try { child.kill("SIGTERM") } catch {}
  }
  const t = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, "SIGKILL") } catch {
        try { child.kill("SIGKILL") } catch {}
      }
    }
  }, graceMs)
  t.unref()
}

function killAllActive() {
  for (const child of activeChildren) killGroup(child, 250)
}

function beginShutdown() {
  shuttingDown = true
  killAllActive()
  for (const fn of shutdownHooks) {
    try { fn() } catch {}
  }
  try { process.stdin.pause() } catch {}
}

process.on("SIGTERM", beginShutdown)
process.on("SIGINT", beginShutdown)

function readStdinText() {
  return fs.readFileSync(0, "utf8")
}

function probeSocket(socketPath) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ path: socketPath })
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      try { sock.destroy() } catch {}
      resolve(ok)
    }
    sock.setTimeout(1500, () => finish(false))
    sock.on("connect", () => finish(true))
    sock.on("error", () => finish(false))
  })
}

function runTailscaleStatus(tsBin) {
  if (!tsBin) return { ok: false, toolMissing: true, backendState: "", isRunning: false, peers: [], error: "Tailscale is not installed." }
  const r = spawnSync(tsBin, ["status", "--json"], {
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: MAX_STATUS_BYTES
  })
  if (r.error || r.status !== 0) {
    return { ok: false, toolMissing: false, backendState: "", isRunning: false, peers: [], error: "Tailscale is not running." }
  }
  const parsed = Tailnet.parseStatus(r.stdout)
  return { ...parsed, toolMissing: false }
}

function detectOtherReader() {
  const pgrep = resolveBin("pgrep", "OMACAST_PGREP_BIN")
  if (!pgrep) return false
  const r = spawnSync(pgrep, ["-f", "tailscale file get"], { encoding: "utf8", timeout: 2000 })
  if (r.status !== 0 || !r.stdout) return false
  const ownPids = new Set([process.pid])
  for (const c of activeChildren) if (c.pid) ownPids.add(c.pid)
  const pids = r.stdout.trim().split(/\s+/).map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n))
  return pids.some((pid) => !ownPids.has(pid))
}

function countUnconfirmed() {
  const dir = path.join(stateRoot(), "unconfirmed")
  try {
    return fs.readdirSync(dir).filter((f) => !f.startsWith(".")).length
  } catch {
    return 0
  }
}

function lastReceivedFilePath() {
  return path.join(stateRoot(), "last-received.json")
}

function readLastReceived() {
  try {
    const doc = JSON.parse(fs.readFileSync(lastReceivedFilePath(), "utf8"))
    if (doc && typeof doc.path === "string" && fs.existsSync(doc.path)) return doc.path
  } catch {}
  return ""
}

function writeLastReceived(filePath) {
  const dest = lastReceivedFilePath()
  const tmp = dest + ".tmp." + process.pid
  fs.writeFileSync(tmp, JSON.stringify({ path: filePath, updatedAt: Date.now() }) + "\n", { mode: 0o600 })
  fs.renameSync(tmp, dest)
}

function walkFolderLstat(dirPath) {
  let bytes = 0
  let entries = 0
  const stack = [dirPath]
  while (stack.length > 0) {
    const cur = stack.pop()
    let names
    try { names = fs.readdirSync(cur) } catch { continue }
    for (const name of names) {
      const full = path.join(cur, name)
      let st
      try { st = fs.lstatSync(full) } catch { continue }
      entries++
      if (st.isFile()) bytes += st.size
      else if (st.isDirectory()) stack.push(full)
    }
  }
  return { bytes, entries }
}

function planPaths(paths) {
  const items = []
  let skippedCount = 0
  let totalBytes = 0
  const list = Array.isArray(paths) ? paths : []
  for (const raw of list) {
    const p = String(raw || "").trim()
    if (!p) continue
    let st
    try { st = fs.lstatSync(p) } catch { skippedCount++; continue }
    const base = path.basename(p)
    if (st.isFile()) {
      items.push({
        kind: "file",
        path: p,
        name: base,
        sanitizedName: Tailnet.sanitizeFileName(base),
        size: st.size,
        dev: Number(st.dev),
        ino: Number(st.ino)
      })
      totalBytes += st.size
    } else if (st.isDirectory()) {
      const walked = walkFolderLstat(p)
      items.push({
        kind: "folder",
        path: p,
        name: base,
        sanitizedName: Tailnet.sanitizeFileName(base + ".zip"),
        size: walked.bytes,
        entryCount: walked.entries
      })
      totalBytes += walked.bytes
    } else {
      skippedCount++
    }
  }
  return { ok: true, items, skippedCount, totalBytes }
}

function readProcFdOffset(pid) {
  try {
    const txt = fs.readFileSync(`/proc/${pid}/fdinfo/0`, "utf8")
    const m = /^pos:\s*(\d+)/m.exec(txt)
    return m ? parseInt(m[1], 10) : -1
  } catch {
    return -1
  }
}

function sendSingleFile(tsBin, item, peer, idx, total) {
  return new Promise((resolve) => {
    const argv = Tailnet.sendArgv(item.sanitizedName || item.name, peer.address)
    if (!argv) return resolve({ ok: false, skipped: false, reason: "invalid-target" })

    let fd = -1
    try {
      const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | (fs.constants.O_CLOEXEC || 0)
      fd = fs.openSync(item.path, flags)
      const st = fs.fstatSync(fd)
      if (!st.isFile() || Number(st.dev) !== Number(item.dev) || Number(st.ino) !== Number(item.ino)) {
        fs.closeSync(fd)
        return resolve({ ok: true, skipped: true })
      }
    } catch {
      if (fd >= 0) try { fs.closeSync(fd) } catch {}
      return resolve({ ok: true, skipped: true })
    }

    const child = spawn(tsBin, argv, {
      stdio: [fd, "ignore", "pipe"],
      detached: true
    })
    activeChildren.add(child)

    let lastPos = 0
    let lastMoveAt = Date.now()
    let stalled = false
    const totalSize = Math.max(0, Number(item.size) || 0)

    const timer = setInterval(() => {
      if (shuttingDown) return
      const pos = readProcFdOffset(child.pid)
      const now = Date.now()
      if (pos > lastPos) {
        lastPos = pos
        lastMoveAt = now
      }
      const idleMs = now - lastMoveAt
      if (idleMs >= SEND_STALL_MS) {
        stalled = true
        killGroup(child)
        return
      }
      const finishing = totalSize > 0 && lastPos >= totalSize
      const pct = totalSize > 0 ? Math.min(99, Math.floor((lastPos / totalSize) * 100)) : 0
      emit({
        type: "progress",
        itemIndex: idx,
        totalItems: total,
        itemName: item.name,
        peerName: peer.name,
        bytes: lastPos,
        totalBytes: totalSize,
        percent: pct,
        finishing,
        waiting: !finishing && idleMs >= SEND_WAIT_MS
      })
    }, 250)

    const cleanup = (code, signal) => {
      clearInterval(timer)
      activeChildren.delete(child)
      try { fs.closeSync(fd) } catch {}
      if (shuttingDown || signal === "SIGTERM" || signal === "SIGKILL") {
        if (stalled) return resolve({ ok: false, stalled: true, exitCode: code })
        return resolve({ ok: false, cancelled: true, exitCode: code })
      }
      resolve({ ok: code === 0, skipped: false, exitCode: code })
    }

    child.on("error", () => cleanup(-1, null))
    child.on("close", (code, signal) => cleanup(code, signal))
  })
}

function sendFolder(tsBin, bsdtarBin, item, peer, idx, total) {
  return new Promise((resolve) => {
    if (!bsdtarBin) return resolve({ ok: false, reason: "bsdtar-missing" })
    const parentDir = path.dirname(item.path)
    const folderName = path.basename(item.path)
    const archiveName = Tailnet.sanitizeFileName(folderName + ".zip")
    const tsArgv = Tailnet.sendArgv(archiveName, peer.address)
    if (!tsArgv) return resolve({ ok: false, reason: "invalid-target" })
    const tarArgv = Tailnet.folderArchiveArgv(parentDir, folderName)

    const tarChild = spawn(bsdtarBin, tarArgv, {
      stdio: ["ignore", "pipe", "pipe"],
      detached: true
    })
    const tsChild = spawn(tsBin, tsArgv, {
      stdio: ["pipe", "ignore", "pipe"],
      detached: true
    })
    activeChildren.add(tarChild)
    activeChildren.add(tsChild)

    let pumped = 0
    let lastPumped = 0
    let lastMoveAt = Date.now()
    let stalled = false
    let pipeFailed = false
    const expectedSize = Math.max(0, Number(item.size) || 0)

    tarChild.stdout.on("data", (chunk) => {
      pumped += chunk.length
      if (!tsChild.stdin.destroyed) {
        const ok = tsChild.stdin.write(chunk)
        if (!ok) {
          tarChild.stdout.pause()
          tsChild.stdin.once("drain", () => {
            if (!tarChild.stdout.destroyed) tarChild.stdout.resume()
          })
        }
      }
    })
    tarChild.stdout.on("end", () => {
      if (!tsChild.stdin.destroyed) tsChild.stdin.end()
    })
    tsChild.stdin.on("error", () => {
      pipeFailed = true
      killGroup(tarChild)
    })

    const timer = setInterval(() => {
      if (shuttingDown) return
      const now = Date.now()
      if (pumped > lastPumped) {
        lastPumped = pumped
        lastMoveAt = now
      }
      const idleMs = now - lastMoveAt
      if (idleMs >= SEND_STALL_MS) {
        stalled = true
        killGroup(tarChild)
        killGroup(tsChild)
        return
      }
      const finishing = expectedSize > 0 && pumped >= expectedSize
      const pct = expectedSize > 0 ? Math.min(99, Math.floor((pumped / expectedSize) * 100)) : 0
      emit({
        type: "progress",
        itemIndex: idx,
        totalItems: total,
        itemName: archiveName,
        peerName: peer.name,
        bytes: pumped,
        totalBytes: expectedSize,
        percent: pct,
        finishing,
        waiting: !finishing && idleMs >= SEND_WAIT_MS
      })
    }, 250)

    let tarDone = false
    let tsDone = false
    let tarCode = 0
    let tsCode = 0
    let tsSig = null

    const maybeFinish = () => {
      if (!tarDone || !tsDone) return
      clearInterval(timer)
      activeChildren.delete(tarChild)
      activeChildren.delete(tsChild)
      if (stalled) return resolve({ ok: false, stalled: true })
      if (shuttingDown || tsSig === "SIGTERM" || tsSig === "SIGKILL") return resolve({ ok: false, cancelled: true })
      resolve({ ok: tarCode === 0 && tsCode === 0 && !pipeFailed, skipped: false, exitCode: tsCode || tarCode })
    }

    tarChild.on("error", () => { tarCode = -1; tarDone = true; killGroup(tsChild); maybeFinish() })
    tarChild.on("close", (code) => { tarCode = code ?? -1; tarDone = true; if (code !== 0) killGroup(tsChild); maybeFinish() })
    tsChild.on("error", () => { tsCode = -1; tsDone = true; killGroup(tarChild); maybeFinish() })
    tsChild.on("close", (code, sig) => { tsCode = code ?? -1; tsSig = sig; tsDone = true; if (code !== 0) killGroup(tarChild); maybeFinish() })
  })
}

async function cmdSend() {
  const payload = JSON.parse(readStdinText() || "{}")
  const peer = payload.peer || {}
  const items = Array.isArray(payload.items) ? payload.items : []
  const tsBin = resolveBin("tailscale", "OMACAST_TAILSCALE_BIN")
  const bsdtarBin = resolveBin("bsdtar", "OMACAST_BSDTAR_BIN")
  if (!tsBin) {
    emit({ type: "error", code: "toolMissing", message: "Tailscale is not installed." })
    process.exit(1)
  }
  if (!items.length) {
    emit({ type: "error", code: "nothingToSend", message: "No files to send." })
    process.exit(1)
  }
  emit({ type: "start", totalItems: items.length, peerName: peer.name })
  let sentCount = 0
  let skippedCount = Number(payload.skippedCount || 0)
  for (let i = 0; i < items.length; i++) {
    if (shuttingDown) {
      emit({ type: "cancelled", sentCount, skippedCount })
      process.exit(0)
    }
    const item = items[i]
    const res = item.kind === "folder"
      ? await sendFolder(tsBin, bsdtarBin, item, peer, i + 1, items.length)
      : await sendSingleFile(tsBin, item, peer, i + 1, items.length)
    if (res.cancelled || shuttingDown) {
      emit({ type: "cancelled", sentCount, skippedCount })
      process.exit(0)
    }
    if (res.stalled) {
      emit({ type: "error", code: "stalled", message: `${peer.name || "Device"} stopped responding.` })
      process.exit(1)
    }
    if (!res.ok) {
      const fresh = runTailscaleStatus(tsBin)
      const stillEligible = fresh.ok && fresh.peers.some((p) => p.id === peer.id)
      const msg = stillEligible
        ? `Could not send to ${peer.name || "device"}.`
        : `${peer.name || "Device"} can no longer receive files.`
      emit({ type: "error", code: stillEligible ? "sendFailed" : "deviceUnavailable", message: msg })
      process.exit(1)
    }
    if (res.skipped) skippedCount++
    else sentCount++
    emit({ type: "item-done", itemIndex: i + 1, totalItems: items.length, sentCount, skippedCount })
  }
  emit({
    type: "done",
    sentCount,
    skippedCount,
    peerName: peer.name,
    summary: Tailnet.formatSentSummary(sentCount, skippedCount, peer.name)
  })
}

// link() fails with these on filesystems without hard links (FAT, exFAT, some network mounts).
const NO_HARDLINK_CODES = new Set(["EXDEV", "EPERM", "ENOTSUP", "EOPNOTSUPP"])

// Copies srcFd into a new file at destPath; never opens an existing path or a symlink.
function copyFdExclusive(srcFd, srcStat, destPath) {
  const outFlags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW
  const outFd = fs.openSync(destPath, outFlags, 0o600)
  try {
    const buf = Buffer.allocUnsafe(65536)
    let offset = 0
    for (;;) {
      const n = fs.readSync(srcFd, buf, 0, buf.length, offset)
      if (n <= 0) break
      for (let off = 0; off < n;) off += fs.writeSync(outFd, buf, off, n - off)
      offset += n
    }
    fs.fsyncSync(outFd)
    try {
      fs.fchmodSync(outFd, (srcStat.mode & 0o666) & ~0o111)
    } catch (e) {
      if (!e || !NO_HARDLINK_CODES.has(e.code)) throw e
    }
    fs.closeSync(outFd)
  } catch (copyErr) {
    try { fs.closeSync(outFd) } catch {}
    try { fs.unlinkSync(destPath) } catch {}
    throw copyErr
  }
}

// Probes whether dir takes hard links, with two empty files, before any data is copied.
function dirSupportsHardLinks(dir) {
  const probe = path.join(dir, `.${crypto.randomUUID()}.probe`)
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW
  fs.closeSync(fs.openSync(probe, flags, 0o600))
  try {
    fs.linkSync(probe, probe + "-link")
    fs.unlinkSync(probe + "-link")
    return true
  } catch (e) {
    if (e && e.code !== "EXDEV" && NO_HARDLINK_CODES.has(e.code)) return false
    throw e
  } finally {
    try { fs.unlinkSync(probe) } catch {}
  }
}

function linkOrCopyExclusive(srcPath, srcFd, srcStat, receiveDir, cleanName, forceExdev = false) {
  const resolvedDir = path.resolve(receiveDir)
  fs.mkdirSync(resolvedDir, { recursive: true })
  const destFor = (k) => {
    const destPath = path.join(resolvedDir, k === 1 ? cleanName : Tailnet.collisionName(cleanName, k))
    if (path.dirname(destPath) !== resolvedDir) throw new Error("Path traversal blocked")
    return destPath
  }
  let attempt = 1
  let direct = false
  while (attempt < 10000) {
    const destPath = destFor(attempt)
    try {
      if (forceExdev) {
        const err = new Error("EXDEV")
        err.code = "EXDEV"
        throw err
      }
      fs.linkSync(srcPath, destPath)
      const dstStat = fs.lstatSync(destPath)
      if (dstStat.dev !== srcStat.dev || dstStat.ino !== srcStat.ino) {
        try { fs.unlinkSync(destPath) } catch {}
        throw new Error("Published inode mismatch")
      }
      fs.unlinkSync(srcPath)
      return destPath
    } catch (e) {
      if (e && e.code === "EEXIST") {
        attempt++
        continue
      }
      if (!e || !NO_HARDLINK_CODES.has(e.code)) throw e
      // Another volume: publish atomically through a partial copy when receiveDir
      // takes hard links. Without them, copy once straight into an exclusive final name.
      direct = e.code !== "EXDEV" || !dirSupportsHardLinks(resolvedDir)
      break
    }
  }
  if (attempt >= 10000) throw new Error("Too many collisions")

  if (direct) {
    for (let k = attempt; k < 10000; k++) {
      const finalPath = destFor(k)
      try {
        copyFdExclusive(srcFd, srcStat, finalPath)
      } catch (e) {
        if (e && e.code === "EEXIST") continue
        throw e
      }
      fs.unlinkSync(srcPath)
      return finalPath
    }
    throw new Error("Too many collisions")
  }

  const partialPath = path.join(resolvedDir, `.${crypto.randomUUID()}.partial`)
  copyFdExclusive(srcFd, srcStat, partialPath)
  for (let k = attempt; k < 10000; k++) {
    const finalPath = destFor(k)
    try {
      fs.linkSync(partialPath, finalPath)
    } catch (e) {
      if (e && e.code === "EEXIST") continue
      try { fs.unlinkSync(partialPath) } catch {}
      throw e
    }
    fs.unlinkSync(partialPath)
    fs.unlinkSync(srcPath)
    return finalPath
  }
  try { fs.unlinkSync(partialPath) } catch {}
  throw new Error("Too many collisions")
}

function publishOneStagedEntry(stageDir, entryName, receiveDir, forceExdev = false) {
  const full = path.join(stageDir, entryName)
  let fd = -1
  try {
    const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK | (fs.constants.O_CLOEXEC || 0)
    fd = fs.openSync(full, flags)
  } catch {
    try { fs.rmSync(full, { recursive: true, force: true }) } catch {}
    return { status: "refused" }
  }
  try {
    const st = fs.fstatSync(fd)
    const uid = typeof process.getuid === "function" ? process.getuid() : st.uid
    if (!st.isFile() || st.uid !== uid || st.nlink !== 1) {
      fs.closeSync(fd)
      fd = -1
      try { fs.rmSync(full, { recursive: true, force: true }) } catch {}
      return { status: "refused" }
    }
    fs.fchmodSync(fd, st.mode & ~0o111)
    const cleanName = Tailnet.sanitizeFileName(entryName)
    const publishedPath = linkOrCopyExclusive(full, fd, st, receiveDir, cleanName, forceExdev)
    fs.closeSync(fd)
    fd = -1
    return { status: "published", path: publishedPath }
  } catch (e) {
    if (fd >= 0) try { fs.closeSync(fd) } catch {}
    return { status: "error", error: String(e && e.message ? e.message : e) }
  }
}

function publishStageDir(stageDir, receiveDir, forceExdev = false) {
  const published = []
  const errors = []
  let refusedCount = 0
  let entries = []
  try { entries = fs.readdirSync(stageDir) } catch { return finishBatch(stageDir, published, refusedCount, errors) }
  for (const name of entries) {
    if (name === ".manifest") continue
    const r = publishOneStagedEntry(stageDir, name, receiveDir, forceExdev)
    if (r.status === "published") published.push(r.path)
    else if (r.status === "refused") refusedCount++
    else if (r.status === "error") errors.push({ name, error: r.error })
  }
  return finishBatch(stageDir, published, refusedCount, errors)
}

// Removes the batch's manifest and dir only once every entry is settled: a file
// that failed to publish stays staged, with its manifest, for the next retry.
function finishBatch(stageDir, published, refusedCount, errors) {
  if (errors.length === 0) {
    try { fs.rmSync(path.join(stageDir, ".manifest"), { force: true }) } catch {}
    try {
      if (fs.readdirSync(stageDir).length === 0) fs.rmdirSync(stageDir)
    } catch {}
  }
  if (published.length > 0) writeLastReceived(published[published.length - 1])
  if (errors.length > 0) {
    const error = `Could not save ${errors.length} received file(s): ${errors[0].error}`
    return { ok: false, published, refusedCount, errors, error }
  }
  return { ok: true, published, refusedCount, errors }
}

function moveToUnconfirmed(stageDir, entryName) {
  const unconfDir = path.join(stateRoot(), "unconfirmed")
  fs.mkdirSync(unconfDir, { recursive: true, mode: 0o700 })
  const src = path.join(stageDir, entryName)
  const clean = Tailnet.sanitizeFileName(entryName)
  const dest = path.join(unconfDir, `${crypto.randomUUID().slice(0, 8)}-${clean}`)
  try { fs.renameSync(src, dest) } catch {}
}

function notifyReceived(published) {
  if (process.env.OMACAST_NO_NOTIFY === "1" || !published.length) return
  const notifySend = resolveBin("notify-send")
  if (!notifySend) return
  const title = "Tailnet"
  const body = published.length === 1
    ? `Received ${path.basename(published[0])}`
    : `Received ${published.length} files`
  const target = published[published.length - 1]
  const args = ["-a", "Omakast", "-A", "reveal=Show in Files"]
  if (published.length === 1) args.push("-A", "open=Open")
  args.push(title, body)
  const child = spawn(notifySend, args, { stdio: ["ignore", "pipe", "ignore"] })
  let out = ""
  child.stdout.on("data", (d) => { out += d.toString("utf8") })
  child.on("close", () => {
    const choice = out.trim()
    if (choice === "reveal") execFile("xdg-open", [path.dirname(target)], () => {})
    else if (choice === "open") execFile("xdg-open", [target], () => {})
  })
}

function hasEnoughSpace(targetDir, neededBytes) {
  try {
    fs.mkdirSync(targetDir, { recursive: true })
    const st = fs.statfsSync(targetDir)
    const avail = Number(st.bavail) * Number(st.bsize)
    return avail >= neededBytes
  } catch {
    return true
  }
}

function sumDirBytes(dirPath) {
  let total = 0
  try {
    for (const name of fs.readdirSync(dirPath)) {
      if (name === ".manifest") continue
      try {
        const st = fs.lstatSync(path.join(dirPath, name))
        if (st.isFile()) total += st.size
      } catch {}
    }
  } catch {}
  return total
}

function runCurlWaiter(curlBin, socketPath, waitSec) {
  return new Promise((resolve) => {
    const argv = Tailnet.waiterArgv(socketPath, waitSec)
    const child = spawn(curlBin, argv, { stdio: ["ignore", "pipe", "pipe"], detached: true })
    activeChildren.add(child)
    let out = ""
    let overflow = false
    child.stdout.on("data", (d) => {
      if (out.length + d.length > MAX_WAITER_BYTES) {
        overflow = true
        killGroup(child)
        return
      }
      out += d.toString("utf8")
    })
    child.on("error", () => {
      activeChildren.delete(child)
      resolve({ stdout: "", exitCode: -1, overflow })
    })
    child.on("close", (code) => {
      activeChildren.delete(child)
      resolve({ stdout: out, exitCode: code ?? -1, overflow })
    })
  })
}

function runMover(tsBin, stageDir, expectedTotal, isR1, onProgress) {
  return new Promise((resolve) => {
    const argv = isR1 ? Tailnet.r1WaiterArgv(stageDir) : Tailnet.moverArgv(stageDir)
    const child = spawn(tsBin, argv, { stdio: ["ignore", "pipe", "pipe"], detached: true })
    activeChildren.add(child)
    let stdout = ""
    let lastBytes = 0
    let lastGrowthAt = Date.now()
    let stalled = false

    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8")
      lastGrowthAt = Date.now()
    })

    const watch = isR1 ? null : setInterval(() => {
      if (shuttingDown) return
      const cur = sumDirBytes(stageDir)
      const now = Date.now()
      if (cur > lastBytes) {
        lastBytes = cur
        lastGrowthAt = now
      }
      if (now - lastGrowthAt >= MOVE_STALL_MS) {
        stalled = true
        killGroup(child)
        return
      }
      if (expectedTotal > 0 && onProgress) {
        onProgress(Math.min(99, Math.floor((cur / expectedTotal) * 100)))
      }
    }, 2000)

    const finish = (code) => {
      if (watch) clearInterval(watch)
      activeChildren.delete(child)
      resolve({ exitCode: code ?? -1, stdout, stalled })
    }
    child.on("error", () => finish(-1))
    child.on("close", (code) => finish(code))
  })
}

async function recoverBatchDir(stageDir, receiveDir, curlBin, socketPath, verboseStdout = "") {
  let manifest = []
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(stageDir, ".manifest"), "utf8"))
    if (doc && Array.isArray(doc.files)) manifest = doc.files
  } catch {}

  let staged = []
  try {
    for (const name of fs.readdirSync(stageDir)) {
      if (name === ".manifest") continue
      try {
        const st = fs.lstatSync(path.join(stageDir, name))
        if (st.isFile()) staged.push({ name, size: st.size })
        else fs.rmSync(path.join(stageDir, name), { recursive: true, force: true })
      } catch {}
    }
  } catch { return finishBatch(stageDir, [], 0, []) }

  if (!staged.length) {
    try { fs.rmSync(stageDir, { recursive: true, force: true }) } catch {}
    return finishBatch(stageDir, [], 0, [])
  }

  let decisions = []
  if (manifest.length > 0 && curlBin) {
    const res = await runCurlWaiter(curlBin, socketPath, 0)
    const parsed = Tailnet.parseWaiterOutput(res.stdout, res.exitCode)
    if (parsed.httpCode === 200) {
      decisions = Tailnet.classifyStagedRecovery(staged, parsed.files, manifest)
    }
  }
  if (!decisions.length) {
    const wrote = Tailnet.parseVerboseWroteLines(verboseStdout)
    decisions = staged.map((s) => ({
      name: s.name,
      action: Object.prototype.hasOwnProperty.call(wrote, s.name) && wrote[s.name] === s.size ? "publish" : "unconfirmed"
    }))
  }

  const published = []
  const errors = []
  for (const d of decisions) {
    if (d.action === "publish") {
      const r = publishOneStagedEntry(stageDir, d.name, receiveDir)
      if (r.status === "published") published.push(r.path)
      else if (r.status === "error") errors.push({ name: d.name, error: r.error })
    } else if (d.action === "delete") {
      try { fs.rmSync(path.join(stageDir, d.name), { force: true }) } catch {}
    } else {
      moveToUnconfirmed(stageDir, d.name)
    }
  }
  return finishBatch(stageDir, published, 0, errors)
}

async function cmdReceiveDaemon() {
  let cfg = { receiveDir: defaultReceiveDir(), socketPath: Tailnet.LINUX_SOCKET, pollWaitSec: Tailnet.WAITSEC, notRunningRetryMs: 5000 }
  let retryResolve = null
  const triggerRetry = () => {
    if (retryResolve) {
      const fn = retryResolve
      retryResolve = null
      fn()
    }
  }
  shutdownHooks.add(triggerRetry)
  const waitForRetryOrMs = (ms) => {
    if (shuttingDown) return Promise.resolve()
    return new Promise((resolve) => {
      let t = null
      const done = () => {
        if (t) clearTimeout(t)
        retryResolve = null
        resolve()
      }
      retryResolve = done
      if (ms > 0) t = setTimeout(done, ms)
    })
  }

  // Read initial config line + listen for runtime commands (retry / config update) on stdin.
  const firstLine = await new Promise((resolve) => {
    let buf = ""
    const onData = (chunk) => {
      buf += chunk.toString("utf8")
      const nl = buf.indexOf("\n")
      if (nl >= 0) {
        const line = buf.slice(0, nl)
        const rest = buf.slice(nl + 1)
        process.stdin.off("data", onData)
        resolve({ line, rest })
      }
    }
    process.stdin.on("data", onData)
    process.stdin.on("end", () => resolve({ line: buf, rest: "" }))
  })
  try {
    const parsed = JSON.parse(firstLine.line || "{}")
    if (parsed.receiveDir !== undefined) cfg.receiveDir = resolveReceiveDir(parsed.receiveDir)
    if (parsed.socketPath) cfg.socketPath = String(parsed.socketPath)
    if (parsed.pollWaitSec !== undefined) cfg.pollWaitSec = Number(parsed.pollWaitSec)
    cfg.notRunningRetryMs = Tailnet.clampRetryMs(parsed.notRunningRetryMs, cfg.notRunningRetryMs)
  } catch {}

  let cmdBuf = firstLine.rest || ""
  process.stdin.on("data", (chunk) => {
    cmdBuf += chunk.toString("utf8")
    let nl
    while ((nl = cmdBuf.indexOf("\n")) >= 0) {
      const line = cmdBuf.slice(0, nl).trim()
      cmdBuf = cmdBuf.slice(nl + 1)
      if (!line) continue
      try {
        const msg = JSON.parse(line)
        if (msg.type === "retry") triggerRetry()
        else if (msg.type === "config" && msg.receiveDir !== undefined) {
          cfg.receiveDir = resolveReceiveDir(msg.receiveDir)
        }
      } catch {}
    }
  })

  process.stdin.on("end", beginShutdown)
  const incomingRoot = path.join(stateRoot(), "incoming")
  fs.mkdirSync(incomingRoot, { recursive: true, mode: 0o700 })
  const curlBin = resolveBin("curl", "OMACAST_CURL_BIN")
  const tsBin = resolveBin("tailscale", "OMACAST_TAILSCALE_BIN")

  let mode = "r2"
  let failures = 0

  const emitStatus = (state, detail = "", extra = {}) => {
    emit({
      type: "status",
      state,
      mode,
      detail,
      otherReader: detectOtherReader(),
      unconfirmedCount: countUnconfirmed(),
      lastReceivedPath: readLastReceived(),
      ...extra
    })
  }

  // While a staged file cannot be published, show the error and publish the
  // batch again on each Retry, so no file is left behind in staging.
  const settleBatch = async (pub, stageDir) => {
    for (;;) {
      if (pub.published.length > 0) {
        notifyReceived(pub.published)
        emit({ type: "received", count: pub.published.length, lastPath: pub.published[pub.published.length - 1] })
      }
      if (pub.ok || shuttingDown) return
      emitStatus("error", pub.error)
      await waitForRetryOrMs(0)
      if (shuttingDown) return
      pub = publishStageDir(stageDir, cfg.receiveDir)
    }
  }

  // Recover any leftover staging batches from an earlier crash.
  try {
    for (const batch of fs.readdirSync(incomingRoot)) {
      const bdir = path.join(incomingRoot, batch)
      if (fs.lstatSync(bdir).isDirectory()) {
        await settleBatch(await recoverBatchDir(bdir, cfg.receiveDir, curlBin, cfg.socketPath), bdir)
      }
    }
  } catch {}

  while (!shuttingDown) {
    if (!tsBin) {
      emitStatus("unavailable", "Tailscale is not installed.")
      await waitForRetryOrMs(0)
      continue
    }
    const sockOk = await probeSocket(cfg.socketPath)
    if (!sockOk) {
      emitStatus("not-running", "Tailscale is not running.")
      let watcher = null
      try {
        watcher = fs.watch(path.dirname(cfg.socketPath), () => triggerRetry())
        watcher.on("error", () => triggerRetry())
      } catch {}
      // The watch wakes us early; the timer covers a missing socket dir and a socket
      // created between the probe and the watch, or bound before it listens.
      await waitForRetryOrMs(cfg.notRunningRetryMs)
      if (watcher) try { watcher.close() } catch {}
      continue
    }

    if (mode === "r2" && curlBin) {
      emitStatus("waiting")
      const startedAt = Date.now()
      const res = await runCurlWaiter(curlBin, cfg.socketPath, cfg.pollWaitSec)
      if (shuttingDown) break
      if (Date.now() - startedAt >= 30000) failures = 0

      const outcome = Tailnet.parseWaiterOutput(res.stdout, res.exitCode)
      if (outcome.action === "wait") {
        failures = 0
        continue
      }
      if (outcome.action === "fallback-r1") {
        mode = "r1"
        failures = 0
        continue
      }
      if (outcome.action === "paused-permission") {
        emitStatus("paused-permission", "Run: sudo tailscale set --operator=$USER")
        await waitForRetryOrMs(0)
        failures = 0
        continue
      }
      if (outcome.action === "move") {
        failures = 0
        const sumSize = outcome.files.reduce((acc, f) => acc + (f.Size || 0), 0)
        const needed = sumSize + Tailnet.SPACE_MARGIN_BYTES
        if (!hasEnoughSpace(incomingRoot, needed) || !hasEnoughSpace(cfg.receiveDir, needed)) {
          emitStatus("paused-no-space", "Not enough free disk space to receive files.")
          await waitForRetryOrMs(0)
          continue
        }
        const stageDir = path.join(incomingRoot, crypto.randomUUID())
        fs.mkdirSync(stageDir, { mode: 0o700 })
        fs.writeFileSync(
          path.join(stageDir, ".manifest"),
          JSON.stringify({ files: outcome.files }) + "\n",
          { mode: 0o600 }
        )
        emitStatus("moving", "", { percent: 0 })
        const moved = await runMover(tsBin, stageDir, sumSize, false, (pct) => {
          emit({ type: "progress", percent: pct })
        })
        if (shuttingDown) break
        if (moved.exitCode === 0) {
          const pub = publishStageDir(stageDir, cfg.receiveDir)
          await settleBatch(pub, stageDir)
          continue
        }
        await settleBatch(await recoverBatchDir(stageDir, cfg.receiveDir, curlBin, cfg.socketPath, moved.stdout), stageDir)
      }

      failures++
      if (failures >= Tailnet.MAX_BACKOFF_FAILURES) {
        emitStatus("paused", "Could not reach Tailscale after 5 tries.")
        await waitForRetryOrMs(0)
        failures = 0
      } else {
        const delaySec = Tailnet.BACKOFF_SECONDS[Math.min(failures - 1, Tailnet.BACKOFF_SECONDS.length - 1)]
        await waitForRetryOrMs(delaySec * 1000)
      }
    } else {
      // R1 compatibility mode (strictly after HTTP 400/404/405 or if curl is missing).
      if (!hasEnoughSpace(incomingRoot, Tailnet.SPACE_MARGIN_BYTES) || !hasEnoughSpace(cfg.receiveDir, Tailnet.SPACE_MARGIN_BYTES)) {
        emitStatus("paused-no-space", "Not enough free disk space to receive files.")
        await waitForRetryOrMs(0)
        continue
      }
      const stageDir = path.join(incomingRoot, crypto.randomUUID())
      fs.mkdirSync(stageDir, { mode: 0o700 })
      emitStatus("waiting")
      const moved = await runMover(tsBin, stageDir, 0, true, null)
      if (shuttingDown) break
      if (moved.exitCode === 0) {
        failures = 0
        const pub = publishStageDir(stageDir, cfg.receiveDir)
        await settleBatch(pub, stageDir)
        continue
      }
      await settleBatch(await recoverBatchDir(stageDir, cfg.receiveDir, null, cfg.socketPath, moved.stdout), stageDir)
      failures++
      if (failures >= Tailnet.MAX_BACKOFF_FAILURES) {
        emitStatus("paused", "Could not reach Tailscale after 5 tries.")
        await waitForRetryOrMs(0)
        failures = 0
      } else {
        const delaySec = Tailnet.BACKOFF_SECONDS[Math.min(failures - 1, Tailnet.BACKOFF_SECONDS.length - 1)]
        await waitForRetryOrMs(delaySec * 1000)
      }
    }
  }
}

async function cmdPickPortal(directoryMode) {
  const gdbus = resolveBin("gdbus")
  if (!gdbus) {
    emit({ ok: false, paths: [], error: "No desktop file chooser available." })
    return
  }
  const token = "omacast_" + crypto.randomBytes(8).toString("hex")
  const title = directoryMode ? "Choose Receive Folder" : "Send File to Device"
  const opts = directoryMode
    ? `{'handle_token': <'${token}'>, 'directory': <true>, 'modal': <true>}`
    : `{'handle_token': <'${token}'>, 'multiple': <true>, 'modal': <true>}`

  // Monitor portal Response signal before calling OpenFile so we never miss a fast response.
  const mon = spawn(gdbus, [
    "monitor", "--session",
    "--dest", "org.freedesktop.portal.Desktop"
  ], { stdio: ["ignore", "pipe", "ignore"], detached: true })
  activeChildren.add(mon)

  const call = spawnSync(gdbus, [
    "call", "--session",
    "--dest", "org.freedesktop.portal.Desktop",
    "--object-path", "/org/freedesktop/portal/desktop",
    "--method", "org.freedesktop.portal.FileChooser.OpenFile",
    "", title, opts
  ], { encoding: "utf8", timeout: 5000 })

  const handleMatch = /'([^']*)'/.exec(call.stdout || "")
  if (call.status !== 0 || !handleMatch) {
    killGroup(mon)
    activeChildren.delete(mon)
    emit({ ok: false, paths: [], error: "Could not open file chooser." })
    return
  }
  const handlePath = handleMatch[1]

  const result = await new Promise((resolve) => {
    let buf = ""
    let done = false
    const finish = (res) => {
      if (done) return
      done = true
      killGroup(mon)
      activeChildren.delete(mon)
      resolve(res)
    }
    mon.stdout.on("data", (d) => {
      buf += d.toString("utf8")
      const idx = buf.indexOf(handlePath + ": org.freedesktop.portal.Request.Response")
      if (idx < 0) return
      const slice = buf.slice(idx)
      if (!slice.includes("\n")) return
      const line = slice.slice(0, slice.indexOf("\n"))
      const respMatch = /\(uint32 (\d+),/.exec(line)
      if (!respMatch || respMatch[1] !== "0") {
        return finish({ ok: true, cancelled: true, paths: [] })
      }
      const uris = []
      const re = /'(file:\/\/[^']*)'/g
      let m
      while ((m = re.exec(line)) !== null) uris.push(m[1])
      finish({ ok: true, cancelled: false, paths: Tailnet.parseUriList(uris.join("\n")) })
    })
    mon.on("close", () => finish({ ok: true, cancelled: true, paths: [] }))
  })
  emit(result)
}

async function main() {
  const subcmd = process.argv[2] || ""
  if (subcmd === "status") {
    const tsBin = resolveBin("tailscale", "OMACAST_TAILSCALE_BIN")
    const status = runTailscaleStatus(tsBin)
    const socketOk = await probeSocket(process.env.OMACAST_TAILSCALE_SOCKET || Tailnet.LINUX_SOCKET)
    emit({
      ...status,
      socketOk,
      otherReader: detectOtherReader(),
      unconfirmedCount: countUnconfirmed(),
      unconfirmedDir: path.join(stateRoot(), "unconfirmed"),
      lastReceivedPath: readLastReceived(),
      defaultReceiveDir: defaultReceiveDir()
    })
    return
  }
  if (subcmd === "plan") {
    const body = JSON.parse(readStdinText() || "{}")
    emit(planPaths(body.paths))
    return
  }
  if (subcmd === "send") {
    await cmdSend()
    return
  }
  if (subcmd === "publish-stage") {
    const body = JSON.parse(readStdinText() || "{}")
    emit(publishStageDir(body.stageDir, resolveReceiveDir(body.receiveDir), !!body.forceExdev))
    return
  }
  if (subcmd === "receive-daemon") {
    await cmdReceiveDaemon()
    return
  }
  if (subcmd === "pick-files") {
    await cmdPickPortal(false)
    return
  }
  if (subcmd === "pick-folder") {
    await cmdPickPortal(true)
    return
  }
  emit({ ok: false, error: `Unknown subcommand: ${subcmd}` })
  process.exit(2)
}

main().catch((e) => {
  emit({ ok: false, error: String(e && e.message ? e.message : e) })
  process.exit(1)
})
