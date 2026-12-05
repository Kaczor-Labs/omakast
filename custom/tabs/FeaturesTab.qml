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
  property var currenciesInfo: ({})
  property string skinTone: "none"
  property var themesInfo: ({})

  readonly property var config: stateData.config || ({})
  readonly property var features: (bridge && bridge.features) ? bridge.features : ({})
  readonly property var wmOpts: (bridge && bridge.windowManagement) ? bridge.windowManagement : ({ outerGap: 8, innerGap: 8, borderSize: 1 })
  readonly property var hotkeys: (bridge && bridge.hotkeys) ? bridge.hotkeys : ({})
  readonly property var conflicts: (bridge && bridge.conflicts) ? bridge.conflicts : ({})
  readonly property var paths: stateData.paths || ({})
  readonly property var disabledApps: Array.isArray(config.clipboardDisabledApplications) ? config.clipboardDisabledApplications : []

  readonly property var fontPxPresets: [12, 14, 16, 18, 20]
  readonly property var workHoursPresets: [6, 7, 8, 10]
  readonly property int remToPxRate: Number(config.remToPxRate) > 0 ? Number(config.remToPxRate) : 16
  readonly property int workHoursPerDay: Number(config.workHoursPerDay) > 0 ? Number(config.workHoursPerDay) : 8
  property bool _dirty: false

  function refresh() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.getState", null)
    if (r && r.ok && r.data) root.stateData = r.data
    root.refreshAuxiliary()
  }

  function refreshAuxiliary() {
    if (!root.bridge || !root.bridge.backend) return
    var c = root.bridge.backend.callSync("calculator.getCurrencies", null)
    if (c && c.ok && c.data) root.currenciesInfo = c.data

    var s = root.bridge.backend.callSync("emojiPicker.getSkinTone", null)
    if (s && s.ok && typeof s.data === "string") root.skinTone = s.data

    var t = root.bridge.backend.callSync("themes.getAll", null)
    if (t && t.ok && t.data) root.themesInfo = t.data
  }

  function saveFeature(key, enabled) {
    if (!root.bridge || !root.bridge.backend) return false
    var r = root.bridge.backend.callSync("custom.setFeature", { key: key, enabled: enabled })
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update feature")
      return false
    }
    root.refresh()
    return true
  }

  function saveWm(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setWindowManagement", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update Window Management")
      return
    }
    root.refresh()
  }

  function saveConfig(patch) {
    if (!root.bridge || !root.bridge.backend) return false
    var r = root.bridge.backend.callSync("custom.updateConfig", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update config")
      return false
    }
    root.refresh()
    return true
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

  function stepPreset(presets, current, delta) {
    if (delta > 0) {
      for (let i = 0; i < presets.length; i++) {
        if (presets[i] > current) return presets[i]
      }
      return presets[presets.length - 1]
    }
    for (let j = presets.length - 1; j >= 0; j--) {
      if (presets[j] < current) return presets[j]
    }
    return presets[0]
  }

  function currencySubtitle() {
    if (root.config.currencyRates === false) return "Enable Live Currency Rates to fetch ECB reference rates"
    var count = Array.isArray(root.currenciesInfo.currencies) ? root.currenciesInfo.currencies.length : 0
    if (root.currenciesInfo.date) return "Last updated " + root.currenciesInfo.date + " (" + count + " currencies)"
    return "No cached rates yet"
  }

  function currentThemeName() {
    var slug = root.themesInfo.current || ""
    var list = Array.isArray(root.themesInfo.themes) ? root.themesInfo.themes : []
    for (let i = 0; i < list.length; i++) {
      if (list[i].slug === slug && list[i].name) return list[i].name + " (" + slug + ")"
    }
    return slug !== "" ? slug : "Default"
  }

  function refreshCurrencies() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("calculator.refreshCurrencies", null)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to refresh currency rates")
      return
    }
    root.settingsWindow.showToast("success", "Refreshing currency rates\u2026")
    root.refreshAuxiliary()
  }

  function clearCalcHistory() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("calculator.historyDeleteAll", null)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to clear calculator history")
      return
    }
    root.settingsWindow.showToast("success", "Calculator history cleared")
  }

  function clearClipboardHistory() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("clipboard.deleteAll", null)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to clear clipboard history")
      return
    }
    root.settingsWindow.showToast("success", "Unpinned clipboard history cleared")
  }

  function setSkinTone(tone) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("emojiPicker.setSkinTone", { tone: tone })
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to set skin tone")
      return
    }
    root.skinTone = tone
    root.settingsWindow.showToast("success", "Skin tone updated")
  }

  function addDisabledApp() {
    var nextApp = appInput.text.trim()
    if (!nextApp) return
    var current = root.disabledApps.slice()
    if (current.indexOf(nextApp) < 0) {
      current.push(nextApp)
      if (root.saveConfig({ clipboardDisabledApplications: current })) {
        appInput.text = ""
        root.settingsWindow.showToast("success", "Added ignored app")
      }
    } else {
      appInput.text = ""
    }
  }

  function removeDisabledApp(appId) {
    var nextList = root.disabledApps.filter(function(item) { return item !== appId })
    if (root.saveConfig({ clipboardDisabledApplications: nextList })) {
      root.settingsWindow.showToast("success", "Removed ignored app")
    }
  }

  function openScriptCommandsDir() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.openScriptCommandsDir", null)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to open scripts folder")
    }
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

  Connections {
    target: root.bridge ? root.bridge.backend : null
    ignoreUnknownSignals: true
    function onCalculatorRevisionChanged() {
      if (root.visible) root.refreshAuxiliary()
      else root._dirty = true
    }
    function onNotification(method) {
      if (method === "themes.changed" || method === "emojiPicker.stateChanged") {
        if (root.visible) root.refreshAuxiliary()
        else root._dirty = true
      }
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

      // 1. Calculator
      Components.SectionCard {
        title: "Calculator"
        subtitle: "Inline math, units, time zones, and currency conversion in root search"
        showMasterToggle: true
        masterChecked: root.features.calculator !== false
        onMasterToggled: function(enabled) { root.saveFeature("calculator", enabled) }

        Components.SettingRow {
          title: "Live Currency Rates"
          subtitle: "Fetch daily ECB reference rates from frankfurter.dev"

          Components.ToggleSwitch {
            checked: root.config.currencyRates !== false
            onToggled: function(v) { root.saveConfig({ currencyRates: v }) }
          }
        }

        Components.SettingRow {
          title: "Refresh Currency Cache"
          subtitle: root.currencySubtitle()

          Components.ActionButton {
            text: "Refresh Rates Now"
            enabled: root.config.currencyRates !== false
            onClicked: root.refreshCurrencies()
          }
        }

        Components.SettingRow {
          title: "Clock Format"
          subtitle: "Format used by time zone conversions"

          Components.SegmentedPicker {
            options: [
              { value: "auto", label: "Auto" },
              { value: "12h", label: "12h" },
              { value: "24h", label: "24h" }
            ]
            currentValue: root.config.clockFormat || "auto"
            onSelected: function(v) { root.saveConfig({ clockFormat: v }) }
          }
        }

        Components.SettingRow {
          title: "Base Font px (remToPxRate)"
          subtitle: "Pixels per rem for CSS unit conversions (12 / 14 / 16 / 18 / 20)"

          Components.ActionButton {
            text: "\u2212"
            enabled: root.remToPxRate > root.fontPxPresets[0]
            onClicked: root.saveConfig({ remToPxRate: root.stepPreset(root.fontPxPresets, root.remToPxRate, -1) })
          }

          Text {
            anchors.verticalCenter: parent.verticalCenter
            width: Style.space(50)
            horizontalAlignment: Text.AlignHCenter
            textFormat: Text.PlainText
            text: root.remToPxRate + " px"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: Font.Medium
          }

          Components.ActionButton {
            text: "+"
            enabled: root.remToPxRate < root.fontPxPresets[root.fontPxPresets.length - 1]
            onClicked: root.saveConfig({ remToPxRate: root.stepPreset(root.fontPxPresets, root.remToPxRate, 1) })
          }
        }

        Components.SettingRow {
          title: "Work Hours / Day"
          subtitle: "Hours per workday for duration math (6 / 7 / 8 / 10)"

          Components.ActionButton {
            text: "\u2212"
            enabled: root.workHoursPerDay > root.workHoursPresets[0]
            onClicked: root.saveConfig({ workHoursPerDay: root.stepPreset(root.workHoursPresets, root.workHoursPerDay, -1) })
          }

          Text {
            anchors.verticalCenter: parent.verticalCenter
            width: Style.space(44)
            horizontalAlignment: Text.AlignHCenter
            textFormat: Text.PlainText
            text: root.workHoursPerDay + " h"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: Font.Medium
          }

          Components.ActionButton {
            text: "+"
            enabled: root.workHoursPerDay < root.workHoursPresets[root.workHoursPresets.length - 1]
            onClicked: root.saveConfig({ workHoursPerDay: root.stepPreset(root.workHoursPresets, root.workHoursPerDay, 1) })
          }
        }

        Components.SettingRow {
          title: "Calculator History"
          subtitle: "Remove all saved calculations"

          Components.ActionButton {
            text: "Clear History"
            destructive: true
            onClicked: root.clearCalcHistory()
          }
        }
      }

      // 2. Clipboard History
      Components.SectionCard {
        title: "Clipboard History"
        subtitle: "Background clipboard recording, retention, and ignored apps"
        showMasterToggle: true
        masterChecked: root.features.clipboardHistory !== false && root.config.clipboardHistory !== false
        onMasterToggled: function(enabled) {
          root.saveFeature("clipboardHistory", enabled)
          root.saveConfig({ clipboardHistory: enabled })
        }

        Components.SettingRow {
          title: "Retention"
          subtitle: "How long unpinned entries are kept"

          Components.SegmentedPicker {
            options: [
              { value: "P1D", label: "1d" },
              { value: "P1W", label: "1w" },
              { value: "P1M", label: "1m" },
              { value: "P3M", label: "3m" },
              { value: "P6M", label: "6m" },
              { value: "P1Y", label: "1y" },
              { value: "unlimited", label: "Never" }
            ]
            currentValue: root.config.clipboardHistoryDuration || "P1W"
            onSelected: function(v) { root.saveConfig({ clipboardHistoryDuration: v }) }
          }
        }

        Components.SettingRow {
          title: "Direct Hotkey"
          subtitle: "Global Hyprland binding for omacast:clipboard"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:clipboard"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:clipboard")
            conflictText: root.conflictMessage("omacast:clipboard")
            onRecorded: function(combo) { root.saveHotkey("omacast:clipboard", combo) }
            onCleared: root.clearHotkey("omacast:clipboard")
          }
        }

        Components.SettingRow {
          title: "Unpinned Entries"
          subtitle: "Delete all unpinned items while keeping pinned entries"

          Components.ActionButton {
            text: "Clear Unpinned"
            destructive: true
            onClicked: root.clearClipboardHistory()
          }
        }

        ColumnLayout {
          Layout.fillWidth: true
          Layout.topMargin: Style.space(6)
          spacing: Style.space(8)

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: "Ignored Apps"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.body
            font.weight: Font.Medium
          }

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: "Wayland app IDs whose copies are never saved"
            color: Commons.Color.muted
            wrapMode: Text.WordWrap
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }

          Flow {
            Layout.fillWidth: true
            spacing: Style.space(6)
            visible: root.disabledApps.length > 0

            Repeater {
              model: root.disabledApps

              Rectangle {
                id: chip
                required property string modelData
                width: chipRow.implicitWidth + Style.space(14)
                height: Style.space(26)
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, 0.07)
                border.width: 1
                border.color: Util.alpha(Commons.Color.menu.text, 0.16)

                Row {
                  id: chipRow
                  anchors.centerIn: parent
                  spacing: Style.space(6)

                  Text {
                    anchors.verticalCenter: parent.verticalCenter
                    textFormat: Text.PlainText
                    text: chip.modelData
                    color: Commons.Color.menu.text
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                  }

                  Rectangle {
                    anchors.verticalCenter: parent.verticalCenter
                    width: Style.space(16)
                    height: Style.space(16)
                    radius: Math.max(2, Style.cornerRadius - 2)
                    color: chipCloseMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.16) : "transparent"

                    Text {
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: "\u00D7"
                      color: Commons.Color.muted
                      font.family: Style.font.menuFamily
                      font.pixelSize: Style.font.caption
                      font.bold: true
                    }

                    MouseArea {
                      id: chipCloseMouse
                      anchors.fill: parent
                      hoverEnabled: true
                      cursorShape: Qt.PointingHandCursor
                      onClicked: root.removeDisabledApp(chip.modelData)
                    }
                  }
                }
              }
            }
          }

          RowLayout {
            Layout.fillWidth: true
            spacing: Style.space(8)

            TextField {
              id: appInput
              Layout.fillWidth: true
              implicitHeight: Style.space(32)
              placeholderText: "Add Wayland app ID (e.g. org.keepassxc.KeePassXC)"
              color: Commons.Color.menu.text
              placeholderTextColor: Commons.Color.muted
              selectionColor: Commons.Color.menu.selectedBackground
              selectedTextColor: Commons.Color.menu.selectedText
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
              leftPadding: Style.space(10)
              rightPadding: Style.space(10)
              topPadding: Style.space(6)
              bottomPadding: Style.space(6)

              background: Rectangle {
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, 0.05)
                border.width: 1
                border.color: appInput.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.18)
              }

              onAccepted: root.addDisabledApp()
            }

            Components.ActionButton {
              text: "Add"
              primary: true
              enabled: appInput.text.trim().length > 0
              onClicked: root.addDisabledApp()
            }
          }
        }
      }

      // 3. Emoji & Symbols
      Components.SectionCard {
        title: "Emoji & Symbols"
        subtitle: "Default skin tone and direct launcher hotkey"
        showMasterToggle: true
        masterChecked: root.features.emojiPicker !== false
        onMasterToggled: function(enabled) { root.saveFeature("emojiPicker", enabled) }

        Components.SettingRow {
          title: "Skin Tone"
          subtitle: "Applied to tone-capable emoji"

          Components.SegmentedPicker {
            options: [
              { value: "none", label: "Default" },
              { value: "light", label: "\uD83C\uDFFB" },
              { value: "medium-light", label: "\uD83C\uDFFC" },
              { value: "medium", label: "\uD83C\uDFFD" },
              { value: "medium-dark", label: "\uD83C\uDFFE" },
              { value: "dark", label: "\uD83C\uDFFF" }
            ]
            currentValue: root.skinTone
            onSelected: function(v) { root.setSkinTone(v) }
          }
        }

        Components.SettingRow {
          title: "Direct Hotkey"
          subtitle: "Global Hyprland binding for omacast:emoji"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:emoji"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:emoji")
            conflictText: root.conflictMessage("omacast:emoji")
            onRecorded: function(combo) { root.saveHotkey("omacast:emoji", combo) }
            onCleared: root.clearHotkey("omacast:emoji")
          }
        }
      }

      // 4. Switch Theme
      Components.SectionCard {
        title: "Switch Theme"
        subtitle: "Preview and apply Omarchy desktop themes"
        showMasterToggle: true
        masterChecked: root.features.switchTheme !== false
        onMasterToggled: function(enabled) { root.saveFeature("switchTheme", enabled) }

        Components.SettingRow {
          title: "Active Theme"
          subtitle: "Currently selected Omarchy theme"

          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: root.currentThemeName()
            color: Commons.Color.menu.selectedText
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: Font.Medium
          }
        }

        Components.SettingRow {
          title: "Direct Hotkey"
          subtitle: "Global Hyprland binding for omacast:theme"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:theme"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:theme")
            conflictText: root.conflictMessage("omacast:theme")
            onRecorded: function(combo) { root.saveHotkey("omacast:theme", combo) }
            onCleared: root.clearHotkey("omacast:theme")
          }
        }
      }

      // 5. Omarchy Menu Integration
      Components.SectionCard {
        title: "Omarchy Menu Integration"
        subtitle: "Include ~400 Omarchy system actions and submenus in root search"
        showMasterToggle: true
        masterChecked: root.features.omarchyMenu !== false
        onMasterToggled: function(enabled) { root.saveFeature("omarchyMenu", enabled) }
      }

      // 6. Web Fallbacks
      Components.SectionCard {
        title: "Web Fallbacks"
        subtitle: "Show \"Search Google\" and \"Search DuckDuckGo\" fallback rows for queries"
        showMasterToggle: true
        masterChecked: root.features.webFallbacks !== false
        onMasterToggled: function(enabled) { root.saveFeature("webFallbacks", enabled) }
      }

      // 7. Script Commands
      Components.SectionCard {
        title: "Script Commands"
        subtitle: "Run custom executable scripts from your local script-commands folder"
        showMasterToggle: true
        masterChecked: root.features.scriptCommands !== false
        onMasterToggled: function(enabled) { root.saveFeature("scriptCommands", enabled) }

        Components.SettingRow {
          title: "Scripts Folder"
          subtitle: root.paths.scriptCommands || ""

          Components.ActionButton {
            text: "Open Scripts Folder"
            onClicked: root.openScriptCommandsDir()
          }
        }
      }

      // 8. Quicklinks
      Components.SectionCard {
        title: "Quicklinks"
        subtitle: "Launch custom URLs, folders, and search templates with {query} and {argument} pills"
        showMasterToggle: true
        masterChecked: root.features.quicklinks !== false
        onMasterToggled: function(enabled) { root.saveFeature("quicklinks", enabled) }

        Components.SettingRow {
          title: "Manage Quicklinks"
          subtitle: "Create, edit, and test your quicklink shortcuts"

          Components.ActionButton {
            text: "Open Quicklinks"
            onClicked: if (root.bridge) root.bridge.activeTab = "quicklinks"
          }
        }
      }

      // 9. Switch Windows
      Components.SectionCard {
        title: "Switch Windows"
        subtitle: "Search and focus open Hyprland windows sorted by most recent use in root search"
        showMasterToggle: true
        masterChecked: root.features.windowSwitcher !== false
        onMasterToggled: function(enabled) { root.saveFeature("windowSwitcher", enabled) }

        Components.SettingRow {
          title: "Direct Hotkey"
          subtitle: "Global Hyprland binding for omacast:windows"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:windows"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:windows")
            conflictText: root.conflictMessage("omacast:windows")
            onRecorded: function(combo) { root.saveHotkey("omacast:windows", combo) }
            onCleared: root.clearHotkey("omacast:windows")
          }
        }
      }

      // 10. Snippets
      Components.SectionCard {
        title: "Snippets"
        subtitle: "Reusable text templates with dynamic {date}, {time}, {clipboard}, {uuid}, and {argument} placeholders"
        showMasterToggle: true
        masterChecked: root.features.snippets !== false
        onMasterToggled: function(enabled) { root.saveFeature("snippets", enabled) }

        Components.SettingRow {
          title: "Manage Snippets"
          subtitle: "Create, preview, and edit text snippets"

          Components.ActionButton {
            text: "Open Snippets"
            onClicked: if (root.bridge) root.bridge.activeTab = "snippets"
          }
        }

        Components.SettingRow {
          title: "Direct Hotkey"
          subtitle: "Global Hyprland binding for omacast:snippets"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:snippets"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:snippets")
            conflictText: root.conflictMessage("omacast:snippets")
            onRecorded: function(combo) { root.saveHotkey("omacast:snippets", combo) }
            onCleared: root.clearHotkey("omacast:snippets")
          }
        }
      }

      // 11. Window Management
      Components.SectionCard {
        title: "Window Management"
        subtitle: "Snap, center, resize, and move Hyprland windows natively from Omakast"
        showMasterToggle: true
        masterChecked: root.features.windowManagement !== false
        onMasterToggled: function(enabled) { root.saveFeature("windowManagement", enabled) }

        Components.SettingRow {
          title: "Outer Screen Gap"
          subtitle: "Padding between work area and snapped windows (px)"

          Components.SegmentedPicker {
            options: [
              { value: 0, label: "0" },
              { value: 4, label: "4" },
              { value: 8, label: "8" },
              { value: 12, label: "12" },
              { value: 16, label: "16" }
            ]
            currentValue: Number(root.wmOpts.outerGap !== undefined ? root.wmOpts.outerGap : 8)
            onSelected: function(v) { root.saveWm({ outerGap: Number(v) }) }
          }
        }

        Components.SettingRow {
          title: "Inner Window Gap"
          subtitle: "Gap between halves and thirds (px)"

          Components.SegmentedPicker {
            options: [
              { value: 0, label: "0" },
              { value: 4, label: "4" },
              { value: 8, label: "8" },
              { value: 12, label: "12" },
              { value: 16, label: "16" }
            ]
            currentValue: Number(root.wmOpts.innerGap !== undefined ? root.wmOpts.innerGap : 8)
            onSelected: function(v) { root.saveWm({ innerGap: Number(v) }) }
          }
        }
      }

      // 12. Downloads, Distill & Torrents
      Components.SectionCard {
        title: "Downloads, Distill & Torrents"
        subtitle: "Webpages, video/audio, transcripts, Distill queue, aria2c torrents, and Wi-Fi + iPhone USB bonding"
        showMasterToggle: true
        masterChecked: root.features.downloads !== false
        onMasterToggled: function(enabled) { root.saveFeature("downloads", enabled) }

        Components.SettingRow {
          title: "Download Settings & Bonding"
          subtitle: "Configure folders, Distill queue, aria2c fast mode, and live network status"

          Components.ActionButton {
            text: "Open Downloads"
            onClicked: if (root.bridge) root.bridge.activeTab = "downloads"
          }
        }

        Components.SettingRow {
          title: "Direct Hotkey"
          subtitle: "Global Hyprland binding for omacast:downloads"

          Components.HotkeyRecorder {
            combo: root.hotkeys["omacast:downloads"] || ""
            displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
            hasConflict: root.hasConflict("omacast:downloads")
            conflictText: root.conflictMessage("omacast:downloads")
            onRecorded: function(combo) { root.saveHotkey("omacast:downloads", combo) }
            onCleared: root.clearHotkey("omacast:downloads")
          }
        }
      }
    }
  }
}
