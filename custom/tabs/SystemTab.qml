import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../components" as Components

Item {
  id: root

  required property var bridge
  required property var settingsWindow

  property var stateData: ({})
  property int fallbackTotalCount: -1
  property bool _dirty: false

  readonly property var config: stateData.config || ({})
  readonly property var paths: stateData.paths || ({})
  readonly property var info: stateData.info || ({})
  readonly property var db: stateData.db || ({})

  function refresh() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.getState", null)
    if (r && r.ok && r.data) root.stateData = r.data

    if (root.info.totalCandidates === undefined && root.info.allCandidates === undefined) {
      const lr = root.bridge.backend.callSync("custom.listCommands", null)
      if (lr && lr.ok) {
        if (Array.isArray(lr.data)) root.fallbackTotalCount = lr.data.length
        else if (lr.data && Array.isArray(lr.data.commands)) root.fallbackTotalCount = lr.data.commands.length
      }
    }
  }

  function saveConfig(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.updateConfig", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update config")
      return
    }
    root.settingsWindow.showToast("success", "Log level updated")
    root.refresh()
  }

  function runAction(method, successMessage, failMessage) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync(method, null)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || failMessage)
      return
    }
    if (successMessage) root.settingsWindow.showToast("success", successMessage)
    root.refresh()
  }

  function candidateSummaryText() {
    var active = root.info.candidates !== undefined ? root.info.candidates : "\u2014"
    var total = root.info.totalCandidates !== undefined
      ? root.info.totalCandidates
      : (root.info.allCandidates !== undefined
          ? root.info.allCandidates
          : (root.fallbackTotalCount >= 0 ? root.fallbackTotalCount : null))
    return total !== null ? (active + " / " + total) : String(active)
  }

  function dbHealthText() {
    var loaded = root.db.loaded ? "Loaded" : "Not loaded"
    var mode = root.db.readOnly ? "Read-only" : "Read-write"
    var err = root.db.error ? (" \u00B7 " + root.db.error) : ""
    return loaded + " \u00B7 " + mode + err
  }

  Component.onCompleted: root.refresh()
  onVisibleChanged: if (root.visible && root._dirty) { root._dirty = false; root.refresh() }

  Connections {
    target: root.bridge
    ignoreUnknownSignals: true
    function onRevisionChanged() {
      if (root.visible) root.refresh()
      else root._dirty = true
    }
  }

  Flickable {
    id: flick
    anchors.fill: parent
    contentWidth: width
    contentHeight: contentCol.implicitHeight + Style.space(40)
    boundsBehavior: Flickable.StopAtBounds
    clip: true

    WheelScroll {
      flickable: flick
      stepHeight: Style.space(44)
    }

    ScrollBar.vertical: ScrollBar {
      policy: ScrollBar.AsNeeded
      background: Item {}
      contentItem: Rectangle {
        implicitWidth: Style.space(6)
        radius: width / 2
        color: Util.alpha(Commons.Color.menu.text, parent.pressed ? 0.45 : (parent.hovered ? 0.30 : 0.16))
      }
    }

    ColumnLayout {
      id: contentCol
      x: Style.space(24)
      y: Style.space(20)
      width: Math.max(0, flick.width - Style.space(48))
      spacing: Style.space(16)

      Components.SectionCard {
        title: "Diagnostics"
        subtitle: "Runtime environment, store health, and configuration paths"

        Components.SettingRow {
          title: "Version"
          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: root.info.version || "0.1.0"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        Components.SettingRow {
          title: "Desktop"
          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: root.info.desktop || "hyprland"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        Components.SettingRow {
          title: "Candidates (active / total)"
          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: root.candidateSummaryText()
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        Components.SettingRow {
          title: "Database Health"
          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: root.dbHealthText()
            color: root.db.error || root.db.readOnly || !root.db.loaded ? Commons.Color.warning : Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        Components.SettingRow {
          visible: !!(root.stateData.lastHotkeyError || (root.bridge && root.bridge.lastHotkeyError))
          title: "Last Hotkey Error"
          subtitle: root.stateData.lastHotkeyError || (root.bridge ? root.bridge.lastHotkeyError : "")
        }

        Rectangle {
          Layout.fillWidth: true
          Layout.preferredHeight: 1
          color: Util.alpha(Commons.Color.menu.text, 0.08)
        }

        Components.SettingRow {
          title: "config.json"
          subtitle: root.paths.configFile || ""
        }

        Components.SettingRow {
          title: "omakast.json"
          subtitle: root.stateData.customConfigFile || (root.paths.config ? root.paths.config + "/omakast.json" : "")
        }

        Components.SettingRow {
          title: "omacast-hotkeys.lua"
          subtitle: root.stateData.hotkeysFile || ""
        }

        Components.SettingRow {
          title: "Database Directory (db)"
          subtitle: root.paths.db || ""
        }

        Components.SettingRow {
          title: "Script Commands (scriptCommands)"
          subtitle: root.paths.scriptCommands || ""
        }

        RowLayout {
          Layout.fillWidth: true
          Layout.topMargin: Style.space(6)
          spacing: Style.space(10)

          Item { Layout.fillWidth: true }

          Components.ActionButton {
            text: "Open Config Folder"
            onClicked: root.runAction("custom.openConfigDir", "", "Failed to open config folder")
          }

          Components.ActionButton {
            text: "Reload Hyprland Binds"
            primary: true
            onClicked: root.runAction("custom.reloadHotkeys", "Reloaded Hyprland bindings", "Failed to reload Hyprland bindings")
          }
        }
      }

      Components.SectionCard {
        title: "Logging"
        subtitle: "Adjust verbosity of [omacast] shell logs"

        Components.SettingRow {
          title: "Log Level"
          subtitle: "Minimum severity emitted to qs log"

          Components.SegmentedPicker {
            options: ["error", "warning", "info", "debug"]
            currentValue: root.config.logLevel || "info"
            onSelected: function(v) { root.saveConfig({ logLevel: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "Maintenance & Reset"
        subtitle: "Clear local caches and history stores"

        Components.SettingRow {
          title: "Search History"
          subtitle: "Clear previously recalled root search queries"

          Components.ActionButton {
            text: "Clear Search History"
            destructive: true
            onClicked: root.runAction("custom.clearSearchHistory", "Search history cleared", "Failed to clear search history")
          }
        }

        Components.SettingRow {
          title: "Calculator History"
          subtitle: "Delete all saved calculations"

          Components.ActionButton {
            text: "Clear Calculator History"
            destructive: true
            onClicked: root.runAction("calculator.historyDeleteAll", "Calculator history cleared", "Failed to clear calculator history")
          }
        }

        Components.SettingRow {
          title: "Clipboard History"
          subtitle: "Delete all unpinned clipboard items (pinned items are kept)"

          Components.ActionButton {
            text: "Clear Unpinned Clipboard History"
            destructive: true
            onClicked: root.runAction("clipboard.deleteAll", "Unpinned clipboard history cleared", "Failed to clear clipboard history")
          }
        }
      }
    }
  }
}
