import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import "../core/RootSearch.js" as RootSearch
import "../custom/AppFocus.js" as AppFocus // [omakast-seam]

// Opening an app that already has a window focuses that window instead of
// starting another instance [D]. The window list comes warm from the custom
// bridge when it is current, else from hyprctl. Anything that goes wrong on
// the way (no hyprctl, bad JSON, no match) falls back to launching.
Item {
  id: service
  property var pending: null
  // Whether the launcher's surface holds the keyboard (its window is active).
  // Bound from LauncherWindow.hasKeyboard through the backend.
  property bool launcherHasKeyboard: false
  // A focus waiting for the launcher to give the keyboard back.
  property var queued: null
  property bool focusExisting: true // [omakast-seam]
  property bool cycleWhenFocused: true // [omakast-seam]
  // [omakast-seam] Where the warm window list comes from: an object with
  // warmClients(maxAgeMs). The backend can bind it; by default it is the
  // custom bridge of the backend this service sits in.
  property var windowBridge: service.parent && service.parent.customBridge ? service.parent.customBridge : null
  // The focus still being confirmed: { address, minimized, tries, classic }.
  property var focusing: null
  // Whether the last focus that landed used the classic dispatcher form.
  property bool classicDispatch: false
  signal launchRequested(var candidate)

  function open(candidate) {
    service.drop()
    if (!service.focusExisting) { // [omakast-seam]
      service.launchRequested(candidate)
      return
    }
    if (!candidate.windowKeys || !candidate.windowKeys.length) {
      service.launchRequested(candidate)
      return
    }
    var warm = service.windowBridge && typeof service.windowBridge.warmClients === "function" ? service.windowBridge.warmClients(1000) : null
    if (warm) {
      service.resolve(candidate, warm)
      return
    }
    if (service.pending) service.launchRequested(service.pending)
    service.pending = candidate
    clients.running = false
    clients.running = true
  }

  function resolve(candidate, list) {
    var picked = AppFocus.pickAppWindow(list, candidate.windowKeys, service.cycleWhenFocused) // [omakast-seam]
    if (picked) service.focusWindow(picked.address, picked.minimized)
    else service.launchRequested(candidate)
  }

  // Focusing the window is what moves you to its workspace. Hyprland refuses
  // focus to any window while the launcher's layer holds exclusive keyboard
  // focus, and when the layer gives the keyboard back it refocuses the window
  // under the pointer. The surface stays mapped while hidden, so the moment
  // that matters is the keyboard handoff, not an unmap: the launcher's window
  // turns inactive once Hyprland has taken the keyboard away, and a focus
  // dispatched after that sticks. Until then the focus is queued; the timer
  // only covers a handoff that never reports back.
  function focusWindow(address, minimized) {
    service.queued = { address: address, minimized: minimized }
    if (service.launcherHasKeyboard) handoffTimeout.restart()
    else service.flush()
  }

  function flush() {
    handoffTimeout.stop()
    var next = service.queued
    service.queued = null
    if (next) service.dispatchFocus(next.address, next.minimized)
  }

  // A launcher that takes the keyboard again was reopened: a focus still
  // queued from before belongs to the last session, not this one.
  function drop() {
    handoffTimeout.stop()
    service.queued = null
  }

  onLauncherHasKeyboardChanged: {
    if (service.launcherHasKeyboard) service.drop()
    else if (service.queued) service.flush()
  }

  Timer {
    id: handoffTimeout
    interval: 1000
    onTriggered: service.flush()
  }

  // The dispatch goes through Quickshell's Hyprland connection, which does not
  // say whether Hyprland took it. So the Lua-config form and the classic
  // keyword form take turns, starting with the one that worked last, until
  // Hyprland reports the window as active or half a second has passed. On
  // floating workspaces focus doesn't raise, so the window is then brought to
  // the top the way the dock does it; a window minimized to the dock is first
  // moved back to the workspace in front of the user.
  function dispatchFocus(address, minimized) {
    var addr = String(address || "")
    if (!/^0x[0-9a-fA-F]+$/.test(addr)) return
    service.focusing = { address: addr, minimized: !!minimized, tries: 0, classic: service.classicDispatch }
    service.sendFocus()
    focusRetry.restart()
  }

  function sendFocus() {
    var f = service.focusing
    f.classic = service.classicDispatch !== (f.tries % 2 === 1)
    var target = 'window = "address:' + f.address + '"'
    if (f.minimized && f.tries < 2) {
      var monitor = Hyprland.focusedMonitor
      var workspace = monitor && monitor.activeWorkspace ? Number(monitor.activeWorkspace.id) : NaN
      if (workspace >= 1 && Math.floor(workspace) === workspace) {
        Hyprland.dispatch(f.classic
          ? "movetoworkspacesilent " + workspace + ",address:" + f.address
          : 'hl.dsp.window.move({ workspace = "' + workspace + '", ' + target + " })")
      }
    }
    Hyprland.dispatch(f.classic ? "focuswindow address:" + f.address : "hl.dsp.focus({ " + target + " })")
    f.tries++
  }

  function focusLanded() {
    var active = Hyprland.activeToplevel
    var address = active ? String(active.address || "").toLowerCase() : ""
    if (!address || !service.focusing) return false
    if (address.indexOf("0x") !== 0) address = "0x" + address
    return address === service.focusing.address.toLowerCase()
  }

  function checkFocus(retry) {
    var f = service.focusing
    if (!f) {
      focusRetry.stop()
      return
    }
    if (service.focusLanded()) {
      focusRetry.stop()
      service.focusing = null
      service.classicDispatch = f.classic
      Hyprland.dispatch(f.classic
        ? "alterzorder top,address:" + f.address
        : 'hl.dsp.window.alter_zorder({ mode = "top", window = "address:' + f.address + '" })')
      return
    }
    if (!retry) return
    if (f.tries >= 10) {
      focusRetry.stop()
      service.focusing = null
      return
    }
    service.sendFocus()
  }

  Timer {
    id: focusRetry
    interval: 50
    repeat: true
    onTriggered: service.checkFocus(true)
  }

  Connections {
    target: service.focusing ? Hyprland : null
    function onActiveToplevelChanged() { service.checkFocus(false) }
  }

  Process {
    id: clients
    command: ["hyprctl", "clients", "-j"]
    stdout: StdioCollector {
      onStreamFinished: {
        var candidate = service.pending
        service.pending = null
        if (!candidate) return
        var list = null
        try { list = JSON.parse(text) } catch (e) {}
        service.resolve(candidate, list)
      }
    }
    onExited: function(exitCode) {
      if (exitCode === 0 || !service.pending) return
      var candidate = service.pending
      service.pending = null
      service.launchRequested(candidate)
    }
  }
}
