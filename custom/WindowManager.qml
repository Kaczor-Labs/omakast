import QtQuick
import Quickshell
import Quickshell.Io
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
    monitorsProc.running = false
    activeProc.running = false
    monitorsProc.running = true
    activeProc.running = true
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
