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

  readonly property var coreShortcuts: [
    { id: "omacast:toggle", title: "Toggle Omakast", subtitle: "Open or hide the main launcher window" },
    { id: "omacast:settings", title: "Open Settings", subtitle: "Show the Omakast settings window" },
    { id: "omacast:theme", title: "Switch Theme", subtitle: "Toggle the Omarchy theme switcher" },
    { id: "omacast:clipboard", title: "Clipboard History", subtitle: "Toggle the clipboard history view" },
    { id: "omacast:emoji", title: "Emoji & Symbols", subtitle: "Open the emoji and symbol picker" },
    { id: "omacast:windows", title: "Switch Windows", subtitle: "Open the Hyprland MRU open-window switcher directly." }
  ]

  readonly property var coreIds: ({
    "omacast:toggle": true,
    "omacast:settings": true,
    "omacast:theme": true,
    "omacast:clipboard": true,
    "omacast:emoji": true,
    "omacast:windows": true
  })

  property var commandsById: ({})
  property string hotkeysFilePath: "~/.config/hypr/omacast-hotkeys.lua"
  property bool _dirty: false

  readonly property var hotkeysMap: (root.bridge && root.bridge.hotkeys) || ({})
  readonly property var conflictsMap: (root.bridge && root.bridge.conflicts) || ({})
  readonly property bool displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
  readonly property string lastError: String((root.bridge && root.bridge.lastHotkeyError) || "")
  readonly property string luaText: String((root.bridge && root.bridge.luaPreview) || "")

  function hyperKeySubtitle() {
    var st = root.bridge && root.bridge.hyperKeyStatus ? root.bridge.hyperKeyStatus : null
    if (!st) return "Status unavailable"
    if (st.summary) return String(st.summary)
    return st.active ? "Active (Ctrl + Alt + Shift + Super)" : "Inactive (keyd not running)"
  }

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
      var title = cmd && cmd.title ? String(cmd.title) : String(id)
      var subtitle = cmd ? String(cmd.subtitle || cmd.typeLabel || "") : ""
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

  function displayNameWithId(id) {
    var coreTitle = root.coreShortcutTitle(id)
    if (coreTitle) return coreTitle + " (" + id + ")"
    var cmd = root.commandsById[id]
    if (cmd && cmd.title && String(cmd.title) !== id) return String(cmd.title) + " (" + id + ")"
    return id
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
    var prevRev = root.bridge ? root.bridge.revision : -1
    var r = root.callBackend("custom.setHotkey", { id: cmdId, combo: combo })
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to set hotkey")
      return
    }
    if (r.data && r.data.lastHotkeyError) root.showToast("failure", String(r.data.lastHotkeyError))
    else root.showToast("success", "Hotkey updated")
    if (root.bridge && root.bridge.revision === prevRev) root.refreshData()
  }

  function removeHotkey(cmdId) {
    var prevRev = root.bridge ? root.bridge.revision : -1
    var r = root.callBackend("custom.removeHotkey", { id: cmdId })
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to remove hotkey")
      return
    }
    if (r.data && r.data.lastHotkeyError) root.showToast("failure", String(r.data.lastHotkeyError))
    else root.showToast("success", "Hotkey cleared")
    if (root.bridge && root.bridge.revision === prevRev) root.refreshData()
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

  function bindSlotWidth(item) {
    if (item && item.parent && String(item.parent).indexOf("Layout") < 0) {
      item.width = Qt.binding(function() { return item.parent ? item.parent.width : 0 })
    }
  }

  onBridgeChanged: root.refreshData()
  Component.onCompleted: root.refreshData()
  onVisibleChanged: if (root.visible && root._dirty) { root._dirty = false; root.refreshData() }

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onRevisionChanged() {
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
    contentHeight: cardsColumn.implicitHeight + Style.space(40)

    WheelScroll {
      flickable: scrollFlick
      stepHeight: Style.space(44)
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
      y: Style.space(20)
      width: Math.max(0, scrollFlick.width - Style.space(48))
      spacing: Style.space(16)

      Rectangle {
        visible: root.lastError.trim().length > 0
        Layout.fillWidth: true
        implicitHeight: errorCol.implicitHeight + Style.space(20)
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.urgent, 0.12)
        border.width: 1
        border.color: Util.alpha(Commons.Color.urgent, 0.55)

        ColumnLayout {
          id: errorCol
          anchors.fill: parent
          anchors.margins: Style.space(10)
          spacing: Style.space(4)

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: "Hotkey Error"
            color: Commons.Color.urgent
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.body
            font.weight: Font.DemiBold
          }

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: root.lastError
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            wrapMode: Text.Wrap
          }
        }
      }

      Rectangle {
        visible: root.conflictEntries.length > 0
        Layout.fillWidth: true
        implicitHeight: conflictCol.implicitHeight + Style.space(22)
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.warning, 0.12)
        border.width: 1
        border.color: Util.alpha(Commons.Color.warning, 0.5)

        ColumnLayout {
          id: conflictCol
          anchors.fill: parent
          anchors.margins: Style.space(11)
          spacing: Style.space(6)

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: "Hotkey Conflicts Detected"
            color: Commons.Color.warning
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.body
            font.weight: Font.DemiBold
          }

          Repeater {
            model: root.conflictEntries

            RowLayout {
              required property var modelData
              Layout.fillWidth: true
              spacing: Style.space(8)

              Rectangle {
                implicitWidth: comboBadgeText.implicitWidth + Style.space(12)
                implicitHeight: comboBadgeText.implicitHeight + Style.space(6)
                Layout.preferredWidth: implicitWidth
                Layout.minimumWidth: implicitWidth
                Layout.preferredHeight: implicitHeight
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.warning, 0.2)
                border.width: 1
                border.color: Util.alpha(Commons.Color.warning, 0.45)
                Layout.alignment: Qt.AlignTop

                Text {
                  id: comboBadgeText
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: CustomConfig.displayCombo(modelData.combo, root.displayHyperSymbol)
                  color: Commons.Color.warning
                  font.family: Style.font.family
                  font.pixelSize: Style.font.bodySmall
                  font.weight: Font.DemiBold
                }
              }

              Text {
                Layout.fillWidth: true
                Layout.alignment: Qt.AlignVCenter
                textFormat: Text.PlainText
                text: modelData.targets
                color: Commons.Color.menu.text
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                wrapMode: Text.Wrap
              }
            }
          }
        }
      }

      Controls.SectionCard {
        Layout.fillWidth: true
        title: "Hyper Key"
        subtitle: "System-wide Caps Lock modifier via keyd with Polish Option keys preserved"

        Controls.SettingRow {
          title: "Caps Lock Hyper Key (keyd)"
          subtitle: root.hyperKeySubtitle()

          Controls.ActionButton {
            text: "Refresh"
            onClicked: if (root.bridge && typeof root.bridge.refreshHyperKeyStatus === "function") root.bridge.refreshHyperKeyStatus()
          }
        }

        Controls.SettingRow {
          title: "Display Hyper shortcuts as \u2726"
          subtitle: "Show Ctrl+Alt+Shift+Super bindings as \u2726 in Omakast Settings"

          Controls.ToggleSwitch {
            checked: root.displayHyperSymbol
            onToggled: function(v) {
              if (root.bridge && typeof root.bridge.setDisplayHyperSymbol === "function") root.bridge.setDisplayHyperSymbol(v)
            }
          }
        }
      }

      Controls.SectionCard {
        Layout.fillWidth: true
        title: "Core Omakast Shortcuts"
        subtitle: "Global shortcuts for opening Omakast and its built-in views"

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
              placeholder: "Record"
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
        Layout.fillWidth: true
        title: "Command Hotkeys"
        subtitle: "Shortcuts bound to individual commands, apps, scripts, and Omarchy actions"

        Text {
          visible: root.commandHotkeyEntries.length === 0
          Layout.fillWidth: true
          Component.onCompleted: root.bindSlotWidth(this)
          textFormat: Text.PlainText
          text: "No command hotkeys bound yet. Assign shortcuts to any command in the Commands tab."
          color: Commons.Color.muted
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.bodySmall
          wrapMode: Text.Wrap
        }

        Repeater {
          model: root.commandHotkeyEntries

          Item {
            id: cmdHotkeyRow
            required property var modelData
            Layout.fillWidth: true
            Component.onCompleted: root.bindSlotWidth(this)
            height: cmdRowLayout.implicitHeight + Style.space(8)

            RowLayout {
              id: cmdRowLayout
              anchors.fill: parent
              anchors.topMargin: Style.space(4)
              anchors.bottomMargin: Style.space(4)
              spacing: Style.space(10)

              ColumnLayout {
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.alignment: Qt.AlignVCenter
                spacing: Style.space(2)

                Text {
                  Layout.fillWidth: true
                  textFormat: Text.PlainText
                  text: cmdHotkeyRow.modelData.title
                  color: Commons.Color.menu.text
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.body
                  elide: Text.ElideRight
                }

                Text {
                  Layout.fillWidth: true
                  visible: text.length > 0
                  textFormat: Text.PlainText
                  text: cmdHotkeyRow.modelData.subtitle
                  color: Commons.Color.muted
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.caption
                  elide: Text.ElideRight
                }
              }

              Controls.HotkeyRecorder {
                Layout.alignment: Qt.AlignVCenter
                combo: cmdHotkeyRow.modelData.combo
                placeholder: "Key"
                displayHyperSymbol: root.displayHyperSymbol
                hasConflict: root.comboHasConflict(cmdHotkeyRow.modelData.combo)
                conflictText: root.conflictMessage(cmdHotkeyRow.modelData.id, cmdHotkeyRow.modelData.combo)
                onRecorded: function(nextCombo) { root.setHotkey(cmdHotkeyRow.modelData.id, nextCombo) }
                onCleared: root.removeHotkey(cmdHotkeyRow.modelData.id)
              }
            }
          }
        }
      }

      Controls.SectionCard {
        Layout.fillWidth: true
        title: "Hyprland Bindings Preview"
        subtitle: "Generated Lua configuration written for Hyprland"

        ColumnLayout {
          Layout.fillWidth: true
          Component.onCompleted: root.bindSlotWidth(this)
          spacing: Style.space(8)

          RowLayout {
            Layout.fillWidth: true
            spacing: Style.space(10)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: root.hotkeysFilePath
              color: Commons.Color.muted
              font.family: Style.font.family
              font.pixelSize: Style.font.bodySmall
              elide: Text.ElideMiddle
              Layout.alignment: Qt.AlignVCenter
            }

            Controls.ActionButton {
              text: "Reload Hyprland Binds"
              onClicked: root.reloadHyprlandBinds()
            }
          }

          Rectangle {
            Layout.fillWidth: true
            implicitHeight: Math.max(Style.space(88), previewArea.implicitHeight + Style.space(18))
            radius: Style.cornerRadius
            color: Util.alpha(Commons.Color.menu.text, 0.035)
            border.width: 1
            border.color: Util.alpha(Commons.Color.menu.border, 0.2)

            Flickable {
              id: previewFlick
              anchors.fill: parent
              anchors.margins: Style.space(4)
              clip: true
              boundsBehavior: Flickable.StopAtBounds
              flickableDirection: Flickable.HorizontalFlick
              contentWidth: Math.max(width, previewArea.implicitWidth)
              contentHeight: height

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
                height: previewFlick.height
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
                bottomPadding: Style.space(8)
                background: null
              }
            }
          }
        }
      }
    }
  }
}
