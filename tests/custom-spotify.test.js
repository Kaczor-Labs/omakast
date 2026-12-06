const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const vm = require("node:vm")
const readline = require("node:readline")
const { spawn, spawnSync } = require("node:child_process")

const root = path.join(__dirname, "..")
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8")
const CustomConfig = require("../custom/CustomConfig.js")
const RootSearch = require("../core/RootSearch.js")

// The model as QML loads it: a `.pragma library` script with no Node or Qt
// global in reach. A reference to one throws here.
function loadModel() {
  const src = read("custom/spotify/SpotifyModel.js")
  assert.match(src, /^\.pragma library\n/)
  const sandbox = { module: { exports: {} } }
  vm.runInNewContext(src.replace(/^\.pragma library\n/, "\n"), sandbox, { filename: "SpotifyModel.js" })
  return sandbox.module.exports
}
const M = loadModel()
// Values from the VM context carry its own Object.prototype.
const plain = (value) => JSON.parse(JSON.stringify(value))

const setupScript = path.join(root, "bin/omacast-spotify-setup")
const realEngine = path.join(os.homedir(), ".local/bin/spotify-engine")
const hasRealEngine = fs.existsSync(realEngine)

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omacast-spotify-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeExecutable(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { mode: 0o755 })
}

const track = (id, name, extra) => Object.assign({
  id, name, type: "track", uri: "spotify:track:" + id, duration_ms: 185000,
  artists: [{ id: "artist1", name: "Artist One" }],
  album: { id: "album1", name: "First Album" }
}, extra || {})

// ------------------------------------------------------------- requests

test("each request is the exact JSON line spotify-engine session reads", () => {
  const b = (kind, args) => plain(M.buildRequest(kind, 7, args))
  assert.deepEqual(b("status"), { id: 7, command: "status" })
  assert.deepEqual(b("login"), { id: 7, command: "login" })
  assert.deepEqual(b("logout"), { id: 7, command: "logout" })
  assert.deepEqual(b("cancel_request", { requestId: 3 }), { id: 7, command: "cancel_request", request_id: 3 })
  assert.deepEqual(b("search", { query: "  daft punk ", filter: "all" }),
    { id: 7, command: "request", method: "GET", path: "/search", query: { q: "daft punk", type: "track,album,playlist,artist", limit: 8, offset: 0 } })
  assert.deepEqual(b("search", { query: "x", filter: "albums" }).query, { q: "x", type: "album", limit: 30, offset: 0 })
  assert.deepEqual(b("saved_tracks"), { id: 7, command: "request", method: "GET", path: "/me/tracks", query: { limit: 50, offset: 0 } })
  assert.deepEqual(b("saved_tracks", { offset: 50 }).query, { limit: 50, offset: 50 })
  assert.deepEqual(b("playlists"), { id: 7, command: "request", method: "GET", path: "/me/playlists", query: { limit: 50, offset: 0 } })
  assert.deepEqual(b("playlist_tracks", { id: "pl1" }), { id: 7, command: "request", method: "GET", path: "/playlists/pl1/tracks", query: { limit: 100, offset: 0 } })
  assert.deepEqual(b("album_tracks", { id: "al1" }), { id: 7, command: "request", method: "GET", path: "/albums/al1/tracks", query: { limit: 50, offset: 0 } })
  assert.deepEqual(b("artist_top_tracks", { id: "ar1" }), { id: 7, command: "request", method: "GET", path: "/artists/ar1/top-tracks" })
  assert.deepEqual(b("devices"), { id: 7, command: "request", method: "GET", path: "/me/player/devices" })
  assert.deepEqual(b("queue", { uri: "spotify:track:t1", deviceId: "dev-1" }),
    { id: 7, command: "request", method: "POST", path: "/me/player/queue", query: { uri: "spotify:track:t1", device_id: "dev-1" } })
  assert.deepEqual(b("like", { uris: ["spotify:track:t1"] }), { id: 7, command: "request", method: "PUT", path: "/me/library", body: { uris: ["spotify:track:t1"] } })
  assert.deepEqual(b("unlike", { uris: ["spotify:track:t1"] }), { id: 7, command: "request", method: "DELETE", path: "/me/library", body: { uris: ["spotify:track:t1"] } })
  assert.deepEqual(b("contains", { uris: ["spotify:track:t1", "spotify:track:t2"] }),
    { id: 7, command: "request", method: "GET", path: "/me/library/contains", query: { uris: "spotify:track:t1,spotify:track:t2" } })
  assert.deepEqual(b("transfer", { deviceId: "dev_2" }), { id: 7, command: "request", method: "PUT", path: "/me/player", body: { device_ids: ["dev_2"], play: true } })
  assert.equal(M.encodeLine(M.buildRequest("status", 1)), '{"id":1,"command":"status"}\n')
})

test("play names the context, offset.position and device_id as the engine's skip_to needs", () => {
  assert.deepEqual(plain(M.buildRequest("play", 2, { contextUri: "spotify:playlist:pl1", position: 12, deviceId: "soloist01" })), {
    id: 2, command: "request", method: "PUT", path: "/me/player/play",
    query: { device_id: "soloist01" },
    body: { context_uri: "spotify:playlist:pl1", offset: { position: 12 } }
  })
  assert.deepEqual(plain(M.buildRequest("play", 3, { uris: ["spotify:track:a", "spotify:track:b"], position: 1 })), {
    id: 3, command: "request", method: "PUT", path: "/me/player/play",
    body: { uris: ["spotify:track:a", "spotify:track:b"], offset: { position: 1 } }
  })
  assert.deepEqual(plain(M.buildRequest("play", 4, { contextUri: "spotify:album:al1" })).body, { context_uri: "spotify:album:al1" })
  // No body is a plain resume.
  assert.deepEqual(plain(M.buildRequest("play", 5, {})), { id: 5, command: "request", method: "PUT", path: "/me/player/play" })
})

test("an id, URI or device id that could leave its place in a path is refused", () => {
  const bad = (kind, args) => assert.throws(() => M.buildRequest(kind, 1, args), kind + " " + JSON.stringify(args))
  bad("playlist_tracks", { id: "../me" })
  bad("album_tracks", { id: "a/b" })
  bad("artist_top_tracks", { id: "" })
  bad("play", { contextUri: "https://evil.test/x" })
  bad("play", { uris: ["spotify:track:ok", "file:///etc/passwd"] })
  bad("play", { contextUri: "spotify:album:al1", deviceId: "../foo" })
  bad("play", { contextUri: "spotify:album:al1", position: -1 })
  bad("queue", { uri: "spotify:track:t1\n" })
  bad("transfer", { deviceId: "a b" })
  bad("like", { uris: [] })
  bad("search", { query: "   " })
  bad("nope", {})
  assert.throws(() => M.buildRequest("status", 0))
  assert.throws(() => M.buildRequest("status", 1.5))
})

// ------------------------------------------------------------ responses

test("responses and pairing prompts parse, and 401, 403 and 503 stay apart", () => {
  assert.equal(M.parseLine(""), null)
  assert.equal(M.parseLine("   "), null)
  assert.equal(M.parseLine("not json").kind, "invalid")
  assert.equal(M.parseLine('{"type":"other"}').kind, "invalid")

  const pairing = plain(M.parseLine('{"type":"pairing","id":4,"url":"https://spotify.com/pair?code=ABCD","code":"ABCD-EFGH"}'))
  assert.deepEqual(pairing, { kind: "pairing", id: 4, url: "https://spotify.com/pair?code=ABCD", code: "ABCD-EFGH" })
  // A pairing page anywhere but spotify.com is dropped, not opened.
  assert.equal(M.parseLine('{"type":"pairing","id":4,"url":"https://spotify.com.evil.test/pair","code":"ABCD"}').kind, "invalid")
  assert.equal(M.parseLine('{"type":"pairing","id":4,"url":"https://spotify.com/pair","code":"AB CD;rm"}').kind, "invalid")

  const ok = plain(M.parseLine('{"type":"response","id":1,"status":200,"data":{"logged_in":false},"error":""}'))
  assert.deepEqual(ok, { kind: "response", id: 1, status: 200, ok: true, data: { logged_in: false }, error: "", errorKind: "" })

  const kindOf = (status, error) => M.parseLine(JSON.stringify({ type: "response", id: 2, status, data: null, error })).errorKind
  assert.equal(kindOf(401, "401 Unauthorized: Not logged in to Spotify"), "not-signed-in")
  assert.equal(kindOf(403, "403 Forbidden: Spotify Premium is required"), "premium-required")
  assert.equal(kindOf(503, "503 Service Unavailable: Could not connect to Spotify"), "unreachable")
  assert.equal(kindOf(503, "Spotify request timed out"), "unreachable")
  assert.equal(kindOf(403, '403 Forbidden: {"error":{"status":403,"message":"Player command failed: Restriction violated","reason":"UNKNOWN"}}'), "restricted")
  assert.equal(kindOf(404, '404 Not Found: {"error":{"status":404,"message":"Player command failed: No active device found","reason":"NO_ACTIVE_DEVICE"}}'), "no-device")
  assert.equal(kindOf(400, "Invalid native request"), "bad-request")
  assert.equal(kindOf(501, "501 Not Implemented: No Spotify route for GET /x"), "unsupported")

  const title = (status, error) => M.errorTitle(M.parseLine(JSON.stringify({ type: "response", id: 2, status, data: null, error })))
  assert.equal(title(401, "x"), "Not signed in to Spotify")
  assert.equal(title(403, "403 Forbidden: Spotify Premium is required"), "Spotify Premium is required")
  assert.equal(title(503, "x"), "Spotify is unreachable")
  assert.equal(title(404, "NO_ACTIVE_DEVICE"), "No active Spotify device")
})

test("only an https page on spotify.com counts as the pairing page", () => {
  for (const good of ["https://spotify.com/pair", "https://www.spotify.com/pair", "https://accounts.spotify.com/pair?code=abc"]) assert.equal(M.isPairingUrl(good), true, good)
  for (const bad of ["http://spotify.com/pair", "https://spotify.com.evil.test/pair", "https://user@spotify.com/pair", "https://spotify.com:123/pair",
    "https://evilspotify.com/pair", "javascript:alert(1)", "https://spotify.com/pair\nfile:///x", "", null]) assert.equal(M.isPairingUrl(bad), false, String(bad))
})

// ------------------------------------------------- session bookkeeping

test("request ids only grow, and every pending request ends once", () => {
  const s = M.createSession()
  const got = []
  const a = M.sessionRequest(s, "status", null, (m) => got.push(["a", m.status]), 1000)
  const b = M.sessionRequest(s, "devices", null, (m) => got.push(["b", m.status]), 1000)
  assert.deepEqual([a.id, b.id], [1, 2])
  assert.equal(a.line, '{"id":1,"command":"status"}\n')
  // An invalid request takes no id.
  assert.throws(() => M.sessionRequest(s, "play", { contextUri: "bad" }, null, 1000))
  assert.equal(M.sessionRequest(s, "status", null, null, 1000).id, 3)
  assert.equal(s.count, 3)

  const first = M.sessionReceive(s, '{"type":"response","id":2,"status":200,"data":{"devices":[]},"error":""}')
  assert.equal(first.requestKind, "devices")
  first.cb(first)
  assert.equal(M.sessionReceive(s, '{"type":"response","id":2,"status":200,"data":null,"error":""}').orphan, true)
  assert.equal(M.sessionReceive(s, '{"type":"response","id":0,"status":400,"data":null,"error":"Invalid native request"}').orphan, true)

  // 45 s without an answer: the request ends as a timeout, and the engine is told to drop it.
  assert.equal(M.sessionExpire(s, 1000 + M.REQUEST_TIMEOUT_MS - 1).length, 0)
  const late = M.sessionExpire(s, 1000 + M.REQUEST_TIMEOUT_MS)
  assert.deepEqual(plain(late.map((m) => [m.id, m.status, m.errorKind])), [[1, 504, "timeout"], [3, 504, "timeout"]])
  late.forEach((m) => { if (m.cb) m.cb(m) })
  assert.equal(s.count, 0)
  assert.deepEqual(got, [["b", 200], ["a", 504]])
  const open = M.sessionRequest(s, "status", null, null, 9000)
  assert.equal(open.id, 4)
  // A search nobody waits for is forgotten; its late answer is an orphan.
  assert.equal(M.sessionCancel(s, open.id), true)
  assert.equal(M.sessionCancel(s, open.id), false)
  assert.equal(s.count, 0)
})

test("pairing keeps its request open, and a session that ends fails what is left", () => {
  const s = M.createSession()
  const seen = []
  const login = M.sessionRequest(s, "login", null, (m) => seen.push(m.kind + ":" + (m.status || m.code)), 0)
  M.sessionRequest(s, "search", { query: "x" }, (m) => seen.push("search:" + m.errorKind), 0)
  const prompt = M.sessionReceive(s, JSON.stringify({ type: "pairing", id: login.id, url: "https://spotify.com/pair", code: "WXYZ" }))
  prompt.cb(prompt)
  assert.equal(s.count, 2)
  // Pairing waits for a person: it outlives the ordinary timeout.
  assert.deepEqual(plain(M.sessionExpire(s, M.REQUEST_TIMEOUT_MS + 1).map((m) => m.id)), [2])
  assert.equal(M.sessionExpire(s, M.LOGIN_TIMEOUT_MS - 1).length, 0)
  const ended = M.sessionClose(s)
  assert.deepEqual(plain(ended.map((m) => [m.id, m.status, m.errorKind])), [[1, 503, "unreachable"]])
  ended.forEach((m) => m.cb(m))
  assert.equal(s.count, 0)
  assert.deepEqual(seen, ["pairing:WXYZ", "response:503"])
  // The next request after a restart still has a new id.
  assert.equal(M.sessionRequest(s, "status", null, null, 0).id, 3)
})

// ------------------------------------------------------------- settings

test("settings normalize to a device name the engine accepts and a bounded idle timeout", () => {
  assert.deepEqual(plain(M.DEFAULT_SETTINGS), { deviceName: "Omakast", idleTimeoutSec: 300 })
  assert.deepEqual(plain(M.normalizeSettings(null)), { deviceName: "Omakast", idleTimeoutSec: 300 })
  assert.deepEqual(plain(M.normalizeSettings({ deviceName: "  Living Room  ", idleTimeoutSec: 5 })), { deviceName: "Living Room", idleTimeoutSec: 30 })
  assert.equal(M.normalizeSettings({ deviceName: "a\nb" }).deviceName, "Omakast")
  assert.equal(M.normalizeSettings({ deviceName: "--state-dir" }).deviceName, "Omakast")
  assert.equal(M.normalizeSettings({ deviceName: "x".repeat(65) }).deviceName, "Omakast")
  // The engine counts bytes: 33 two-byte letters are too long.
  assert.equal(M.normalizeSettings({ deviceName: "é".repeat(33) }).deviceName, "Omakast")
  assert.equal(M.normalizeSettings({ deviceName: "é".repeat(32) }).deviceName, "é".repeat(32))
  assert.equal(M.normalizeSettings({ idleTimeoutSec: 99999 }).idleTimeoutSec, 3600)
  assert.deepEqual(plain(M.mergeSettingsPatch({ deviceName: "A" }, { deviceName: "Desk" })), { deviceName: "Desk", idleTimeoutSec: 300 })
  assert.throws(() => M.mergeSettingsPatch(null, { deviceName: "" }), /device name/)
  assert.throws(() => M.mergeSettingsPatch(null, { apiKey: "secret" }), /Unknown spotify setting/)
  assert.throws(() => M.mergeSettingsPatch(null, { idleTimeoutSec: "300" }))
  assert.deepEqual(plain(M.sessionArgv("/opt/spotify-engine", { deviceName: "Desk", idleTimeoutSec: 120 })),
    ["/opt/spotify-engine", "session", "--idle-timeout", "120", "--device-name", "Desk"])
  assert.deepEqual(plain(M.sessionArgv("/opt/spotify-engine", null)).slice(2), ["--idle-timeout", "300", "--device-name", "Omakast"])
})

// ----------------------------------------------------------------- rows

function signedIn() {
  const st = M.createState()
  st.loggedIn = true
  return st
}
const ids = (sections) => plain(sections).map((s) => [s.id, s.rows.map((r) => r.id)])

test("an empty query on the Spotify screen lists the quick navigation rows", () => {
  const st = signedIn()
  const sections = plain(M.sectionsFor(st, "home", "", { title: "Around the World", artist: "Daft Punk", playing: true }))
  assert.equal(sections.length, 1)
  assert.deepEqual(sections[0].rows.map((r) => [r.id, r.title]), [
    ["spotify:nav:liked", "Liked Songs"],
    ["spotify:nav:playlists", "Playlists"],
    ["spotify:nav:devices", "Devices"],
    ["spotify:nav:now-playing", "Around the World"]
  ])
  assert.equal(sections[0].rows[3].subtitle, "Daft Punk")
  assert.equal(M.sectionsFor(st, "home", "", null)[0].rows[3].title, "Nothing Playing")
  // One column: a row is a title, a subtitle and a label, never a button.
  for (const row of sections[0].rows) assert.deepEqual(Object.keys(row).filter((k) => /button|sidebar/i.test(k)), [])
})

test("search results come as one section per type and follow the filter", () => {
  const st = signedIn()
  M.applySearch(st, "daft", "all", { ok: true, data: {
    tracks: { items: [track("t1", "One More Time"), track("t2", "Aerodynamic"), null] },
    albums: { items: [{ id: "al1", name: "Discovery", type: "album", artists: [{ id: "ar1", name: "Daft Punk" }], release_date: "2001" }] },
    playlists: { items: [{ id: "pl1", name: "This Is Daft Punk", type: "playlist", owner: { display_name: "Spotify" }, items: { total: 50 } }] },
    artists: { items: [{ id: "ar1", name: "Daft Punk", type: "artist" }] }
  } })
  assert.deepEqual(ids(M.sectionsFor(st, "home", "daft", null)), [
    ["spotify-tracks", ["spotify:track:t1@0", "spotify:track:t2@1"]],
    ["spotify-albums", ["spotify:album:al1@0"]],
    ["spotify-playlists", ["spotify:playlist:pl1@0"]],
    ["spotify-artists", ["spotify:artist:ar1@0"]]
  ])
  const row = plain(M.sectionsFor(st, "home", "daft", null))[0].rows[0]
  assert.equal(row.title, "One More Time")
  assert.equal(row.subtitle, "Artist One \u00b7 First Album")
  assert.equal(row.typeLabel, "3:05")
  assert.equal(row.kind, "spotify")

  // Answers of another query or filter never show.
  assert.equal(M.needsSearch(st, "daft", "all"), false)
  assert.equal(M.needsSearch(st, "daft", "tracks"), true)
  assert.equal(M.needsSearch(st, "daf", "all"), true)
  st.filter = "tracks"
  assert.deepEqual(ids(M.sectionsFor(st, "home", "daft", null)), [["spotify-status", ["spotify:status:loading"]]])
  M.applySearch(st, "daft", "tracks", { ok: true, data: { tracks: { items: [track("t9", "Da Funk")] } } })
  assert.deepEqual(ids(M.sectionsFor(st, "home", "daft", null)), [["spotify-tracks", ["spotify:track:t9@0"]]])
  M.applySearch(st, "zzzz", "tracks", { ok: true, data: { tracks: { items: [] } } })
  assert.deepEqual(ids(M.sectionsFor(st, "home", "zzzz", null)), [["spotify-status", ["spotify:status:empty"]]])
})

test("the screen says what is wrong instead of listing rows that cannot work", () => {
  const st = M.createState()
  st.loggedIn = false
  assert.deepEqual(ids(M.sectionsFor(st, "home", "", null)), [["spotify-status", ["spotify:status:pair"]]])
  assert.equal(M.bannerFor(st).kind, "pair")
  st.pairing = { url: "https://spotify.com/pair?code=ABCD", code: "ABCD" }
  const waiting = plain(M.sectionsFor(st, "liked", "", null))[0].rows[0]
  assert.equal(waiting.id, "spotify:status:pairing")
  assert.equal(waiting.title, "Enter ABCD at spotify.com/pair")
  assert.equal(M.bannerFor(st).kind, "pairing")

  const premium = M.createState()
  M.applyAuth(premium, M.parseLine('{"type":"response","id":1,"status":403,"data":null,"error":"403 Forbidden: Spotify Premium is required"}'))
  assert.equal(M.bannerFor(premium).kind, "premium")
  assert.deepEqual(ids(M.sectionsFor(premium, "home", "", null)), [["spotify-status", ["spotify:status:premium"]]])

  const offline = signedIn()
  M.applyAuth(offline, M.parseLine('{"type":"response","id":1,"status":503,"data":null,"error":"503 Service Unavailable: Could not connect to Spotify"}'))
  assert.equal(M.bannerFor(offline).kind, "unreachable")
  assert.equal(offline.loggedIn, true)

  const missing = M.createState()
  missing.probe = { enginePath: "" }
  assert.equal(M.bannerFor(missing).kind, "engine")
  const noKey = signedIn()
  noKey.probe = { enginePath: "/x/spotify-engine", soloistInstalled: true, soloistKeyConfigured: false, servicesInstalled: true, soloistActive: false, mprisActive: false }
  assert.equal(M.bannerFor(noKey).kind, "setup-key")
  assert.equal(M.bannerFor(noKey).actionLabel, "Setup Soloist Key")
  // A player that is on the bus needs neither step, whatever the last probe said.
  assert.equal(M.bannerFor(noKey, true), null)
  // A missing key does not stop browsing: search and the library need no player.
  assert.equal(M.sectionsFor(noKey, "home", "", null)[0].rows.length, 4)
  noKey.probe.soloistKeyConfigured = true
  assert.equal(M.bannerFor(noKey).kind, "services")
  noKey.probe.soloistActive = true
  assert.equal(M.bannerFor(noKey), null)

  // A 401 on any request means the login is gone.
  const st2 = signedIn()
  M.applyAuth(st2, M.parseLine('{"type":"response","id":1,"status":401,"data":null,"error":"401 Unauthorized: Not logged in to Spotify"}'))
  assert.equal(st2.loggedIn, false)
  const st3 = M.createState()
  M.applyAuth(st3, Object.assign(M.parseLine('{"type":"response","id":1,"status":200,"data":{"logged_in":true},"error":""}'), { requestKind: "status" }))
  assert.equal(st3.loggedIn, true)
})

// --------------------------------------------------------------- routes

test("a route names its request, its title and its launcher view", () => {
  const rq = (route, offset) => plain(M.routeRequest(route, offset))
  assert.equal(M.routeRequest("home"), null)
  assert.deepEqual(rq("liked"), { kind: "saved_tracks", args: { limit: 50, offset: 0 } })
  assert.deepEqual(rq("liked", 50), { kind: "saved_tracks", args: { limit: 50, offset: 50 } })
  assert.deepEqual(rq("playlists"), { kind: "playlists", args: { limit: 50, offset: 0 } })
  assert.deepEqual(rq("playlist:pl1"), { kind: "playlist_tracks", args: { id: "pl1", limit: 100, offset: 0 } })
  assert.deepEqual(rq("album:al1"), { kind: "album_tracks", args: { id: "al1", limit: 50, offset: 0 } })
  assert.deepEqual(rq("artist:ar1"), { kind: "artist_top_tracks", args: { id: "ar1" } })
  assert.deepEqual(rq("devices"), { kind: "devices", args: {} })
  assert.throws(() => M.routeRequest("playlist:../x"))
  assert.throws(() => M.routeRequest("nowhere"))
  assert.deepEqual(plain(M.viewFor("liked")), { kind: "spotify", title: "Liked Songs", route: "liked" })
  assert.deepEqual(plain(M.viewFor("album:al1", "Discovery")), { kind: "spotify", title: "Discovery", route: "album:al1" })
  assert.deepEqual(plain(M.viewFor("home")), { kind: "spotify", title: "Spotify", route: "home" })
})

test("the route stack follows a drill-down and unwinds on Back", () => {
  const st = signedIn()
  assert.deepEqual(plain(st.routeStack), ["home"])
  M.syncRoute(st, "playlists")
  M.syncRoute(st, "playlist:pl1")
  M.applyRoute(st, "playlist:pl1", { ok: true, data: { items: [{ track: track("t1", "A") }], total: 1, next: null } }, 0)
  M.syncRoute(st, "album:al1")
  assert.deepEqual(plain(st.routeStack), ["home", "playlists", "playlist:pl1", "album:al1"])
  // The same route again changes nothing.
  M.syncRoute(st, "album:al1")
  assert.equal(st.routeStack.length, 4)
  // Back: the list underneath is still there, and what was left is dropped.
  M.applyRoute(st, "album:al1", { ok: true, data: { items: [track("t2", "B")], total: 1, next: null } }, 0)
  M.syncRoute(st, "playlist:pl1")
  assert.deepEqual(plain(st.routeStack), ["home", "playlists", "playlist:pl1"])
  assert.equal(M.needsRoute(st, "playlist:pl1"), false)
  assert.equal(st.routes["album:al1"], undefined)
  // Esc all the way out.
  M.syncRoute(st, "home")
  assert.deepEqual(plain(st.routeStack), ["home"])
  assert.deepEqual(Object.keys(st.routes), [])
  // A command that opens a route directly starts over from it.
  M.syncRoute(st, "devices")
  assert.deepEqual(plain(st.routeStack), ["home", "devices"])
  assert.equal(M.needsRoute(st, "devices"), true)
})

test("drill-down lists hold their rows, keep the context index and filter by the query", () => {
  const st = signedIn()
  M.markRouteLoading(st, "playlist:pl1")
  assert.equal(M.needsRoute(st, "playlist:pl1"), false)
  assert.deepEqual(ids(M.sectionsFor(st, "playlist:pl1", "", null)), [["spotify-status", ["spotify:status:loading"]]])
  M.applyRoute(st, "playlist:pl1", { ok: true, data: { total: 4, next: "internal://page?offset=3", items: [
    { track: track("t1", "Alpha") }, { track: null }, { track: track("t3", "Gamma", { artists: [{ id: "ar2", name: "Zed" }] }) }
  ] } }, 0)
  const rows = plain(M.sectionsFor(st, "playlist:pl1", "", null))[0].rows
  // The second entry is gone from Spotify, but Gamma is still entry 2 of the playlist.
  assert.deepEqual(rows.map((r) => [r.id, r.index]), [["spotify:track:t1@0", 0], ["spotify:track:t3@2", 2], ["spotify:more", undefined]])
  assert.equal(st.routes["playlist:pl1"].nextOffset, 3)
  M.applyRoute(st, "playlist:pl1", { ok: true, data: { total: 4, next: null, items: [{ track: track("t4", "Delta") }] } }, 3)
  assert.deepEqual(plain(M.sectionsFor(st, "playlist:pl1", "", null))[0].rows.map((r) => r.id), ["spotify:track:t1@0", "spotify:track:t3@2", "spotify:track:t4@3"])
  assert.deepEqual(plain(M.sectionsFor(st, "playlist:pl1", "zed", null))[0].rows.map((r) => r.title), ["Gamma"])

  M.applyRoute(st, "liked", { ok: true, data: { items: [{ added_at: "x", track: track("t1", "Alpha") }], total: 1, next: null } }, 0)
  assert.equal(st.liked["spotify:track:t1"], true)
  M.applyRoute(st, "playlists", { ok: true, data: { items: [{ id: "pl1", name: "Mix", owner: { display_name: "Me" }, items: { total: 3 } }], total: 1, next: null } }, 0)
  assert.deepEqual(plain(M.sectionsFor(st, "playlists", "", null))[0].rows.map((r) => [r.id, r.subtitle, r.route]), [["spotify:playlist:pl1@0", "Me \u00b7 3 tracks", "playlist:pl1"]])
  M.applyRoute(st, "album:al9", { ok: true, data: { items: [{ id: "t5", name: "Solo", type: "track", duration_ms: 1000, artists: [{ id: "ar1", name: "A" }] }], total: 1, next: null } }, 0)
  assert.equal(plain(M.sectionsFor(st, "album:al9", "", null))[0].rows[0].albumId, "al9")
  M.applyRoute(st, "artist:ar1", { ok: true, data: { tracks: [track("t6", "Hit")] } }, 0)
  assert.equal(M.sectionsFor(st, "artist:ar1", "", null)[0].title, "Top Tracks")
  M.applyRoute(st, "devices", { ok: true, data: { devices: [
    { id: "dev-a", name: "Phone", type: "Smartphone", is_active: true }, { id: "dev-b", name: "Omakast", type: "Computer", is_active: false }
  ] } }, 0)
  assert.deepEqual(plain(M.sectionsFor(st, "devices", "", null))[0].rows.map((r) => [r.id, r.checked]), [["spotify:device:dev-a", true], ["spotify:device:dev-b", false]])
  assert.equal(M.activeDeviceName(st), "Phone")
  // A failed load shows its error and can be tried again.
  M.applyRoute(st, "album:bad", M.parseLine('{"type":"response","id":1,"status":404,"data":null,"error":"404 Not Found: gone"}'), 0)
  assert.deepEqual(ids(M.sectionsFor(st, "album:bad", "", null)), [["spotify-status", ["spotify:status:error"]]])
})

test("playback goes to the active device, else to the one named in Settings", () => {
  const devices = [{ id: "dev-a", name: "Phone", is_active: false }, { id: "dev-b", name: "Omakast", is_active: false }]
  assert.equal(M.targetDeviceId(devices, "omakast"), "dev-b")
  devices[0].is_active = true
  assert.equal(M.targetDeviceId(devices, "Omakast"), "dev-a")
  assert.equal(M.targetDeviceId([{ id: "dev-c", name: "Other", is_active: false }], "Omakast"), "")
  assert.equal(M.targetDeviceId(null, "Omakast"), "")
})

// -------------------------------------------------------------- actions

const titles = (list) => plain(list).map((a) => [a.id, a.title, a.shortcut])

test("a track offers Play, Queue, Like, its album and artist, and the device switch", () => {
  const st = signedIn()
  M.applySearch(st, "x", "all", { ok: true, data: { tracks: { items: [track("t1", "One"), track("t2", "Two")] } } })
  const row = M.sectionsFor(st, "home", "x", null)[0].rows[0]
  const list = M.actionsFor(row, M.actionContext(st, "home", "x"))
  assert.deepEqual(titles(list).slice(0, 6), [
    ["spotify-play", "Play", "\u21b5"],
    ["spotify-queue", "Add to Queue", "Ctrl \u21b5"],
    ["spotify-like", "Like", "Ctrl Shift F"],
    ["spotify-go-album", "Go to Album", ""],
    ["spotify-go-artist", "Go to Artist", ""],
    ["spotify-devices", "Switch Device", ""]
  ])
  assert.deepEqual(titles(list).slice(6), [
    ["spotify-filter:all", "Filter: All", ""],
    ["spotify-filter:tracks", "Filter: Tracks", ""],
    ["spotify-filter:albums", "Filter: Albums", ""],
    ["spotify-filter:playlists", "Filter: Playlists", ""],
    ["spotify-filter:artists", "Filter: Artists", ""],
    ["spotify-logout", "Sign Out", ""]
  ])
  // The active filter carries the check mark.
  assert.deepEqual(plain(list).filter((a) => a.icon === "\uf00c").map((a) => a.id), ["spotify-filter:all"])
  st.liked["spotify:track:t1"] = true
  assert.deepEqual(titles(M.actionsFor(row, M.actionContext(st, "home", "x")))[2], ["spotify-unlike", "Unlike", "Ctrl Shift F"])
  // Inside a list the filters are gone: they only steer the search.
  assert.equal(plain(M.actionsFor(row, M.actionContext(st, "liked", ""))).some((a) => a.id.indexOf("spotify-filter:") === 0), false)
})

test("albums, playlists, artists, devices and status rows each lead with their own action", () => {
  const st = signedIn()
  const ctx = M.actionContext(st, "playlists", "")
  const first = (row) => titles(M.actionsFor(row, ctx))[0]
  assert.deepEqual(titles(M.actionsFor({ rowType: "album", uri: "spotify:album:al1", artistId: "ar1" }, ctx)).slice(0, 4),
    [["spotify-open", "Open Album", "\u21b5"], ["spotify-play", "Play Album", "Ctrl \u21b5"], ["spotify-go-artist", "Go to Artist", ""], ["spotify-devices", "Switch Device", ""]])
  assert.deepEqual(first({ rowType: "playlist", uri: "spotify:playlist:pl1" }), ["spotify-open", "Open Playlist", "\u21b5"])
  assert.deepEqual(first({ rowType: "artist", uri: "spotify:artist:ar1" }), ["spotify-open", "Open Artist", "\u21b5"])
  assert.deepEqual(first({ rowType: "nav", route: "liked" }), ["spotify-open", "Open", "\u21b5"])
  assert.deepEqual(first({ rowType: "now-playing" }), ["spotify-play-pause", "Play / Pause", "\u21b5"])
  assert.deepEqual(first({ rowType: "device", deviceId: "dev-a" }), ["spotify-transfer", "Switch Device", "\u21b5"])
  assert.deepEqual(first({ rowType: "more" }), ["spotify-more", "Load More", "\u21b5"])

  const out = M.createState()
  out.loggedIn = false
  assert.deepEqual(titles(M.actionsFor({ rowType: "status", statusKind: "pair" }, M.actionContext(out, "home", ""))), [["spotify-pair", "Pair Spotify Account", "\u21b5"]])
  out.pairing = { url: "https://spotify.com/pair", code: "ABCD" }
  assert.deepEqual(titles(M.actionsFor({ rowType: "status", statusKind: "pairing" }, M.actionContext(out, "home", ""))), [["spotify-open-pairing", "Open Pairing", "\u21b5"]])
  assert.deepEqual(plain(M.actionsFor(null, ctx)), [])
  assert.deepEqual(plain(M.actionsFor({ rowType: "status", statusKind: "loading" }, ctx)).filter((a) => a.section === "primary"), [])
})

test("an action becomes one plan: a view to push, a request to send or a filter to set", () => {
  const st = signedIn()
  M.applyRoute(st, "playlist:pl1", { ok: true, data: { items: [{ track: track("t1", "A") }, { track: null }, { track: track("t3", "C") }], total: 3, next: null } }, 0)
  const rows = M.sectionsFor(st, "playlist:pl1", "", null)[0].rows
  const plan = (action, row, route, list, deviceId) => plain(M.planAction(action, row, { route: route, rows: list, deviceId: deviceId || "", liked: st.liked }))
  // In a playlist the context plays from the row's own position.
  assert.deepEqual(plan("spotify-play", rows[1], "playlist:pl1", rows, "dev-b"),
    { type: "play", args: { deviceId: "dev-b", contextUri: "spotify:playlist:pl1", position: 2 } })
  assert.deepEqual(plan("open", rows[1], "playlist:pl1", rows), { type: "play", args: { contextUri: "spotify:playlist:pl1", position: 2 } })
  assert.deepEqual(plan("spotify-play", rows[0], "album:al1", rows).args, { contextUri: "spotify:album:al1", position: 0 })
  // Liked songs, top tracks and search results have no context: the list itself plays.
  assert.deepEqual(plan("spotify-play", rows[1], "liked", rows).args, { uris: ["spotify:track:t1", "spotify:track:t3"], position: 1 })
  assert.deepEqual(plan("spotify-play", { rowType: "album", uri: "spotify:album:al1" }, "home", []).args, { contextUri: "spotify:album:al1" })
  assert.deepEqual(plan("spotify-queue", rows[0], "liked", rows, "dev-b"), { type: "queue", args: { uri: "spotify:track:t1", deviceId: "dev-b" } })
  assert.deepEqual(plan("spotify-like", rows[0], "liked", rows), { type: "like", uri: "spotify:track:t1", liked: true })
  assert.deepEqual(plan("spotify-unlike", rows[0], "liked", rows), { type: "like", uri: "spotify:track:t1", liked: false })
  assert.deepEqual(plan("spotify-go-album", rows[0], "liked", rows), { type: "push", view: { kind: "spotify", title: "First Album", route: "album:album1" } })
  assert.deepEqual(plan("spotify-go-artist", rows[0], "liked", rows), { type: "push", view: { kind: "spotify", title: "Artist One", route: "artist:artist1" } })
  assert.deepEqual(plan("spotify-devices", rows[0], "liked", rows), { type: "push", view: { kind: "spotify", title: "Devices", route: "devices" } })
  assert.deepEqual(plan("open", { rowType: "nav", route: "liked" }, "home", []), { type: "push", view: { kind: "spotify", title: "Liked Songs", route: "liked" } })
  assert.deepEqual(plan("open", { rowType: "playlist", uri: "spotify:playlist:pl9", title: "Mix", route: "playlist:pl9" }, "playlists", []),
    { type: "push", view: { kind: "spotify", title: "Mix", route: "playlist:pl9" } })
  assert.deepEqual(plan("spotify-transfer", { rowType: "device", deviceId: "dev-a" }, "devices", []), { type: "transfer", deviceId: "dev-a" })
  assert.deepEqual(plan("spotify-filter:albums", rows[0], "home", rows), { type: "filter", filter: "albums" })
  assert.throws(() => M.planAction("spotify-filter:podcasts", rows[0], { route: "home", rows: rows }))
  for (const [action, type] of [["spotify-pair", "pair"], ["spotify-open-pairing", "open-pairing"], ["spotify-logout", "logout"], ["spotify-retry", "retry"],
    ["spotify-settings", "settings"], ["spotify-more", "more"], ["spotify-play-pause", "play-pause"]]) assert.equal(plan(action, rows[0], "home", rows).type, type)
  assert.throws(() => M.planAction("format-disk", rows[0], { route: "home", rows: rows }), /Unknown Spotify action/)
  // Open on a row with nothing to do is refused, not guessed.
  assert.throws(() => M.planAction("open", { rowType: "status", statusKind: "loading" }, { route: "home", rows: [] }))
})

test("a long list plays as a window of at most 100 tracks around the chosen one", () => {
  const rows = []
  for (let i = 0; i < 250; i++) rows.push({ id: "spotify:track:t" + i + "@" + i, rowType: "track", uri: "spotify:track:t" + i, index: i })
  const args = M.planAction("spotify-play", rows[200], { route: "liked", rows: rows }).args
  assert.equal(args.uris.length, 100)
  assert.equal(args.uris[args.position], "spotify:track:t200")
})

test("the Settings status line names the engine, Soloist and the pairing", () => {
  const st = M.createState()
  assert.equal(M.statusLine(st), "Checking\u2026")
  st.probe = { enginePath: "", soloistInstalled: false, servicesInstalled: false, soloistActive: false, mprisActive: false }
  assert.equal(M.statusLine(st), "spotify-engine not found")
  st.probe = { enginePath: "/x/spotify-engine", soloistInstalled: false, soloistKeyConfigured: false, servicesInstalled: false, soloistActive: false, mprisActive: false }
  assert.equal(M.statusLine(st), "spotify-engine found \u00b7 Soloist not installed \u00b7 Pairing unknown")
  st.probe.soloistInstalled = true
  st.loggedIn = false
  assert.equal(M.statusLine(st), "spotify-engine found \u00b7 Soloist stopped \u00b7 Not paired")
  st.probe.soloistActive = true
  st.loggedIn = true
  assert.equal(M.statusLine(st), "spotify-engine found \u00b7 Soloist running \u00b7 Paired")
  st.pairing = { url: "https://spotify.com/pair", code: "ABCD" }
  assert.equal(M.statusLine(st), "spotify-engine found \u00b7 Soloist running \u00b7 Waiting for code ABCD")
  // #11: "running" needs both units; Soloist alone is a player nothing can see or steer.
  assert.equal(M.servicesState(st.probe), "degraded")
  st.probe.mprisActive = true
  assert.equal(M.servicesState(st.probe), "running")
  assert.equal(M.servicesState({ servicesInstalled: true, soloistActive: false, mprisActive: true }), "stopped")
  assert.equal(M.servicesState({ servicesInstalled: true, soloistActive: false }), "stopped")
  assert.equal(M.servicesState({ servicesInstalled: false }), "not-installed")
  assert.equal(M.servicesState(null), "unknown")
})

test("the player that counts is the one spotify-engine mpris publishes", () => {
  assert.equal(M.isSoloistPlayer("org.mpris.MediaPlayer2.SpotifyEngine.instance4242"), true)
  assert.equal(M.isSoloistPlayer("org.mpris.MediaPlayer2.spotify"), false)
  assert.equal(M.isSoloistPlayer("org.mpris.MediaPlayer2.firefox.instance1"), false)
  assert.equal(M.isSoloistPlayer(undefined), false)
  assert.equal(M.formatDuration(185000), "3:05")
  assert.equal(M.formatDuration(3725000), "1:02:05")
  assert.equal(M.formatDuration(-5), "0:00")
  assert.equal(M.progress(30000, 120000), 0.25)
  assert.equal(M.progress(500, 0), 0)
  assert.equal(M.progress(9e9, 1000), 1)
  assert.equal(M.safeArtUrl("https://i.scdn.co/image/abc"), "https://i.scdn.co/image/abc")
  assert.equal(M.safeArtUrl("file:///etc/passwd"), "")
  assert.equal(M.safeArtUrl("http://i.scdn.co/image/abc"), "")
})

// -------------------------------------------------------- systemd units

test("the user units start Soloist behind `soloist ensure` and bind the MPRIS bridge to it", () => {
  const units = plain(M.renderSystemdUnits({ enginePath: "/home/u/.local/bin/spotify-engine", soloistPath: "/home/u/.local/share/spotify-engine/current/soloist", deviceName: "Omakast" }))
  assert.deepEqual(Object.keys(units), ["omakast-soloist.service", "omakast-spotify-mpris.service"])
  const soloist = units["omakast-soloist.service"]
  assert.match(soloist, /^ExecStartPre="\/home\/u\/\.local\/bin\/spotify-engine" soloist ensure --launch$/m)
  assert.match(soloist, /^ExecStart="\/home\/u\/\.local\/share\/spotify-engine\/current\/soloist" --device-name "Omakast" --ws 127\.0\.0\.1:0$/m)
  assert.match(soloist, /^ExecStopPost=-"\/home\/u\/\.local\/bin\/spotify-engine" soloist exited --code \$\{EXIT_STATUS\}$/m)
  assert.match(soloist, /^Wants=omakast-spotify-mpris\.service$/m)
  assert.match(soloist, /^Restart=on-failure$/m)
  // Soloist must never get its key as an argument.
  assert.doesNotMatch(soloist, /api-key/)
  const mpris = units["omakast-spotify-mpris.service"]
  assert.match(mpris, /^BindsTo=omakast-soloist\.service$/m)
  assert.match(mpris, /^After=omakast-soloist\.service$/m)
  assert.match(mpris, /^ExecStart="\/home\/u\/\.local\/bin\/spotify-engine" mpris$/m)
  // systemd hands a service /dev/null as stdin: with --exit-with-host the bridge
  // would read its end and stop at once. BindsTo ends it with Soloist instead.
  assert.doesNotMatch(mpris, /exit-with-host/)
  for (const text of Object.values(units)) assert.equal(text.endsWith("\n"), true)
})

test("unit lines quote what systemd would otherwise expand or split", () => {
  const units = M.renderSystemdUnits({ enginePath: "/opt/my tools/spotify-engine", soloistPath: "/data/100%/soloist", deviceName: 'Bob\'s "Hi-Fi" $HOME 50%' })
  const soloist = units["omakast-soloist.service"]
  assert.match(soloist, /^ExecStartPre="\/opt\/my tools\/spotify-engine" soloist ensure --launch$/m)
  assert.ok(soloist.includes('ExecStart="/data/100%%/soloist" --device-name "Bob\'s \\"Hi-Fi\\" $$HOME 50%%" --ws 127.0.0.1:0\n'), soloist)
  assert.throws(() => M.renderSystemdUnits({ enginePath: "spotify-engine", soloistPath: "/s", deviceName: "A" }), /absolute/)
  assert.throws(() => M.renderSystemdUnits({ enginePath: "/e", soloistPath: "/s\n[Service]", deviceName: "A" }))
  assert.throws(() => M.renderSystemdUnits({ enginePath: "/e", soloistPath: "/s", deviceName: "a\nExecStart=/bin/sh" }), /device name/)
})

// ------------------------------------------------ a fake engine process

const FAKE_ENGINE = `#!/usr/bin/env node
const fs = require("fs")
const record = process.env.FAKE_ENGINE_RECORD
if (record) fs.appendFileSync(record, JSON.stringify(process.argv.slice(2)) + "\\n")
if (process.argv[2] === "version") { console.log("omarchy-spotify-backend 2.0.0"); process.exit(0) }
if (process.argv[2] === "soloist" && process.argv[3] === "ensure" && !process.argv.includes("--check-only")) {
  console.log("Soloist build installed")
  if (process.env.FAKE_ENSURE_ERR) console.error(process.env.FAKE_ENSURE_ERR)
  process.exit(Number(process.env.FAKE_ENSURE_EXIT || 0))
}
if (process.argv[2] === "soloist" && process.argv[3] === "ensure") {
  console.log(JSON.stringify({ status: process.env.FAKE_SOLOIST === "1" ? "ok" : "missing", usable: process.env.FAKE_SOLOIST === "1" }))
  process.exit(process.env.FAKE_SOLOIST === "1" ? 0 : 1)
}
if (process.argv[2] === "soloist" && process.argv[3] === "setup-key") {
  const chunks = []
  process.stdin.on("data", (c) => chunks.push(c))
  process.stdin.on("end", () => {
    fs.writeFileSync(process.env.FAKE_ENGINE_STDIN, Buffer.concat(chunks))
    if (process.env.FAKE_KEY_ERR) console.error(process.env.FAKE_KEY_ERR + " " + Buffer.concat(chunks).toString().trim())
    process.exit(Number(process.env.FAKE_KEY_EXIT || 0))
  })
  return
}
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n")
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  let req
  try { req = JSON.parse(line) } catch (e) { return out({ type: "response", id: 0, status: 400, data: null, error: "Invalid native request" }) }
  if (req.command === "status") return out({ type: "response", id: req.id, status: 200, data: { logged_in: false }, error: "" })
  if (req.command === "login") {
    out({ type: "pairing", id: req.id, url: "https://spotify.com/pair?code=FAKE-CODE", code: "FAKE-CODE" })
    return setTimeout(() => out({ type: "response", id: req.id, status: 200, data: { logged_in: true }, error: "" }), 20)
  }
  if (req.command === "request" && req.path === "/search") return setTimeout(() => out({ type: "response", id: req.id, status: 200, data: { tracks: { items: [{ id: "t1", name: req.query.q, type: "track", duration_ms: 1000, artists: [] }] } }, error: "" }), 30)
  if (req.command === "request" && req.path === "/me/player/play") return out({ type: "response", id: req.id, status: 200, data: { echo: req }, error: "" })
  if (req.command === "request" && req.path === "/me/tracks") return out({ type: "response", id: req.id, status: 401, data: null, error: "401 Unauthorized: Not logged in to Spotify" })
  out({ type: "response", id: req.id, status: 503, data: null, error: "503 Service Unavailable: Could not connect to Spotify" })
}).on("close", () => process.exit(0))
`

// Drives an engine process with the model's own session bookkeeping, the way
// SpotifyService.qml does: one line out per request, one callback per answer.
function drive(child) {
  const session = M.createSession()
  const events = []
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = M.sessionReceive(session, line)
    if (!msg || msg.kind === "invalid" || msg.orphan) { events.push(["stray", line]); return }
    if (msg.cb) msg.cb(msg)
  })
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })))
  return {
    session, events, exited,
    ask: (kind, args) => new Promise((resolve) => {
      const sent = M.sessionRequest(session, kind, args, (msg) => { if (msg.kind === "pairing") events.push(["pairing", msg.code]); else resolve(msg) }, Date.now())
      child.stdin.write(sent.line)
    })
  }
}

test("a fake engine answers each request on its own id, with the pairing prompt first", async (t) => {
  const dir = tmpDir(t)
  const engine = path.join(dir, "spotify-engine")
  writeExecutable(engine, FAKE_ENGINE)
  const child = spawn(engine, M.sessionArgv(engine, null).slice(1), { stdio: ["pipe", "pipe", "inherit"] })
  const io = drive(child)

  // Sent together; the slower search answers after the status.
  const [search, status] = await Promise.all([io.ask("search", { query: "daft" }), io.ask("status")])
  assert.equal(search.requestKind, "search")
  assert.equal(search.data.tracks.items[0].name, "daft")
  assert.deepEqual(plain(status.data), { logged_in: false })
  assert.deepEqual([search.id, status.id], [1, 2])

  const login = await io.ask("login")
  assert.equal(login.ok, true)
  assert.deepEqual(io.events, [["pairing", "FAKE-CODE"]])

  const played = await io.ask("play", { contextUri: "spotify:playlist:pl1", position: 12, deviceId: "soloist01" })
  assert.deepEqual(plain(played.data.echo.query), { device_id: "soloist01" })
  assert.deepEqual(plain(played.data.echo.body), { context_uri: "spotify:playlist:pl1", offset: { position: 12 } })

  assert.equal((await io.ask("saved_tracks")).errorKind, "not-signed-in")
  assert.equal((await io.ask("devices")).errorKind, "unreachable")
  assert.equal(io.session.count, 0)

  child.stdin.end()
  assert.deepEqual(await io.exited, { code: 0, signal: null })
})

// ------------------------------------------- the real spotify-engine

test("the installed spotify-engine is the v2 companion", { skip: !hasRealEngine && "spotify-engine is not installed" }, () => {
  const r = spawnSync(realEngine, ["version"], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^omarchy-spotify-backend 2\.\d+\.\d+\n$/)
})

test("the real session answers the model's requests and exits when stdin closes", { skip: !hasRealEngine && "spotify-engine is not installed", timeout: 20000 }, async (t) => {
  const dir = tmpDir(t)
  // Its own state directory and HOME: the person's Spotify login is never read.
  const env = { PATH: process.env.PATH, HOME: dir, XDG_STATE_HOME: path.join(dir, "state"), RUST_LOG: "warn" }
  const argv = M.sessionArgv(realEngine, { deviceName: "Omakast Test", idleTimeoutSec: 300 })
  const child = spawn(argv[0], argv.slice(1), { stdio: ["pipe", "pipe", "pipe"], env })
  let stderr = ""
  child.stderr.on("data", (c) => { stderr += c })
  const io = drive(child)

  const status = await io.ask("status")
  assert.equal(status.status, 200, stderr)
  assert.deepEqual(plain(status.data), { logged_in: false })
  // Without a login every Web-API-shaped request is a 401, before any network.
  for (const [kind, args] of [["search", { query: "daft punk", filter: "all" }], ["saved_tracks"], ["playlists"], ["playlist_tracks", { id: "37i9dQZF1DXcBWIGoYBM5M" }],
    ["album_tracks", { id: "2noRn2Aes5aoNVsU6iWThc" }], ["artist_top_tracks", { id: "4tZwfgrHOc3mvqYlEYSvVi" }], ["devices"],
    ["play", { contextUri: "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M", position: 12, deviceId: "soloist01" }], ["queue", { uri: "spotify:track:0DiWol3AO6WpXZgp0goxAV" }],
    ["like", { uris: ["spotify:track:0DiWol3AO6WpXZgp0goxAV"] }], ["unlike", { uris: ["spotify:track:0DiWol3AO6WpXZgp0goxAV"] }],
    ["contains", { uris: ["spotify:track:0DiWol3AO6WpXZgp0goxAV"] }], ["transfer", { deviceId: "soloist01" }]]) {
    const answer = await io.ask(kind, args)
    assert.equal(answer.status, 401, kind + ": " + answer.error)
    assert.equal(answer.errorKind, "not-signed-in", kind)
    assert.equal(M.errorTitle(answer), "Not signed in to Spotify")
  }
  const cancelled = await io.ask("cancel_request", { requestId: 1 })
  assert.equal(cancelled.status, 200)
  assert.deepEqual(io.events, [])

  child.stdin.end()
  assert.deepEqual(await io.exited, { code: 0, signal: null }, stderr)
})

test("a real session whose stdin is closed from the start exits at once", { skip: !hasRealEngine && "spotify-engine is not installed", timeout: 10000 }, (t) => {
  const dir = tmpDir(t)
  // What a Quickshell Process without `stdinEnabled: true` gives its child.
  const r = spawnSync(realEngine, M.sessionArgv(realEngine, null).slice(1), { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: dir, RUST_LOG: "warn" }, timeout: 8000 })
  assert.equal(r.status, 0)
  assert.equal(String(r.stdout), "")
})

test("the real engine refuses a device name the model would have replaced", { skip: !hasRealEngine && "spotify-engine is not installed", timeout: 10000 }, (t) => {
  const dir = tmpDir(t)
  const r = spawnSync(realEngine, ["session", "--device-name", "x".repeat(65)], { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: dir }, timeout: 8000, encoding: "utf8" })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /device name/)
})

const hasDbusRun = spawnSync("sh", ["-c", "command -v dbus-run-session"]).status === 0
test("the real MPRIS bridge stops on a closed stdin only when told --exit-with-host", { skip: !(hasRealEngine && hasDbusRun) && "needs spotify-engine and dbus-run-session", timeout: 20000 }, (t) => {
  const dir = tmpDir(t)
  // A private bus: nothing shows up among the person's media players.
  // The bridge runs in the background of a shell, so its stdin is /dev/null as under systemd.
  // After two seconds the shell stops a bridge that still runs and answers 124: nothing is left behind.
  const script = '"$0" mpris --soloist-data-dir "$1" $2 & pid=$!; n=0; while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 20 ]; do sleep 0.1; n=$((n + 1)); done; '
    + 'if kill -0 "$pid" 2>/dev/null; then kill "$pid"; wait "$pid"; exit 124; fi; wait "$pid"'
  const run = (flag) => spawnSync("dbus-run-session", ["--", "sh", "-c", script, realEngine, dir, flag], { stdio: ["ignore", "ignore", "ignore"], env: { PATH: process.env.PATH, HOME: dir }, timeout: 10000 })
  assert.equal(run("--exit-with-host").status, 0)
  // The form the unit uses keeps running until it is stopped.
  assert.equal(run("").status, 124)
})

// ----------------------------------------------- bin/omacast-spotify-setup

// An isolated home: its own config, state and data directories, a fake engine
// and a fake systemctl that only writes down what it was asked.
function sandbox(t, opts) {
  const o = opts || {}
  const home = tmpDir(t)
  const bin = path.join(home, "fakebin")
  const calls = path.join(home, "systemctl.calls")
  const engineLog = path.join(home, "engine.calls")
  const stdinFile = path.join(home, "engine.stdin")
  writeExecutable(path.join(bin, "systemctl"), `#!/bin/bash
printf '%s\\n' "$*" >> "${calls}"
if [[ $2 == is-active ]]; then [[ " $FAKE_ACTIVE " == *" \${!#} "* ]]; exit $?; fi
exit 0
`)
  fs.symlinkSync(process.execPath, path.join(bin, "node"))
  const engine = path.join(home, o.engineAt || "opt/spotify-engine")
  if (o.engine !== false) writeExecutable(engine, FAKE_ENGINE)
  const env = Object.assign({
    PATH: bin + ":/usr/bin:/bin", HOME: home,
    XDG_CONFIG_HOME: path.join(home, "config"), XDG_STATE_HOME: path.join(home, "state"), XDG_DATA_HOME: path.join(home, "data"),
    FAKE_ENGINE_RECORD: engineLog, FAKE_ENGINE_STDIN: stdinFile
  }, o.engine === false || o.engineAt ? {} : { OMACAST_SPOTIFY_ENGINE: engine }, o.env || {})
  return {
    home, env, engine, unitDir: path.join(home, "config/systemd/user"),
    run: (args, input) => spawnSync(setupScript, args, { env, input: input === undefined ? "" : input, encoding: "utf8" }),
    calls: () => fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : [],
    engineCalls: () => fs.existsSync(engineLog) ? fs.readFileSync(engineLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [],
    stdin: () => fs.existsSync(stdinFile) ? fs.readFileSync(stdinFile, "utf8") : null
  }
}

test("status is one JSON object with the six facts Settings shows", (t) => {
  const box = sandbox(t)
  const r = box.run(["status"])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), { enginePath: box.engine, soloistInstalled: false, soloistKeyConfigured: false, servicesInstalled: false, soloistActive: false, mprisActive: false })
  assert.deepEqual(box.engineCalls(), [["soloist", "ensure", "--check-only", "--json"]])
  // Asking never starts, stops or enables anything.
  for (const call of box.calls()) assert.match(call, /^--user is-active --quiet omakast-/)

  const ready = sandbox(t, { env: { FAKE_SOLOIST: "1", FAKE_ACTIVE: "omakast-soloist.service omakast-spotify-mpris.service" } })
  assert.equal(ready.run(["install-units"]).status, 0)
  assert.deepEqual(JSON.parse(ready.run(["status"]).stdout), { enginePath: ready.engine, soloistInstalled: true, soloistKeyConfigured: false, servicesInstalled: true, soloistActive: true, mprisActive: true })
})

test("the engine is looked up in OMACAST_SPOTIFY_ENGINE, then ~/.local/bin, then PATH", (t) => {
  const none = sandbox(t, { engine: false })
  const r = none.run(["status"])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).enginePath, "")
  assert.notEqual(none.run(["install-units"]).status, 0)
  assert.equal(fs.existsSync(none.unitDir), false)

  const local = sandbox(t, { engineAt: ".local/bin/spotify-engine" })
  assert.equal(JSON.parse(local.run(["status"]).stdout).enginePath, local.engine)
  const onPath = sandbox(t, { engineAt: "fakebin/spotify-engine" })
  assert.equal(JSON.parse(onPath.run(["status"]).stdout).enginePath, onPath.engine)
  // The variable wins over both, and a path with a quote still makes valid JSON.
  const both = sandbox(t, { engineAt: ".local/bin/spotify-engine" })
  const odd = path.join(both.home, 'my "tools"/spotify-engine')
  writeExecutable(odd, FAKE_ENGINE)
  both.env.OMACAST_SPOTIFY_ENGINE = odd
  assert.equal(JSON.parse(both.run(["status"]).stdout).enginePath, odd)
})

test("install-units writes the two units the model renders, and starts nothing", (t) => {
  const box = sandbox(t)
  const r = box.run(["install-units", "--device-name", "Desk 50%"])
  assert.equal(r.status, 0, r.stderr)
  const want = M.renderSystemdUnits({ enginePath: box.engine, soloistPath: path.join(box.home, "data/spotify-engine/current/soloist"), deviceName: "Desk 50%" })
  for (const name of ["omakast-soloist.service", "omakast-spotify-mpris.service"]) assert.equal(fs.readFileSync(path.join(box.unitDir, name), "utf8"), want[name], name)
  assert.deepEqual(fs.readdirSync(box.unitDir).sort(), ["omakast-soloist.service", "omakast-spotify-mpris.service"])
  assert.deepEqual(box.calls(), ["--user daemon-reload"])
  // The default name, and a name that could add a line to the unit.
  assert.equal(box.run(["install-units"]).status, 0)
  assert.match(fs.readFileSync(path.join(box.unitDir, "omakast-soloist.service"), "utf8"), /--device-name "Omakast" --ws/)
  const bad = box.run(["install-units", "--device-name", "a\nExecStart=/bin/sh"])
  assert.notEqual(bad.status, 0)
  assert.match(fs.readFileSync(path.join(box.unitDir, "omakast-soloist.service"), "utf8"), /--device-name "Omakast" --ws/)
  assert.notEqual(box.run(["install-units", "--device-name", "-x"]).status, 0)
})

test("setup-key hands the key to the engine on stdin and nowhere else", (t) => {
  const box = sandbox(t, { env: { FAKE_SOLOIST: "1" } })
  const key = "sk-test-0123456789-SECRET"
  // An argument is refused before anything runs: a key typed there would show in the process list.
  const asArg = box.run(["setup-key", key], "")
  assert.notEqual(asArg.status, 0)
  assert.deepEqual(box.engineCalls(), [])
  assert.doesNotMatch(asArg.stderr + asArg.stdout, /SECRET/)

  const r = box.run(["setup-key"], key + "\n")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(box.stdin(), key + "\n")
  assert.deepEqual(box.engineCalls(), [["soloist", "ensure", "--check-only", "--json"], ["soloist", "setup-key"]])
  assert.doesNotMatch(r.stdout + r.stderr, /SECRET/)
  assert.equal(JSON.parse(box.run(["status"]).stdout).soloistKeyConfigured, true)
  // Nothing under the sandbox but the engine's own stdin copy holds the key.
  const leaked = spawnSync("grep", ["-rl", "--", "SECRET", box.home], { encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean)
  assert.deepEqual(leaked, [path.join(box.home, "engine.stdin")])

  const failing = sandbox(t, { env: { FAKE_SOLOIST: "1", FAKE_KEY_EXIT: "3", FAKE_KEY_ERR: "error: Soloist refused" } })
  const refused = failing.run(["setup-key"], key)
  assert.equal(refused.status, 3)
  // The engine's own words reach stderr, minus the key should it ever repeat it.
  assert.match(refused.stderr, /error: Soloist refused \[key\]\n$/)
  assert.doesNotMatch(refused.stdout + refused.stderr, /SECRET/)
  assert.equal(JSON.parse(failing.run(["status"]).stdout).soloistKeyConfigured, false)
  assert.notEqual(sandbox(t).run(["setup-key"], "").status, 0)
})

test("#4 setup-key on a fresh setup installs Soloist first, then hands over the key it read once", (t) => {
  const box = sandbox(t)
  const key = "sk-test-0123456789-SECRET"
  const r = box.run(["setup-key"], key + "\n")
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(box.engineCalls(), [["soloist", "ensure", "--check-only", "--json"], ["soloist", "ensure"], ["soloist", "setup-key"]])
  assert.equal(box.stdin(), key + "\n")
  assert.equal(r.stdout, "Soloist API key stored\n")
  assert.doesNotMatch(r.stdout + r.stderr, /SECRET/)
  assert.equal(JSON.parse(box.run(["status"]).stdout).soloistKeyConfigured, true)

  // Soloist cannot be installed: the engine's reason is the last line, and the key goes nowhere.
  const offline = sandbox(t, { env: { FAKE_ENSURE_EXIT: "4", FAKE_ENSURE_ERR: "error: could not download Soloist: network unreachable" } })
  const failed = offline.run(["setup-key"], key + "\n")
  assert.equal(failed.status, 4)
  assert.equal(failed.stderr.trim().split("\n").pop(), "omacast-spotify-setup: could not install Soloist: error: could not download Soloist: network unreachable")
  assert.deepEqual(offline.engineCalls(), [["soloist", "ensure", "--check-only", "--json"], ["soloist", "ensure"]])
  assert.equal(offline.stdin(), null)
  assert.doesNotMatch(failed.stdout + failed.stderr, /SECRET/)
  assert.equal(JSON.parse(offline.run(["status"]).stdout).soloistKeyConfigured, false)
  assert.deepEqual(spawnSync("grep", ["-rl", "--", "SECRET", offline.home], { encoding: "utf8" }).stdout.trim(), "")
})

test("#13 install-units leaves no temporary directory behind when a step fails", (t) => {
  const box = sandbox(t)
  writeExecutable(path.join(box.home, "fakebin/mv"), "#!/bin/bash\nexit 1\n")
  const r = box.run(["install-units"])
  assert.notEqual(r.status, 0)
  assert.deepEqual(fs.readdirSync(box.unitDir), [])
  fs.rmSync(path.join(box.home, "fakebin/mv"))
  assert.equal(box.run(["install-units"]).status, 0)
  assert.deepEqual(fs.readdirSync(box.unitDir).sort(), ["omakast-soloist.service", "omakast-spotify-mpris.service"])
})

test("start, stop and remove-units ask systemctl for exactly the two user units", (t) => {
  const box = sandbox(t)
  const early = box.run(["start"])
  assert.notEqual(early.status, 0)
  assert.match(early.stderr, /install-units/)
  assert.deepEqual(box.calls(), [])
  box.run(["install-units"])
  assert.equal(box.run(["start"]).status, 0)
  assert.equal(box.run(["stop"]).status, 0)
  assert.equal(box.run(["remove-units"]).status, 0)
  assert.deepEqual(box.calls(), [
    "--user daemon-reload",
    "--user start omakast-soloist.service omakast-spotify-mpris.service",
    "--user stop omakast-spotify-mpris.service omakast-soloist.service",
    "--user stop omakast-spotify-mpris.service omakast-soloist.service",
    "--user daemon-reload"
  ])
  assert.deepEqual(fs.readdirSync(box.unitDir), [])
  for (const call of box.calls()) assert.doesNotMatch(call, /enable|--system|--global/)
  assert.notEqual(box.run(["frobnicate"]).status, 0)
  assert.notEqual(box.run([]).status, 0)
})

// --------------------------------------------------------------- wiring

const backendSrc = read("Backend.qml")
const launcherSrc = read("Launcher.qml")
const windowSrc = read("ui/LauncherWindow.qml")
const bridgeSrc = read("custom/Bridge.qml")
const storeSrc = read("custom/CustomStore.qml")
const featuresTabSrc = read("custom/tabs/FeaturesTab.qml")
const hotkeysTabSrc = read("custom/tabs/HotkeysTab.qml")
const serviceSrc = read("custom/spotify/SpotifyService.qml")
const barSrc = read("custom/spotify/SpotifyNowPlayingBar.qml")

const SHORTCUTS = {
  "omacast:spotify": "Omakast Spotify",
  "omacast:spotify-play-pause": "Omakast Spotify Play/Pause",
  "omacast:spotify-next": "Omakast Spotify Next",
  "omacast:spotify-prev": "Omakast Spotify Previous"
}
const COMMANDS = {
  "builtin:spotify": "Spotify",
  "builtin:spotify-play-pause": "Spotify: Play / Pause",
  "builtin:spotify-next": "Spotify: Next Track",
  "builtin:spotify-prev": "Spotify: Previous Track",
  "builtin:spotify-liked": "Spotify: Liked Songs",
  "builtin:spotify-playlists": "Spotify: Playlists",
  "builtin:spotify-devices": "Spotify: Switch Device"
}

// The text of one `Type { … }` block that holds `marker`.
function qmlBlock(source, opener, marker) {
  let at = -1
  for (;;) {
    at = source.indexOf(opener + " {", at + 1)
    assert.ok(at >= 0, opener + " with " + marker)
    let depth = 0, end = at
    for (let i = source.indexOf("{", at); i < source.length; i++) {
      if (source[i] === "{") depth++
      else if (source[i] === "}" && --depth === 0) { end = i + 1; break }
    }
    const block = source.slice(at, end)
    if (block.includes(marker)) return block
  }
}

test("Spotify is off by default and only a true switch turns it on", () => {
  assert.equal(CustomConfig.DEFAULTS.features.spotify, false)
  assert.ok(CustomConfig.FEATURE_KEYS.includes("spotify"))
  assert.deepEqual(CustomConfig.DEFAULTS.spotify, { deviceName: "Omakast", idleTimeoutSec: 300 })
  assert.equal(CustomConfig.normalize(null).features.spotify, false)
  assert.equal(CustomConfig.normalize({ features: {} }).features.spotify, false)
  assert.equal(CustomConfig.normalize({ features: { spotify: "yes" } }).features.spotify, false)
  assert.equal(CustomConfig.normalize({ features: { spotify: true } }).features.spotify, true)
  assert.deepEqual(CustomConfig.normalize(null).spotify, { deviceName: "Omakast", idleTimeoutSec: 300 })
  assert.deepEqual(CustomConfig.normalize({ spotify: { deviceName: "Desk" } }).spotify, { deviceName: "Desk" })
  // The store runs the model's own rules over what the file holds.
  assert.match(storeSrc, /norm\.spotify = SpotifyModel\.normalizeSettings\(norm\.spotify\)/)
  assert.match(storeSrc, /function setSpotify\(patch\)/)
  assert.match(storeSrc, /SpotifyModel\.mergeSettingsPatch\(/)
  assert.deepEqual(plain(M.DEFAULT_SETTINGS), CustomConfig.DEFAULTS.spotify)
})

test("the four global shortcuts are known, titled and bound only while Spotify is on", () => {
  for (const id of Object.keys(SHORTCUTS)) {
    assert.ok(CustomConfig.GLOBAL_SHORTCUT_IDS.includes(id), id)
    assert.equal(CustomConfig.GLOBAL_SHORTCUT_TITLES[id], SHORTCUTS[id])
    assert.equal(CustomConfig.FEATURE_GATED_HOTKEYS[id], "spotify")
    assert.ok(hotkeysTabSrc.includes('id: "' + id + '"'), "HotkeysTab lists " + id)
    const name = id.slice("omacast:".length)
    const shortcut = qmlBlock(launcherSrc, "GlobalShortcut", 'name: "' + name + '"')
    assert.match(shortcut, /onPressed: if \(root\.spotifyOn\(\)\)/, name)
  }
  assert.match(launcherSrc, /function spotifyOn\(\) \{\s*return !!\(customBridge && customBridge\.features && customBridge\.features\.spotify === true\)/)
  assert.equal(CustomConfig.featureGatesHotkeys("spotify"), true)
  const hotkeys = { "omacast:toggle": "SUPER + SPACE", "omacast:spotify": "SUPER + S", "omacast:spotify-play-pause": "SUPER + F8" }
  assert.deepEqual(Object.keys(CustomConfig.hotkeysForFeatures(hotkeys, CustomConfig.normalize(null).features)), ["omacast:toggle"])
  const on = CustomConfig.hotkeysForFeatures(hotkeys, CustomConfig.normalize({ features: { spotify: true } }).features)
  assert.deepEqual(Object.keys(on).sort(), Object.keys(hotkeys).sort())
  const lua = CustomConfig.renderHyprlandLua(on)
  assert.ok(lua.includes('o.bind("SUPER + S", "Omakast Spotify", hl.dsp.global("omacast:spotify"), { submap_universal = true })'), lua)
  assert.ok(lua.includes('hl.dsp.global("omacast:spotify-play-pause")'), lua)
  // The Hotkeys tab hides the rows of a switched-off Spotify.
  assert.match(hotkeysTabSrc, /root\.bridge\.features\.spotify === true/)
})

test("the seven root commands exist, and show only while Spotify is on", () => {
  assert.deepEqual(Object.fromEntries(CustomConfig.SPOTIFY_BUILTINS.map((c) => [c.id, c.title])), COMMANDS)
  const off = CustomConfig.normalize(null).features
  const on = CustomConfig.normalize({ features: { spotify: true } }).features
  for (const def of CustomConfig.SPOTIFY_BUILTINS) {
    const candidate = RootSearch.builtinCandidate(def)
    assert.equal(CustomConfig.isCandidateEnabled(candidate, off), false, def.id)
    assert.equal(CustomConfig.isCandidateEnabled(candidate, on), true, def.id)
    assert.equal(CustomConfig.isCandidateEnabled(candidate, {}), false, def.id + " with no switch at all")
  }
  const run = Object.fromEntries(CustomConfig.SPOTIFY_BUILTINS.map((c) => [c.id, c.run]))
  assert.deepEqual(run["builtin:spotify"], { push: { kind: "spotify", title: "Spotify", route: "home" } })
  assert.deepEqual(run["builtin:spotify-liked"], { push: plain(M.viewFor("liked")) })
  assert.deepEqual(run["builtin:spotify-playlists"], { push: plain(M.viewFor("playlists")) })
  assert.deepEqual(run["builtin:spotify-devices"], { push: plain(M.viewFor("devices")) })
  assert.deepEqual(run["builtin:spotify-play-pause"], { bridgeAction: "spotify-play-pause" })
  assert.deepEqual(run["builtin:spotify-next"], { bridgeAction: "spotify-next" })
  assert.deepEqual(run["builtin:spotify-prev"], { bridgeAction: "spotify-prev" })
  assert.match(backendSrc, /CustomConfig\.SPOTIFY_BUILTINS\.map\(RootSearch\.builtinCandidate\)\) \/\/ \[omakast-seam\]/)
  for (const action of ["spotify-play-pause", "spotify-next", "spotify-prev"]) assert.ok(bridgeSrc.includes('"' + action + '"'), action)
})

test("the backend sends the Spotify view and its rows to the bridge", () => {
  assert.match(backendSrc, /view\.kind === "spotify"\) sections = backend\.customBridge \? backend\.customBridge\.spotifySearch\(query, view\) : \[\] \/\/ \[omakast-seam\]/)
  assert.match(backendSrc, /\["emoji", "windows", "snippets", "downloads", "spotify", /)
  assert.match(backendSrc, /rowId\.indexOf\("spotify:"\) === 0\) return backend\.customBridge \? backend\.customBridge\.spotifyActions\(rowId\) : \[\] \/\/ \[omakast-seam\]/)
  assert.match(backendSrc, /rowId\.indexOf\("spotify:"\) === 0\) return backend\.customBridge \? backend\.customBridge\.spotifyInfo\(rowId\) : \[\] \/\/ \[omakast-seam\]/)
  assert.match(backendSrc, /backend\.customBridge\.spotifyAction\(String\(data\.action \|\| "open"\), String\(data\.id\), !!data\.confirmed\)/)
  // `omacast run builtin:spotify` is refused while the switch is off, as the search already hides it.
  assert.match(backendSrc, /id\.indexOf\("builtin:spotify"\) === 0 && !CustomConfig\.isCandidateEnabled\(candidate, backend\.customFeatures\)\) throw new Error\("Spotify is turned off in Omakast Settings"\) \/\/ \[omakast-seam\]/)
  assert.equal(M.ROW_PREFIX, "spotify:")
  assert.equal(M.VIEW_KIND, "spotify")
})

test("the bridge loads the service only while Spotify is on, and every binding survives a store that is not there yet", () => {
  const loader = qmlBlock(bridgeSrc, "Loader", "spotify/SpotifyService.qml")
  assert.match(loader, /active: !!\(customStore && customStore\.features && customStore\.features\.spotify === true\)/)
  assert.match(loader, /source: spotifyLoader\.active \? Qt\.resolvedUrl\("spotify\/SpotifyService\.qml"\) : ""/)
  // Nothing of Spotify is compiled into the bridge: no type import, no D-Bus watcher, no process.
  assert.doesNotMatch(bridgeSrc, /import "spotify"|Quickshell\.Services\.Mpris|SpotifyService \{/)
  assert.match(bridgeSrc, /readonly property var spotify: spotifyLoader\.item/)
  // Every read of the store's Spotify state is guarded against a null store or a missing key.
  const reads = bridgeSrc.split("\n").filter((line) => /customStore\.(features\.spotify|spotify)\b/.test(line))
  assert.ok(reads.length >= 3, "expected the bridge to read the Spotify switch and settings")
  for (const line of reads) {
    if (/customStore\.features\.spotify/.test(line)) assert.match(line, /customStore && customStore\.features && customStore\.features\.spotify === true/, line)
    if (/customStore\.spotify\b/.test(line)) assert.match(line, /\(customStore && customStore\.spotify\) \? customStore\.spotify : SpotifyModel\.DEFAULT_SETTINGS/, line)
  }
  // Every use of the service inside the bridge first checks that it is loaded.
  const body = bridgeSrc.split("\n").filter((line) => /\bbridge\.spotify\.[a-zA-Z]/.test(line))
  assert.ok(body.length > 0)
  for (const line of body) assert.match(line, /bridge\.spotify (&&|\?)|!bridge\.spotify\b|var \w+ = bridge\.spotify\b/, line.trim())
})

test("the session process keeps its stdin open and is built by the model", () => {
  const session = qmlBlock(serviceSrc, "Process", "id: sessionProc")
  assert.match(session, /stdinEnabled: true/)
  assert.match(serviceSrc, /sessionProc\.command = SpotifyModel\.sessionArgv\(service\.enginePath, service\.settings\)/)
  assert.match(read("custom/spotify/SpotifyModel.js"), /"session", "--idle-timeout", String\(\w+\.idleTimeoutSec\), "--device-name", \w+\.deviceName/)
  // Started by a request only: nothing sets it running at load.
  assert.doesNotMatch(session, /running: true/)
  assert.match(serviceSrc, /SpotifyModel\.sessionRequest\(/)
  assert.match(serviceSrc, /SpotifyModel\.sessionReceive\(/)
  assert.match(serviceSrc, /SpotifyModel\.sessionExpire\(/)
  assert.match(serviceSrc, /SpotifyModel\.sessionClose\(/)
  for (const fn of ["playPause", "next", "previous", "seek", "search", "loadRoute", "playRow", "queueRow", "toggleLike", "transferDevice", "probe", "status", "startLogin", "openPairingUrl", "setupSoloistKey"])
    assert.match(serviceSrc, new RegExp("\\n  function " + fn + "\\("), fn)
  assert.match(serviceSrc, /property string pairingUrl/)
  assert.match(serviceSrc, /property string pairingCode/)
})

test("playback state comes from Quickshell's MPRIS service, never from a WebSocket", () => {
  assert.match(serviceSrc, /^import Quickshell\.Services\.Mpris$/m)
  assert.match(serviceSrc, /SpotifyModel\.isSoloistPlayer\(/)
  for (const prop of ["trackTitle", "trackArtist", "trackAlbum", "trackArtUrl", "position", "length", "isPlaying", "togglePlaying", "next", "previous"])
    assert.match(serviceSrc, new RegExp("player\\." + prop + "\\b"), prop)
  const qmlFiles = ["custom/spotify/SpotifyService.qml", "custom/spotify/SpotifyNowPlayingBar.qml", "custom/Bridge.qml", "custom/CustomStore.qml", "custom/tabs/FeaturesTab.qml",
    "custom/tabs/HotkeysTab.qml", "Backend.qml", "Launcher.qml", "ui/LauncherWindow.qml"]
  for (const file of qmlFiles) assert.doesNotMatch(read(file), /WebSocket|QtWebSockets|\bws:\/\/|wss:\/\//i, file)
  // The position only ticks while the Spotify view is on screen and something plays.
  const ticker = qmlBlock(serviceSrc, "Timer", "id: positionTicker")
  assert.match(ticker, /running: service\.viewOpen && service\.playing/)
})

test("the Soloist key reaches its process through stdin, and no secret is ever an argument", () => {
  const keyProc = qmlBlock(serviceSrc, "Process", "id: keyProc")
  assert.match(keyProc, /command: \[service\.setupPath, "setup-key"\]/)
  assert.match(keyProc, /stdinEnabled: true/)
  assert.match(keyProc, /write\(keyProc\.pendingKey \+ "\\n"\)\s*\n\s*keyProc\.pendingKey = ""/)
  // No command line in the service or the bridge is built from the key, a token or the pairing code.
  for (const [name, src] of [["service", serviceSrc], ["bridge", bridgeSrc], ["features tab", featuresTabSrc]]) {
    for (const line of src.split("\n")) {
      if (!/command\s*[:=]|execDetached|execArgv/.test(line)) continue
      assert.doesNotMatch(line.replace('"setup-key"', ""), /pendingKey|apiKey|\bkey\b|token|pairingCode|keyField/i, name + ": " + line.trim())
    }
  }
  assert.doesNotMatch(serviceSrc, /"token"/)
  // Settings hands the typed key straight to the service and empties the field in the same breath.
  assert.match(featuresTabSrc, /root\.spotify\.setupSoloistKey\(spotifyKeyField\.text\)\s*\n\s*spotifyKeyField\.text = ""/)
  assert.match(featuresTabSrc, /id: spotifyKeyField[\s\S]{0,200}echoMode: TextInput\.Password/)
  // The key is never part of what Settings saves.
  assert.throws(() => M.mergeSettingsPatch(null, { soloistKey: "x" }))
})

test("the launcher shows the Spotify view with its bar, placeholder and two shortcuts", () => {
  assert.match(windowSrc, /readonly property bool spotifyView: window\.view\.kind === "spotify" \/\/ \[omakast-seam\]/)
  assert.ok(windowSrc.includes('window.spotifyView ? "Search Spotify tracks, albums, playlists\u2026" // [omakast-seam]'))
  const loader = qmlBlock(windowSrc, "Loader", "SpotifyNowPlayingBar.qml")
  assert.match(loader, /\/\/ \[omakast-seam\]/)
  assert.match(loader, /active: window\.spotifyView && !!window\.spotifyService/)
  assert.match(windowSrc, /window\.performIfOffered\(\["favorite-add", "favorite-remove", "spotify-like", "spotify-unlike"\]\)/)
  assert.match(windowSrc, /enter && ctrl && !shift && window\.spotifyView && window\.performIfOffered\(\["spotify-queue"\], 1\)/)
  assert.match(windowSrc, /method !== "spotify\.stateChanged"/)
  assert.match(launcherSrc, /root\.toggleView\("builtin:spotify", "spotify"\)/)
})

test("the Now Playing bar takes every colour from the theme", () => {
  assert.doesNotMatch(barSrc, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(barSrc, /Qt\.rgba\(|Qt\.hsla\(|Qt\.color\(/)
  for (const m of barSrc.matchAll(/\bcolor: ("[^"]*")/g)) assert.equal(m[1], '"transparent"')
  assert.match(barSrc, /bar\.look\.(foreground|accent)/)
  assert.match(barSrc, /Style\./)
  assert.match(barSrc, /radius: bar\.launcher\.r\(6\)/)
  for (const fn of ["playPause", "next", "previous"]) assert.match(barSrc, new RegExp("bar\\.service\\." + fn + "\\(\\)"), fn)
  assert.match(barSrc, /SpotifyModel\.bannerFor\(/)
  // Pairing: an accent link glyph, and the code in its own accent pill.
  assert.match(barSrc, /readonly property bool pairing: bar\.service\.pairingCode\.length > 0/)
  assert.match(barSrc, /text: bar\.pairing \? "\\uf0c1" : /)
  assert.match(barSrc, /color: bar\.pairing \? bar\.look\.accent : /)
  const pill = qmlBlock(barSrc, "Rectangle", "id: codePill")
  assert.match(pill, /visible: bar\.pairing/)
  assert.match(pill, /color: Util\.alpha\(bar\.look\.accent, 0\.18\)/)
  assert.match(pill, /radius: bar\.launcher\.r\(6\)/)
  assert.match(pill, /text: bar\.service\.pairingCode\n\s*color: bar\.look\.accent\n\s*font\.family: Style\.font\.family\n\s*font\.bold: true/)
  // The list row above already spells the pairing banners out: the bar does not repeat it.
  assert.doesNotMatch(barSrc, /text: bar\.banner \? bar\.banner\.title/)
  assert.match(barSrc, /readonly property bool compact: !!bar\.banner && \(bar\.banner\.kind === "pairing" \|\| bar\.banner\.kind === "pair"\)/)
  assert.match(barSrc, /textFormat: Text\.PlainText/)
  assert.doesNotMatch(barSrc, /textFormat: Text\.(RichText|StyledText|MarkdownText|AutoText)/)
})

test("Settings has the Spotify row under Audio & Capture, off unless switched on", () => {
  const card = qmlBlock(featuresTabSrc, "Components.SectionCard", 'title: "Audio & Capture"')
  const row = qmlBlock(card, "Components.FeatureRow", 'title: "Spotify"')
  assert.match(row, /checked: root\.features\.spotify === true/)
  assert.match(row, /onToggled: function\(enabled\) \{ root\.saveFeature\("spotify", enabled\) \}/)
  assert.match(row, /hotkeyId: "omacast:spotify"/)
  for (const label of ["Device Name", "Companion", "Spotify Account", "Soloist API Key", "Services", "Pair Spotify Account", "Sign Out", "Save Key", "Install Services", "Start", "Stop"])
    assert.ok(row.includes('"' + label + '"'), label)
  assert.match(row, /Components\.FormField/)
  // The pairing code stands out next to its button, not in the dim subtitle.
  const account = qmlBlock(row, "Components.SettingRow", 'title: "Spotify Account"')
  const badge = qmlBlock(account, "Components.Badge", "pairingCode")
  assert.match(badge, /tone: "accent"/)
  assert.match(badge, /mono: true/)
  assert.match(badge, /visible: !!root\.spotify && root\.spotify\.pairingCode\.length > 0/)
  assert.ok(account.indexOf("Components.Badge {") < account.indexOf('text: "Open Pairing Page"'))
  assert.doesNotMatch(featuresTabSrc, /"Enter " \+ root\.spotify\.pairingCode/)
  assert.match(featuresTabSrc, /servicesState === "degraded" \? "Soloist is running, but the MPRIS bridge is stopped"/)
  assert.match(featuresTabSrc, /readonly property var spotify: \(bridge && bridge\.spotify\) \? bridge\.spotify : null/)
  assert.match(bridgeSrc, /setSpotify: function\(data\) \{ return bridge\.setSpotify\(data\) \}/)
})

// ------------------------------------------------- Neon Review D regressions

// `function name(args) { … }` or `onX: function(args) { … }` of a QML file, as a JS function expression.
function qmlFunction(source, pattern, anchor) {
  const from = anchor ? source.indexOf(anchor) : 0
  assert.ok(from >= 0, anchor)
  const m = new RegExp("\\n( *)" + pattern + "\\(([^)]*)\\) \\{").exec(source.slice(from))
  assert.ok(m, pattern)
  const open = from + m.index + m[0].length
  const line = source.slice(open, source.indexOf("\n", open))
  const body = line.trim().endsWith("}") ? line.slice(0, line.lastIndexOf("}")) : source.slice(open, source.indexOf("\n" + m[1] + "}", open))
  return "(function(" + m[2] + ") {" + body + "\n})"
}

const SERVICE_FUNCTIONS = ["_touch", "_request", "_pump", "_start", "_flush", "_receive", "_deliver", "_sessionLeft", "_sessionEnded", "_fail", "probe", "_probed",
  "_arm", "_spawnFailed", "_setup", "_setupDone", "startServices", "setupSoloistKey", "status", "refreshDevices", "reload", "logout", "_forget"]

// SpotifyService.qml's own functions and handlers, run against the real model
// with plain objects standing in for its processes and timers.
function serviceHarness() {
  const notes = []
  const proc = () => ({ running: false, command: null, stdinEnabled: false, pendingKey: "", outText: "", errText: "", code: 0, exited: false, outDone: false, errDone: false, finished: true })
  const timer = () => ({ running: false, restart() { this.running = true }, stop() { this.running = false } })
  const service = {
    st: M.createState(), revision: 0, settings: M.DEFAULT_SETTINGS, setupPath: "/x/omacast-spotify-setup", pendingCount: 0,
    _session: M.createSession(), _outbox: [], _started: false, _ending: false, _endId: 0, _endQueued: 0, _loginId: 0, _searchId: 0, _probedAt: 0,
    _view: { route: "home", query: "" }, _sections: [],
    notify: (style, title) => notes.push([style, title]),
    get probeData() { return service.st.probe },
    get enginePath() { return service.st.probe ? String(service.st.probe.enginePath || "") : "" }
  }
  const sessionProc = Object.assign(proc(), { written: [], write(line) { this.written.push(line) } })
  const context = vm.createContext({ service, SpotifyModel: M, sessionProc, probeProc: proc(), setupProc: proc(), keyProc: proc(),
    sessionEndTimer: timer(), changedTimer: timer(), searchDebounce: timer(), Date, String, Number })
  for (const name of SERVICE_FUNCTIONS) {
    if (new RegExp("\\n  function " + name + "\\(").test(serviceSrc)) service[name] = vm.runInContext(qmlFunction(serviceSrc, "function " + name), context)
  }
  const fn = (args, body) => vm.runInContext("(function(" + args + ") {" + body + "\n})", context)
  // One process of the service: its tryFinish and its four handlers, each callable like the signal it answers.
  const wire = (id) => {
    const block = qmlBlock(serviceSrc, "Process", "id: " + id)
    const part = (re) => { const m = re.exec(block); assert.ok(m, id + ": " + re); return m[1] }
    const p = context[id]
    p.tryFinish = vm.runInContext(qmlFunction(block, "function tryFinish"), context)
    return {
      p,
      out: fn("text", part(/\n\s*stdout: StdioCollector \{ onStreamFinished: \{(.*)\} \}\n/)),
      err: fn("text", part(/\n\s*stderr: StdioCollector \{ onStreamFinished: \{(.*)\} \}\n/)),
      exit: fn("exitCode", part(/\n\s*onExited: function\(exitCode\) \{(.*)\}\n/)),
      runningChanged: fn("", part(/\n\s*onRunningChanged: (.*)\n/))
    }
  }
  const session = {
    // What Quickshell does once the engine is up, and once it is gone.
    started: () => service._flush(),
    left: fn("", /\n\s*onRunningChanged: (.*)\n/.exec(qmlBlock(serviceSrc, "Process", "id: sessionProc"))[1]),
    tick: () => { const m = /\n\s*onTriggered: (.*)\n/.exec(qmlBlock(serviceSrc, "Timer", "id: sessionEndTimer")); context.sessionEndTimer.running = false; fn("", m[1])() },
    sent: () => sessionProc.written.map((line) => JSON.parse(line)),
    answer: (id, status, data, error) => service._receive(JSON.stringify({ type: "response", id, status, data: data === undefined ? null : data, error: error || "" }))
  }
  const withEngine = () => { service.st.probe = { enginePath: "/x/spotify-engine", soloistInstalled: true, soloistKeyConfigured: true, servicesInstalled: true, soloistActive: true, mprisActive: true } }
  return { service, notes, context, sessionProc, wire, session, withEngine, pending: () => Object.keys(service._session.pending).map((id) => service._session.pending[id].kind) }
}

test("#5a a setup run reports once, after its exit code and both stream ends, in whatever order they come", () => {
  const orders = [["out", "err", "exit"], ["out", "exit", "err"], ["err", "out", "exit"], ["err", "exit", "out"], ["exit", "out", "err"], ["exit", "err", "out"]]
  for (const order of orders) {
    const h = serviceHarness()
    const setup = h.wire("setupProc")
    assert.equal(h.service.startServices(), true)
    assert.deepEqual(plain(setup.p.command), ["/x/omacast-spotify-setup", "start"])
    assert.equal(h.service.startServices(), false, "one run at a time")
    const fire = { out: () => setup.out(""), err: () => setup.err("omacast-spotify-setup: the units are not installed: run install-units first\n"), exit: () => { setup.p.running = false; setup.exit(1) } }
    order.forEach((step, i) => {
      assert.deepEqual(h.notes, [], order + " before " + step)
      fire[step]()
      if (i < 2) assert.equal(h.context.probeProc.running, false, order + ": no probe before the run is over")
    })
    assert.deepEqual(h.notes, [["failure", "the units are not installed: run install-units first"]], String(order))
    assert.equal(h.context.probeProc.running, true)
    setup.runningChanged()
    assert.equal(h.notes.length, 1, "the running flag going down adds nothing")
    // The same process object runs again and reports again.
    assert.equal(h.service.startServices(), true)
    order.forEach((step) => (step === "exit" ? (setup.p.running = false, setup.exit(0)) : step === "err" ? setup.err("") : setup.out("")))
    assert.deepEqual(h.notes[1], ["success", "Spotify services updated"], String(order))
  }
})

test("#4 #5a the key run waits for its stderr and says what the setup script said", () => {
  const h = serviceHarness()
  const key = h.wire("keyProc")
  assert.equal(h.service.setupSoloistKey(" sk-test-SECRET \n"), true)
  assert.equal(key.p.pendingKey, "sk-test-SECRET")
  key.p.running = false
  key.exit(4)
  key.out("")
  assert.deepEqual(h.notes, [], "the exit code alone says nothing yet")
  key.err("error: could not download Soloist: network unreachable\nomacast-spotify-setup: could not install Soloist: error: could not download Soloist: network unreachable\n")
  assert.deepEqual(h.notes, [["failure", "could not install Soloist: error: could not download Soloist: network unreachable"]])
  assert.equal(h.context.probeProc.running, true)

  const ok = serviceHarness()
  const saved = ok.wire("keyProc")
  ok.service.setupSoloistKey("sk-test-SECRET")
  saved.err("")
  saved.out("Soloist API key stored\n")
  assert.deepEqual(ok.notes, [])
  saved.p.running = false
  saved.exit(0)
  assert.deepEqual(ok.notes, [["success", "Soloist API key saved"]])

  // No stderr at all still fails with words, and a script that cannot start is not silence.
  const mute = serviceHarness()
  const silent = mute.wire("keyProc")
  mute.service.setupSoloistKey("sk-test-SECRET")
  silent.err(""); silent.out(""); silent.p.running = false; silent.exit(1)
  assert.deepEqual(mute.notes, [["failure", "Soloist did not take the key"]])
  const gone = serviceHarness()
  const unstarted = gone.wire("keyProc")
  gone.service.setupSoloistKey("sk-test-SECRET")
  unstarted.p.running = false
  unstarted.runningChanged()
  assert.equal(unstarted.p.pendingKey, "")
  assert.deepEqual(gone.notes, [["failure", "Soloist did not take the key"]])
  assert.equal(M.setupError("a\nomacast-spotify-setup: b \n\n", "f"), "b")
  assert.equal(M.setupError("x\u0007y\u001b[31m", "f"), "x y [31m")
  assert.equal(M.setupError("", "f"), "f")
  assert.equal(M.setupError("z".repeat(500), "f").length, 160)
})

test("#5b the engine's last answer is read before what waited on it fails", () => {
  const h = serviceHarness()
  h.withEngine()
  h.service.st.loggedIn = true
  assert.equal(h.service.logout(), true)
  h.service.refreshDevices()
  assert.equal(h.sessionProc.running, true)
  h.session.started()
  assert.deepEqual(h.session.sent().map((r) => r.command), ["logout", "request"])
  // The engine answers the sign-out and exits; Quickshell reports the exit first.
  h.sessionProc.running = false
  h.session.left()
  assert.deepEqual(h.notes, [], "nothing fails the moment the process is gone")
  h.session.answer(1, 200, {})
  assert.deepEqual(h.notes, [["success", "Signed out of Spotify"]])
  assert.equal(h.service.st.loggedIn, false)
  // Asked while the old session drains: it belongs to the next process and does not fail with the old one.
  let status = null
  h.service._request("status", null, (m) => { status = m })
  assert.equal(h.sessionProc.running, false)
  h.session.tick()
  assert.equal(status, null)
  assert.deepEqual(h.pending(), ["status"], "the unanswered device request failed once; the new one waits")
  assert.equal(h.sessionProc.running, true)
  h.session.started()
  assert.deepEqual(h.session.sent().map((r) => r.id), [1, 2, 3])
  h.session.answer(3, 200, { logged_in: false })
  assert.equal(status.ok, true)
  assert.deepEqual(h.notes, [["success", "Signed out of Spotify"]])
  assert.match(qmlBlock(serviceSrc, "Timer", "id: sessionEndTimer"), /interval: 15\n/)

  // An engine that leaves without a word still fails what waited, once.
  const quiet = serviceHarness()
  quiet.withEngine()
  let lost = null
  quiet.service._request("devices", null, (m) => { lost = m })
  quiet.session.started()
  quiet.sessionProc.running = false
  quiet.session.left()
  assert.equal(lost, null)
  quiet.session.tick()
  assert.equal(lost.errorKind, "unreachable")
  assert.equal(quiet.service.pendingCount, 0)
  assert.equal(quiet.sessionProc.running, false, "nothing restarts a process for requests that died with it")
})

test("#7 Try Again on Home asks the setup and the account again", () => {
  const h = serviceHarness()
  h.withEngine()
  h.service.st.loggedIn = true
  M.applyAuth(h.service.st, M.parseLine('{"type":"response","id":9,"status":503,"data":null,"error":"503 Service Unavailable: Could not connect to Spotify"}'))
  assert.equal(M.bannerFor(h.service.st).actionId, "spotify-retry")
  h.service.reload()
  assert.equal(h.service.st.errorKind, "")
  assert.equal(h.context.probeProc.running, true, "the setup is probed again")
  assert.deepEqual(h.pending(), ["status"])
  h.session.started()
  h.session.answer(1, 200, { logged_in: true })
  assert.deepEqual(h.pending(), ["devices"], "and the device list follows the login")

  // An unknown login is reason enough; a healthy view only drops its list.
  const unknown = serviceHarness()
  unknown.withEngine()
  unknown.service.reload()
  assert.deepEqual(unknown.pending(), ["status"])
  const fine = serviceHarness()
  fine.withEngine()
  fine.service.st.loggedIn = true
  fine.service.st.routes.liked = { rows: [] }
  fine.service._view = { route: "liked", query: "" }
  fine.service.reload()
  assert.deepEqual(fine.pending(), [])
  assert.equal(fine.context.probeProc.running, false)
  assert.equal(fine.service.st.routes.liked, undefined)
})

test("#8 a missing spotify-engine fails what is queued at once, as engine-missing", () => {
  const s = M.createSession()
  M.sessionRequest(s, "status", null, null, 0)
  assert.deepEqual(plain(M.sessionClose(s, "engine-missing").map((m) => [m.id, m.status, m.errorKind, m.error])), [[1, 503, "engine-missing", "spotify-engine not found"]])
  const state = M.createState()
  assert.equal(M.applyProbe(state, '{"enginePath":"","soloistInstalled":false}'), false)
  assert.equal(state.errorKind, "engine-missing")
  assert.equal(state.errorText, "spotify-engine not found")
  assert.equal(M.applyProbe(state, '{"enginePath":"/x/spotify-engine"}'), true)
  assert.equal(state.errorKind, "")
  for (const junk of ["", "not json", "[]", "null"]) {
    const st = M.createState()
    assert.equal(M.applyProbe(st, junk), false, junk)
    assert.deepEqual(plain(st.probe), { enginePath: "", soloistInstalled: false, soloistKeyConfigured: false, servicesInstalled: false, soloistActive: false, mprisActive: false })
  }
  // Finding the engine again does not wipe another error.
  const offline = signedIn()
  offline.errorKind = "unreachable"
  M.applyProbe(offline, '{"enginePath":"/x/spotify-engine"}')
  assert.equal(offline.errorKind, "unreachable")

  // The first request starts the probe and waits for it; the probe's answer fails it.
  const h = serviceHarness()
  const probe = h.wire("probeProc")
  let answer = null
  h.service._request("status", null, (m) => { answer = m })
  assert.equal(probe.p.running, true)
  assert.deepEqual(plain(qmlBlock(serviceSrc, "Process", "id: probeProc").match(/command: \[service\.setupPath, "status"\]/)), ['command: [service.setupPath, "status"]'])
  probe.err("")
  probe.out('{"enginePath":"","soloistInstalled":false,"soloistKeyConfigured":false,"servicesInstalled":false,"soloistActive":false,"mprisActive":false}\n')
  assert.equal(answer, null, "the stream end alone is not the end of the run")
  probe.p.running = false
  probe.exit(0)
  assert.equal(answer.errorKind, "engine-missing")
  assert.equal(h.service.st.errorKind, "engine-missing")
  assert.equal(h.service.pendingCount, 0)
  assert.equal(h.sessionProc.running, false)
  // With the probe in hand the next request fails at once too, and never as "unreachable".
  let next = null
  h.service._request("devices", null, (m) => { next = m })
  assert.equal(next.errorKind, "engine-missing")
  assert.equal(M.bannerFor(h.service.st).kind, "engine")

  // The setup script itself cannot run: no exit code, no stream end, only the running flag going down.
  const broken = serviceHarness()
  const dead = broken.wire("probeProc")
  let failed = null
  broken.service._request("status", null, (m) => { failed = m })
  dead.p.running = false
  dead.runningChanged()
  assert.equal(failed.errorKind, "engine-missing")
  assert.equal(broken.service.pendingCount, 0)
  // A status that fails counts the same, whatever it printed.
  const failing = serviceHarness()
  const bad = failing.wire("probeProc")
  let refused = null
  failing.service._request("status", null, (m) => { refused = m })
  bad.out('{"enginePath":"/x/spotify-engine"}'); bad.err("boom"); bad.p.running = false; bad.exit(2)
  assert.equal(refused.errorKind, "engine-missing")

  // A retry waits for the new probe and does not fail on the old one.
  const back = serviceHarness()
  const again = back.wire("probeProc")
  M.applyProbe(back.service.st, "")
  back.service.reload()
  assert.equal(again.p.running, true)
  assert.deepEqual(back.pending(), ["status"])
  again.out('{"enginePath":"/x/spotify-engine"}'); again.err(""); again.p.running = false; again.exit(0)
  assert.equal(back.sessionProc.running, true)
  assert.equal(back.service.st.errorKind, "")
})

test("#14 the player binding survives an MPRIS service that has no list yet", () => {
  const block = qmlBlock(serviceSrc, "readonly property var player:", "Mpris.players")
  const pick = (Mpris) => vm.runInNewContext("(function() " + block.slice(block.indexOf("{")) + ")()", { Mpris, SpotifyModel: M })
  assert.equal(pick({ players: null }), null)
  assert.equal(pick({}), null)
  assert.equal(pick({ players: {} }), null)
  const soloist = { dbusName: "org.mpris.MediaPlayer2.SpotifyEngine.instance7" }
  assert.equal(pick({ players: { values: [{ dbusName: "org.mpris.MediaPlayer2.firefox" }, soloist] } }), soloist)
})

test("#6 a Spotify toast shows in Settings when the launcher is closed", () => {
  const run = (bridge) => {
    const seen = []
    if (bridge.launcher) Object.assign(bridge.launcher, { showToast: (style, title) => seen.push(["launcher", style, title]), hud: (title) => seen.push(["hud", title]) })
    bridge.showToast = (style, title) => seen.push(["settings", style, title])
    vm.runInNewContext(qmlFunction(bridgeSrc, "function onNotify", "target: spotifyLoader.item"), { bridge })("failure", "Soloist did not take the key")
    return seen
  }
  assert.deepEqual(run({ settingsOpen: true, launcher: { shown: false } }), [["settings", "failure", "Soloist did not take the key"]])
  assert.deepEqual(run({ settingsOpen: true, launcher: null }), [["settings", "failure", "Soloist did not take the key"]])
  assert.deepEqual(run({ settingsOpen: true, launcher: { shown: true } }), [["launcher", "failure", "Soloist did not take the key"]])
  assert.deepEqual(run({ settingsOpen: false, launcher: { shown: false } }), [["hud", "Soloist did not take the key"]])
  assert.deepEqual(run({ settingsOpen: false, launcher: null }), [])
  // Settings draws the bridge's toast.
  assert.match(read("custom/SettingsWindow.qml"), /text: root\.bridge \? root\.bridge\.toastMessage : ""/)
})

test("#3 the bridge offers Cancel Active Downloads on a running job and sends it to the download service", () => {
  const calls = []
  const jobs = [{ id: "j1", status: "running", url: "https://example.com/a" }, { id: "j2", status: "done", url: "https://example.com/b", outputPath: "/tmp/b" }]
  const bridge = {
    _findDownloadJob: (id) => jobs.find((j) => "dl:" + j.id === id) || null, _findDownloadQueueItem: () => null,
    runDownloadCommand: (action, source) => { calls.push([action, source]); return { close: true } }
  }
  const context = vm.createContext({ bridge, String })
  const actions = vm.runInContext(qmlFunction(bridgeSrc, "function downloadsActions"), context)
  const act = vm.runInContext(qmlFunction(bridgeSrc, "function downloadsAction"), context)
  assert.deepEqual(plain(actions("dl:j1")).filter((a) => a.id === "cancel-active"), [{ id: "cancel-active", title: "Cancel Active Downloads", destructive: true }])
  assert.deepEqual(plain(actions("dl:j2")).filter((a) => a.id === "cancel-active"), [])
  assert.deepEqual(plain(act("cancel-active", "dl:j1")), { close: true })
  assert.deepEqual(plain(act("download:cancel-active", "")), { close: true })
  assert.deepEqual(calls, [["cancel-active", ""], ["cancel-active", ""]])
})
