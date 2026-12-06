const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const Downloads = require("../custom/Downloads.js")

test("Downloads runs in clean ES5 VM context without Node or Qt globals", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "custom", "Downloads.js"), "utf8")
  const ctx = vm.createContext({})
  vm.runInContext(src, ctx)
  assert.equal(ctx.COMMANDS.length, 10)
  assert.equal(ctx.validatePublicUrl("https://example.com/path").ok, true)
})

test("SSRF URL validator blocks private, loopback, credentials, and bad ports", () => {
  assert.equal(Downloads.validatePublicUrl("https://example.com/article?a=1").ok, true)
  assert.equal(Downloads.validatePublicUrl("http://127.0.0.1/admin").ok, false)
  assert.equal(Downloads.validatePublicUrl("http://192.168.1.1/").ok, false)
  assert.equal(Downloads.validatePublicUrl("http://10.0.0.5/").ok, false)
  assert.equal(Downloads.validatePublicUrl("http://100.64.0.1/").ok, false)
  assert.equal(Downloads.validatePublicUrl("http://[::1]/").ok, false)
  assert.equal(Downloads.validatePublicUrl("http://[::ffff:127.0.0.1]/").ok, false)
  assert.equal(Downloads.validatePublicUrl("https://user:pass@example.com/").ok, false)
  assert.equal(Downloads.validatePublicUrl("https://example.com:8443/").ok, false)
  assert.equal(Downloads.validatePublicUrl("http://host.local/").ok, false)
  assert.equal(Downloads.validatePublicUrl("ftp://example.com/").ok, false)
})

test("extractHttpUrls deduplicates, strips tracking, skips private hosts, and classifies media", () => {
  const urls = Downloads.extractHttpUrls(
    "Check https://example.com/post?utm_source=x&id=42, also (https://youtu.be/abc123?si=99) and http://127.0.0.1/bad and https://example.com/post?id=42"
  )
  assert.deepEqual(urls, [
    "https://example.com/post?id=42",
    "https://youtu.be/abc123"
  ])
  assert.equal(Downloads.isMediaUrl(urls[0]), false)
  assert.equal(Downloads.isMediaUrl(urls[1]), true)
})

test("foldCaptions and htmlToMarkdown produce clean readable Markdown", () => {
  const vtt = "WEBVTT\r\n\r\n00:01.000 --> 00:02.000\r\n<c>Hello &amp; welcome</c>\r\n\r\n00:02.000 --> 00:03.000\r\nHello & welcome\r\nSecond line"
  assert.equal(Downloads.foldCaptions(vtt, true, true), "[00:00:01] Hello & welcome\n[00:00:02] Second line")
  assert.equal(Downloads.foldCaptions(vtt, true, false), "Hello & welcome Second line")

  const html = `<html><head><title>Test Post</title></head><body><nav>Menu</nav><article><h1>Heading</h1><p>This is a meaningful readable paragraph with plenty of words so the article extraction passes cleanly and produces markdown.</p></article></body></html>`
  const md = Downloads.htmlToMarkdown(html, "https://example.com/post")
  assert.equal(md.ok, true)
  assert.equal(md.title, "Test Post")
  assert.match(md.markdown, /^# Heading/)
  assert.equal(md.markdown.includes("Menu"), false)
})

test("selectBondedPair, parseTorrentInput, and command argv builders behave deterministically", () => {
  const pair = Downloads.selectBondedPair([
    { name: "wlan0", isWifi: true, addresses: ["192.168.1.10"] },
    { name: "eth0", isWifi: false, driver: "ipheth", addresses: ["169.254.1.2"] },
    { name: "enp0s20f0", isWifi: false, driver: "ipheth", addresses: ["172.20.10.2"] }
  ])
  assert.deepEqual(pair, {
    wifi: "wlan0",
    iphone: "enp0s20f0",
    wifiIp: "192.168.1.10",
    iphoneIp: "172.20.10.2",
    aria2Arg: "--multiple-interface=wlan0,enp0s20f0"
  })
  assert.equal(Downloads.selectBondedPair([{ name: "wlan0", isWifi: true, addresses: ["192.168.1.10"] }]), null)

  assert.deepEqual(Downloads.parseTorrentInput("magnet:?xt=urn:btih:1234"), {
    ok: true, type: "magnet", value: "magnet:?xt=urn:btih:1234"
  })
  assert.equal(Downloads.parseTorrentInput("http://127.0.0.1/a.torrent").ok, false)

  const yt = Downloads.buildYtDlpArgs("audio", "https://youtu.be/abc", {
    fastDownloads: true, aria2Path: "/usr/bin/aria2c", bondedPair: pair, audioFormat: "mp3"
  })
  assert.ok(yt.includes("--external-downloader-args"))
  assert.ok(yt.includes("aria2c:-x 8 -s 8 -k 1M --multiple-interface=wlan0,enp0s20f0"))
  assert.equal(yt[yt.length - 2], "--")
  assert.equal(yt[yt.length - 1], "https://youtu.be/abc")
  assert.ok(yt.includes("--no-playlist"), "a watch?v=…&list=… URL must not pull the whole playlist")

  const aria = Downloads.buildAria2TorrentArgs("magnet:?xt=urn:btih:1234", {
    downloadDir: "/tmp/dl", bondedPair: pair
  })
  assert.ok(aria.includes("--seed-time=0"))
  assert.ok(aria.includes("--multiple-interface=wlan0,enp0s20f0"))

  const bondingDetail = Downloads.detailFor("dl:bonding", {
    tools: { aria2c: "/usr/bin/aria2c", "yt-dlp": "" },
    interfaces: [{ name: "wlan0", isWifi: true, addresses: ["192.168.1.10"] }],
    bondedPair: null,
    usbmuxdActive: true,
    netMerge: { installed: true, active: false }
  })
  assert.ok(bondingDetail.text.includes("aria2c: /usr/bin/aria2c"))
  assert.ok(bondingDetail.text.includes("yt-dlp: missing"))
})

const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { spawn, spawnSync } = require("node:child_process")
const { once } = require("node:events")
const dnsPromises = require("node:dns/promises")

const FAKE_SEGMENTS = [{ start: 0, end: 2, text: "Dzień dobry." }, { start: 65.4, end: 70, text: "Witam  serdecznie." }]

function sttFixture(t, address = "93.184.216.34") {
  // No test resolves a real host: the worker's SSRF check sees this answer.
  t.mock.method(dnsPromises, "lookup", async () => [{ address, family: 4 }])
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-stt-test-"))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const bin = path.join(root, "bin")
  fs.mkdirSync(bin)
  const sttLog = path.join(root, "stt.log")
  const ytLog = path.join(root, "yt.log")
  const transcriber = path.join(bin, "fake-transcribe")
  fs.writeFileSync(transcriber, `#!/usr/bin/env node
const fs = require("fs")
const a = process.argv.slice(2)
if (a[0] === "--probe") {
  console.log(JSON.stringify({ available: true, engine: "onnx-asr", model: "parakeet-tdt-0.6b-v3-ultra", quantization: "int8", venvPath: "/venv", error: "" }))
  process.exit(0)
}
fs.appendFileSync(${JSON.stringify(sttLog)}, JSON.stringify({ args: a, existed: fs.existsSync(a[0]) }) + "\\n")
console.log(JSON.stringify({ text: "Dzień dobry. Witam serdecznie.", engine: "onnx-asr", model: "parakeet-tdt-0.6b-v3-ultra", quantization: "int8", durationSec: 70, segments: ${JSON.stringify(FAKE_SEGMENTS)} }))
`, { mode: 0o755 })
  const ytdlp = path.join(bin, "fake-yt-dlp")
  fs.writeFileSync(ytdlp, `#!/usr/bin/env node
const fs = require("fs")
const a = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(ytLog)}, JSON.stringify(a) + "\\n")
if (a.includes("--skip-download") && a.includes("--print")) {
  console.log(JSON.stringify({ id: "vid1", title: "No Caption Talk", language: "pl" }))
  process.exit(0)
}
if (a.includes("--write-subs") || a.includes("--write-auto-subs")) process.exit(0)
const out = a[a.indexOf("-o") + 1].replace("%(ext)s", "webm")
fs.writeFileSync(out, "fake audio")
console.log(out)
`, { mode: 0o755 })
  const data = path.join(root, "data")
  process.env.XDG_DATA_HOME = data
  process.env.OMACAST_NO_NOTIFY = "1"
  const readLog = (f) => fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []
  return {
    root, transcriber, ytdlp, data,
    sttCalls: () => readLog(sttLog),
    ytCalls: () => readLog(ytLog),
    stageDirs: () => fs.readdirSync(path.join(data, "omacast")).filter((f) => f.startsWith(".stage-"))
  }
}

const loadWorker = () => import(pathToFileURL(path.join(__dirname, "..", "custom", "download-worker.mjs")).href)

test("runTranscriptDownload falls back to local STT when yt-dlp finds no captions", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const dest = path.join(fx.root, "md")
  const job = { id: "t1", kind: "transcript", url: "https://example.com/v" }
  const out = await worker.runTranscriptDownload("https://example.com/v", dest, { timestamps: true }, job, { ytdlp: fx.ytdlp, transcriber: fx.transcriber })
  const md = fs.readFileSync(out, "utf8")
  assert.equal(path.basename(out), "No Caption Talk.md")
  assert.match(md, /^source: https:\/\/example\.com\/v$/m)
  assert.match(md, /^method: local-stt$/m)
  assert.match(md, /^engine: onnx-asr$/m)
  assert.match(md, /^model: parakeet-tdt-0.6b-v3-ultra int8$/m)
  assert.ok(md.includes("[00:00:00] Dzień dobry.\n[00:01:05] Witam serdecznie."))
  const calls = fx.sttCalls()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].existed, true)
  assert.ok(calls[0].args.includes("--json") && calls[0].args.includes("--timestamps"))
  assert.equal(fs.existsSync(calls[0].args[0]), false)
  assert.deepEqual(fx.stageDirs(), [])
  assert.ok(fx.ytCalls().some((a) => a.includes("bestaudio/best")))
})

test("runTranscriptDownload transcribes a local media file (path and file://) without yt-dlp", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const media = path.join(fx.root, "Weekly Podcast.mp3")
  fs.writeFileSync(media, "fake")
  const dest = path.join(fx.root, "md")
  const tools = { ytdlp: path.join(fx.root, "missing-yt-dlp"), transcriber: fx.transcriber }
  const out = await worker.runTranscriptDownload(media, dest, { timestamps: false }, { id: "t2" }, tools)
  const md = fs.readFileSync(out, "utf8")
  assert.equal(path.basename(out), "Weekly Podcast.md")
  assert.ok(md.includes("source: " + media))
  assert.ok(md.includes("\nDzień dobry. Witam serdecznie.\n"))
  assert.match(md, /^method: local-stt$/m)
  const out2 = await worker.runTranscriptDownload(pathToFileURL(media).href, dest, { timestamps: false }, { id: "t3" }, tools)
  assert.equal(path.basename(out2), "Weekly Podcast (2).md")
  assert.deepEqual(fx.sttCalls().map((c) => c.args), [[media, "--json"], [media, "--json"]])
  assert.deepEqual(fx.ytCalls(), [])
  assert.equal(fs.existsSync(media), true)
})

test("transcript frontmatter date is the local calendar day, not the UTC day", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const prevTz = process.env.TZ
  process.env.TZ = "Europe/Warsaw"
  t.after(() => { if (prevTz === undefined) delete process.env.TZ; else process.env.TZ = prevTz })
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-05T23:30:00Z") })
  const media = path.join(fx.root, "Late Night.mp3")
  fs.writeFileSync(media, "fake")
  const out = await worker.runTranscriptDownload(media, path.join(fx.root, "md"), { timestamps: false }, { id: "t4" }, { transcriber: fx.transcriber })
  assert.match(fs.readFileSync(out, "utf8"), /^date: 2026-12-06$/m)
})

test("cmdDistillRun routes caption-less URLs and queued local media through local STT", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const media = path.join(fx.root, "lecture.m4a")
  fs.writeFileSync(media, "fake")
  const added = worker.cmdQueueAdd("https://www.youtube.com/watch?v=abc123\n" + media + "\n/not/a/real/file.mp3")
  assert.equal(added.ok, true)
  assert.deepEqual(added.added.map((x) => [x.url, x.kind]).sort(), [[media, "transcript"], ["https://www.youtube.com/watch?v=abc123", "transcript"]].sort())
  const distillDir = path.join(fx.root, "distill")
  const res = await worker.cmdDistillRun({ config: { distillDir, timestamps: true } }, { ytdlp: fx.ytdlp, transcriber: fx.transcriber })
  assert.deepEqual(res, { ok: true, processed: 2, succeeded: 2, failed: 0 })
  const files = fs.readdirSync(distillDir).sort()
  assert.deepEqual(files, ["No Caption Talk.md", "lecture.md"])
  for (const f of files) {
    const md = fs.readFileSync(path.join(distillDir, f), "utf8")
    assert.match(md, /^method: local-stt$/m)
    assert.ok(md.includes("[00:01:05] Witam serdecznie."))
  }
  const queue = JSON.parse(fs.readFileSync(path.join(fx.data, "omacast", "distill-queue.json"), "utf8"))
  assert.ok(queue.items.every((x) => x.status === "done" && x.outputPath.startsWith(distillDir)))
  assert.deepEqual(fx.stageDirs(), [])
})

test("cmdDistillRun refuses a queued transcript URL that resolves to a loopback address", async (t) => {
  const fx = sttFixture(t, "127.0.0.1")
  const worker = await loadWorker()
  assert.equal(worker.cmdQueueAdd("https://www.youtube.com/watch?v=rebind1").added.length, 1)
  const res = await worker.cmdDistillRun({ config: { distillDir: path.join(fx.root, "distill") } }, { ytdlp: fx.ytdlp, transcriber: fx.transcriber })
  assert.deepEqual(res, { ok: true, processed: 1, succeeded: 0, failed: 1 })
  assert.deepEqual(fx.ytCalls(), [], "yt-dlp never sees the URL")
  const queue = JSON.parse(fs.readFileSync(path.join(fx.data, "omacast", "distill-queue.json"), "utf8"))
  assert.match(queue.items[0].error, /Blocked non-public destination IP: 127\.0\.0\.1/)
})

test("gatherStatus reports tools.transcriber engine/model from omacast-transcribe --probe", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const prev = process.env.OMACAST_TRANSCRIBE_BIN
  try {
    process.env.OMACAST_TRANSCRIBE_BIN = fx.transcriber
    const status = worker.gatherStatus({})
    assert.deepEqual(status.tools.transcriber, {
      available: true, path: fx.transcriber, engine: "onnx-asr", model: "parakeet-tdt-0.6b-v3-ultra", quantization: "int8", error: ""
    })
    assert.equal(Downloads.transcriberLabel(status.tools.transcriber), "onnx-asr (parakeet-tdt-0.6b-v3-ultra int8)")
    const detail = Downloads.detailFor("dl:bonding", status)
    assert.ok(detail.text.includes("transcriber: onnx-asr (parakeet-tdt-0.6b-v3-ultra int8) — " + fx.transcriber))
    assert.deepEqual(detail.info.find((x) => x.label === "Local STT"), { label: "Local STT", value: "onnx-asr (parakeet-tdt-0.6b-v3-ultra int8)" })
    process.env.OMACAST_TRANSCRIBE_BIN = path.join(fx.root, "nope")
    assert.equal(worker.gatherStatus({}).tools.transcriber.available, false)
  } finally {
    if (prev === undefined) delete process.env.OMACAST_TRANSCRIBE_BIN
    else process.env.OMACAST_TRANSCRIBE_BIN = prev
  }
})

test("DownloadsTab reports a failed save, waits for the first probe, and follows only its own config", () => {
  const qml = fs.readFileSync(path.join(__dirname, "..", "custom", "tabs", "DownloadsTab.qml"), "utf8")
  const fn = (name) => {
    const start = qml.indexOf("  function " + name + "(")
    assert.ok(start >= 0, name)
    return qml.slice(start, qml.indexOf("\n  }", start) + 4)
  }
  const toasts = []
  const root = { bridge: { backend: { callSync: () => ({ ok: false, error: "disk full" }) } }, _syncTick: 0, showToast: (style, msg) => toasts.push([style, msg]) }
  const field = { text: " /tmp/x " }
  const ctx = vm.createContext({ root, dlDirField: field, mdDirField: field, distillDirField: field })
  vm.runInContext(["saveDownloads", "saveDirs", "countLabel"].map(fn).join("\n"), ctx)
  root.saveDownloads = ctx.saveDownloads
  assert.equal(ctx.saveDownloads({}), false)
  ctx.saveDirs()
  assert.deepEqual(toasts, [["failure", "disk full"], ["failure", "disk full"]], "no success toast after a failed save")
  root.bridge.backend.callSync = () => ({ ok: true })
  assert.equal(ctx.saveDownloads({}), true)
  ctx.saveDirs()
  assert.deepEqual(toasts.at(-1), ["success", "Download folders saved"])
  root.bridge = null
  assert.equal(ctx.saveDownloads({}), false)

  assert.equal(ctx.countLabel(1, "recent job"), "1 recent job")
  assert.equal(ctx.countLabel(0, "recent job"), "0 recent jobs")
  assert.match(qml, /footer: [^\n]*root\.countLabel\(root\.jobs\.length, "recent job"\)/)

  // A launcher frecency write moves bridge.revision, not bridge.customRevision.
  assert.match(qml, /function onCustomRevisionChanged\(\)/)
  assert.doesNotMatch(qml, /function onRevisionChanged\(\)/)

  for (const title of ["net-merge", "iPhone USB Tether", "Local Speech-to-Text"]) {
    const row = qml.slice(qml.indexOf('title: "' + title + '"'))
    const body = row.slice(0, row.indexOf("\n        }"))
    assert.match(body, /value: !root\.statusLoaded\s*\? "Checking…"/, title)
    assert.match(body, /valueColor: !root\.statusLoaded\s*\? Commons\.Color\.muted/, title)
  }
})

function transcribeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-transcribe-"))
  const pidFile = path.join(dir, "ffmpeg.pid")
  t.after(() => {
    try { process.kill(Number(fs.readFileSync(pidFile, "utf8")), "SIGKILL") } catch {}
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const model = path.join(dir, "models", "parakeet-tdt-0.6b-v3-ultra-int8")
  for (const d of [model, path.join(dir, "venv", "bin"), path.join(dir, "bin"), path.join(dir, "scratch")]) fs.mkdirSync(d, { recursive: true })
  for (const f of ["encoder-model.int8.onnx", "decoder_joint-model.int8.onnx", "nemo128.onnx", "vocab.txt", "config.json"]) fs.writeFileSync(path.join(model, f), "x")
  // Stands in for the venv python: it answers the install check, then either
  // echoes its input path and --json flag or blocks on a child ffmpeg.
  fs.writeFileSync(path.join(dir, "venv", "bin", "python"), `#!/bin/bash
[[ $2 == -c ]] && exit 0
cat >/dev/null
if [[ -n \${FAKE_HANG:-} ]]; then ffmpeg "$4" & wait; exit 0; fi
printf '%s|json=%s' "$3" "$8" >&3
`, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, "bin", "ffmpeg"), `#!/bin/bash
mkfifo "$1/never"
echo $$ >${JSON.stringify(pidFile)}
echo ffmpeg-ready >&2
read -r _ <"$1/never"
`, { mode: 0o755 })
  return {
    dir, pidFile, scratch: path.join(dir, "scratch"),
    script: path.join(__dirname, "..", "bin", "omacast-transcribe"),
    env: {
      PATH: path.join(dir, "bin") + ":" + process.env.PATH, HOME: dir,
      OMACAST_STT_VENV: path.join(dir, "venv"), OMACAST_STT_MODELS: path.join(dir, "models"), OMACAST_STT_TMPDIR: path.join(dir, "scratch")
    }
  }
}

test("omacast-transcribe decodes file:// URIs and takes a dash-leading file after --", (t) => {
  const fx = transcribeFixture(t)
  const run = (...args) => spawnSync(fx.script, args, { env: fx.env, cwd: fx.dir, encoding: "utf8" })
  const odd = path.join(fx.dir, "a b\\n\\t\\c 100%;x.wav")
  fs.writeFileSync(odd, "x")
  const encoded = odd.split("/").map(encodeURIComponent).join("/")
  for (const uri of ["file://localhost" + encoded, "file://" + encoded]) {
    const r = run(uri)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, odd + "|json=0")
  }
  const remote = run("file://elsewhere.example" + encoded)
  assert.equal(remote.status, 2)
  assert.match(remote.stderr, /file:\/\/ host/)

  fs.writeFileSync(path.join(fx.dir, "-weird.wav"), "x")
  const dash = run("--json", "--", "-weird.wav")
  assert.equal(dash.status, 0, dash.stderr)
  assert.equal(dash.stdout, "-weird.wav|json=1")
  const extra = run("--", "-weird.wav", "--json")
  assert.equal(extra.status, 2)
  assert.match(extra.stderr, /only one input file/)
  assert.equal(run("-weird.wav").status, 2)
  assert.deepEqual(fs.readdirSync(fx.scratch), [])
})

test("omacast-transcribe stops ffmpeg before it removes its scratch dir", { timeout: 20000 }, async (t) => {
  const fx = transcribeFixture(t)
  const media = path.join(fx.dir, "talk.wav")
  fs.writeFileSync(media, "x")
  const child = spawn(fx.script, [media], { env: { ...fx.env, FAKE_HANG: "1" }, stdio: ["ignore", "ignore", "pipe"] })
  await new Promise((resolve) => child.stderr.on("data", (d) => { if (String(d).includes("ffmpeg-ready")) resolve() }))
  const ffmpegPid = Number(fs.readFileSync(fx.pidFile, "utf8"))
  child.kill("SIGTERM")
  const [code] = await once(child, "exit")
  assert.equal(code, 130)
  assert.throws(() => process.kill(ffmpegPid, 0), { code: "ESRCH" }, "ffmpeg is gone when the script exits")
  assert.deepEqual(fs.readdirSync(fx.scratch), [])
})

const WORKER_PATH = path.join(__dirname, "..", "custom", "download-worker.mjs")
const stateFile = (fx, name) => path.join(fx.data, "omacast", name)
const readState = (fx, name) => JSON.parse(fs.readFileSync(stateFile(fx, name), "utf8"))
const writeState = (fx, name, doc) => {
  fs.mkdirSync(path.dirname(stateFile(fx, name)), { recursive: true })
  fs.writeFileSync(stateFile(fx, name), JSON.stringify(doc))
}
const exitedPid = () => spawnSync(process.execPath, ["-e", ""]).pid
const nodeScript = (file, body) => { fs.writeFileSync(file, "#!/usr/bin/env node\n" + body, { mode: 0o755 }); return file }
// A killed process can linger as a zombie until its new parent reaps it.
const processGone = (pid) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8")
    return stat.slice(stat.lastIndexOf(")") + 2)[0] === "Z"
  } catch { return true }
}
// Waits on directory events, never on a clock.
async function waitForFile(file, ready = (text) => text.length > 0, signal) {
  const watcher = fs.watch(path.dirname(file))
  try {
    while (!fs.existsSync(file) || !ready(fs.readFileSync(file, "utf8"))) await once(watcher, "change", { signal })
  } finally { watcher.close() }
  return fs.readFileSync(file, "utf8")
}

test("DownloadService shows a failure toast when a Distill run has failed items", () => {
  const qml = fs.readFileSync(path.join(__dirname, "..", "custom", "DownloadService.qml"), "utf8")
  const start = qml.indexOf("  function _resultToast(")
  assert.ok(start >= 0, "_resultToast")
  const ctx = vm.createContext({})
  vm.runInContext(qml.slice(start, qml.indexOf("\n  }", start) + 4), ctx)
  const toast = (subcmd, parsed) => ({ ...ctx._resultToast(subcmd, parsed) })
  assert.deepEqual(toast("distill-run", { ok: true, processed: 3, succeeded: 2, failed: 1 }), { style: "failure", title: "Distilled 2/3 (1 failed)" })
  assert.deepEqual(toast("distill-run", { ok: true, processed: 2, succeeded: 0, failed: 2 }), { style: "failure", title: "Distilled 0/2 (2 failed)" })
  assert.deepEqual(toast("distill-run", { ok: true, processed: 2, succeeded: 2, failed: 0 }), { style: "success", title: "Distill: 2 saved" })
  assert.deepEqual(toast("queue-add", { ok: true, addedCount: 3 }), { style: "success", title: "Queued 3 link(s)" })
  assert.deepEqual(toast("run", { ok: true }), { style: "success", title: "Download finished" })
  assert.deepEqual(toast("cancel-active", { ok: true, cancelled: 2 }), { style: "success", title: "Cancelled 2 active job(s)" })
  assert.match(qml, /var toast = service\._resultToast\(runner\.subcmd, parsed\)\n\s+service\.lastError = toast\.style === "failure" \? toast\.title : ""\n\s+service\.finished\(toast\.style, toast\.title, ""\)/)
  assert.doesNotMatch(qml, /service\.finished\("success"/, "no hard-coded success toast")
})

test("stale running jobs and queue items become interrupted, live ones stay running", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const prev = process.env.OMACAST_TRANSCRIBE_BIN
  process.env.OMACAST_TRANSCRIBE_BIN = fx.transcriber
  t.after(() => { if (prev === undefined) delete process.env.OMACAST_TRANSCRIBE_BIN; else process.env.OMACAST_TRANSCRIBE_BIN = prev })
  const gone = exitedPid()
  const item = (id, extra) => ({ id, url: "https://example.com/" + id, kind: "webpage", status: "running", error: "", ...extra })
  writeState(fx, "distill-queue.json", { items: [
    item("dead", { workerPid: gone }),
    item("legacy", {}),
    item("recycled", { workerPid: process.pid, workerStart: "another-boot:1" }),
    item("live", { workerPid: process.pid }),
    item("waiting", { status: "queued" })
  ] })
  writeState(fx, "downloads-state.json", { jobs: [
    { id: "j-dead", kind: "video", status: "running", detail: "Downloading...", workerPid: gone },
    { id: "j-live", kind: "video", status: "running", detail: "Downloading...", workerPid: process.pid },
    { id: "j-done", kind: "video", status: "done", detail: "Saved" }
  ] })

  const status = worker.gatherStatus({})
  assert.deepEqual(status.queue.map((x) => [x.id, x.status, x.error]), [
    ["dead", "interrupted", "Interrupted (worker exited)"],
    ["legacy", "interrupted", "Interrupted (worker exited)"],
    ["recycled", "interrupted", "Interrupted (worker exited)"],
    ["live", "running", ""],
    ["waiting", "queued", ""]
  ])
  assert.deepEqual(status.jobs.map((x) => [x.id, x.status, x.detail]), [
    ["j-dead", "interrupted", "Interrupted (worker exited)"],
    ["j-live", "running", "Downloading..."],
    ["j-done", "done", "Saved"]
  ])
  assert.deepEqual(readState(fx, "distill-queue.json").items.map((x) => x.status), ["interrupted", "interrupted", "interrupted", "running", "queued"], "persisted")
  assert.deepEqual(readState(fx, "downloads-state.json").jobs.map((x) => x.status), ["interrupted", "running", "done"], "persisted")

  // A pid that exists but belongs to someone else (EPERM) is alive.
  let code = "EPERM"
  const kill = t.mock.method(process, "kill", () => { throw Object.assign(new Error(code), { code }) })
  t.after(() => kill.mock.restore())
  const foreign = { jobs: [{ id: "j", status: "running", workerPid: 424242 }], items: [item("q", { workerPid: 424242 })] }
  worker.reconcileStaleRunning(foreign)
  assert.deepEqual([foreign.jobs[0].status, foreign.items[0].status], ["running", "running"])
  code = "ESRCH"
  worker.reconcileStaleRunning(foreign)
  assert.deepEqual([foreign.jobs[0].status, foreign.items[0].status], ["interrupted", "interrupted"])
})

test("a Distill run stamps its pid on active work and picks interrupted items up again", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const snap = path.join(fx.root, "snap")
  fs.mkdirSync(snap)
  const transcriber = nodeScript(path.join(fx.root, "bin", "snapshot-transcribe"), `
const fs = require("fs"), path = require("path")
const dir = path.join(process.env.XDG_DATA_HOME, "omacast")
for (const f of ["distill-queue.json", "downloads-state.json"]) fs.copyFileSync(path.join(dir, f), path.join(${JSON.stringify(snap)}, f))
console.log(JSON.stringify({ text: "Hello there.", segments: [] }))
`)
  const media = path.join(fx.root, "crashed.mp3")
  fs.writeFileSync(media, "fake")
  const stale = { id: "q-stale", url: media, kind: "transcript", status: "running", outputPath: "", error: "", workerPid: exitedPid() }
  writeState(fx, "distill-queue.json", { items: [stale] })

  // The crashed item no longer blocks its own URL as a duplicate.
  const again = worker.cmdQueueAdd(media)
  assert.equal(again.addedCount, 1)
  assert.deepEqual(readState(fx, "distill-queue.json").items.map((x) => [x.id, x.status, x.error]), [["q-stale", "queued", ""]])

  writeState(fx, "distill-queue.json", { items: [stale] })
  const distillDir = path.join(fx.root, "distill")
  const res = await worker.cmdDistillRun({ config: { distillDir } }, { transcriber })
  assert.deepEqual(res, { ok: true, processed: 1, succeeded: 1, failed: 0 })
  assert.deepEqual(readState(fx, "distill-queue.json").items.map((x) => [x.id, x.status, x.error]), [["q-stale", "done", ""]])

  const during = {
    items: JSON.parse(fs.readFileSync(path.join(snap, "distill-queue.json"), "utf8")).items,
    jobs: JSON.parse(fs.readFileSync(path.join(snap, "downloads-state.json"), "utf8")).jobs
  }
  assert.deepEqual(during.items.map((x) => [x.status, x.workerPid]), [["running", process.pid]])
  assert.deepEqual(during.jobs.map((x) => [x.status, x.workerPid]), [["running", process.pid]])
  assert.ok(during.items[0].workerStart && during.jobs[0].workerStart === during.items[0].workerStart, "pid identity token")
  worker.reconcileStaleRunning(during)
  assert.deepEqual([during.items[0].status, during.jobs[0].status], ["running", "running"], "its own live worker is not stale")
})

test("yt-dlp metadata and subtitle probes get 45 s, the download keeps 30 min", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const timers = t.mock.method(globalThis, "setTimeout")
  await worker.runTranscriptDownload("https://example.com/v", path.join(fx.root, "md"), { timestamps: false }, { id: "p1" }, { ytdlp: fx.ytdlp, transcriber: fx.transcriber })
  const delays = timers.mock.calls.map((c) => c.arguments[1]).filter((ms) => ms >= 1000)
  assert.deepEqual(delays, [45000, 45000, 45000, 30 * 60 * 1000, 6 * 60 * 60 * 1000], "metadata, subs, auto-subs, audio download, local STT")
})

test("runProcess stops the whole process group on timeout: SIGTERM, then SIGKILL after 3 s", { timeout: 20000 }, async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const pidFile = path.join(fx.root, "pids.json")
  const termLog = path.join(fx.root, "term.log")
  // Parent and grandchild both ignore SIGTERM and share the stdout pipe.
  const stubborn = nodeScript(path.join(fx.root, "bin", "stubborn"), `
const fs = require("fs")
const role = process.argv[2] || "child"
process.on("SIGTERM", () => fs.appendFileSync(${JSON.stringify(termLog)}, role + "\\n"))
if (role === "child") require("child_process").spawn(process.execPath, [__filename, "grandchild"], { stdio: "inherit" })
else {
  fs.writeFileSync(${JSON.stringify(pidFile)} + ".tmp", JSON.stringify({ child: process.ppid, grandchild: process.pid }))
  fs.renameSync(${JSON.stringify(pidFile)} + ".tmp", ${JSON.stringify(pidFile)})
}
setInterval(() => {}, 1000)
`)
  let pids = {}
  t.after(() => { for (const pid of Object.values(pids)) { try { process.kill(pid, "SIGKILL") } catch {} } })
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const run = worker.runProcess(stubborn, [], { timeoutMs: 1000 })
  pids = JSON.parse(await waitForFile(pidFile))
  t.mock.timers.tick(1000)
  const termed = await waitForFile(termLog, (text) => text.trim().split("\n").length === 2)
  assert.deepEqual(termed.trim().split("\n").sort(), ["child", "grandchild"], "SIGTERM reaches the group, not only the child")
  assert.equal(processGone(pids.child) || processGone(pids.grandchild), false, "both ignored SIGTERM")
  t.mock.timers.tick(3000)
  const res = await run
  assert.equal(res.timedOut, true)
  assert.equal(res.signal, "SIGKILL")
  // Reparented grandchild can take a few ms for init to reap after SIGKILL.
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (let i = 0; i < 100 && !(processGone(pids.child) && processGone(pids.grandchild)); i++) Atomics.wait(pause, 0, 0, 5)
  assert.equal(processGone(pids.child) && processGone(pids.grandchild), true, "SIGKILL took the group down")
})

test("a finished job carries the resolved title, not the raw URL", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const out = path.join(fx.root, "out")
  const tx = await worker.cmdRun({ kind: "transcript", source: "https://example.com/v", config: { markdownDir: out } }, { ytdlp: fx.ytdlp, transcriber: fx.transcriber })
  assert.equal(tx.ok, true, tx.error)

  const html = "<html><head><title>Test Post</title></head><body><article><h1>Heading</h1><p>This is a meaningful readable paragraph with plenty of words so the article extraction passes cleanly and produces markdown.</p></article></body></html>"
  t.mock.method(globalThis, "fetch", async () => new Response(html, { status: 200 }))
  const page = await worker.cmdRun({ kind: "webpage", source: "https://example.com/post", config: { markdownDir: out } }, { rsrc: "", firecrawl: "" })
  assert.equal(page.ok, true, page.error)

  const ytdlp = nodeScript(path.join(fx.root, "bin", "title-yt-dlp"), `
const fs = require("fs"), path = require("path")
const a = process.argv.slice(2)
const out = path.join(path.dirname(a[a.indexOf("-o") + 1]), "Real Song Title.m4a")
fs.writeFileSync(out, "audio")
console.log(out)
`)
  const audio = await worker.cmdRun({ kind: "audio", source: "https://example.com/watch", config: { downloadDir: out } }, { ytdlp })
  assert.equal(audio.ok, true, audio.error)

  const jobs = readState(fx, "downloads-state.json").jobs
  assert.deepEqual(jobs.map((j) => [j.kind, j.status, j.title]), [
    ["audio", "done", "Real Song Title"],
    ["webpage", "done", "Test Post"],
    ["transcript", "done", "No Caption Talk"]
  ])
})

test("buildAria2TorrentArgs resumes an interrupted torrent", () => {
  const aria = Downloads.buildAria2TorrentArgs("magnet:?xt=urn:btih:1234", { downloadDir: "/tmp/dl" })
  assert.ok(aria.includes("--continue=true"))
  // --continue covers HTTP(S)/FTP only: torrent data left without a control
  // file is re-verified by piece hash instead of refused as "already exists".
  assert.ok(aria.includes("--check-integrity=true"))
  assert.deepEqual(aria.slice(-2), ["--", "magnet:?xt=urn:btih:1234"])
})

test("cancel-active stops a live worker and its child, and never signals an unrelated pid", { timeout: 20000 }, async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const pidFile = path.join(fx.root, "stt.pid")
  const hang = nodeScript(path.join(fx.root, "bin", "hang-transcribe"), `
const fs = require("fs")
fs.writeFileSync(${JSON.stringify(pidFile)} + ".tmp", String(process.pid))
fs.renameSync(${JSON.stringify(pidFile)} + ".tmp", ${JSON.stringify(pidFile)})
setInterval(() => {}, 1000)
`)
  const media = path.join(fx.root, "long talk.mp3")
  fs.writeFileSync(media, "fake")
  const bystander = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
  const child = spawn(process.execPath, [WORKER_PATH, "run"], {
    env: { ...process.env, XDG_DATA_HOME: fx.data, OMACAST_NO_NOTIFY: "1", OMACAST_TRANSCRIBE_BIN: hang },
    stdio: ["pipe", "ignore", "inherit"]
  })
  let sttPid = 0
  t.after(() => { for (const pid of [bystander.pid, child.pid, sttPid]) { try { process.kill(pid, "SIGKILL") } catch {} } })
  child.stdin.end(JSON.stringify({ kind: "transcript", source: media, config: { markdownDir: path.join(fx.root, "md") } }))
  sttPid = Number(await waitForFile(pidFile))

  const running = readState(fx, "downloads-state.json").jobs
  assert.deepEqual(running.map((j) => [j.status, j.workerPid]), [["running", child.pid]])
  // A recorded pid that now belongs to some other program is left alone.
  writeState(fx, "downloads-state.json", { jobs: running.concat([{ id: "job-recycled", kind: "video", status: "running", workerPid: bystander.pid }]) })
  writeState(fx, "distill-queue.json", { items: [{ id: "q-run", url: media, kind: "transcript", status: "running", error: "", workerPid: child.pid }] })

  const exited = once(child, "exit")
  const res = await worker.cmdCancelActive()
  assert.deepEqual(res, { ok: true, cancelled: 3 }, "two jobs, plus the running Distill item that has no job yet")
  assert.deepEqual(await exited, [143, null], "the worker stops its children, then exits")
  assert.equal(processGone(sttPid), true, "the worker's child is gone")
  assert.equal(bystander.exitCode === null && bystander.signalCode === null && !processGone(bystander.pid), true, "unrelated pid untouched")
  assert.deepEqual(readState(fx, "downloads-state.json").jobs.map((j) => [j.status, j.detail]), [["cancelled", "Cancelled by user"], ["cancelled", "Cancelled by user"]])
  assert.deepEqual(readState(fx, "distill-queue.json").items.map((x) => [x.status, x.error]), [["interrupted", "Cancelled by user"]], "a cancelled Distill item runs again next time")

  const cli = spawnSync(process.execPath, [WORKER_PATH, "cancel-active"], { env: { ...process.env, XDG_DATA_HOME: fx.data, OMACAST_NO_NOTIFY: "1" }, encoding: "utf8" })
  assert.deepEqual([cli.status, JSON.parse(cli.stdout)], [0, { ok: true, cancelled: 0 }])
})

// The `{ … }` block that opens at or after `from`, braces balanced.
function qmlBlock(src, from) {
  const open = src.indexOf("{", from)
  let depth = 0
  for (let i = open; open >= 0 && i < src.length; i++) {
    if (src[i] === "{") depth++
    else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1)
  }
  throw new Error("unbalanced QML block")
}

// Runs one QML Process's handlers in a plain VM, so its events can arrive in any order.
function qmlProcess(qml, id, self, globals) {
  const at = qml.indexOf("id: " + id + "\n")
  assert.ok(at >= 0, id)
  const block = qmlBlock(qml, qml.lastIndexOf("Process {", at))
  const ctx = vm.createContext({ ...globals, [id]: self })
  const toast = qml.indexOf("  function _resultToast(")
  vm.runInContext(qml.slice(toast, qml.indexOf("\n  }", toast) + 4), ctx)
  if (globals.service) globals.service._resultToast = ctx._resultToast
  const fn = (src) => vm.runInContext("(" + src + ")", ctx)
  const stream = (name) => {
    const i = block.indexOf(name + ": StdioCollector")
    if (i < 0) return () => {}
    const inner = qmlBlock(block, i).slice(1, -1)
    return fn("function(text) { " + inner.slice(inner.indexOf("onStreamFinished:") + 17) + " }")
  }
  const handler = (name, statement) => {
    const i = block.search(new RegExp("\\n +" + name + ": "))
    if (i < 0) return () => {}
    const start = block.indexOf(": ", i) + 2
    const body = qmlBlock(block, start)
    return fn(statement ? "function() " + body : block.slice(start, block.indexOf("{", start)) + body)
  }
  const finish = block.indexOf("function tryFinish()")
  if (finish >= 0) self.tryFinish = fn("function tryFinish() " + qmlBlock(block, finish))
  return { started: handler("onStarted", true), exited: handler("onExited", false), out: stream("stdout"), err: stream("stderr") }
}

test("DownloadService finishes a process only after its exit and the end of its streams", () => {
  const qml = fs.readFileSync(path.join(__dirname, "..", "custom", "DownloadService.qml"), "utf8")
  const runner = (subcmd) => {
    const calls = []
    const service = { lastError: "", finished: (...a) => calls.push(a), refreshStatus: () => calls.push(["refresh"]) }
    const self = { subcmd, outText: "", errText: "", code: 0, exited: false, outDone: false, errDone: false, finished: false, destroy: () => calls.push(["destroy"]) }
    return { calls, service, ...qmlProcess(qml, "runner", self, { service }) }
  }

  // The exit code can arrive before the collectors hand over their text.
  const distill = runner("distill-run")
  distill.exited(0)
  assert.deepEqual(distill.calls, [], "no toast from an exit code alone")
  distill.out(JSON.stringify({ ok: true, processed: 3, succeeded: 2, failed: 1 }))
  assert.deepEqual(distill.calls, [], "stderr is still open")
  distill.err("")
  assert.deepEqual(distill.calls, [["failure", "Distilled 2/3 (1 failed)", ""], ["refresh"], ["destroy"]])
  assert.equal(distill.service.lastError, "Distilled 2/3 (1 failed)")

  const failed = runner("run")
  failed.exited(1)
  failed.err("stack trace\n")
  failed.out(JSON.stringify({ ok: false, error: "yt-dlp is not installed" }))
  assert.deepEqual(failed.calls, [["failure", "Download failed", "yt-dlp is not installed"], ["refresh"], ["destroy"]])

  const queued = runner("queue-add")
  queued.out(JSON.stringify({ ok: true, addedCount: 2 }))
  queued.err("")
  queued.exited(0)
  queued.exited(0)
  assert.deepEqual(queued.calls, [["success", "Queued 2 link(s)", ""], ["refresh"], ["destroy"]], "finishes once")

  // cancel-active stops the worker with exit 143: the cancel toast is the only one.
  const stopped = runner("run")
  stopped.exited(143)
  stopped.out("")
  stopped.err("")
  assert.deepEqual(stopped.calls, [["refresh"], ["destroy"]])

  const clips = []
  const clip = { pendingAction: "video", outText: "", exited: false, outDone: false, finished: false }
  const clipProc = qmlProcess(qml, "clipReadProc", clip, { service: { _dispatchWithSource: (action, text) => clips.push([action, text]) } })
  clipProc.started()
  clipProc.exited(0)
  assert.deepEqual(clips, [], "an early exit does not dispatch an empty clipboard")
  clipProc.out("https://example.com/v")
  assert.deepEqual(clips, [["video", "https://example.com/v"]])
  clip.pendingAction = "audio"
  clipProc.started()
  clipProc.out("https://example.com/a")
  clipProc.exited(0)
  assert.deepEqual(clips.at(-1), ["audio", "https://example.com/a"], "the next read finishes too")

  let emitted = 0
  const service = { refreshing: true, statusData: null, lastError: "", _emitChanged: () => { emitted++ } }
  const status = { pendingText: "{}", outText: "", stdinEnabled: true, code: 0, exited: false, outDone: false, finished: false }
  const statusProc = qmlProcess(qml, "statusProc", status, { service, write: () => {} })
  statusProc.started()
  statusProc.exited(0)
  assert.deepEqual([service.statusData, service.refreshing, emitted], [null, true, 0], "status waits for stdout")
  statusProc.out('{"jobs":[1]}')
  assert.deepEqual([JSON.stringify(service.statusData), service.refreshing, emitted], ['{"jobs":[1]}', false, 1])
  service.refreshing = true
  statusProc.started()
  statusProc.out('{"jobs":[]}')
  statusProc.exited(0)
  assert.deepEqual([JSON.stringify(service.statusData), service.refreshing, emitted], ['{"jobs":[]}', false, 2])
  service.refreshing = true
  statusProc.started()
  statusProc.exited(1)
  statusProc.out("")
  assert.deepEqual([JSON.stringify(service.statusData), service.refreshing, emitted], ['{"jobs":[]}', false, 2], "a failed probe keeps the last status")
})

const MAGNET = "magnet:?xt=urn:btih:" + "a".repeat(40)
// A stand-in aria2c: argv[0] is "aria2c", as the worker's cancel check reads it.
const fakeAria = (fx, name, { ignoreTerm }) => {
  const pidFile = path.join(fx.root, name + ".pid")
  const termLog = path.join(fx.root, name + ".term")
  const script = nodeScript(path.join(fx.root, "bin", name + ".js"), `
const fs = require("fs")
${ignoreTerm ? `process.on("SIGTERM", () => fs.appendFileSync(${JSON.stringify(termLog)}, "term\\n"))` : ""}
fs.writeFileSync(${JSON.stringify(pidFile)} + ".tmp", String(process.pid))
fs.renameSync(${JSON.stringify(pidFile)} + ".tmp", ${JSON.stringify(pidFile)})
setInterval(() => {}, 1000)
`)
  return { pidFile, termLog, script }
}
const turn = () => new Promise((resolve) => setImmediate(resolve))

test("the launcher and Settings cancel through cancel-active, and cancel-torrents stops the worker too", { timeout: 20000 }, async (t) => {
  const tab = fs.readFileSync(path.join(__dirname, "..", "custom", "tabs", "DownloadsTab.qml"), "utf8")
  assert.match(tab, /text: "Cancel Active"\n\s+onClicked: if \(root\.bridge\) root\.bridge\.runDownloadCommand\("cancel-active", ""\)/)
  assert.doesNotMatch(tab, /cancel-torrents|Cancel Torrents/)
  const command = Downloads.COMMANDS.find((c) => c.id === "download:torrent-cancel")
  assert.deepEqual([command.action, command.title, command.featureKey], ["cancel-active", "Cancel Active Downloads", "downloads"])
  const source = fs.readFileSync(WORKER_PATH, "utf8")
  assert.doesNotMatch(source, /\/comm`|function cmdCancelTorrents/, "one cancel path, with the uid and argv check")

  const fx = sttFixture(t)
  const aria = fakeAria(fx, "aria-live", { ignoreTerm: false })
  const home = path.join(fx.root, "home")
  fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true })
  fs.writeFileSync(path.join(home, ".local", "bin", "aria2c"), `#!/bin/bash\nexec -a aria2c ${JSON.stringify(process.execPath)} ${JSON.stringify(aria.script)}\n`, { mode: 0o755 })
  const env = { ...process.env, HOME: home, XDG_DATA_HOME: fx.data, OMACAST_NO_NOTIFY: "1" }
  const child = spawn(process.execPath, [WORKER_PATH, "run"], { env, stdio: ["pipe", "ignore", "inherit"] })
  let ariaPid = 0
  t.after(() => { for (const pid of [child.pid, ariaPid]) { try { process.kill(pid, "SIGKILL") } catch {} } })
  child.stdin.end(JSON.stringify({ kind: "torrent", source: MAGNET, config: { downloadDir: path.join(fx.root, "dl") } }))
  ariaPid = Number(await waitForFile(aria.pidFile))
  // Wait for parent worker's onPid upsertJob to finish writing downloads-state.json.
  const stateJson = await waitForFile(stateFile(fx, "downloads-state.json"), (text) => {
    try { return JSON.parse(text).jobs[0].pid === ariaPid } catch { return false }
  })
  const [job] = JSON.parse(stateJson).jobs
  assert.deepEqual([job.kind, job.status, job.pid, job.workerPid, typeof job.pidStart], ["torrent", "running", ariaPid, child.pid, "string"])

  const exited = once(child, "exit")
  const cli = spawnSync(process.execPath, [WORKER_PATH, "cancel-torrents"], { env, encoding: "utf8" })
  assert.deepEqual([cli.status, JSON.parse(cli.stdout)], [0, { ok: true, cancelled: 1 }])
  assert.equal(processGone(child.pid) && processGone(ariaPid), true, "the worker and its aria2c are stopped before cancel returns")
  assert.deepEqual(await exited, [143, null])
  assert.deepEqual(readState(fx, "downloads-state.json").jobs.map((j) => [j.status, j.detail, j.error]), [["cancelled", "Cancelled by user", ""]], "the stopped worker does not write \"failed\" over it")
})

test("cancel-active kills an aria2c that outlived its worker and counts a Distill item that has no job yet", { timeout: 20000 }, async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const orphan = fakeAria(fx, "aria-orphan", { ignoreTerm: true })
  const decoy = fakeAria(fx, "aria-decoy", { ignoreTerm: false })
  const procs = [orphan, decoy].map((a) => spawn(process.execPath, [a.script], { argv0: "aria2c", detached: true, stdio: "ignore" }))
  const bystander = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
  t.after(() => { for (const p of procs.concat(bystander)) { try { process.kill(p.pid, "SIGKILL") } catch {} } })
  await Promise.all([waitForFile(orphan.pidFile), waitForFile(decoy.pidFile)])
  const gone = exitedPid()
  const torrent = (id, extra) => ({ id, kind: "torrent", status: "interrupted", detail: "Interrupted (worker exited)", workerPid: gone, ...extra })
  writeState(fx, "downloads-state.json", { jobs: [
    // Its worker died: reconciling marks it interrupted before cancel looks at it.
    torrent("t-orphan", { status: "running", detail: "Downloading via aria2c", pid: procs[0].pid }),
    torrent("t-dead", { pid: gone }),
    torrent("t-not-aria", { pid: bystander.pid }),
    torrent("t-recycled", { pid: procs[1].pid, pidStart: "another-boot:1" }),
    { id: "distill-q-both", kind: "webpage", status: "running", detail: "Saving webpage as Markdown...", workerPid: bystander.pid }
  ] })
  const item = (id) => ({ id, url: "https://example.com/" + id, kind: "webpage", status: "running", error: "", workerPid: bystander.pid })
  writeState(fx, "distill-queue.json", { items: [item("q-early"), item("q-both")] })

  t.mock.timers.enable({ apis: ["setTimeout"] })
  const stop = new AbortController()
  let res = null
  const cancel = worker.cmdCancelActive().then((r) => { res = r; stop.abort() })
  await waitForFile(orphan.termLog, undefined, stop.signal).catch(() => {})
  assert.equal(res, null, "SIGTERM first, then a wait")
  assert.equal(processGone(procs[0].pid), false, "it ignored SIGTERM")
  while (!res) { t.mock.timers.tick(25); await turn() }
  await cancel
  assert.deepEqual(res, { ok: true, cancelled: 3 }, "the orphan torrent, the Distill job, and the Distill item with no job: never \"Nothing to cancel\"")
  while (!processGone(procs[0].pid)) await turn()
  assert.equal(procs[1].exitCode === null && procs[1].signalCode === null && !processGone(procs[1].pid), true, "a recycled aria2c pid is left alone")
  assert.equal(bystander.exitCode === null && bystander.signalCode === null && !processGone(bystander.pid), true, "a pid that is not aria2c is left alone")
  assert.deepEqual(readState(fx, "downloads-state.json").jobs.map((j) => [j.id, j.status]), [
    ["t-orphan", "cancelled"], ["t-dead", "interrupted"], ["t-not-aria", "interrupted"], ["t-recycled", "interrupted"], ["distill-q-both", "cancelled"]
  ])
  assert.deepEqual(readState(fx, "distill-queue.json").items.map((x) => [x.id, x.status, x.error]), [["q-early", "interrupted", "Cancelled by user"], ["q-both", "interrupted", "Cancelled by user"]])
})

test("a stopped worker waits for its children, kills the stubborn ones after 3 s, and only then removes stage dirs", { timeout: 30000 }, (t) => {
  const fx = sttFixture(t)
  const pidFile = path.join(fx.root, "pids.json")
  const termLog = path.join(fx.root, "term.log")
  const stubborn = nodeScript(path.join(fx.root, "bin", "stubborn"), `
const fs = require("fs")
const role = process.argv[2] === "grandchild" ? "grandchild" : "child"
process.on("SIGTERM", () => fs.appendFileSync(${JSON.stringify(termLog)}, role + "\\n"))
if (role === "child") require("child_process").spawn(process.execPath, [__filename, "grandchild"], { stdio: "inherit" })
else {
  fs.writeFileSync(${JSON.stringify(pidFile)} + ".tmp", JSON.stringify({ child: process.ppid, grandchild: process.pid }))
  fs.renameSync(${JSON.stringify(pidFile)} + ".tmp", ${JSON.stringify(pidFile)})
}
setInterval(() => {}, 1000)
`)
  // The worker module keeps "stopping" for good, so it runs in a process of its own with mocked timers.
  const harness = path.join(fx.root, "stop-harness.mjs")
  fs.writeFileSync(harness, `
import fs from "node:fs"
import path from "node:path"
import dns from "node:dns/promises"
import { mock } from "node:test"
import { once } from "node:events"
const [workerHref, stubborn, pidFile, termLog, dest] = process.argv.slice(2)
dns.lookup = async () => [{ address: "93.184.216.34", family: 4 }]
const worker = await import(workerHref)
const stateDir = path.join(process.env.XDG_DATA_HOME, "omacast")
const gone = (pid) => { try { const s = fs.readFileSync("/proc/" + pid + "/stat", "utf8"); return s.slice(s.lastIndexOf(")") + 2)[0] === "Z" } catch { return true } }
const waitFor = async (file, ready) => { const w = fs.watch(path.dirname(file)); try { while (!fs.existsSync(file) || !ready(fs.readFileSync(file, "utf8"))) await once(w, "change") } finally { w.close() } }
const turn = () => new Promise((resolve) => setImmediate(resolve))
worker.runTranscriptDownload("https://example.com/v", dest, { timestamps: false }, { id: "s1" }, { ytdlp: stubborn, transcriber: "" }).then(() => {}, () => {})
await waitFor(pidFile, (text) => text.length > 0)
const pids = Object.values(JSON.parse(fs.readFileSync(pidFile, "utf8")))
const exits = []
const rmAlive = []
const snap = () => ({ exits: exits.length, alive: pids.filter((p) => !gone(p)).length, stages: fs.readdirSync(stateDir).filter((f) => f.startsWith(".stage-")).length })
const realExit = process.exit
const realRm = fs.rmSync
fs.rmSync = (target, opts) => { if (path.basename(String(target)).startsWith(".stage-")) rmAlive.push(snap().alive); return realRm(target, opts) }
process.exit = (code) => { exits.push({ code, ...snap() }) }
mock.timers.enable({ apis: ["setTimeout"] })
const out = { running: snap() }
worker.stopAndExit(143)
worker.stopAndExit(143)
out.atStop = snap()
if (!exits.length) await waitFor(termLog, (text) => text.trim().split("\\n").length >= 2)
for (let i = 0; i < 59; i++) { mock.timers.tick(50); await turn() }
out.before3s = snap()
mock.timers.tick(50)
for (let i = 0; i < 100000 && pids.some((p) => !gone(p)); i++) await turn()
for (let i = 0; i < 40 && !exits.length; i++) { mock.timers.tick(50); await turn() }
for (let i = 0; i < 100; i++) { mock.timers.tick(50); await turn() }
out.exits = exits
out.rmAlive = rmAlive
out.term = fs.readFileSync(termLog, "utf8").trim().split("\\n").sort()
out.jobs = JSON.parse(fs.readFileSync(path.join(stateDir, "downloads-state.json"), "utf8")).jobs.map((j) => j.status)
for (const pid of pids) { try { process.kill(pid, "SIGKILL") } catch {} }
fs.writeSync(1, JSON.stringify(out))
realExit(0)
`)
  const run = spawnSync(process.execPath, [harness, pathToFileURL(WORKER_PATH).href, stubborn, pidFile, termLog, path.join(fx.root, "md")], {
    env: { ...process.env, XDG_DATA_HOME: fx.data, OMACAST_NO_NOTIFY: "1" }, encoding: "utf8", timeout: 25000
  })
  t.after(() => { try { for (const pid of Object.values(JSON.parse(fs.readFileSync(pidFile, "utf8")))) process.kill(pid, "SIGKILL") } catch {} })
  assert.equal(run.status, 0, run.stderr)
  const out = JSON.parse(run.stdout)
  assert.deepEqual(out.running, { exits: 0, alive: 2, stages: 1 })
  assert.deepEqual(out.atStop, { exits: 0, alive: 2, stages: 1 }, "no exit and no cleanup while children still run")
  assert.deepEqual(out.before3s, { exits: 0, alive: 2, stages: 1 }, "children that ignore SIGTERM get the whole grace period")
  assert.deepEqual(out.term, ["child", "grandchild"], "one SIGTERM to the group: a repeated stop signal does nothing")
  assert.deepEqual(out.rmAlive, [0], "the stage dir goes only after its writers are gone")
  assert.deepEqual(out.exits, [{ code: 143, exits: 0, alive: 0, stages: 0 }], "SIGKILL after 3 s, then one exit")
  assert.deepEqual(out.jobs, ["running"], "a stopping worker records no result of its own")
})

test("a timed-out yt-dlp or aria2c job says \"Timed out after …\", not a null exit code", { timeout: 20000 }, async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const pidFile = path.join(fx.root, "hang.pid")
  const hang = nodeScript(path.join(fx.root, "bin", "hang-tool"), `
const fs = require("fs")
const a = process.argv.slice(2)
if (a.includes("--skip-download")) {
  if (a.includes("--print")) console.log(JSON.stringify({ id: "vid1", title: "Slow Talk", language: "en" }))
  process.exit(0)
}
fs.writeFileSync(${JSON.stringify(pidFile)} + ".tmp", String(process.pid))
fs.renameSync(${JSON.stringify(pidFile)} + ".tmp", ${JSON.stringify(pidFile)})
setInterval(() => {}, 1000)
`)
  let pid = 0
  t.after(() => { try { process.kill(pid, "SIGKILL") } catch {} })
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const out = path.join(fx.root, "out")
  const timeOut = async (payload, tools, ms) => {
    const run = worker.cmdRun({ ...payload, config: { downloadDir: out, markdownDir: out } }, tools)
    pid = Number(await waitForFile(pidFile))
    fs.rmSync(pidFile)
    t.mock.timers.tick(ms)
    return run
  }
  const media = await timeOut({ kind: "audio", source: "https://example.com/watch" }, { ytdlp: hang }, 30 * 60 * 1000)
  assert.deepEqual([media.ok, media.error], [false, "Timed out after 30 min: yt-dlp download"])
  const audio = await timeOut({ kind: "transcript", source: "https://example.com/v" }, { ytdlp: hang, transcriber: fx.transcriber }, 30 * 60 * 1000)
  assert.deepEqual([audio.ok, audio.error], [false, "Timed out after 30 min: audio download for local STT (no captions found)"])
  const torrent = await timeOut({ kind: "torrent", source: MAGNET }, { aria2c: hang }, 12 * 60 * 60 * 1000)
  assert.deepEqual([torrent.ok, torrent.error], [false, "Timed out after 12 h: aria2c torrent download"])
  assert.deepEqual(readState(fx, "downloads-state.json").jobs.map((j) => [j.kind, j.status, j.detail]), [
    ["torrent", "failed", torrent.error], ["transcript", "failed", audio.error], ["audio", "failed", media.error]
  ])
})

test("state changes hold downloads-state.lock: a second writer never clobbers, and a stale lock is broken", { timeout: 20000 }, async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  // A second copy of the module stands in for another worker process: it has its own lock state.
  const peer = await import(pathToFileURL(WORKER_PATH).href + "?lock-peer")
  const lock = stateFile(fx, "downloads-state.lock")
  const queue = stateFile(fx, "distill-queue.json")
  const urls = () => readState(fx, "distill-queue.json").items.map((x) => x.url)
  writeState(fx, "distill-queue.json", { items: [] })

  const waits = t.mock.method(Atomics, "wait", () => "timed-out")
  const realRead = fs.readFileSync
  let held = null
  let peerError = null
  // The peer arrives in the middle of this worker's read-modify-write.
  const reads = t.mock.method(fs, "readFileSync", (file, ...rest) => {
    const data = realRead(file, ...rest)
    if (file === queue && held === null) {
      held = fs.existsSync(lock)
      try { peer.cmdQueueAdd("https://example.com/b") } catch (err) { peerError = err }
    }
    return data
  })
  assert.equal(worker.cmdQueueAdd("https://example.com/a").addedCount, 1)
  reads.mock.restore()
  assert.equal(held, true, "the lock file exists during the read-modify-write")
  assert.match(String(peerError && peerError.message), /locked/, "the peer gives up instead of writing its stale copy")
  const waited = waits.mock.calls.map((c) => c.arguments[3])
  assert.equal(waited.reduce((a, b) => a + b, 0) >= 3000 && Math.max(...waited) <= 100, true, "bounded backoff, about 3 s in all")
  assert.deepEqual(urls(), ["https://example.com/a"])
  assert.equal(fs.existsSync(lock), false, "released")
  assert.equal(peer.cmdQueueAdd("https://example.com/b").addedCount, 1)
  assert.deepEqual(urls(), ["https://example.com/b", "https://example.com/a"])

  // A dead holder, or a lock older than any real write, is broken without a wait.
  const before = waits.mock.callCount()
  fs.writeFileSync(lock, exitedPid() + " gone:1")
  assert.equal(worker.cmdQueueAdd("https://example.com/c").addedCount, 1)
  fs.writeFileSync(lock, String(process.pid))
  fs.utimesSync(lock, new Date(Date.now() - 60000), new Date(Date.now() - 60000))
  assert.equal(worker.cmdQueueAdd("https://example.com/d").addedCount, 1)
  assert.deepEqual([waits.mock.callCount(), fs.existsSync(lock), fs.readdirSync(path.dirname(lock)).filter((f) => f.includes(".lock"))], [before, false, []])
  waits.mock.restore()

  // Real processes: every parallel queue-add lands.
  const env = { ...process.env, XDG_DATA_HOME: fx.data, OMACAST_NO_NOTIFY: "1" }
  const adds = [1, 2, 3, 4, 5, 6].map((n) => {
    const child = spawn(process.execPath, [WORKER_PATH, "queue-add"], { env, stdio: ["pipe", "ignore", "inherit"] })
    child.stdin.end("https://example.com/p" + n)
    return once(child, "exit")
  })
  assert.deepEqual((await Promise.all(adds)).map(([code]) => code), [0, 0, 0, 0, 0, 0])
  assert.deepEqual(urls().filter((u) => /\/p\d$/.test(u)).sort(), [1, 2, 3, 4, 5, 6].map((n) => "https://example.com/p" + n))
})

test("torrent SSRF guard strips web seeds, preserves info hash, and blocks private trackers", async (t) => {
  const crypto = require("node:crypto")
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const seen = path.join(fx.root, "aria-seen.jsonl")
  const aria = nodeScript(path.join(fx.root, "bin", "fake-aria2c"), `
const fs = require("fs")
const target = process.argv[process.argv.length - 1]
const rec = { target, bytes: target.endsWith(".torrent") && fs.existsSync(target) ? fs.readFileSync(target).toString("base64") : null }
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify(rec) + "\\n")
`)
  const readSeen = () => fs.existsSync(seen) ? fs.readFileSync(seen, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []
  const bstr = (s) => Buffer.concat([Buffer.from(Buffer.byteLength(s) + ":"), Buffer.from(s)])
  const bdict = (entries) => Buffer.concat([Buffer.from("d"), ...entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).flatMap(([k, v]) => [bstr(k), v]), Buffer.from("e")])
  const blist = (items) => Buffer.concat([Buffer.from("l"), ...items, Buffer.from("e")])
  const infoRaw = bdict([["length", Buffer.from("i1024e")], ["name", bstr("ubuntu.iso")], ["piece length", Buffer.from("i16384e")], ["pieces", Buffer.concat([Buffer.from("20:"), Buffer.alloc(20, 0xab)])]])
  const wantHash = crypto.createHash("sha1").update(infoRaw).digest("hex")
  const out = path.join(fx.root, "dl")
  const runT = (source) => worker.cmdRun({ kind: "torrent", source, config: { downloadDir: out } }, { aria2c: aria })

  // 1. Magnet: strips ws/WS.1/xs/as (including percent-encoded keys) and keeps public tracker on non-80 port.
  const mag = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=ISO&ws=http%3A%2F%2F127.0.0.1%2Fssrf&WS.1=https%3A%2F%2Fevil.example%2Fa&%78%73=http%3A%2F%2F169.254.169.254%2F&as.2=http%3A%2F%2F10.0.0.1%2Fx&tr=http%3A%2F%2Ftracker.example.com%3A6969%2Fannounce"
  const mOk = await runT(mag)
  assert.equal(mOk.ok, true, mOk.error)
  const mTarget = readSeen().pop().target
  assert.doesNotMatch(mTarget, /[?&](ws|xs|as)(\.\d+)?=/i)
  assert.match(mTarget, /tr=http%3A%2F%2Ftracker\.example\.com%3A6969%2Fannounce/)

  // 2. Magnet with private / loopback / CGNAT / credentialed / DNS-rebind trackers: refused before aria2c.
  const countBefore = readSeen().length
  for (const badTr of [
    "http://127.0.0.1:8080/announce",
    "https://192.168.1.5/announce",
    "http://100.64.0.1:6969/announce",
    "http://[::1]:6969/announce",
    "http://user:pass@tracker.example.com/announce"
  ]) {
    const r = await runT("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=" + encodeURIComponent(badTr))
    assert.equal(r.ok, false, badTr)
  }
  t.mock.method(dnsPromises, "lookup", async (host) => [{ address: host === "rebind.example.com" ? "127.0.0.1" : "93.184.216.34", family: 4 }])
  assert.equal((await runT("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=http%3A%2F%2Frebind.example.com%2Fannounce")).ok, false)
  assert.equal(readSeen().length, countBefore, "aria2c never ran for blocked magnet trackers")

  // 3. Local .torrent: strips url-list & httpseeds, keeps info bytes/hash identical, cleans sanitized temp file.
  const torrentWithSeeds = bdict([
    ["announce", bstr("http://tracker.example.com:6969/announce")],
    ["httpseeds", blist([bstr("http://127.0.0.1/seed")])],
    ["info", infoRaw],
    ["url-list", blist([bstr("http://169.254.169.254/latest/meta-data/")])]
  ])
  const localFile = path.join(fx.root, "iso.torrent")
  fs.writeFileSync(localFile, torrentWithSeeds)
  const fOk = await runT(localFile)
  assert.equal(fOk.ok, true, fOk.error)
  const fRec = readSeen().pop()
  assert.notEqual(fRec.target, localFile, "sanitized copy handed to aria2c")
  assert.equal(fs.existsSync(fRec.target), false, "sanitized temp .torrent removed after aria2c exits")
  const sanitized = Buffer.from(fRec.bytes, "base64")
  assert.equal(sanitized.includes(Buffer.from("url-list")), false)
  assert.equal(sanitized.includes(Buffer.from("httpseeds")), false)
  assert.equal(sanitized.includes(infoRaw), true, "info bytes kept verbatim")
  assert.equal(crypto.createHash("sha1").update(infoRaw).digest("hex"), wantHash)

  // 4. Local .torrent with private tracker in announce-list: refused before aria2c.
  const badTorrent = bdict([
    ["announce", bstr("https://tracker.example.com/announce")],
    ["announce-list", blist([blist([bstr("http://10.0.0.8:8080/announce")])])],
    ["info", infoRaw]
  ])
  const badFile = path.join(fx.root, "bad.torrent")
  fs.writeFileSync(badFile, badTorrent)
  const beforeBad = readSeen().length
  assert.equal((await runT(badFile)).ok, false)
  assert.equal(readSeen().length, beforeBad)

  // 5. Remote .torrent: fetched safely, sanitized locally, redirect to loopback blocked.
  t.mock.method(globalThis, "fetch", async (u) => {
    if (String(u).includes("redir")) return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret.torrent" } })
    return new Response(torrentWithSeeds, { status: 200 })
  })
  const rOk = await runT("https://example.com/iso.torrent")
  assert.equal(rOk.ok, true, rOk.error)
  const rRec = readSeen().pop()
  assert.equal(rRec.target.startsWith("http"), false, "aria2c gets sanitized local file, not remote URL")
  assert.equal(Buffer.from(rRec.bytes, "base64").includes(Buffer.from("url-list")), false)
  assert.equal(fs.existsSync(rRec.target), false)
  const beforeRedir = readSeen().length
  assert.equal((await runT("https://example.com/redir.torrent")).ok, false)
  assert.equal(readSeen().length, beforeRedir)
})

test("runTorrentDownload never overwrites same-named files already in Downloads", async (t) => {
  const fx = sttFixture(t)
  const worker = await loadWorker()
  const downloadDir = path.join(fx.root, "Downloads")
  fs.mkdirSync(path.join(downloadDir, "Pack"), { recursive: true })
  fs.writeFileSync(path.join(downloadDir, "movie.mkv"), "old")
  fs.writeFileSync(path.join(downloadDir, "Pack", "a.txt"), "old-a")
  // Like aria2c with --check-integrity: it rewrites whatever sits at the target name.
  const aria2c = nodeScript(path.join(fx.root, "bin", "fake-aria2c"), `
const fs = require("fs"), path = require("path")
const dir = process.argv.find((a) => a.startsWith("--dir=")).slice(6)
fs.writeFileSync(path.join(dir, "movie.mkv"), "new")
fs.mkdirSync(path.join(dir, "Pack"), { recursive: true })
fs.writeFileSync(path.join(dir, "Pack", "a.txt"), "new-a")
`)
  const magnet = "magnet:?xt=urn:btih:" + "a".repeat(40)
  await worker.runTorrentDownload(magnet, downloadDir, { bonding: false }, { id: "tor1", kind: "torrent" }, { aria2c })
  assert.equal(fs.readFileSync(path.join(downloadDir, "movie.mkv"), "utf8"), "old")
  assert.equal(fs.readFileSync(path.join(downloadDir, "Pack", "a.txt"), "utf8"), "old-a")
  assert.equal(fs.readFileSync(path.join(downloadDir, "movie (2).mkv"), "utf8"), "new")
  assert.equal(fs.readFileSync(path.join(downloadDir, "Pack (2)", "a.txt"), "utf8"), "new-a")
  assert.deepEqual(fs.readdirSync(downloadDir).filter((f) => f.startsWith(".stage-")), [])
})
