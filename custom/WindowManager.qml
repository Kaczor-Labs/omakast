import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import "WindowManagement.js" as WindowManagement

Item {
  id: manager

  property bool launcherHasKeyboard: false
  property var opts: ({ outerGap: 8, innerGap: 8, borderSize: 1 })
  property string lastError: ""

  property string _queuedAction: ""
  property string _pendingSlug: ""
  property var _monitorsJson: null
  property var _activeJson: null
  // Monitors and the active window are read from Quickshell's own Hyprland
  // connection; hyprctl is asked only when that has no answer.
  readonly property bool inProcess: !!Quickshell.env("HYPRLAND_INSTANCE_SIGNATURE")
  property bool _awaitingIpc: false

  function execute(slug) {
    var clean = String(slug || "").replace(/^wm:/, "").trim()
    if (!clean) return false
    manager._queuedAction = clean
    if (manager.launcherHasKeyboard) handoffTimeout.restart()
    else manager.flush()
    return true
  }

  function flush() {
    handoffTimeout.stop()
    var slug = manager._queuedAction
    manager._queuedAction = ""
    if (!slug) return
    manager._pendingSlug = slug
    manager._monitorsJson = null
    manager._activeJson = null
    ipcSettle.stop()
    if (manager.inProcess && Hyprland.monitors.values.length > 0) {
      manager._awaitingIpc = true
      Hyprland.refreshToplevels()
      Hyprland.refreshMonitors()
      ipcTimeout.restart()
      return
    }
    manager._queryHyprctl()
  }

  function _queryHyprctl() {
    manager._awaitingIpc = false
    ipcTimeout.stop()
    ipcSettle.stop()
    monitorsProc.running = false
    activeProc.running = false
    monitorsProc.running = true
    activeProc.running = true
  }

  // Through JSON so lists such as "reserved", "at" and "size" are JS arrays,
  // the same as parsed hyprctl output.
  function _readIpc() {
    if (!manager._awaitingIpc) return
    var mons = []
    var win = null
    try {
      var monitors = Hyprland.monitors.values
      for (var i = 0; i < monitors.length; i++) {
        var ipc = monitors[i].lastIpcObject
        if (ipc && ipc.id !== undefined) mons.push(ipc)
      }
      mons = JSON.parse(JSON.stringify(mons))
      var active = Hyprland.activeToplevel
      win = active ? JSON.parse(JSON.stringify(active.lastIpcObject || null)) : null
    } catch (e) {
      win = null
    }
    if (mons.length === 0 || !win || !win.address) {
      manager._queryHyprctl()
      return
    }
    manager._awaitingIpc = false
    ipcTimeout.stop()
    manager._monitorsJson = mons
    manager._activeJson = win
    manager._finishQuery()
  }

  function drop() {
    handoffTimeout.stop()
    manager._queuedAction = ""
  }

  onLauncherHasKeyboardChanged: {
    if (manager.launcherHasKeyboard) manager.drop()
    else if (manager._queuedAction) manager.flush()
  }

  function _finishQuery() {
    if (manager._monitorsJson === null || manager._activeJson === null || !manager._pendingSlug) return
    var slug = manager._pendingSlug
    var mons = manager._monitorsJson
    var win = manager._activeJson
    manager._pendingSlug = ""
    manager._monitorsJson = null
    manager._activeJson = null

    var curMon = null
    for (var i = 0; i < mons.length; i++) {
      if (mons[i] && mons[i].id === win.monitor) { curMon = mons[i]; break }
    }
    if (!curMon) {
      for (var j = 0; j < mons.length; j++) {
        if (mons[j] && mons[j].focused) { curMon = mons[j]; break }
      }
    }
    var plan = WindowManagement.computeLayout(slug, curMon, win, manager.opts, mons)
    if (!plan || !plan.ok) {
      manager.lastError = (plan && plan.error) || "Window action failed"
      return
    }
    manager.lastError = ""
    dispatchProc.fallbackBatch = plan.fallbackBatch || []
    dispatchProc.command = ["hyprctl", "--batch", (plan.luaBatch || []).join("; ")]
    dispatchProc.outText = ""
    dispatchProc.running = false
    dispatchProc.running = true
  }

  Timer {
    id: handoffTimeout
    interval: 900
    onTriggered: manager.flush()
  }

  // A monitor signals on every answer, a window only when its object changed.
  // The monitors are asked last, so their answer marks the end of the round
  // trip; the short wait lets the window answer be applied too.
  Connections {
    target: manager._awaitingIpc ? (Hyprland.monitors.values[0] || null) : null
    function onLastIpcObjectChanged() { ipcSettle.restart() }
  }

  Timer {
    id: ipcSettle
    interval: 5
    onTriggered: manager._readIpc()
  }

  Timer {
    id: ipcTimeout
    interval: 150
    onTriggered: if (manager._awaitingIpc) manager._queryHyprctl()
  }

  Process {
    id: monitorsProc
    command: ["hyprctl", "monitors", "-j"]
    stdout: StdioCollector {
      onStreamFinished: {
        try { manager._monitorsJson = JSON.parse(text || "[]") }
        catch (e) { manager._monitorsJson = [] }
        manager._finishQuery()
      }
    }
  }

  Process {
    id: activeProc
    command: ["hyprctl", "activewindow", "-j"]
    stdout: StdioCollector {
      onStreamFinished: {
        try { manager._activeJson = JSON.parse(text || "{}") }
        catch (e) { manager._activeJson = {} }
        manager._finishQuery()
      }
    }
  }

  Process {
    id: dispatchProc
    property var fallbackBatch: []
    property string outText: ""
    stdout: StdioCollector {
      onStreamFinished: dispatchProc.outText = String(text || "")
    }
    onExited: function(exitCode) {
      var bad = exitCode !== 0 || dispatchProc.outText.indexOf("Invalid dispatcher") >= 0
      if (bad && dispatchProc.fallbackBatch && dispatchProc.fallbackBatch.length > 0) {
        fallbackProc.command = ["hyprctl", "--batch", dispatchProc.fallbackBatch.join("; ")]
        fallbackProc.running = true
      }
    }
  }

  Process {
    id: fallbackProc
  }
}
