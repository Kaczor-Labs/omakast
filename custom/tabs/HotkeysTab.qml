import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../CustomConfig.js" as CustomConfig
import "../components" as Controls

Item {
  id: root

  required property var bridge
  required property var settingsWindow

  // The Spotify and Tailnet rows show only while their switch is on.
  readonly property bool spotifyOn: !!(root.bridge && root.bridge.features && root.bridge.features.spotify === true)
  readonly property bool tailnetSendOn: !!(root.bridge && root.bridge.features && root.bridge.features.tailnetSend === true)
  readonly property bool tailnetReceiveOn: !!(root.bridge && root.bridge.features && root.bridge.features.tailnetReceive === true)
  readonly property var spotifyShortcuts: [
    { id: "omacast:spotify", title: "Spotify", subtitle: "Opens or hides the Spotify view" },
    { id: "omacast:spotify-play-pause", title: "Spotify Play / Pause", subtitle: "" },
    { id: "omacast:spotify-next", title: "Spotify Next Track", subtitle: "" },
    { id: "omacast:spotify-prev", title: "Spotify Previous Track", subtitle: "" }
  ]
  readonly property var tailnetSendShortcuts: [
    { id: "omacast:tailnet-send-clipboard", title: "Send Copied Files to Device", subtitle: "Tailnet" },
    { id: "omacast:tailnet-send-file", title: "Send File to Device", subtitle: "Tailnet" },
    { id: "omacast:tailnet-cancel-transfer", title: "Cancel Tailnet Transfer", subtitle: "Tailnet" }
  ]
  readonly property var tailnetReceiveShortcuts: [
    { id: "omacast:tailnet-reveal-last-received", title: "Reveal Last Received File", subtitle: "Tailnet" }
  ]
  readonly property var coreShortcuts: root.baseShortcuts
    .concat(root.spotifyOn ? root.spotifyShortcuts : [])
    .concat(root.tailnetSendOn ? root.tailnetSendShortcuts : [])
    .concat(root.tailnetReceiveOn ? root.tailnetReceiveShortcuts : [])
  readonly property var baseShortcuts: [
    { id: "omacast:toggle", title: "Show Launcher", subtitle: "Opens or hides the launcher" },
    { id: "omacast:settings", title: "Open Settings", subtitle: "Shows this window" },
    { id: "omacast:clipboard", title: "Clipboard History", subtitle: "" },
    { id: "omacast:paste-plain-text", title: "Paste Plain Text", subtitle: "" },
    { id: "omacast:emoji", title: "Emoji & Symbols", subtitle: "" },
    { id: "omacast:snippets", title: "Snippets", subtitle: "" },
    { id: "omacast:windows", title: "Switch Windows", subtitle: "" },
    { id: "omacast:theme", title: "Switch Theme", subtitle: "" },
    { id: "omacast:downloads", title: "Downloads", subtitle: "" },
    { id: "omacast:dictation", title: "Dictation", subtitle: "Starts and stops dictation" },
    { id: "omacast:mic-mute", title: "Microphone Mute", subtitle: "" },
    { id: "omacast:password-generator", title: "Password Generator", subtitle: "" },
    { id: "omacast:new-note", title: "New Note", subtitle: "Opens omacast-editor" }
  ]

  readonly property var coreIds: {
    var ids = ({})
    for (var i = 0; i < root.coreShortcuts.length; i++) ids[root.coreShortcuts[i].id] = true
    return ids
  }

  readonly property var sourceNames: ({
    app: "Application",
    wm: "Window Management",
    quicklink: "Quicklink",
    snippet: "Snippet",
    script: "Script Command",
    omarchy: "Omarchy",
    download: "Downloads",
    builtin: "Omakast",
    omacast: "Omakast"
  })

  property bool luaShown: false
  property var commandsById: ({})
  property string hotkeysFilePath: "~/.config/hypr/omacast-hotkeys.lua"
  property bool _dirty: false

  readonly property var hotkeysMap: (root.bridge && root.bridge.hotkeys) || ({})
  readonly property var conflictsMap: (root.bridge && root.bridge.conflicts) || ({})
  readonly property bool displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
  readonly property string lastError: String((root.bridge && root.bridge.lastHotkeyError) || "")
  readonly property string luaText: String((root.bridge && root.bridge.luaPreview) || "")

  readonly property var conflictEntries: {
    var map = root.conflictsMap
    var keys = Object.keys(map).sort()
    var out = []
    for (var i = 0; i < keys.length; i++) {
      var combo = keys[i]
      var rawIds = map[combo]
      if (!Array.isArray(rawIds) || rawIds.length === 0) continue
      var labels = []
      for (var j = 0; j < rawIds.length; j++) {
        labels.push(root.displayNameWithId(String(rawIds[j])))
      }
      out.push({ combo: combo, targets: labels.join(", ") })
    }
    return out
  }

  readonly property var commandHotkeyEntries: {
    var map = root.hotkeysMap
    var lookup = root.commandsById
    var out = []
    for (var id in map) {
      if (root.coreIds[id]) continue
      var combo = String(map[id] || "")
      if (!combo) continue
      var cmd = lookup[id] || null
      var title = root.friendlyName(id)
      var subtitle = cmd ? String(cmd.subtitle || cmd.typeLabel || "") : root.sourceName(id)
      out.push({
        id: String(id),
        combo: combo,
        title: title,
        subtitle: subtitle
      })
    }
    out.sort(function(a, b) {
      var ta = a.title.toLowerCase()
      var tb = b.title.toLowerCase()
      if (ta < tb) return -1
      if (ta > tb) return 1
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)
    })
    return out
  }

  function coreShortcutTitle(id) {
    for (var i = 0; i < root.coreShortcuts.length; i++) {
      if (root.coreShortcuts[i].id === id) return root.coreShortcuts[i].title
    }
    return ""
  }

  // "app:org.mozilla.firefox" -> "Firefox", "wm:left-half" -> "Left Half".
  function formatCommandId(id) {
    var raw = String(id || "")
    var tail = raw.slice(raw.indexOf(":") + 1).replace(/\.desktop$/i, "")
    if (raw.indexOf("app:") === 0 && tail.indexOf(".") >= 0) tail = tail.slice(tail.lastIndexOf(".") + 1)
    var words = tail.split(/[-_.\/\s]+/)
    var out = []
    for (var i = 0; i < words.length; i++) {
      if (words[i]) out.push(words[i].charAt(0).toUpperCase() + words[i].slice(1))
    }
    return out.length > 0 ? out.join(" ") : raw
  }

  // The name a person knows the command by; the formatted id when the command list has none.
  function friendlyName(id) {
    var coreTitle = root.coreShortcutTitle(id)
    if (coreTitle) return coreTitle
    var cmd = root.commandsById[id]
    if (cmd && cmd.title && String(cmd.title) !== String(id)) return String(cmd.title)
    return root.formatCommandId(id)
  }

  function sourceName(id) {
    var raw = String(id || "")
    var cut = raw.indexOf(":")
    return cut > 0 ? (root.sourceNames[raw.slice(0, cut)] || "") : ""
  }

  function displayNameWithId(id) {
    return root.friendlyName(id) + " (" + id + ")"
  }

  function comboHasConflict(combo) {
    if (!combo) return false
    var map = root.conflictsMap
    if (map[combo]) return true
    var lower = String(combo).toLowerCase()
    if (map[lower]) return true
    for (var key in map) {
      if (String(key).toLowerCase() === lower && map[key]) return true
    }
    return false
  }

  function conflictMessage(id, combo) {
    if (!combo) return ""
    var map = root.conflictsMap
    var list = map[combo] || map[String(combo).toLowerCase()]
    if (!Array.isArray(list)) {
      var lower = String(combo).toLowerCase()
      for (var key in map) {
        if (String(key).toLowerCase() === lower) {
          list = map[key]
          break
        }
      }
    }
    if (!Array.isArray(list) || list.length === 0) return ""
    var others = []
    for (var i = 0; i < list.length; i++) {
      if (list[i] !== id) others.push(root.displayNameWithId(String(list[i])))
    }
    return others.length > 0 ? ("Conflicts with: " + others.join(", ")) : "Hotkey conflict"
  }

  function callBackend(method, payload) {
    if (!root.bridge || !root.bridge.backend || typeof root.bridge.backend.callSync !== "function") {
      return { ok: false, data: null, error: "Backend unavailable" }
    }
    try {
      return root.bridge.backend.callSync(method, payload) || { ok: false, data: null, error: "Empty response" }
    } catch (e) {
      return { ok: false, data: null, error: String(e) }
    }
  }

  function showToast(style, message) {
    if (root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      root.settingsWindow.showToast(style, String(message || ""))
    }
  }

  function refreshData() {
    var cmdRes = root.callBackend("custom.listCommands", null)
    var byId = ({})
    if (cmdRes && cmdRes.ok && Array.isArray(cmdRes.data)) {
      for (var i = 0; i < cmdRes.data.length; i++) {
        var item = cmdRes.data[i]
        if (item && item.id) byId[String(item.id)] = item
      }
    }
    root.commandsById = byId

    var stateRes = root.callBackend("custom.getState", null)
    if (stateRes && stateRes.ok && stateRes.data && stateRes.data.hotkeysFile) {
      root.hotkeysFilePath = String(stateRes.data.hotkeysFile)
    } else {
      root.hotkeysFilePath = "~/.config/hypr/omacast-hotkeys.lua"
    }
  }

  function setHotkey(cmdId, combo) {
    var prevRev = root.bridge ? root.bridge.customRevision : -1
    var r = root.callBackend("custom.setHotkey", { id: cmdId, combo: combo })
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to set hotkey")
      return
    }
    if (r.data && r.data.lastHotkeyError) root.showToast("failure", String(r.data.lastHotkeyError))
    else root.showToast("success", "Hotkey updated")
    if (root.bridge && root.bridge.customRevision === prevRev) root.refreshData()
  }

  function removeHotkey(cmdId) {
    var prevRev = root.bridge ? root.bridge.customRevision : -1
    var r = root.callBackend("custom.removeHotkey", { id: cmdId })
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to remove hotkey")
      return
    }
    if (r.data && r.data.lastHotkeyError) root.showToast("failure", String(r.data.lastHotkeyError))
    else root.showToast("success", "Hotkey cleared")
    if (root.bridge && root.bridge.customRevision === prevRev) root.refreshData()
  }

  function reloadHyprlandBinds() {
    var r = root.callBackend("custom.reloadHotkeys", null)
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to reload Hyprland bindings")
      return
    }
    if (r.data && r.data.lastHotkeyError) {
      root.showToast("failure", String(r.data.lastHotkeyError))
      return
    }
    root.showToast("success", "Hyprland bindings reloaded")
  }

  onBridgeChanged: root.refreshData()
  Component.onCompleted: root.refreshData()
  onVisibleChanged: if (root.visible && root._dirty) { root._dirty = false; root.refreshData() }

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onCustomRevisionChanged() {
      if (root.visible) root.refreshData()
      else root._dirty = true
    }
  }

  Connections {
    target: (root.bridge && root.bridge.backend) ? root.bridge.backend : null
    ignoreUnknownSignals: true
    function onReadyChanged() {
      if (root.visible) root.refreshData()
      else root._dirty = true
    }
  }

  Flickable {
    id: scrollFlick
    anchors.fill: parent
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    contentWidth: width
    contentHeight: cardsColumn.implicitHeight + Style.space(32)

    WheelScroll {
      flickable: scrollFlick
      stepHeight: Style.space(46)
    }

    ScrollBar.vertical: ScrollBar {
      id: vScrollBar
      policy: ScrollBar.AsNeeded
      background: Item {}
      contentItem: Rectangle {
        implicitWidth: Style.space(6)
        radius: width / 2
        color: Util.alpha(Commons.Color.menu.text, vScrollBar.pressed ? 0.45 : (vScrollBar.hovered ? 0.30 : 0.16))
      }
    }

    ColumnLayout {
      id: cardsColumn
      x: Style.space(24)
      y: Style.space(4)
      width: Math.max(0, scrollFlick.width - Style.space(48))
      spacing: Style.space(22)

      Controls.Notice {
        visible: root.lastError.trim().length > 0
        tone: "urgent"
        title: "Hotkey Error"
        text: root.lastError
      }

      Controls.Notice {
        visible: root.conflictEntries.length > 0
        title: "Shortcut Conflicts"

        body: Repeater {
          model: root.conflictEntries

          RowLayout {
            id: conflictRow
            required property var modelData
            Layout.fillWidth: true
            spacing: Style.space(8)

            Controls.Badge {
              Layout.alignment: Qt.AlignTop
              tone: "warning"
              mono: true
              text: CustomConfig.displayCombo(conflictRow.modelData.combo, root.displayHyperSymbol)
            }

            Text {
              Layout.fillWidth: true
              Layout.alignment: Qt.AlignVCenter
              textFormat: Text.PlainText
              text: conflictRow.modelData.targets
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
              wrapMode: Text.Wrap
            }
          }
        }
      }

      Controls.SectionCard {
        title: "Omakast"

        Repeater {
          model: root.coreShortcuts

          Controls.SettingRow {
            id: coreRow
            required property var modelData
            readonly property string boundCombo: String(root.hotkeysMap[modelData.id] || "")
            title: modelData.title
            subtitle: modelData.subtitle

            Controls.HotkeyRecorder {
              combo: coreRow.boundCombo
              displayHyperSymbol: root.displayHyperSymbol
              hasConflict: root.comboHasConflict(coreRow.boundCombo)
              conflictText: root.conflictMessage(coreRow.modelData.id, coreRow.boundCombo)
              onRecorded: function(nextCombo) { root.setHotkey(coreRow.modelData.id, nextCombo) }
              onCleared: root.removeHotkey(coreRow.modelData.id)
            }
          }
        }
      }

      Controls.SectionCard {
        title: "Commands"
        footer: "Give any command, app, script or Omarchy action a shortcut in the Commands tab."

        Controls.SettingRow {
          visible: root.commandHotkeyEntries.length === 0
          title: "No command shortcuts yet"

          Controls.ActionButton {
            text: "Open Commands"
            onClicked: if (root.bridge) root.bridge.activeTab = "commands"
          }
        }

        Repeater {
          model: root.commandHotkeyEntries

          Controls.SettingRow {
            id: cmdHotkeyRow
            required property var modelData
            title: modelData.title
            subtitle: modelData.subtitle
            subtitleLines: 1

            Controls.HotkeyRecorder {
              combo: cmdHotkeyRow.modelData.combo
              displayHyperSymbol: root.displayHyperSymbol
              hasConflict: root.comboHasConflict(cmdHotkeyRow.modelData.combo)
              conflictText: root.conflictMessage(cmdHotkeyRow.modelData.id, cmdHotkeyRow.modelData.combo)
              onRecorded: function(nextCombo) { root.setHotkey(cmdHotkeyRow.modelData.id, nextCombo) }
              onCleared: root.removeHotkey(cmdHotkeyRow.modelData.id)
            }
          }
        }
      }

      Controls.SectionCard {
        title: "Hyprland"

        Controls.SettingRow {
          title: "Bindings File"
          subtitle: root.hotkeysFilePath
          monoSubtitle: true

          Controls.ActionButton {
            text: "Reload Binds"
            onClicked: root.reloadHyprlandBinds()
          }
        }

        Controls.SettingRow {
          title: "Generated Lua"
          subtitle: "What Omakast writes into that file"

          Controls.ActionButton {
            text: root.luaShown ? "Hide" : "Show"
            onClicked: root.luaShown = !root.luaShown
          }

          extra: Rectangle {
            visible: root.luaShown
            Layout.fillWidth: true
            implicitHeight: Math.min(Style.space(260), previewArea.implicitHeight + Style.space(8))
            radius: Style.cornerRadius
            color: Util.alpha(Commons.Color.menu.text, 0.05)

            Flickable {
              id: previewFlick
              anchors.fill: parent
              anchors.margins: Style.space(4)
              clip: true
              boundsBehavior: Flickable.StopAtBounds
              contentWidth: Math.max(width, previewArea.implicitWidth)
              contentHeight: Math.max(height, previewArea.implicitHeight)

              ScrollBar.horizontal: ScrollBar {
                id: hScrollBar
                policy: ScrollBar.AsNeeded
                contentItem: Rectangle {
                  implicitHeight: Style.space(4)
                  radius: height / 2
                  color: Util.alpha(Commons.Color.menu.text, hScrollBar.pressed || hScrollBar.hovered ? 0.45 : 0.2)
                }
              }

              TextArea {
                id: previewArea
                width: Math.max(previewFlick.width, implicitWidth)
                readOnly: true
                selectByMouse: true
                textFormat: Text.PlainText
                wrapMode: Text.NoWrap
                text: root.luaText.length > 0 ? root.luaText : "-- No Omakast hotkeys configured yet."
                color: root.luaText.length > 0 ? Commons.Color.menu.text : Commons.Color.muted
                selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
                selectedTextColor: Commons.Color.menu.text
                font.family: Style.font.family
                font.pixelSize: Style.font.bodySmall
                leftPadding: Style.space(6)
                rightPadding: Style.space(6)
                topPadding: Style.space(4)
                // Room for the horizontal scrollbar under the last line.
                bottomPadding: Style.space(18)
                background: null
              }
            }
          }
        }
      }
    }
  }
}
