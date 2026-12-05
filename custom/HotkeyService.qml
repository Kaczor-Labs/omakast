import QtQuick
import Quickshell
import Quickshell.Io
import "CustomConfig.js" as CustomConfig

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
  property bool _pendingIfMissing: false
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

  function updatePreview() {
    try {
      var lua = CustomConfig.renderHyprlandLua(service.store ? service.store.hotkeys : {}, service._titlesById())
      service.luaPreview = lua
      return lua
    } catch (e) {
      service.lastError = String(e && e.message ? e.message : e)
      return ""
    }
  }

  function _startWrite(text, shouldReload, onlyIfMissing) {
    if (!service.targetPath) return false
    if (syncProc.running) {
      service._pendingSync = true
      service._pendingReload = service._pendingReload || shouldReload
      service._pendingIfMissing = service._pendingIfMissing && onlyIfMissing
      service._pendingText = text
      return true
    }
    syncProc.pendingText = text
    syncProc.stderrText = ""
    syncProc.command = [
      "bash", "-c",
      'target=$1; should_reload=$2; only_missing=$3; '
      + 'if [[ $only_missing == 1 && -e $target ]]; then cat >/dev/null; exit 0; fi; '
      + 'dir=$(dirname -- "$target"); '
      + 'mkdir -p -- "$dir" || exit 1; '
      + 'tmp=$(mktemp "$dir/.omacast-hotkeys.lua.XXXXXX") || exit 1; '
      + 'if ! cat > "$tmp"; then rm -f -- "$tmp"; exit 1; fi; '
      + 'if [[ -e $target ]]; then chmod --reference="$target" -- "$tmp" 2>/dev/null || true; '
      + 'else chmod 0644 -- "$tmp" 2>/dev/null || true; fi; '
      + 'mv -f -- "$tmp" "$target" || { rm -f -- "$tmp"; exit 1; }; '
      + 'if [[ $should_reload == 1 && -n ${HYPRLAND_INSTANCE_SIGNATURE:-} ]] && command -v hyprctl >/dev/null 2>&1; then '
      + 'hyprctl reload >/dev/null; fi',
      "omacast-hotkeys-sync",
      service.targetPath,
      shouldReload ? "1" : "0",
      onlyIfMissing ? "1" : "0"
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
    var lua = service.updatePreview()
    if (lua) service._startWrite(lua, false, true)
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
    function onCandidatesRevisionChanged() { service.updatePreview() }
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
        var nextIfMissing = service._pendingIfMissing
        service._pendingSync = false
        service._pendingReload = false
        service._pendingIfMissing = false
        service._pendingText = ""
        service._startWrite(nextText, nextReload, nextIfMissing)
      }
    }
  }
}
