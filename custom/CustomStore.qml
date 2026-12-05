import QtQuick
import Quickshell.Io
import "../core/Schema.js" as Schema
import "CustomConfig.js" as CustomConfig

Item {
  id: store

  required property var backend

  readonly property string configDir: (store.backend && store.backend.paths && store.backend.paths.config) ? store.backend.paths.config : ""
  readonly property string path: store.configDir ? store.configDir + "/omakast.json" : ""
  readonly property string configFilePath: (store.backend && store.backend.paths && store.backend.paths.configFile) ? store.backend.paths.configFile : ""

  property var data: CustomConfig.normalize(null)
  readonly property var features: data.features
  readonly property var hotkeys: data.hotkeys
  property int revision: 0
  property bool loaded: false
  property string lastError: ""

  signal changed()

  property bool _filesInitialized: false
  property bool _dirty: false
  property bool _configDirty: false
  property string _pendingConfigText: ""
  property string _lastWritten: ""

  function _cloneData() {
    return CustomConfig.normalize(JSON.parse(JSON.stringify(store.data)))
  }

  function _startInitIfReady() {
    if (!store.backend || !store.backend.directoriesReady || store._filesInitialized || initFilesProc.running) return
    if (!store.path || !store.configFilePath) return
    initFilesProc.command = [
      "bash", "-c",
      'umask 077; mkdir -p -- "$1" && chmod go-rwx -- "$1"; '
      + '[[ -e "$2" || -L "$2" ]] || printf "%s\\n" "$3" > "$2"; '
      + '[[ -e "$4" || -L "$4" ]] || printf "{}\\n" > "$4"; '
      + 'chmod go-rwx -- "$2" "$4" 2>/dev/null || true',
      "omacast-custom-init",
      store.configDir,
      store.path,
      JSON.stringify(CustomConfig.DEFAULTS, null, 2),
      store.configFilePath
    ]
    initFilesProc.running = true
  }

  function _writeCustom() {
    if (!store._filesInitialized) {
      store._dirty = true
      return
    }
    var text = JSON.stringify(store.data, null, 2) + "\n"
    if (text === store._lastWritten && !store._dirty) return
    store._dirty = false
    store._lastWritten = text
    customFile.setText(text)
  }

  function _ingest(text) {
    if (store._dirty) {
      store.loaded = true
      store._writeCustom()
      return
    }
    if (store.loaded && text === store._lastWritten) return
    var parsed = null
    try {
      parsed = String(text || "").trim() ? JSON.parse(text) : null
    } catch (e) {
      store.lastError = "unreadable " + store.path + ": " + e
      if (store.backend && store.backend.log) store.backend.log("warning", "custom", store.lastError)
      store.loaded = true
      return
    }
    store.lastError = ""
    store._lastWritten = String(text || "")
    store.data = CustomConfig.normalize(parsed)
    store.loaded = true
    store.revision++
    store.changed()
  }

  function setFeature(key, enabled) {
    if (CustomConfig.FEATURE_KEYS.indexOf(key) < 0) throw new Error("Unknown feature key: " + key)
    if (typeof enabled !== "boolean") throw new Error("Feature enabled must be a boolean")
    var next = store._cloneData()
    next.features[key] = enabled
    store.data = CustomConfig.normalize(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.features
  }

  function setHotkey(id, combo) {
    if (!CustomConfig.isValidCommandId(id)) throw new Error("Invalid command id: " + id)
    var normalized = CustomConfig.normalizeCombo(combo)
    if (!normalized) throw new Error("Invalid hotkey combo: " + combo)
    var next = store._cloneData()
    next.hotkeys[id] = normalized
    store.data = CustomConfig.normalize(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.hotkeys
  }

  function removeHotkey(id) {
    if (!CustomConfig.isValidCommandId(id)) throw new Error("Invalid command id: " + id)
    var next = store._cloneData()
    delete next.hotkeys[id]
    store.data = CustomConfig.normalize(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.hotkeys
  }

  function updateConfig(patch) {
    var next = CustomConfig.mergeConfigPatch(store.backend.config, patch, Schema)
    store.backend.config = next
    var text = JSON.stringify(next, null, 2) + "\n"
    if (store._filesInitialized) {
      store._configDirty = false
      configFile.setText(text)
    } else {
      store._pendingConfigText = text
      store._configDirty = true
    }
    return next
  }

  Component.onCompleted: store._startInitIfReady()

  Component.onDestruction: {
    if (store._dirty && store._filesInitialized) store._writeCustom()
    if (store._configDirty && store._filesInitialized) configFile.setText(store._pendingConfigText)
  }

  Connections {
    target: store.backend
    ignoreUnknownSignals: true
    function onDirectoriesReadyChanged() { store._startInitIfReady() }
  }

  Process {
    id: initFilesProc
    onExited: function(exitCode) {
      if (exitCode !== 0 && store.backend && store.backend.log) {
        store.backend.log("warning", "custom", "could not initialize custom config files", { exitCode: exitCode })
      }
      store._filesInitialized = true
      if (store._dirty) store._writeCustom()
      if (store._configDirty) {
        store._configDirty = false
        configFile.setText(store._pendingConfigText)
      }
    }
  }

  FileView {
    id: customFile
    path: store._filesInitialized ? store.path : ""
    watchChanges: true
    atomicWrites: true
    printErrors: false
    onLoaded: store._ingest(text())
    onFileChanged: reload()
    onLoadFailed: function(error) {
      if (error === FileViewError.FileNotFound) store._ingest("")
      else {
        store.lastError = "cannot read " + store.path + ": " + FileViewError.toString(error)
        if (store.backend && store.backend.log) store.backend.log("warning", "custom", store.lastError)
        store.loaded = true
      }
    }
    onSaveFailed: function(error) {
      store.lastError = "cannot write " + store.path + ": " + FileViewError.toString(error)
      if (store.backend && store.backend.log) store.backend.log("error", "custom", store.lastError)
    }
  }

  FileView {
    id: configFile
    path: store._filesInitialized ? store.configFilePath : ""
    watchChanges: false
    atomicWrites: true
    printErrors: false
    onSaveFailed: function(error) {
      if (store.backend && store.backend.log) {
        store.backend.log("error", "custom", "cannot write " + store.configFilePath + ": " + FileViewError.toString(error))
      }
    }
  }
}
