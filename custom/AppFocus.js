function normalizeWindowClassKeys(windowClass) {
  var cls = String(windowClass || "").trim().toLowerCase()
  if (!cls) return []
  var keys = [cls]
  var rest = cls.replace(/^(brave|chrome|chromium)-/, "")
  if (rest !== cls) {
    keys.push("webapp:" + rest.replace(/-[^-]*$/, "").replace(/__/g, "/").replace(/_/g, "/").replace(/\/+$/, ""))
  }
  return keys
}

function normalizeAddress(addr) {
  var raw = String(addr === undefined || addr === null ? "" : addr).trim()
  return /^0x[0-9a-fA-F]+$/.test(raw) ? raw : ""
}

function matchesApp(client, windowKeys) {
  if (!client || client.mapped === false || client.hidden === true) return false
  if (!Array.isArray(windowKeys) || windowKeys.length === 0) return false
  var cand = []
  if (client["class"]) cand = cand.concat(normalizeWindowClassKeys(client["class"]))
  if (client.appClass) cand = cand.concat(normalizeWindowClassKeys(client.appClass))
  if (client.initialClass) cand = cand.concat(normalizeWindowClassKeys(client.initialClass))
  for (var i = 0; i < cand.length; i++) {
    if (windowKeys.indexOf(cand[i]) >= 0) return true
  }
  return false
}

function pickAppWindow(clients, windowKeys, cycleWhenFocused) {
  var list = Array.isArray(clients) ? clients : []
  var matches = []
  for (var i = 0; i < list.length; i++) {
    var c = list[i]
    if (!matchesApp(c, windowKeys)) continue
    var addr = normalizeAddress(c.address)
    if (!addr) continue
    matches.push({
      address: addr,
      minimized: !!(c.minimized || (c.workspace && c.workspace.name === "special:minimized")),
      focusHistoryID: typeof c.focusHistoryID === "number" && isFinite(c.focusHistoryID) ? c.focusHistoryID : 99999
    })
  }
  if (matches.length === 0) return null
  matches.sort(function(a, b) {
    if (a.focusHistoryID !== b.focusHistoryID) return a.focusHistoryID - b.focusHistoryID
    return a.address < b.address ? -1 : (a.address > b.address ? 1 : 0)
  })
  var chosen = matches[0]
  if (cycleWhenFocused && matches.length > 1 && matches[0].focusHistoryID === 0) {
    chosen = matches[1]
  }
  return {
    address: chosen.address,
    minimized: chosen.minimized,
    count: matches.length
  }
}

function runningAppClassSet(clients) {
  var set = {}
  var list = Array.isArray(clients) ? clients : []
  for (var i = 0; i < list.length; i++) {
    var c = list[i]
    if (!c || c.mapped === false || c.hidden === true) continue
    var keys = []
      .concat(normalizeWindowClassKeys(c["class"]))
      .concat(normalizeWindowClassKeys(c.appClass))
      .concat(normalizeWindowClassKeys(c.initialClass))
    for (var k = 0; k < keys.length; k++) {
      if (keys[k]) set[keys[k]] = true
    }
  }
  return set
}

function isAppRunning(candidate, runningSet) {
  if (!candidate || candidate.kind !== "app" || !runningSet) return false
  var keys = candidate.windowKeys
  if (!Array.isArray(keys)) return false
  for (var i = 0; i < keys.length; i++) {
    if (runningSet[keys[i]] === true) return true
  }
  return false
}

function appTargets(clients, windowKeys) {
  var list = Array.isArray(clients) ? clients : []
  var addresses = []
  var pids = []
  for (var i = 0; i < list.length; i++) {
    var c = list[i]
    if (!matchesApp(c, windowKeys)) continue
    var addr = normalizeAddress(c.address)
    if (addr && addresses.indexOf(addr) < 0) addresses.push(addr)
    var pid = Number(c.pid || 0)
    if (isFinite(pid) && Math.floor(pid) === pid && pid > 1 && pids.indexOf(pid) < 0) {
      pids.push(pid)
    }
  }
  return { addresses: addresses, pids: pids }
}

if (typeof module !== "undefined") {
  module.exports = {
    normalizeWindowClassKeys: normalizeWindowClassKeys,
    normalizeAddress: normalizeAddress,
    matchesApp: matchesApp,
    pickAppWindow: pickAppWindow,
    runningAppClassSet: runningAppClassSet,
    isAppRunning: isAppRunning,
    appTargets: appTargets
  }
}
