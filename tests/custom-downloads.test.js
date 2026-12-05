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
