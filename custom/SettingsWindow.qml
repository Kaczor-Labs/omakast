import QtQuick
import QtQuick.Layouts
import Quickshell
import qs.Commons
import qs.Commons as Commons
import "tabs" as Tabs

FloatingWindow {
  id: root

  required property var bridge

  title: "Omakast Settings"
  implicitWidth: 960
  implicitHeight: 700
  minimumSize: Qt.size(820, 560)
  color: Commons.Color.menu.background
  visible: !!(root.bridge && root.bridge.settingsOpen)

  readonly property bool recordingHotkey: !!(focusScope.activeFocusItem && focusScope.activeFocusItem.isHotkeyRecorder && focusScope.activeFocusItem.recording)

  // Tab index -> true once the tab has been shown since Settings opened.
  property var visitedTabs: ({})
  property int conflictCount: 0

  // Sidebar order. The Loaders in the StackLayout below follow the same order.
  readonly property var tabsModel: [
    { id: "general", label: "General", group: "General", glyph: "" },
    { id: "hotkeys", label: "Hotkeys", group: "General", glyph: "" },
    { id: "commands", label: "Commands", group: "Launcher", glyph: "" },
    { id: "quicklinks", label: "Quicklinks", group: "Launcher", glyph: "" },
    { id: "features", label: "Features", group: "Features", glyph: "" },
    { id: "snippets", label: "Snippets", group: "Features", glyph: "" },
    { id: "downloads", label: "Downloads", group: "Features", glyph: "" },
    { id: "system", label: "System", group: "Advanced", glyph: "" }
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

  function selectTab(index) {
    if (!root.bridge) return
    var count = root.tabsModel.length
    root.bridge.activeTab = root.tabsModel[((index % count) + count) % count].id
    focusScope.forceActiveFocus()
  }

  function markTabVisited() {
    if (!root.bridge || !root.bridge.settingsOpen) {
      root.visitedTabs = ({})
      return
    }
    var index = root.activeTabIndex()
    if (root.visitedTabs[index]) return
    var next = Object.assign({}, root.visitedTabs)
    next[index] = true
    root.visitedTabs = next
  }

  // A toast belongs to the tab that raised it.
  function clearToast() {
    if (root.bridge && root.bridge.toastMessage) root.bridge.showToast("", "")
  }

  function refreshConflicts() {
    var conf = (root.bridge && root.bridge.conflicts) || {}
    var count = 0
    for (const combo in conf) {
      if (Array.isArray(conf[combo]) && conf[combo].length > 0) count++
    }
    root.conflictCount = count
  }

  // The search field of the tab in view, or of Commands when it has none.
  function focusSearch() {
    var loader = tabStack.children[root.activeTabIndex()]
    if (loader && loader.item && typeof loader.item.focusSearch === "function") {
      loader.item.focusSearch()
      return
    }
    if (!root.bridge) return
    root.bridge.activeTab = "commands"
    Qt.callLater(function() {
      if (commandsTabLoader.item) commandsTabLoader.item.focusSearch()
    })
  }

  onVisibleChanged: {
    if (visible) {
      root.refreshConflicts()
      Qt.callLater(function() { focusScope.forceActiveFocus() })
    } else if (root.bridge && root.bridge.settingsOpen) {
      root.bridge.closeSettings()
    }
  }

  Component.onCompleted: {
    root.markTabVisited()
    root.refreshConflicts()
    if (root.visible) Qt.callLater(function() { focusScope.forceActiveFocus() })
  }

  Connections {
    target: root.bridge
    ignoreUnknownSignals: true
    function onSettingsOpenChanged() { root.markTabVisited() }
    function onActiveTabChanged() {
      root.markTabVisited()
      root.clearToast()
    }
    function onConflictsChanged() { root.refreshConflicts() }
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
      if (!ctrl || alt || meta) return
      if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
        root.selectTab(root.activeTabIndex() + (shift || event.key === Qt.Key_Backtab ? -1 : 1))
        event.accepted = true
        return
      }
      if (shift) return
      if (event.key >= Qt.Key_1 && event.key < Qt.Key_1 + root.tabsModel.length) {
        root.selectTab(event.key - Qt.Key_1)
        event.accepted = true
      } else if (event.key === Qt.Key_F) {
        root.focusSearch()
        event.accepted = true
      } else if (event.key === Qt.Key_W) {
        if (root.bridge) root.bridge.closeSettings()
        event.accepted = true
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
        Layout.preferredWidth: Style.space(212)
        Layout.minimumWidth: Style.space(212)
        Layout.maximumWidth: Style.space(212)
        Layout.fillHeight: true
        color: Util.alpha(Commons.Color.menu.text, 0.03)

        ColumnLayout {
          anchors.fill: parent
          anchors.leftMargin: Style.space(10)
          anchors.rightMargin: Style.space(10)
          anchors.bottomMargin: Style.space(12)
          spacing: 0

          Text {
            Layout.fillWidth: true
            Layout.preferredHeight: Style.space(56)
            Layout.leftMargin: Style.space(8)
            verticalAlignment: Text.AlignVCenter
            textFormat: Text.PlainText
            text: "Omakast"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.title
            font.weight: Font.DemiBold
          }

          Repeater {
            model: root.tabsModel

            ColumnLayout {
              id: navEntry
              required property var modelData
              required property int index
              readonly property bool startsGroup: index === 0 || root.tabsModel[index - 1].group !== modelData.group
              readonly property bool selected: !!root.bridge && root.bridge.activeTab === modelData.id

              Layout.fillWidth: true
              spacing: 0

              Text {
                visible: navEntry.startsGroup
                Layout.fillWidth: true
                Layout.leftMargin: Style.space(8)
                Layout.topMargin: navEntry.index === 0 ? 0 : Style.space(16)
                Layout.bottomMargin: Style.space(6)
                textFormat: Text.PlainText
                text: navEntry.modelData.group
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
                font.weight: Font.DemiBold
                font.capitalization: Font.AllUppercase
                font.letterSpacing: 0.6
              }

              Rectangle {
                Layout.fillWidth: true
                Layout.preferredHeight: Style.space(32)
                Layout.bottomMargin: Style.space(2)
                radius: Style.cornerRadius
                color: navEntry.selected
                  ? Commons.Color.menu.selectedBackground
                  : (navMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.05) : "transparent")

                Behavior on color { ColorAnimation { duration: Style.duration(100) } }

                RowLayout {
                  anchors.fill: parent
                  anchors.leftMargin: Style.space(8)
                  anchors.rightMargin: Style.space(8)
                  spacing: Style.space(10)

                  Rectangle {
                    Layout.preferredWidth: Style.space(20)
                    Layout.preferredHeight: Style.space(20)
                    radius: Math.min(Style.cornerRadius, Style.space(5))
                    color: Util.alpha(navEntry.selected ? Commons.Color.menu.selectedText : Commons.Color.menu.text, navEntry.selected ? 0.18 : 0.07)

                    Text {
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: navEntry.modelData.glyph
                      color: navEntry.selected ? Commons.Color.menu.selectedText : Commons.Color.muted
                      font.family: Style.font.menuFamily
                      font.pixelSize: Style.font.bodySmall
                    }
                  }

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: navEntry.modelData.label
                    color: navEntry.selected ? Commons.Color.menu.selectedText : Commons.Color.menu.text
                    opacity: navEntry.selected || navMouse.containsMouse ? 1.0 : 0.82
                    elide: Text.ElideRight
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.body
                    font.weight: navEntry.selected ? Font.DemiBold : Font.Normal
                  }

                  Rectangle {
                    visible: navEntry.modelData.id === "hotkeys" && root.conflictCount > 0
                    Layout.preferredWidth: Math.max(Style.space(18), conflictLabel.implicitWidth + Style.space(8))
                    Layout.preferredHeight: Style.space(18)
                    radius: height / 2
                    color: Util.alpha(Commons.Color.warning, 0.2)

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
                  onClicked: root.selectTab(navEntry.index)
                }
              }
            }
          }

          Item { Layout.fillHeight: true }
        }

        Rectangle {
          anchors.top: parent.top
          anchors.bottom: parent.bottom
          anchors.right: parent.right
          width: 1
          color: Util.alpha(Commons.Color.menu.text, 0.08)
        }
      }

      ColumnLayout {
        Layout.fillWidth: true
        Layout.fillHeight: true
        spacing: 0

        RowLayout {
          Layout.fillWidth: true
          Layout.preferredHeight: Style.space(56)
          Layout.maximumHeight: Style.space(56)
          Layout.leftMargin: Style.space(28)
          Layout.rightMargin: Style.space(24)
          spacing: Style.space(12)

          Text {
            textFormat: Text.PlainText
            text: root.activeTabTitle()
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.heading
            font.weight: Font.DemiBold
          }

          Item { Layout.fillWidth: true }

          Rectangle {
            id: toast
            readonly property string tone: root.bridge ? String(root.bridge.toastStyle || "") : ""
            readonly property color tint: toast.tone === "failure"
              ? Commons.Color.urgent
              : (toast.tone === "success" ? Commons.Color.menu.selectedText : Commons.Color.menu.text)

            visible: !!(root.bridge && root.bridge.toastMessage)
            Layout.maximumWidth: Style.space(420)
            implicitWidth: toastLabel.implicitWidth + Style.space(20)
            implicitHeight: Style.space(28)
            radius: Style.cornerRadius
            color: Util.alpha(toast.tint, toast.tone === "failure" || toast.tone === "success" ? 0.14 : 0.08)

            Text {
              id: toastLabel
              anchors.centerIn: parent
              width: Math.min(implicitWidth, Style.space(400))
              textFormat: Text.PlainText
              text: root.bridge ? root.bridge.toastMessage : ""
              color: toast.tint
              elide: Text.ElideRight
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
              font.weight: Font.Medium
            }
          }
        }

        // One Loader per tab: opening Settings builds only the tab in view, and
        // the others the first time they are shown. Closing unloads them all.
        StackLayout {
          id: tabStack
          Layout.fillWidth: true
          Layout.fillHeight: true
          currentIndex: root.activeTabIndex()

          Loader {
            active: !!root.visitedTabs[0]
            sourceComponent: Tabs.GeneralTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }

          Loader {
            active: !!root.visitedTabs[1]
            sourceComponent: Tabs.HotkeysTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }

          Loader {
            id: commandsTabLoader
            active: !!root.visitedTabs[2]
            sourceComponent: Tabs.CommandsTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }

          Loader {
            active: !!root.visitedTabs[3]
            sourceComponent: Tabs.QuicklinksTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }

          Loader {
            active: !!root.visitedTabs[4]
            sourceComponent: Tabs.FeaturesTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }

          Loader {
            active: !!root.visitedTabs[5]
            sourceComponent: Tabs.SnippetsTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }

          Loader {
            active: !!root.visitedTabs[6]
            sourceComponent: Tabs.DownloadsTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }

          Loader {
            active: !!root.visitedTabs[7]
            sourceComponent: Tabs.SystemTab {
              bridge: root.bridge
              settingsWindow: root
            }
          }
        }
      }
    }
  }
}
