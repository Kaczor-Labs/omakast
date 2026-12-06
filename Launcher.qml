import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import "ui"
import "custom" as Custom // [omakast-seam]
import "custom/OmarchyExtras.js" as OmarchyExtras // [omakast-seam]
import "custom/EditorCommands.js" as EditorCommands // [omakast-seam]

Item {
  id: root

  property string omarchyPath: Quickshell.env("OMARCHY_PATH")
  property var shell: null
  property var manifest: null

  readonly property string pluginId: (root.manifest && root.manifest.id) || "typecraft.omacast"

  property bool opened: false
  property double openedAt: 0


  function open(payloadJson) {
    var payload = ({})
    try { payload = JSON.parse(payloadJson || "{}") } catch (e) { payload = ({}) }
    var wasOpen = root.opened
    root.opened = true
    root.openedAt = Date.now()
    launcher.prepare(payload)
    if (!wasOpen) backend.emit("window.visibilityChanged", { visible: true })
  }

  function close() {
    if (!root.opened) return
    root.opened = false
    backend.emit("window.visibilityChanged", { visible: false })
  }


  function show() {
    if (root.opened) return
    if (root.shell && root.shell.summon(root.pluginId, "{}")) return
    root.open("{}")
  }

  function hide() {
    if (!root.opened) return
    if (root.shell && root.shell.hide(root.pluginId)) {
      root.close()
      return
    }
    root.close()
  }

  function toggle() {
    if (root.opened) root.hide()
    else root.show()
  }

  // A command's own hotkey toggles it: a second press while its view is on
  // screen closes the launcher, as the launcher hotkey does.
  function toggleView(commandId, kind) {
    if (root.opened && launcher.view.kind === kind) root.hide()
    else root.run(commandId)
  }

  // [omakast-seam] A global shortcut of a switched-off feature does nothing,
  // even while an older hotkeys file still binds it.
  function featureOn(key) {
    return !customBridge.features || customBridge.features[key] !== false
  }

  // [omakast-seam] Spotify is off unless its switch is on.
  function spotifyOn() {
    return !!(customBridge && customBridge.features && customBridge.features.spotify === true)
  }

  // [omakast-seam] Tailnet Send and Auto-Receive are independent and off by default.
  function tailnetSendOn() {
    return !!(customBridge && customBridge.features && customBridge.features.tailnetSend === true)
  }

  function tailnetReceiveOn() {
    return !!(customBridge && customBridge.features && customBridge.features.tailnetReceive === true)
  }

  function run(commandId) {
    // `omacast run` is explicit, so it skips the confirmation alert.
    var r = backend.callSync("rootSearch.performAction", { id: commandId, action: "open", query: "", confirmed: true })
    if (!r.ok) return r
    var outcome = r.data || {}
    if (outcome.push) {
      // Built before the window shows, so prepare() has nothing to rebuild.
      launcher.openView(outcome.push)
      root.show()
    } else if (outcome.customAction === "open-settings") {
      root.hide()
      customBridge.openSettings("")
    } else if (outcome.close) {
      root.hide()
      if (outcome.hud) launcher.hud(outcome.hud)
    }
    return r
  }

  Backend {
    id: backend
    appLibrary: root.shell ? root.shell.appLibrary : null
    summon: function(id, payload) { return root.shell ? root.shell.summon(id, payload) : false }
    launcherHasKeyboard: launcher.hasKeyboard
    customBridge: customBridge // [omakast-seam]
    customFeatures: (customBridge && customBridge.features) ? customBridge.features : ({}) // [omakast-seam]
  }

  // A script command's last line of output: a toast if the launcher is still
  // open, else a HUD (SPEC §10.2 Toast → HUD).
  Connections {
    target: backend
    function onNotification(method, data) {
      // [omakast-seam] The copy helper's exit code decides what the OSD says.
      if (method === "passwordGenerator.copied") { launcher.hud(data.title); return }
      // Generated passwords do not wait on a hidden list: the view closes with the window.
      if (method === "window.visibilityChanged" && data && !data.visible && launcher.view.kind === OmarchyExtras.PASSWORD_VIEW) { launcher.popToRoot(); return }
      if (method === "editor.filesChanged") {
        if (launcher.view.kind === EditorCommands.RECENT_VIEW) launcher.refreshList()
        return
      }
      if (method !== "scriptCommands.finished") return
      if (root.opened && data.mode !== "silent") launcher.showToast(data.style, data.title)
      else launcher.hud(data.title)
    }
  }

  LauncherWindow {
    id: launcher
    shown: root.opened
    backend: backend
    appLibrary: backend.appLibrary
    superwhisperEnabled: !!(customBridge && customBridge.features && customBridge.features.superwhisperHelper) // [omakast-seam]
    onDismissRequested: root.hide()
    onOpenSettingsRequested: { root.hide(); customBridge.openSettings("") } // [omakast-seam]
  }

  // [omakast-seam]
  Custom.Bridge {
    id: customBridge
    backend: backend
    launcher: launcher
  }

  // [omakast-seam] Listening shows a small pill; it never takes the keyboard.
  Custom.DictationPill {
    service: customBridge.dictation
  }

  // [omakast-seam] Tailnet progress pill: loaded only while Tailnet is enabled.
  Loader {
    active: !!customBridge.tailnet
    source: active ? Qt.resolvedUrl("custom/TailnetPill.qml") : ""
    onLoaded: item.service = Qt.binding(function() { return customBridge.tailnet })
  }

  GlobalShortcut {
    appid: "omacast"
    name: "settings"
    description: "Toggle Omakast Settings"
    onPressed: { root.hide(); customBridge.toggleSettings() }
  }

  GlobalShortcut {
    appid: "omacast"
    name: "toggle"
    description: "Toggle omacast"
    onPressed: root.toggle()
  }

  // Toggles Switch Theme directly: hl.dsp.global("omacast:theme").
  GlobalShortcut {
    appid: "omacast"
    name: "theme"
    description: "Toggle omacast Switch Theme"
    onPressed: root.toggleView("builtin:switch-theme", "theme")
  }

  // Toggles Clipboard History directly: hl.dsp.global("omacast:clipboard").
  GlobalShortcut {
    appid: "omacast"
    name: "clipboard"
    description: "Toggle omacast Clipboard History"
    onPressed: root.toggleView("builtin:clipboard-history", "clipboard")
  }

  // Opens Emoji & Symbols directly: hl.dsp.global("omacast:emoji").
  GlobalShortcut {
    appid: "omacast"
    name: "emoji"
    description: "Open omacast Emoji & Symbols"
    onPressed: root.run("builtin:emoji-picker")
  }

  // [omakast-seam] Toggles Switch Windows directly: hl.dsp.global("omacast:windows").
  GlobalShortcut {
    appid: "omacast"
    name: "windows"
    description: "Toggle omacast Switch Windows"
    onPressed: root.toggleView("builtin:switch-windows", "windows")
  }

  // [omakast-seam] Toggles Search Snippets directly: hl.dsp.global("omacast:snippets").
  GlobalShortcut {
    appid: "omacast"
    name: "snippets"
    description: "Toggle omacast Search Snippets"
    onPressed: root.toggleView("builtin:search-snippets", "snippets")
  }

  // [omakast-seam] Toggles Downloads & Distill directly: hl.dsp.global("omacast:downloads").
  GlobalShortcut {
    appid: "omacast"
    name: "downloads"
    description: "Toggle omacast Downloads & Distill"
    onPressed: root.toggleView("download:queue", "downloads")
  }

  // [omakast-seam] Pastes the clipboard as plain text: hl.dsp.global("omacast:paste-plain-text").
  GlobalShortcut {
    appid: "omacast"
    name: "paste-plain-text"
    description: "Omakast Paste Plain Text"
    onPressed: customBridge.pastePlainText(0.05)
  }

  // [omakast-seam] Dictation: hl.dsp.global("omacast:dictation"). Push to talk
  // records while the key is held; toggle starts on one press and stops on the next.
  GlobalShortcut {
    appid: "omacast"
    name: "dictation"
    description: "Omakast Dictation"
    onPressed: {
      if (customBridge.dictationMode === "pushToTalk") customBridge.dictationPress()
      else customBridge.dictationToggle()
    }
    // Only a push-to-talk session ends on release (Dictation.js), so a mode
    // changed while the key is down cannot leave one recording.
    onReleased: customBridge.dictationRelease()
  }

  // [omakast-seam] Mutes or unmutes the microphone: hl.dsp.global("omacast:mic-mute").
  GlobalShortcut {
    appid: "omacast"
    name: "mic-mute"
    description: "Omakast Toggle Microphone Mute"
    onPressed: if (root.featureOn("micMute")) root.run(OmarchyExtras.commandForHotkey("omacast:mic-mute").id)
  }

  // [omakast-seam] Toggles Generate Password directly: hl.dsp.global("omacast:password-generator").
  GlobalShortcut {
    appid: "omacast"
    name: "password-generator"
    description: "Omakast Generate Password"
    onPressed: if (root.featureOn("passwordGenerator")) root.toggleView(OmarchyExtras.commandForHotkey("omacast:password-generator").id, OmarchyExtras.PASSWORD_VIEW)
  }

  // [omakast-seam] Starts a note in omacast-editor: hl.dsp.global("omacast:new-note").
  GlobalShortcut {
    appid: "omacast"
    name: "new-note"
    description: "Omakast New Note"
    onPressed: {
      var res = customBridge.editorNewNote()
      if (res && res.close) root.hide()
    }
  }

  // [omakast-seam] Toggles the Spotify view: hl.dsp.global("omacast:spotify").
  GlobalShortcut {
    appid: "omacast"
    name: "spotify"
    description: "Omakast Spotify"
    onPressed: if (root.spotifyOn()) root.toggleView("builtin:spotify", "spotify")
  }

  // [omakast-seam] Spotify transport without opening the launcher.
  GlobalShortcut {
    appid: "omacast"
    name: "spotify-play-pause"
    description: "Omakast Spotify Play/Pause"
    onPressed: if (root.spotifyOn()) customBridge.spotifyHotkey("spotify-play-pause")
  }

  GlobalShortcut {
    appid: "omacast"
    name: "spotify-next"
    description: "Omakast Spotify Next"
    onPressed: if (root.spotifyOn()) customBridge.spotifyHotkey("spotify-next")
  }

  GlobalShortcut {
    appid: "omacast"
    name: "spotify-prev"
    description: "Omakast Spotify Previous"
    onPressed: if (root.spotifyOn()) customBridge.spotifyHotkey("spotify-prev")
  }

  // [omakast-seam] Optional Tailnet shortcuts (no defaults; gated by their switch).
  GlobalShortcut {
    appid: "omacast"
    name: "tailnet-send-clipboard"
    description: "Send Copied Files to Device"
    onPressed: if (root.tailnetSendOn()) root.run("builtin:tailnet-send-clipboard")
  }

  GlobalShortcut {
    appid: "omacast"
    name: "tailnet-send-file"
    description: "Send File to Device"
    onPressed: if (root.tailnetSendOn()) root.run("builtin:tailnet-send-file")
  }

  GlobalShortcut {
    appid: "omacast"
    name: "tailnet-cancel-transfer"
    description: "Cancel Tailnet Transfer"
    onPressed: if (root.tailnetSendOn()) root.run("builtin:tailnet-cancel-transfer")
  }

  GlobalShortcut {
    appid: "omacast"
    name: "tailnet-reveal-last-received"
    description: "Reveal Last Received File"
    onPressed: if (root.tailnetReceiveOn()) root.run("builtin:tailnet-reveal-last-received")
  }

  IpcHandler {
    id: ipc
    target: "omacast"
    // In the shell's registry, `omarchy-shell omacast …` is answered over the shell
    // socket instead of by a `qs ipc` client per call. Older shells have no registry.
    Component.onCompleted: { try { IpcRegistry.register(ipc) } catch (e) {} }
    Component.onDestruction: { try { IpcRegistry.unregister(ipc) } catch (e) {} }

    function toggle(): string {
      root.toggle()
      return root.opened ? "shown" : "hidden"
    }

    function show(): string {
      root.show()
      return "shown"
    }

    function hide(): string {
      root.hide()
      return "hidden"
    }

    function isOpen(): string {
      return root.opened ? "true" : "false"
    }

    function ping(): string {
      return "ok"
    }

    function run(commandId: string): string {
      return JSON.stringify(root.run(commandId))
    }

    function call(method: string, dataJson: string): string {
      var data = null
      if (dataJson && dataJson.length > 0) {
        try { data = JSON.parse(dataJson) } catch (e) {
          return JSON.stringify({ ok: false, error: "data is not JSON: " + e })
        }
      }
      return JSON.stringify(backend.callSync(method, data))
    }

    // [omakast-seam]
    function settings(): string {
      root.hide()
      customBridge.toggleSettings()
      return customBridge.settingsOpen ? "shown" : "hidden"
    }
  }
}
