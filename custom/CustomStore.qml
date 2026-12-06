import QtQuick
import Quickshell.Io
import "../core/Schema.js" as Schema
import "CustomConfig.js" as CustomConfig
import "Quicklinks.js" as Quicklinks
import "Snippets.js" as Snippets
import "Downloads.js" as Downloads
import "QuitProtection.js" as QuitProtection
import "spotify/SpotifyModel.js" as SpotifyModel
import "Tailnet.js" as Tailnet

Item {
  id: store

  required property var backend

  readonly property string configDir: (store.backend && store.backend.paths && store.backend.paths.config) ? store.backend.paths.config : ""
  readonly property string path: store.configDir ? store.configDir + "/omakast.json" : ""
  readonly property string configFilePath: (store.backend && store.backend.paths && store.backend.paths.configFile) ? store.backend.paths.configFile : ""

  property var data: CustomConfig.normalize(null)
  readonly property var features: data.features
  readonly property var hotkeys: data.hotkeys
  readonly property var quicklinks: data.quicklinks || []
  readonly property var snippets: data.snippets || []
  readonly property bool displayHyperSymbol: !(data && data.hyperKey && data.hyperKey.displaySymbol === false)
  readonly property var behavior: data.behavior || ({ focusExistingApp: true, cycleAppWindows: true })
  readonly property var windowManagement: data.windowManagement || ({ outerGap: 8, innerGap: 8, borderSize: 1 })
  readonly property var downloads: data.downloads || Downloads.DEFAULT_SETTINGS
  readonly property var quitProtection: data.quitProtection || QuitProtection.normalizeQuitProtection(null)
  readonly property var dictation: data.dictation || CustomConfig.normalizeDictation(null)
  readonly property var spotify: data.spotify || SpotifyModel.DEFAULT_SETTINGS
  readonly property var tailnet: data.tailnet || Tailnet.DEFAULT_SETTINGS
  property int revision: 0
  property int quicklinksRevision: 0
  property int snippetsRevision: 0
  property bool loaded: false
  property bool readOnly: false
  property string lastError: ""

  signal changed()

  property bool _filesInitialized: false
  property bool _dirty: false
  property bool _configDirty: false
  property string _pendingConfigText: ""
  property string _lastWritten: ""

  function _normalizeAll(raw) {
    var norm = CustomConfig.normalize(raw)
    norm.quicklinks = Quicklinks.normalizeQuicklinks(norm.quicklinks)
    norm.snippets = Snippets.normalizeSnippets(norm.snippets)
    norm.downloads = Downloads.normalizeSettings(norm.downloads)
    norm.quitProtection = QuitProtection.normalizeQuitProtection(norm.quitProtection)
    norm.spotify = SpotifyModel.normalizeSettings(norm.spotify)
    norm.tailnet = Tailnet.normalizeSettings(norm.tailnet)
    return norm
  }

  function _cloneData() {
    return store._normalizeAll(JSON.parse(JSON.stringify(store.data)))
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

  // Never write before the on-disk file was read, or after it failed to parse:
  // that would replace the user's file with defaults.
  function _writable() {
    return store.loaded && !store.readOnly
  }

  function _requireWritable() {
    if (!store._writable()) throw new Error(store.lastError || "custom config is not loaded yet")
  }

  function _writeCustom() {
    if (!store._writable()) return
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
    if (store.loaded && !store.readOnly && text === store._lastWritten) return
    var parsed = null
    try {
      parsed = String(text || "").trim() ? JSON.parse(text) : null
    } catch (e) {
      store.readOnly = true
      store.lastError = "unreadable " + store.path + ": " + e + " (left untouched; fix or remove it)"
      if (store.backend && store.backend.log) store.backend.log("error", "custom", store.lastError)
      store.loaded = true
      return
    }
    var prevQuicklinks = JSON.stringify(store.data.quicklinks || [])
    var prevSnippets = JSON.stringify(store.data.snippets || [])
    store.readOnly = false
    store.lastError = ""
    store._lastWritten = String(text || "")
    store.data = store._normalizeAll(parsed)
    store.loaded = true
    store.revision++
    if (JSON.stringify(store.data.quicklinks || []) !== prevQuicklinks) {
      store.quicklinksRevision++
    }
    if (JSON.stringify(store.data.snippets || []) !== prevSnippets) {
      store.snippetsRevision++
    }
    store.changed()
  }

  function setFeature(key, enabled) {
    store._requireWritable()
    if (CustomConfig.FEATURE_KEYS.indexOf(key) < 0) throw new Error("Unknown feature key: " + key)
    if (typeof enabled !== "boolean") throw new Error("Feature enabled must be a boolean")
    var next = store._cloneData()
    next.features[key] = enabled
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.features
  }

  function setHotkey(id, combo) {
    store._requireWritable()
    if (!CustomConfig.isValidCommandId(id)) throw new Error("Invalid command id: " + id)
    var normalized = CustomConfig.normalizeCombo(combo)
    if (!normalized) throw new Error("Invalid hotkey combo: " + combo)
    var next = store._cloneData()
    next.hotkeys[id] = normalized
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.hotkeys
  }

  function removeHotkey(id) {
    store._requireWritable()
    if (!CustomConfig.isValidCommandId(id)) throw new Error("Invalid command id: " + id)
    var next = store._cloneData()
    delete next.hotkeys[id]
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.hotkeys
  }

  function saveQuicklink(raw) {
    if (!store._writable()) return { ok: false, error: store.lastError || "custom config is not loaded yet" }
    var next = store._cloneData()
    var editId = raw && typeof raw.editingId === "string" ? raw.editingId : ""
    var res = Quicklinks.saveQuicklink(next.quicklinks, raw, editId)
    if (!res.ok) return { ok: false, error: res.error || "Invalid quicklink" }
    next.quicklinks = res.list
    var hotkeyMigrated = false
    if (res.previousId && res.previousId !== res.item.id) {
      var oldKey = "quicklink:" + res.previousId
      var newKey = "quicklink:" + res.item.id
      if (Object.prototype.hasOwnProperty.call(next.hotkeys, oldKey)) {
        next.hotkeys[newKey] = next.hotkeys[oldKey]
        delete next.hotkeys[oldKey]
        hotkeyMigrated = true
      }
    }
    store.data = store._normalizeAll(next)
    store.revision++
    store.quicklinksRevision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return {
      ok: true,
      id: res.item.id,
      item: res.item,
      previousId: res.previousId || "",
      hotkeyMigrated: hotkeyMigrated
    }
  }

  function deleteQuicklink(id) {
    if (!store._writable()) return { ok: false, error: store.lastError || "custom config is not loaded yet" }
    var targetId = String(id || "").replace(/^quicklink:/, "").trim()
    var next = store._cloneData()
    var res = Quicklinks.deleteQuicklink(next.quicklinks, targetId)
    var hkKey = "quicklink:" + targetId
    var removedHotkey = false
    if (Object.prototype.hasOwnProperty.call(next.hotkeys, hkKey)) {
      delete next.hotkeys[hkKey]
      removedHotkey = true
    }
    if (!res.removed && !removedHotkey) {
      return { ok: false, error: "Quicklink not found: " + targetId }
    }
    next.quicklinks = res.list
    store.data = store._normalizeAll(next)
    store.revision++
    if (res.removed) store.quicklinksRevision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return { ok: true, id: targetId, removed: res.removed, removedHotkey: removedHotkey }
  }

  function saveSnippet(raw) {
    if (!store._writable()) return { ok: false, error: store.lastError || "custom config is not loaded yet" }
    var next = store._cloneData()
    var editId = raw && typeof raw.editingId === "string" ? raw.editingId : ""
    var res = Snippets.saveSnippet(next.snippets, raw, editId, Date.now())
    if (!res.ok) return { ok: false, error: res.error || "Invalid snippet" }
    next.snippets = res.list
    store.data = store._normalizeAll(next)
    store.revision++
    store.snippetsRevision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return { ok: true, id: res.item.id, item: res.item, previousId: res.previousId || "" }
  }

  function deleteSnippet(id) {
    if (!store._writable()) return { ok: false, error: store.lastError || "custom config is not loaded yet" }
    var targetId = String(id || "").replace(/^snippet:/, "").trim()
    var next = store._cloneData()
    var res = Snippets.deleteSnippet(next.snippets, targetId)
    var hkKey = "snippet:" + targetId
    var removedHotkey = false
    if (Object.prototype.hasOwnProperty.call(next.hotkeys, hkKey)) {
      delete next.hotkeys[hkKey]
      removedHotkey = true
    }
    if (!res.removed && !removedHotkey) return { ok: false, error: "Snippet not found: " + targetId }
    next.snippets = res.list
    store.data = store._normalizeAll(next)
    store.revision++
    if (res.removed) store.snippetsRevision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return { ok: true, id: targetId, removed: res.removed, removedHotkey: removedHotkey }
  }

  function setDisplayHyperSymbol(enabled) {
    store._requireWritable()
    if (typeof enabled !== "boolean") throw new Error("displaySymbol must be a boolean")
    var next = store._cloneData()
    next.hyperKey = { displaySymbol: enabled }
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.displayHyperSymbol
  }

  function setBehavior(patch) {
    store._requireWritable()
    if (!patch || typeof patch !== "object") throw new Error("behavior patch must be an object")
    var next = store._cloneData()
    next.behavior = Object.assign({}, next.behavior || {}, patch)
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.behavior
  }

  function setWindowManagement(patch) {
    store._requireWritable()
    if (!patch || typeof patch !== "object") throw new Error("windowManagement patch must be an object")
    var next = store._cloneData()
    next.windowManagement = Object.assign({}, next.windowManagement || {}, patch)
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.windowManagement
  }

  function setDownloads(patch) {
    store._requireWritable()
    if (!patch || typeof patch !== "object") throw new Error("downloads patch must be an object")
    var next = store._cloneData()
    next.downloads = Object.assign({}, next.downloads || {}, patch)
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.downloads
  }

  function setSpotify(patch) {
    store._requireWritable()
    var next = store._cloneData()
    next.spotify = SpotifyModel.mergeSettingsPatch(next.spotify, patch)
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.spotify
  }

  function setTailnet(patch) {
    store._requireWritable()
    var next = store._cloneData()
    next.tailnet = Tailnet.mergePatch(next.tailnet, patch)
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.tailnet
  }

  function setQuitProtection(patch) {
    store._requireWritable()
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("quitProtection patch must be an object")
    var next = store._cloneData()
    next.quitProtection = Object.assign({}, next.quitProtection || {}, patch)
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.quitProtection
  }

  function setDictation(patch) {
    store._requireWritable()
    var next = store._cloneData()
    next.dictation = CustomConfig.mergeDictationPatch(next.dictation, patch)
    store.data = store._normalizeAll(next)
    store.revision++
    store._dirty = true
    store._writeCustom()
    store.changed()
    return store.dictation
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
        store.readOnly = true
        store.lastError = "cannot read " + store.path + ": " + FileViewError.toString(error)
        if (store.backend && store.backend.log) store.backend.log("error", "custom", store.lastError)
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
