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
  readonly property var general: stateData.general || ({})
  readonly property var config: stateData.config || ({})
  readonly property var behavior: (bridge && bridge.behavior) ? bridge.behavior : ({ focusExistingApp: true, cycleAppWindows: true })
  readonly property real uiZoom: (general.uiZoom !== undefined && Number(general.uiZoom) > 0) ? Number(general.uiZoom) : 1.0
  property bool _dirty: false

  function refresh() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.getState", null)
    if (r && r.ok && r.data) root.stateData = r.data
  }

  function saveGeneral(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("settings.updateGeneralSettings", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update general settings")
      return
    }
    root.refresh()
  }

  function saveConfig(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.updateConfig", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update config")
      return
    }
    root.refresh()
  }

  function saveBehavior(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setBehavior", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update app launching behavior")
      return
    }
    root.refresh()
  }

  function hyperKeyStatusText() {
    var st = root.bridge && root.bridge.hyperKeyStatus ? root.bridge.hyperKeyStatus : null
    if (!st) return "Status unavailable"
    if (st.summary) return String(st.summary)
    return st.active ? "Active (Ctrl + Alt + Shift + Super)" : "Inactive (keyd not running)"
  }

  function stepZoom(delta) {
    var next = Math.round(Math.max(0.8, Math.min(1.5, root.uiZoom + delta)) * 10) / 10
    root.saveGeneral({ uiZoom: next })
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
        title: "Global Shortcut"

        Components.HotkeyRow {
          bridge: root.bridge
          settingsWindow: root.settingsWindow
          hotkeyId: "omacast:toggle"
          title: "Show Launcher"
          subtitle: "Opens or hides Omakast from anywhere"
        }
      }

      Components.SectionCard {
        title: "Window"

        Components.SettingRow {
          title: "Window Mode"
          subtitle: "Compact shows only the search bar until you type"

          Components.SegmentedPicker {
            options: [
              { value: "compact", label: "Compact" },
              { value: "expanded", label: "Expanded" }
            ]
            currentValue: root.general.windowMode || "expanded"
            onSelected: function(v) { root.saveGeneral({ windowMode: v }) }
          }
        }

        Components.SettingRow {
          title: "Interface Scale"
          subtitle: "Zoom of the launcher, 80% to 150%"

          Components.ActionButton {
            visible: Math.abs(root.uiZoom - 1.0) > 0.01
            text: "Reset"
            onClicked: root.saveGeneral({ uiZoom: 1 })
          }

          Components.Stepper {
            text: Math.round(root.uiZoom * 100) + "%"
            canDecrement: root.uiZoom > 0.801
            canIncrement: root.uiZoom < 1.499
            onDecrement: root.stepZoom(-0.1)
            onIncrement: root.stepZoom(0.1)
          }
        }

        Components.SettingRow {
          title: "Pop to Root Search"
          subtitle: "After the launcher closes"

          Components.SegmentedPicker {
            options: [
              { value: 0, label: "Now" },
              { value: 30, label: "30s" },
              { value: 90, label: "90s" },
              { value: 300, label: "5m" },
              { value: -1, label: "Never" }
            ]
            currentValue: root.general.popToRootTimeout !== undefined ? Number(root.general.popToRootTimeout) : 90
            onSelected: function(v) { root.saveGeneral({ popToRootTimeout: Number(v) }) }
          }
        }

        Components.SettingRow {
          title: "Keep Visible on Focus Loss"
          subtitle: "A click outside the launcher does not close it"

          Components.ToggleSwitch {
            checked: !!root.config.keepVisibleOnFocusLoss
            onToggled: function(v) { root.saveConfig({ keepVisibleOnFocusLoss: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "Keyboard & Search"

        Components.SettingRow {
          title: "Escape Key"
          subtitle: "When a view is open"

          Components.SegmentedPicker {
            options: [
              { value: "pop-back-or-close", label: "Go Back" },
              { value: "close-and-pop-to-root", label: "Close" }
            ]
            currentValue: root.general.escapeKeyBehavior || "pop-back-or-close"
            onSelected: function(v) { root.saveGeneral({ escapeKeyBehavior: v }) }
          }
        }

        Components.SettingRow {
          title: "Navigation Keys"
          subtitle: "Emacs moves with Ctrl+N, Vim with Ctrl+J/K"

          Components.SegmentedPicker {
            options: [
              { value: "emacs", label: "Emacs" },
              { value: "vim-motions", label: "Vim" }
            ]
            currentValue: root.general.navigationBindings || "emacs"
            onSelected: function(v) { root.saveGeneral({ navigationBindings: v }) }
          }
        }

        Components.SettingRow {
          title: "Search Sensitivity"
          subtitle: "A lower value allows less exact matches"

          Components.SegmentedPicker {
            options: [
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" }
            ]
            currentValue: root.general.rootSearchSensitivity || "medium"
            onSelected: function(v) { root.saveGeneral({ rootSearchSensitivity: v }) }
          }
        }

        Components.SettingRow {
          title: "Type Filter"
          subtitle: "Show the All / Applications / Commands menu (Ctrl+P)"

          Components.ToggleSwitch {
            checked: root.config.rootFilter !== false
            onToggled: function(v) { root.saveConfig({ rootFilter: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "App Launching"

        Components.SettingRow {
          title: "Focus Running App"
          subtitle: "Switch to the open window instead of starting a new one"

          Components.ToggleSwitch {
            checked: root.behavior.focusExistingApp !== false
            onToggled: function(v) { root.saveBehavior({ focusExistingApp: v }) }
          }
        }

        Components.SettingRow {
          title: "Cycle Windows"
          subtitle: "Opening the focused app again moves to its next window"

          Components.ToggleSwitch {
            checked: root.behavior.cycleAppWindows !== false
            enabled: root.behavior.focusExistingApp !== false
            onToggled: function(v) { root.saveBehavior({ cycleAppWindows: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "Hyper Key"
        footer: "Caps Lock acts as Hyper system-wide through keyd."

        Components.SettingRow {
          title: "Caps Lock Hyper Key"
          subtitle: root.hyperKeyStatusText()

          Components.ActionButton {
            text: "Refresh"
            onClicked: if (root.bridge && typeof root.bridge.refreshHyperKeyStatus === "function") root.bridge.refreshHyperKeyStatus()
          }
        }

        Components.SettingRow {
          title: "Show Hyper as ✦"
          subtitle: "Write Ctrl+Alt+Shift+Super as ✦ in shortcuts"

          Components.ToggleSwitch {
            checked: !root.bridge || root.bridge.displayHyperSymbol !== false
            onToggled: function(v) {
              if (root.bridge && typeof root.bridge.setDisplayHyperSymbol === "function") root.bridge.setDisplayHyperSymbol(v)
            }
          }
        }
      }
    }
  }
}
