import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import "ui"
import "custom" as Custom // [omakast-seam]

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
