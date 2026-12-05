import QtQuick
import Quickshell
import Quickshell.Io
import "WindowSwitcher.js" as WindowSwitcher

QtObject {
  id: source

  property var entries: []
  property bool busy: false
  property int revision: 0
  property string lastError: ""
  property var focusCallback: null
  property var copyCallback: null

  property bool _pendingRefresh: false
  property var _clientsExit: null
  property var _clientsText: null

  signal changed()

  function _validAddress(entry) {
    var addr = entry && typeof entry === "object" ? String(entry.address || "").trim() : String(entry || "").trim()
    return /^0x[0-9a-fA-F]+$/.test(addr) ? addr : ""
  }

  function _finishRefresh() {
    if (source._clientsExit === null || source._clientsText === null) return
    var code = source._clientsExit
    var raw = source._clientsText
    source._clientsExit = null
    source._clientsText = null
    source.busy = false
    if (code === 0) {
      var parsed = WindowSwitcher.normalizeWindows(raw)
      source.lastError = ""
      if (JSON.stringify(parsed) !== JSON.stringify(source.entries)) {
        source.entries = parsed
        source.revision++
        source.changed()
      }
    } else {
      source.lastError = "hyprctl clients failed (exit " + code + ")"
    }
    if (source._pendingRefresh) {
      source._pendingRefresh = false
      source.refresh()
    }
  }

  function refresh() {
    if (source.busy || clientsProc.running) {
      source._pendingRefresh = true
      return false
    }
    source.busy = true
    source._clientsExit = null
    source._clientsText = null
    clientsProc.running = true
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
