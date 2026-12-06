import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import "WindowSwitcher.js" as WindowSwitcher

QtObject {
  id: source

  property var entries: []
  // The same windows as Hyprland reports them (the shape of `hyprctl clients -j`).
  property var clients: []
  property bool busy: false
  property int revision: 0
  property string lastError: ""
  property var focusCallback: null
  property var copyCallback: null
  property double lastRefreshedAt: 0
  // Title changes are followed only while someone is looking at the list.
  property bool trackTitles: false

  // The list is kept warm from Quickshell's own Hyprland connection, with no
  // process per refresh. hyprctl stays as the fallback when that has nothing.
  readonly property bool inProcess: !!Quickshell.env("HYPRLAND_INSTANCE_SIGNATURE")
  property bool live: false
  property int _eventSeq: 0
  property int _requestedSeq: 0
  property int _collectedSeq: -1
  property string _lastClientsJson: ""

  property bool _pendingRefresh: false
  property var _clientsExit: null
  property var _clientsText: null

  signal changed()

  function _validAddress(entry) {
    var addr = entry && typeof entry === "object" ? String(entry.address || "").trim() : String(entry || "").trim()
    return /^0x[0-9a-fA-F]+$/.test(addr) ? addr : ""
  }

  // Whether the list can be used without asking Hyprland again. A live list
  // is current once every window event seen so far has been collected; a
  // list from hyprctl is only as good as its age.
  function isFresh(maxAgeMs) {
    if (!(source.lastRefreshedAt > 0)) return false
    if (source.live) return source._collectedSeq === source._eventSeq
    var age = Date.now() - source.lastRefreshedAt
    return age >= 0 && age < maxAgeMs
  }

  function _publish(text) {
    source.lastError = ""
    source.lastRefreshedAt = Date.now()
    if (text === source._lastClientsJson) return
    var parsed = []
    try { parsed = JSON.parse(text) } catch (e) {}
    if (!Array.isArray(parsed)) parsed = []
    source._lastClientsJson = text
    source.clients = parsed
    var next = WindowSwitcher.normalizeWindows(parsed)
    if (JSON.stringify(next) !== JSON.stringify(source.entries)) {
      source.entries = next
      source.revision++
      source.changed()
    }
  }

  // A window's lastIpcObject is filled by Hyprland.refreshToplevels() and is
  // empty until the first answer. It goes through JSON because its lists are
  // not JS arrays until then.
  function _collect() {
    source.busy = false
    var list = []
    var toplevels = Hyprland.toplevels.values
    for (var i = 0; i < toplevels.length; i++) {
      var ipc = toplevels[i].lastIpcObject
      if (ipc && ipc.address) list.push(ipc)
    }
    // No answer for windows that exist means Quickshell is behind. No windows at all is a real result.
    if (toplevels.length > 0 && list.length === 0) {
      source.live = false
      source._spawnClients()
      return
    }
    source.live = true
    source._collectedSeq = source._requestedSeq
    source._publish(JSON.stringify(list))
  }

  function _finishRefresh() {
    if (source._clientsExit === null || source._clientsText === null) return
    var code = source._clientsExit
    var raw = source._clientsText
    source._clientsExit = null
    source._clientsText = null
    source.busy = false
    if (code === 0) source._publish(String(raw || ""))
    else source.lastError = "hyprctl clients failed (exit " + code + ")"
    if (source._pendingRefresh) {
      source._pendingRefresh = false
      source._spawnClients()
    }
  }

  function _spawnClients() {
    if (clientsProc.running) {
      source._pendingRefresh = true
      return false
    }
    source.busy = true
    source._clientsExit = null
    source._clientsText = null
    clientsProc.running = true
    return true
  }

  function refresh() {
    if (!source.inProcess) return source._spawnClients()
    source._requestedSeq = source._eventSeq
    source.busy = true
    Hyprland.refreshToplevels()
    collectTimer.restart()
    return true
  }

  function focusWindow(entry) {
    var addr = source._validAddress(entry)
    if (!addr) return false
    var minimized = !!(entry && typeof entry === "object" && entry.minimized)
    if (typeof source.focusCallback === "function") {
      source.focusCallback(addr, minimized)
      return true
    }
    if (focusProc.running) return false
    focusProc.command = ["hyprctl", "dispatch", "focuswindow", "address:" + addr]
    focusProc.running = true
    return true
  }

  function moveToCurrentWorkspace(entry) {
    var addr = source._validAddress(entry)
    if (!addr) return false
    if (activeWsProc.running || moveProc.running || moveFallbackProc.running) return false
    activeWsProc.targetAddress = addr
    activeWsProc.wsExit = null
    activeWsProc.wsText = null
    activeWsProc.running = true
    return true
  }

  function _finishMoveQuery() {
    if (activeWsProc.wsExit === null || activeWsProc.wsText === null) return
    var code = activeWsProc.wsExit
    var raw = activeWsProc.wsText
    var addr = activeWsProc.targetAddress
    activeWsProc.wsExit = null
    activeWsProc.wsText = null
    activeWsProc.targetAddress = ""
    if (code !== 0 || !addr) {
      source.lastError = "hyprctl activeworkspace failed (exit " + code + ")"
      return
    }
    var wsId = ""
    try {
      var ws = JSON.parse(raw)
      if (ws && ws.id !== undefined && ws.id !== null) wsId = String(ws.id).trim()
    } catch (e) {}
    if (!/^-?\d+$/.test(wsId)) {
      source.lastError = "Could not resolve active workspace"
      return
    }
    moveProc.targetAddress = addr
    moveProc.workspaceId = wsId
    moveProc.moveExit = null
    moveProc.moveText = null
    moveProc.command = ["hyprctl", "dispatch", 'hl.dsp.window.move({ workspace = "' + wsId + '", window = "address:' + addr + '" })']
    moveProc.running = true
  }

  function _finishMoveDispatch() {
    if (moveProc.moveExit === null || moveProc.moveText === null) return
    var code = moveProc.moveExit
    var text = moveProc.moveText
    var addr = moveProc.targetAddress
    var wsId = moveProc.workspaceId
    moveProc.moveExit = null
    moveProc.moveText = null
    moveProc.targetAddress = ""
    moveProc.workspaceId = ""
    if (code === 0 && text.indexOf("Invalid dispatcher") < 0 && text.indexOf("err") !== 0) {
      source.focusWindow({ address: addr, minimized: false })
      source.refresh()
      return
    }
    moveFallbackProc.targetAddress = addr
    moveFallbackProc.command = ["hyprctl", "dispatch", "movetoworkspacesilent", wsId + ",address:" + addr]
    moveFallbackProc.running = true
  }

  function closeWindow(entry) {
    var addr = source._validAddress(entry)
    if (!addr) return false
    if (closeProc.running) return false
    closeProc.command = ["hyprctl", "dispatch", "closewindow", "address:" + addr]
    closeProc.running = true
    return true
  }

  function copyTitle(entry) {
    var title = entry && typeof entry === "object" ? String(entry.title || "") : String(entry || "")
    if (!title) return false
    if (typeof source.copyCallback === "function") {
      source.copyCallback(title)
      return true
    }
    if (copyProc.running) {
      copyProc.queuedText = title
      return true
    }
    copyProc.pendingText = title
    copyProc.stdinEnabled = true
    copyProc.running = true
    return true
  }

  // Hyprland answers in about a millisecond, but a window only signals when
  // its object changed, so an unchanged answer is noticed by waiting.
  property Timer _collectTimer: Timer {
    id: collectTimer
    interval: 25
    onTriggered: source._collect()
  }

  // The timers start once per burst and are not restarted, so a stream of
  // events cannot keep pushing the refresh away.
  property Timer _eventTimer: Timer {
    id: eventTimer
    interval: 50
    onTriggered: source.refresh()
  }

  property Timer _titleTimer: Timer {
    id: titleTimer
    interval: 250
    onTriggered: source.refresh()
  }

  property Connections _hyprlandEvents: Connections {
    target: source.inProcess ? Hyprland : null
    function onRawEvent(event) {
      var name = event ? String(event.name) : ""
      if (name.indexOf("windowtitle") === 0) {
        if (source.trackTitles && !titleTimer.running) titleTimer.start()
        return
      }
      if (!/^(openwindow|closewindow|movewindow|activewindow|workspace|moveworkspace|activespecial|fullscreen|changefloatingmode|minimized|pin|togglegroup|moveintogroup|moveoutofgroup)/.test(name)) return
      source._eventSeq++
      if (!eventTimer.running) eventTimer.start()
    }
  }

  // Someone else's refresh, or an answer that came after the wait above.
  property Instantiator _toplevelWatch: Instantiator {
    model: source.inProcess ? Hyprland.toplevels : null
    delegate: Connections {
      required property var modelData
      target: modelData
      function onLastIpcObjectChanged() { if (!collectTimer.running) collectTimer.start() }
    }
  }

  property Process _clientsProc: Process {
    id: clientsProc
    command: ["hyprctl", "clients", "-j"]
    stdout: StdioCollector {
      onStreamFinished: {
        source._clientsText = text
        source._finishRefresh()
      }
    }
    onExited: function(exitCode) {
      source._clientsExit = exitCode
      source._finishRefresh()
    }
  }

  property Process _focusProc: Process {
    id: focusProc
    onExited: function(exitCode) {
      if (exitCode !== 0) source.lastError = "hyprctl focuswindow failed (exit " + exitCode + ")"
    }
  }

  property Process _activeWsProc: Process {
    id: activeWsProc
    property string targetAddress: ""
    property var wsExit: null
    property var wsText: null
    command: ["hyprctl", "activeworkspace", "-j"]
    stdout: StdioCollector {
      onStreamFinished: {
        activeWsProc.wsText = text
        source._finishMoveQuery()
      }
    }
    onExited: function(exitCode) {
      activeWsProc.wsExit = exitCode
      source._finishMoveQuery()
    }
  }

  property Process _moveProc: Process {
    id: moveProc
    property string targetAddress: ""
    property string workspaceId: ""
    property var moveExit: null
    property var moveText: null
    stdout: StdioCollector {
      onStreamFinished: {
        moveProc.moveText = text
        source._finishMoveDispatch()
      }
    }
    onExited: function(exitCode) {
      moveProc.moveExit = exitCode
      source._finishMoveDispatch()
    }
  }

  property Process _moveFallbackProc: Process {
    id: moveFallbackProc
    property string targetAddress: ""
    onExited: function(exitCode) {
      var addr = moveFallbackProc.targetAddress
      moveFallbackProc.targetAddress = ""
      if (exitCode === 0) {
        if (addr) source.focusWindow({ address: addr, minimized: false })
        source.refresh()
      } else {
        source.lastError = "hyprctl movetoworkspacesilent failed (exit " + exitCode + ")"
      }
    }
  }

  property Process _closeProc: Process {
    id: closeProc
    onExited: function(exitCode) {
      if (exitCode === 0) source.refresh()
      else source.lastError = "hyprctl closewindow failed (exit " + exitCode + ")"
    }
  }

  property Process _copyProc: Process {
    id: copyProc
    property string pendingText: ""
    property string queuedText: ""
    command: ["wl-copy"]
    onStarted: {
      if (!copyProc.stdinEnabled) return
      write(copyProc.pendingText)
      copyProc.pendingText = ""
      copyProc.stdinEnabled = false
    }
    onExited: function(exitCode) {
      if (exitCode !== 0) source.lastError = "wl-copy failed (exit " + exitCode + ")"
      if (copyProc.queuedText) {
        copyProc.pendingText = copyProc.queuedText
        copyProc.queuedText = ""
        copyProc.stdinEnabled = true
        copyProc.running = true
      }
    }
  }
}
