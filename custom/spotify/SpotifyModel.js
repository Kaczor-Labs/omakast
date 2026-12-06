.pragma library
// Protocol, state and view model of the embedded Spotify view: the JSON lines
// of `spotify-engine session` (v2), the launcher rows and actions, and the
// systemd user units. Pure: no Qt and no Node global, so QML and the node
// tests load the same file.

var VIEW_KIND = "spotify"
var ROW_PREFIX = "spotify:"
// `spotify-engine mpris` owns org.mpris.MediaPlayer2.SpotifyEngine.instance<pid>.
var MPRIS_BUS_PREFIX = "org.mpris.MediaPlayer2.SpotifyEngine."
var UNIT_SOLOIST = "omakast-soloist.service"
var UNIT_MPRIS = "omakast-spotify-mpris.service"
var PAIR_DISPLAY_URL = "spotify.com/pair"
var DEFAULT_SETTINGS = { deviceName: "Omakast", idleTimeoutSec: 300 }
// The engine gives up on a request after 40 s; pairing waits for a person.
var REQUEST_TIMEOUT_MS = 45000
var LOGIN_TIMEOUT_MS = 900000
var CHECK_GLYPH = ""

var FILTERS = [
  { id: "all", title: "All", types: "track,album,playlist,artist", limit: 8 },
  { id: "tracks", title: "Tracks", types: "track", limit: 30 },
  { id: "albums", title: "Albums", types: "album", limit: 30 },
  { id: "playlists", title: "Playlists", types: "playlist", limit: 30 },
  { id: "artists", title: "Artists", types: "artist", limit: 30 }
]

var ROUTE_TITLES = { home: "Spotify", liked: "Liked Songs", playlists: "Playlists", devices: "Devices", playlist: "Playlist", album: "Album", artist: "Artist" }

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function filterById(id) {
  for (var i = 0; i < FILTERS.length; i++) if (FILTERS[i].id === id) return FILTERS[i]
  return null
}

// ------------------------------------------------------------- settings

function utf8Length(text) {
  var bytes = 0
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; i++ }
    else bytes += 3
  }
  return bytes
}

// The engine's rule (1 to 64 bytes, no control character), and no leading
// dash: the name is an argument of its own after --device-name.
function validDeviceName(name) {
  var text = typeof name === "string" ? name.replace(/^\s+|\s+$/g, "") : ""
  if (!text || utf8Length(text) > 64 || /[\x00-\x1f\x7f-\x9f]/.test(text) || text.charAt(0) === "-") return ""
  return text
}

function normalizeSettings(raw) {
  var src = isPlainObject(raw) ? raw : {}
  var idle = typeof src.idleTimeoutSec === "number" && isFinite(src.idleTimeoutSec) ? Math.round(src.idleTimeoutSec) : DEFAULT_SETTINGS.idleTimeoutSec
  return {
    deviceName: validDeviceName(src.deviceName) || DEFAULT_SETTINGS.deviceName,
    // Never 0: that would keep the engine in memory for as long as the shell runs.
    idleTimeoutSec: Math.max(30, Math.min(3600, idle))
  }
}

// A patch from Settings or the RPC. A wrong key or value is an error here:
// normalizeSettings() would quietly turn it into the default.
function mergeSettingsPatch(current, patch) {
  if (!isPlainObject(patch)) throw new Error("spotify patch must be an object")
  var next = normalizeSettings(current)
  for (var key in patch) {
    if (!has(patch, key)) continue
    var value = patch[key]
    if (key === "deviceName") {
      var name = validDeviceName(value)
      if (!name) throw new Error("The device name must be 1 to 64 printable characters and must not start with a dash")
      next.deviceName = name
    } else if (key === "idleTimeoutSec") {
      if (typeof value !== "number" || !isFinite(value)) throw new Error("Spotify setting idleTimeoutSec must be a number")
      next.idleTimeoutSec = value
    } else {
      throw new Error("Unknown spotify setting: " + key)
    }
  }
  return normalizeSettings(next)
}

function sessionArgv(enginePath, settings) {
  var s = normalizeSettings(settings)
  return [String(enginePath), "session", "--idle-timeout", String(s.idleTimeoutSec), "--device-name", s.deviceName]
}

// ------------------------------------------------------------- requests

function isId(value) {
  return typeof value === "string" && /^[A-Za-z0-9]{1,64}$/.test(value)
}

// As the engine's valid_device_id: the id becomes part of a URL path there.
function isDeviceId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value)
}

function isUri(value) {
  return typeof value === "string" && /^spotify:(track|album|playlist|artist|episode|show):[A-Za-z0-9]{1,64}$/.test(value)
}

function needId(value, what) {
  if (!isId(value)) throw new Error("Invalid Spotify " + what + " id")
  return value
}

function needUris(list) {
  if (!Array.isArray(list) || !list.length || list.length > 100) throw new Error("Spotify needs 1 to 100 URIs")
  for (var i = 0; i < list.length; i++) if (!isUri(list[i])) throw new Error("Invalid Spotify URI")
  return list.slice()
}

function whole(value, fallback, max) {
  var n = value === undefined || value === null ? fallback : Number(value)
  if (!isFinite(n) || n < 0 || Math.floor(n) !== n || n > max) throw new Error("Invalid Spotify paging value")
  return n
}

function page(args, limit) {
  return { limit: Math.max(1, whole(args.limit, limit, 100)), offset: whole(args.offset, 0, 100000) }
}

function web(id, method, path, query, body) {
  var request = { id: id, command: "request", method: method, path: path }
  if (query) request.query = query
  if (body) request.body = body
  return request
}

function deviceQuery(query, deviceId) {
  if (deviceId === undefined || deviceId === null || deviceId === "") return query
  if (!isDeviceId(deviceId)) throw new Error("Invalid Spotify device id")
  var out = query || {}
  out.device_id = deviceId
  return out
}

// One request of `spotify-engine session`, by the name the launcher uses.
// Library, search and player calls are Web-API-shaped `request` commands.
function buildRequest(kind, id, args) {
  var a = isPlainObject(args) ? args : {}
  if (typeof id !== "number" || !(id >= 1) || Math.floor(id) !== id) throw new Error("A Spotify request id is a positive whole number")
  switch (kind) {
    case "status":
    case "login":
    case "logout":
      return { id: id, command: kind }
    case "cancel_request":
      return { id: id, command: kind, request_id: whole(a.requestId, -1, 9007199254740991) }
    case "search":
      var term = String(a.query === undefined || a.query === null ? "" : a.query).replace(/^\s+|\s+$/g, "")
      if (!term) throw new Error("Type something to search Spotify")
      var filter = filterById(a.filter) || FILTERS[0]
      var paging = page(a, filter.limit)
      return web(id, "GET", "/search", { q: term, type: filter.types, limit: Math.min(50, paging.limit), offset: paging.offset })
    case "saved_tracks":
      return web(id, "GET", "/me/tracks", page(a, 50))
    case "playlists":
      return web(id, "GET", "/me/playlists", page(a, 50))
    case "playlist_tracks":
      return web(id, "GET", "/playlists/" + needId(a.id, "playlist") + "/tracks", page(a, 100))
    case "album_tracks":
      return web(id, "GET", "/albums/" + needId(a.id, "album") + "/tracks", page(a, 50))
    case "artist_top_tracks":
      return web(id, "GET", "/artists/" + needId(a.id, "artist") + "/top-tracks")
    case "devices":
      return web(id, "GET", "/me/player/devices")
    case "play":
      var body = null
      if (a.contextUri !== undefined && a.contextUri !== null) {
        if (!isUri(a.contextUri)) throw new Error("Invalid Spotify URI")
        body = { context_uri: a.contextUri }
      } else if (a.uris !== undefined && a.uris !== null) {
        body = { uris: needUris(a.uris) }
      }
      // skip_to.track_index on the engine's side: where in the context to start.
      if (body && a.position !== undefined && a.position !== null) body.offset = { position: whole(a.position, 0, 100000) }
      return web(id, "PUT", "/me/player/play", deviceQuery(null, a.deviceId), body)
    case "queue":
      if (!isUri(a.uri)) throw new Error("Invalid Spotify URI")
      return web(id, "POST", "/me/player/queue", deviceQuery({ uri: a.uri }, a.deviceId))
    case "like":
      return web(id, "PUT", "/me/library", null, { uris: needUris(a.uris) })
    case "unlike":
      return web(id, "DELETE", "/me/library", null, { uris: needUris(a.uris) })
    case "contains":
      return web(id, "GET", "/me/library/contains", { uris: needUris(a.uris).join(",") })
    case "transfer":
      if (!isDeviceId(a.deviceId)) throw new Error("Invalid Spotify device id")
      return web(id, "PUT", "/me/player", null, { device_ids: [a.deviceId], play: a.play !== false })
  }
  throw new Error("Unknown Spotify request: " + kind)
}

function encodeLine(request) {
  return JSON.stringify(request) + "\n"
}

// ------------------------------------------------------------ responses

function isPairingUrl(url) {
  return typeof url === "string" && /^https:\/\/(?:[a-z0-9-]+\.)*spotify\.com(?:\/[\x21-\x7e]*)?$/.test(url)
}

function errorKindFor(status, error) {
  var text = String(error || "")
  if (status >= 200 && status < 300) return ""
  if (status === 401) return "not-signed-in"
  if (status === 403) return /Restriction violated/i.test(text) ? "restricted" : "premium-required"
  if (status === 404) return /NO_ACTIVE_DEVICE|No active device/i.test(text) ? "no-device" : "not-found"
  if (status === 400) return "bad-request"
  if (status === 429) return "rate-limited"
  if (status === 501) return "unsupported"
  if (status === 503) return "unreachable"
  if (status === 504) return "timeout"
  return "error"
}

// One line of the engine's stdout: null for a blank line, else a `pairing`
// prompt, a `response`, or `invalid` for anything this model does not trust.
function parseLine(line) {
  var text = String(line === undefined || line === null ? "" : line).replace(/^\s+|\s+$/g, "")
  if (!text) return null
  var raw
  try { raw = JSON.parse(text) } catch (e) { return { kind: "invalid" } }
  if (!isPlainObject(raw) || typeof raw.id !== "number") return { kind: "invalid" }
  if (raw.type === "pairing") {
    if (!isPairingUrl(raw.url) || typeof raw.code !== "string" || !/^[A-Za-z0-9-]{1,32}$/.test(raw.code)) return { kind: "invalid" }
    return { kind: "pairing", id: raw.id, url: raw.url, code: raw.code }
  }
  if (raw.type !== "response" || typeof raw.status !== "number") return { kind: "invalid" }
  var error = typeof raw.error === "string" ? raw.error : ""
  var kind = errorKindFor(raw.status, error)
  return { kind: "response", id: raw.id, status: raw.status, ok: kind === "", data: raw.data === undefined ? null : raw.data, error: error, errorKind: kind }
}

// What a toast says for a failed request.
function errorTitle(message) {
  switch (message ? message.errorKind : "") {
    case "": return ""
    case "not-signed-in": return "Not signed in to Spotify"
    case "premium-required": return "Spotify Premium is required"
    case "restricted": return "Spotify refused that on this device"
    case "no-device": return "No active Spotify device"
    case "not-found": return "Not found on Spotify"
    case "rate-limited": return "Spotify is busy. Try again."
    case "unsupported": return "Spotify does not offer that here"
    case "unreachable": return /busy/i.test(message.error || "") ? "Spotify is busy. Try again." : "Spotify is unreachable"
    case "timeout": return "Spotify did not answer in time"
    case "engine-missing": return "spotify-engine not found"
  }
  return "Spotify request failed"
}

// ------------------------------------------------- session bookkeeping

function createSession() {
  return { nextId: 1, pending: {}, count: 0 }
}

// Registers one request and returns its line. An invalid request throws before
// it takes an id, so ids stay gapless and only ever grow.
function sessionRequest(session, kind, args, callback, nowMs, timeoutMs) {
  var request = buildRequest(kind, session.nextId, args)
  session.nextId++
  var wait = timeoutMs > 0 ? timeoutMs : (kind === "login" ? LOGIN_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
  session.pending[request.id] = { kind: kind, cb: callback || null, deadline: Number(nowMs) + wait }
  session.count++
  return { id: request.id, line: encodeLine(request) }
}

function take(session, id) {
  var entry = session.pending[id]
  delete session.pending[id]
  session.count--
  return entry
}

// The message for one stdout line, with the callback of its request. A
// pairing prompt leaves the request open; an answer to nothing is an orphan.
function sessionReceive(session, line) {
  var message = parseLine(line)
  if (!message || message.kind === "invalid") return message
  if (!has(session.pending, message.id)) {
    message.orphan = true
    return message
  }
  var entry = message.kind === "pairing" ? session.pending[message.id] : take(session, message.id)
  message.requestKind = entry.kind
  message.cb = entry.cb
  return message
}

function ended(session, id, status, errorKind, error) {
  var entry = take(session, id)
  return { kind: "response", id: id, status: status, ok: false, data: null, error: error, errorKind: errorKind, requestKind: entry.kind, cb: entry.cb }
}

function pendingIds(session) {
  return Object.keys(session.pending).map(Number).sort(function(a, b) { return a - b })
}

// Requests whose time is up, each as the failed answer its callback gets.
function sessionExpire(session, nowMs) {
  var out = []
  var ids = pendingIds(session)
  for (var i = 0; i < ids.length; i++) {
    if (session.pending[ids[i]].deadline <= nowMs) out.push(ended(session, ids[i], 504, "timeout", "Spotify did not answer in time"))
  }
  return out
}

// Forgets a request whose answer nobody waits for any more. False when it was
// answered already.
function sessionCancel(session, id) {
  if (!has(session.pending, id)) return false
  take(session, id)
  return true
}

// The process is gone, or with "engine-missing" there is none to start:
// everything still open fails once. With `belowId` only the requests older
// than that id do; the newer ones were asked after the process left.
function sessionClose(session, errorKind, belowId) {
  var out = []
  var ids = pendingIds(session)
  var missing = errorKind === "engine-missing"
  for (var i = 0; i < ids.length; i++) {
    if (belowId > 0 && ids[i] >= belowId) continue
    out.push(ended(session, ids[i], 503, missing ? "engine-missing" : "unreachable", missing ? "spotify-engine not found" : "The Spotify session ended"))
  }
  return out
}

// ----------------------------------------------------------------- rows

function formatDuration(ms) {
  var total = Math.max(0, Math.floor(Number(ms) / 1000) || 0)
  var hours = Math.floor(total / 3600)
  var minutes = Math.floor((total % 3600) / 60)
  var seconds = total % 60
  var tail = (seconds < 10 ? "0" : "") + seconds
  return hours > 0 ? hours + ":" + (minutes < 10 ? "0" : "") + minutes + ":" + tail : minutes + ":" + tail
}

function progress(positionMs, lengthMs) {
  var length = Number(lengthMs)
  if (!(length > 0)) return 0
  return Math.max(0, Math.min(1, Number(positionMs) / length || 0))
}

function safeArtUrl(url) {
  return typeof url === "string" && /^https:\/\/[\x21-\x7e]+$/.test(url) ? url : ""
}

function isSoloistPlayer(dbusName) {
  return typeof dbusName === "string" && dbusName.indexOf(MPRIS_BUS_PREFIX) === 0
}

function text(value) {
  return typeof value === "string" ? value : ""
}

function joined(parts) {
  return parts.filter(function(part) { return !!part }).join(" · ")
}

function firstArtist(item) {
  var artists = item && Array.isArray(item.artists) ? item.artists : []
  for (var i = 0; i < artists.length; i++) if (artists[i] && isId(artists[i].id)) return artists[i]
  return null
}

function artistNames(item) {
  var artists = item && Array.isArray(item.artists) ? item.artists : []
  return artists.map(function(a) { return a ? text(a.name) : "" }).filter(function(n) { return !!n }).join(", ")
}

// `index` is the place in the playlist or album, which is what
// offset.position counts, so a skipped entry does not shift the rest.
function trackRow(track, index, album) {
  if (!isPlainObject(track) || !isId(track.id) || (track.type && track.type !== "track")) return null
  var own = isPlainObject(track.album) && isId(track.album.id) ? track.album : (album || null)
  var artist = firstArtist(track)
  return {
    id: "spotify:track:" + track.id + "@" + index, kind: "spotify", rowType: "track", uri: "spotify:track:" + track.id, index: index,
    title: text(track.name) || "Untitled", subtitle: joined([artistNames(track), own ? text(own.name) : ""]),
    typeLabel: formatDuration(track.duration_ms), glyph: "",
    albumId: own ? own.id : "", albumName: own ? text(own.name) : "",
    artistId: artist ? artist.id : "", artistName: artist ? text(artist.name) : ""
  }
}

function albumRow(album, index) {
  if (!isPlainObject(album) || !isId(album.id)) return null
  var artist = firstArtist(album)
  return {
    id: "spotify:album:" + album.id + "@" + index, kind: "spotify", rowType: "album", uri: "spotify:album:" + album.id, route: "album:" + album.id,
    title: text(album.name) || "Untitled", subtitle: joined([artistNames(album), text(album.release_date).slice(0, 4)]),
    typeLabel: "Album", glyph: "", artistId: artist ? artist.id : "", artistName: artist ? text(artist.name) : ""
  }
}

function playlistRow(playlist, index) {
  if (!isPlainObject(playlist) || !isId(playlist.id)) return null
  var counted = isPlainObject(playlist.items) ? playlist.items.total : (isPlainObject(playlist.tracks) ? playlist.tracks.total : null)
  var owner = isPlainObject(playlist.owner) ? (text(playlist.owner.display_name) || text(playlist.owner.id)) : ""
  return {
    id: "spotify:playlist:" + playlist.id + "@" + index, kind: "spotify", rowType: "playlist", uri: "spotify:playlist:" + playlist.id, route: "playlist:" + playlist.id,
    title: text(playlist.name) || "Untitled", subtitle: joined([owner, typeof counted === "number" && counted > 0 ? counted + (counted === 1 ? " track" : " tracks") : ""]),
    typeLabel: "Playlist", glyph: ""
  }
}

function artistRow(artist, index) {
  if (!isPlainObject(artist) || !isId(artist.id)) return null
  return {
    id: "spotify:artist:" + artist.id + "@" + index, kind: "spotify", rowType: "artist", uri: "spotify:artist:" + artist.id, route: "artist:" + artist.id,
    title: text(artist.name) || "Unknown Artist", subtitle: "", typeLabel: "Artist", glyph: "", artistId: artist.id, artistName: text(artist.name)
  }
}

function deviceRow(device) {
  if (!isPlainObject(device) || !isDeviceId(device.id)) return null
  return {
    id: "spotify:device:" + device.id, kind: "spotify", rowType: "device", deviceId: device.id,
    title: text(device.name) || "Unnamed Device", subtitle: device.is_active ? "Playing here" : "",
    typeLabel: text(device.type) || "Device", glyph: "", checked: !!device.is_active
  }
}

function statusRow(kind, title, subtitle, glyph) {
  return { id: "spotify:status:" + kind, kind: "spotify", rowType: "status", statusKind: kind, title: title, subtitle: subtitle || "", typeLabel: "", glyph: glyph || "" }
}

function rowsOf(list, make) {
  var out = []
  var items = Array.isArray(list) ? list : []
  for (var i = 0; i < items.length; i++) {
    var row = make(items[i], i)
    if (row) out.push(row)
  }
  return out
}

function pageItems(section) {
  return isPlainObject(section) && Array.isArray(section.items) ? section.items : []
}

// ---------------------------------------------------------------- state

// The whole of what the Spotify view knows. SpotifyService.qml holds one and
// bumps a revision after each change.
function createState() {
  return {
    loggedIn: null, errorKind: "", errorText: "", pairing: null, probe: null,
    filter: "all", searchQuery: "", searchFilter: "", searching: false, searchError: "",
    results: null, resultsQuery: "", resultsFilter: "",
    routeStack: ["home"], routes: {}, liked: {}, devices: null
  }
}

// What an answer says about the account. A 401 means the login is gone; 403
// (no Premium) and 503 (offline) are shown, and anything else belongs to the
// request that failed.
function applyAuth(state, message) {
  if (!message || message.kind !== "response") return
  if (message.ok) {
    state.errorKind = ""
    state.errorText = ""
    if (message.requestKind === "status") state.loggedIn = !!(message.data && message.data.logged_in)
    else if (message.requestKind === "logout") state.loggedIn = false
    else if (message.requestKind !== "cancel_request") state.loggedIn = true
    if (state.loggedIn) state.pairing = null
    return
  }
  if (message.errorKind === "not-signed-in") {
    state.loggedIn = false
    state.errorKind = ""
    state.errorText = ""
  } else if (message.errorKind === "premium-required" || message.errorKind === "unreachable" || message.errorKind === "engine-missing") {
    state.errorKind = message.errorKind
    state.errorText = errorTitle(message)
  }
}

// What `omacast-spotify-setup status` printed. Anything but its JSON object
// (the script failed or could not run) counts as no engine. False when there
// is no engine to start.
function applyProbe(state, text) {
  var data = null
  try { data = JSON.parse(String(text || "")) } catch (e) {}
  state.probe = isPlainObject(data) ? data
    : { enginePath: "", soloistInstalled: false, soloistKeyConfigured: false, servicesInstalled: false, soloistActive: false, mprisActive: false }
  if (!state.probe.enginePath) {
    state.errorKind = "engine-missing"
    state.errorText = errorTitle({ errorKind: "engine-missing" })
    return false
  }
  if (state.errorKind === "engine-missing") {
    state.errorKind = ""
    state.errorText = ""
  }
  return true
}

function needsSearch(state, query, filter) {
  var term = String(query || "").replace(/^\s+|\s+$/g, "")
  return term !== "" && (term !== state.searchQuery || filter !== state.searchFilter)
}

function markSearching(state, query, filter) {
  state.searchQuery = String(query || "").replace(/^\s+|\s+$/g, "")
  state.searchFilter = filter
  state.searching = true
  state.searchError = ""
}

function applySearch(state, query, filter, message) {
  state.searchQuery = String(query || "").replace(/^\s+|\s+$/g, "")
  state.searchFilter = filter
  state.searching = false
  state.resultsQuery = state.searchQuery
  state.resultsFilter = filter
  if (!message || !message.ok) {
    state.results = null
    state.searchError = errorTitle(message) || "Spotify search failed"
    return
  }
  var data = isPlainObject(message.data) ? message.data : {}
  state.searchError = ""
  state.results = {
    tracks: rowsOf(pageItems(data.tracks), function(t, i) { return trackRow(t, i, null) }),
    albums: rowsOf(pageItems(data.albums), albumRow),
    playlists: rowsOf(pageItems(data.playlists), playlistRow),
    artists: rowsOf(pageItems(data.artists), artistRow)
  }
}

// --------------------------------------------------------------- routes

function parseRoute(route) {
  var value = String(route || "")
  if (value === "home" || value === "liked" || value === "playlists" || value === "devices") return { name: value, id: "" }
  var at = value.indexOf(":")
  var name = at > 0 ? value.slice(0, at) : ""
  var id = at > 0 ? value.slice(at + 1) : ""
  if ((name === "playlist" || name === "album" || name === "artist") && isId(id)) return { name: name, id: id }
  throw new Error("Unknown Spotify route: " + value)
}

function viewFor(route, title) {
  var parsed = parseRoute(route)
  return { kind: VIEW_KIND, title: text(title) || ROUTE_TITLES[parsed.name], route: String(route) }
}

function routeOf(view) {
  var route = view && typeof view.route === "string" ? view.route : "home"
  try { parseRoute(route) } catch (e) { return "home" }
  return route
}

// The request that fills a route, or null for home, which lists no data.
function routeRequest(route, offset) {
  var parsed = parseRoute(route)
  var from = offset > 0 ? offset : 0
  switch (parsed.name) {
    case "home": return null
    case "liked": return { kind: "saved_tracks", args: { limit: 50, offset: from } }
    case "playlists": return { kind: "playlists", args: { limit: 50, offset: from } }
    case "playlist": return { kind: "playlist_tracks", args: { id: parsed.id, limit: 100, offset: from } }
    case "album": return { kind: "album_tracks", args: { id: parsed.id, limit: 50, offset: from } }
    case "artist": return { kind: "artist_top_tracks", args: { id: parsed.id } }
  }
  return { kind: "devices", args: {} }
}

// Follows the launcher's view stack: a new route is pushed, a route already on
// the stack is unwound to, and home starts over. A route that leaves the stack
// takes its rows with it.
function syncRoute(state, route) {
  parseRoute(route)
  var stack = state.routeStack
  if (stack[stack.length - 1] === route) return
  var at = stack.lastIndexOf(route)
  if (route === "home") state.routeStack = ["home"]
  else if (at >= 0) state.routeStack = stack.slice(0, at + 1)
  else state.routeStack = stack.concat([route]).slice(-16)
  if (state.routeStack[0] !== "home") state.routeStack.unshift("home")
  for (var key in state.routes) {
    if (has(state.routes, key) && state.routeStack.indexOf(key) < 0) delete state.routes[key]
  }
}

function needsRoute(state, route) {
  return route !== "home" && !has(state.routes, route)
}

function markRouteLoading(state, route) {
  var entry = has(state.routes, route) ? state.routes[route] : { rows: [], nextOffset: null, error: "" }
  entry.loading = true
  state.routes[route] = entry
}

function applyRoute(state, route, message, offset) {
  var parsed = parseRoute(route)
  var from = offset > 0 ? offset : 0
  var entry = from > 0 && has(state.routes, route) ? state.routes[route] : { rows: [], nextOffset: null, error: "" }
  entry.loading = false
  state.routes[route] = entry
  if (!message || !message.ok) {
    entry.error = errorTitle(message) || "Spotify request failed"
    return
  }
  entry.error = ""
  var data = isPlainObject(message.data) ? message.data : {}
  var rows
  if (parsed.name === "devices") {
    state.devices = Array.isArray(data.devices) ? data.devices : []
    rows = rowsOf(state.devices, deviceRow)
  } else if (parsed.name === "playlists") {
    rows = rowsOf(pageItems(data), function(p, i) { return playlistRow(p, from + i) })
  } else if (parsed.name === "artist") {
    rows = rowsOf(data.tracks, function(t, i) { return trackRow(t, i, null) })
  } else {
    var album = parsed.name === "album" ? { id: parsed.id, name: "" } : null
    rows = rowsOf(pageItems(data), function(item, i) {
      var track = isPlainObject(item) && (isPlainObject(item.track) || item.track === null) ? item.track : (isPlainObject(item) && isPlainObject(item.item) ? item.item : item)
      return trackRow(track, from + i, album)
    })
    if (parsed.name === "liked") for (var r = 0; r < rows.length; r++) state.liked[rows[r].uri] = true
  }
  entry.rows = from > 0 ? entry.rows.concat(rows) : rows
  var count = Array.isArray(data.items) ? data.items.length : 0
  entry.nextOffset = data.next && count > 0 ? from + count : null
}

function applyLiked(state, uris, message) {
  var answers = message && message.ok && Array.isArray(message.data) ? message.data : []
  for (var i = 0; i < uris.length && i < answers.length; i++) state.liked[uris[i]] = !!answers[i]
}

function applyDevices(state, message) {
  if (message && message.ok && isPlainObject(message.data) && Array.isArray(message.data.devices)) state.devices = message.data.devices
}

function activeDeviceName(state) {
  var devices = Array.isArray(state.devices) ? state.devices : []
  for (var i = 0; i < devices.length; i++) if (devices[i] && devices[i].is_active) return text(devices[i].name)
  return ""
}

// Where a play or queue command goes: the device that plays now, else the
// Soloist player named in Settings, else "" (the engine then answers 404).
function targetDeviceId(devices, deviceName) {
  var list = Array.isArray(devices) ? devices : []
  var wanted = String(deviceName || "").toLowerCase()
  var named = ""
  for (var i = 0; i < list.length; i++) {
    var device = list[i]
    if (!device || !isDeviceId(device.id)) continue
    if (device.is_active) return device.id
    if (!named && text(device.name).toLowerCase() === wanted) named = device.id
  }
  return named
}

// ------------------------------------------------------------- sections

// What stands in the way, most urgent first, for the Now Playing bar and the
// list. `setup-key` and `services` only concern playback on this computer,
// and say nothing once its player is on the bus (`playerUp`).
function bannerFor(state, playerUp) {
  var probe = state.probe
  if (probe && !probe.enginePath) return { kind: "engine", title: "spotify-engine not found", detail: "Install it to ~/.local/bin or set OMACAST_SPOTIFY_ENGINE", actionId: "spotify-settings", actionLabel: "Open Settings" }
  if (state.pairing) return { kind: "pairing", title: "Enter " + state.pairing.code + " at " + PAIR_DISPLAY_URL, detail: "Waiting for you to approve this device", actionId: "spotify-open-pairing", actionLabel: "Open Pairing" }
  if (state.loggedIn === false) return { kind: "pair", title: "Spotify is not paired", detail: "Pair this computer with your Spotify account", actionId: "spotify-pair", actionLabel: "Pair Spotify" }
  if (state.errorKind === "premium-required") return { kind: "premium", title: "Spotify Premium is required", detail: "This account cannot be controlled from here", actionId: "", actionLabel: "" }
  if (state.errorKind === "unreachable") return { kind: "unreachable", title: "Spotify is unreachable", detail: "Check the network, then try again", actionId: "spotify-retry", actionLabel: "Try Again" }
  if (playerUp) return null
  if (probe && !probe.soloistKeyConfigured) return { kind: "setup-key", title: "Soloist needs its API key", detail: "Save it once in Omakast Settings", actionId: "spotify-settings", actionLabel: "Setup Soloist Key" }
  if (probe && !probe.soloistActive) return { kind: "services", title: "The Spotify player is not running", detail: "Install and start its services in Omakast Settings", actionId: "spotify-settings", actionLabel: "Open Settings" }
  return null
}

function matches(row, needle) {
  return (row.title + " " + row.subtitle).toLowerCase().indexOf(needle) >= 0
}

function statusSection(row) {
  return [{ id: "spotify-status", title: "", rows: [row] }]
}

// The single-column rows of the Spotify view for one route and query.
function sectionsFor(state, route, query, nowPlaying) {
  var parsed = parseRoute(route)
  var term = String(query || "").replace(/^\s+|\s+$/g, "")
  var banner = bannerFor(state)
  if (banner && (banner.kind === "engine" || banner.kind === "pairing" || banner.kind === "pair" || banner.kind === "premium"))
    return statusSection(statusRow(banner.kind, banner.kind === "pair" ? "Pair Spotify Account" : banner.title, banner.detail))
  var sections = []
  if (banner && banner.kind === "unreachable") sections.push({ id: "spotify-status", title: "", rows: [statusRow("unreachable", banner.title, banner.detail, "")] })

  if (parsed.name === "home" && !term) {
    var np = isPlainObject(nowPlaying) && nowPlaying.title ? nowPlaying : null
    var playingOn = activeDeviceName(state)
    sections.push({ id: "spotify-home", title: "Spotify", rows: [
      { id: "spotify:nav:liked", kind: "spotify", rowType: "nav", route: "liked", title: "Liked Songs", subtitle: "Your saved tracks", typeLabel: "", glyph: "" },
      { id: "spotify:nav:playlists", kind: "spotify", rowType: "nav", route: "playlists", title: "Playlists", subtitle: "Your playlists", typeLabel: "", glyph: "" },
      { id: "spotify:nav:devices", kind: "spotify", rowType: "nav", route: "devices", title: "Devices", subtitle: playingOn ? "Playing on " + playingOn : "Choose where Spotify plays", typeLabel: "", glyph: "" },
      { id: "spotify:nav:now-playing", kind: "spotify", rowType: "now-playing", title: np ? text(np.title) : "Nothing Playing", subtitle: np ? text(np.artist) : "", typeLabel: np ? (np.playing ? "Playing" : "Paused") : "", glyph: np && np.playing ? "" : "" }
    ] })
    return sections
  }

  if (parsed.name === "home") {
    if (state.resultsQuery !== term || state.resultsFilter !== state.filter)
      return sections.concat(statusSection(statusRow("loading", "Searching Spotify…", "", "")))
    if (state.searchError) return sections.concat(statusSection(statusRow("error", state.searchError, "Press ↵ to try again", "")))
    var results = state.results || {}
    var groups = [["tracks", "Tracks"], ["albums", "Albums"], ["playlists", "Playlists"], ["artists", "Artists"]]
    for (var g = 0; g < groups.length; g++) {
      var found = results[groups[g][0]] || []
      if (found.length) sections.push({ id: "spotify-" + groups[g][0], title: groups[g][1], rows: found })
    }
    if (!sections.some(function(s) { return s.id !== "spotify-status" })) return sections.concat(statusSection(statusRow("empty", "No results for “" + term + "”", "Try another search or filter", "")))
    return sections
  }

  var entry = has(state.routes, route) ? state.routes[route] : null
  if (!entry || (entry.loading && !entry.rows.length)) return sections.concat(statusSection(statusRow("loading", "Loading…", "", "")))
  if (entry.error && !entry.rows.length) return sections.concat(statusSection(statusRow("error", entry.error, "Press ↵ to try again", "")))
  var needle = term.toLowerCase()
  var rows = needle ? entry.rows.filter(function(row) { return matches(row, needle) }) : entry.rows.slice()
  if (!needle && entry.nextOffset !== null) rows.push({ id: "spotify:more", kind: "spotify", rowType: "more", title: "Load More", subtitle: "", typeLabel: "", glyph: "" })
  var title = parsed.name === "artist" ? "Top Tracks" : parsed.name === "playlists" ? "Playlists" : parsed.name === "devices" ? "Devices" : parsed.name === "liked" ? "Liked Songs" : "Tracks"
  if (rows.length) sections.push({ id: "spotify-list", title: title, rows: rows })
  return sections
}

function findRow(sections, rowId) {
  var list = Array.isArray(sections) ? sections : []
  for (var s = 0; s < list.length; s++) {
    for (var r = 0; r < list[s].rows.length; r++) if (list[s].rows[r].id === rowId) return { row: list[s].rows[r], rows: list[s].rows }
  }
  return null
}

// -------------------------------------------------------------- actions

function actionContext(state, route, query) {
  return { route: route, query: String(query || ""), filter: state.filter, loggedIn: state.loggedIn, pairing: !!state.pairing, liked: state.liked }
}

function primaryActionId(row) {
  switch (row ? row.rowType : "") {
    case "track": return "spotify-play"
    case "album":
    case "playlist":
    case "artist":
    case "nav": return "spotify-open"
    case "now-playing": return "spotify-play-pause"
    case "device": return "spotify-transfer"
    case "more": return "spotify-more"
    case "status":
      if (row.statusKind === "pair") return "spotify-pair"
      if (row.statusKind === "pairing") return "spotify-open-pairing"
      if (row.statusKind === "engine") return "spotify-settings"
      if (row.statusKind === "unreachable" || row.statusKind === "error") return "spotify-retry"
  }
  return ""
}

var PRIMARY_TITLES = {
  track: "Play", album: "Open Album", playlist: "Open Playlist", artist: "Open Artist", nav: "Open", "now-playing": "Play / Pause", device: "Switch Device", more: "Load More",
  pair: "Pair Spotify Account", pairing: "Open Pairing", engine: "Open Omakast Settings", unreachable: "Try Again", error: "Try Again"
}

// The action panel of one row: ↵ is the first entry, Ctrl+↵ the second.
function actionsFor(row, context) {
  var ctx = context || {}
  var list = []
  if (!row) return list
  function add(id, title, shortcut, section, icon) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return
    list.push({ id: id, title: title, shortcut: shortcut || "", section: section, icon: icon || "" })
  }
  var primary = primaryActionId(row)
  if (primary) add(primary, PRIMARY_TITLES[row.rowType === "status" ? row.statusKind : row.rowType], "↵", "primary", "")
  var liked = !!(ctx.liked && row.uri && ctx.liked[row.uri])
  if (row.rowType === "track") {
    add("spotify-queue", "Add to Queue", "Ctrl ↵", "primary")
    add(liked ? "spotify-unlike" : "spotify-like", liked ? "Unlike" : "Like", "Ctrl Shift F", "manage")
    if (row.albumId) add("spotify-go-album", "Go to Album", "", "navigate")
  } else if (row.rowType === "album" || row.rowType === "playlist" || row.rowType === "artist") {
    add("spotify-play", "Play " + (row.rowType === "album" ? "Album" : row.rowType === "playlist" ? "Playlist" : "Artist"), "Ctrl ↵", "primary")
  }
  if ((row.rowType === "track" || row.rowType === "album") && row.artistId) add("spotify-go-artist", "Go to Artist", "", "navigate")
  if (["track", "album", "playlist", "artist"].indexOf(row.rowType) >= 0) add("spotify-devices", "Switch Device", "", "navigate")

  var blocked = row.rowType === "status" && ["pair", "pairing", "premium", "engine"].indexOf(row.statusKind) >= 0
  if (ctx.route === "home" && !blocked) {
    for (var f = 0; f < FILTERS.length; f++) add("spotify-filter:" + FILTERS[f].id, "Filter: " + FILTERS[f].title, "", "filter", FILTERS[f].id === ctx.filter ? CHECK_GLYPH : "")
  }
  if (ctx.loggedIn === true) add("spotify-logout", "Sign Out", "", "session")
  else if (ctx.pairing) add("spotify-open-pairing", "Open Pairing", "", "session")
  else if (ctx.loggedIn === false) add("spotify-pair", "Pair Spotify Account", "", "session")
  return list
}

function trackRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter(function(row) { return row && row.rowType === "track" })
}

function playArgs(row, context) {
  var args = {}
  if (context.deviceId) args.deviceId = context.deviceId
  if (row.rowType !== "track") {
    args.contextUri = row.uri
    return args
  }
  var parsed = parseRoute(context.route || "home")
  if (parsed.name === "playlist" || parsed.name === "album") {
    args.contextUri = "spotify:" + parsed.name + ":" + parsed.id
    args.position = row.index
    return args
  }
  // No context to name: the list itself plays, at most 100 tracks of it.
  var tracks = trackRows(context.rows)
  var at = 0
  for (var i = 0; i < tracks.length; i++) if (tracks[i].id === row.id) { at = i; break }
  if (!tracks.length) tracks = [row]
  var start = Math.max(0, Math.min(at - 10, tracks.length - 100))
  args.uris = tracks.slice(start, start + 100).map(function(t) { return t.uri })
  args.position = at - start
  return args
}

// What one action does, as data: SpotifyService.qml carries it out.
function planAction(actionId, row, context) {
  var ctx = context || {}
  var action = String(actionId || "")
  if (action === "open") {
    action = primaryActionId(row)
    if (!action) throw new Error("Nothing to open here")
  }
  if (action.indexOf("spotify-filter:") === 0) {
    var filter = filterById(action.slice("spotify-filter:".length))
    if (!filter) throw new Error("Unknown Spotify filter")
    return { type: "filter", filter: filter.id }
  }
  var needsRow = ["spotify-play", "spotify-open", "spotify-queue", "spotify-like", "spotify-unlike", "spotify-go-album", "spotify-go-artist", "spotify-transfer"]
  if (needsRow.indexOf(action) >= 0 && !row) throw new Error("That Spotify row is no longer listed")
  switch (action) {
    case "spotify-play":
      if (!isUri(row.uri)) throw new Error("That row cannot be played")
      return { type: "play", args: playArgs(row, ctx) }
    case "spotify-open":
      return { type: "push", view: viewFor(row.route, row.rowType === "nav" ? "" : row.title) }
    case "spotify-queue":
      if (row.rowType !== "track") throw new Error("Only a track can be queued")
      var queued = { uri: row.uri }
      if (ctx.deviceId) queued.deviceId = ctx.deviceId
      return { type: "queue", args: queued }
    case "spotify-like":
    case "spotify-unlike":
      if (row.rowType !== "track") throw new Error("Only a track can be liked")
      return { type: "like", uri: row.uri, liked: action === "spotify-like" }
    case "spotify-go-album":
      return { type: "push", view: viewFor("album:" + row.albumId, row.albumName) }
    case "spotify-go-artist":
      return { type: "push", view: viewFor("artist:" + row.artistId, row.artistName) }
    case "spotify-devices":
      return { type: "push", view: viewFor("devices") }
    case "spotify-transfer":
      if (!isDeviceId(row.deviceId)) throw new Error("That device cannot be chosen")
      return { type: "transfer", deviceId: row.deviceId }
    case "spotify-pair": return { type: "pair" }
    case "spotify-open-pairing": return { type: "open-pairing" }
    case "spotify-logout": return { type: "logout" }
    case "spotify-retry": return { type: "retry" }
    case "spotify-settings": return { type: "settings" }
    case "spotify-more": return { type: "more" }
    case "spotify-play-pause": return { type: "play-pause" }
  }
  throw new Error("Unknown Spotify action: " + action)
}

function infoFor(row) {
  if (!row) return []
  var info = [{ label: "Type", value: row.rowType === "now-playing" ? "Now Playing" : row.rowType.charAt(0).toUpperCase() + row.rowType.slice(1) }]
  if (row.artistName && row.rowType !== "artist") info.push({ label: "Artist", value: row.artistName })
  if (row.albumName) info.push({ label: "Album", value: row.albumName })
  if (row.rowType === "track" && row.typeLabel) info.push({ label: "Duration", value: row.typeLabel })
  if (row.uri) info.push({ label: "Spotify URI", value: row.uri })
  return info
}

// ------------------------------------------------------------- settings UI

function servicesState(probe) {
  if (!isPlainObject(probe)) return "unknown"
  // The player without its MPRIS bridge plays, but nothing here sees or steers it.
  if (probe.soloistActive) return probe.mprisActive ? "running" : "degraded"
  return probe.servicesInstalled ? "stopped" : "not-installed"
}

// What a toast says for a failed omacast-spotify-setup run: the last line it wrote to stderr.
function setupError(stderr, fallback) {
  var lines = String(stderr || "").split("\n")
  for (var i = lines.length - 1; i >= 0; i--) {
    var line = lines[i].replace(/[\x00-\x1f\x7f]/g, " ").replace(/^\s+|\s+$/g, "").replace(/^omacast-spotify-setup: /, "")
    if (line) return line.length > 160 ? line.slice(0, 159) + "\u2026" : line
  }
  return fallback
}

function statusLine(state) {
  var probe = state.probe
  if (!isPlainObject(probe)) return "Checking…"
  if (!probe.enginePath) return "spotify-engine not found"
  var soloist = !probe.soloistInstalled ? "Soloist not installed" : (probe.soloistActive ? "Soloist running" : "Soloist stopped")
  var pairing = state.pairing ? "Waiting for code " + state.pairing.code : state.loggedIn === true ? "Paired" : state.loggedIn === false ? "Not paired" : "Pairing unknown"
  return joined(["spotify-engine found", soloist, pairing])
}

// -------------------------------------------------------- systemd units

// One word of an Exec line: quoted, with the two characters systemd expands
// (% specifiers, $ variables) doubled.
function unitWord(value) {
  return "\"" + String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/%/g, "%%").replace(/\$/g, "$$$$") + "\""
}

function unitPath(value, what) {
  var path = String(value || "")
  if (path.charAt(0) !== "/") throw new Error("The " + what + " path must be absolute")
  if (/[\x00-\x1f\x7f]/.test(path)) throw new Error("The " + what + " path holds a control character")
  return unitWord(path)
}

// The two user units, by file name. bin/omacast-spotify-setup writes the same
// text; tests/custom-spotify.test.js keeps the two equal.
// The MPRIS unit runs without --exit-with-host: systemd gives a service
// /dev/null as stdin, the bridge would read its end and stop at once. BindsTo
// ends it with Soloist instead.
function renderSystemdUnits(opts) {
  var o = isPlainObject(opts) ? opts : {}
  var engine = unitPath(o.enginePath, "spotify-engine")
  var soloist = unitPath(o.soloistPath, "Soloist")
  var name = validDeviceName(o.deviceName)
  if (!name) throw new Error("The device name must be 1 to 64 printable characters and must not start with a dash")
  var units = {}
  units[UNIT_SOLOIST] = [
    "[Unit]",
    "Description=Omakast Spotify player (Soloist)",
    "Wants=" + UNIT_MPRIS,
    "",
    "[Service]",
    "ExecStartPre=" + engine + " soloist ensure --launch",
    "ExecStart=" + soloist + " --device-name " + unitWord(name) + " --ws 127.0.0.1:0",
    "ExecStopPost=-" + engine + " soloist exited --code ${EXIT_STATUS}",
    "Restart=on-failure",
    "RestartSec=5",
    "TimeoutStartSec=300",
    "",
    "[Install]",
    "WantedBy=default.target",
    ""
  ].join("\n")
  units[UNIT_MPRIS] = [
    "[Unit]",
    "Description=Omakast Spotify MPRIS bridge",
    "BindsTo=" + UNIT_SOLOIST,
    "After=" + UNIT_SOLOIST,
    "",
    "[Service]",
    "ExecStart=" + engine + " mpris",
    "Restart=on-failure",
    "RestartSec=2",
    ""
  ].join("\n")
  return units
}

if (typeof module !== "undefined") {
  module.exports = {
    VIEW_KIND: VIEW_KIND,
    ROW_PREFIX: ROW_PREFIX,
    MPRIS_BUS_PREFIX: MPRIS_BUS_PREFIX,
    UNIT_SOLOIST: UNIT_SOLOIST,
    UNIT_MPRIS: UNIT_MPRIS,
    PAIR_DISPLAY_URL: PAIR_DISPLAY_URL,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    REQUEST_TIMEOUT_MS: REQUEST_TIMEOUT_MS,
    LOGIN_TIMEOUT_MS: LOGIN_TIMEOUT_MS,
    FILTERS: FILTERS,
    validDeviceName: validDeviceName,
    normalizeSettings: normalizeSettings,
    mergeSettingsPatch: mergeSettingsPatch,
    sessionArgv: sessionArgv,
    buildRequest: buildRequest,
    encodeLine: encodeLine,
    isPairingUrl: isPairingUrl,
    parseLine: parseLine,
    errorTitle: errorTitle,
    createSession: createSession,
    sessionRequest: sessionRequest,
    sessionReceive: sessionReceive,
    sessionExpire: sessionExpire,
    sessionClose: sessionClose,
    sessionCancel: sessionCancel,
    formatDuration: formatDuration,
    progress: progress,
    safeArtUrl: safeArtUrl,
    isSoloistPlayer: isSoloistPlayer,
    createState: createState,
    applyAuth: applyAuth,
    applyProbe: applyProbe,
    needsSearch: needsSearch,
    markSearching: markSearching,
    applySearch: applySearch,
    parseRoute: parseRoute,
    viewFor: viewFor,
    routeOf: routeOf,
    routeRequest: routeRequest,
    syncRoute: syncRoute,
    needsRoute: needsRoute,
    markRouteLoading: markRouteLoading,
    applyRoute: applyRoute,
    applyLiked: applyLiked,
    applyDevices: applyDevices,
    activeDeviceName: activeDeviceName,
    targetDeviceId: targetDeviceId,
    bannerFor: bannerFor,
    sectionsFor: sectionsFor,
    findRow: findRow,
    actionContext: actionContext,
    actionsFor: actionsFor,
    planAction: planAction,
    infoFor: infoFor,
    servicesState: servicesState,
    setupError: setupError,
    statusLine: statusLine,
    renderSystemdUnits: renderSystemdUnits
  }
}
