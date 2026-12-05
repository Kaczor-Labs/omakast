import QtQuick
import QtQuick.Layouts
import Quickshell
import qs.Commons
import qs.Commons as Commons
import "tabs" as Tabs
import "CustomConfig.js" as CustomConfig

FloatingWindow {
  id: root

  required property var bridge

  title: "Omakast Settings"
  implicitWidth: 980
  implicitHeight: 680
  minimumSize: Qt.size(760, 520)
  color: Commons.Color.menu.background
  visible: !!(root.bridge && root.bridge.settingsOpen)

  readonly property var borderSpec: Border.surfaceSpec("menu", "border", Commons.Color.menu.border, Math.max(1, Style.space(2)))
  readonly property bool recordingHotkey: !!(focusScope.activeFocusItem && focusScope.activeFocusItem.isHotkeyRecorder && focusScope.activeFocusItem.recording)

  property int enabledFeaturesCount: 0
  property int hotkeysCount: 0
  property int commandsCount: 0
  property int conflictCount: 0

  readonly property var featureKeys: CustomConfig.FEATURE_KEYS

  readonly property var tabsModel: [
    { id: "general", label: "General" },
    { id: "features", label: "Features" },
    { id: "commands", label: "Commands" },
    { id: "quicklinks", label: "Quicklinks", glyph: "\uf0c1" },
    { id: "snippets", label: "Snippets" },
    { id: "downloads", label: "Downloads" },
    { id: "hotkeys", label: "Hotkeys" },
    { id: "system", label: "System" }
  ]

  function showToast(style, message) {
    if (root.bridge) root.bridge.showToast(style, message)
  }

  function activeTabIndex() {
    var current = root.bridge ? root.bridge.activeTab : "general"
    for (let i = 0; i < tabsModel.length; i++) {
      if (tabsModel[i].id === current) return i
    }
    return 0
  }

  function activeTabTitle() {
    return tabsModel[activeTabIndex()].label
  }

  function refreshCounts() {
    if (!root.bridge) return
    var f = root.bridge.features || {}
    var keys = root.featureKeys
    var fCount = 0
    for (let i = 0; i < keys.length; i++) {
      if (f[keys[i]]) fCount++
    }
    root.enabledFeaturesCount = fCount

    var hk = root.bridge.hotkeys || {}
    var hkCount = 0
    for (const id in hk) {
      if (String(hk[id] || "").trim().length > 0) hkCount++
    }
    root.hotkeysCount = hkCount

    var conf = root.bridge.conflicts || {}
    var cCount = 0
    for (const combo in conf) {
      if (Array.isArray(conf[combo]) && conf[combo].length > 0) cCount++
    }
    root.conflictCount = cCount

    if (root.bridge.backend) {
      const r = root.bridge.backend.callSync("custom.listCommands", null)
      if (r && r.ok) {
        if (Array.isArray(r.data)) root.commandsCount = r.data.length
        else if (r.data && Array.isArray(r.data.commands)) root.commandsCount = r.data.commands.length
      }
    }
  }

  onVisibleChanged: {
    if (visible) {
      root.refreshCounts()
      Qt.callLater(function() { focusScope.forceActiveFocus() })
    } else if (root.bridge && root.bridge.settingsOpen) {
      root.bridge.closeSettings()
    }
  }

  Component.onCompleted: {
    root.refreshCounts()
    if (root.visible) Qt.callLater(function() { focusScope.forceActiveFocus() })
  }

  Connections {
    target: root.bridge
    ignoreUnknownSignals: true
    function onRevisionChanged() { root.refreshCounts() }
    function onFeaturesChanged() { root.refreshCounts() }
    function onHotkeysChanged() { root.refreshCounts() }
    function onConflictsChanged() { root.refreshCounts() }
  }

  FocusScope {
    id: focusScope
    anchors.fill: parent
    focus: true

    readonly property Item activeFocusItem: Window.activeFocusItem

    Keys.onEscapePressed: function(event) {
      if (root.recordingHotkey) {
        event.accepted = true
        return
      }
      var item = focusScope.activeFocusItem
      if (item && (item instanceof TextInput || item instanceof TextEdit)) {
        focusScope.forceActiveFocus()
        event.accepted = true
        return
      }
      if (root.bridge) root.bridge.closeSettings()
      event.accepted = true
    }

    Keys.onPressed: function(event) {
      if (root.recordingHotkey) return
      var ctrl = (event.modifiers & Qt.ControlModifier) !== 0
      var alt = (event.modifiers & Qt.AltModifier) !== 0
      var shift = (event.modifiers & Qt.ShiftModifier) !== 0
      var meta = (event.modifiers & Qt.MetaModifier) !== 0
      if (ctrl && !alt && !shift && !meta) {
        if (event.key >= Qt.Key_1 && event.key < Qt.Key_1 + root.tabsModel.length) {
          var idx = event.key - Qt.Key_1
          if (root.bridge && idx >= 0 && idx < root.tabsModel.length) {
            root.bridge.activeTab = root.tabsModel[idx].id
            focusScope.forceActiveFocus()
            event.accepted = true
          }
          return
        }
        if (event.key === Qt.Key_F && root.bridge) {
          root.bridge.activeTab = "commands"
          Qt.callLater(function() {
            if (contentLoader.item && contentLoader.item.commandsTab) contentLoader.item.commandsTab.focusSearch()
          })
          event.accepted = true
        }
      }
    }

    MouseArea {
      anchors.fill: parent
      acceptedButtons: Qt.LeftButton
      onClicked: focusScope.forceActiveFocus()
    }

    RowLayout {
      anchors.fill: parent
      spacing: 0

      Rectangle {
        Layout.preferredWidth: Style.space(210)
        Layout.minimumWidth: Style.space(210)
        Layout.maximumWidth: Style.space(210)
        Layout.fillHeight: true
        color: Util.alpha(Commons.Color.menu.text, 0.03)

        ColumnLayout {
          anchors.fill: parent
          anchors.margins: Style.space(14)
          spacing: Style.space(14)

          ColumnLayout {
            Layout.fillWidth: true
            spacing: Style.space(2)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Omakast"
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.heading
              font.bold: true
            }

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Launcher & Omarchy Settings"
              color: Commons.Color.muted
              wrapMode: Text.WordWrap
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
            }
          }

          Rectangle {
            Layout.fillWidth: true
            Layout.preferredHeight: 1
            color: Util.alpha(Commons.Color.menu.text, 0.08)
          }

          ColumnLayout {
            Layout.fillWidth: true
            spacing: Style.space(4)

            Repeater {
              model: root.tabsModel

              Rectangle {
                id: navItem
                required property var modelData
                readonly property bool selected: root.bridge && root.bridge.activeTab === modelData.id
                readonly property bool hovered: navMouse.containsMouse

                Layout.fillWidth: true
                Layout.preferredHeight: Style.space(34)
                radius: Style.cornerRadius
                color: navItem.selected
                  ? Commons.Color.menu.selectedBackground
                  : (navItem.hovered ? Util.alpha(Commons.Color.menu.text, 0.06) : "transparent")

                Behavior on color { ColorAnimation { duration: Style.duration(100) } }

                Rectangle {
                  visible: navItem.selected
                  anchors.left: parent.left
                  anchors.verticalCenter: parent.verticalCenter
                  width: Style.space(3)
                  height: parent.height * 0.55
                  radius: width / 2
                  color: Commons.Color.menu.selectedText
                }

                RowLayout {
                  anchors.fill: parent
                  anchors.leftMargin: Style.space(12)
                  anchors.rightMargin: Style.space(10)
                  spacing: Style.space(6)

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: navItem.modelData.label
                    color: navItem.selected ? Commons.Color.menu.selectedText : Commons.Color.menu.text
                    opacity: navItem.selected ? 1.0 : (navItem.hovered ? 0.92 : 0.78)
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.body
                    font.weight: navItem.selected ? Font.DemiBold : Font.Normal
                  }

                  Rectangle {
                    visible: navItem.modelData.id === "hotkeys" && root.conflictCount > 0
                    Layout.preferredWidth: Math.max(Style.space(18), conflictLabel.implicitWidth + Style.space(8))
                    Layout.preferredHeight: Style.space(18)
                    radius: height / 2
                    color: Util.alpha(Commons.Color.warning, 0.22)
                    border.width: 1
                    border.color: Commons.Color.warning

                    Text {
                      id: conflictLabel
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: String(root.conflictCount)
                      color: Commons.Color.warning
                      font.family: Style.font.menuFamily
                      font.pixelSize: Style.font.caption
                      font.bold: true
                    }
                  }
                }

                MouseArea {
                  id: navMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: {
                    focusScope.forceActiveFocus()
                    if (root.bridge) root.bridge.activeTab = navItem.modelData.id
                  }
                }
              }
            }
          }

          Item { Layout.fillHeight: true }

          Rectangle {
            Layout.fillWidth: true
            Layout.preferredHeight: statusText.implicitHeight + Style.space(14)
            radius: Style.cornerRadius
            color: Util.alpha(Commons.Color.menu.text, 0.04)
            border.width: 1
            border.color: Util.alpha(Border.color(root.borderSpec), 0.14)

            Text {
              id: statusText
              anchors.fill: parent
              anchors.margins: Style.space(7)
              textFormat: Text.PlainText
              text: root.enabledFeaturesCount + "/" + root.featureKeys.length + " features \u00B7 " + root.hotkeysCount + " hotkeys \u00B7 " + root.commandsCount + " commands"
              color: Commons.Color.muted
              wrapMode: Text.WordWrap
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
            }
          }
        }

        Rectangle {
          anchors.top: parent.top
          anchors.bottom: parent.bottom
          anchors.right: parent.right
          width: 1
          color: Util.alpha(Commons.Color.menu.text, 0.1)
        }
      }

      ColumnLayout {
        Layout.fillWidth: true
        Layout.fillHeight: true
        spacing: 0

        Item {
          Layout.fillWidth: true
          Layout.preferredHeight: Style.space(54)

          RowLayout {
            anchors.fill: parent
            anchors.leftMargin: Style.space(24)
            anchors.rightMargin: Style.space(24)
            spacing: Style.space(12)

            Text {
              textFormat: Text.PlainText
              text: root.activeTabTitle()
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.heading
              font.bold: true
            }

            Item { Layout.fillWidth: true }

            Rectangle {
              visible: !!(root.bridge && root.bridge.toastMessage)
              Layout.maximumWidth: Style.space(420)
              implicitWidth: toastLabel.implicitWidth + Style.space(20)
              implicitHeight: toastLabel.implicitHeight + Style.space(10)
              radius: Style.cornerRadius
              color: {
                var st = root.bridge ? root.bridge.toastStyle : ""
                if (st === "failure") return Util.alpha(Commons.Color.urgent, 0.16)
                if (st === "success") return Util.alpha(Commons.Color.menu.selectedText, 0.14)
                return Util.alpha(Commons.Color.menu.text, 0.08)
              }
              border.width: 1
              border.color: {
                var st = root.bridge ? root.bridge.toastStyle : ""
                if (st === "failure") return Util.alpha(Commons.Color.urgent, 0.55)
                if (st === "success") return Util.alpha(Commons.Color.menu.selectedText, 0.45)
                return Util.alpha(Commons.Color.menu.text, 0.18)
              }

              Text {
                id: toastLabel
                anchors.centerIn: parent
                width: Math.min(implicitWidth, Style.space(400))
                textFormat: Text.PlainText
                text: root.bridge ? root.bridge.toastMessage : ""
                color: {
                  var st = root.bridge ? root.bridge.toastStyle : ""
                  if (st === "failure") return Commons.Color.urgent
                  if (st === "success") return Commons.Color.menu.selectedText
                  return Commons.Color.menu.text
                }
                elide: Text.ElideRight
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                font.weight: Font.Medium
              }
            }
          }

          Rectangle {
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            height: 1
            color: Util.alpha(Commons.Color.menu.text, 0.1)
          }
        }

        Loader {
          id: contentLoader
          Layout.fillWidth: true
          Layout.fillHeight: true
          active: !!(root.bridge && root.bridge.settingsOpen)

          sourceComponent: StackLayout {
            property alias commandsTab: commandsTabItem
            currentIndex: root.activeTabIndex()

            Tabs.GeneralTab {
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }

            Tabs.FeaturesTab {
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }

            Tabs.CommandsTab {
              id: commandsTabItem
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }

            Tabs.QuicklinksTab {
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }

            Tabs.SnippetsTab {
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }

            Tabs.DownloadsTab {
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }

            Tabs.HotkeysTab {
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }

            Tabs.SystemTab {
              Layout.fillWidth: true
              Layout.fillHeight: true
              bridge: root.bridge
              settingsWindow: root
            }
          }
        }
      }
    }
  }
}
