#!/usr/bin/env node
import { execFile, execFileSync, spawn } from "node:child_process"
import dns from "node:dns/promises"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)
const Downloads = require("./Downloads.js")

const MAX_HTML_BYTES = 4 * 1024 * 1024
const MAX_TORRENT_BYTES = 10 * 1024 * 1024
const FETCH_TIMEOUT_MS = 25000
const PROCESS_TIMEOUT_MS = 30 * 60 * 1000
const MAX_JOBS = 50
const TRANSCRIBE_TIMEOUT_MS = 6 * 60 * 60 * 1000
const TRANSCRIBE_MAX_OUTPUT = 64 * 1024 * 1024
const PROBE_TIMEOUT_MS = 5000
const YTDLP_PROBE_TIMEOUT_MS = 45_000
const TORRENT_TIMEOUT_MS = 12 * 60 * 60 * 1000
const KILL_GRACE_MS = 3000
const KILL_REAP_MS = 500
const STOP_POLL_MS = 50
// Longer than a stopping worker needs to kill its own stubborn children.
const CANCEL_WAIT_MS = KILL_GRACE_MS + KILL_REAP_MS + 500
const CANCEL_POLL_MS = 25
const LOCK_WAIT_MS = 3000
const LOCK_STALE_MS = 10_000
const INTERRUPTED_ERROR = "Interrupted (worker exited)"
const CANCELLED_DETAIL = "Cancelled by user"
const WORKER_DIR = path.dirname(fileURLToPath(import.meta.url))
const MEDIA_EXT_RE = /\.(mp4|mkv|webm|mov|avi|m4v|mpg|mpeg|ts|flv|wmv|3gp|m4a|m4b|mp3|wav|opus|ogg|oga|flac|aac|wma|aiff?|amr|caf)$/i

function dataDir() {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share")
  return path.join(base, "omacast")
}

function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { fs.chmodSync(dir, 0o700) } catch {}
  return dir
}

function statePaths() {
  const dir = ensurePrivateDir(dataDir())
  return {
    dir,
    queueFile: path.join(dir, "distill-queue.json"),
    jobsFile: path.join(dir, "downloads-state.json")
  }
}

function readJsonFile(file, fallback) {
  try {
    const raw = fs.readFileSync(file, "utf8")
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function writeJsonAtomic(file, obj) {
  const dir = path.dirname(file)
  ensurePrivateDir(dir)
  const tmp = path.join(dir, `.tmp-${process.pid}-${Date.now()}`)
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 })
  fs.renameSync(tmp, file)
}

function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 1) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    // EPERM: the pid exists but belongs to another user.
    return Boolean(err && err.code === "EPERM")
  }
}

// Boot id plus start time: a pid alone is reused after a reboot or a wrap.
function procStartToken(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8")
    const ticks = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]
    const boot = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()
    return ticks && boot ? `${boot}:${ticks}` : ""
  } catch {
    return ""
  }
}

const SELF = { workerPid: process.pid, workerStart: procStartToken(process.pid) }

function workerAlive(entry) {
  if (!isPidAlive(entry.workerPid)) return false
  return !entry.workerStart || procStartToken(entry.workerPid) === entry.workerStart
}

// True only for the current user's process whose argv names `name`
// (argv[0] when argv0Only), so a recycled pid is never signalled.
function processMatches(pid, name, argv0Only) {
  try {
    if (fs.statSync(`/proc/${pid}`).uid !== process.getuid()) return false
    const argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")
    return (argv0Only ? argv.slice(0, 1) : argv).some((arg) => path.basename(arg) === name)
  } catch {
    return false
  }
}

// A zombie has finished: only its parent has yet to reap it.
function isPidRunning(pid) {
  if (!isPidAlive(pid)) return false
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8")
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z"
  } catch {
    return false
  }
}

// The pid of a torrent job's aria2c while that same process still runs, else 0.
function liveAria2(job) {
  const pid = Number(job.pid || 0)
  if (job.kind !== "torrent" || !Number.isInteger(pid) || pid <= 1 || !processMatches(pid, "aria2c", true)) return 0
  return job.pidStart && procStartToken(pid) !== job.pidStart ? 0 : pid
}

// An aria2c that outlived its worker leads its own process group.
function signalGroup(pid, signal) {
  try { process.kill(-pid, signal) } catch {
    try { process.kill(pid, signal) } catch {}
  }
}

const lockSleep = new Int32Array(new SharedArrayBuffer(4))
let lockDepth = 0

function lockIsStale(lockFile) {
  let age = 0
  let owner = []
  try {
    age = Date.now() - fs.statSync(lockFile).mtimeMs
    owner = fs.readFileSync(lockFile, "utf8").trim().split(" ")
  } catch {
    return false
  }
  // No real hold lasts this long: it is one synchronous read and write.
  if (age > LOCK_STALE_MS) return true
  // An empty file is a holder between its create and its write.
  return Boolean(owner[0]) && !workerAlive({ workerPid: Number(owner[0]), workerStart: owner[1] || "" })
}

function breakStaleLock(lockFile) {
  const grave = `${lockFile}.${process.pid}`
  try { fs.renameSync(lockFile, grave) } catch { return false }
  // The lock can change hands between the check and the rename: a live one goes back.
  const stale = lockIsStale(grave)
  if (!stale) {
    try { fs.linkSync(grave, lockFile) } catch {}
  }
  try { fs.unlinkSync(grave) } catch {}
  return stale
}

// One writer at a time for the queue and job files, across worker processes.
// The callback is synchronous, so a held lock never spans an await or a signal.
function withStateLock(fn) {
  if (lockDepth > 0) return fn()
  const lockFile = path.join(statePaths().dir, "downloads-state.lock")
  const token = `${process.pid} ${SELF.workerStart}`
  let waited = 0
  let delay = 5
  while (true) {
    let fd = -1
    try {
      fd = fs.openSync(lockFile, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600)
    } catch (err) {
      if (!err || err.code !== "EEXIST") throw err
    }
    if (fd >= 0) {
      try { fs.writeSync(fd, token) } finally { fs.closeSync(fd) }
      break
    }
    if (lockIsStale(lockFile) && breakStaleLock(lockFile)) continue
    if (waited >= LOCK_WAIT_MS) throw new Error("Downloads state is locked by another process")
    Atomics.wait(lockSleep, 0, 0, delay)
    waited += delay
    delay = Math.min(delay * 2, 100)
  }
  lockDepth++
  try {
    return fn()
  } finally {
    lockDepth--
    try {
      if (fs.readFileSync(lockFile, "utf8") === token) fs.unlinkSync(lockFile)
    } catch {}
  }
}

function reconcileStaleRunning(state) {
  const fix = (list, isJob) => {
    let changed = 0
    for (const entry of Array.isArray(list) ? list : []) {
      if (!entry || entry.status !== "running" || workerAlive(entry)) continue
      entry.status = "interrupted"
      entry.error = INTERRUPTED_ERROR
      if (isJob) entry.detail = INTERRUPTED_ERROR
      entry.updatedAt = Date.now()
      changed++
    }
    return changed
  }
  return { jobs: fix(state && state.jobs, true), items: fix(state && state.items, false) }
}

function loadReconciledState() {
  return withStateLock(() => {
    const { queueFile, jobsFile } = statePaths()
    const queueDoc = readJsonFile(queueFile, { items: [] })
    const jobsDoc = readJsonFile(jobsFile, { jobs: [] })
    const state = {
      items: Array.isArray(queueDoc.items) ? queueDoc.items : [],
      jobs: Array.isArray(jobsDoc.jobs) ? jobsDoc.jobs : []
    }
    const changed = reconcileStaleRunning(state)
    if (changed.items) writeJsonAtomic(queueFile, { items: state.items })
    if (changed.jobs) writeJsonAtomic(jobsFile, { jobs: state.jobs })
    return state
  })
}

// Re-reads the queue for every change, so a link queued or removed while a
// Distill run is active is kept.
function updateQueueItem(id, patch, onlyIf) {
  // A stopping worker leaves the record to whoever stopped it.
  if (stopping) return null
  return withStateLock(() => {
    const { queueFile } = statePaths()
    const doc = readJsonFile(queueFile, { items: [] })
    const items = Array.isArray(doc.items) ? doc.items : []
    const item = items.find((x) => x && x.id === id)
    if (!item || (onlyIf && !onlyIf.includes(item.status))) return null
    Object.assign(item, patch, { updatedAt: Date.now() })
    writeJsonAtomic(queueFile, { items })
    return item
  })
}

const activeChildren = new Set()
const stageDirs = new Set()
let stopping = false

function makeStageDir(prefix, parent = statePaths().dir) {
  const dir = fs.mkdtempSync(path.join(parent, prefix))
  stageDirs.add(dir)
  return dir
}

function dropStageDir(dir) {
  stageDirs.delete(dir)
  fs.rmSync(dir, { recursive: true, force: true })
}

// Children lead their own process group (spawned detached), so the group id is
// the child pid. It is only signalled while the child is unreaped: after that
// the pid may belong to someone else.
function signalChildGroup(child, signal) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return false
  try {
    process.kill(-child.pid, signal)
    return true
  } catch {
    try { return child.kill(signal) } catch { return false }
  }
}

// A reaped leader keeps its group id while any member is left.
function groupAlive(pid) {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

// Detached children do not die with the worker: stop them before leaving.
// SIGTERM, up to KILL_GRACE_MS for the groups to go, SIGKILL for the rest, and
// the stage dirs only once nothing writes into them. A repeated signal is ignored.
function stopAndExit(code) {
  if (stopping) return
  stopping = true
  const groups = [...activeChildren].filter((child) => signalChildGroup(child, "SIGTERM")).map((child) => child.pid)
  let waited = 0
  let killed = false
  const poll = () => {
    const left = groups.filter(groupAlive)
    if (left.length && !killed && waited >= KILL_GRACE_MS) {
      killed = true
      for (const pid of left) {
        try { process.kill(-pid, "SIGKILL") } catch {}
      }
    }
    if (left.length && waited < KILL_GRACE_MS + KILL_REAP_MS) {
      waited += STOP_POLL_MS
      setTimeout(poll, STOP_POLL_MS)
      return
    }
    for (const dir of stageDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
    }
    process.exit(code)
  }
  poll()
}

function readStdin() {
  return new Promise((resolve) => {
    let data = ""
    process.stdin.setEncoding("utf8")
    process.stdin.on("data", (chunk) => { data += chunk })
    process.stdin.on("end", () => resolve(data))
  })
}

function resolveTool(name) {
  const home = os.homedir()
  const candidates = [
    path.join(home, ".local", "bin", name),
    path.join(home, ".cargo", "bin", name),
    "/usr/local/bin/" + name,
    "/usr/bin/" + name
  ]
  const pathDirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean)
  for (const d of pathDirs) candidates.push(path.join(d, name))
  for (const full of candidates) {
    try {
      fs.accessSync(full, fs.constants.X_OK)
      return full
    } catch {}
  }
  return ""
}

function resolveTranscriber() {
  const override = String(process.env.OMACAST_TRANSCRIBE_BIN || "").trim()
  const candidates = override ? [override] : [path.join(WORKER_DIR, "..", "bin", "omacast-transcribe")]
  for (const full of candidates) {
    try {
      fs.accessSync(full, fs.constants.X_OK)
      return full
    } catch {}
  }
  return override ? "" : resolveTool("omacast-transcribe")
}

function probeTranscriber(binPath) {
  const base = { available: false, path: binPath || "", engine: "", model: "", quantization: "", error: "" }
  if (!binPath) return { ...base, error: "omacast-transcribe not found" }
  let out = ""
  try {
    out = execFileSync(binPath, ["--probe"], { encoding: "utf8", timeout: PROBE_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] })
  } catch (err) {
    out = String((err && err.stdout) || "")
    if (!out.trim()) return { ...base, error: String((err && err.stderr) || (err && err.message) || "probe failed").trim().split("\n")[0] }
  }
  try {
    const p = JSON.parse(out.trim().split("\n").pop() || "{}")
    return {
      available: p.available === true,
      path: binPath,
      engine: String(p.engine || ""),
      model: String(p.model || ""),
      quantization: String(p.quantization || ""),
      error: String(p.error || "")
    }
  } catch {
    return { ...base, error: "Invalid probe output" }
  }
}

function localMediaPath(raw, mediaOnly = false) {
  let s = String(raw || "").trim()
  if (!s) return ""
  if (/^file:\/\//i.test(s)) {
    try { s = fileURLToPath(s) } catch { return "" }
  } else if (s === "~" || s.startsWith("~/")) {
    s = path.join(os.homedir(), s.slice(1))
  }
  if (!path.isAbsolute(s)) return ""
  if (mediaOnly && !MEDIA_EXT_RE.test(s)) return ""
  try {
    if (fs.statSync(s).isFile()) return path.resolve(s)
  } catch {}
  return ""
}

function sysctlActive(unit) {
  try {
    const out = execFileSync("systemctl", ["is-active", unit], {
      encoding: "utf8",
      timeout: 1200,
      stdio: ["ignore", "pipe", "ignore"]
    }).trim()
    return out === "active"
  } catch {
    return false
  }
}

function inspectDriverAndProduct(iface) {
  let driver = ""
  let product = ""
  const base = path.join("/sys/class/net", iface)
  try {
    driver = path.basename(fs.realpathSync(path.join(base, "device", "driver")))
  } catch {}
  for (const rel of ["device/product", "device/../product", "device/interface"]) {
    try {
      const p = fs.readFileSync(path.join(base, rel), "utf8").trim()
      if (p) { product = p; break }
    } catch {}
  }
  return { driver, product }
}

function detectInterfaces() {
  const nets = os.networkInterfaces()
  const out = []
  for (const name of Object.keys(nets).sort()) {
    if (name === "lo" || name.startsWith("tailscale")) continue
    const addrs = (nets[name] || [])
      .filter((a) => a && (a.family === "IPv4" || a.family === 4) && !a.internal)
      .map((a) => a.address)
    if (!addrs.length) continue
    let isWifi = false
    try {
      isWifi = fs.existsSync(path.join("/sys/class/net", name, "wireless"))
    } catch {}
    const { driver, product } = inspectDriverAndProduct(name)
    const isIphoneUsb = driver.toLowerCase() === "ipheth" || /iphone/i.test(product)
    out.push({
      name,
      up: true,
      isWifi,
      isIphoneUsb,
      driver,
      product,
      addresses: addrs
    })
  }
  return out
}

function probeNetMerge(binPath) {
  if (!binPath) return { installed: false, path: "", active: false, summary: "Not installed" }
  try {
    const out = execFileSync(binPath, ["status"], {
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "pipe"]
    }).trim()
    const active = /\b(on|active|running|enabled|bonded)\b/i.test(out) && !/\b(off|inactive|stopped|not running)\b/i.test(out)
    return {
      installed: true,
      path: binPath,
      active,
      summary: out.split("\n")[0] || "Ready (net-merge socks / run)"
    }
  } catch (err) {
    const msg = String((err && err.stdout) || (err && err.stderr) || "").trim()
    return {
      installed: true,
      path: binPath,
      active: false,
      summary: msg.split("\n")[0] || "Installed (idle)"
    }
  }
}

function resolveDirs(settings) {
  const home = os.homedir()
  const expand = (p, fb) => {
    const raw = String(p || "").trim()
    if (!raw) return fb
    if (raw === "~") return home
    if (raw.startsWith("~/")) return path.join(home, raw.slice(2))
    return raw
  }
  const downloadDir = expand(settings.downloadDir, path.join(home, "Downloads"))
  const markdownDir = expand(settings.markdownDir, path.join(downloadDir, "Markdown"))
  const distillDir = expand(settings.distillDir, path.join(downloadDir, "Distill", "Raw"))
  return { downloadDir, markdownDir, distillDir }
}

function gatherStatus(rawSettings) {
  const settings = Downloads.normalizeSettings(rawSettings)
  const paths = statePaths()
  const state = loadReconciledState()
  const tools = {
    "yt-dlp": resolveTool("yt-dlp"),
    ffmpeg: resolveTool("ffmpeg"),
    aria2c: resolveTool("aria2c"),
    rsrc: resolveTool("rsrc"),
    "firecrawl-local": resolveTool("firecrawl-local"),
    "net-merge": resolveTool("net-merge"),
    usbmuxd: resolveTool("usbmuxd"),
    transcriber: probeTranscriber(resolveTranscriber())
  }
  const interfaces = detectInterfaces()
  const bondedPair = Downloads.selectBondedPair(interfaces)
  return {
    tools,
    interfaces,
    bondedPair,
    usbmuxdActive: sysctlActive("usbmuxd"),
    netMerge: probeNetMerge(tools["net-merge"]),
    queue: state.items,
    jobs: state.jobs,
    paths: {
      ...resolveDirs(settings),
      stateDir: paths.dir
    }
  }
}

function sendNotify(title, body, urgent = false) {
  if (stopping || process.env.OMACAST_NO_NOTIFY === "1") return
  const omarchyNotify = resolveTool("omarchy-notification-send")
  const notifySend = resolveTool("notify-send")
  const cmd = omarchyNotify || notifySend
  if (!cmd) return
  try {
    const args = omarchyNotify
      ? ["-u", urgent ? "critical" : "normal", title, body]
      : ["-u", urgent ? "critical" : "normal", title, body]
    execFile(cmd, args, { timeout: 2000 }, () => {})
  } catch {}
}

function upsertJob(job) {
  // A stopping worker must not write "failed" over the canceller's "cancelled".
  if (stopping) return
  withStateLock(() => {
    const { jobsFile } = statePaths()
    const doc = readJsonFile(jobsFile, { jobs: [] })
    const list = Array.isArray(doc.jobs) ? doc.jobs : []
    const idx = list.findIndex((x) => x && x.id === job.id)
    const owner = job.status === "running" ? SELF : {}
    if (idx >= 0) list[idx] = { ...list[idx], ...job, ...owner, updatedAt: Date.now() }
    else list.unshift({ ...job, ...owner, startedAt: job.startedAt || Date.now(), updatedAt: Date.now() })
    writeJsonAtomic(jobsFile, { jobs: list.slice(0, MAX_JOBS) })
  })
}

function timedOutError(ms, what) {
  const span = ms >= 3600000 ? `${ms / 3600000} h` : ms >= 60000 ? `${ms / 60000} min` : `${ms / 1000} s`
  return new Error(`Timed out after ${span}: ${what}`)
}

function uniqueDestPath(dir, filename) {
  fs.mkdirSync(dir, { recursive: true })
  const parsed = path.parse(filename)
  let candidate = path.join(dir, filename)
  let n = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${parsed.name} (${n})${parsed.ext}`)
    n++
  }
  return candidate
}

function moveFileSafe(src, destDir, preferredName) {
  const target = uniqueDestPath(destDir, preferredName || path.basename(src))
  try {
    fs.renameSync(src, target)
  } catch (err) {
    if (err && err.code === "EXDEV") {
      fs.copyFileSync(src, target)
      fs.unlinkSync(src)
    } else {
      throw err
    }
  }
  return target
}

// Moves a file or directory into destDir under a name nothing else holds yet.
function moveEntryUnique(src, destDir) {
  const name = path.basename(src)
  const isDir = fs.lstatSync(src).isDirectory()
  const parsed = isDir ? { name, ext: "" } : path.parse(name)
  for (let n = 1; n < 10000; n++) {
    const target = path.join(destDir, n === 1 ? name : `${parsed.name} (${n})${parsed.ext}`)
    try {
      if (isDir) {
        fs.mkdirSync(target)
        try { fs.renameSync(src, target) } catch (err) { try { fs.rmdirSync(target) } catch {} throw err }
      } else {
        try { fs.linkSync(src, target) } catch (err) {
          if (!err || !["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV"].includes(err.code)) throw err
          fs.copyFileSync(src, target, fs.constants.COPYFILE_EXCL)
        }
        fs.unlinkSync(src)
      }
      return target
    } catch (err) {
      if (!err || err.code !== "EEXIST") throw err
    }
  }
  throw new Error("Too many name collisions in " + destDir)
}

async function assertDnsPublic(rawUrl) {
  const v = Downloads.validatePublicUrl(rawUrl)
  if (!v.ok) throw new Error(v.error)
  let resolved = []
  try {
    resolved = await dns.lookup(v.host, { all: true })
  } catch {
    throw new Error("Could not resolve host to a public IP address")
  }
  if (!resolved.length) throw new Error("Could not resolve host address")
  for (const entry of resolved) {
    if (!Downloads.isPublicIp(entry.address)) {
      throw new Error("Blocked non-public destination IP: " + entry.address)
    }
  }
  return v
}

function runProcess(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd || process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      detached: true
    })
    activeChildren.add(child)
    if (typeof opts.onPid === "function" && child.pid) opts.onPid(child.pid)
    let stdout = ""
    let stderr = ""
    let timedOut = false
    let killTimer = null
    const timer = setTimeout(() => {
      timedOut = true
      const groupId = signalChildGroup(child, "SIGTERM") ? child.pid : 0
      killTimer = setTimeout(() => {
        // A helper that ignored SIGTERM keeps the group, and so the id, alive.
        if (groupId) {
          try { process.kill(-groupId, "SIGKILL") } catch {}
        }
        // A descendant outside the group must not hold the pipes open forever.
        child.stdout.destroy()
        child.stderr.destroy()
      }, KILL_GRACE_MS)
    }, opts.timeoutMs || PROCESS_TIMEOUT_MS)
    const settle = () => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      activeChildren.delete(child)
    }

    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    const maxOut = opts.maxOutput || 1024 * 1024
    child.stdout.on("data", (d) => {
      if (stdout.length < maxOut) stdout += d
    })
    child.stderr.on("data", (d) => {
      if (stderr.length < 1024 * 1024) stderr += d
    })
    child.on("error", (err) => {
      settle()
      reject(err)
    })
    child.on("close", (code, signal) => {
      settle()
      // A stopping worker reports no result: the caller never resumes.
      if (!stopping) resolve({ code, signal, timedOut, stdout, stderr })
    })
  })
}

async function fetchPublicBytes(url, maxBytes, headers) {
  let current = url
  for (let hop = 0; hop < 5; hop++) {
    await assertDnsPublic(current)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
    try {
      const resp = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: ctrl.signal,
        headers
      })
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location")
        if (!loc) throw new Error("Empty redirect location")
        current = new URL(loc, current).toString()
        continue
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const reader = resp.body ? resp.body.getReader() : null
      if (!reader) {
        const bytes = Buffer.from(await resp.arrayBuffer())
        if (bytes.byteLength > maxBytes) throw new Error(`Response exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`)
        return { url: current, bytes }
      }
      const chunks = []
      let total = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxBytes) {
          ctrl.abort()
          throw new Error(`Response exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`)
        }
        chunks.push(Buffer.from(value))
      }
      return { url: current, bytes: Buffer.concat(chunks) }
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error("Too many redirects")
}

async function fetchPublicHtml(url) {
  try {
    const res = await fetchPublicBytes(url, MAX_HTML_BYTES, {
      "user-agent": "Mozilla/5.0 (X11; Linux aarch64) Omakast/1.0",
      accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5"
    })
    return { url: res.url, html: res.bytes.toString("utf8") }
  } catch (err) {
    if (err && /Response exceeds 4 MB limit/.test(err.message)) throw new Error("Webpage exceeds 4 MB limit")
    throw err
  }
}

async function assertTrackerPublic(rawUrl) {
  let u
  try {
    u = new URL(String(rawUrl || "").trim())
  } catch {
    throw new Error("Invalid torrent tracker URL")
  }
  const scheme = u.protocol.toLowerCase()
  if (!["http:", "https:", "ws:", "wss:", "udp:"].includes(scheme)) {
    throw new Error("Blocked torrent tracker scheme: " + scheme)
  }
  if (u.username || u.password) throw new Error("Torrent tracker URLs must not contain credentials")
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (!Downloads.isPublicDomain(host)) {
    throw new Error("Blocked non-public torrent tracker host: " + host)
  }
  if (scheme === "udp:") return
  let resolved = []
  try {
    resolved = await dns.lookup(host, { all: true })
  } catch {
    throw new Error("Could not resolve torrent tracker host: " + host)
  }
  if (!resolved.length) throw new Error("Could not resolve torrent tracker host: " + host)
  for (const entry of resolved) {
    if (!Downloads.isPublicIp(entry.address)) {
      throw new Error("Blocked non-public torrent tracker IP: " + entry.address)
    }
  }
}

async function sanitizeMagnet(rawMagnet) {
  const s = String(rawMagnet || "").trim()
  const qIdx = s.indexOf("?")
  if (qIdx < 0) throw new Error("Invalid magnet link")
  const prefix = s.slice(0, qIdx + 1)
  const parts = s.slice(qIdx + 1).split("&")
  const kept = []
  const trackers = []
  for (const part of parts) {
    if (!part) continue
    const eq = part.indexOf("=")
    const rawKey = eq >= 0 ? part.slice(0, eq) : part
    const rawVal = eq >= 0 ? part.slice(eq + 1) : ""
    let decodedKey = rawKey
    try { decodedKey = decodeURIComponent(rawKey) } catch {}
    const k = decodedKey.toLowerCase()
    // Strip BEP-19/BEP-9 HTTP web seeds and external source URLs to prevent blind-GET SSRF.
    if (/^(ws|xs|as)(\.\d+)?$/.test(k)) continue
    if (/^tr(\.\d+)?$/.test(k)) {
      let trVal = rawVal
      try { trVal = decodeURIComponent(rawVal.replace(/\+/g, "%20")) } catch {}
      trackers.push(trVal)
    }
    kept.push(part)
  }
  for (const tr of trackers) await assertTrackerPublic(tr)
  return prefix + kept.join("&")
}

function parseBencodeValue(buf, pos, depth = 0) {
  if (depth > 64 || pos >= buf.length) throw new Error("Invalid torrent bencode")
  const c = buf[pos]
  if (c === 0x69) { // 'i'
    const end = buf.indexOf(0x65, pos + 1)
    if (end < 0) throw new Error("Invalid torrent integer")
    const raw = buf.subarray(pos + 1, end).toString("ascii")
    if (!/^(0|-?[1-9]\d*)$/.test(raw)) throw new Error("Invalid torrent integer")
    return { type: "int", value: Number(raw), end: end + 1 }
  }
  if (c === 0x6c) { // 'l'
    const items = []
    let cur = pos + 1
    while (cur < buf.length && buf[cur] !== 0x65) {
      const item = parseBencodeValue(buf, cur, depth + 1)
      items.push(item)
      cur = item.end
    }
    if (cur >= buf.length || buf[cur] !== 0x65) throw new Error("Unterminated torrent list")
    return { type: "list", value: items, end: cur + 1 }
  }
  if (c === 0x64) { // 'd'
    const entries = []
    let cur = pos + 1
    while (cur < buf.length && buf[cur] !== 0x65) {
      const entryStart = cur
      const key = parseBencodeValue(buf, cur, depth + 1)
      if (key.type !== "bytes") throw new Error("Torrent dictionary key must be bytes")
      const val = parseBencodeValue(buf, key.end, depth + 1)
      entries.push({ key: key.value.toString("utf8"), start: entryStart, end: val.end, val })
      cur = val.end
    }
    if (cur >= buf.length || buf[cur] !== 0x65) throw new Error("Unterminated torrent dictionary")
    return { type: "dict", value: entries, end: cur + 1 }
  }
  if (c >= 0x30 && c <= 0x39) {
    const colon = buf.indexOf(0x3a, pos)
    if (colon < 0) throw new Error("Invalid torrent byte string")
    const lenStr = buf.subarray(pos, colon).toString("ascii")
    if (!/^(0|[1-9]\d*)$/.test(lenStr)) throw new Error("Invalid torrent byte string length")
    const len = Number(lenStr)
    const start = colon + 1
    const end = start + len
    if (end > buf.length) throw new Error("Truncated torrent byte string")
    return { type: "bytes", value: buf.subarray(start, end), end }
  }
  throw new Error("Unexpected token in torrent bencode")
}

function sanitizeTorrentBuffer(buf) {
  const root = parseBencodeValue(buf, 0, 0)
  if (root.type !== "dict" || root.end !== buf.length) {
    throw new Error("Invalid .torrent metainfo")
  }
  const keptSlices = []
  const trackers = []
  let hasInfo = false
  let stripped = false
  for (const entry of root.value) {
    if (entry.key === "url-list" || entry.key === "httpseeds") {
      stripped = true
      continue
    }
    if (entry.key === "info" && entry.val.type === "dict") hasInfo = true
    if (entry.key === "announce" && entry.val.type === "bytes") {
      trackers.push(entry.val.value.toString("utf8"))
    }
    if (entry.key === "announce-list" && entry.val.type === "list") {
      for (const tier of entry.val.value) {
        if (tier.type !== "list") continue
        for (const item of tier.value) {
          if (item.type === "bytes") trackers.push(item.value.toString("utf8"))
        }
      }
    }
    // Keep raw top-level key/value bytes verbatim so `info` and its info_hash never change.
    keptSlices.push(buf.subarray(entry.start, entry.end))
  }
  if (!hasInfo) throw new Error("Torrent metainfo is missing info dictionary")
  const bytes = stripped ? Buffer.concat([Buffer.from("d"), ...keptSlices, Buffer.from("e")]) : buf
  return { bytes, stripped, trackers }
}

async function runMediaDownload(kind, url, destDir, settings, job, tools = {}) {
  const ytdlp = tools.ytdlp || resolveTool("yt-dlp")
  if (!ytdlp) throw new Error("yt-dlp is not installed")
  const aria2c = settings.fastDownloads ? resolveTool("aria2c") : ""
  const bondedPair = settings.bonding ? Downloads.selectBondedPair(detectInterfaces()) : null

  const stageDir = makeStageDir(".stage-media-")
  try {
    const outTpl = path.join(stageDir, "%(title).120B.%(ext)s")
    const baseOpts = {
      audioFormat: settings.audioFormat,
      fastDownloads: settings.fastDownloads,
      aria2Path: aria2c,
      bondedPair: aria2c ? bondedPair : null,
      outputTemplate: outTpl,
      skipAria2: false
    }
    let args = Downloads.buildYtDlpArgs(kind, url, baseOpts)
    args = args.slice(0, -2).concat(["--print", "after_move:filepath", "--", url])

    upsertJob({ ...job, bonded: Boolean(aria2c && bondedPair), status: "running", detail: bondedPair ? "Downloading via Wi-Fi + iPhone" : "Downloading..." })
    let res = await runProcess(ytdlp, args)
    if (!res.timedOut && res.code !== 0 && aria2c && /youtube\.com|youtu\.be/i.test(url) && /403/.test(res.stderr)) {
      const retryOpts = { ...baseOpts, skipAria2: true, bondedPair: null }
      const retryArgs = Downloads.buildYtDlpArgs(kind, url, retryOpts).slice(0, -2).concat(["--print", "after_move:filepath", "--", url])
      res = await runProcess(ytdlp, retryArgs)
    }
    if (res.timedOut) throw timedOutError(PROCESS_TIMEOUT_MS, "yt-dlp download")
    if (res.code !== 0) {
      throw new Error(res.stderr.trim().split("\n").slice(-2).join(" ") || `yt-dlp failed (${res.code})`)
    }
    const lines = res.stdout.trim().split("\n").map((s) => s.trim()).filter(Boolean)
    let produced = lines.length ? lines[lines.length - 1] : ""
    if (!produced || !fs.existsSync(produced)) {
      const files = fs.readdirSync(stageDir).filter((f) => !f.endsWith(".part") && !f.endsWith(".ytdl"))
      if (!files.length) throw new Error("No output file produced by yt-dlp")
      produced = path.join(stageDir, files[0])
    }
    job.title = path.parse(produced).name || job.title
    return moveFileSafe(produced, destDir, path.basename(produced))
  } finally {
    dropStageDir(stageDir)
  }
}

async function transcribeLocally(bin, mediaPath, settings) {
  const args = [mediaPath, "--json"]
  if (settings.timestamps) args.push("--timestamps")
  const res = await runProcess(bin, args, { timeoutMs: TRANSCRIBE_TIMEOUT_MS, maxOutput: TRANSCRIBE_MAX_OUTPUT })
  if (res.timedOut) throw new Error("Local transcription timed out")
  if (res.code !== 0) {
    throw new Error("Local transcription failed: " + (res.stderr.trim().split("\n").slice(-2).join(" ") || `exit ${res.code}`))
  }
  let parsed
  try { parsed = JSON.parse(res.stdout.trim().split("\n").pop() || "") } catch {
    throw new Error("Local transcription returned invalid JSON")
  }
  const body = Downloads.formatTranscriptSegments(parsed.segments, settings.timestamps) || String(parsed.text || "").trim()
  if (!body) throw new Error("Local transcription produced no speech")
  return {
    body,
    engine: String(parsed.engine || ""),
    model: [parsed.model, parsed.quantization].filter(Boolean).join(" ")
  }
}

function localDateStamp() {
  const d = new Date()
  const p2 = (n) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
}

function writeTranscriptDoc(destDir, title, source, body, extra = {}) {
  const doc = Downloads.formatMarkdownDocument({
    title,
    source,
    kind: "transcript",
    date: localDateStamp(),
    method: extra.method,
    engine: extra.engine,
    model: extra.model,
    body
  })
  const outPath = uniqueDestPath(destDir, Downloads.sanitizeFilename(title, "md"))
  fs.writeFileSync(outPath, doc, "utf8")
  return outPath
}

async function runTranscriptDownload(url, destDir, settings, job, tools = {}) {
  const transcriberBin = () => {
    const bin = tools.transcriber !== undefined ? tools.transcriber : resolveTranscriber()
    if (!bin) throw new Error("Local transcriber (omacast-transcribe) is not installed")
    return bin
  }
  const local = localMediaPath(url)
  if (local) {
    job.title = path.basename(local)
    upsertJob({ ...job, status: "running", detail: "Transcribing local file (local STT)..." })
    const stt = await transcribeLocally(transcriberBin(), local, settings)
    return writeTranscriptDoc(destDir, path.parse(local).name || "Transcript", local, stt.body, { method: "local-stt", engine: stt.engine, model: stt.model })
  }

  // Every caller gets the SSRF check here: the Distill queue runs stored URLs.
  await assertDnsPublic(url)
  const ytdlp = tools.ytdlp || resolveTool("yt-dlp")
  if (!ytdlp) throw new Error("yt-dlp is not installed")
  const stageDir = makeStageDir(".stage-tx-")
  try {
    upsertJob({ ...job, status: "running", detail: "Fetching metadata and subtitles..." })
    const metaRes = await runProcess(ytdlp, ["--skip-download", "--no-playlist", "--print", "%(.{id,title,fulltitle,language})j", "--", url], { timeoutMs: YTDLP_PROBE_TIMEOUT_MS })
    if (metaRes.timedOut) throw new Error("Timed out fetching video metadata")
    if (metaRes.code !== 0) {
      throw new Error(metaRes.stderr.trim().split("\n").slice(-2).join(" ") || "Failed to fetch video metadata")
    }
    let meta = {}
    try { meta = JSON.parse(metaRes.stdout.trim().split("\n")[0] || "{}") } catch {}
    const title = meta.title || meta.fulltitle || meta.id || "Transcript"
    if (meta.title || meta.fulltitle) {
      job.title = String(title)
      upsertJob({ ...job, status: "running", detail: "Fetching subtitles..." })
    }
    const lang = meta.language || "en"
    const baseLang = String(lang).split("-")[0] || "en"

    const trySubs = async (automatic) => {
      const args = [
        "--skip-download", "--no-playlist",
        automatic ? "--write-auto-subs" : "--write-subs",
        "--sub-langs", automatic ? `${baseLang}-orig,${baseLang},en` : `${lang},${baseLang},en,all,-live_chat`,
        "--sub-format", "vtt/srt/best",
        "-o", path.join(stageDir, "cap.%(ext)s"),
        "--", url
      ]
      await runProcess(ytdlp, args, { timeoutMs: YTDLP_PROBE_TIMEOUT_MS })
      const capFiles = fs.readdirSync(stageDir).filter((f) => /\.(vtt|srt)$/i.test(f))
      if (!capFiles.length) return ""
      const raw = fs.readFileSync(path.join(stageDir, capFiles[0]), "utf8")
      return Downloads.foldCaptions(raw, automatic, settings.timestamps)
    }

    let body = await trySubs(false)
    if (!body) body = await trySubs(true)
    if (body) return writeTranscriptDoc(destDir, title, url, body)

    const bin = transcriberBin()
    const audioDir = makeStageDir(".stage-stt-")
    try {
      upsertJob({ ...job, status: "running", detail: "No captions — downloading audio for local STT..." })
      const dl = await runProcess(ytdlp, [
        "--no-playlist", "--no-mtime", "--no-part",
        "-f", "bestaudio/best",
        "-o", path.join(audioDir, "audio.%(ext)s"),
        "--print", "after_move:filepath",
        "--", url
      ])
      if (dl.timedOut) throw timedOutError(PROCESS_TIMEOUT_MS, "audio download for local STT (no captions found)")
      if (dl.code !== 0) {
        throw new Error("No captions found and audio download failed: " + (dl.stderr.trim().split("\n").slice(-2).join(" ") || `yt-dlp exit ${dl.code}`))
      }
      const printed = dl.stdout.trim().split("\n").map((x) => x.trim()).filter(Boolean).pop() || ""
      const audioPath = printed && path.dirname(path.resolve(printed)) === audioDir && fs.existsSync(printed)
        ? printed
        : (fs.readdirSync(audioDir).filter((f) => !/\.(part|ytdl)$/.test(f)).map((f) => path.join(audioDir, f))[0] || "")
      if (!audioPath) throw new Error("No captions found and yt-dlp produced no audio file")
      upsertJob({ ...job, status: "running", detail: "Transcribing audio locally (local STT)..." })
      const stt = await transcribeLocally(bin, audioPath, settings)
      return writeTranscriptDoc(destDir, title, url, stt.body, { method: "local-stt", engine: stt.engine, model: stt.model })
    } finally {
      dropStageDir(audioDir)
    }
  } finally {
    dropStageDir(stageDir)
  }
}

async function runWebpageDownload(url, destDir, job, tools = {}) {
  await assertDnsPublic(url)
  upsertJob({ ...job, status: "running", detail: "Saving webpage as Markdown..." })

  const rsrc = tools.rsrc !== undefined ? tools.rsrc : resolveTool("rsrc")
  const firecrawl = tools.firecrawl !== undefined ? tools.firecrawl : resolveTool("firecrawl-local")
  let title = ""
  let markdown = ""

  if (rsrc && /^https?:\/\/(www\.)?(x\.com|twitter\.com)\//i.test(url)) {
    try {
      const r = await runProcess(rsrc, ["x", "read", url], { timeoutMs: 30000 })
      if (r.code === 0 && r.stdout.trim()) {
        const parsed = JSON.parse(r.stdout)
        if (parsed && parsed.data) {
          title = parsed.data.title || parsed.data.author || "X Post"
          markdown = parsed.data.markdown || parsed.data.text || ""
        }
      }
    } catch {}
  }

  if (!markdown && firecrawl) {
    try {
      const fc = await runProcess(firecrawl, ["scrape", url, "--markdown", "--public-only"], { timeoutMs: 45000 })
      if (fc.code === 0 && fc.stdout.trim().length >= 80) {
        markdown = fc.stdout.trim()
        const h1 = markdown.match(/^#\s+(.+)$/m)
        title = h1 ? h1[1].trim() : new URL(url).hostname
      }
    } catch {}
  }

  if (!markdown) {
    const fetched = await fetchPublicHtml(url)
    const conv = Downloads.htmlToMarkdown(fetched.html, fetched.url)
    if (!conv.ok) throw new Error(conv.error || "Could not extract article text")
    title = conv.title
    markdown = conv.markdown
  }

  const finalTitle = title || new URL(url).hostname || "Webpage"
  if (title) job.title = String(title)
  const doc = Downloads.formatMarkdownDocument({
    title: finalTitle,
    source: url,
    kind: "webpage",
    date: localDateStamp(),
    body: markdown
  })
  const outPath = uniqueDestPath(destDir, Downloads.sanitizeFilename(finalTitle, "md"))
  fs.writeFileSync(outPath, doc, "utf8")
  return outPath
}

async function runTorrentDownload(sourceInput, downloadDir, settings, job, tools = {}) {
  const aria2c = tools.aria2c || resolveTool("aria2c")
  if (!aria2c) throw new Error("aria2c is not installed")
  const parsed = Downloads.parseTorrentInput(sourceInput)
  if (!parsed.ok) throw new Error(parsed.error)

  let target = parsed.value
  let stageDir = ""
  let dataDir = ""
  const writeSanitizedTorrent = (bytes) => {
    stageDir = makeStageDir(".stage-torrent-")
    const tmp = path.join(stageDir, "sanitized.torrent")
    fs.writeFileSync(tmp, bytes, { mode: 0o600 })
    return tmp
  }

  try {
    if (parsed.type === "magnet") {
      target = await sanitizeMagnet(parsed.value)
    } else if (parsed.type === "file") {
      if (!fs.existsSync(parsed.value)) {
        throw new Error("Torrent file does not exist: " + parsed.value)
      }
      const st = fs.statSync(parsed.value)
      if (!st.isFile() || st.size > MAX_TORRENT_BYTES) {
        throw new Error("Torrent file exceeds 10 MB limit")
      }
      const clean = sanitizeTorrentBuffer(fs.readFileSync(parsed.value))
      for (const tr of clean.trackers) await assertTrackerPublic(tr)
      if (clean.stripped) target = writeSanitizedTorrent(clean.bytes)
    } else if (parsed.type === "remote") {
      const fetched = await fetchPublicBytes(parsed.value, MAX_TORRENT_BYTES, {
        "user-agent": "Mozilla/5.0 (X11; Linux aarch64) Omakast/1.0",
        accept: "application/x-bittorrent,application/octet-stream;q=0.9,*/*;q=0.5"
      })
      const clean = sanitizeTorrentBuffer(fetched.bytes)
      for (const tr of clean.trackers) await assertTrackerPublic(tr)
      target = writeSanitizedTorrent(clean.bytes)
    }

    fs.mkdirSync(downloadDir, { recursive: true })
    // aria2c's --check-integrity rewrites same-named files, so it only ever sees an empty dir.
    dataDir = makeStageDir(".stage-torrent-", downloadDir)
    const bondedPair = settings.bonding ? Downloads.selectBondedPair(detectInterfaces()) : null
    const args = Downloads.buildAria2TorrentArgs(target, { downloadDir: dataDir, bondedPair })

    upsertJob({
      ...job,
      url: parsed.type === "magnet" ? "magnet:..." : parsed.value,
      bonded: Boolean(bondedPair),
      status: "running",
      detail: bondedPair ? `Downloading via ${bondedPair.wifi} + ${bondedPair.iphone}` : "Downloading via aria2c"
    })

    const res = await runProcess(aria2c, args, {
      timeoutMs: TORRENT_TIMEOUT_MS,
      // The start token ties the pid to this aria2c: cancel never signals a recycled pid.
      onPid: (pid) => upsertJob({ ...job, pid, pidStart: procStartToken(pid), status: "running" })
    })
    if (res.timedOut) throw timedOutError(TORRENT_TIMEOUT_MS, "aria2c torrent download")
    if (res.code !== 0) {
      throw new Error(res.stderr.trim().split("\n").slice(-2).join(" ") || `aria2c exited with ${res.code}`)
    }
    try {
      for (const name of fs.readdirSync(dataDir)) {
        if (!name.endsWith(".aria2")) moveEntryUnique(path.join(dataDir, name), downloadDir)
      }
    } catch (err) {
      // Keep the finished data where it is rather than deleting it with the stage dir.
      stageDirs.delete(dataDir)
      const kept = dataDir
      dataDir = ""
      throw new Error(`Could not move finished torrent out of ${kept}: ${err && err.message ? err.message : err}`)
    }
    return downloadDir
  } finally {
    if (stageDir) dropStageDir(stageDir)
    if (dataDir) dropStageDir(dataDir)
  }
}

function cmdQueueAdd(rawText) {
  const urls = Downloads.extractHttpUrls(rawText)
  const localFiles = String(rawText || "").split(/\r?\n/).map((line) => localMediaPath(line, true)).filter(Boolean)
  if (!urls.length && !localFiles.length) {
    return { ok: false, error: "No public HTTP/HTTPS URLs or local media files found" }
  }
  return withStateLock(() => {
    const { queueFile } = statePaths()
    const { items } = loadReconciledState()
    const pending = new Map(items.filter((x) => x && ["queued", "running", "interrupted"].includes(x.status)).map((x) => [x.url, x]))
    const added = []
    for (const url of urls.concat(localFiles)) {
      const known = pending.get(url)
      if (known) {
        if (known.status !== "interrupted") continue
        Object.assign(known, { status: "queued", error: "", updatedAt: Date.now() })
        added.push(known)
        continue
      }
      const entry = {
        id: "q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
        url,
        kind: localFiles.includes(url) || Downloads.isMediaUrl(url) ? "transcript" : "webpage",
        status: "queued",
        outputPath: "",
        error: "",
        addedAt: Date.now(),
        updatedAt: Date.now()
      }
      pending.set(url, entry)
      items.unshift(entry)
      added.push(entry)
    }
    writeJsonAtomic(queueFile, { items })
    return {
      ok: true,
      addedCount: added.length,
      totalQueued: items.filter((x) => x && (x.status === "queued" || x.status === "interrupted")).length,
      added
    }
  })
}

function cmdQueueMutate(mode, id) {
  return withStateLock(() => {
    const { queueFile } = statePaths()
    const doc = readJsonFile(queueFile, { items: [] })
    let items = Array.isArray(doc.items) ? doc.items : []
    if (mode === "remove" && id) {
      items = items.filter((x) => x && x.id !== id)
    } else if (mode === "clear-done") {
      items = items.filter((x) => x && x.status !== "done" && x.status !== "failed")
    } else if (mode === "clear-all") {
      items = []
    }
    writeJsonAtomic(queueFile, { items })
    return { ok: true, remaining: items.length }
  })
}

// The one cancel path ("cancel-torrents" is its old name). Every pid is checked
// for owner and argv before a signal, and a worker is stopped before its record
// is written, so "cancelled" is the last word.
async function cmdCancelActive() {
  const jobIds = new Set()
  const itemIds = new Set()
  const signalled = new Set()
  const orphans = new Map()
  const stopWorker = (entry) => {
    const pid = Number(entry.workerPid || 0)
    if (pid === process.pid || signalled.has(pid)) return signalled.has(pid)
    if (!workerAlive(entry) || !processMatches(pid, "download-worker.mjs", false)) return false
    // The worker's own handler stops its children; its group is never
    // signalled, because the worker shares that group with its parent.
    try { process.kill(pid, "SIGTERM") } catch { return false }
    signalled.add(pid)
    return true
  }
  withStateLock(() => {
    const before = loadReconciledState()
    for (const job of before.jobs) {
      if (!job) continue
      // A torrent whose worker died is "interrupted" by now, while its aria2c
      // downloads on: that one is still active.
      const aria = liveAria2(job)
      if (job.status !== "running" && !(job.status === "interrupted" && aria)) continue
      jobIds.add(job.id)
      if (!stopWorker(job) && aria) {
        signalGroup(aria, "SIGTERM")
        orphans.set(aria, job)
      }
    }
    for (const item of before.items) {
      if (!item || item.status !== "running") continue
      itemIds.add(item.id)
      stopWorker(item)
    }
  })

  // A stopped worker writes nothing more: wait for it, then record the result.
  // An aria2c that ignores SIGTERM for KILL_GRACE_MS is killed.
  let killed = false
  for (let waited = 0; waited < CANCEL_WAIT_MS; waited += CANCEL_POLL_MS) {
    const left = [...orphans].filter(([pid, job]) => liveAria2(job) === pid).map(([pid]) => pid)
    if (left.length && !killed && waited >= KILL_GRACE_MS) {
      killed = true
      for (const pid of left) signalGroup(pid, "SIGKILL")
    }
    if (!left.length && ![...signalled].some(isPidRunning)) break
    await new Promise((resolve) => setTimeout(resolve, CANCEL_POLL_MS))
  }

  return withStateLock(() => {
    const { queueFile, jobsFile } = statePaths()
    const jobsDoc = readJsonFile(jobsFile, { jobs: [] })
    const jobs = Array.isArray(jobsDoc.jobs) ? jobsDoc.jobs : []
    const cancelledJobs = new Set()
    for (const job of jobs) {
      if (!job || !jobIds.has(job.id) || !["running", "interrupted"].includes(job.status)) continue
      Object.assign(job, { status: "cancelled", detail: CANCELLED_DETAIL, error: "", updatedAt: Date.now() })
      cancelledJobs.add(job.id)
    }
    if (cancelledJobs.size) writeJsonAtomic(jobsFile, { jobs })
    const queueDoc = readJsonFile(queueFile, { items: [] })
    const items = Array.isArray(queueDoc.items) ? queueDoc.items : []
    let requeued = 0
    let cancelledQueueOnly = 0
    for (const item of items) {
      if (!item || !itemIds.has(item.id) || item.status !== "running") continue
      // Interrupted, not dropped: the next Distill run takes the link again.
      Object.assign(item, { status: "interrupted", error: CANCELLED_DETAIL, updatedAt: Date.now() })
      requeued++
      // A Distill item gets its job record only after its DNS check.
      if (!cancelledJobs.has("distill-" + item.id)) cancelledQueueOnly++
    }
    if (requeued) writeJsonAtomic(queueFile, { items })
    const cancelled = cancelledJobs.size + cancelledQueueOnly
    if (cancelled > 0) sendNotify("Downloads cancelled", `Stopped ${cancelled} active job(s)`)
    return { ok: true, cancelled }
  })
}

async function cmdRun(payload, tools = {}) {
  const kind = String(payload && payload.kind || "")
  const source = String(payload && payload.source || "").trim()
  const settings = Downloads.normalizeSettings(payload && payload.config)
  const dirs = resolveDirs(settings)
  const jobId = "job-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7)

  const job = { id: jobId, kind, title: kind.toUpperCase(), url: source, status: "running", bonded: false, detail: "Starting...", outputPath: "", error: "" }
  try {
    let outPath = ""
    if (kind === "video" || kind === "audio") {
      const targetUrl = Downloads.extractHttpUrls(source)[0] || source
      await assertDnsPublic(targetUrl)
      job.url = targetUrl
      job.title = targetUrl
      outPath = await runMediaDownload(kind, targetUrl, dirs.downloadDir, settings, job, tools)
    } else if (kind === "transcript") {
      const local = localMediaPath(source)
      const targetUrl = local || Downloads.extractHttpUrls(source)[0] || source
      job.url = targetUrl
      job.title = local ? path.basename(local) : targetUrl
      outPath = await runTranscriptDownload(targetUrl, dirs.markdownDir, settings, job, tools)
    } else if (kind === "webpage") {
      const targetUrl = Downloads.extractHttpUrls(source)[0] || source
      await assertDnsPublic(targetUrl)
      job.url = targetUrl
      job.title = targetUrl
      outPath = await runWebpageDownload(targetUrl, dirs.markdownDir, job, tools)
    } else if (kind === "torrent") {
      outPath = await runTorrentDownload(source, dirs.downloadDir, settings, job, tools)
    } else {
      throw new Error("Unsupported download kind: " + kind)
    }
    upsertJob({ ...job, status: "done", outputPath: outPath, detail: "Saved to " + outPath, error: "" })
    sendNotify("Download complete", path.basename(outPath) || outPath)
    return { ok: true, id: jobId, outputPath: outPath }
  } catch (err) {
    const message = String(err && err.message ? err.message : err)
    upsertJob({ ...job, status: "failed", detail: message, error: message })
    sendNotify("Download failed", message, true)
    return { ok: false, id: jobId, error: message }
  }
}

async function cmdDistillRun(payload, tools = {}) {
  const settings = Downloads.normalizeSettings(payload && payload.config)
  const dirs = resolveDirs(settings)
  const runnable = ["queued", "interrupted"]
  const pending = loadReconciledState().items.filter((x) => x && runnable.includes(x.status))
  if (!pending.length) {
    sendNotify("Distill Queue", "No queued links to process")
    return { ok: true, processed: 0, succeeded: 0, failed: 0 }
  }

  let succeeded = 0
  let failed = 0
  for (const item of pending) {
    // Skips a link that was removed, or taken by another run, in the meantime.
    if (!updateQueueItem(item.id, { status: "running", error: "", ...SELF }, runnable)) continue

    const job = { id: "distill-" + item.id, kind: item.kind, title: item.url, url: item.url, status: "running", bonded: false, detail: "Distilling..." }
    try {
      const outPath = item.kind === "transcript"
        ? await runTranscriptDownload(item.url, dirs.distillDir, settings, job, tools)
        : await runWebpageDownload(item.url, dirs.distillDir, job, tools)
      updateQueueItem(item.id, { status: "done", outputPath: outPath, error: "" })
      upsertJob({ ...job, status: "done", outputPath: outPath, detail: "Distilled to " + outPath })
      succeeded++
    } catch (err) {
      const message = String(err && err.message ? err.message : err)
      updateQueueItem(item.id, { status: "failed", error: message })
      upsertJob({ ...job, status: "failed", detail: message, error: message })
      failed++
    }
  }
  sendNotify("Distill finished", `${succeeded} saved, ${failed} failed`, failed > 0)
  return { ok: true, processed: succeeded + failed, succeeded, failed }
}

async function main() {
  const cmd = process.argv[2] || "status"
  if (cmd === "status") {
    const stdin = process.stdin.isTTY ? "" : await readStdin()
    let cfg = {}
    if (stdin.trim()) {
      try { cfg = JSON.parse(stdin) } catch {}
    }
    console.log(JSON.stringify(gatherStatus(cfg)))
    return
  }
  if (cmd === "queue-add") {
    const text = await readStdin()
    console.log(JSON.stringify(cmdQueueAdd(text)))
    return
  }
  if (cmd === "queue-remove") {
    console.log(JSON.stringify(cmdQueueMutate("remove", process.argv[3] || "")))
    return
  }
  if (cmd === "queue-clear-done") {
    console.log(JSON.stringify(cmdQueueMutate("clear-done", "")))
    return
  }
  if (cmd === "queue-clear-all") {
    console.log(JSON.stringify(cmdQueueMutate("clear-all", "")))
    return
  }
  if (cmd === "cancel-active" || cmd === "cancel-torrents") {
    console.log(JSON.stringify(await cmdCancelActive()))
    return
  }
  if (cmd === "run") {
    const raw = await readStdin()
    const payload = JSON.parse(raw || "{}")
    const res = await cmdRun(payload)
    console.log(JSON.stringify(res))
    if (!res.ok) process.exitCode = 1
    return
  }
  if (cmd === "distill-run") {
    const raw = await readStdin()
    const payload = raw.trim() ? JSON.parse(raw) : {}
    const res = await cmdDistillRun(payload)
    console.log(JSON.stringify(res))
    return
  }
  console.error("Unknown subcommand: " + cmd)
  process.exitCode = 2
}

export { gatherStatus, cmdRun, runTorrentDownload, cmdDistillRun, cmdQueueAdd, cmdCancelActive, reconcileStaleRunning, runProcess, stopAndExit, runTranscriptDownload, resolveTranscriber, probeTranscriber, localMediaPath }

let isMain = false
try { isMain = Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch {}
if (isMain) {
  process.on("SIGTERM", () => stopAndExit(143))
  process.on("SIGINT", () => stopAndExit(130))
  process.on("SIGHUP", () => stopAndExit(129))
  main().catch((err) => {
    console.error(String(err && err.stack ? err.stack : err))
    process.exitCode = 1
  })
}
