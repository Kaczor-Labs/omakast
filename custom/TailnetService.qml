import QtQuick
import Quickshell
import Quickshell.Io
import "Tailnet.js" as Tailnet

// Loaded via custom/Bridge.qml ONLY while tailnetSend or tailnetReceive is on.
// When both switches are off, this file is not compiled and runs zero processes or timers.
Item {
  id: service

  property bool sendEnabled: false
  property bool receiveEnabled: false
  property var settings: Tailnet.DEFAULT_SETTINGS

  readonly property string workerPath: decodeURIComponent(Qt.resolvedUrl("tailnet-worker.mjs").toString().replace(/^file:\/\//, ""))

  // Peer list + status snapshot (populated on demand, never polled).
  property var peers: []
  property bool tailscaleRunning: false
  property bool toolMissing: false
  property string sendStatusText: "Not checked yet"
  property bool statusLoaded: false

  // Active send state (drives TailnetPill and Cancel command).
  property bool sending: false
  property bool sendWaiting: false
  property bool sendFinishing: false
  property int sendPercent: 0
  property int sendItemIndex: 0
  property int sendTotalItems: 0
  property string sendItemName: ""
  property string sendPeerName: ""
  property string pillText: ""
  property string pillTone: "info"
  property bool pillCanCancel: false
  property bool pillVisible: false

  // Pending plan waiting for device picker choice.
  property var pendingItems: []
  property int pendingSkipped: 0

  // Receive state (mirrored from receive-daemon NDJSON stream, never holding file names).
  property string receiveState: "off"
  property string receiveMode: "r2"
  property string receiveDetail: ""
  property bool otherReader: false
  property int unconfirmedCount: 0
  property string unconfirmedDir: ""
  property string lastReceivedPath: ""
  property string defaultReceiveDir: ""

  readonly property string receiveStatusText: !service.receiveEnabled ? "Off" : Tailnet.formatReceiveStatus({
    state: service.receiveState,
    mode: service.receiveMode,
    detail: service.receiveDetail,
    percent: -1
  })
  readonly property bool receiveStopped: service.receiveEnabled && (
    service.receiveState === "not-running"
    || service.receiveState === "unavailable"
    || service.receiveState === "paused-permission"
    || service.receiveState === "paused-no-space"
    || service.receiveState === "paused"
    || service.receiveState === "error"
  )

  signal changed()
  signal notify(string style, string title)
  signal openPickerRequested()

  onSendEnabledChanged: {
    if (!service.sendEnabled && service.sending) service.cancelSend()
    service.changed()
  }

  onReceiveEnabledChanged: {
    service._syncReceiver()
    service.changed()
  }

  onSettingsChanged: {
    if (receiveProc.running && service.settings) {
      receiveProc.write(JSON.stringify({ type: "config", receiveDir: service.settings.receiveDir || "" }) + "\n")
    }
    service.changed()
  }

  Component.onCompleted: {
    service._syncReceiver()
    if (service.sendEnabled || service.receiveEnabled) service.refreshStatus()
  }

  Component.onDestruction: {
    pillHideTimer.stop()
    if (sendProc.running) sendProc.running = false
    if (receiveProc.running) receiveProc.running = false
  }

  function _showTransientPill(text, tone) {
    service.pillText = String(text || "")
    service.pillTone = String(tone || "info")
    service.pillCanCancel = false
    service.pillVisible = service.pillText.length > 0
    if (service.pillVisible) pillHideTimer.restart()
  }

  function _updateSendPill() {
    pillHideTimer.stop()
    service.pillText = Tailnet.formatSendProgress({
      active: true,
      waiting: service.sendWaiting,
      finishing: service.sendFinishing,
      percent: service.sendPercent,
      itemIndex: service.sendItemIndex,
      totalItems: service.sendTotalItems,
      itemName: service.sendItemName,
      peerName: service.sendPeerName
    })
    service.pillTone = "info"
    service.pillCanCancel = true
    service.pillVisible = true
  }

  function _syncReceiver() {
    if (service.receiveEnabled) {
      if (!receiveProc.running) {
        service.receiveState = "starting"
        service.receiveDetail = ""
        receiveProc.command = ["node", service.workerPath, "receive-daemon"]
        receiveProc.stdinEnabled = true
        receiveProc.running = true
      }
    } else {
      if (receiveProc.running) receiveProc.running = false
      service.receiveState = "off"
      service.receiveDetail = ""
    }
  }

  function retryReceive() {
    if (!service.receiveEnabled) return false
    if (receiveProc.running) {
      receiveProc.write(JSON.stringify({ type: "retry" }) + "\n")
    } else {
      service._syncReceiver()
    }
    service.refreshStatus()
    return true
  }

  function refreshStatus() {
    if (statusProc.running) return false
    statusProc.outText = ""
    statusProc.command = ["node", service.workerPath, "status"]
    statusProc.running = true
    return true
  }

  function startSendClipboard() {
    if (!service.sendEnabled) {
      service.notify("failure", "Tailnet Send is turned off in Omakast Settings")
      return false
    }
    if (service.sending) {
      service.notify("failure", "A transfer is already running.")
      return false
    }
    if (clipProc.running) return true
    clipProc.outText = ""
    clipProc.command = ["wl-paste", "--type", "text/uri-list"]
    clipProc.running = true
    return true
  }

  function startSendPicker() {
    if (!service.sendEnabled) {
      service.notify("failure", "Tailnet Send is turned off in Omakast Settings")
      return false
    }
    if (service.sending) {
      service.notify("failure", "A transfer is already running.")
      return false
    }
    if (pickFilesProc.running) return true
    pickFilesProc.outText = ""
    pickFilesProc.command = ["node", service.workerPath, "pick-files"]
    pickFilesProc.running = true
    return true
  }

  function chooseReceiveFolder(callback) {
    if (pickFolderProc.running) return false
    pickFolderProc.outText = ""
    pickFolderProc.cb = callback || null
    pickFolderProc.command = ["node", service.workerPath, "pick-folder"]
    pickFolderProc.running = true
    return true
  }

  function startSendPaths(paths) {
    if (!service.sendEnabled) {
      service.notify("failure", "Tailnet Send is turned off in Omakast Settings")
      return false
    }
    if (service.sending) {
      service.notify("failure", "A transfer is already running.")
      return false
    }
    var list = Array.isArray(paths) ? paths : []
    if (list.length === 0) {
      service.notify("failure", "No files to send.")
      return false
    }
    if (planProc.running) return false
    planProc.outText = ""
    planProc.pendingInput = JSON.stringify({ paths: list })
    planProc.command = ["node", service.workerPath, "plan"]
    planProc.stdinEnabled = true
    planProc.running = true
    return true
  }

  function _afterPlan(plan) {
    if (!plan || !plan.ok || !Array.isArray(plan.items) || plan.items.length === 0) {
      service.notify("failure", "No files to send.")
      return
    }
    service.pendingItems = plan.items
    service.pendingSkipped = Number(plan.skippedCount || 0)
    // Refresh peers then dispatch to default device or open picker.
    if (sendPeersProc.running) sendPeersProc.running = false
    sendPeersProc.outText = ""
    sendPeersProc.command = ["node", service.workerPath, "status"]
    sendPeersProc.running = true
  }

  function _afterSendPeers(st) {
    service._applyStatus(st)
    if (!st || st.toolMissing) {
      service.pendingItems = []
      service.notify("failure", "Tailscale is not installed.")
      return
    }
    if (!st.isRunning) {
      service.pendingItems = []
      service.notify("failure", "Tailscale is not running.")
      return
    }
    var eligible = Array.isArray(st.peers) ? st.peers : []
    if (eligible.length === 0) {
      service.pendingItems = []
      service.notify("failure", "None of your devices can receive files right now.")
      return
    }
    var defId = service.settings ? String(service.settings.defaultDeviceId || "") : ""
    if (defId) {
      for (var i = 0; i < eligible.length; i++) {
        if (eligible[i].id === defId) {
          service._beginSendToPeer(eligible[i])
          return
        }
      }
    }
    service.changed()
    service.openPickerRequested()
  }

  function _beginSendToPeer(peer) {
    if (!peer || !service.pendingItems || service.pendingItems.length === 0) return false
    var payload = JSON.stringify({
      peer: peer,
      items: service.pendingItems,
      skippedCount: service.pendingSkipped
    })
    service.pendingItems = []
    service.pendingSkipped = 0
    service.sending = true
    service.sendWaiting = false
    service.sendFinishing = false
    service.sendPercent = 0
    service.sendItemIndex = 1
    service.sendTotalItems = 1
    service.sendItemName = ""
    service.sendPeerName = String(peer.name || "device")
    service._updateSendPill()
    // Also re-probe receiver when a send runs (per spec 4.4).
    if (service.receiveStopped) service.retryReceive()
    sendProc.pendingInput = payload
    sendProc.command = ["node", service.workerPath, "send"]
    sendProc.stdinEnabled = true
    sendProc.running = true
    service.changed()
    return true
  }

  function cancelSend() {
    if (!service.sending) {
      service.notify("info", "No active Tailnet transfer to cancel.")
      return false
    }
    service.sending = false
    service.pillCanCancel = false
    if (sendProc.running) sendProc.running = false
    service._showTransientPill("Tailnet transfer cancelled", "info")
    service.changed()
    return true
  }

  function revealLastReceived() {
    if (!service.lastReceivedPath) {
      service.notify("failure", "No received file to reveal yet.")
      return false
    }
    var idx = service.lastReceivedPath.lastIndexOf("/")
    var dir = idx > 0 ? service.lastReceivedPath.slice(0, idx) : service.lastReceivedPath
    Quickshell.execDetached(["xdg-open", dir])
    return true
  }

  function revealUnconfirmed() {
    if (!service.unconfirmedDir) return false
    Quickshell.execDetached(["xdg-open", service.unconfirmedDir])
    return true
  }

  function pickerSections(query) {
    return Tailnet.pickerSections(
      service.peers,
      query,
      service.pendingItems ? service.pendingItems.length : 0,
      service.settings ? service.settings.defaultDeviceId : ""
    )
  }

  function pickerActions(rowId) {
    if (String(rowId || "").indexOf("tailnet:peer:") !== 0) return []
    return [{ id: "open", title: "Send Here", shortcut: "↵" }]
  }

  function pickerInfo(rowId) {
    var peer = service._peerByRow(rowId)
    if (!peer) return []
    return [
      { label: "Device", value: peer.name },
      { label: "OS", value: peer.os || "Unknown" },
      { label: "Connection", value: peer.isRelayed ? "Relayed" : "Direct" }
    ]
  }

  function pickerPerform(action, rowId) {
    var peer = service._peerByRow(rowId)
    if (!peer) return { close: true }
    service._beginSendToPeer(peer)
    return { close: true }
  }

  function _peerByRow(rowId) {
    var raw = String(rowId || "")
    if (raw.indexOf("tailnet:peer:") !== 0) return null
    var id = raw.slice(13)
    for (var i = 0; i < service.peers.length; i++) {
      if (service.peers[i] && service.peers[i].id === id) return service.peers[i]
    }
    return null
  }

  function _applyStatus(st) {
    if (!st || typeof st !== "object") return
    service.statusLoaded = true
    service.toolMissing = !!st.toolMissing
    service.tailscaleRunning = !!st.isRunning
    service.peers = Array.isArray(st.peers) ? st.peers : []
    service.otherReader = !!st.otherReader
    service.unconfirmedCount = Number(st.unconfirmedCount || 0)
    if (typeof st.unconfirmedDir === "string") service.unconfirmedDir = st.unconfirmedDir
    if (typeof st.lastReceivedPath === "string") service.lastReceivedPath = st.lastReceivedPath
    if (typeof st.defaultReceiveDir === "string") service.defaultReceiveDir = st.defaultReceiveDir
    if (service.toolMissing) service.sendStatusText = "Tailscale is not installed"
    else if (!service.tailscaleRunning) service.sendStatusText = "Tailscale is not running"
    else if (service.peers.length === 0) service.sendStatusText = "Ready (no eligible devices online)"
    else service.sendStatusText = "Ready (" + service.peers.length + (service.peers.length === 1 ? " device)" : " devices)")
    service.changed()
  }

  Timer {
    id: pillHideTimer
    interval: 5000
    onTriggered: service.pillVisible = false
  }

  Process {
    id: statusProc
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: statusProc.outText = String(text || "") }
    onExited: {
      try { service._applyStatus(JSON.parse(statusProc.outText || "{}")) } catch (e) {}
    }
  }

  Process {
    id: sendPeersProc
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: sendPeersProc.outText = String(text || "") }
    onExited: {
      var parsed = null
      try { parsed = JSON.parse(sendPeersProc.outText || "{}") } catch (e) {}
      service._afterSendPeers(parsed)
    }
  }

  Process {
    id: clipProc
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: clipProc.outText = String(text || "") }
    onExited: function(code) {
      var paths = code === 0 ? Tailnet.parseUriList(clipProc.outText) : []
      if (paths.length === 0) {
        service.notify("failure", "No copied files on the clipboard.")
        return
      }
      service.startSendPaths(paths)
    }
  }

  Process {
    id: pickFilesProc
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: pickFilesProc.outText = String(text || "") }
    onExited: {
      var res = null
      try { res = JSON.parse(pickFilesProc.outText || "{}") } catch (e) {}
      if (!res || !res.ok) {
        service.notify("failure", (res && res.error) || "Could not open file chooser.")
        return
      }
      if (res.cancelled || !Array.isArray(res.paths) || res.paths.length === 0) return
      service.startSendPaths(res.paths)
    }
  }

  Process {
    id: pickFolderProc
    property string outText: ""
    property var cb: null
    stdout: StdioCollector { onStreamFinished: pickFolderProc.outText = String(text || "") }
    onExited: {
      var fn = pickFolderProc.cb
      pickFolderProc.cb = null
      var res = null
      try { res = JSON.parse(pickFolderProc.outText || "{}") } catch (e) {}
      if (res && res.ok && !res.cancelled && Array.isArray(res.paths) && res.paths.length > 0 && typeof fn === "function") {
        fn(res.paths[0])
      }
    }
  }

  Process {
    id: planProc
    property string outText: ""
    property string pendingInput: ""
    stdout: StdioCollector { onStreamFinished: planProc.outText = String(text || "") }
    onStarted: {
      if (planProc.stdinEnabled) {
        write(planProc.pendingInput)
        planProc.pendingInput = ""
        planProc.stdinEnabled = false
      }
    }
    onExited: {
      var parsed = null
      try { parsed = JSON.parse(planProc.outText || "{}") } catch (e) {}
      service._afterPlan(parsed)
    }
  }

  Process {
    id: sendProc
    property string pendingInput: ""
    stdout: SplitParser {
      onRead: function(line) {
        var ev = null
        try { ev = JSON.parse(String(line || "")) } catch (e) { return }
        if (!ev || !ev.type) return
        if (ev.type === "start") {
          service.sendTotalItems = Number(ev.totalItems || 1)
          service.sendPeerName = String(ev.peerName || service.sendPeerName)
          service._updateSendPill()
        } else if (ev.type === "progress") {
          service.sendItemIndex = Number(ev.itemIndex || 1)
          service.sendTotalItems = Number(ev.totalItems || 1)
          service.sendItemName = String(ev.itemName || "")
          service.sendPercent = Number(ev.percent || 0)
          service.sendFinishing = !!ev.finishing
          service.sendWaiting = !!ev.waiting
          service._updateSendPill()
        } else if (ev.type === "done") {
          service.sending = false
          service._showTransientPill(ev.summary || "Sent files", "success")
          service.changed()
        } else if (ev.type === "error") {
          service.sending = false
          service._showTransientPill(ev.message || "Could not send files.", "failure")
          service.changed()
        } else if (ev.type === "cancelled") {
          service.sending = false
          service._showTransientPill("Tailnet transfer cancelled", "info")
          service.changed()
        }
      }
    }
    onStarted: {
      if (sendProc.stdinEnabled) {
        write(sendProc.pendingInput)
        sendProc.pendingInput = ""
        sendProc.stdinEnabled = false
      }
    }
    onExited: {
      if (service.sending) {
        service.sending = false
        service.pillCanCancel = false
        service.changed()
      }
    }
  }

  Process {
    id: receiveProc
    stdout: SplitParser {
      onRead: function(line) {
        var ev = null
        try { ev = JSON.parse(String(line || "")) } catch (e) { return }
        if (!ev || !ev.type) return
        if (ev.type === "status") {
          service.receiveState = String(ev.state || "waiting")
          service.receiveMode = String(ev.mode || "r2")
          service.receiveDetail = String(ev.detail || "")
          service.otherReader = !!ev.otherReader
          service.unconfirmedCount = Number(ev.unconfirmedCount || 0)
          if (typeof ev.lastReceivedPath === "string" && ev.lastReceivedPath) {
            service.lastReceivedPath = ev.lastReceivedPath
          }
          service.changed()
        } else if (ev.type === "progress" && !service.sending) {
          service.pillText = "Receiving files \u00b7 " + Math.max(0, Math.min(99, Number(ev.percent || 0))) + " %"
          service.pillTone = "info"
          service.pillCanCancel = false
          service.pillVisible = true
        } else if (ev.type === "received") {
          if (typeof ev.lastPath === "string" && ev.lastPath) service.lastReceivedPath = ev.lastPath
          if (!service.sending) {
            var count = Number(ev.count || 1)
            service._showTransientPill(count === 1 ? "Received 1 file via Tailnet" : ("Received " + count + " files via Tailnet"), "success")
          }
          service.changed()
        }
      }
    }
    onStarted: {
      if (receiveProc.stdinEnabled) {
        write(JSON.stringify({
          receiveDir: service.settings ? (service.settings.receiveDir || "") : ""
        }) + "\n")
      }
    }
    onExited: {
      if (service.receiveEnabled) {
        service.receiveState = "paused"
        service.receiveDetail = "Receiver stopped unexpectedly"
        service.changed()
      }
    }
  }
}
