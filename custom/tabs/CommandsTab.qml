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

  readonly property var sourceFilters: [
    { value: "all", label: "All" },
    { value: "builtin", label: "Built-ins" },
    { value: "quicklink", label: "Quicklinks" },
    { value: "snippet", label: "Snippets" },
    { value: "wm", label: "Window" },
    { value: "download", label: "Downloads" },
    { value: "app", label: "Apps" },
    { value: "script", label: "Scripts" },
    { value: "omarchy", label: "Omarchy" }
  ]

  readonly property var sourceLabels: ({
    builtin: "Built-in",
    quicklink: "Quicklink",
    snippet: "Snippet",
    wm: "Window",
    download: "Download",
    app: "App",
    script: "Script",
    omarchy: "Omarchy"
  })

  readonly property var sortModes: [
    { value: "status", label: "Status" },
    { value: "frecency", label: "Most Used" },
    { value: "category", label: "Category" },
    { value: "name", label: "A\u2013Z" }
  ]

  readonly property var statusModes: [
    { value: "all", label: "All" },
    { value: "enabled", label: "Enabled (" + Number(root.statusCounts.enabled || 0) + ")" },
    { value: "disabled", label: "Disabled (" + Number(root.statusCounts.disabled || 0) + ")" },
    { value: "customized", label: "Custom (" + Number(root.statusCounts.customized || 0) + ")" }
  ]

  // Column widths shared by the header and every row.
  readonly property int leadColumn: Style.space(26)
  readonly property int aliasColumn: Style.space(104)
  readonly property int hotkeyColumn: Style.space(132)
  readonly property int toggleColumn: Style.space(34)
  readonly property int rowLeftMargin: Style.space(12)
  // Clears the scrollbar, which overlays the right edge of the list.
  readonly property int rowRightMargin: Style.space(26)

  property var allCommands: []
  property string searchQuery: ""
  property string sourceFilter: "all"
  property string statusFilter: "all"
  property string sortMode: "status"
  property int shownCount: 0
  property int enabledCount: 0
  property int disabledCount: 0
  property var statusCounts: ({ all: 0, enabled: 0, disabled: 0, customized: 0 })
  property bool initialLoaded: false
  property bool _dirty: false

  ListModel {
    id: commandModel
  }

  function sourceBadgeLabel(group) {
    return root.sourceLabels[group] || String(group || "")
  }

  function conflictMessage(cmdId, combo) {
    if (!combo || !root.bridge || !root.bridge.conflicts) return ""
    var conflicts = root.bridge.conflicts
    var list = conflicts[combo] || conflicts[String(combo).toLowerCase()]
    if (!Array.isArray(list)) {
      var lower = String(combo).toLowerCase()
      for (var key in conflicts) {
        if (String(key).toLowerCase() === lower) {
          list = conflicts[key]
          break
        }
      }
    }
    if (!Array.isArray(list) || list.length === 0) return ""
    var others = []
    for (var i = 0; i < list.length; i++) {
      if (list[i] !== cmdId) others.push(list[i])
    }
    return others.length > 0 ? ("Conflicts with: " + others.join(", ")) : "Hotkey conflict"
  }

  function comboHasConflict(combo) {
    if (!combo || !root.bridge || !root.bridge.conflicts) return false
    var conflicts = root.bridge.conflicts
    if (conflicts[combo]) return true
    var lower = String(combo).toLowerCase()
    if (conflicts[lower]) return true
    for (var key in conflicts) {
      if (String(key).toLowerCase() === lower && conflicts[key]) return true
    }
    return false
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

  function showError(message) {
    if (root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      root.settingsWindow.showToast("failure", String(message || "Operation failed"))
    }
  }

  function reloadCommands(preserveScroll) {
    var r = root.callBackend("custom.listCommands", null)
    var raw = (r && r.ok && Array.isArray(r.data)) ? r.data : []
    var prepared = []
    var disabledTotal = 0
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i]
      if (!item || !item.id) continue
      var enabledFlag = item.enabled !== false
      var modEnabledFlag = item.moduleEnabled !== false
      if (!enabledFlag || !modEnabledFlag) disabledTotal++
      var titleStr = String(item.title || item.id)
      var subtitleStr = String(item.subtitle || "")
      var aliasStr = String(item.alias || "")
      var idStr = String(item.id || "")
      var hotkeyStr = String(item.hotkey || "")
      prepared.push({
        cmdId: idStr,
        title: titleStr,
        subtitle: subtitleStr,
        typeLabel: String(item.typeLabel || ""),
        cmdEnabled: enabledFlag,
        alias: aliasStr,
        isFavorite: item.favoriteOrder !== null && item.favoriteOrder !== undefined,
        favoriteOrder: (item.favoriteOrder !== null && item.favoriteOrder !== undefined) ? Number(item.favoriteOrder) : 999999,
        frecency: Number(item.frecency || 0),
        hotkey: hotkeyStr,
        sourceGroup: String(item.sourceGroup || ""),
        moduleEnabled: modEnabledFlag,
        _haystack: (titleStr + "\n" + subtitleStr + "\n" + aliasStr + "\n" + idStr + "\n" + hotkeyStr).toLowerCase()
      })
    }
    root.allCommands = prepared
    root.disabledCount = disabledTotal
    if (r && r.ok) root.initialLoaded = true
    root.applyFilters(preserveScroll !== false)
  }

  function focusSearch() {
    searchField.forceActiveFocus()
    searchField.selectAll()
  }

  function applyFilters(preserveScroll) {
    var result = CustomConfig.filterAndSortCommands(root.allCommands, {
      query: root.searchQuery,
      sourceFilter: root.sourceFilter,
      statusFilter: root.statusFilter,
      sortMode: root.sortMode
    })
    var next = []
    for (var i = 0; i < result.rows.length; i++) {
      var c = result.rows[i]
      next.push({
        cmdId: c.cmdId,
        title: c.title,
        subtitle: c.subtitle,
        typeLabel: c.typeLabel,
        cmdEnabled: c.cmdEnabled,
        alias: c.alias,
        isFavorite: c.isFavorite,
        frecency: c.frecency,
        hotkey: c.hotkey,
        sourceGroup: c.sourceGroup,
        moduleEnabled: c.moduleEnabled,
        sectionTitle: String(c.sectionTitle || "")
      })
    }
    root.statusCounts = result.counts
    root.enabledCount = result.totalEnabled
    root.disabledCount = result.totalDisabled
    root.shownCount = next.length
    root.syncModel(next, !!preserveScroll)
  }

  function syncModel(next, preserveScroll) {
    var sameOrderAndSections = commandModel.count === next.length
    if (sameOrderAndSections) {
      for (var i = 0; i < next.length; i++) {
        var existing = commandModel.get(i)
        if (existing.cmdId !== next[i].cmdId || String(existing.sectionTitle || "") !== next[i].sectionTitle) {
          sameOrderAndSections = false
          break
        }
      }
    }

    if (sameOrderAndSections) {
      for (var j = 0; j < next.length; j++) {
        var cur = commandModel.get(j)
        var row = next[j]
        if (cur.title !== row.title ||
            cur.subtitle !== row.subtitle ||
            cur.typeLabel !== row.typeLabel ||
            cur.cmdEnabled !== row.cmdEnabled ||
            cur.alias !== row.alias ||
            cur.isFavorite !== row.isFavorite ||
            cur.frecency !== row.frecency ||
            cur.hotkey !== row.hotkey ||
            cur.sourceGroup !== row.sourceGroup ||
            cur.moduleEnabled !== row.moduleEnabled ||
            String(cur.sectionTitle || "") !== row.sectionTitle) {
          commandModel.set(j, row)
        }
      }
      return
    }

    var savedY = preserveScroll ? commandList.contentY : 0
    commandModel.clear()
    if (next.length > 0) commandModel.append(next)
    if (preserveScroll && savedY > 0) {
      Qt.callLater(function() {
        if (!commandList) return
        var maxY = Math.max(0, commandList.contentHeight - commandList.height)
        commandList.contentY = Math.min(savedY, maxY)
      })
    } else if (!preserveScroll) {
      commandList.contentY = 0
    }
  }

  function mutateAndSync(method, payload) {
    var prevRev = root.bridge ? root.bridge.commandsRevision : -1
    var r = root.callBackend(method, payload)
    if (!r || !r.ok) {
      root.showError((r && r.error) || "Operation failed")
      return r
    }
    if (root.bridge && root.bridge.commandsRevision === prevRev) {
      root.reloadCommands(true)
    }
    return r
  }

  function setCommandEnabled(cmdId, nextChecked) {
    return root.mutateAndSync("settings.updateCommandSettings", { commandId: cmdId, enabled: nextChecked })
  }

  function toggleFavorite(cmdId) {
    return root.mutateAndSync("custom.toggleFavorite", { id: cmdId })
  }

  function saveAlias(cmdId, nextAlias) {
    return root.mutateAndSync("settings.updateCommandSettings", { commandId: cmdId, alias: nextAlias })
  }

  function setHotkey(cmdId, combo) {
    var r = root.mutateAndSync("custom.setHotkey", { id: cmdId, combo: combo })
    if (r && r.ok && root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      if (r.data && r.data.lastHotkeyError) root.showError(r.data.lastHotkeyError)
      else root.settingsWindow.showToast("success", "Hotkey updated")
    }
    return r
  }

  function removeHotkey(cmdId) {
    var r = root.mutateAndSync("custom.removeHotkey", { id: cmdId })
    if (r && r.ok && root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      if (r.data && r.data.lastHotkeyError) root.showError(r.data.lastHotkeyError)
      else root.settingsWindow.showToast("success", "Hotkey cleared")
    }
    return r
  }

  function resetRanking(cmdId) {
    var r = root.mutateAndSync("custom.resetRanking", { id: cmdId })
    if (r && r.ok && root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      root.settingsWindow.showToast("success", "Ranking reset")
    }
    return r
  }

  onBridgeChanged: root.reloadCommands(false)
  Component.onCompleted: root.reloadCommands(false)
  onVisibleChanged: if (root.visible && (root._dirty || !root.initialLoaded)) { root._dirty = false; root.reloadCommands(true) }

  // Filtering waits for a pause in typing.
  Timer {
    id: searchDebounce
    interval: 60
    onTriggered: root.applyFilters(false)
  }

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onCommandsRevisionChanged() {
      if (root.visible) root.reloadCommands(true)
      else root._dirty = true
    }
  }

  Connections {
    target: (root.bridge && root.bridge.backend) ? root.bridge.backend : null
    ignoreUnknownSignals: true
    function onReadyChanged() {
      if (root.visible) root.reloadCommands(true)
      else root._dirty = true
    }
  }

  ColumnLayout {
    anchors.fill: parent
    anchors.leftMargin: Style.space(24)
    anchors.rightMargin: Style.space(24)
    anchors.topMargin: Style.space(4)
    anchors.bottomMargin: Style.space(20)
    spacing: Style.space(10)

    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(8)

      Controls.FormField {
        id: searchField
        Layout.fillWidth: true
        search: true
        placeholderText: "Search commands, aliases, hotkeys…"
        text: root.searchQuery
        onTextChanged: {
          if (root.searchQuery !== text) {
            root.searchQuery = text
            searchDebounce.restart()
          }
        }
      }

      Controls.Dropdown {
        prefix: "Show"
        options: root.statusModes
        currentValue: root.statusFilter
        onSelected: function(value) {
          if (root.statusFilter === value) return
          root.statusFilter = value
          root.applyFilters(false)
        }
      }

      Controls.Dropdown {
        prefix: "Sort"
        options: root.sortModes
        currentValue: root.sortMode
        onSelected: function(value) {
          if (root.sortMode === value) return
          root.sortMode = value
          root.applyFilters(false)
        }
      }
    }

    Flow {
      Layout.fillWidth: true
      spacing: Style.space(4)

      Repeater {
        model: root.sourceFilters

        delegate: Rectangle {
          id: sourcePill
          required property var modelData
          readonly property bool active: root.sourceFilter === modelData.value
          width: pillLabel.implicitWidth + Style.space(18)
          height: Style.space(26)
          radius: Style.cornerRadius
          color: sourcePill.active
            ? Util.alpha(Commons.Color.menu.selectedText, 0.18)
            : (pillMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.07) : "transparent")

          Text {
            id: pillLabel
            anchors.centerIn: parent
            textFormat: Text.PlainText
            text: sourcePill.modelData.label
            color: sourcePill.active ? Commons.Color.menu.selectedText : Commons.Color.menu.text
            opacity: sourcePill.active || pillMouse.containsMouse ? 1.0 : 0.7
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: sourcePill.active ? Font.DemiBold : Font.Normal
          }

          MouseArea {
            id: pillMouse
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: {
              if (root.sourceFilter !== sourcePill.modelData.value) {
                root.sourceFilter = sourcePill.modelData.value
                root.applyFilters(false)
              }
            }
          }
        }
      }
    }

    Rectangle {
      Layout.fillWidth: true
      Layout.fillHeight: true
      radius: Style.cornerRadius
      color: Util.alpha(Commons.Color.menu.text, 0.04)
      border.width: 1
      border.color: Util.alpha(Commons.Color.menu.text, 0.07)

      RowLayout {
        id: columnHeader
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.leftMargin: root.rowLeftMargin
        anchors.rightMargin: root.rowRightMargin
        height: Style.space(30)
        spacing: Style.space(10)

        // One cell per row cell, same order and widths: favorite, command,
        // alias, hotkey, reset ranking, switch.
        Repeater {
          model: [
            { label: "", width: root.leadColumn },
            { label: "Command", width: -1 },
            { label: "Alias", width: root.aliasColumn },
            { label: "Hotkey", width: root.hotkeyColumn },
            { label: "", width: root.leadColumn },
            { label: "On", width: root.toggleColumn, centered: true }
          ]

          Text {
            required property var modelData
            Layout.fillWidth: modelData.width < 0
            Layout.minimumWidth: Math.max(0, modelData.width)
            Layout.preferredWidth: modelData.width < 0 ? -1 : modelData.width
            Layout.maximumWidth: modelData.width < 0 ? -1 : modelData.width
            horizontalAlignment: modelData.centered ? Text.AlignHCenter : Text.AlignLeft
            elide: Text.ElideRight
            textFormat: Text.PlainText
            text: modelData.label
            color: Commons.Color.muted
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.caption
            font.weight: Font.DemiBold
            font.capitalization: Font.AllUppercase
            font.letterSpacing: 0.6
          }
        }
      }

      Rectangle {
        id: headerRule
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: columnHeader.bottom
        height: 1
        color: Util.alpha(Commons.Color.menu.text, 0.08)
      }

      ListView {
        id: commandList
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: headerRule.bottom
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 1
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        reuseItems: true
        cacheBuffer: Style.space(54) * 6
        model: commandModel

        section.property: "sectionTitle"
        section.criteria: ViewSection.FullString
        section.labelPositioning: ViewSection.InlineLabels
        section.delegate: Component {
          Item {
            id: sectionHeader
            required property string section
            width: commandList.width
            height: section.length > 0 ? Style.space(30) : 0
            visible: section.length > 0

            Text {
              anchors.left: parent.left
              anchors.leftMargin: Style.space(12)
              anchors.bottom: parent.bottom
              anchors.bottomMargin: Style.space(6)
              textFormat: Text.PlainText
              text: sectionHeader.section
              color: Commons.Color.muted
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
              font.weight: Font.DemiBold
            }
          }
        }

        WheelScroll {
          flickable: commandList
          stepHeight: Style.space(54)
        }

        ScrollBar.vertical: ScrollBar {
          id: listScrollBar
          policy: ScrollBar.AsNeeded
          rightPadding: Style.space(5)
          background: Item {}
          contentItem: Rectangle {
            implicitWidth: Style.space(6)
            radius: width / 2
            color: Util.alpha(Commons.Color.menu.text, listScrollBar.pressed ? 0.45 : (listScrollBar.hovered ? 0.30 : 0.16))
          }
        }

        delegate: Rectangle {
          id: rowCard

          required property int index
          required property string cmdId
          required property string title
          required property string subtitle
          required property string typeLabel
          required property bool cmdEnabled
          required property string alias
          required property bool isFavorite
          required property real frecency
          required property string hotkey
          required property string sourceGroup
          required property bool moduleEnabled

          readonly property string savedAlias: String(alias || "").trim().toLowerCase()
          readonly property bool rowActive: cmdEnabled && moduleEnabled

          width: ListView.view ? ListView.view.width : 0
          height: Style.space(54)
          color: rowHover.hovered ? Util.alpha(Commons.Color.menu.text, 0.04) : "transparent"

          ListView.onReused: {
            aliasField.focus = false
            aliasField.text = rowCard.savedAlias
            hotkeyRec.cancelRecording()
          }

          ListView.onPooled: {
            aliasField.focus = false
            hotkeyRec.cancelRecording()
          }

          HoverHandler {
            id: rowHover
          }

          onSavedAliasChanged: {
            if (!aliasField.activeFocus && aliasField.text !== savedAlias) {
              aliasField.text = savedAlias
            }
          }

          onCmdIdChanged: {
            if (aliasField.text !== savedAlias) aliasField.text = savedAlias
          }

          function commitAlias() {
            var nextAlias = aliasField.text.trim().toLowerCase()
            if (nextAlias === rowCard.savedAlias) {
              if (aliasField.text !== rowCard.savedAlias) aliasField.text = rowCard.savedAlias
              return true
            }
            var r = root.saveAlias(rowCard.cmdId, nextAlias)
            if (!r || !r.ok) {
              aliasField.text = rowCard.savedAlias
              return false
            }
            aliasField.text = nextAlias
            return true
          }

          Rectangle {
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.leftMargin: root.rowLeftMargin
            anchors.rightMargin: root.rowRightMargin
            height: 1
            color: Util.alpha(Commons.Color.menu.text, 0.06)
          }

          RowLayout {
            anchors.fill: parent
            anchors.leftMargin: root.rowLeftMargin
            anchors.rightMargin: root.rowRightMargin
            spacing: Style.space(10)

            Controls.IconButton {
              Layout.minimumWidth: root.leadColumn
              Layout.preferredWidth: root.leadColumn
              Layout.maximumWidth: root.leadColumn
              Layout.alignment: Qt.AlignVCenter
              glyph: rowCard.isFavorite ? "★" : "☆"
              glyphSize: Style.font.title
              tint: rowCard.isFavorite ? Commons.Color.warning : Commons.Color.muted
              tooltip: rowCard.isFavorite ? "Remove from Favorites" : "Add to Favorites"
              onClicked: root.toggleFavorite(rowCard.cmdId)
            }

            ColumnLayout {
              Layout.fillWidth: true
              Layout.minimumWidth: 0
              Layout.alignment: Qt.AlignVCenter
              spacing: Style.space(2)
              opacity: rowCard.rowActive ? 1.0 : 0.5

              RowLayout {
                id: titleRow
                Layout.fillWidth: true
                spacing: Style.space(6)

                Text {
                  textFormat: Text.PlainText
                  text: rowCard.title
                  color: Commons.Color.menu.text
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.body
                  elide: Text.ElideRight
                  Layout.maximumWidth: Math.max(0, titleRow.width - sourceBadge.implicitWidth - (moduleOffBadge.visible ? moduleOffBadge.implicitWidth : 0) - (moduleOffBadge.visible ? 3 : 2) * titleRow.spacing)
                }

                Controls.Badge {
                  id: sourceBadge
                  Layout.alignment: Qt.AlignVCenter
                  text: root.sourceBadgeLabel(rowCard.sourceGroup)
                  tone: rowCard.sourceGroup === "quicklink" ? "accent" : "neutral"
                }

                Controls.Badge {
                  id: moduleOffBadge
                  visible: !rowCard.moduleEnabled
                  Layout.alignment: Qt.AlignVCenter
                  text: "Module Off"
                  tone: "warning"
                }

                Item {
                  Layout.fillWidth: true
                }
              }

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: rowCard.subtitle || rowCard.typeLabel
                visible: text.length > 0
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
                elide: Text.ElideRight
              }
            }

            Controls.FormField {
              id: aliasField
              Layout.minimumWidth: root.aliasColumn
              Layout.preferredWidth: root.aliasColumn
              Layout.maximumWidth: root.aliasColumn
              Layout.alignment: Qt.AlignVCenter
              implicitHeight: Style.space(28)
              mono: true
              placeholderText: "Add Alias"
              text: rowCard.savedAlias
              onAccepted: {
                if (rowCard.commitAlias()) aliasField.focus = false
              }
              onEditingFinished: rowCard.commitAlias()
              escapeAction: function() {
                aliasField.text = rowCard.savedAlias
                aliasField.focus = false
              }
            }

            Controls.HotkeyRecorder {
              id: hotkeyRec
              Layout.minimumWidth: root.hotkeyColumn
              Layout.preferredWidth: root.hotkeyColumn
              Layout.maximumWidth: root.hotkeyColumn
              Layout.alignment: Qt.AlignVCenter
              combo: rowCard.hotkey
              placeholder: "Record Shortcut"
              displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
              hasConflict: root.comboHasConflict(rowCard.hotkey)
              conflictText: root.conflictMessage(rowCard.cmdId, rowCard.hotkey)
              onRecorded: function(nextCombo) { root.setHotkey(rowCard.cmdId, nextCombo) }
              onCleared: root.removeHotkey(rowCard.cmdId)
            }

            Item {
              Layout.minimumWidth: root.leadColumn
              Layout.preferredWidth: root.leadColumn
              Layout.maximumWidth: root.leadColumn
              Layout.preferredHeight: root.leadColumn
              Layout.alignment: Qt.AlignVCenter

              Controls.IconButton {
                anchors.fill: parent
                visible: rowCard.frecency > 1
                glyph: "\uf0e2"
                glyphSize: Style.font.bodySmall
                tooltip: "Reset ranking"
                onClicked: root.resetRanking(rowCard.cmdId)
              }
            }

            Item {
              Layout.minimumWidth: root.toggleColumn
              Layout.preferredWidth: root.toggleColumn
              Layout.maximumWidth: root.toggleColumn
              Layout.preferredHeight: enabledToggle.implicitHeight
              Layout.alignment: Qt.AlignVCenter

              // A command whose module is off cannot run: its switch shows off and stays locked.
              Controls.ToggleSwitch {
                id: enabledToggle
                anchors.horizontalCenter: parent.horizontalCenter
                enabled: rowCard.moduleEnabled
                checked: rowCard.rowActive
                onToggled: function(nextChecked) {
                  var r = root.setCommandEnabled(rowCard.cmdId, nextChecked)
                  if (!r || !r.ok) {
                    enabledToggle.checked = Qt.binding(function() { return rowCard.rowActive })
                  }
                }
              }
            }
          }
        }
      }

      Text {
        anchors.centerIn: commandList
        visible: commandModel.count === 0
        textFormat: Text.PlainText
        text: root.initialLoaded ? "No commands match the current filter." : "Loading commands…"
        color: Commons.Color.muted
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.body
      }
    }
  }
}
