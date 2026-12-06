import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import "../core/Rpc.js" as Rpc
import "../core/RootSearch.js" as RootSearch
import "../core/Frecency.js" as Frecency
import "CustomConfig.js" as CustomConfig
import "Quicklinks.js" as Quicklinks
import "Snippets.js" as Snippets
import "WindowSwitcher.js" as WindowSwitcher
import "AppFocus.js" as AppFocus
import "WindowManagement.js" as WindowManagement
import "Downloads.js" as Downloads
import "EditorCommands.js" as EditorCommands
import "spotify/SpotifyModel.js" as SpotifyModel
import "Tailnet.js" as Tailnet

Item {
  id: bridge

  required property var backend
  property var launcher: null

  property bool _everOpened: false
  property bool settingsOpen: false
  property string activeTab: "general"
  property int _configTick: 0

  readonly property var features: customStore.features
  readonly property var hotkeys: customStore.hotkeys
  readonly property var quicklinks: customStore.quicklinks
  readonly property var snippets: customStore.snippets
  readonly property bool displayHyperSymbol: customStore.displayHyperSymbol
  readonly property var behavior: customStore.behavior
  readonly property var windowManagement: customStore.windowManagement
  readonly property var downloads: customStore.downloads
  readonly property var quitProtection: customStore.quitProtection
  // The dictation service itself (state, levels, engine), for the pill and Settings.
  readonly property var dictation: dictationService
  readonly property var dictationSettings: customStore.dictation
  // spotify/SpotifyService.qml, or null while the Spotify feature is off.
  readonly property var spotify: spotifyLoader.item
  readonly property var spotifySettings: (customStore && customStore.spotify) ? customStore.spotify : SpotifyModel.DEFAULT_SETTINGS
  // TailnetService.qml, or null while both tailnetSend and tailnetReceive are off.
  readonly property var tailnet: tailnetLoader.item
  readonly property var tailnetSettings: (customStore && customStore.tailnet) ? customStore.tailnet : Tailnet.DEFAULT_SETTINGS
  readonly property string dictationMode: customStore.dictation.mode
  readonly property string homeDir: (bridge.backend && bridge.backend.paths && bridge.backend.paths.home) || Quickshell.env("HOME") || ""
  readonly property string editorRecentPath: EditorCommands.recentPath(bridge.homeDir, Quickshell.env("XDG_STATE_HOME"))
  readonly property string editorNotesDir: EditorCommands.notesDir(bridge.homeDir)
  // What omacast-editor opened lately, and the Markdown files in ~/Notes.
  property var editorRecent: []
  property var editorNotes: []
  readonly property string pastePlainPath: decodeURIComponent(Qt.resolvedUrl("../bin/omacast-paste-plain").toString().replace(/^file:\/\//, ""))
  readonly property string kbdBacklightPath: decodeURIComponent(Qt.resolvedUrl("../bin/omacast-kbd-backlight").toString().replace(/^file:\/\//, ""))
  readonly property var downloadStatus: downloadService.statusData
  readonly property var runningAppSet: AppFocus.runningAppClassSet(windowSource.entries)
  readonly property int quicklinksRevision: customStore.quicklinksRevision
  readonly property int snippetsRevision: customStore.snippetsRevision
  readonly property var windows: windowSource.entries
  readonly property var conflicts: CustomConfig.findHotkeyConflicts(customStore.hotkeys)
  readonly property string luaPreview: hotkeyService.luaPreview
  readonly property string lastHotkeyError: hotkeyService.lastError

  property var hyperKeyStatus: ({ active: false, tapAction: "", summary: "Checking\u2026" })

  property string toastStyle: ""
  property string toastMessage: ""

  // customRevision moves when Omakast's own config changes. commandsRevision
  // also moves on every store write (a launch records frecency) and candidate
  // rebuild, so only views that list commands should follow it.
  readonly property int customRevision: customStore.revision + bridge._configTick
  readonly property int commandsRevision: bridge.customRevision + (bridge.backend ? bridge.backend.storeRevision + bridge.backend.candidatesRevision : 0)
  readonly property int revision: bridge.commandsRevision

  // Window class key -> icon of the app that owns it, from the app candidates.
  readonly property var windowIconMap: bridge._windowIconMapFor(bridge.backend ? (bridge.backend.allCandidates || bridge.backend.candidates) : null, bridge.backend ? bridge.backend.candidatesRevision : 0)
  property var _lookedUpIcons: Object.create(null)
  onWindowIconMapChanged: bridge._lookedUpIcons = Object.create(null)

  function openSettings(tab) {
    if (tab) bridge.activeTab = String(tab)
    bridge.settingsOpen = true
  }

  function closeSettings() {
    bridge.settingsOpen = false
  }

  function toggleSettings(tab) {
    if (bridge.settingsOpen) bridge.closeSettings()
    else bridge.openSettings(tab)
  }

  function showToast(style, msg) {
    bridge.toastStyle = String(style || "info")
    bridge.toastMessage = String(msg || "")
    if (bridge.toastMessage) toastTimer.restart()
    else toastTimer.stop()
  }

  function formatHyprKey(qtKey, qtModifiers) {
    return CustomConfig.formatHyprKey(qtKey, qtModifiers)
  }

  function _callSafe(method, data) {
    if (!bridge.backend) return null
    var r = bridge.backend.callSync(method, data === undefined ? null : data)
    return r && r.ok ? r.data : null
  }

  function _hotkeyResult() {
    return {
      hotkeys: customStore.hotkeys,
      conflicts: CustomConfig.findHotkeyConflicts(customStore.hotkeys),
      luaPreview: hotkeyService.luaPreview,
      lastHotkeyError: hotkeyService.lastError
    }
  }

  function getState() {
    var ready = !!(bridge.backend && bridge.backend.ready)
    var info = bridge._callSafe("system.info", null) || ({})
    if (bridge.backend) {
      info = Object.assign({}, info, {
        totalCandidates: bridge.backend.allCandidates ? bridge.backend.allCandidates.length : (info.candidates || 0)
      })
    }
    return {
      features: customStore.features,
      hotkeys: customStore.hotkeys,
      conflicts: CustomConfig.findHotkeyConflicts(customStore.hotkeys),
      config: bridge.backend ? bridge.backend.config : null,
      general: ready ? bridge._callSafe("settings.getGeneralSettings", null) : null,
      paths: bridge.backend ? bridge.backend.paths : null,
      hotkeysFile: hotkeyService.targetPath,
      customConfigFile: customStore.path,
      luaPreview: hotkeyService.luaPreview,
      lastHotkeyError: hotkeyService.lastError,
      behavior: customStore.behavior,
      windowManagement: customStore.windowManagement,
      downloads: customStore.downloads,
      quitProtection: customStore.quitProtection,
      dictation: customStore.dictation,
      dictationStatus: bridge.dictationStatus(),
      snippetsCount: customStore.snippets ? customStore.snippets.length : 0,
      info: info,
      db: ready ? bridge._callSafe("system.healthDatabase", null) : null
    }
  }

  function setFeature(key, enabled) {
    if (key === "spotify" && !enabled) bridge._stopSpotifyServices()
    var features = customStore.setFeature(key, enabled)
    if (CustomConfig.featureGatesHotkeys(key)) hotkeyService.syncAndReload()
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { features: features })
    return { features: features }
  }

  function updateConfig(patch) {
    var next = customStore.updateConfig(patch)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.configChanged", next)
    return next
  }

  function setHotkey(id, combo) {
    customStore.setHotkey(id, combo)
    hotkeyService.syncAndReload()
    var res = bridge._hotkeyResult()
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.hotkeysChanged", { hotkeys: res.hotkeys })
    return res
  }

  function removeHotkey(id) {
    customStore.removeHotkey(id)
    hotkeyService.syncAndReload()
    var res = bridge._hotkeyResult()
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.hotkeysChanged", { hotkeys: res.hotkeys })
    return res
  }

  function reloadHotkeys() {
    hotkeyService.syncAndReload()
    return bridge._hotkeyResult()
  }

  function setDisplayHyperSymbol(enabled) {
    var val = customStore.setDisplayHyperSymbol(!!enabled)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { hyperKey: { displaySymbol: val } })
    return { displaySymbol: val }
  }

  function setBehavior(patch) {
    var val = customStore.setBehavior(patch)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { behavior: val })
    return { behavior: val }
  }

  function setWindowManagement(patch) {
    var val = customStore.setWindowManagement(patch)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { windowManagement: val })
    return { windowManagement: val }
  }

  function setQuitProtection(patch) {
    var val = customStore.setQuitProtection(patch)
    hotkeyService.syncAndReload()
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { quitProtection: val })
    return { quitProtection: val }
  }

  function setDictation(patch) {
    var val = customStore.setDictation(patch)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { dictation: val })
    return { dictation: val }
  }

  // A switched-off feature leaves the service disabled, so these start nothing.
  function dictationToggle() { return dictationService.toggle() }
  function dictationPress() { return dictationService.press() }
  function dictationRelease() { return dictationService.release() }

  // What was said (the service's lastText) stays out of it.
  function dictationStatus() {
    return {
      enabled: dictationService.enabled,
      state: dictationService.state,
      active: dictationService.active,
      available: dictationService.available,
      probed: dictationService.probed,
      engine: dictationService.modelLabel,
      daemonWarm: dictationService.daemonWarm,
      lastError: dictationService.lastError,
      mode: customStore.dictation.mode,
      destination: customStore.dictation.destination
    }
  }

  function _launchEditor(action, path) {
    if (customStore.features.markdownEditor === false) return { close: true }
    // Shows an OSD instead when omacast-editor is not installed.
    Util.execArgv(EditorCommands.launchArgv(action, path))
    return { close: true }
  }

  function editorNewNote() {
    return bridge._launchEditor("new-note", "")
  }

  function openNotesFolder() {
    if (customStore.features.markdownEditor === false) return { close: true }
    Util.execArgv(EditorCommands.notesFolderArgv(bridge.editorNotesDir))
    return { close: true }
  }

  function refreshEditorFiles() {
    if (recentFile.path) recentFile.reload()
    if (!bridge.editorNotesDir || notesListProc.running) return false
    notesListProc.command = EditorCommands.notesListArgv(bridge.editorNotesDir)
    notesListProc.running = true
    return true
  }

  function _setEditorFiles(recent, notes) {
    if (JSON.stringify(recent) === JSON.stringify(bridge.editorRecent) && JSON.stringify(notes) === JSON.stringify(bridge.editorNotes)) return
    bridge.editorRecent = recent
    bridge.editorNotes = notes
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("editor.filesChanged", null)
  }

  function editorSearch(query) {
    return EditorCommands.sections(bridge.editorRecent, bridge.editorNotes, query, bridge.homeDir)
  }

  function editorActions(rowId) {
    if (!EditorCommands.fileForRow(rowId, bridge.editorRecent, bridge.editorNotes)) throw new Error("That file is no longer listed")
    return EditorCommands.actionsFor()
  }

  function editorInfo(rowId) {
    return EditorCommands.infoFor(EditorCommands.fileForRow(rowId, bridge.editorRecent, bridge.editorNotes), bridge.homeDir)
  }

  // Only a file the lists hold is opened, whatever id the caller sends.
  function editorAction(action, rowId) {
    var file = EditorCommands.fileForRow(rowId, bridge.editorRecent, bridge.editorNotes)
    if (!file) throw new Error("That file is no longer listed")
    if (action === "open") return bridge._launchEditor("open", file.path)
    if (action === "show-in-folder") {
      Util.execArgv(["xdg-open", EditorCommands.dirName(file.path)])
      return { close: true }
    }
    throw new Error("Unknown editor action " + action)
  }

  function _runKbdBacklight(args) {
    if (kbdBacklightProc.running) kbdBacklightProc.running = false
    kbdBacklightProc.outText = ""
    kbdBacklightProc.command = [bridge.kbdBacklightPath].concat(args)
    kbdBacklightProc.running = true
  }

  function pastePlainText(delay) {
    if (customStore.features.pastePlainText === false) return { close: true }
    var d = Number(delay)
    if (!isFinite(d) || d < 0 || d > 2) d = 0.15
    Quickshell.execDetached([bridge.pastePlainPath, "--delay", String(d)])
    return { close: true }
  }

  function runBuiltinAction(action, data) {
    if (action === "paste-plain-text") return bridge.pastePlainText(0.15)
    if (action === "toggle-quit-protection") {
      var on = customStore.features.quitProtection === false
      bridge.setFeature("quitProtection", on)
      return { close: true, hud: on ? "Quit Protection On" : "Quit Protection Off" }
    }
    if (action === "dictation-toggle") {
      bridge.dictationToggle()
      return { close: true }
    }
    if (action === "spotify-play-pause" || action === "spotify-next" || action === "spotify-prev") {
      bridge._spotify()
      return bridge.spotifyTransport(action) ? { close: true } : { toast: { style: "failure", title: "The Spotify player is not running" } }
    }
    if (action === "editor-new-note") return bridge.editorNewNote()
    if (action === "editor-open-file") return bridge._launchEditor("open-dialog", "")
    if (action === "editor-notes-folder") return bridge.openNotesFolder()
    if (action === "tailnet-send-selection" || action === "tailnet-send-clipboard") {
      bridge._tailnetSend().startSendClipboard()
      return { close: true }
    }
    if (action === "tailnet-send-file") {
      bridge._tailnetSend().startSendPicker()
      return { close: true }
    }
    if (action === "tailnet-cancel-transfer") {
      bridge._tailnetSend().cancelSend()
      return { close: true }
    }
    if (action === "tailnet-reveal-last-received") {
      bridge._tailnetReceive().revealLastReceived()
      return { close: true }
    }
    if (action === "kbd-backlight-toggle") {
      bridge._runKbdBacklight(["toggle"])
      return { close: true }
    }
    if (action === "kbd-backlight-set") {
      var rawPct = String((data && data.arguments && data.arguments.percent) || "").replace(/%/g, "").trim()
      if (!/^\d{1,3}$/.test(rawPct) || Number(rawPct) > 100) {
        return { toast: { style: "failure", title: "Enter a number between 0 and 100" } }
      }
      bridge._runKbdBacklight(["set", rawPct])
      return { close: true }
    }
    throw new Error("Unknown built-in action " + action)
  }

  function windowManagementCandidates() {
    return WindowManagement.candidates()
  }

  function runWindowAction(slug) {
    windowManager.execute(slug)
    return { close: true }
  }

  function setSpotify(patch) {
    var val = customStore.setSpotify(patch)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { spotify: val })
    return { spotify: val }
  }

  function setTailnet(patch) {
    var val = customStore.setTailnet(patch)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { tailnet: val })
    return { tailnet: val }
  }

  function _tailnetSend() {
    if (!(customStore && customStore.features && customStore.features.tailnetSend === true)) {
      throw new Error("Tailnet Send is turned off in Omakast Settings")
    }
    var service = bridge.tailnet
    if (!service) throw new Error("Tailnet is still starting")
    return service
  }

  function _tailnetReceive() {
    if (!(customStore && customStore.features && customStore.features.tailnetReceive === true)) {
      throw new Error("Tailnet Auto-Receive is turned off in Omakast Settings")
    }
    var service = bridge.tailnet
    if (!service) throw new Error("Tailnet is still starting")
    return service
  }

  function tailnetSearch(query) {
    var service = bridge.tailnet
    return service ? service.pickerSections(query) : []
  }

  function tailnetActions(rowId) {
    return bridge._tailnetSend().pickerActions(rowId)
  }

  function tailnetInfo(rowId) {
    return bridge._tailnetSend().pickerInfo(rowId)
  }

  function tailnetAction(action, rowId) {
    return bridge._tailnetSend().pickerPerform(action, rowId)
  }

  // Switched off, Spotify leaves nothing running: the player services it started stop with it.
  function _stopSpotifyServices() {
    if (bridge.spotify && bridge.spotify.servicesUp) Quickshell.execDetached([bridge.spotify.setupPath, "stop"])
  }

  // The loaded Spotify service. Throws while the feature is off.
  function _spotify() {
    if (!(customStore && customStore.features && customStore.features.spotify === true)) throw new Error("Spotify is turned off in Omakast Settings")
    var service = bridge.spotify
    if (!service) throw new Error("Spotify is still starting")
    return service
  }

  // Play/Pause, Next and Previous go straight to the Soloist player over
  // MPRIS: they start no process. False when the player is not running.
  function spotifyTransport(action) {
    if (action === "spotify-next") return bridge.spotify ? bridge.spotify.next() : false
    if (action === "spotify-prev") return bridge.spotify ? bridge.spotify.previous() : false
    return bridge.spotify ? bridge.spotify.playPause() : false
  }

  function spotifyHotkey(action) {
    if (!bridge.spotifyTransport(action) && bridge.launcher) bridge.launcher.hud("Spotify Player Not Running")
  }

  function spotifySearch(query, view) {
    var service = bridge.spotify
    return service ? service.sections(SpotifyModel.routeOf(view), query) : []
  }

  function spotifyActions(rowId) {
    return bridge._spotify().actionsFor(rowId)
  }

  function spotifyInfo(rowId) {
    return bridge._spotify().infoFor(rowId)
  }

  function spotifyAction(action, rowId, confirmed) {
    var outcome = bridge._spotify().perform(action, rowId, confirmed)
    if (!outcome.settings) return outcome
    bridge.openSettings("features")
    return { close: true }
  }

  function setDownloads(patch) {
    var val = customStore.setDownloads(patch)
    if (bridge.backend && bridge.backend.emit) bridge.backend.emit("custom.stateChanged", { downloads: val })
    return { downloads: val }
  }

  function downloadCandidates() {
    return Downloads.candidates()
  }

  function refreshDownloadStatus() {
    return downloadService.refreshStatus()
  }

  function runDownloadCommand(action, inlineSource) {
    return downloadService.runCommand(action, inlineSource)
  }

  function mutateDownloadQueue(subcmd, arg) {
    downloadService.queueMutate(subcmd, arg)
  }

  function downloadsSearch(query) {
    return Downloads.statusSections(downloadService.statusData, query)
  }

  function downloadsDetail(rowId) {
    return Downloads.detailFor(rowId, downloadService.statusData)
  }

  function _findDownloadQueueItem(rowId) {
    var qid = String(rowId || "").replace(/^dlqueue:/, "")
    var list = (downloadService.statusData && downloadService.statusData.queue) || []
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === qid) return list[i]
    }
    return null
  }

  function _findDownloadJob(rowId) {
    var jid = String(rowId || "").replace(/^dljob:/, "")
    var list = (downloadService.statusData && downloadService.statusData.jobs) || []
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === jid) return list[i]
    }
    return null
  }

  function downloadsActions(rowId) {
    var id = String(rowId || "")
    if (id === "dl:bonding") {
      return [
        { id: "open", title: "Open Download Settings", primary: true },
        { id: "refresh", title: "Refresh Status" }
      ]
    }
    if (id === "dl:action:run-distill") {
      return [
        { id: "open", title: "Run Distill Now", primary: true },
        { id: "refresh", title: "Refresh Status" }
      ]
    }
    if (id.indexOf("dlqueue:") === 0) {
      var item = bridge._findDownloadQueueItem(id)
      var qActs = []
      if (item && item.outputPath) qActs.push({ id: "open", title: "Open Saved File", primary: true })
      qActs.push({ id: (item && item.outputPath) ? "open-url" : "open", title: "Open URL in Browser", primary: !(item && item.outputPath) })
      qActs.push({ id: "copy-url", title: "Copy URL" })
      if (item && item.status === "running") qActs.push({ id: "cancel-active", title: "Cancel Active Downloads", destructive: true })
      qActs.push({ id: "remove", title: "Remove from Queue", destructive: true })
      qActs.push({ id: "clear-done", title: "Clear Finished Items" })
      return qActs
    }
    var job = bridge._findDownloadJob(id)
    var jActs = []
    if (job && job.outputPath) jActs.push({ id: "open", title: "Open Saved File", primary: true })
    if (job && job.url) {
      jActs.push({ id: (job && job.outputPath) ? "open-url" : "open", title: "Open Source URL", primary: !(job && job.outputPath) })
      jActs.push({ id: "copy-url", title: "Copy URL" })
    }
    if (!jActs.length) jActs.push({ id: "open", title: "Open Download Settings", primary: true })
    else jActs.push({ id: "open-settings", title: "Open Download Settings" })
    if (job && job.status === "running") jActs.push({ id: "cancel-active", title: "Cancel Active Downloads", destructive: true })
    return jActs
  }

  function downloadsInfo(rowId) {
    var d = bridge.downloadsDetail(rowId)
    return (d && d.info) ? d.info : []
  }

  function downloadsAction(action, rowId) {
    var act = String(action || "open")
    var id = String(rowId || "")
    if (act === "refresh") {
      downloadService.refreshStatus()
      return { toast: { style: "success", title: "Refreshing network & tool status\u2026" } }
    }
    if (act === "open-settings") {
      bridge.openSettings("downloads")
      return { close: true }
    }
    if (act === "clear-done") {
      downloadService.queueMutate("queue-clear-done", "")
      return { toast: { style: "success", title: "Clearing finished queue items\u2026" } }
    }
    if (id === "dl:bonding") {
      bridge.openSettings("downloads")
      return { close: true }
    }
    if (id === "dl:action:run-distill") {
      return bridge.runDownloadCommand("run-distill", "")
    }
    if (act === "cancel-active" || act === "download:cancel-active") {
      return bridge.runDownloadCommand("cancel-active", "")
    }
    var isQueue = id.indexOf("dlqueue:") === 0
    var entry = isQueue ? bridge._findDownloadQueueItem(id) : bridge._findDownloadJob(id)
    if (!entry) throw new Error("Download entry not found")
    if (act === "remove" && isQueue) {
      downloadService.queueMutate("queue-remove", entry.id)
      return { toast: { style: "success", title: "Removed from queue" } }
    }
    if (act === "copy-url" && entry.url) {
      if (bridge.backend) bridge.backend.copyText(entry.url)
      return { close: true, hud: "Copied URL" }
    }
    if (act === "open" && entry.outputPath && String(entry.outputPath).charAt(0) === "/") {
      Quickshell.execDetached(["xdg-open", String(entry.outputPath)])
      return { close: true }
    }
    if ((act === "open" || act === "open-url") && entry.url && /^https?:\/\//i.test(entry.url) && Downloads.validatePublicUrl(entry.url).ok) {
      Quickshell.execDetached(["omarchy-launch-browser", entry.url])
      return { close: true }
    }
    if (act === "open") {
      bridge.openSettings("downloads")
      return { close: true }
    }
    throw new Error("Unknown downloads action: " + act)
  }

  function isAppRunning(candidate) {
    return AppFocus.isAppRunning(candidate, bridge.runningAppSet)
  }

  function quitApp(candidate, force) {
    if (!candidate || candidate.kind !== "app") return { toast: { style: "failure", title: "Not an application" } }
    var targets = AppFocus.appTargets(windowSource.entries, candidate.windowKeys)
    if (!targets.addresses.length && !targets.pids.length) {
      return { toast: { style: "failure", title: (candidate.title || "Application") + " is not running" } }
    }
    if (force && targets.pids.length) {
      var argv = ["kill", "-9"]
      for (var p = 0; p < targets.pids.length; p++) argv.push(String(targets.pids[p]))
      Quickshell.execDetached(argv)
      Qt.callLater(function() { windowSource.refresh() })
      return { close: true, hud: "Force Quit " + (candidate.title || "Application") }
    }
    for (var i = 0; i < targets.addresses.length; i++) {
      Hyprland.dispatch("closewindow address:" + targets.addresses[i])
    }
    Qt.callLater(function() { windowSource.refresh() })
    return { close: true, hud: "Quit " + (candidate.title || "Application") }
  }

  function refreshHyperKeyStatus() {
    if (keydStatusProc.running) return false
    keydStatusProc.exitCodeVal = null
    keydStatusProc.outText = ""
    keydStatusProc.running = true
    return true
  }

  function _finishHyperKeyStatus() {
    if (keydStatusProc.exitCodeVal === null || keydStatusProc.outText === null) return
    var lines = String(keydStatusProc.outText || "").split(/\r?\n/)
    var activeStr = String(lines[0] || "inactive").trim()
    var tapLine = String(lines[1] || "").trim()
    keydStatusProc.exitCodeVal = null
    keydStatusProc.outText = null

    var active = activeStr === "active"
    var tapAction = ""
    if (/overload\s*\(\s*hyper\s*,\s*capslock\s*\)/i.test(tapLine)) tapAction = "capslock"
    else if (/overload\s*\(\s*hyper\s*,\s*esc\s*\)/i.test(tapLine)) tapAction = "escape"

    var summary = ""
    if (active) {
      if (tapAction === "capslock") summary = "Active \u2014 Hold: Ctrl+Alt+Shift+Super \u00B7 Tap: Caps Lock"
      else if (tapAction === "escape") summary = "Active \u2014 Hold: Ctrl+Alt+Shift+Super \u00B7 Tap: Escape"
      else if (tapLine) summary = "Active \u2014 " + tapLine
      else summary = "keyd active (no /etc/keyd/default.conf rule found)"
    } else {
      summary = tapLine
        ? ("Inactive (" + activeStr + ") \u2014 " + tapLine)
        : "Not configured (keyd inactive)"
    }

    bridge.hyperKeyStatus = {
      active: active,
      state: activeStr,
      tapAction: tapAction,
      configLine: tapLine,
      summary: summary
    }
  }

  function listCommands() {
    if (!bridge.backend) return []
    var list = bridge.backend.allCandidates || bridge.backend.candidates || []
    var ready = !!bridge.backend.ready
    var allSettings = ready ? (bridge._callSafe("settings.getAllCommandSettings", null) || ({})) : ({})
    // Every frecency entry in one read; frecency.get is one call per command.
    var frecency = ready && typeof bridge.backend.searchContext === "function" ? (bridge.backend.searchContext().frecency || ({})) : ({})
    var nowSec = Date.now() / 1000
    var out = []
    for (var i = 0; i < list.length; i++) {
      var c = list[i]
      if (!c || !c.id) continue
      var cmdSettings = allSettings[c.id] || ({})
      var visited = Object.prototype.hasOwnProperty.call(frecency, c.id) ? frecency[c.id] : null
      out.push({
        id: c.id,
        title: String(c.title || ""),
        subtitle: String(c.subtitle || ""),
        kind: String(c.kind || ""),
        type: String(c.type || ""),
        typeLabel: String(c.typeLabel || ""),
        glyph: String(c.glyph || ""),
        glyphFont: String(c.glyphFont || ""),
        iconName: String(c.iconName || ""),
        alias: cmdSettings.alias ? String(cmdSettings.alias) : "",
        enabled: cmdSettings.enabled !== false,
        favoriteOrder: typeof cmdSettings.favoriteOrder === "number" ? cmdSettings.favoriteOrder : null,
        frecency: visited ? Frecency.score(visited.anchor, nowSec) : 1,
        openedAt: visited ? visited.openedAt : null,
        hotkey: customStore.hotkeys[c.id] || "",
        sourceGroup: CustomConfig.sourceGroupFor(c),
        moduleEnabled: CustomConfig.isCandidateEnabled(c, customStore.features)
      })
    }
    return out
  }

  function toggleFavorite(id) {
    var cmdId = String(id || "")
    var ready = !!(bridge.backend && bridge.backend.ready)
    var current = ready ? bridge._callSafe("settings.getCommandSettings", { commandId: cmdId }) : null
    var action = current && typeof current.favoriteOrder === "number" ? "favorite-remove" : "favorite-add"
    var r = bridge.backend.callSync("rootSearch.performAction", { id: cmdId, action: action, query: "", confirmed: true })
    if (!r.ok) throw new Error(r.error || "Failed to toggle favorite")
    return { id: cmdId, action: action, favorite: action === "favorite-add", result: r.data }
  }

  function resetRanking(id) {
    var cmdId = String(id || "")
    var r = bridge.backend.callSync("rootSearch.performAction", { id: cmdId, action: "reset-ranking", query: "", confirmed: true })
    if (!r.ok) throw new Error(r.error || "Failed to reset ranking")
    return { id: cmdId, result: r.data }
  }

  function clearSearchHistory() {
    if (!bridge.backend || typeof bridge.backend.clearSearchHistory !== "function") {
      throw new Error("clearSearchHistory is not available on backend")
    }
    bridge.backend.clearSearchHistory()
    return { cleared: true }
  }

  function _openDir(dir) {
    if (!dir) throw new Error("Directory path is not available")
    Util.execArgv(["bash", "-c", 'mkdir -p -- "$1" && chmod go-rwx -- "$1" && exec xdg-open "$1"', "omacast-open-dir", dir])
    return { path: dir }
  }

  function openScriptCommandsDir() {
    var dir = bridge.backend && bridge.backend.paths ? bridge.backend.paths.scriptCommands : ""
    return bridge._openDir(dir)
  }

  function openConfigDir() {
    var dir = bridge.backend && bridge.backend.paths ? bridge.backend.paths.config : ""
    return bridge._openDir(dir)
  }

  function _findQuicklink(id) {
    var key = String(id || "").replace(/^quicklink:/, "").trim()
    var list = customStore.quicklinks || []
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === key) return list[i]
    }
    return null
  }

  function quicklinkCandidates() {
    var list = customStore.quicklinks || []
    var out = []
    for (var i = 0; i < list.length; i++) {
      if (list[i]) out.push(Quicklinks.toCandidate(list[i]))
    }
    return out
  }

  function quicklinkActions(candidate) {
    var ql = Quicklinks.actionsFor(candidate)
    var base = RootSearch.actionsFor(candidate).filter(function(a) { return a && a.id !== "open" })
    return ql.concat(base)
  }

  function quicklinkInfo(candidate) {
    return Quicklinks.infoFor(candidate)
  }

  function _syncQuicklinkAlias(cmdId, alias) {
    if (!bridge.backend || typeof bridge.backend.updateCommand !== "function") return
    var nextAlias = String(alias || "").trim().toLowerCase()
    if (/\s/.test(nextAlias)) return
    bridge.backend.updateCommand(cmdId, function(s) {
      if (nextAlias) s.alias = nextAlias
      else delete s.alias
      return s
    })
  }

  function saveQuicklink(payload) {
    var res = customStore.saveQuicklink(payload)
    if (!res.ok) return res
    if (res.previousId && res.previousId !== res.item.id && bridge.backend && typeof bridge.backend.updateCommand === "function") {
      bridge.backend.updateCommand("quicklink:" + res.previousId, function() { return {} })
    }
    bridge._syncQuicklinkAlias("quicklink:" + res.item.id, res.item.alias)
    if (res.hotkeyMigrated) hotkeyService.syncAndReload()
    if (bridge.backend && bridge.backend.emit) {
      bridge.backend.emit("custom.quicklinksChanged", { id: res.item.id, quicklinks: customStore.quicklinks })
      if (res.hotkeyMigrated) bridge.backend.emit("custom.hotkeysChanged", { hotkeys: customStore.hotkeys })
    }
    return res
  }

  function deleteQuicklink(id) {
    var targetId = String(id || "").replace(/^quicklink:/, "").trim()
    var res = customStore.deleteQuicklink(targetId)
    if (!res.ok) return res
    if (bridge.backend && typeof bridge.backend.updateCommand === "function") {
      bridge.backend.updateCommand("quicklink:" + targetId, function() { return {} })
    }
    if (res.removedHotkey) hotkeyService.syncAndReload()
    if (bridge.backend && bridge.backend.emit) {
      bridge.backend.emit("custom.quicklinksChanged", { id: targetId, quicklinks: customStore.quicklinks })
      if (res.removedHotkey) bridge.backend.emit("custom.hotkeysChanged", { hotkeys: customStore.hotkeys })
    }
    return res
  }

  function openQuicklink(id, values) {
    var item = bridge._findQuicklink(id)
    if (!item) return { ok: false, error: "Quicklink not found: " + String(id || "") }
    var res = Quicklinks.buildOpenArgv(item, values || {}, { homeDir: Quickshell.env("HOME") })
    if (!res.ok) return { ok: false, error: res.error || "Could not open quicklink" }
    Util.execArgv(res.argv)
    return { ok: true, id: item.id, target: res.target, argv: res.argv }
  }

  function openQuicklinkCandidate(candidate, data) {
    var item = (candidate && candidate.quicklink) || bridge._findQuicklink(candidate && candidate.run ? candidate.run.id : "")
    if (!item) throw new Error("Quicklink not found")
    var values = (data && data.arguments) || {}
    var res = Quicklinks.buildOpenArgv(item, values, { homeDir: Quickshell.env("HOME") })
    if (!res.ok) throw new Error(res.error || "Could not open quicklink")
    Util.execArgv(res.argv)
    return { close: true }
  }

  function _findSnippet(id) {
    var key = String(id || "").replace(/^snippet:/, "").trim()
    var list = customStore.snippets || []
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === key) return list[i]
    }
    return null
  }

  function snippetCandidates() {
    var list = customStore.snippets || []
    var out = []
    for (var i = 0; i < list.length; i++) {
      var cand = Snippets.toCandidate(list[i])
      if (cand) out.push(cand)
    }
    return out
  }

  function _syncSnippetKeyword(cmdId, keyword) {
    if (!bridge.backend || typeof bridge.backend.updateCommand !== "function") return
    var nextKw = Snippets.normalizeKeyword(keyword)
    bridge.backend.updateCommand(cmdId, function(s) {
      if (nextKw) s.alias = nextKw
      else delete s.alias
      return s
    })
  }

  function saveSnippet(payload) {
    var res = customStore.saveSnippet(payload)
    if (!res.ok) return res
    bridge._syncSnippetKeyword("snippet:" + res.item.id, res.item.keyword)
    if (bridge.backend && bridge.backend.emit) {
      bridge.backend.emit("custom.snippetsChanged", { id: res.item.id, snippets: customStore.snippets })
    }
    return res
  }

  function deleteSnippet(id) {
    var targetId = String(id || "").replace(/^snippet:/, "").trim()
    var res = customStore.deleteSnippet(targetId)
    if (!res.ok) return res
    if (bridge.backend && typeof bridge.backend.updateCommand === "function") {
      bridge.backend.updateCommand("snippet:" + targetId, function() { return {} })
    }
    if (res.removedHotkey) hotkeyService.syncAndReload()
    if (bridge.backend && bridge.backend.emit) {
      bridge.backend.emit("custom.snippetsChanged", { id: targetId, snippets: customStore.snippets })
      if (res.removedHotkey) bridge.backend.emit("custom.hotkeysChanged", { hotkeys: customStore.hotkeys })
    }
    return res
  }

  function snippetSearch(query) {
    return Snippets.searchSections(customStore.snippets, query)
  }

  function snippetActions(rowId) {
    var item = bridge._findSnippet(rowId)
    if (!item) throw new Error("Snippet not found")
    return Snippets.actionsFor(item)
  }

  function snippetDetail(rowId, args) {
    var item = bridge._findSnippet(rowId)
    if (!item) return null
    var exp = Snippets.expandSnippet(item.content, {
      arguments: args || {},
      clipboard: "<clipboard>",
      snippetsByName: customStore.snippets
    })
    return Snippets.detailFor(item, exp.text)
  }

  function _deliverSnippet(item, action, argValues, clipboardText) {
    var expanded = Snippets.expandSnippet(item.content, {
      arguments: argValues || {},
      clipboard: clipboardText || "",
      snippetsByName: customStore.snippets
    })
    if (!bridge.backend) return
    if (action === "copy-snippet") bridge.backend.copyText(expanded.text)
    else bridge.backend.pasteText(expanded.text)
  }

  function openSnippetCandidate(candidate, action, data) {
    if (action === "edit-snippets") {
      bridge.openSettings("snippets")
      return { close: true }
    }
    var item = (candidate && candidate.snippet) || bridge._findSnippet(candidate && candidate.run ? candidate.run.id : (candidate && candidate.id))
    if (!item) throw new Error("Snippet not found")
    var values = (data && data.arguments) || {}
    var defs = Snippets.extractArguments(item.content)
    var missing = RootSearch.missingArgument(defs, values)
    if (missing >= 0) throw new Error("Type " + defs[missing].placeholder.toLowerCase() + " first")

    if (Snippets.needsClipboard(item.content)) {
      clipPasteReadProc.pendingJob = { item: item, action: action, values: values }
      clipPasteReadProc.outText = ""
      clipPasteReadProc.running = false
      clipPasteReadProc.running = true
      return action === "copy-snippet" ? { close: true, hud: "Copied Snippet" } : { close: true }
    }
    bridge._deliverSnippet(item, action, values, "")
    return action === "copy-snippet" ? { close: true, hud: "Copied Snippet" } : { close: true }
  }

  function _windowIconMapFor(candidates) {
    var map = Object.create(null)
    var list = candidates || []
    for (var i = 0; i < list.length; i++) {
      var c = list[i]
      if (!c || c.kind !== "app" || !c.iconName || !c.windowKeys) continue
      for (var k = 0; k < c.windowKeys.length; k++) {
        if (!map[c.windowKeys[k]]) map[c.windowKeys[k]] = c.iconName
      }
    }
    return map
  }

  // The icon of the app that owns the window: first by the app candidates,
  // then by the desktop entry Quickshell finds for the class (hidden entries
  // are not candidates). "" lets the caller fall back to the class name.
  function _windowIcon(entry) {
    var cls = entry && entry.appClass ? String(entry.appClass) : ""
    if (!cls) return ""
    var keys = RootSearch.windowClassKeys(cls)
    for (var i = 0; i < keys.length; i++) {
      if (bridge.windowIconMap[keys[i]]) return bridge.windowIconMap[keys[i]]
    }
    var seen = bridge._lookedUpIcons
    if (seen[cls] === undefined) {
      var found = DesktopEntries.heuristicLookup(cls)
      seen[cls] = found && found.icon ? String(found.icon) : ""
    }
    return seen[cls]
  }

  function _findWindow(rowId) {
    var raw = String(rowId || "")
    var list = windowSource.entries || []
    for (var i = 0; i < list.length; i++) {
      var e = list[i]
      if (e && (e.id === raw || e.address === raw)) return e
    }
    return null
  }

  function refreshWindows() {
    return windowSource.refresh()
  }

  // The raw Hyprland window list when it is current, else null.
  function warmClients(maxAgeMs) {
    return windowSource.isFresh(maxAgeMs) ? windowSource.clients : null
  }

  function windowSearch(query) {
    return WindowSwitcher.searchSections(windowSource.entries, query, bridge._windowIcon)
  }

  function windowActions(rowId) {
    var entry = bridge._findWindow(rowId)
    if (!entry) throw new Error("Window not found")
    return WindowSwitcher.actionsFor(entry)
  }

  function windowInfo(rowId) {
    var entry = bridge._findWindow(rowId)
    if (!entry) throw new Error("Window not found")
    return WindowSwitcher.infoFor(entry)
  }

  function windowAction(action, rowId) {
    var entry = bridge._findWindow(rowId)
    if (!entry) throw new Error("Window not found")
    switch (action) {
      case "open":
        windowSource.focusWindow(entry)
        return { close: true }
      case "move-here":
        windowSource.moveToCurrentWorkspace(entry)
        return { close: true }
      case "copy-title":
        windowSource.copyTitle(entry)
        return { close: true, hud: "Copied to Clipboard" }
      case "close-window":
        windowSource.closeWindow(entry)
        return { toast: { style: "success", title: "Closing " + entry.title } }
    }
    throw new Error("Unknown window action " + action)
  }

  onSettingsOpenChanged: {
    if (bridge.settingsOpen) {
      bridge._everOpened = true
      bridge.refreshHyperKeyStatus()
      if (settingsLoader.status === Loader.Null || settingsLoader.status === Loader.Error) {
        settingsLoader.setSource(Qt.resolvedUrl("SettingsWindow.qml"), { bridge: bridge })
      }
    }
  }

  Component.onCompleted: {
    bridge.refreshHyperKeyStatus()
    if (!bridge.backend || !bridge.backend.registry) return
    Rpc.register(bridge.backend.registry, "custom", {
      getState: function() { return bridge.getState() },
      setFeature: function(data) {
        return bridge.setFeature(String(data && data.key || ""), data ? data.enabled : undefined)
      },
      updateConfig: function(data) { return bridge.updateConfig(data) },
      setHotkey: function(data) {
        return bridge.setHotkey(String(data && data.id || ""), data ? data.combo : "")
      },
      removeHotkey: function(data) {
        return bridge.removeHotkey(String(data && data.id || ""))
      },
      reloadHotkeys: function() { return bridge.reloadHotkeys() },
      listCommands: function() { return bridge.listCommands() },
      toggleFavorite: function(data) {
        return bridge.toggleFavorite(String(data && data.id || ""))
      },
      resetRanking: function(data) {
        return bridge.resetRanking(String(data && data.id || ""))
      },
      clearSearchHistory: function() { return bridge.clearSearchHistory() },
      openScriptCommandsDir: function() { return bridge.openScriptCommandsDir() },
      openConfigDir: function() { return bridge.openConfigDir() },
      listQuicklinks: function() { return customStore.quicklinks },
      saveQuicklink: function(data) {
        var res = bridge.saveQuicklink(data)
        if (!res.ok) throw new Error(res.error || "Failed to save quicklink")
        return res
      },
      deleteQuicklink: function(data) {
        var id = typeof data === "string" ? data : String(data && data.id || "")
        var res = bridge.deleteQuicklink(id)
        if (!res.ok) throw new Error(res.error || "Failed to delete quicklink")
        return res
      },
      openQuicklink: function(data) {
        var id = typeof data === "string" ? data : String(data && data.id || "")
        var values = data && data.arguments ? data.arguments : {}
        var res = bridge.openQuicklink(id, values)
        if (!res.ok) throw new Error(res.error || "Failed to open quicklink")
        return res
      },
      listWindows: function() { return windowSource.entries },
      listSnippets: function() { return customStore.snippets },
      saveSnippet: function(data) {
        var res = bridge.saveSnippet(data)
        if (!res.ok) throw new Error(res.error || "Failed to save snippet")
        return res
      },
      deleteSnippet: function(data) {
        var id = typeof data === "string" ? data : String(data && data.id || "")
        var res = bridge.deleteSnippet(id)
        if (!res.ok) throw new Error(res.error || "Failed to delete snippet")
        return res
      },
      previewSnippet: function(data) {
        var text = String(data && data.content || "")
        return Snippets.expandSnippet(text, {
          arguments: (data && data.arguments) || {},
          clipboard: String(data && data.clipboard !== undefined ? data.clipboard : "<clipboard>"),
          snippetsByName: customStore.snippets
        })
      },
      setHyperDisplaySymbol: function(data) {
        return bridge.setDisplayHyperSymbol(!!(data && data.enabled !== false && data.displaySymbol !== false))
      },
      setBehavior: function(data) { return bridge.setBehavior(data) },
      setWindowManagement: function(data) { return bridge.setWindowManagement(data) },
      setQuitProtection: function(data) { return bridge.setQuitProtection(data) },
      setDictation: function(data) { return bridge.setDictation(data) },
      setDownloads: function(data) { return bridge.setDownloads(data) },
      setSpotify: function(data) { return bridge.setSpotify(data) },
      setTailnet: function(data) { return bridge.setTailnet(data) },
      getDownloadsStatus: function() { return downloadService.statusData },
      getHyperKeyStatus: function() { return bridge.hyperKeyStatus }
    })
    Rpc.register(bridge.backend.registry, "dictation", {
      toggle: function() { dictationService.toggle(); return bridge.dictationStatus() },
      start: function() { dictationService.start(); return bridge.dictationStatus() },
      stop: function() { dictationService.stop(); return bridge.dictationStatus() },
      cancel: function() { dictationService.cancel(); return bridge.dictationStatus() },
      probe: function() { dictationService.probe(); return bridge.dictationStatus() },
      status: function() { return bridge.dictationStatus() }
    })
    Rpc.register(bridge.backend.registry, "tailnet", {
      sendPaths: function(data) {
        var paths = data && Array.isArray(data.paths) ? data.paths : []
        return { started: bridge._tailnetSend().startSendPaths(paths) }
      },
      cancel: function() {
        return { cancelled: bridge._tailnetSend().cancelSend() }
      },
      retryReceive: function() {
        return { retried: bridge._tailnetReceive().retryReceive() }
      },
      status: function() {
        var s = bridge.tailnet
        return {
          sendEnabled: !!(customStore && customStore.features && customStore.features.tailnetSend === true),
          receiveEnabled: !!(customStore && customStore.features && customStore.features.tailnetReceive === true),
          sending: !!(s && s.sending),
          receiveState: s ? s.receiveState : "off",
          receiveMode: s ? s.receiveMode : "r2",
          otherReader: !!(s && s.otherReader),
          unconfirmedCount: s ? s.unconfirmedCount : 0
        }
      }
    })
  }

  Component.onDestruction: {
    toastTimer.stop()
    if (bridge.backend && bridge.backend.registry) {
      Rpc.unregister(bridge.backend.registry, "custom")
      Rpc.unregister(bridge.backend.registry, "dictation")
      Rpc.unregister(bridge.backend.registry, "tailnet")
    }
  }

  Timer {
    id: toastTimer
    interval: 3500
    onTriggered: {
      bridge.toastMessage = ""
      bridge.toastStyle = ""
    }
  }

  CustomStore {
    id: customStore
    backend: bridge.backend
  }

  HotkeyService {
    id: hotkeyService
    store: customStore
    backend: bridge.backend
  }

  WindowManager {
    id: windowManager
    launcherHasKeyboard: bridge.backend ? bridge.backend.launcherHasKeyboard : false
    opts: customStore.windowManagement
    showHud: !customStore.features || customStore.features.windowManagementHud !== false
  }

  DictationService {
    id: dictationService
    enabled: !customStore.features || customStore.features.dictation !== false
    destination: customStore.dictation ? customStore.dictation.destination : "paste"
    playsSounds: customStore.dictation ? customStore.dictation.playsSounds : true
    idleReleaseSec: customStore.dictation ? customStore.dictation.idleReleaseSec : 300
    micTarget: customStore.dictation ? customStore.dictation.micTarget : ""
    // Keeps the transcript's short stay on the clipboard out of Clipboard History.
    suppressClipboardHash: function(md5) { if (bridge.backend) bridge.backend.suppressClipboardHash(md5) }
  }

  // omacast-editor replaces this file on each open; a missing one is an empty list.
  FileView {
    id: recentFile
    path: (!customStore.features || customStore.features.markdownEditor !== false) ? bridge.editorRecentPath : ""
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: bridge._setEditorFiles(EditorCommands.parseRecent(text()), bridge.editorNotes)
    onLoadFailed: bridge._setEditorFiles([], bridge.editorNotes)
  }

  Process {
    id: notesListProc
    stdout: StdioCollector {
      onStreamFinished: bridge._setEditorFiles(bridge.editorRecent, EditorCommands.parseNotesListing(text))
    }
    // No notes folder yet is not worth a line in the shell log.
    stderr: StdioCollector {}
  }

  DownloadService {
    id: downloadService
    store: customStore
    backend: bridge.backend
    onFinished: function(style, title, detail) {
      if (bridge.backend && bridge.backend.emit) bridge.backend.emit("downloads.stateChanged", null)
      if (bridge.launcher) {
        if (bridge.launcher.shown) bridge.launcher.showToast(style, title)
        else bridge.launcher.hud(title)
      }
    }
  }

  // Off, the Spotify feature costs nothing: the service file is not even
  // compiled until the switch is on, and it is destroyed when it goes off.
  Loader {
    id: spotifyLoader
    active: !!(customStore && customStore.features && customStore.features.spotify === true)
    source: spotifyLoader.active ? Qt.resolvedUrl("spotify/SpotifyService.qml") : ""
    onLoaded: {
      item.settings = Qt.binding(function() { return bridge.spotifySettings })
      item.viewOpen = Qt.binding(function() { return !!(bridge.launcher && bridge.launcher.shown && bridge.launcher.view && bridge.launcher.view.kind === SpotifyModel.VIEW_KIND) })
    }
  }

  Connections {
    target: spotifyLoader.item
    function onChanged() {
      if (bridge.backend && bridge.backend.emit) bridge.backend.emit("spotify.stateChanged", null)
    }
    // The toast goes where the person looks: the launcher, else Settings, else the HUD.
    function onNotify(style, title) {
      if (bridge.launcher && bridge.launcher.shown) bridge.launcher.showToast(style, title)
      else if (bridge.settingsOpen) bridge.showToast(style, title)
      else if (bridge.launcher) bridge.launcher.hud(title)
    }
  }

  // Off, Tailnet costs nothing: not compiled until Send or Receive is turned on.
  Loader {
    id: tailnetLoader
    active: !!(customStore && customStore.features && (customStore.features.tailnetSend === true || customStore.features.tailnetReceive === true))
    source: tailnetLoader.active ? Qt.resolvedUrl("TailnetService.qml") : ""
    onLoaded: {
      item.sendEnabled = Qt.binding(function() { return !!(customStore && customStore.features && customStore.features.tailnetSend === true) })
      item.receiveEnabled = Qt.binding(function() { return !!(customStore && customStore.features && customStore.features.tailnetReceive === true) })
      item.settings = Qt.binding(function() { return bridge.tailnetSettings })
    }
  }

  Connections {
    target: tailnetLoader.item
    function onChanged() {
      if (bridge.backend && bridge.backend.emit) bridge.backend.emit("tailnet.stateChanged", null)
    }
    function onNotify(style, title) {
      if (bridge.launcher && bridge.launcher.shown) bridge.launcher.showToast(style, title)
      else if (bridge.settingsOpen) bridge.showToast(style, title)
      else if (bridge.launcher) bridge.launcher.hud(title)
    }
    function onOpenPickerRequested() {
      if (bridge.launcher) {
        bridge.launcher.openView({ kind: Tailnet.VIEW_KIND, title: "Send to Tailnet Device" })
        if (bridge.launcher.parent && typeof bridge.launcher.parent.show === "function") bridge.launcher.parent.show()
      }
    }
  }

  WindowSource {
    id: windowSource
    trackTitles: !!(bridge.launcher && bridge.launcher.shown)
    focusCallback: function(addr, minimized) {
      if (bridge.backend && typeof bridge.backend.focusWindowAddress === "function") {
        bridge.backend.focusWindowAddress(addr, minimized)
      }
    }
    copyCallback: function(text) {
      if (bridge.backend && typeof bridge.backend.copyText === "function") {
        bridge.backend.copyText(text)
      }
    }
    onChanged: {
      if (bridge.backend && bridge.backend.emit) {
        bridge.backend.emit("windows.changed", { count: windowSource.entries.length })
      }
    }
  }

  Connections {
    target: bridge.backend
    ignoreUnknownSignals: true
    function onConfigChanged() { bridge._configTick++ }
  }

  Connections {
    target: (bridge.backend && bridge.backend.desktop === "hyprland") ? Hyprland : null
    ignoreUnknownSignals: true
    function onRawEvent(event) {
      if (!event || String(event.name) !== "submap") return
      if (String(event.data || "").trim() === "omacast" && bridge.launcher && !bridge.launcher.shown) {
        Hyprland.dispatch('hl.dsp.submap("reset")')
        if (bridge.backend && bridge.backend.log) bridge.backend.log("warning", "custom", "reset stranded omacast submap while hidden")
      }
    }
  }

  Process {
    id: kbdBacklightProc
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: kbdBacklightProc.outText = String(text || "") }
    onExited: {
      var res = null
      try { res = JSON.parse(kbdBacklightProc.outText || "{}") } catch (e) {}
      if (!bridge.launcher) return
      if (!res || !res.ok) {
        bridge.launcher.hud((res && res.error) || "Keyboard backlight unavailable")
        return
      }
      bridge.launcher.hud(res.percent === 0 ? "Keyboard Backlight Off" : ("Keyboard Backlight " + res.percent + "%"))
    }
  }

  Process {
    id: clipPasteReadProc
    property var pendingJob: null
    property string outText: ""
    command: ["wl-paste", "--no-newline"]
    stdout: StdioCollector {
      onStreamFinished: clipPasteReadProc.outText = String(text || "")
    }
    onExited: function() {
      var job = clipPasteReadProc.pendingJob
      clipPasteReadProc.pendingJob = null
      var clip = clipPasteReadProc.outText
      clipPasteReadProc.outText = ""
      if (job && job.item) bridge._deliverSnippet(job.item, job.action, job.values, clip)
    }
  }

  Process {
    id: keydStatusProc
    property var exitCodeVal: null
    property var outText: null
    command: [
      "bash", "-c",
      'active=$(systemctl is-active keyd 2>/dev/null || echo inactive); '
      + 'tap=""; if [[ -r /etc/keyd/default.conf ]]; then '
      + 'tap=$(grep -E "^[[:space:]]*capslock[[:space:]]*=" /etc/keyd/default.conf | head -n1 || true); fi; '
      + 'printf "%s\\n%s\\n" "$active" "$tap"'
    ]
    stdout: StdioCollector {
      onStreamFinished: {
        keydStatusProc.outText = text
        bridge._finishHyperKeyStatus()
      }
    }
    onExited: function(code) {
      keydStatusProc.exitCodeVal = code
      bridge._finishHyperKeyStatus()
    }
  }

  Loader {
    id: settingsLoader
    onLoaded: {
      if (item && item.bridge !== bridge) item.bridge = bridge
    }
    onStatusChanged: {
      if (status === Loader.Error) {
        bridge.settingsOpen = false
        bridge.showToast("failure", "Could not open Omakast Settings")
        if (bridge.backend && bridge.backend.log) {
          bridge.backend.log("error", "custom", "SettingsWindow.qml failed to load")
        }
      }
    }
  }
}
