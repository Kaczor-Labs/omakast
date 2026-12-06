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
  readonly property var paths: stateData.paths || ({})
  readonly property var disabledApps: Array.isArray(config.clipboardDisabledApplications) ? config.clipboardDisabledApplications : []
  readonly property var quitOpts: (bridge && bridge.quitProtection) ? bridge.quitProtection : ({ mode: "doublePress", doublePressWindowMs: 1000, holdDurationMs: 800, excludedApps: [] })
  readonly property bool quitHold: quitOpts.mode === "hold"
  readonly property int quitMs: quitHold ? Number(quitOpts.holdDurationMs || 800) : Number(quitOpts.doublePressWindowMs || 1000)
  readonly property int quitMinMs: 300
  readonly property int quitMaxMs: quitHold ? 2500 : 3000
  readonly property var quitExcluded: Array.isArray(quitOpts.excludedApps) ? quitOpts.excludedApps : []
  readonly property var dictationOpts: (bridge && bridge.dictationSettings) ? bridge.dictationSettings : ({ mode: "toggle", destination: "paste", playsSounds: true })
  // The live service: its probe says whether the local speech engine is installed.
  readonly property var dictationService: bridge ? bridge.dictation : null
  readonly property bool dictationMissing: !!dictationService && dictationService.probed && !dictationService.available
  readonly property string dictationEngine: !dictationService || !dictationService.probed ? "Checking\u2026"
    : !dictationService.available ? "Not installed"
    : (dictationService.modelLabel || "Installed")

  // custom/spotify/SpotifyService.qml: there only while the Spotify switch is on.
  readonly property var spotify: (bridge && bridge.spotify) ? bridge.spotify : null
  readonly property var spotifyOpts: (bridge && bridge.spotifySettings) ? bridge.spotifySettings : ({ deviceName: "Omakast", idleTimeoutSec: 300 })
  // custom/TailnetService.qml: loaded only while Send or Receive is switched on.
  readonly property var tailnet: (bridge && bridge.tailnet) ? bridge.tailnet : null
  readonly property var tailnetOpts: (bridge && bridge.tailnetSettings) ? bridge.tailnetSettings : ({ defaultDeviceId: "", receiveDir: "" })
  readonly property var tailnetDeviceOptions: {
    var opts = [{ value: "", label: "Ask every time" }]
    var list = (root.tailnet && Array.isArray(root.tailnet.peers)) ? root.tailnet.peers : []
    var seenDef = false
    var defId = root.tailnetOpts.defaultDeviceId || ""
    for (var i = 0; i < list.length; i++) {
      var p = list[i]
      if (!p || !p.id) continue
      if (p.id === defId) seenDef = true
      opts.push({ value: p.id, label: p.name + (p.os ? " (" + p.os + ")" : "") })
    }
    if (defId && !seenDef) opts.push({ value: defId, label: "Saved device (offline)" })
    return opts
  }
  readonly property string spotifyAccount: !root.spotify ? "Switch Spotify on to pair"
    : root.spotify.pairingCode ? "Enter the code at spotify.com/pair, then approve this computer"
    : root.spotify.loggedIn === true ? "Paired with your Spotify account"
    : root.spotify.loggedIn === false ? "Not paired"
    : "Checking\u2026"
  readonly property string spotifyServices: !root.spotify ? "Switch Spotify on to manage them"
    : root.spotify.servicesState === "running" ? "The Soloist player and its MPRIS bridge are running"
    : root.spotify.servicesState === "degraded" ? "Soloist is running, but the MPRIS bridge is stopped"
    : root.spotify.servicesState === "stopped" ? "Installed, not running"
    : root.spotify.servicesState === "not-installed" ? "Two systemd user services play Spotify on this computer"
    : "Checking\u2026"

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

  function saveDictation(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setDictation", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update Dictation")
      return
    }
    root.refresh()
  }

  function saveSpotify(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setSpotify", patch)
    if (!r || !r.ok) root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update Spotify")
  }

  function saveTailnet(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setTailnet", patch)
    if (!r || !r.ok) root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update Tailnet settings")
  }

  function checkTailnet() {
    if (root.tailnet) root.tailnet.refreshStatus()
  }

  // Asks the service where the engine, Soloist and the login stand.
  function checkSpotify() {
    if (!root.spotify) return
    root.spotify.probe()
    root.spotify.status()
  }

  function probeDictation() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("dictation.probe", null)
    if (!r || !r.ok) root.settingsWindow.showToast("failure", (r && r.error) || "Failed to check the speech engine")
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

  function addDisabledApp(nextApp) {
    if (!nextApp) return
    var current = root.disabledApps.slice()
    if (current.indexOf(nextApp) < 0) {
      current.push(nextApp)
      if (root.saveConfig({ clipboardDisabledApplications: current })) {
        ignoredApps.clearInput()
        root.settingsWindow.showToast("success", "Added ignored app")
      }
    } else {
      ignoredApps.clearInput()
    }
  }

  function removeDisabledApp(appId) {
    var nextList = root.disabledApps.filter(function(item) { return item !== appId })
    if (root.saveConfig({ clipboardDisabledApplications: nextList })) {
      root.settingsWindow.showToast("success", "Removed ignored app")
    }
  }

  function saveQuitProtection(patch) {
    if (!root.bridge || !root.bridge.backend) return false
    var r = root.bridge.backend.callSync("custom.setQuitProtection", patch)
    if (!r || !r.ok) {
      root.settingsWindow.showToast("failure", (r && r.error) || "Failed to update Quit Protection")
      return false
    }
    root.refresh()
    return true
  }

  function stepQuitMs(delta) {
    var next = Math.max(root.quitMinMs, Math.min(root.quitMaxMs, root.quitMs + delta))
    root.saveQuitProtection(root.quitHold ? { holdDurationMs: next } : { doublePressWindowMs: next })
  }

  function addQuitExcludedApp(nextApp) {
    if (!nextApp) return
    var exists = root.quitExcluded.some(function(item) { return item.toLowerCase() === nextApp.toLowerCase() })
    if (!exists && !root.saveQuitProtection({ excludedApps: root.quitExcluded.concat([nextApp]) })) return
    quitExcludedApps.clearInput()
  }

  function removeQuitExcludedApp(appId) {
    root.saveQuitProtection({ excludedApps: root.quitExcluded.filter(function(item) { return item !== appId }) })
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
    function onCustomRevisionChanged() {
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
        title: "Search"

        Components.FeatureRow {
          icon: ""
          title: "Calculator"
          subtitle: "Math, units, time zones and currencies in root search"
          checked: root.features.calculator !== false
          onToggled: function(enabled) { root.saveFeature("calculator", enabled) }

          Components.SettingRow {
            title: "Live Currency Rates"
            subtitle: "Daily ECB reference rates from frankfurter.dev"

            Components.ToggleSwitch {
              checked: root.config.currencyRates !== false
              onToggled: function(v) { root.saveConfig({ currencyRates: v }) }
            }
          }

          Components.SettingRow {
            title: "Currency Cache"
            subtitle: root.currencySubtitle()

            Components.ActionButton {
              text: "Refresh"
              enabled: root.config.currencyRates !== false
              onClicked: root.refreshCurrencies()
            }
          }

          Components.SettingRow {
            title: "Clock Format"
            subtitle: "For time zone conversions"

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
            title: "Base Font Size"
            subtitle: "Pixels per rem in CSS unit conversions"

            Components.Stepper {
              text: root.remToPxRate + " px"
              canDecrement: root.remToPxRate > root.fontPxPresets[0]
              canIncrement: root.remToPxRate < root.fontPxPresets[root.fontPxPresets.length - 1]
              onDecrement: root.saveConfig({ remToPxRate: root.stepPreset(root.fontPxPresets, root.remToPxRate, -1) })
              onIncrement: root.saveConfig({ remToPxRate: root.stepPreset(root.fontPxPresets, root.remToPxRate, 1) })
            }
          }

          Components.SettingRow {
            title: "Work Hours per Day"
            subtitle: "For duration math"

            Components.Stepper {
              text: root.workHoursPerDay + " h"
              canDecrement: root.workHoursPerDay > root.workHoursPresets[0]
              canIncrement: root.workHoursPerDay < root.workHoursPresets[root.workHoursPresets.length - 1]
              onDecrement: root.saveConfig({ workHoursPerDay: root.stepPreset(root.workHoursPresets, root.workHoursPerDay, -1) })
              onIncrement: root.saveConfig({ workHoursPerDay: root.stepPreset(root.workHoursPresets, root.workHoursPerDay, 1) })
            }
          }

          Components.SettingRow {
            title: "Calculator History"
            subtitle: "Removes every saved calculation"

            Components.ActionButton {
              text: "Clear"
              destructive: true
              onClicked: root.clearCalcHistory()
            }
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Quicklinks"
          subtitle: "URLs, folders and search templates with {query} and {argument}"
          checked: root.features.quicklinks !== false
          onToggled: function(enabled) { root.saveFeature("quicklinks", enabled) }

          Components.SettingRow {
            title: "Your Quicklinks"
            subtitle: "Create, edit and test them"

            Components.ActionButton {
              text: "Open Quicklinks"
              onClicked: if (root.bridge) root.bridge.activeTab = "quicklinks"
            }
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Switch Windows"
          subtitle: "Find and focus open Hyprland windows, most recent first"
          checked: root.features.windowSwitcher !== false
          onToggled: function(enabled) { root.saveFeature("windowSwitcher", enabled) }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:windows"
            subtitle: "Opens it directly from anywhere"
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Script Commands"
          subtitle: "Run your own executable scripts"
          checked: root.features.scriptCommands !== false
          onToggled: function(enabled) { root.saveFeature("scriptCommands", enabled) }

          Components.SettingRow {
            title: "Scripts Folder"
            subtitle: root.paths.scriptCommands || ""
            monoSubtitle: true

            Components.ActionButton {
              text: "Open Folder"
              onClicked: root.openScriptCommandsDir()
            }
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Omarchy Menu"
          subtitle: "About 400 Omarchy system actions and submenus in root search"
          checked: root.features.omarchyMenu !== false
          onToggled: function(enabled) { root.saveFeature("omarchyMenu", enabled) }
        }

        Components.FeatureRow {
          icon: ""
          title: "Web Fallbacks"
          subtitle: "Search Google and Search DuckDuckGo rows under every query"
          checked: root.features.webFallbacks !== false
          onToggled: function(enabled) { root.saveFeature("webFallbacks", enabled) }
        }
      }

      Components.SectionCard {
        title: "Clipboard & Text"

        Components.FeatureRow {
          icon: ""
          title: "Clipboard History"
          subtitle: "Records what you copy so you can paste it again"
          checked: root.features.clipboardHistory !== false && root.config.clipboardHistory !== false
          onToggled: function(enabled) {
            root.saveFeature("clipboardHistory", enabled)
            root.saveConfig({ clipboardHistory: enabled })
          }

          Components.SettingRow {
            title: "Keep History For"
            subtitle: "Pinned entries stay"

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

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:clipboard"
            subtitle: "Opens it directly from anywhere"
          }

          Components.SettingRow {
            title: "Unpinned Entries"
            subtitle: "Deletes them and keeps the pinned ones"

            Components.ActionButton {
              text: "Clear"
              destructive: true
              onClicked: root.clearClipboardHistory()
            }
          }

          Components.SettingRow {
            title: "Ignored Apps"
            subtitle: "Copies from these Wayland app IDs are never saved"

            extra: Components.TokenListEditor {
              id: ignoredApps
              tokens: root.disabledApps
              placeholder: "App ID, e.g. org.keepassxc.KeePassXC"
              onAddRequested: function(value) { root.addDisabledApp(value) }
              onRemoveRequested: function(value) { root.removeDisabledApp(value) }
            }
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Paste Plain Text"
          subtitle: "Pastes the clipboard without formatting"
          checked: root.features.pastePlainText !== false
          onToggled: function(enabled) { root.saveFeature("pastePlainText", enabled) }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:paste-plain-text"
            subtitle: "Opens it directly from anywhere"
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Emoji & Symbols"
          subtitle: "The emoji and symbol picker"
          checked: root.features.emojiPicker !== false
          onToggled: function(enabled) { root.saveFeature("emojiPicker", enabled) }

          Components.SettingRow {
            title: "Skin Tone"
            subtitle: "For emoji that support one"

            Components.SegmentedPicker {
              options: [
                { value: "none", label: "Default" },
                { value: "light", label: "🏻" },
                { value: "medium-light", label: "🏼" },
                { value: "medium", label: "🏽" },
                { value: "medium-dark", label: "🏾" },
                { value: "dark", label: "🏿" }
              ]
              currentValue: root.skinTone
              onSelected: function(v) { root.setSkinTone(v) }
            }
          }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:emoji"
            subtitle: "Opens it directly from anywhere"
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Snippets"
          subtitle: "Text templates with {date}, {time}, {clipboard}, {uuid} and {argument}"
          checked: root.features.snippets !== false
          onToggled: function(enabled) { root.saveFeature("snippets", enabled) }

          Components.SettingRow {
            title: "Your Snippets"
            subtitle: "Create, preview and edit them"

            Components.ActionButton {
              text: "Open Snippets"
              onClicked: if (root.bridge) root.bridge.activeTab = "snippets"
            }
          }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:snippets"
            subtitle: "Opens it directly from anywhere"
          }
        }

        Components.FeatureRow {
          icon: "\uf084"
          title: "Password Generator"
          subtitle: "Passwords, passphrases, PINs and UUIDs that stay out of Clipboard History"
          checked: root.features.passwordGenerator !== false
          onToggled: function(enabled) { root.saveFeature("passwordGenerator", enabled) }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:password-generator"
            subtitle: "Opens it directly from anywhere"
          }
        }

        Components.FeatureRow {
          icon: "\uf044"
          title: "Markdown & Text Editor"
          subtitle: "New Note, Notes & Recent Files and Open File, in omacast-editor"
          checked: root.features.markdownEditor !== false
          onToggled: function(enabled) { root.saveFeature("markdownEditor", enabled) }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:new-note"
            subtitle: "Starts a new note from anywhere"
          }
        }
      }

      Components.SectionCard {
        title: "Windows & Desktop"

        Components.FeatureRow {
          icon: ""
          title: "Window Management"
          subtitle: "Snap, center, resize and move Hyprland windows"
          checked: root.features.windowManagement !== false
          onToggled: function(enabled) { root.saveFeature("windowManagement", enabled) }

          Components.SettingRow {
            title: "Outer Gap"
            subtitle: "Pixels between the screen edge and a snapped window"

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
            title: "Inner Gap"
            subtitle: "Pixels between halves and thirds"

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

          Components.SettingRow {
            title: "Snap HUD overlay"
            subtitle: "Names the action on screen after a window moves"

            Components.ToggleSwitch {
              checked: root.features.windowManagementHud !== false
              onToggled: function(v) { root.saveFeature("windowManagementHud", v) }
            }
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Quit Protection"
          subtitle: "A stray Super + Q never closes a window"
          checked: root.features.quitProtection !== false
          onToggled: function(enabled) { root.saveFeature("quitProtection", enabled) }

          Components.SettingRow {
            title: "Mode"
            subtitle: root.quitHold ? "Hold Super + Q to close the window" : "Press Super + Q twice to close the window"

            Components.SegmentedPicker {
              options: [
                { value: "doublePress", label: "Double Press" },
                { value: "hold", label: "Hold" }
              ]
              currentValue: root.quitOpts.mode || "doublePress"
              onSelected: function(v) { root.saveQuitProtection({ mode: v }) }
            }
          }

          Components.SettingRow {
            title: root.quitHold ? "Hold Duration" : "Double Press Window"
            subtitle: root.quitHold ? "How long to hold, 300 to 2500 ms" : "Time allowed for the second press, 300 to 3000 ms"

            Components.Stepper {
              text: root.quitMs + " ms"
              valueWidth: Style.space(66)
              canDecrement: root.quitMs > root.quitMinMs
              canIncrement: root.quitMs < root.quitMaxMs
              onDecrement: root.stepQuitMs(-100)
              onIncrement: root.stepQuitMs(100)
            }
          }

          Components.SettingRow {
            title: "Excluded Apps"
            subtitle: "These window classes close on the first Super + Q"

            extra: Components.TokenListEditor {
              id: quitExcludedApps
              tokens: root.quitExcluded
              placeholder: "Window class, e.g. Alacritty"
              onAddRequested: function(value) { root.addQuitExcludedApp(value) }
              onRemoveRequested: function(value) { root.removeQuitExcludedApp(value) }
            }
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Switch Theme"
          subtitle: "Preview and apply Omarchy themes"
          checked: root.features.switchTheme !== false
          onToggled: function(enabled) { root.saveFeature("switchTheme", enabled) }

          Components.SettingRow {
            title: "Active Theme"
            value: root.currentThemeName()
            valueColor: Commons.Color.menu.selectedText
          }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:theme"
            subtitle: "Opens it directly from anywhere"
          }
        }
      }

      Components.SectionCard {
        title: "Audio & Capture"

        Components.FeatureRow {
          icon: "\uf130"
          title: "Dictation"
          subtitle: "Speak, and the text lands in the focused window"
          checked: root.features.dictation !== false
          onToggled: function(enabled) { root.saveFeature("dictation", enabled) }

          Components.SettingRow {
            title: "Mode"
            subtitle: root.dictationOpts.mode === "pushToTalk" ? "Hold the shortcut while you speak" : "Press the shortcut to start, and again to stop"

            Components.SegmentedPicker {
              options: [
                { value: "toggle", label: "Toggle" },
                { value: "pushToTalk", label: "Push to Talk" }
              ]
              currentValue: root.dictationOpts.mode || "toggle"
              onSelected: function(v) { root.saveDictation({ mode: v }) }
            }
          }

          Components.SettingRow {
            title: "Destination"
            subtitle: "Paste into the focused window, copy to the clipboard, or both"

            Components.SegmentedPicker {
              options: [
                { value: "paste", label: "Paste" },
                { value: "copy", label: "Copy" },
                { value: "both", label: "Both" }
              ]
              currentValue: root.dictationOpts.destination || "paste"
              onSelected: function(v) { root.saveDictation({ destination: v }) }
            }
          }

          Components.SettingRow {
            title: "Play Sounds"
            subtitle: "A short cue when listening starts and stops"

            Components.ToggleSwitch {
              checked: root.dictationOpts.playsSounds !== false
              onToggled: function(v) { root.saveDictation({ playsSounds: v }) }
            }
          }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:dictation"
            subtitle: "Starts and stops dictation from anywhere"
          }

          Components.SettingRow {
            title: "Engine"
            subtitle: root.dictationMissing ? "Local speech-to-text is not installed" : "Runs on this computer; no audio leaves it"
            value: root.dictationEngine
            valueColor: root.dictationMissing ? Commons.Color.warning : Commons.Color.menu.selectedText

            Components.ActionButton {
              visible: root.dictationMissing
              text: "Check Again"
              onClicked: root.probeDictation()
            }
          }
        }

        Components.FeatureRow {
          id: spotifyRow
          icon: "\uf001"
          title: "Spotify"
          subtitle: "Search, play and control Spotify from the launcher. Off, it runs nothing"
          checked: root.features.spotify === true
          onToggled: function(enabled) { root.saveFeature("spotify", enabled) }
          onOpenChanged: if (spotifyRow.open) root.checkSpotify()

          Connections {
            target: root
            function onSpotifyChanged() { if (spotifyRow.open) root.checkSpotify() }
          }

          Components.SettingRow {
            title: "Device Name"
            subtitle: "How this computer shows in Spotify's device list. Install the services again after a change"

            Components.FormField {
              id: spotifyNameField
              width: Style.space(180)
              text: root.spotifyOpts.deviceName
              maximumLength: 64
              onEditingFinished: if (text.trim() !== root.spotifyOpts.deviceName) root.saveSpotify({ deviceName: text })
            }
          }

          Components.SettingRow {
            title: "Companion"
            subtitle: root.spotify ? root.spotify.statusText : "Switch Spotify on to check spotify-engine and Soloist"

            Components.ActionButton {
              visible: !!root.spotify
              text: "Check Again"
              onClicked: root.checkSpotify()
            }
          }

          Components.SettingRow {
            title: "Spotify Account"
            subtitle: root.spotifyAccount

            Components.Badge {
              visible: !!root.spotify && root.spotify.pairingCode.length > 0
              anchors.verticalCenter: parent.verticalCenter
              tone: "accent"
              mono: true
              text: root.spotify ? root.spotify.pairingCode : ""
            }

            Components.ActionButton {
              visible: !!root.spotify && root.spotify.pairingUrl.length > 0
              text: "Open Pairing Page"
              primary: true
              onClicked: root.spotify.openPairingUrl()
            }

            Components.ActionButton {
              visible: !!root.spotify && root.spotify.loggedIn !== true && root.spotify.pairingUrl.length === 0
              text: "Pair Spotify Account"
              primary: true
              onClicked: root.spotify.startLogin()
            }

            Components.ActionButton {
              visible: !!root.spotify && root.spotify.loggedIn === true
              text: "Sign Out"
              destructive: true
              onClicked: root.spotify.logout()
            }
          }

          Components.SettingRow {
            title: "Soloist API Key"
            subtitle: root.spotify && root.spotify.probeData && root.spotify.probeData.soloistKeyConfigured
              ? "Saved. Soloist keeps it; Omakast never stores it"
              : "Needed to play on this computer. Soloist keeps it; Omakast never stores it"

            Components.FormField {
              id: spotifyKeyField
              width: Style.space(180)
              enabled: !!root.spotify
              echoMode: TextInput.Password
              placeholderText: "Paste the key"
              inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
            }

            Components.ActionButton {
              visible: !!root.spotify
              text: "Save Key"
              onClicked: {
                if (!spotifyKeyField.text.trim()) return
                root.spotify.setupSoloistKey(spotifyKeyField.text)
                spotifyKeyField.text = ""
              }
            }
          }

          Components.SettingRow {
            title: "Services"
            subtitle: root.spotifyServices

            Components.ActionButton {
              visible: !!root.spotify
              text: "Install Services"
              onClicked: root.spotify.installServices()
            }

            Components.ActionButton {
              visible: !!root.spotify && (root.spotify.servicesState === "stopped" || root.spotify.servicesState === "degraded")
              text: "Start"
              primary: true
              onClicked: root.spotify.startServices()
            }

            Components.ActionButton {
              visible: !!root.spotify && (root.spotify.servicesState === "running" || root.spotify.servicesState === "degraded")
              text: "Stop"
              onClicked: root.spotify.stopServices()
            }
          }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:spotify"
            subtitle: "Opens the Spotify view from anywhere"
          }
        }

        Components.FeatureRow {
          icon: "\uf131"
          title: "Microphone Mute"
          subtitle: "Mutes or unmutes the microphone with Omarchy's own command"
          checked: root.features.micMute !== false
          onToggled: function(enabled) { root.saveFeature("micMute", enabled) }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:mic-mute"
            subtitle: "Toggles it from anywhere"
          }
        }

        Components.FeatureRow {
          icon: "\uf028"
          title: "Audio Output Switch"
          subtitle: "Moves sound to the next output: speakers, headphones or a headset"
          checked: root.features.audioOutputSwitch !== false
          onToggled: function(enabled) { root.saveFeature("audioOutputSwitch", enabled) }
        }

        Components.FeatureRow {
          icon: "\uf030"
          title: "Capture Suite"
          subtitle: "Screenshot, screen recording, color picker, OCR and QR"
          checked: root.features.captureSuite !== false
          onToggled: function(enabled) { root.saveFeature("captureSuite", enabled) }
        }
      }

      Components.SectionCard {
        title: "Media & Integrations"

        Components.FeatureRow {
          icon: ""
          title: "Downloads"
          subtitle: "Video, audio, transcripts, webpages, the Distill queue and torrents"
          checked: root.features.downloads !== false
          onToggled: function(enabled) { root.saveFeature("downloads", enabled) }

          Components.SettingRow {
            title: "Download Settings"
            subtitle: "Folders, Distill queue, aria2c and network status"

            Components.ActionButton {
              text: "Open Downloads"
              onClicked: if (root.bridge) root.bridge.activeTab = "downloads"
            }
          }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:downloads"
            subtitle: "Opens it directly from anywhere"
          }
        }

        Components.FeatureRow {
          icon: ""
          title: "Superwhisper Helper"
          subtitle: "D-Bus helper, off by default to save about 33 MB of memory"
          checked: !!root.features.superwhisperHelper
          onToggled: function(enabled) { root.saveFeature("superwhisperHelper", enabled) }
        }
      }

      Components.SectionCard {
        title: "Tailnet"

        Components.FeatureRow {
          id: tailnetSendRow
          icon: "\uf1d8"
          title: "Send files to your devices"
          subtitle: "Send copied or picked files to another of your Tailscale devices with Taildrop"
          checked: root.features.tailnetSend === true
          onToggled: function(enabled) { root.saveFeature("tailnetSend", enabled) }
          onOpenChanged: if (tailnetSendRow.open) root.checkTailnet()

          Components.SettingRow {
            title: "Default Device"
            subtitle: "Skip the picker when this device is online"

            Components.Dropdown {
              options: root.tailnetDeviceOptions
              currentValue: root.tailnetOpts.defaultDeviceId || ""
              onSelected: function(v) { root.saveTailnet({ defaultDeviceId: String(v || "") }) }
            }
          }

          Components.SettingRow {
            title: "Tailscale"
            subtitle: root.tailnet ? root.tailnet.sendStatusText : "Switch Send on to check Tailscale devices"

            Components.ActionButton {
              visible: !!root.tailnet
              text: "Check Again"
              onClicked: root.checkTailnet()
            }
          }

          Components.HotkeyRow {
            bridge: root.bridge
            settingsWindow: root.settingsWindow
            hotkeyId: "omacast:tailnet-send-clipboard"
            subtitle: "Send copied files from anywhere"
          }
        }

        Components.FeatureRow {
          id: tailnetReceiveRow
          icon: "\uf019"
          title: "Receive files automatically"
          subtitle: "Files your devices send with Taildrop are saved to the folder below without asking each time"
          checked: root.features.tailnetReceive === true
          onToggled: function(enabled) { root.saveFeature("tailnetReceive", enabled) }
          onOpenChanged: if (tailnetReceiveRow.open) root.checkTailnet()

          Components.Notice {
            visible: !!(root.tailnet && root.tailnet.otherReader)
            tone: "urgent"
            title: "Another Taildrop reader is running"
            text: "Another program on this computer also collects Taildrop files. Turn it off, or files may arrive twice or in its folder."
          }

          Components.SettingRow {
            title: "Receive Folder"
            subtitle: root.tailnetOpts.receiveDir || (root.tailnet && root.tailnet.defaultReceiveDir) || "~/Downloads"

            Components.FormField {
              id: tailnetReceiveDirField
              width: Style.space(180)
              text: root.tailnetOpts.receiveDir
              placeholderText: "~/Downloads"
              onEditingFinished: if (text.trim() !== root.tailnetOpts.receiveDir) root.saveTailnet({ receiveDir: text.trim() })
            }

            Components.ActionButton {
              visible: !!root.tailnet
              text: "Choose\u2026"
              onClicked: {
                if (root.tailnet) {
                  root.tailnet.chooseReceiveFolder(function(dir) {
                    tailnetReceiveDirField.text = dir
                    root.saveTailnet({ receiveDir: dir })
                  })
                }
              }
            }

            Components.ActionButton {
              visible: root.tailnetOpts.receiveDir.length > 0
              text: "Reset"
              onClicked: {
                tailnetReceiveDirField.text = ""
                root.saveTailnet({ receiveDir: "" })
              }
            }
          }

          Components.SettingRow {
            title: "Status"
            subtitle: root.tailnet ? root.tailnet.receiveStatusText : "Off"

            Components.ActionButton {
              visible: !!(root.tailnet && root.tailnet.receiveStopped)
              text: "Try Again"
              primary: true
              onClicked: if (root.tailnet) root.tailnet.retryReceive()
            }
          }

          Components.SettingRow {
            visible: !!(root.tailnet && root.tailnet.unconfirmedCount > 0)
            title: "Unconfirmed Files"
            subtitle: (root.tailnet ? root.tailnet.unconfirmedCount : 0) + " staged file(s) need review"

            Components.ActionButton {
              text: "Reveal"
              onClicked: if (root.tailnet) root.tailnet.revealUnconfirmed()
            }
          }
        }
      }
    }
  }
}
