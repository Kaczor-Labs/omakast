import QtQuick
import Quickshell
import Quickshell.Io
import "CustomConfig.js" as CustomConfig
import "QuitProtection.js" as QuitProtection

Item {
  id: service

  required property var store
  required property var backend

  readonly property string targetPath: ((service.backend && service.backend.paths && service.backend.paths.home) || Quickshell.env("HOME")) + "/.config/hypr/omacast-hotkeys.lua"

  property string luaPreview: ""
  property string lastError: ""

  property bool _initialSynced: false
  property bool _pendingSync: false
  property bool _pendingReload: false
  property bool _pendingGuarded: false
  property string _pendingText: ""

  function _titlesById() {
    var list = (service.backend && (service.backend.allCandidates || service.backend.candidates)) || []
    var titles = {}
    for (var i = 0; i < list.length; i++) {
      var c = list[i]
      if (c && c.id && c.title) titles[c.id] = c.title
    }
    return titles
  }

  function _desktopNames() {
    var list = (service.backend && service.backend.allCandidates) || []
    var names = {}
    for (var i = 0; i < list.length; i++) {
      var c = list[i]
      if (!c || c.kind !== "app" || !c.title || !Array.isArray(c.windowKeys)) continue
      for (var k = 0; k < c.windowKeys.length; k++) {
        var key = String(c.windowKeys[k] || "")
        if (key && key.indexOf("webapp:") !== 0 && !Object.prototype.hasOwnProperty.call(names, key)) names[key] = c.title
      }
    }
    return names
  }

  function updatePreview() {
    try {
      var features = (service.store && service.store.features) || {}
      var quitLua = QuitProtection.renderQuitProtectionLua(features.quitProtection !== false, service.store ? service.store.quitProtection : null, service._desktopNames())
      var lua = CustomConfig.renderHyprlandLua(CustomConfig.hotkeysForFeatures(service.store ? service.store.hotkeys : {}, features), service._titlesById(), quitLua)
      service.luaPreview = lua
      return lua
    } catch (e) {
      service.lastError = String(e && e.message ? e.message : e)
      return ""
    }
  }

  // A guarded write replaces an existing file only when that file carries the
  // managed header and its content differs. It reloads only when it wrote.
  function _startWrite(text, shouldReload, guarded) {
    if (!service.targetPath) return false
    if (syncProc.running) {
      service._pendingGuarded = service._pendingSync ? (service._pendingGuarded && guarded) : guarded
      service._pendingSync = true
      service._pendingReload = service._pendingReload || shouldReload
      service._pendingText = text
      return true
    }
    syncProc.pendingText = text
    syncProc.stderrText = ""
    syncProc.command = [
      "bash", "-c",
      'target=$1; should_reload=$2; guarded=$3; '
      + 'dir=$(dirname -- "$target"); '
      + 'mkdir -p -- "$dir" || exit 1; '
      + 'tmp=$(mktemp "$dir/.omacast-hotkeys.lua.XXXXXX") || exit 1; '
      + 'if ! cat > "$tmp"; then rm -f -- "$tmp"; exit 1; fi; '
      + 'if [[ $guarded == 1 && -e $target ]]; then '
      + 'head=; IFS= read -r head < "$target" || true; '
      + 'if [[ ${head,,} != "-- managed by omakast"* ]] || cmp -s -- "$tmp" "$target"; then rm -f -- "$tmp"; exit 0; fi; '
      + 'fi; '
      + 'if [[ -e $target ]]; then chmod --reference="$target" -- "$tmp" 2>/dev/null || true; '
      + 'else chmod 0644 -- "$tmp" 2>/dev/null || true; fi; '
      + 'mv -f -- "$tmp" "$target" || { rm -f -- "$tmp"; exit 1; }; '
      + 'if [[ $should_reload == 1 && -n ${HYPRLAND_INSTANCE_SIGNATURE:-} ]] && command -v hyprctl >/dev/null 2>&1; then '
      + 'hyprctl reload >/dev/null; fi',
      "omacast-hotkeys-sync",
      service.targetPath,
      shouldReload ? "1" : "0",
      guarded ? "1" : "0"
    ]
    syncProc.stdinEnabled = true
    syncProc.running = true
    return true
  }

  function syncAndReload() {
    var lua = service.updatePreview()
    if (!lua) return false
    return service._startWrite(lua, true, false)
  }

  function _maybeInitialSync() {
    if (service._initialSynced || !service.store || !service.store.loaded) return
    service._initialSynced = true
    settleTimer.restart()
  }

  // Runs once the candidates have settled, so the rendered titles are final.
  // It creates a missing file and brings a managed file from an older version
  // up to date (a feature that now defaults on); a hand-written file stays.
  function _settledSync() {
    var lua = service.updatePreview()
    if (lua) service._startWrite(lua, true, true)
  }

  Component.onCompleted: {
    service.updatePreview()
    service._maybeInitialSync()
  }

  Connections {
    target: service.store
    ignoreUnknownSignals: true
    function onRevisionChanged() { service.updatePreview() }
    function onLoadedChanged() { service._maybeInitialSync() }
  }

  Connections {
    target: service.backend
    ignoreUnknownSignals: true
    function onCandidatesRevisionChanged() {
      service.updatePreview()
      if (settleTimer.running) settleTimer.restart()
    }
  }

  Timer {
    id: settleTimer
    interval: 1500
    onTriggered: service._settledSync()
  }

  Process {
    id: syncProc
    property string pendingText: ""
    property string stderrText: ""
    stderr: StdioCollector {
      onStreamFinished: syncProc.stderrText = text
    }
    onStarted: {
      if (!syncProc.stdinEnabled) return
      write(syncProc.pendingText)
      syncProc.pendingText = ""
      syncProc.stdinEnabled = false
    }
    onExited: function(exitCode) {
      if (exitCode !== 0) {
        service.lastError = syncProc.stderrText.trim() || ("Failed to sync hotkeys (exit " + exitCode + ")")
        if (service.backend && service.backend.log) service.backend.log("warning", "hotkeys", service.lastError)
      } else {
        service.lastError = ""
      }
      if (service._pendingSync) {
        var nextText = service._pendingText
        var nextReload = service._pendingReload
        var nextGuarded = service._pendingGuarded
        service._pendingSync = false
        service._pendingReload = false
        service._pendingGuarded = false
        service._pendingText = ""
        service._startWrite(nextText, nextReload, nextGuarded)
      }
    }
  }
}
