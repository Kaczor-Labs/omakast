var VIEW_KIND = "tailnet-picker"
var SWITCH_SEND = "tailnetSend"
var SWITCH_RECEIVE = "tailnetReceive"
var LINUX_SOCKET = "/var/run/tailscale/tailscaled.sock"
var LOCALAPI_FILES_URL = "http://local-tailscaled.sock/localapi/v0/files/"
var WAITSEC = 3600
var SPACE_MARGIN_BYTES = 256 * 1024 * 1024
var MAX_BACKOFF_FAILURES = 5
var BACKOFF_SECONDS = [1, 2, 4, 8, 16]
var FALLBACK_NAME = "file"
var MAX_NAME_BYTES = 255
var MAX_EXTENSION_BYTES = 32

var DEFAULT_SETTINGS = {
  defaultDeviceId: "",
  receiveDir: ""
}

var KEYWORDS = ["tailscale", "taildrop", "tailnet", "send", "share", "device", "transfer"]

function tailnetBuiltin(slug, title, glyph, switchId, action) {
  return {
    id: "builtin:" + slug,
    title: title,
    subtitle: "Tailnet",
    glyph: glyph,
    keywords: KEYWORDS.slice(),
    featureKey: switchId,
    run: { bridgeAction: action },
    rootSearch: { when: "always" }
  }
}

var BUILTINS = [
  tailnetBuiltin("tailnet-send-selection", "Send Selected Files to Device", "\uf1d8", SWITCH_SEND, "tailnet-send-selection"),
  tailnetBuiltin("tailnet-send-clipboard", "Send Copied Files to Device", "\uf0ea", SWITCH_SEND, "tailnet-send-clipboard"),
  tailnetBuiltin("tailnet-send-file", "Send File to Device\u2026", "\uf07b", SWITCH_SEND, "tailnet-send-file"),
  tailnetBuiltin("tailnet-cancel-transfer", "Cancel Tailnet Transfer", "\uf057", SWITCH_SEND, "tailnet-cancel-transfer"),
  tailnetBuiltin("tailnet-reveal-last-received", "Reveal Last Received File", "\uf019", SWITCH_RECEIVE, "tailnet-reveal-last-received")
]

function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v)
}

function normalizeSettings(raw) {
  var src = isPlainObject(raw) ? raw : {}
  return {
    defaultDeviceId: typeof src.defaultDeviceId === "string" ? src.defaultDeviceId.trim() : "",
    receiveDir: typeof src.receiveDir === "string" ? src.receiveDir.trim() : ""
  }
}

function mergePatch(current, patch) {
  if (!isPlainObject(patch)) throw new Error("tailnet patch must be an object")
  var next = normalizeSettings(current)
  for (var key in patch) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
      throw new Error("Unknown tailnet setting: " + key)
    }
    if (typeof patch[key] !== "string") {
      throw new Error("Tailnet setting " + key + " must be a string")
    }
    next[key] = patch[key].trim()
  }
  return normalizeSettings(next)
}

function targetAddress(address) {
  if (typeof address !== "string" || address.length === 0) return null
  if (!/^[0-9A-Fa-f:.]+$/.test(address)) return null
  return address.indexOf(":") >= 0 ? ("[" + address + "]:") : (address + ":")
}

function utf8ByteLength(str) {
  var bytes = 0
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i)
    if (code <= 0x7f) bytes += 1
    else if (code <= 0x7ff) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}

function trimToUtf8Bytes(str, maxBytes) {
  if (utf8ByteLength(str) <= maxBytes) return str
  var out = ""
  var bytes = 0
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i)
    var step = 1
    var add = 1
    if (code <= 0x7f) add = 1
    else if (code <= 0x7ff) add = 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      var next = str.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        add = 4
        step = 2
      } else {
        add = 3
      }
    } else {
      add = 3
    }
    if (bytes + add > maxBytes) break
    out += str.slice(i, i + step)
    bytes += add
    if (step === 2) i++
  }
  return out
}

function isNonGraphicCodePoint(cp) {
  if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return true
  if (cp === 0x00ad || cp === 0x061c || cp === 0x180e || cp === 0xfeff) return true
  if (cp === 0x2028 || cp === 0x2029) return true
  if (cp >= 0x200b && cp <= 0x200f) return true
  if (cp >= 0x202a && cp <= 0x202e) return true
  if (cp >= 0x2060 && cp <= 0x206f) return true
  if (cp >= 0xd800 && cp <= 0xdfff) return true
  if (cp >= 0xe000 && cp <= 0xf8ff) return true
  if (cp >= 0xfff9 && cp <= 0xfffb) return true
  if (cp >= 0xe0000 && cp <= 0xe007f) return true
  if (cp >= 0xf0000) return true
  return false
}

function stripNonGraphic(str) {
  var normalized = typeof str.normalize === "function" ? str.normalize("NFC") : str
  var out = ""
  for (var i = 0; i < normalized.length; i++) {
    var hi = normalized.charCodeAt(i)
    var cp = hi
    var step = 1
    if (hi >= 0xd800 && hi <= 0xdbff && i + 1 < normalized.length) {
      var lo = normalized.charCodeAt(i + 1)
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = ((hi - 0xd800) << 10) + (lo - 0xdc00) + 0x10000
        step = 2
      }
    }
    if (!isNonGraphicCodePoint(cp)) {
      out += normalized.slice(i, i + step)
    }
    if (step === 2) i++
  }
  return out
}

function cutName(name, maxBytes) {
  if (utf8ByteLength(name) <= maxBytes) return name
  var dot = name.lastIndexOf(".")
  var stem = name
  var suffix = ""
  if (dot > 0) {
    var candidateSuffix = name.slice(dot)
    if (utf8ByteLength(candidateSuffix) <= MAX_EXTENSION_BYTES) {
      stem = name.slice(0, dot)
      suffix = candidateSuffix
    }
  }
  var budget = Math.max(0, maxBytes - utf8ByteLength(suffix))
  stem = trimToUtf8Bytes(stem, budget)
  return (stem + suffix).replace(/^\s+|\s+$/g, "")
}

function sanitizeFileName(rawName) {
  var input = String(rawName === undefined || rawName === null ? "" : rawName)
  var graphic = stripNonGraphic(input)
  var clean = graphic.replace(/[\/\\:*"<>|]/g, "_").replace(/^\s+|\s+$/g, "")
  if (clean.charAt(0) === ".") clean = "_" + clean.slice(1)
  var lower = clean.toLowerCase()
  if (lower.slice(-8) === ".partial" || lower.slice(-8) === ".deleted") {
    clean += "_"
  }
  clean = cutName(clean, MAX_NAME_BYTES)
  return clean.length > 0 ? clean : FALLBACK_NAME
}

function collisionName(sanitized, index) {
  var base = sanitizeFileName(sanitized)
  var n = Math.max(2, Math.floor(Number(index) || 2))
  var tag = " (" + n + ")"
  var dot = base.lastIndexOf(".")
  var stem = base
  var ext = ""
  if (dot > 0) {
    var candidateExt = base.slice(dot)
    if (utf8ByteLength(candidateExt) <= MAX_EXTENSION_BYTES) {
      stem = base.slice(0, dot)
      ext = candidateExt
    }
  }
  var budget = Math.max(1, MAX_NAME_BYTES - utf8ByteLength(tag) - utf8ByteLength(ext))
  var trimmedStem = trimToUtf8Bytes(stem, budget).replace(/\s+$/g, "")
  if (!trimmedStem) trimmedStem = FALLBACK_NAME
  return trimmedStem + tag + ext
}

function pickPeerAddress(addresses) {
  if (!Array.isArray(addresses)) return null
  var usable = []
  for (var i = 0; i < addresses.length; i++) {
    if (targetAddress(addresses[i]) !== null) usable.push(addresses[i])
  }
  for (var j = 0; j < usable.length; j++) {
    if (usable[j].indexOf(":") < 0) return usable[j]
  }
  return usable.length > 0 ? usable[0] : null
}

function osGlyph(osName) {
  var k = String(osName || "").toLowerCase()
  if (k === "macos") return "\uf109"
  if (k === "ios" || k === "android") return "\uf10b"
  if (k === "linux") return "\uf233"
  if (k === "windows") return "\uf108"
  return "\uf6ff"
}

function parseStatus(jsonText) {
  var doc
  try {
    doc = typeof jsonText === "string" ? JSON.parse(jsonText) : jsonText
  } catch (e) {
    return { ok: false, backendState: "", isRunning: false, peers: [], error: "Tailscale did not answer." }
  }
  if (!isPlainObject(doc)) {
    return { ok: false, backendState: "", isRunning: false, peers: [], error: "Tailscale did not answer." }
  }
  var backendState = typeof doc.BackendState === "string" ? doc.BackendState : ""
  var selfNode = isPlainObject(doc.Self) ? doc.Self : null
  var ownerId = selfNode && typeof selfNode.UserID === "number" ? selfNode.UserID : null
  var peerMap = isPlainObject(doc.Peer) ? doc.Peer : {}
  var peers = []
  var keys = Object.keys(peerMap)
  for (var i = 0; i < keys.length; i++) {
    var node = peerMap[keys[i]]
    if (!isPlainObject(node)) continue
    if (node.TaildropTarget !== 1) continue
    if (ownerId === null || node.UserID !== ownerId) continue
    if (Array.isArray(node.Tags) && node.Tags.length > 0) continue
    if (node.ShareeNode === true) continue
    var id = typeof node.ID === "string" ? node.ID : ""
    if (!id) continue
    var addr = pickPeerAddress(node.TailscaleIPs)
    if (!addr) continue
    var dns = typeof node.DNSName === "string" ? node.DNSName : ""
    var firstLabel = dns ? dns.split(".")[0] : ""
    var name = firstLabel || (typeof node.HostName === "string" ? node.HostName : "")
    if (!name) continue
    var osName = typeof node.OS === "string" ? node.OS : ""
    var curAddr = typeof node.CurAddr === "string" ? node.CurAddr : ""
    peers.push({
      id: id,
      name: name,
      os: osName,
      address: addr,
      isRelayed: curAddr.length === 0,
      glyph: osGlyph(osName)
    })
  }
  peers.sort(function(a, b) {
    var al = a.name.toLowerCase()
    var bl = b.name.toLowerCase()
    if (al !== bl) return al < bl ? -1 : 1
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)
  })
  return {
    ok: true,
    backendState: backendState,
    isRunning: backendState === "Running",
    peers: peers,
    error: ""
  }
}

function sendArgv(name, address) {
  var target = targetAddress(address)
  if (!target) return null
  return ["file", "cp", "--name=" + sanitizeFileName(name), "-", target]
}

function folderArchiveArgv(parentDir, folderName) {
  return [
    "--format", "zip",
    "--options", "zip:compression=store",
    "-cf", "-",
    "-C", String(parentDir || ""),
    "--", String(folderName || "")
  ]
}

function waiterArgv(socketPath, waitSec) {
  var sock = String(socketPath || LINUX_SOCKET)
  var sec = Math.max(0, Math.floor(Number(waitSec === undefined ? WAITSEC : waitSec) || 0))
  return [
    "-sS",
    "--unix-socket", sock,
    "-H", "Sec-Tailscale: localapi",
    "-o", "-",
    "-w", "\n%{http_code}",
    LOCALAPI_FILES_URL + "?waitsec=" + sec
  ]
}

function moverArgv(stageDir) {
  return ["file", "get", "--verbose", "--conflict=rename", String(stageDir || "")]
}

function r1WaiterArgv(stageDir) {
  return ["file", "get", "--wait", "--verbose", "--conflict=rename", String(stageDir || "")]
}

function parseWaiterOutput(stdout, exitCode) {
  var code = Number(exitCode)
  if (code === 7) {
    return { action: "backoff-probe", httpCode: 0, files: [], reason: "socket-connect" }
  }
  if (code !== 0) {
    return { action: "backoff", httpCode: 0, files: [], reason: "curl-exit-" + code }
  }
  var text = String(stdout || "")
  var trimmed = text.replace(/\r?\n$/, "")
  var nl = trimmed.lastIndexOf("\n")
  var codeStr = nl >= 0 ? trimmed.slice(nl + 1).trim() : trimmed.trim()
  var body = nl >= 0 ? trimmed.slice(0, nl).trim() : ""
  var httpCode = parseInt(codeStr, 10)
  if (!isFinite(httpCode)) {
    return { action: "backoff", httpCode: 0, files: [], reason: "invalid-http-code" }
  }
  if (httpCode === 400 || httpCode === 404 || httpCode === 405) {
    return { action: "fallback-r1", httpCode: httpCode, files: [], reason: "endpoint-unsupported" }
  }
  if (httpCode === 401 || httpCode === 403) {
    return { action: "paused-permission", httpCode: httpCode, files: [], reason: "permission" }
  }
  if (httpCode >= 500 && httpCode <= 599) {
    return { action: "backoff", httpCode: httpCode, files: [], reason: "daemon-5xx" }
  }
  if (httpCode !== 200) {
    return { action: "backoff", httpCode: httpCode, files: [], reason: "http-" + httpCode }
  }
  if (!body || body === "null") {
    return { action: "wait", httpCode: 200, files: [], reason: "empty" }
  }
  var list
  try {
    list = JSON.parse(body)
  } catch (e) {
    return { action: "backoff", httpCode: 200, files: [], reason: "invalid-json" }
  }
  if (list === null || (Array.isArray(list) && list.length === 0)) {
    return { action: "wait", httpCode: 200, files: [], reason: "empty" }
  }
  if (!Array.isArray(list)) {
    return { action: "backoff", httpCode: 200, files: [], reason: "unexpected-body" }
  }
  var files = []
  for (var i = 0; i < list.length; i++) {
    var entry = list[i]
    if (!isPlainObject(entry) || typeof entry.Name !== "string") continue
    var size = Number(entry.Size)
    files.push({ Name: entry.Name, Size: isFinite(size) && size >= 0 ? size : 0 })
  }
  return {
    action: files.length > 0 ? "move" : "wait",
    httpCode: 200,
    files: files,
    reason: files.length > 0 ? "files-ready" : "empty"
  }
}

function classifyStagedRecovery(stagedFiles, inboxFiles, manifestFiles) {
  var inboxNames = {}
  var i
  if (Array.isArray(inboxFiles)) {
    for (i = 0; i < inboxFiles.length; i++) {
      var item = inboxFiles[i]
      if (item && typeof item.Name === "string") inboxNames[item.Name] = true
    }
  }
  var manifestSizes = {}
  if (Array.isArray(manifestFiles)) {
    for (i = 0; i < manifestFiles.length; i++) {
      var m = manifestFiles[i]
      if (m && typeof m.Name === "string" && typeof m.Size === "number") {
        manifestSizes[m.Name] = m.Size
      }
    }
  }
  var out = []
  if (!Array.isArray(stagedFiles)) return out
  for (i = 0; i < stagedFiles.length; i++) {
    var s = stagedFiles[i]
    if (!s || typeof s.name !== "string") continue
    if (Object.prototype.hasOwnProperty.call(inboxNames, s.name)) {
      out.push({ name: s.name, action: "delete" })
    } else if (
      Object.prototype.hasOwnProperty.call(manifestSizes, s.name)
      && Number(s.size) === manifestSizes[s.name]
    ) {
      out.push({ name: s.name, action: "publish" })
    } else {
      out.push({ name: s.name, action: "unconfirmed" })
    }
  }
  return out
}

function parseVerboseWroteLines(text) {
  var out = {}
  var lines = String(text || "").split(/\r?\n/)
  for (var i = 0; i < lines.length; i++) {
    var m = /^wrote\s+(.+)\s+\((\d+)\s+bytes?\)\s*$/.exec(lines[i].trim())
    if (m) out[m[1]] = parseInt(m[2], 10)
  }
  return out
}

function parseUriList(text) {
  var lines = String(text || "").split(/\r?\n/)
  var paths = []
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim()
    if (!line || line.charAt(0) === "#") continue
    if (line.indexOf("file://") !== 0) continue
    var rest = line.slice(7)
    var slash = rest.indexOf("/")
    if (slash < 0) continue
    var host = rest.slice(0, slash)
    if (host && host !== "localhost") continue
    var encoded = rest.slice(slash)
    try {
      paths.push(decodeURIComponent(encoded))
    } catch (e) {
      paths.push(encoded)
    }
  }
  return paths
}

function formatSendProgress(st) {
  if (!st || !st.active) return ""
  if (st.waiting) return "Waiting for " + (st.peerName || "device") + "\u2026"
  var label = st.itemName || "file"
  var tail = st.totalItems > 1 ? (" \u00b7 " + st.itemIndex + " of " + st.totalItems) : ""
  if (st.finishing) return label + " \u00b7 Finishing\u2026" + tail
  var pct = Math.max(0, Math.min(99, Math.floor(Number(st.percent) || 0)))
  return label + " \u00b7 " + pct + " %" + tail
}

function formatSentSummary(sentCount, skippedCount, peerName) {
  var noun = sentCount === 1 ? "file" : "files"
  var base = "Sent " + sentCount + " " + noun + " to " + (peerName || "device")
  if (skippedCount > 0) base += " (" + skippedCount + " skipped)"
  return base
}

var MAX_RETRY_MS = 86400000

// A timer delay from untrusted config: finite, positive and small enough that
// setTimeout does not overflow it to 1 ms.
function clampRetryMs(raw, fallback) {
  var n = Number(raw)
  if (raw === null || raw === undefined || raw === "" || !isFinite(n) || n <= 0) return fallback
  return Math.min(Math.max(Math.round(n), 1), MAX_RETRY_MS)
}

function formatReceiveStatus(st) {
  if (!st || !st.state) return "Off"
  switch (st.state) {
    case "waiting":
      return st.mode === "r1" ? "Waiting for files (compatibility mode)" : "Waiting for files"
    case "moving":
      return st.percent >= 0 ? ("Receiving files \u00b7 " + st.percent + " %") : "Receiving files\u2026"
    case "not-running":
      return "Tailscale is not running"
    case "unavailable":
      return "Tailscale is not installed"
    case "paused-permission":
      return "Paused: run sudo tailscale set --operator=$USER"
    case "paused-no-space":
      return "Paused: not enough free disk space"
    case "paused":
      return "Paused: " + (st.detail || "could not reach Tailscale")
    case "error":
      return "Error: " + (st.detail || "could not save received files")
    default:
      return String(st.detail || st.state)
  }
}

function pickerSections(peers, query, pendingCount, defaultDeviceId) {
  var q = String(query || "").trim().toLowerCase()
  var list = Array.isArray(peers) ? peers : []
  var rows = []
  for (var i = 0; i < list.length; i++) {
    var p = list[i]
    if (!p) continue
    if (q && p.name.toLowerCase().indexOf(q) < 0 && String(p.os || "").toLowerCase().indexOf(q) < 0) continue
    var subParts = []
    if (p.os) subParts.push(p.os)
    if (p.isRelayed) subParts.push("relayed")
    if (defaultDeviceId && p.id === defaultDeviceId) subParts.push("default")
    rows.push({
      id: "tailnet:peer:" + p.id,
      title: p.name,
      subtitle: subParts.join(" \u00b7 "),
      glyph: p.glyph || osGlyph(p.os),
      typeLabel: p.isRelayed ? "Relayed" : "Direct"
    })
  }
  if (rows.length === 0) {
    return [{
      title: "Tailnet Devices",
      rows: [{
        id: "tailnet:empty",
        title: q ? "No matching devices" : "None of your devices can receive files right now",
        subtitle: "Make sure Tailscale is running on both devices",
        glyph: "\uf6ff",
        typeLabel: "Status"
      }]
    }]
  }
  var noun = pendingCount === 1 ? "item" : "items"
  return [{
    title: pendingCount > 0 ? ("Send " + pendingCount + " " + noun + " to\u2026") : "Tailnet Devices",
    rows: rows
  }]
}

if (typeof module !== "undefined") {
  module.exports = {
    VIEW_KIND: VIEW_KIND,
    SWITCH_SEND: SWITCH_SEND,
    SWITCH_RECEIVE: SWITCH_RECEIVE,
    LINUX_SOCKET: LINUX_SOCKET,
    LOCALAPI_FILES_URL: LOCALAPI_FILES_URL,
    WAITSEC: WAITSEC,
    clampRetryMs: clampRetryMs,
    SPACE_MARGIN_BYTES: SPACE_MARGIN_BYTES,
    MAX_BACKOFF_FAILURES: MAX_BACKOFF_FAILURES,
    BACKOFF_SECONDS: BACKOFF_SECONDS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    BUILTINS: BUILTINS,
    normalizeSettings: normalizeSettings,
    mergePatch: mergePatch,
    targetAddress: targetAddress,
    sanitizeFileName: sanitizeFileName,
    collisionName: collisionName,
    osGlyph: osGlyph,
    parseStatus: parseStatus,
    sendArgv: sendArgv,
    folderArchiveArgv: folderArchiveArgv,
    waiterArgv: waiterArgv,
    moverArgv: moverArgv,
    r1WaiterArgv: r1WaiterArgv,
    parseWaiterOutput: parseWaiterOutput,
    classifyStagedRecovery: classifyStagedRecovery,
    parseVerboseWroteLines: parseVerboseWroteLines,
    parseUriList: parseUriList,
    formatSendProgress: formatSendProgress,
    formatSentSummary: formatSentSummary,
    formatReceiveStatus: formatReceiveStatus,
    pickerSections: pickerSections
  }
}
