import QtQuick
import Quickshell.Hyprland
import qs.Commons
import "../core/Rpc.js" as Rpc
import "CustomConfig.js" as CustomConfig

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
  readonly property var conflicts: CustomConfig.findHotkeyConflicts(customStore.hotkeys)
  readonly property string luaPreview: hotkeyService.luaPreview
  readonly property string lastHotkeyError: hotkeyService.lastError

  property string toastStyle: ""
  property string toastMessage: ""

  readonly property int revision: customStore.revision + (bridge.backend ? bridge.backend.storeRevision + bridge.backend.candidatesRevision : 0) + bridge._configTick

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
      info: info,
      db: ready ? bridge._callSafe("system.healthDatabase", null) : null
    }
  }

  function setFeature(key, enabled) {
    var features = customStore.setFeature(key, enabled)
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

  function listCommands() {
    if (!bridge.backend) return []
    var list = bridge.backend.allCandidates || bridge.backend.candidates || []
    var ready = !!bridge.backend.ready
    var allSettings = ready ? (bridge._callSafe("settings.getAllCommandSettings", null) || ({})) : ({})
    var out = []
    for (var i = 0; i < list.length; i++) {
      var c = list[i]
      if (!c || !c.id) continue
      var cmdSettings = allSettings[c.id] || ({})
      var frecencyInfo = ready ? bridge._callSafe("frecency.get", { id: c.id }) : null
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
        frecency: frecencyInfo && typeof frecencyInfo.score === "number" ? frecencyInfo.score : 1,
        openedAt: frecencyInfo ? frecencyInfo.openedAt : null,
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

  onSettingsOpenChanged: {
    if (bridge.settingsOpen) {
      bridge._everOpened = true
      if (settingsLoader.status === Loader.Null || settingsLoader.status === Loader.Error) {
        settingsLoader.setSource(Qt.resolvedUrl("SettingsWindow.qml"), { bridge: bridge })
      }
    }
  }

  Component.onCompleted: {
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
      openConfigDir: function() { return bridge.openConfigDir() }
    })
  }

  Component.onDestruction: {
    toastTimer.stop()
    if (bridge.backend && bridge.backend.registry) Rpc.unregister(bridge.backend.registry, "custom")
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
