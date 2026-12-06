var DEFAULT_SETTINGS = {
  downloadDir: "",
  markdownDir: "",
  distillDir: "",
  fastDownloads: true,
  timestamps: false,
  audioFormat: "m4a",
  bonding: true
}

var AUDIO_FORMATS = ["m4a", "mp3", "opus"]

var TRACKING_PARAMS = {
  fbclid: true, gclid: true, gbraid: true, wbraid: true, dclid: true,
  mc_cid: true, mc_eid: true, _hsenc: true, _hsmi: true,
  igsh: true, igshid: true, ref_src: true, ref_url: true,
  feature: true, si: true, spm: true
}

var COMMANDS = [
  {
    id: "download:video",
    action: "video",
    title: "Download Video",
    subtitle: "Downloads",
    glyph: "\uf03d",
    keywords: ["download", "video", "youtube", "yt-dlp", "mp4"],
    arguments: [{ name: "url", placeholder: "URL (empty = clipboard)", required: false }],
    featureKey: "downloads"
  },
  {
    id: "download:audio",
    action: "audio",
    title: "Download Audio",
    subtitle: "Downloads",
    glyph: "\uf001",
    keywords: ["download", "audio", "mp3", "m4a", "podcast", "music"],
    arguments: [{ name: "url", placeholder: "URL (empty = clipboard)", required: false }],
    featureKey: "downloads"
  },
  {
    id: "download:transcript",
    action: "transcript",
    title: "Download Transcript",
    subtitle: "Downloads",
    glyph: "\uf15c",
    keywords: ["download", "transcript", "subtitles", "captions", "markdown", "transcribe", "stt", "speech", "local", "audio", "file"],
    arguments: [{ name: "url", placeholder: "URL or local audio/video file (empty = clipboard)", required: false }],
    featureKey: "downloads"
  },
  {
    id: "download:webpage",
    action: "webpage",
    title: "Download Webpage",
    subtitle: "Downloads",
    glyph: "\uf0ac",
    keywords: ["download", "webpage", "save", "article", "markdown", "firecrawl"],
    arguments: [{ name: "url", placeholder: "URL (empty = clipboard)", required: false }],
    featureKey: "downloads"
  },
  {
    id: "download:queue-link",
    action: "queue-link",
    title: "Queue Link",
    subtitle: "Distill",
    glyph: "\uf055",
    keywords: ["queue", "link", "distill", "add", "later"],
    arguments: [{ name: "url", placeholder: "URLs or local audio/video paths (empty = clipboard)", required: false }],
    featureKey: "distill"
  },
  {
    id: "download:run-distill",
    action: "run-distill",
    title: "Run Distill",
    subtitle: "Distill",
    glyph: "\uf04b",
    keywords: ["run", "distill", "queue", "process", "batch", "transcribe", "stt"],
    arguments: [],
    featureKey: "distill"
  },
  {
    id: "download:queue",
    action: "queue-view",
    title: "Downloads & Distill Queue",
    subtitle: "Downloads",
    glyph: "\uf019",
    keywords: ["downloads", "distill", "queue", "torrents", "status", "jobs"],
    arguments: [],
    push: { kind: "downloads", title: "Downloads & Distill" },
    featureKey: "downloads"
  },
  {
    id: "download:torrent",
    action: "torrent",
    title: "Download Torrent",
    subtitle: "Torrents (aria2c)",
    glyph: "\uf0ed",
    keywords: ["torrent", "magnet", "aria2", "aria2c", "download"],
    arguments: [{ name: "source", placeholder: "Magnet or .torrent (empty = clipboard)", required: false }],
    featureKey: "torrents"
  },
  {
    id: "download:torrent-cancel",
    action: "cancel-active",
    title: "Cancel Active Downloads",
    subtitle: "Downloads \u00b7 Distill \u00b7 Torrents",
    glyph: "\uf057",
    keywords: ["cancel", "stop", "abort", "download", "distill", "torrent", "aria2c"],
    arguments: [],
    featureKey: "downloads"
  },
  {
    id: "download:bonding-status",
    action: "bonding-status",
    title: "Network Bonding Status",
    subtitle: "Downloads · Wi-Fi + iPhone USB & net-merge",
    glyph: "\uf1eb",
    keywords: ["bonding", "iphone", "hotspot", "wifi", "net-merge", "network", "usb"],
    arguments: [],
    featureKey: "downloads"
  }
]

function normalizeSettings(raw) {
  var src = raw && typeof raw === "object" ? raw : {}
  var fmt = String(src.audioFormat || DEFAULT_SETTINGS.audioFormat).toLowerCase()
  if (AUDIO_FORMATS.indexOf(fmt) < 0) fmt = DEFAULT_SETTINGS.audioFormat
  return {
    downloadDir: String(src.downloadDir || "").trim(),
    markdownDir: String(src.markdownDir || "").trim(),
    distillDir: String(src.distillDir || "").trim(),
    fastDownloads: src.fastDownloads !== false,
    timestamps: src.timestamps === true,
    audioFormat: fmt,
    bonding: src.bonding !== false
  }
}

function candidates() {
  return COMMANDS.map(function(c) {
    return {
      id: c.id,
      type: "command",
      kind: "download",
      title: c.title,
      subtitle: c.subtitle,
      keywords: c.keywords.slice(),
      typeLabel: "Download",
      glyph: c.glyph,
      glyphFont: "",
      arguments: c.arguments || [],
      run: c.push ? { push: c.push } : { action: c.action, featureKey: c.featureKey },
      featureKey: c.featureKey,
      rootSearch: { when: "always" }
    }
  })
}

function isUsableIpv4Parts(a, b, c, d) {
  if (!isFinite(a) || !isFinite(b) || !isFinite(c) || !isFinite(d)) return false
  if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return false
  if (a === 0) return false          // 0.0.0.0/8
  if (a === 127) return false        // loopback
  if (a === 169 && b === 254) return false // link-local
  if (a >= 224) return false         // multicast & reserved
  return true
}

function isUsableIpv4(ip) {
  var m = String(ip || "").trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  return isUsableIpv4Parts(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]))
}

function isPublicIp(ip) {
  var raw = String(ip || "").trim().toLowerCase()
  if (!raw) return false
  var zoneIdx = raw.indexOf("%")
  if (zoneIdx >= 0) raw = raw.slice(0, zoneIdx)

  var v4 = raw.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    var a = Number(v4[1]), b = Number(v4[2]), c = Number(v4[3]), d = Number(v4[4])
    if (!isUsableIpv4Parts(a, b, c, d)) return false
    if (a === 10) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    if (a === 100 && b >= 64 && b <= 127) return false // CGNAT 100.64.0.0/10
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
    if (a === 198 && (b === 18 || b === 19)) return false
    if (a === 198 && b === 51 && c === 100) return false
    if (a === 203 && b === 0 && c === 113) return false
    return true
  }

  // IPv6
  if (raw.indexOf(":") < 0) return false
  if (raw === "::" || raw === "::1" || raw === "0:0:0:0:0:0:0:1") return false
  var mapped = raw.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (mapped) return isPublicIp(mapped[1])
  if (raw.indexOf("fc") === 0 || raw.indexOf("fd") === 0) return false // ULA
  if (/^fe[89ab]/.test(raw)) return false // link-local fe80::/10
  if (raw.indexOf("ff") === 0) return false // multicast
  if (raw.indexOf("2001:db8") === 0 || raw.indexOf("2001:0db8") === 0) return false
  return true
}

function isPublicDomain(host) {
  var h = String(host || "").trim().replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase()
  if (!h || h.indexOf(".") < 0) return false
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return isPublicIp(h)
  if (h.indexOf(":") >= 0) return isPublicIp(h)
  var banned = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".arpa"]
  for (var i = 0; i < banned.length; i++) {
    if (h.length >= banned[i].length && h.slice(-banned[i].length) === banned[i]) return false
  }
  if (h === "localhost") return false
  var labels = h.split(".")
  for (var j = 0; j < labels.length; j++) {
    if (!labels[j] || !/^[a-z0-9_-]+$/i.test(labels[j])) return false
  }
  return true
}

function parseAuthorityUrl(raw) {
  var str = String(raw || "").trim()
  var m = str.match(/^(https?):\/\/([^/?#]*)([^]*)$/i)
  if (!m) return null
  var scheme = m[1].toLowerCase()
  var authority = m[2]
  if (!authority || authority.indexOf("@") >= 0) return null
  var host = authority
  var port = ""
  if (authority.charAt(0) === "[") {
    var closeBr = authority.indexOf("]")
    if (closeBr < 0) return null
    host = authority.slice(1, closeBr)
    var afterBr = authority.slice(closeBr + 1)
    if (afterBr) {
      if (afterBr.charAt(0) !== ":") return null
      port = afterBr.slice(1)
    }
  } else {
    var colIdx = authority.lastIndexOf(":")
    if (colIdx >= 0) {
      host = authority.slice(0, colIdx)
      port = authority.slice(colIdx + 1)
    }
  }
  if (port && !/^\d+$/.test(port)) return null
  return { scheme: scheme, host: host, port: port ? Number(port) : null, url: str }
}

function validatePublicUrl(raw) {
  var parsed = parseAuthorityUrl(raw)
  if (!parsed) {
    return { ok: false, error: "Enter a public HTTP or HTTPS URL without credentials" }
  }
  if (parsed.port !== null && parsed.port !== 80 && parsed.port !== 443) {
    return { ok: false, error: "Only ports 80 and 443 are allowed for public downloads" }
  }
  if (!isPublicDomain(parsed.host)) {
    return { ok: false, error: "Private, loopback, or local addresses are blocked" }
  }
  return { ok: true, url: parsed.url, host: parsed.host.toLowerCase(), scheme: parsed.scheme }
}

function cleanTrackingParams(rawUrl) {
  var str = String(rawUrl || "").trim()
  var hashIdx = str.indexOf("#")
  var base = hashIdx >= 0 ? str.slice(0, hashIdx) : str
  var frag = hashIdx >= 0 ? str.slice(hashIdx) : ""
  var qIdx = base.indexOf("?")
  if (qIdx < 0) return str
  var prefix = base.slice(0, qIdx)
  var queryStr = base.slice(qIdx + 1)
  var pairs = queryStr.split("&")
  var kept = []
  for (var i = 0; i < pairs.length; i++) {
    var part = pairs[i]
    if (!part) continue
    var eq = part.indexOf("=")
    var k = (eq >= 0 ? part.slice(0, eq) : part).toLowerCase()
    if (k.indexOf("utm_") === 0 || TRACKING_PARAMS[k]) continue
    kept.push(part)
  }
  return kept.length ? (prefix + "?" + kept.join("&") + frag) : (prefix + frag)
}

function extractHttpUrls(text) {
  var raw = String(text || "")
  var re = /https?:\/\/[^\s<>"{}|\\^`]+/gi
  var m
  var seen = {}
  var out = []
  var pairs = [["(", ")"], ["[", "]"]]
  while ((m = re.exec(raw)) !== null) {
    var tok = m[0].replace(/[.,;:!?'"`]+$/, "")
    for (var p = 0; p < pairs.length; p++) {
      var open = pairs[p][0], close = pairs[p][1]
      while (tok.length > 0 && tok.charAt(tok.length - 1) === close) {
        var oCount = tok.split(open).length - 1
        var cCount = tok.split(close).length - 1
        if (cCount > oCount) tok = tok.slice(0, -1).replace(/[.,;:!?'"`]+$/, "")
        else break
      }
    }
    var check = validatePublicUrl(tok)
    if (!check.ok) continue
    var cleaned = cleanTrackingParams(check.url)
    if (!seen[cleaned]) {
      seen[cleaned] = true
      out.push(cleaned)
    }
  }
  return out
}

function isMediaUrl(rawUrl) {
  var check = validatePublicUrl(rawUrl)
  if (!check.ok) return false
  var host = check.host
  var lower = check.url.toLowerCase().split(/[?#]/)[0]
  var mediaHosts = [
    "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be",
    "vimeo.com", "www.vimeo.com", "player.vimeo.com",
    "twitch.tv", "www.twitch.tv", "clips.twitch.tv",
    "tiktok.com", "www.tiktok.com", "vm.tiktok.com",
    "soundcloud.com", "www.soundcloud.com", "bandcamp.com"
  ]
  for (var i = 0; i < mediaHosts.length; i++) {
    if (host === mediaHosts[i] || host.slice(-("." + mediaHosts[i]).length) === "." + mediaHosts[i]) return true
  }
  if (host === "open.spotify.com" && (lower.indexOf("/episode/") >= 0 || lower.indexOf("/show/") >= 0)) return true
  if (/\.(mp4|mkv|webm|mov|avi|m4a|mp3|wav|opus|ogg|flac|aac)$/i.test(lower)) return true
  return false
}

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, function(_, hex) { return String.fromCharCode(parseInt(hex, 16)) })
    .replace(/&#(\d+);/g, function(_, num) { return String.fromCharCode(parseInt(num, 10)) })
}

function foldCaptions(input, automatic, timestamps) {
  var normalized = String(input || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  var blocks = normalized.split("\n\n")
  var lines = []
  var timed = []
  for (var b = 0; b < blocks.length; b++) {
    var rawLines = blocks[b].split("\n")
    var timingIdx = -1
    for (var t = 0; t < rawLines.length; t++) {
      if (rawLines[t].indexOf(" --> ") >= 0) { timingIdx = t; break }
    }
    if (timingIdx < 0) continue
    var timing = rawLines[timingIdx]
    var next = []
    for (var l = timingIdx + 1; l < rawLines.length; l++) {
      var cleaned = decodeHtmlEntities(rawLines[l].replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim()
      if (cleaned) next.push(cleaned)
    }
    if (!next.length) continue
    var maxOverlap = automatic ? next.length : Math.max(0, next.length - 1)
    var overlap = Math.min(lines.length, maxOverlap)
    while (overlap > 0) {
      var matched = true
      for (var k = 0; k < overlap; k++) {
        if (lines[lines.length - overlap + k] !== next[k]) { matched = false; break }
      }
      if (matched) break
      overlap--
    }
    var fresh = next.slice(overlap)
    if (timestamps && fresh.length > 0) {
      var timeTok = timing.trim().split(/\s+/)[0].split(/[.,]/)[0]
      var prefixed = timeTok.length === 5 ? ("00:" + timeTok) : timeTok
      timed.push("[" + prefixed + "] " + fresh.join(" "))
    }
    for (var f = overlap; f < next.length; f++) lines.push(next[f])
  }
  return timestamps ? timed.join("\n") : lines.join(" ")
}

function htmlToMarkdown(html, sourceUrl) {
  var raw = String(html || "")
  var titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  var title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() : ""

  var main = raw
  var artMatch = raw.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)
  var mainMatch = raw.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)
  var bodyMatch = raw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)
  if (artMatch && artMatch[1].length > 120) main = artMatch[1]
  else if (mainMatch && mainMatch[1].length > 120) main = mainMatch[1]
  else if (bodyMatch) main = bodyMatch[1]

  main = main
    .replace(/<(script|style|noscript|svg|nav|footer|aside|template)\b[^>]*>[\s\S]*?<\/\1>/gi, "\n")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, function(_, lvl, inner) {
      var hashes = "######".slice(0, Number(lvl))
      return "\n\n" + hashes + " " + inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() + "\n\n"
    })
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, function(_, code) {
      return "\n\n```\n" + code.replace(/<[^>]+>/g, "") + "\n```\n\n"
    })
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, function(_, code) {
      return "`" + code.replace(/<[^>]+>/g, "") + "`"
    })
    .replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, function(_, u1, u2, label) {
      var href = u1 || u2 || ""
      var txt = label.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      if (!href || !txt) return txt
      return "[" + txt + "](" + href + ")"
    })
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, function(_, q) {
      return "\n\n> " + q.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() + "\n\n"
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, function(_, li) {
      return "\n- " + li.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|tr)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")

  main = decodeHtmlEntities(main)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  if (main.length < 80) {
    return { ok: false, error: "The webpage has no readable article" }
  }
  return {
    ok: true,
    title: title || (validatePublicUrl(sourceUrl).host || "Webpage"),
    markdown: main
  }
}

function sanitizeFilename(title, ext) {
  var base = String(title || "download")
    .replace(/[/\\:*?"<>|\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "")
  if (!base) base = "download"
  if (base.length > 140) base = base.slice(0, 140).trim()
  var suffix = ext ? ("." + String(ext).replace(/^\./, "")) : ""
  return base + suffix
}

function formatMarkdownDocument(opts) {
  var o = opts && typeof opts === "object" ? opts : {}
  var title = String(o.title || "Untitled").replace(/\r?\n/g, " ").replace(/"/g, '\\"')
  var lines = ["---"]
  lines.push('title: "' + title + '"')
  if (o.source) lines.push("source: " + String(o.source).replace(/\r?\n/g, ""))
  if (o.kind) lines.push("kind: " + String(o.kind))
  if (o.date) lines.push("date: " + String(o.date))
  var metaKeys = ["method", "engine", "model"]
  for (var i = 0; i < metaKeys.length; i++) {
    var v = String(o[metaKeys[i]] || "").replace(/[\r\n]+/g, " ").trim()
    if (v) lines.push(metaKeys[i] + ": " + v)
  }
  lines.push("---", "", String(o.body || "").trim(), "")
  return lines.join("\n")
}

function formatClock(sec) {
  var t = Math.max(0, Math.floor(Number(sec) || 0))
  var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60
  function p2(n) { return n < 10 ? "0" + n : String(n) }
  return p2(h) + ":" + p2(m) + ":" + p2(x)
}

function formatTranscriptSegments(segments, timestamps) {
  var list = Array.isArray(segments) ? segments : []
  var out = []
  for (var i = 0; i < list.length; i++) {
    var seg = list[i]
    if (!seg) continue
    var text = String(seg.text || "").replace(/\s+/g, " ").trim()
    if (!text) continue
    out.push(timestamps ? ("[" + formatClock(seg.start) + "] " + text) : text)
  }
  return out.join(timestamps ? "\n" : " ")
}

function transcriberLabel(t) {
  if (!t || typeof t !== "object" || !t.available) return ""
  var model = String(t.model || "")
  var detail = [model, t.quantization].filter(function(x) { return x }).join(" ")
  return String(t.engine || "local") + (detail ? " (" + detail + ")" : "")
}

function parseTorrentInput(raw) {
  var s = String(raw || "").trim()
  if (!s) return { ok: false, error: "Enter or copy a magnet link or .torrent path/URL" }
  if (s.slice(0, 7).toLowerCase() === "magnet:") {
    return { ok: true, type: "magnet", value: s }
  }
  if (s.charAt(0) === "/" && /\.torrent$/i.test(s)) {
    return { ok: true, type: "file", value: s }
  }
  if (s.slice(0, 7).toLowerCase() === "file://") {
    var filePath = decodeURIComponent(s.slice(7))
    if (/\.torrent$/i.test(filePath)) return { ok: true, type: "file", value: filePath }
    return { ok: false, error: "Only .torrent files are accepted" }
  }
  var pub = validatePublicUrl(s)
  if (pub.ok) {
    var pathOnly = pub.url.split(/[?#]/)[0]
    if (/\.torrent$/i.test(pathOnly)) return { ok: true, type: "remote", value: pub.url }
    return { ok: false, error: "URL does not end in .torrent" }
  }
  return { ok: false, error: "Not a valid magnet link or .torrent source" }
}

function isValidInterfaceName(name) {
  return typeof name === "string" && name.length > 0 && /^[A-Za-z0-9_-]+$/.test(name)
}

function selectBondedPair(interfaces) {
  var list = Array.isArray(interfaces) ? interfaces : []
  var wifiList = []
  var phoneList = []
  for (var i = 0; i < list.length; i++) {
    var item = list[i]
    if (!item || !isValidInterfaceName(item.name)) continue
    var ips = Array.isArray(item.addresses) ? item.addresses : []
    var usableIp = ""
    for (var j = 0; j < ips.length; j++) {
      if (isUsableIpv4(ips[j])) { usableIp = ips[j]; break }
    }
    if (!usableIp) continue
    if (item.up === false) continue
    var drv = String(item.driver || "").toLowerCase()
    var desc = String(item.description || item.product || "").toLowerCase()
    if (item.isWifi) {
      wifiList.push({ name: item.name, ip: usableIp })
    } else if (item.isIphoneUsb || drv === "ipheth" || desc.indexOf("iphone") >= 0) {
      phoneList.push({ name: item.name, ip: usableIp })
    }
  }
  if (!wifiList.length || !phoneList.length) return null
  wifiList.sort(function(a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0) })
  phoneList.sort(function(a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0) })
  var w = wifiList[0]
  var p = phoneList[0]
  return {
    wifi: w.name,
    iphone: p.name,
    wifiIp: w.ip,
    iphoneIp: p.ip,
    aria2Arg: "--multiple-interface=" + w.name + "," + p.name
  }
}

function buildYtDlpArgs(kind, url, opts) {
  var o = opts && typeof opts === "object" ? opts : {}
  var args = ["--no-mtime", "--newline", "--no-playlist"]
  if (kind === "audio") {
    var afmt = AUDIO_FORMATS.indexOf(String(o.audioFormat || "m4a")) >= 0 ? String(o.audioFormat || "m4a") : "m4a"
    args.push("-x", "--audio-format", afmt)
  } else {
    args.push("-f", "bv*+ba/b", "--merge-output-format", "mp4")
  }
  if (o.fastDownloads !== false && o.aria2Path && !o.skipAria2) {
    var ariaArgs = ["-x", "8", "-s", "8", "-k", "1M"]
    if (o.bondedPair && o.bondedPair.aria2Arg) ariaArgs.push(o.bondedPair.aria2Arg)
    args.push("--external-downloader", o.aria2Path, "--external-downloader-args", "aria2c:" + ariaArgs.join(" "))
  }
  if (o.outputTemplate) args.push("-o", String(o.outputTemplate))
  args.push("--", url)
  return args
}

function buildAria2TorrentArgs(target, opts) {
  var o = opts && typeof opts === "object" ? opts : {}
  // --continue resumes the HTTP(S) part only. For torrent data found without
  // its control file, --check-integrity verifies the pieces and carries on.
  var args = ["--seed-time=0", "--summary-interval=2", "--allow-overwrite=false", "--auto-file-renaming=true", "--continue=true", "--check-integrity=true"]
  if (o.downloadDir) args.push("--dir=" + String(o.downloadDir))
  if (o.bondedPair && o.bondedPair.aria2Arg) args.push(o.bondedPair.aria2Arg)
  args.push("--", String(target))
  return args
}

function statusSections(snapshot, query) {
  var snap = snapshot && typeof snapshot === "object" ? snapshot : {}
  var q = String(query || "").trim().toLowerCase()
  function keep(row) {
    if (!q) return true
    var hay = (String(row.title || "") + " " + String(row.subtitle || "") + " " + String(row.typeLabel || "")).toLowerCase()
    return hay.indexOf(q) >= 0
  }

  var sections = []

  // Bonding & tools summary row
  var netRows = []
  var pair = snap.bondedPair
  var nm = snap.netMerge || {}
  var bondRow = {
    id: "dl:bonding",
    kind: "dl-info",
    title: pair ? ("Wi-Fi + iPhone Bonding Ready (" + pair.wifi + " + " + pair.iphone + ")") : "Single Connection (no plugged-in iPhone USB)",
    subtitle: "usbmuxd: " + (snap.usbmuxdActive ? "active" : "inactive") + " · net-merge: " + (nm.installed ? (nm.active ? "running" : "installed (off)") : "missing"),
    typeLabel: pair ? "Bonded" : "Network",
    glyph: "\uf1eb"
  }
  if (keep(bondRow)) netRows.push(bondRow)
  var runDistillRow = {
    id: "dl:action:run-distill",
    kind: "dl-action",
    action: "run-distill",
    title: "Run Distill Now",
    subtitle: "Process queued articles and videos",
    typeLabel: "Action",
    glyph: "\uf04b"
  }
  if (keep(runDistillRow)) netRows.push(runDistillRow)
  if (netRows.length) sections.push({ id: "dl-net", title: "Status & Actions", rows: netRows })

  var queue = Array.isArray(snap.queue) ? snap.queue : []
  var qRows = []
  for (var i = 0; i < queue.length; i++) {
    var item = queue[i]
    if (!item) continue
    var r = {
      id: "dlqueue:" + item.id,
      kind: "dl-queue-item",
      title: item.url,
      subtitle: item.kind + " · " + item.status + (item.error ? " — " + item.error : ""),
      typeLabel: item.status === "done" ? "Done" : (item.status === "failed" ? "Failed" : "Queued"),
      glyph: item.kind === "transcript" ? "\uf15c" : "\uf0ac"
    }
    if (keep(r)) qRows.push(r)
  }
  if (qRows.length) sections.push({ id: "dl-queue", title: "Distill Queue", rows: qRows })

  var jobs = Array.isArray(snap.jobs) ? snap.jobs : []
  var jRows = []
  for (var j = 0; j < jobs.length; j++) {
    var job = jobs[j]
    if (!job) continue
    var jr = {
      id: "dljob:" + job.id,
      kind: "dl-job",
      title: job.title || job.url || job.kind,
      subtitle: (job.bonded ? "iPhone · " : "") + job.status + (job.detail ? " — " + job.detail : ""),
      typeLabel: String(job.kind || "Job"),
      glyph: job.kind === "torrent" ? "\uf0ed" : "\uf019"
    }
    if (keep(jr)) jRows.push(jr)
  }
  if (jRows.length) sections.push({ id: "dl-jobs", title: "Recent & Active Jobs", rows: jRows })

  return sections
}

function detailFor(rowId, snapshot) {
  var snap = snapshot && typeof snapshot === "object" ? snapshot : {}
  var id = String(rowId || "")
  if (id === "dl:bonding") {
    var ifaces = Array.isArray(snap.interfaces) ? snap.interfaces : []
    var tools = snap.tools || {}
    var lines = ["Tools:"]
    var tNames = Object.keys(tools).sort()
    for (var t = 0; t < tNames.length; t++) {
      var tv = tools[tNames[t]]
      if (tv && typeof tv === "object") tv = tv.available ? (transcriberLabel(tv) + " — " + tv.path) : ""
      lines.push("  " + tNames[t] + ": " + (tv || "missing"))
    }
    lines.push("", "Interfaces:")
    for (var k = 0; k < ifaces.length; k++) {
      var ic = ifaces[k]
      lines.push("  " + ic.name + " [" + (ic.isWifi ? "Wi-Fi" : (ic.isIphoneUsb ? "iPhone USB" : "Other")) + "] " + (ic.addresses || []).join(", "))
    }
    return {
      text: lines.join("\n"),
      info: [
        { label: "Bonded Pair", value: snap.bondedPair ? (snap.bondedPair.wifi + " + " + snap.bondedPair.iphone) : "None" },
        { label: "usbmuxd", value: snap.usbmuxdActive ? "Active" : "Inactive" },
        { label: "net-merge", value: snap.netMerge && snap.netMerge.installed ? (snap.netMerge.active ? "Running" : "Stopped") : "Not installed" },
        { label: "Local STT", value: transcriberLabel(tools.transcriber) || "Not installed" }
      ]
    }
  }
  if (id.indexOf("dlqueue:") === 0) {
    var qid = id.slice("dlqueue:".length)
    var q = (snap.queue || []).filter(function(x) { return x && x.id === qid })[0]
    if (!q) return null
    return {
      text: q.url + (q.outputPath ? "\n\nSaved to:\n" + q.outputPath : "") + (q.error ? "\n\nError:\n" + q.error : ""),
      info: [
        { label: "Type", value: q.kind || "webpage" },
        { label: "Status", value: q.status || "queued" }
      ]
    }
  }
  if (id.indexOf("dljob:") === 0) {
    var jid = id.slice("dljob:".length)
    var job = (snap.jobs || []).filter(function(x) { return x && x.id === jid })[0]
    if (!job) return null
    return {
      text: (job.url || "") + (job.outputPath ? "\n\nOutput:\n" + job.outputPath : "") + (job.error ? "\n\nError:\n" + job.error : ""),
      info: [
        { label: "Kind", value: String(job.kind || "") },
        { label: "Status", value: String(job.status || "") },
        { label: "Bonded", value: job.bonded ? "Wi-Fi + iPhone" : "No" }
      ]
    }
  }
  return {
    text: "Press Enter to process queued Distill links.",
    info: [{ label: "Queued", value: String((snap.queue || []).filter(function(x) { return x && (x.status === "queued" || x.status === "interrupted") }).length) }]
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    AUDIO_FORMATS: AUDIO_FORMATS,
    COMMANDS: COMMANDS,
    normalizeSettings: normalizeSettings,
    candidates: candidates,
    isUsableIpv4: isUsableIpv4,
    isPublicIp: isPublicIp,
    isPublicDomain: isPublicDomain,
    validatePublicUrl: validatePublicUrl,
    cleanTrackingParams: cleanTrackingParams,
    extractHttpUrls: extractHttpUrls,
    isMediaUrl: isMediaUrl,
    foldCaptions: foldCaptions,
    htmlToMarkdown: htmlToMarkdown,
    sanitizeFilename: sanitizeFilename,
    formatMarkdownDocument: formatMarkdownDocument,
    formatTranscriptSegments: formatTranscriptSegments,
    transcriberLabel: transcriberLabel,
    parseTorrentInput: parseTorrentInput,
    selectBondedPair: selectBondedPair,
    buildYtDlpArgs: buildYtDlpArgs,
    buildAria2TorrentArgs: buildAria2TorrentArgs,
    statusSections: statusSections,
    detailFor: detailFor
  }
}
