import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.Mpris
import "SpotifyModel.js" as SpotifyModel

// The one owner of I/O for the embedded Spotify view. custom/Bridge.qml loads
// this file only while the Spotify feature is on. Loaded, it still starts
// nothing: `spotify-engine session` runs when the view or a command asks and
// leaves by itself after its idle timeout. Playback state and transport come
// from the Soloist player's MPRIS name on the session bus.
Item {
  id: service

  property var settings: SpotifyModel.DEFAULT_SETTINGS
  // The launcher's Spotify view is on screen.
  property bool viewOpen: false

  readonly property string setupPath: decodeURIComponent(Qt.resolvedUrl("../../bin/omacast-spotify-setup").toString().replace(/^file:\/\//, ""))

  // SpotifyModel.createState(), changed in place; `revision` moves after each change.
  property var st: SpotifyModel.createState()
  property int revision: 0
  readonly property var probeData: { service.revision; return service.st.probe }
  readonly property string enginePath: service.probeData ? String(service.probeData.enginePath || "") : ""
  readonly property var loggedIn: { service.revision; return service.st.loggedIn }
  readonly property string pairingUrl: { service.revision; return service.st.pairing ? service.st.pairing.url : "" }
  readonly property string pairingCode: { service.revision; return service.st.pairing ? service.st.pairing.code : "" }
  readonly property string typeFilter: { service.revision; return service.st.filter }
  readonly property string statusText: { service.revision; return SpotifyModel.statusLine(service.st) }
  readonly property string servicesState: SpotifyModel.servicesState(service.probeData)
  readonly property bool servicesUp: !!(service.probeData && (service.probeData.soloistActive || service.probeData.mprisActive))
  readonly property string activeDevice: { service.revision; return SpotifyModel.activeDeviceName(service.st) }
  // Requests waiting for the engine's answer.
  property int pendingCount: 0
  readonly property bool sessionRunning: sessionProc.running
  readonly property bool setupRunning: !setupProc.finished || !keyProc.finished

  // The Soloist player, as `spotify-engine mpris` publishes it; null while it is not running.
  readonly property var player: {
    var players = (Mpris.players ? Mpris.players.values : []) || []
    for (var i = 0; i < players.length; i++) {
      if (SpotifyModel.isSoloistPlayer(players[i].dbusName)) return players[i]
    }
    return null
  }
  readonly property bool playerAvailable: service.player !== null
  readonly property bool playing: !!(service.player && service.player.isPlaying)
  readonly property string trackTitle: service.player ? String(service.player.trackTitle || "") : ""
  readonly property string trackArtist: service.player ? String(service.player.trackArtist || "") : ""
  readonly property string trackAlbum: service.player ? String(service.player.trackAlbum || "") : ""
  readonly property string artUrl: service.player ? SpotifyModel.safeArtUrl(String(service.player.trackArtUrl || "")) : ""
  readonly property real lengthMs: service.player ? Math.max(0, service.player.length * 1000) : 0
  readonly property real positionMs: service.player ? Math.max(0, service.player.position * 1000) : 0
  readonly property var nowPlaying: service.trackTitle ? ({ title: service.trackTitle, artist: service.trackArtist, album: service.trackAlbum, playing: service.playing }) : null

  // The list or the bar has something new to show.
  signal changed()
  signal notify(string style, string title)

  property var _session: SpotifyModel.createSession()
  property var _outbox: []
  property bool _started: false
  // The engine just left and its last answer may still be on its way: ids
  // below _endId and the first _endQueued lines of _outbox were for it.
  property bool _ending: false
  property int _endId: 0
  property int _endQueued: 0
  property int _loginId: 0
  property int _searchId: 0
  property double _probedAt: 0
  // What the launcher last asked for: its route, query and the rows it got.
  property var _view: ({ route: "home", query: "" })
  property var _sections: []

  onTrackTitleChanged: if (service.viewOpen) service._touch()
  onPlayingChanged: if (service.viewOpen) service._touch()
  onViewOpenChanged: {
    if (!service.viewOpen) return
    if (Date.now() - service._probedAt > 10000) service.probe()
    if (service.st.loggedIn === null) service.status()
    else if (service.st.loggedIn) service.refreshDevices()
  }

  function _touch() {
    service.revision++
    changedTimer.restart()
  }

  // ------------------------------------------------------------- session

  function _request(kind, args, callback) {
    var sent
    try {
      sent = SpotifyModel.sessionRequest(service._session, kind, args, callback, Date.now(), 0)
    } catch (e) {
      service.notify("failure", String(e && e.message ? e.message : e))
      return 0
    }
    service.pendingCount = service._session.count
    service._outbox.push(sent.line)
    service._pump()
    return sent.id
  }

  // Sends what is queued, starting the engine first when it is not running.
  function _pump() {
    if (sessionProc.running) {
      if (service._started) service._flush()
      return
    }
    // sessionEndTimer pumps again once the process that left has had its last word.
    if (service._ending) return
    if (service.enginePath) service._start()
    // A probe on its way decides; _probed pumps or fails what waits.
    else if (!probeProc.finished) return
    else if (service.probeData) service._sessionEnded("engine-missing")
    else service.probe()
  }

  function _start() {
    if (sessionProc.running) return
    service._started = false
    sessionProc.command = SpotifyModel.sessionArgv(service.enginePath, service.settings)
    sessionProc.running = true
  }

  function _flush() {
    service._started = true
    var lines = service._outbox
    service._outbox = []
    for (var i = 0; i < lines.length; i++) sessionProc.write(lines[i])
  }

  function _receive(line) {
    var message = SpotifyModel.sessionReceive(service._session, line)
    service.pendingCount = service._session.count
    if (!message || message.kind === "invalid" || message.orphan) return
    service._deliver(message)
  }

  function _deliver(message) {
    SpotifyModel.applyAuth(service.st, message)
    if (message.cb) message.cb(message)
    service._touch()
  }

  // The engine left: on its idle timeout, after a sign-out, or because it
  // could not start. Its last answer (the 200 of a sign-out) may still be in
  // the pipe, so what waited on it fails one tick later, in sessionEndTimer.
  function _sessionLeft() {
    service._started = false
    service._ending = true
    service._endId = service._session.nextId
    service._endQueued = service._outbox.length
    sessionEndTimer.restart()
  }

  // Whatever still waited fails once: all of it, or with `left` only what was
  // asked of the process that left. Requests made since start a new process.
  function _sessionEnded(errorKind, left) {
    sessionEndTimer.stop()
    service._started = false
    service._ending = false
    service._outbox = left ? service._outbox.slice(service._endQueued) : []
    service._endQueued = 0
    var lost = SpotifyModel.sessionClose(service._session, errorKind, left ? service._endId : 0)
    service.pendingCount = service._session.count
    for (var i = 0; i < lost.length; i++) service._deliver(lost[i])
    if (service._outbox.length) service._pump()
  }

  function _fail(message, fallback) {
    service.notify("failure", SpotifyModel.errorTitle(message) || fallback)
  }

  // ---------------------------------------------------------------- setup

  // Where the engine is and whether Soloist, its key and its services are in place.
  function probe() {
    if (!probeProc.finished) return false
    probeProc.outText = ""
    service._arm(probeProc)
    probeProc.running = true
    return true
  }

  function _probed(text) {
    var found = SpotifyModel.applyProbe(service.st, text)
    service._probedAt = Date.now()
    service._touch()
    // Without an engine nothing queued can be sent: it fails now, not at its deadline.
    if (!found && !sessionProc.running) service._sessionEnded("engine-missing")
    else if (service._outbox.length) service._pump()
  }

  // A setup-script process is over once its exit code and the end of both
  // its streams are in, whichever comes last: its tryFinish() waits for all three.
  function _arm(proc) {
    proc.code = 0
    proc.exited = false
    proc.outDone = false
    proc.errDone = false
    proc.finished = false
  }

  // A process that could not be started has no exit code and no stream end:
  // Quickshell only takes its running flag down.
  function _spawnFailed(proc) {
    proc.code = 127
    proc.exited = true
    proc.outDone = true
    proc.errDone = true
    proc.tryFinish()
  }

  function _setup(args) {
    if (!setupProc.finished) return false
    setupProc.command = [service.setupPath].concat(args)
    setupProc.errText = ""
    service._arm(setupProc)
    setupProc.running = true
    return true
  }

  function _setupDone(code, errText, done, failed) {
    if (code === 0) service.notify("success", done)
    else service.notify("failure", SpotifyModel.setupError(errText, failed))
    service.probe()
  }

  function installServices() { return service._setup(["install-units", "--device-name", service.settings.deviceName]) }
  function startServices() { return service._setup(["start"]) }
  function stopServices() { return service._setup(["stop"]) }

  // The Soloist API key goes to the setup script's stdin, never into an
  // argument list, and is dropped here as soon as it is written.
  function setupSoloistKey(key) {
    var value = String(key || "").replace(/[\r\n]/g, "").trim()
    if (!value || !keyProc.finished) return false
    keyProc.pendingKey = value
    keyProc.errText = ""
    service._arm(keyProc)
    keyProc.stdinEnabled = true
    keyProc.running = true
    return true
  }

  // -------------------------------------------------------------- account

  function status() {
    return service._request("status", null, function(message) {
      if (message.ok && service.st.loggedIn) service.refreshDevices()
    }) > 0
  }

  // Browserless pairing: the engine answers with a page and a code first, and
  // with the login once the person has approved it.
  function startLogin() {
    if (service._loginId) return false
    service._loginId = service._request("login", null, function(message) {
      if (message.kind === "pairing") {
        service.st.pairing = { url: message.url, code: message.code }
        return
      }
      service._loginId = 0
      service.st.pairing = null
      if (message.ok) {
        service.notify("success", "Spotify paired")
        service.reload()
      } else {
        service._fail(message, "Pairing failed")
      }
    })
    return service._loginId > 0
  }

  function openPairingUrl() {
    var url = service.pairingUrl
    if (!SpotifyModel.isPairingUrl(url)) return false
    Quickshell.execDetached(["xdg-open", url])
    return true
  }

  function logout() {
    return service._request("logout", null, function(message) {
      if (!message.ok) { service._fail(message, "Could not sign out"); return }
      service._loginId = 0
      service._forget()
      service.st.pairing = null
      service.st.devices = null
      service.notify("success", "Signed out of Spotify")
    }) > 0
  }

  // ------------------------------------------------------------ transport

  function playPause() {
    if (!service.player) return false
    service.player.togglePlaying()
    return true
  }

  function next() {
    if (!service.player) return false
    service.player.next()
    return true
  }

  function previous() {
    if (!service.player) return false
    service.player.previous()
    return true
  }

  function seek(posMs) {
    if (!service.player || !service.player.canSeek || !(service.lengthMs > 0)) return false
    service.player.position = Math.max(0, Math.min(service.lengthMs, Number(posMs) || 0)) / 1000
    return true
  }

  // ---------------------------------------------------------- search, lists

  function search(query, typeFilter) {
    var filter = typeFilter || service.st.filter
    if (!SpotifyModel.needsSearch(service.st, query, filter)) return false
    SpotifyModel.markSearching(service.st, query, filter)
    searchDebounce.restart()
    return true
  }

  function _runSearch() {
    var query = service.st.searchQuery
    var filter = service.st.searchFilter
    if (service._searchId) {
      // The engine drops the older search; its answer would be for a query no longer shown.
      var stale = service._searchId
      if (SpotifyModel.sessionCancel(service._session, stale)) service._request("cancel_request", { requestId: stale }, null)
    }
    service._searchId = service._request("search", { query: query, filter: filter }, function(message) {
      if (query !== service.st.searchQuery || filter !== service.st.searchFilter) return
      service._searchId = 0
      SpotifyModel.applySearch(service.st, query, filter, message)
      if (message.ok && service.st.results) service._checkLiked(service.st.results.tracks)
    })
  }

  function loadRoute(route) {
    SpotifyModel.syncRoute(service.st, route)
    if (!SpotifyModel.needsRoute(service.st, route)) return false
    return service._fetchRoute(route, 0)
  }

  function _fetchRoute(route, offset) {
    var plan = SpotifyModel.routeRequest(route, offset)
    if (!plan) return false
    SpotifyModel.markRouteLoading(service.st, route)
    return service._request(plan.kind, plan.args, function(message) {
      // The route was left while its list was on the way.
      if (service.st.routeStack.indexOf(route) < 0) return
      SpotifyModel.applyRoute(service.st, route, message, offset)
      if (message.ok && route !== "liked" && route !== "devices" && route !== "playlists") service._checkLiked(service.st.routes[route].rows)
    }) > 0
  }

  function loadMore(route) {
    var entry = service.st.routes[route]
    if (!entry || entry.loading || entry.nextOffset === null) return false
    return service._fetchRoute(route, entry.nextOffset)
  }

  // Which of these tracks are in Liked Songs, for the Like / Unlike action.
  function _checkLiked(rows) {
    var uris = []
    for (var i = 0; i < rows.length && uris.length < 50; i++) {
      var row = rows[i]
      if (row && row.rowType === "track" && service.st.liked[row.uri] === undefined && uris.indexOf(row.uri) < 0) uris.push(row.uri)
    }
    if (!uris.length) return
    service._request("contains", { uris: uris }, function(message) { SpotifyModel.applyLiked(service.st, uris, message) })
  }

  function refreshDevices() {
    return service._request("devices", null, function(message) {
      SpotifyModel.applyDevices(service.st, message)
      if (message.ok && service.st.routes.devices) SpotifyModel.applyRoute(service.st, "devices", message, 0)
    }) > 0
  }

  // Runs `then(deviceId)` once the device list is known: play and queue name their device.
  function _withDevice(then) {
    if (Array.isArray(service.st.devices)) {
      then(SpotifyModel.targetDeviceId(service.st.devices, service.settings.deviceName))
      return
    }
    service._request("devices", null, function(message) {
      if (!message.ok) { service._fail(message, "Could not list Spotify devices"); return }
      SpotifyModel.applyDevices(service.st, message)
      then(SpotifyModel.targetDeviceId(service.st.devices, service.settings.deviceName))
    })
  }

  function _context(row, deviceId) {
    var found = row ? SpotifyModel.findRow(service._sections, row.id) : null
    return { route: service._view.route, rows: found ? found.rows : [], deviceId: deviceId || "", liked: service.st.liked }
  }

  function playRow(row) {
    if (!row) return false
    service._withDevice(function(deviceId) {
      var plan
      try { plan = SpotifyModel.planAction("spotify-play", row, service._context(row, deviceId)) } catch (e) { service.notify("failure", String(e.message || e)); return }
      service._request("play", plan.args, function(message) {
        if (message.ok) service.refreshDevices()
        else service._fail(message, "Could not play that")
      })
    })
    return true
  }

  function queueRow(row) {
    if (!row) return false
    service._withDevice(function(deviceId) {
      var plan
      try { plan = SpotifyModel.planAction("spotify-queue", row, service._context(row, deviceId)) } catch (e) { service.notify("failure", String(e.message || e)); return }
      service._request("queue", plan.args, function(message) {
        if (message.ok) service.notify("success", "Added to Queue")
        else service._fail(message, "Could not queue that")
      })
    })
    return true
  }

  function _setLiked(uri, liked) {
    return service._request(liked ? "like" : "unlike", { uris: [uri] }, function(message) {
      if (!message.ok) { service._fail(message, "Could not update Liked Songs"); return }
      service.st.liked[uri] = liked
      // The Liked Songs list is one track longer or shorter now.
      if (service.st.routes.liked) service._fetchRoute("liked", 0)
      service.notify("success", liked ? "Saved to Liked Songs" : "Removed from Liked Songs")
    }) > 0
  }

  function toggleLike(trackId) {
    var id = String(trackId || "")
    var uri = id.indexOf("spotify:track:") === 0 ? id : "spotify:track:" + id
    return service._setLiked(uri, !service.st.liked[uri])
  }

  function transferDevice(deviceId) {
    return service._request("transfer", { deviceId: deviceId, play: true }, function(message) {
      if (!message.ok) { service._fail(message, "Could not switch device"); return }
      service.notify("success", "Switched Spotify device")
      service.refreshDevices()
    }) > 0
  }

  // Asks again for what the view shows, after an error or a new login. Home
  // with no query asks for no list, so with an error on screen or the login
  // unknown the setup and the account are asked again on every route.
  function reload() {
    var lost = service.st.loggedIn === null || service.st.errorKind !== ""
    service.st.errorKind = ""
    service.st.errorText = ""
    service.st.searchQuery = ""
    service.st.resultsQuery = ""
    delete service.st.routes[service._view.route]
    if (lost) {
      service.probe()
      // status() goes on to refreshDevices() once it finds the login.
      service.status()
    }
    service._touch()
  }

  // Lists nobody looks at any more.
  function _forget() {
    service.st.results = null
    service.st.resultsQuery = ""
    service.st.searchQuery = ""
    service.st.routes = ({})
    service.st.routeStack = ["home"]
    service.st.liked = ({})
    service._sections = []
  }

  // ------------------------------------------------------- launcher rows

  // The rows for one route and query. Asking is what loads them: a missing
  // search or list is requested here and arrives with `changed`.
  function sections(route, query) {
    var term = String(query || "")
    SpotifyModel.syncRoute(service.st, route)
    if (service.st.loggedIn !== false) {
      if (route !== "home") service.loadRoute(route)
      else if (term.trim()) service.search(term, service.st.filter)
    }
    service._view = { route: route, query: term }
    service._sections = SpotifyModel.sectionsFor(service.st, route, term, service.nowPlaying)
    return service._sections
  }

  function _row(rowId) {
    var found = SpotifyModel.findRow(service._sections, String(rowId || ""))
    return found ? found.row : null
  }

  function actionsFor(rowId) {
    return SpotifyModel.actionsFor(service._row(rowId), SpotifyModel.actionContext(service.st, service._view.route, service._view.query))
  }

  function infoFor(rowId) {
    return SpotifyModel.infoFor(service._row(rowId))
  }

  // Carries out one action of a row and answers what the launcher does next.
  function perform(actionId, rowId, confirmed) {
    var row = service._row(rowId)
    var plan = SpotifyModel.planAction(actionId, row, service._context(row, ""))
    switch (plan.type) {
      case "push": return { push: plan.view }
      case "play": service.playRow(row); return {}
      case "queue": service.queueRow(row); return {}
      case "like": service._setLiked(plan.uri, plan.liked); return {}
      case "transfer": service.transferDevice(plan.deviceId); return {}
      case "filter":
        service.st.filter = plan.filter
        service._touch()
        return {}
      case "pair": service.startLogin(); return {}
      case "open-pairing":
        if (!service.openPairingUrl()) throw new Error("There is no pairing page to open")
        return { close: true }
      case "logout":
        if (!confirmed) return { confirm: { title: "Sign Out of Spotify?", message: "This computer forgets its Spotify login. Pair it again to use Spotify here.", primary: "Sign Out", destructive: true } }
        service.logout()
        return {}
      case "retry": service.reload(); return {}
      case "more": service.loadMore(service._view.route); return {}
      case "play-pause":
        return service.playPause() ? {} : { toast: { style: "failure", title: "The Spotify player is not running" } }
      case "settings": return { settings: true }
    }
    throw new Error("Unknown Spotify action")
  }

  // ------------------------------------------------------------ processes

  Process {
    id: sessionProc
    // Without an open stdin `session` reads end-of-file and exits at once.
    stdinEnabled: true
    stdout: SplitParser {
      onRead: function(line) { service._receive(line) }
    }
    // Read and dropped, so the engine never blocks on a full pipe.
    stderr: SplitParser {
      onRead: function(line) {}
    }
    onStarted: service._flush()
    onRunningChanged: if (!sessionProc.running) service._sessionLeft()
  }

  Process {
    id: probeProc
    property string outText: ""
    property int code: 0
    property bool exited: false
    property bool outDone: false
    property bool errDone: false
    property bool finished: true
    command: [service.setupPath, "status"]
    function tryFinish() {
      if (probeProc.finished || !probeProc.exited || !probeProc.outDone || !probeProc.errDone) return
      probeProc.finished = true
      // A status that failed says nothing about the engine, whatever it printed.
      service._probed(probeProc.code === 0 ? probeProc.outText : "")
    }
    stdout: StdioCollector { onStreamFinished: { probeProc.outText = String(text || ""); probeProc.outDone = true; probeProc.tryFinish() } }
    stderr: StdioCollector { onStreamFinished: { probeProc.errDone = true; probeProc.tryFinish() } }
    onExited: function(exitCode) { probeProc.code = exitCode; probeProc.exited = true; probeProc.tryFinish() }
    onRunningChanged: if (!probeProc.running && !probeProc.exited) service._spawnFailed(probeProc)
  }

  Process {
    id: setupProc
    property string errText: ""
    property int code: 0
    property bool exited: false
    property bool outDone: false
    property bool errDone: false
    property bool finished: true
    function tryFinish() {
      if (setupProc.finished || !setupProc.exited || !setupProc.outDone || !setupProc.errDone) return
      setupProc.finished = true
      service._setupDone(setupProc.code, setupProc.errText, "Spotify services updated", "The Spotify setup failed")
    }
    stdout: StdioCollector { onStreamFinished: { setupProc.outDone = true; setupProc.tryFinish() } }
    stderr: StdioCollector { onStreamFinished: { setupProc.errText = String(text || ""); setupProc.errDone = true; setupProc.tryFinish() } }
    onExited: function(exitCode) { setupProc.code = exitCode; setupProc.exited = true; setupProc.tryFinish() }
    onRunningChanged: if (!setupProc.running && !setupProc.exited) service._spawnFailed(setupProc)
  }

  Process {
    id: keyProc
    property string pendingKey: ""
    property string errText: ""
    property int code: 0
    property bool exited: false
    property bool outDone: false
    property bool errDone: false
    property bool finished: true
    command: [service.setupPath, "setup-key"]
    stdinEnabled: true
    function tryFinish() {
      if (keyProc.finished || !keyProc.exited || !keyProc.outDone || !keyProc.errDone) return
      keyProc.finished = true
      service._setupDone(keyProc.code, keyProc.errText, "Soloist API key saved", "Soloist did not take the key")
    }
    stdout: StdioCollector { onStreamFinished: { keyProc.outDone = true; keyProc.tryFinish() } }
    // The script's stderr never holds the key: it reads it once and passes it on by stdin.
    stderr: StdioCollector { onStreamFinished: { keyProc.errText = String(text || ""); keyProc.errDone = true; keyProc.tryFinish() } }
    onStarted: {
      write(keyProc.pendingKey + "\n")
      keyProc.pendingKey = ""
      // Closes stdin: the script has its one line.
      keyProc.stdinEnabled = false
    }
    onExited: function(exitCode) { keyProc.code = exitCode; keyProc.exited = true; keyProc.tryFinish() }
    onRunningChanged: if (!keyProc.running) { keyProc.pendingKey = ""; if (!keyProc.exited) service._spawnFailed(keyProc) }
  }

  // --------------------------------------------------------------- timers

  Timer {
    id: changedTimer
    interval: 16
    onTriggered: service.changed()
  }

  // One tick after the engine left: by now its last stdout line has been read.
  Timer {
    id: sessionEndTimer
    interval: 15
    onTriggered: service._sessionEnded("", true)
  }

  Timer {
    id: searchDebounce
    interval: 220
    onTriggered: service._runSearch()
  }

  // Ends requests the engine never answered. Stopped while nothing waits.
  Timer {
    id: deadlineTimer
    interval: 1000
    repeat: true
    running: service.pendingCount > 0
    onTriggered: {
      var late = SpotifyModel.sessionExpire(service._session, Date.now())
      service.pendingCount = service._session.count
      for (var i = 0; i < late.length; i++) {
        if (late[i].requestKind === "login") service._loginId = 0
        else if (service._started) service._request("cancel_request", { requestId: late[i].id }, null)
        service._deliver(late[i])
      }
    }
  }

  // MPRIS does not announce the position: it is read again twice a second,
  // and only while the Spotify view shows a playing track.
  Timer {
    id: positionTicker
    interval: 500
    repeat: true
    running: service.viewOpen && service.playing
    onTriggered: if (service.player) service.player.positionChanged()
  }

  // Five minutes after the view closed its lists are dropped.
  Timer {
    id: forgetTimer
    interval: 300000
    running: !service.viewOpen
    onTriggered: service._forget()
  }
}
