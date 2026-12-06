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
    function onCustomRevisionChanged() {
      if (root.visible) root.refresh()
      else root._dirty = true
    }
  }

  // The command counts shown here come from the candidate list.
  Connections {
    target: root.bridge ? root.bridge.backend : null
    ignoreUnknownSignals: true
    function onCandidatesRevisionChanged() {
      if (root.visible) root.refresh()
      else root._dirty = true
    }
  }

  Flickable {
    id: flick
    anchors.fill: parent
    contentWidth: width
    contentHeight: contentCol.implicitHeight + Style.space(32)
    boundsBehavior: Flickable.StopAtBounds
    clip: true

    WheelScroll {
      flickable: flick
      stepHeight: Style.space(46)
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
      y: Style.space(4)
      width: Math.max(0, flick.width - Style.space(48))
      spacing: Style.space(22)

      Components.SectionCard {
        title: "Diagnostics"

        Components.SettingRow {
          title: "Version"
          value: root.info.version || "0.1.0"
        }

        Components.SettingRow {
          title: "Desktop"
          value: root.info.desktop || "hyprland"
        }

        Components.SettingRow {
          title: "Candidates"
          subtitle: "Active / total"
          value: root.candidateSummaryText()
        }

        Components.SettingRow {
          title: "Database"
          value: root.dbHealthText()
          valueColor: root.db.error || root.db.readOnly || !root.db.loaded ? Commons.Color.warning : Commons.Color.muted
        }

        Components.SettingRow {
          visible: !!(root.stateData.lastHotkeyError || (root.bridge && root.bridge.lastHotkeyError))
          title: "Last Hotkey Error"
          subtitle: root.stateData.lastHotkeyError || (root.bridge ? root.bridge.lastHotkeyError : "")
        }
      }

      Components.SectionCard {
        title: "Files"

        Components.SettingRow {
          title: "config.json"
          subtitle: root.paths.configFile || ""
          monoSubtitle: true

          Components.ActionButton {
            text: "Open Config Folder"
            onClicked: root.runAction("custom.openConfigDir", "", "Failed to open config folder")
          }
        }

        Components.SettingRow {
          title: "omakast.json"
          subtitle: root.stateData.customConfigFile || (root.paths.config ? root.paths.config + "/omakast.json" : "")
          monoSubtitle: true
        }

        Components.SettingRow {
          title: "omacast-hotkeys.lua"
          subtitle: root.stateData.hotkeysFile || ""
          monoSubtitle: true

          Components.ActionButton {
            text: "Reload Binds"
            onClicked: root.runAction("custom.reloadHotkeys", "Reloaded Hyprland bindings", "Failed to reload Hyprland bindings")
          }
        }

        Components.SettingRow {
          title: "Database Folder"
          subtitle: root.paths.db || ""
          monoSubtitle: true
        }

        Components.SettingRow {
          title: "Script Commands"
          subtitle: root.paths.scriptCommands || ""
          monoSubtitle: true
        }
      }

      Components.SectionCard {
        title: "Logging"

        Components.SettingRow {
          title: "Log Level"
          subtitle: "Lowest severity written to the shell log"

          Components.SegmentedPicker {
            options: ["error", "warning", "info", "debug"]
            currentValue: root.config.logLevel || "info"
            onSelected: function(v) { root.saveConfig({ logLevel: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "Reset"

        Components.SettingRow {
          title: "Search History"
          subtitle: "The root search queries you can recall"

          Components.ActionButton {
            text: "Clear"
            destructive: true
            onClicked: root.runAction("custom.clearSearchHistory", "Search history cleared", "Failed to clear search history")
          }
        }

        Components.SettingRow {
          title: "Calculator History"
          subtitle: "Every saved calculation"

          Components.ActionButton {
            text: "Clear"
            destructive: true
            onClicked: root.runAction("calculator.historyDeleteAll", "Calculator history cleared", "Failed to clear calculator history")
          }
        }

        Components.SettingRow {
          title: "Clipboard History"
          subtitle: "Unpinned items only; pinned items stay"

          Components.ActionButton {
            text: "Clear"
            destructive: true
            onClicked: root.runAction("clipboard.deleteAll", "Unpinned clipboard history cleared", "Failed to clear clipboard history")
          }
        }
      }
    }
  }
}
