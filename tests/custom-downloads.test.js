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
