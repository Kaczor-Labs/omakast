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
  readonly property var hotkeys: (bridge && bridge.hotkeys) ? bridge.hotkeys : ({})
  readonly property var conflicts: (bridge && bridge.conflicts) ? bridge.conflicts : ({})
  readonly property var features: (bridge && bridge.features) ? bridge.features : ({})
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

  function saveFeature(key, enabled) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setFeature", { key: key, enabled: enabled })
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update feature")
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

  function saveHotkey(id, combo) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setHotkey", { id: id, combo: combo })
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to set hotkey")
      return
    }
    root.settingsWindow.showToast("success", "Hotkey updated")
    root.refresh()
  }

  function clearHotkey(id) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.removeHotkey", { id: id })
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to remove hotkey")
      return
    }
    root.settingsWindow.showToast("success", "Hotkey cleared")
    root.refresh()
  }

  function hasConflict(id) {
    var combo = root.hotkeys[id] || ""
    var list = combo ? root.conflicts[combo] : null
    return Array.isArray(list) && (list.length > 1 || (list.length === 1 && list[0] !== id))
  }

  function conflictMessage(id) {
    var combo = root.hotkeys[id] || ""
    var list = combo ? root.conflicts[combo] : null
    if (!Array.isArray(list) || !list.length) return ""
    var others = list.filter(function(x) { return x !== id })
    return others.length ? ("Conflicts with: " + others.join(", ")) : "Hotkey conflict"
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
        title: "Window & Layout"
        subtitle: "Control launcher appearance, placement, and dismissal behavior"

        Components.SettingRow {
          title: "Window Mode"
          subtitle: "Expanded shows the full list immediately; Compact shows only the search bar until you type"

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
          subtitle: "Zoom factor for the launcher surface (80% \u2013 150%)"

          Components.ActionButton {
            text: "\u2212"
            enabled: root.uiZoom > 0.801
            onClicked: root.stepZoom(-0.1)
          }

          Text {
            anchors.verticalCenter: parent.verticalCenter
            width: Style.space(46)
            horizontalAlignment: Text.AlignHCenter
            textFormat: Text.PlainText
            text: Math.round(root.uiZoom * 100) + "%"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: Font.Medium
          }

          Components.ActionButton {
            text: "+"
            enabled: root.uiZoom < 1.499
            onClicked: root.stepZoom(0.1)
          }

          Components.ActionButton {
            text: "Reset"
            enabled: Math.abs(root.uiZoom - 1.0) > 0.01
            onClicked: root.saveGeneral({ uiZoom: 1 })
          }
        }

        Components.SettingRow {
          title: "Pop to Root Timeout"
          subtitle: "Reset back to root search after the launcher stays hidden"

          Components.SegmentedPicker {
            options: [
              { value: 0, label: "Immediate" },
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
          subtitle: "Prevent clicks outside the launcher card from closing it"

          Components.ToggleSwitch {
            checked: !!root.config.keepVisibleOnFocusLoss
            onToggled: function(v) { root.saveConfig({ keepVisibleOnFocusLoss: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "Keyboard & Search"
        subtitle: "Customize keybindings, navigation style, and search matching"

        Components.SettingRow {
          title: "Escape Key"
          subtitle: "Step back through search views or close immediately"

          Components.SegmentedPicker {
            options: [
              { value: "pop-back-or-close", label: "Pop Back or Close" },
              { value: "close-and-pop-to-root", label: "Close & Pop to Root" }
            ]
            currentValue: root.general.escapeKeyBehavior || "pop-back-or-close"
            onSelected: function(v) { root.saveGeneral({ escapeKeyBehavior: v }) }
          }
        }

        Components.SettingRow {
          title: "Navigation Style"
          subtitle: "Emacs uses Ctrl+N (Ctrl+K actions); Vim Motions uses Ctrl+J/K (Alt+K actions)"

          Components.SegmentedPicker {
            options: [
              { value: "emacs", label: "Emacs" },
              { value: "vim-motions", label: "Vim Motions" }
            ]
            currentValue: root.general.navigationBindings || "emacs"
            onSelected: function(v) { root.saveGeneral({ navigationBindings: v }) }
          }
        }

        Components.SettingRow {
          title: "Search Sensitivity"
          subtitle: "Tune fuzzy matching strictness in root search"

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
          title: "Type Filter Dropdown (Ctrl+P)"
          subtitle: "Show the All / Applications / Commands filter button in root search"

          Components.ToggleSwitch {
            checked: root.config.rootFilter !== false
            onToggled: function(v) { root.saveConfig({ rootFilter: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "App Launching"
        subtitle: "Control how opening an already-running application behaves"

        Components.SettingRow {
          title: "Focus Running Window Instead of New Launch"
          subtitle: "Switch to the most recent open window across workspaces"

          Components.ToggleSwitch {
            checked: root.behavior.focusExistingApp !== false
            onToggled: function(v) { root.saveBehavior({ focusExistingApp: v }) }
          }
        }

        Components.SettingRow {
          title: "Cycle Windows When App Is Already Focused"
          subtitle: "Launching an already-focused multi-window app switches to its next window"

          Components.ToggleSwitch {
            checked: root.behavior.cycleAppWindows !== false
            enabled: root.behavior.focusExistingApp !== false
            onToggled: function(v) { root.saveBehavior({ cycleAppWindows: v }) }
          }
        }
      }

      Components.SectionCard {
        title: "Core Hotkeys & Helper"
        subtitle: "Global Hyprland shortcuts and background integrations"

        Components.SettingRow {
          title: "Toggle Launcher"
          subtitle: "Global Hyprland binding for omacast:toggle"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:toggle"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:toggle")
            conflictText: root.conflictMessage("omacast:toggle")
            onRecorded: function(combo) { root.saveHotkey("omacast:toggle", combo) }
            onCleared: root.clearHotkey("omacast:toggle")
          }
        }

        Components.SettingRow {
          title: "Open Settings"
          subtitle: "Global Hyprland binding for omacast:settings (Note: Cmd+, works inside launcher)"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:settings"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:settings")
            conflictText: root.conflictMessage("omacast:settings")
            onRecorded: function(combo) { root.saveHotkey("omacast:settings", combo) }
            onCleared: root.clearHotkey("omacast:settings")
          }
        }

        Components.SettingRow {
          title: "Superwhisper D-Bus Helper"
          subtitle: "Default off (saves ~33 MB idle Python RSS)"

          Components.ToggleSwitch {
            checked: !!root.features.superwhisperHelper
            onToggled: function(v) { root.saveFeature("superwhisperHelper", v) }
          }
        }
      }
    }
  }
}
