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
const FETCH_TIMEOUT_MS = 25000
const PROCESS_TIMEOUT_MS = 30 * 60 * 1000
const MAX_JOBS = 50
const TRANSCRIBE_TIMEOUT_MS = 6 * 60 * 60 * 1000
const TRANSCRIBE_MAX_OUTPUT = 64 * 1024 * 1024
const PROBE_TIMEOUT_MS = 5000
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
  const queueDoc = readJsonFile(paths.queueFile, { items: [] })
  const jobsDoc = readJsonFile(paths.jobsFile, { jobs: [] })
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
    queue: Array.isArray(queueDoc.items) ? queueDoc.items : [],
    jobs: Array.isArray(jobsDoc.jobs) ? jobsDoc.jobs : [],
    paths: {
      ...resolveDirs(settings),
      stateDir: paths.dir
    }
  }
}

function sendNotify(title, body, urgent = false) {
  if (process.env.OMACAST_NO_NOTIFY === "1") return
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
  const { jobsFile } = statePaths()
  const doc = readJsonFile(jobsFile, { jobs: [] })
  const list = Array.isArray(doc.jobs) ? doc.jobs : []
  const idx = list.findIndex((x) => x && x.id === job.id)
  if (idx >= 0) list[idx] = { ...list[idx], ...job, updatedAt: Date.now() }
  else list.unshift({ ...job, startedAt: job.startedAt || Date.now(), updatedAt: Date.now() })
  writeJsonAtomic(jobsFile, { jobs: list.slice(0, MAX_JOBS) })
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
      shell: false
    })
    if (typeof opts.onPid === "function" && child.pid) opts.onPid(child.pid)
    let stdout = ""
    let stderr = ""
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill("SIGTERM") } catch {}
    }, opts.timeoutMs || PROCESS_TIMEOUT_MS)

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
      clearTimeout(timer)
      reject(err)
    })
    child.on("close", (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, timedOut, stdout, stderr })
    })
  })
}

async function fetchPublicHtml(url) {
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
        headers: {
          "user-agent": "Mozilla/5.0 (X11; Linux aarch64) Omakast/1.0",
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5"
        }
      })
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location")
        if (!loc) throw new Error("Empty redirect location")
        current = new URL(loc, current).toString()
        continue
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const reader = resp.body ? resp.body.getReader() : null
      if (!reader) return { url: current, html: await resp.text() }
      const chunks = []
      let total = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > MAX_HTML_BYTES) {
          ctrl.abort()
          throw new Error("Webpage exceeds 4 MB limit")
        }
        chunks.push(Buffer.from(value))
      }
      return { url: current, html: Buffer.concat(chunks).toString("utf8") }
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error("Too many redirects")
}

async function runMediaDownload(kind, url, destDir, settings, job) {
  const ytdlp = resolveTool("yt-dlp")
  if (!ytdlp) throw new Error("yt-dlp is not installed")
  const aria2c = settings.fastDownloads ? resolveTool("aria2c") : ""
  const bondedPair = settings.bonding ? Downloads.selectBondedPair(detectInterfaces()) : null

  const { dir: baseState } = statePaths()
  const stageDir = fs.mkdtempSync(path.join(baseState, ".stage-media-"))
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
    if (res.code !== 0 && aria2c && /youtube\.com|youtu\.be/i.test(url) && /403/.test(res.stderr)) {
      const retryOpts = { ...baseOpts, skipAria2: true, bondedPair: null }
      const retryArgs = Downloads.buildYtDlpArgs(kind, url, retryOpts).slice(0, -2).concat(["--print", "after_move:filepath", "--", url])
      res = await runProcess(ytdlp, retryArgs)
    }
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
    return moveFileSafe(produced, destDir, path.basename(produced))
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true })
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
    upsertJob({ ...job, status: "running", detail: "Transcribing local file (local STT)..." })
    const stt = await transcribeLocally(transcriberBin(), local, settings)
    return writeTranscriptDoc(destDir, path.parse(local).name || "Transcript", local, stt.body, { method: "local-stt", engine: stt.engine, model: stt.model })
  }

  // Every caller gets the SSRF check here: the Distill queue runs stored URLs.
  await assertDnsPublic(url)
  const ytdlp = tools.ytdlp || resolveTool("yt-dlp")
  if (!ytdlp) throw new Error("yt-dlp is not installed")
  const { dir: baseState } = statePaths()
  const stageDir = fs.mkdtempSync(path.join(baseState, ".stage-tx-"))
  try {
    upsertJob({ ...job, status: "running", detail: "Fetching metadata and subtitles..." })
    const metaRes = await runProcess(ytdlp, ["--skip-download", "--no-playlist", "--print", "%(.{id,title,fulltitle,language})j", "--", url])
    if (metaRes.code !== 0) {
      throw new Error(metaRes.stderr.trim().split("\n").slice(-2).join(" ") || "Failed to fetch video metadata")
    }
    let meta = {}
    try { meta = JSON.parse(metaRes.stdout.trim().split("\n")[0] || "{}") } catch {}
    const title = meta.title || meta.fulltitle || meta.id || "Transcript"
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
      await runProcess(ytdlp, args)
      const capFiles = fs.readdirSync(stageDir).filter((f) => /\.(vtt|srt)$/i.test(f))
      if (!capFiles.length) return ""
      const raw = fs.readFileSync(path.join(stageDir, capFiles[0]), "utf8")
      return Downloads.foldCaptions(raw, automatic, settings.timestamps)
    }

    let body = await trySubs(false)
    if (!body) body = await trySubs(true)
    if (body) return writeTranscriptDoc(destDir, title, url, body)

    const bin = transcriberBin()
    const audioDir = fs.mkdtempSync(path.join(baseState, ".stage-stt-"))
    try {
      upsertJob({ ...job, status: "running", detail: "No captions — downloading audio for local STT..." })
      const dl = await runProcess(ytdlp, [
        "--no-playlist", "--no-mtime", "--no-part",
        "-f", "bestaudio/best",
        "-o", path.join(audioDir, "audio.%(ext)s"),
        "--print", "after_move:filepath",
        "--", url
      ])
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
      fs.rmSync(audioDir, { recursive: true, force: true })
    }
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true })
  }
}

async function runWebpageDownload(url, destDir, job) {
  await assertDnsPublic(url)
  upsertJob({ ...job, status: "running", detail: "Saving webpage as Markdown..." })

  const rsrc = resolveTool("rsrc")
  const firecrawl = resolveTool("firecrawl-local")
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

async function runTorrentDownload(sourceInput, downloadDir, settings, job) {
  const aria2c = resolveTool("aria2c")
  if (!aria2c) throw new Error("aria2c is not installed")
  const parsed = Downloads.parseTorrentInput(sourceInput)
  if (!parsed.ok) throw new Error(parsed.error)
  if (parsed.type === "remote") await assertDnsPublic(parsed.value)
  if (parsed.type === "file" && !fs.existsSync(parsed.value)) {
    throw new Error("Torrent file does not exist: " + parsed.value)
  }

  fs.mkdirSync(downloadDir, { recursive: true })
  const bondedPair = settings.bonding ? Downloads.selectBondedPair(detectInterfaces()) : null
  const args = Downloads.buildAria2TorrentArgs(parsed.value, { downloadDir, bondedPair })

  upsertJob({
    ...job,
    url: parsed.type === "magnet" ? "magnet:..." : parsed.value,
    bonded: Boolean(bondedPair),
    status: "running",
    detail: bondedPair ? `Downloading via ${bondedPair.wifi} + ${bondedPair.iphone}` : "Downloading via aria2c"
  })

  const res = await runProcess(aria2c, args, {
    timeoutMs: 12 * 60 * 60 * 1000,
    onPid: (pid) => upsertJob({ ...job, pid, status: "running" })
  })
  if (res.code !== 0) {
    throw new Error(res.stderr.trim().split("\n").slice(-2).join(" ") || `aria2c exited with ${res.code}`)
  }
  return downloadDir
}

function cmdQueueAdd(rawText) {
  const urls = Downloads.extractHttpUrls(rawText)
  const localFiles = String(rawText || "").split(/\r?\n/).map((line) => localMediaPath(line, true)).filter(Boolean)
  if (!urls.length && !localFiles.length) {
    return { ok: false, error: "No public HTTP/HTTPS URLs or local media files found" }
  }
  const { queueFile } = statePaths()
  const doc = readJsonFile(queueFile, { items: [] })
  const items = Array.isArray(doc.items) ? doc.items : []
  const existing = new Set(items.filter((x) => x && (x.status === "queued" || x.status === "running")).map((x) => x.url))
  const added = []
  for (const url of urls.concat(localFiles)) {
    if (existing.has(url)) continue
    existing.add(url)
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
    items.unshift(entry)
    added.push(entry)
  }
  writeJsonAtomic(queueFile, { items })
  return {
    ok: true,
    addedCount: added.length,
    totalQueued: items.filter((x) => x && x.status === "queued").length,
    added
  }
}

function cmdQueueMutate(mode, id) {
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
}

function cmdCancelTorrents() {
  const { jobsFile } = statePaths()
  const doc = readJsonFile(jobsFile, { jobs: [] })
  const jobs = Array.isArray(doc.jobs) ? doc.jobs : []
  let cancelled = 0
  for (const job of jobs) {
    if (!job || job.kind !== "torrent" || job.status !== "running") continue
    const pid = Number(job.pid || 0)
    if (pid > 1) {
      try {
        const comm = fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim()
        if (comm.startsWith("aria2")) {
          process.kill(pid, "SIGTERM")
        }
      } catch {}
    }
    job.status = "cancelled"
    job.detail = "Cancelled by user"
    job.updatedAt = Date.now()
    cancelled++
  }
  writeJsonAtomic(jobsFile, { jobs })
  if (cancelled > 0) sendNotify("Torrents cancelled", `Stopped ${cancelled} aria2c transfer(s)`)
  return { ok: true, cancelled }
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
      outPath = await runMediaDownload(kind, targetUrl, dirs.downloadDir, settings, job)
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
      outPath = await runWebpageDownload(targetUrl, dirs.markdownDir, job)
    } else if (kind === "torrent") {
      outPath = await runTorrentDownload(source, dirs.downloadDir, settings, job)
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
  const { queueFile } = statePaths()
  const doc = readJsonFile(queueFile, { items: [] })
  const items = Array.isArray(doc.items) ? doc.items : []
  const pending = items.filter((x) => x && x.status === "queued")
  if (!pending.length) {
    sendNotify("Distill Queue", "No queued links to process")
    return { ok: true, processed: 0, succeeded: 0, failed: 0 }
  }

  let succeeded = 0
  let failed = 0
  for (const item of pending) {
    item.status = "running"
    item.updatedAt = Date.now()
    writeJsonAtomic(queueFile, { items })

    const job = { id: "distill-" + item.id, kind: item.kind, title: item.url, url: item.url, status: "running", bonded: false, detail: "Distilling..." }
    try {
      const outPath = item.kind === "transcript"
        ? await runTranscriptDownload(item.url, dirs.distillDir, settings, job, tools)
        : await runWebpageDownload(item.url, dirs.distillDir, job)
      item.status = "done"
      item.outputPath = outPath
      item.error = ""
      item.updatedAt = Date.now()
      upsertJob({ ...job, status: "done", outputPath: outPath, detail: "Distilled to " + outPath })
      succeeded++
    } catch (err) {
      const message = String(err && err.message ? err.message : err)
      item.status = "failed"
      item.error = message
      item.updatedAt = Date.now()
      upsertJob({ ...job, status: "failed", detail: message, error: message })
      failed++
    }
    writeJsonAtomic(queueFile, { items })
  }
  sendNotify("Distill finished", `${succeeded} saved, ${failed} failed`)
  return { ok: true, processed: pending.length, succeeded, failed }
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
  if (cmd === "cancel-torrents") {
    console.log(JSON.stringify(cmdCancelTorrents()))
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

export { gatherStatus, cmdRun, cmdDistillRun, cmdQueueAdd, runTranscriptDownload, resolveTranscriber, probeTranscriber, localMediaPath }

let isMain = false
try { isMain = Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch {}
if (isMain) {
  main().catch((err) => {
    console.error(String(err && err.stack ? err.stack : err))
    process.exitCode = 1
  })
}
