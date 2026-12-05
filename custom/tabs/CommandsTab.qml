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
    var prevRev = root.bridge ? root.bridge.revision : -1
    var r = root.callBackend(method, payload)
    if (!r || !r.ok) {
      root.showError((r && r.error) || "Operation failed")
      return r
    }
    if (root.bridge && root.bridge.revision === prevRev) {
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

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onRevisionChanged() {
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
    anchors.topMargin: Style.space(20)
    anchors.bottomMargin: Style.space(16)
    spacing: Style.space(10)

    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(8)

      TextField {
        id: searchField
        Layout.fillWidth: true
        implicitHeight: Style.space(34)
        placeholderText: "Search commands, aliases, hotkeys…"
        text: root.searchQuery
        color: Commons.Color.menu.text
        placeholderTextColor: Commons.Color.muted
        selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
        selectedTextColor: Commons.Color.menu.text
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.body
        leftPadding: Style.space(10)
        rightPadding: clearSearchBtn.visible ? Style.space(28) : Style.space(10)
        topPadding: Style.space(6)
        bottomPadding: Style.space(6)
        onTextChanged: {
          if (root.searchQuery !== text) {
            root.searchQuery = text
            root.applyFilters(false)
          }
        }
        Keys.onEscapePressed: function(event) {
          if (text.length > 0) {
            text = ""
            event.accepted = true
          }
        }

        background: Rectangle {
          radius: Style.cornerRadius
          color: Util.alpha(Commons.Color.menu.text, searchField.activeFocus ? 0.08 : 0.04)
          border.width: 1
          border.color: searchField.activeFocus
            ? Commons.Color.menu.selectedText
            : Util.alpha(Commons.Color.menu.border, 0.25)
        }

        Rectangle {
          id: clearSearchBtn
          visible: searchField.text.length > 0
          anchors.right: parent.right
          anchors.rightMargin: Style.space(6)
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(20)
          height: Style.space(20)
          radius: Style.cornerRadius
          color: clearMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.12) : "transparent"

          Text {
            anchors.centerIn: parent
            textFormat: Text.PlainText
            text: "×"
            color: Commons.Color.muted
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.body
          }

          MouseArea {
            id: clearMouse
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: {
              searchField.text = ""
              searchField.forceActiveFocus()
            }
          }
        }
      }

      Text {
        textFormat: Text.PlainText
        text: root.shownCount + " shown · " + root.enabledCount + " enabled · " + root.disabledCount + " disabled"
        color: Commons.Color.muted
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.bodySmall
        Layout.alignment: Qt.AlignVCenter
      }
    }

    Flow {
      Layout.fillWidth: true
      spacing: Style.space(6)

      Repeater {
        model: root.sourceFilters

        delegate: Rectangle {
          required property var modelData
          readonly property bool active: root.sourceFilter === modelData.value
          width: pillLabel.implicitWidth + Style.space(18)
          height: Style.space(26)
          radius: Style.cornerRadius
          color: active
            ? Commons.Color.menu.selectedBackground
            : (pillMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.08) : Util.alpha(Commons.Color.menu.text, 0.04))
          border.width: 1
          border.color: active
            ? Commons.Color.menu.selectedText
            : Util.alpha(Commons.Color.menu.border, 0.2)

          Text {
            id: pillLabel
            anchors.centerIn: parent
            textFormat: Text.PlainText
            text: modelData.label
            color: parent.active ? Commons.Color.menu.selectedText : Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: parent.active ? Font.DemiBold : Font.Normal
          }

          MouseArea {
            id: pillMouse
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: {
              if (root.sourceFilter !== modelData.value) {
                root.sourceFilter = modelData.value
                root.applyFilters(false)
              }
            }
          }
        }
      }
    }

    RowLayout {
      Layout.fillWidth: true
      spacing: Style.space(8)

      Flow {
        Layout.fillWidth: true
        spacing: Style.space(6)

        Repeater {
          model: [
            { value: "all", label: "All", count: root.statusCounts.all, warn: false },
            { value: "enabled", label: "Enabled", count: root.statusCounts.enabled, warn: false },
            { value: "disabled", label: "Disabled", count: root.statusCounts.disabled, warn: true },
            { value: "customized", label: "Custom", count: root.statusCounts.customized, warn: false }
          ]

          delegate: Rectangle {
            required property var modelData
            readonly property bool active: root.statusFilter === modelData.value
            readonly property bool warnActive: active && modelData.warn
            width: statusPillLabel.implicitWidth + Style.space(16)
            height: Style.space(24)
            radius: Style.cornerRadius
            color: warnActive
              ? Util.alpha(Commons.Color.warning, 0.18)
              : (active
                ? Commons.Color.menu.selectedBackground
                : (statusPillMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.08) : Util.alpha(Commons.Color.menu.text, 0.04)))
            border.width: 1
            border.color: warnActive
              ? Commons.Color.warning
              : (active ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.border, 0.2))

            Text {
              id: statusPillLabel
              anchors.centerIn: parent
              textFormat: Text.PlainText
              text: modelData.value === "all" ? modelData.label : (modelData.label + " (" + Number(modelData.count || 0) + ")")
              color: parent.warnActive ? Commons.Color.warning : (parent.active ? Commons.Color.menu.selectedText : Commons.Color.menu.text)
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
              font.weight: parent.active ? Font.DemiBold : Font.Normal
            }

            MouseArea {
              id: statusPillMouse
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: {
                if (root.statusFilter !== modelData.value) {
                  root.statusFilter = modelData.value
                  root.applyFilters(false)
                }
              }
            }
          }
        }
      }

      Row {
        spacing: Style.space(4)
        Layout.alignment: Qt.AlignVCenter

        Text {
          height: Style.space(24)
          verticalAlignment: Text.AlignVCenter
          textFormat: Text.PlainText
          text: "Sort:"
          color: Commons.Color.muted
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.caption
        }

        Repeater {
          model: root.sortModes

          delegate: Rectangle {
            required property var modelData
            readonly property bool active: root.sortMode === modelData.value
            width: sortPillLabel.implicitWidth + Style.space(14)
            height: Style.space(24)
            radius: Style.cornerRadius
            color: active
              ? Commons.Color.menu.selectedBackground
              : (sortPillMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.08) : Util.alpha(Commons.Color.menu.text, 0.04))
            border.width: 1
            border.color: active
              ? Commons.Color.menu.selectedText
              : Util.alpha(Commons.Color.menu.border, 0.2)

            Text {
              id: sortPillLabel
              anchors.centerIn: parent
              textFormat: Text.PlainText
              text: modelData.label
              color: parent.active ? Commons.Color.menu.selectedText : Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
              font.weight: parent.active ? Font.DemiBold : Font.Normal
            }

            MouseArea {
              id: sortPillMouse
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: {
                if (root.sortMode !== modelData.value) {
                  root.sortMode = modelData.value
                  root.applyFilters(false)
                }
              }
            }
          }
        }
      }
    }

    Item {
      Layout.fillWidth: true
      Layout.fillHeight: true

      ListView {
        id: commandList
        anchors.fill: parent
        clip: true
        spacing: Style.space(4)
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
            width: Math.max(0, commandList.width - Style.space(10))
            height: section.length > 0 ? Style.space(26) : 0
            visible: section.length > 0

            RowLayout {
              anchors.fill: parent
              anchors.topMargin: Style.space(4)
              spacing: Style.space(8)

              Text {
                textFormat: Text.PlainText
                text: sectionHeader.section
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
                font.weight: Font.DemiBold
              }

              Rectangle {
                Layout.fillWidth: true
                Layout.preferredHeight: 1
                Layout.alignment: Qt.AlignVCenter
                color: Util.alpha(Commons.Color.menu.border, 0.16)
              }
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

          width: Math.max(0, ListView.view ? (ListView.view.width - Style.space(10)) : 0)
          height: Style.space(54)
          radius: Style.cornerRadius
          color: rowHover.hovered
            ? Util.alpha(Commons.Color.menu.text, 0.06)
            : Util.alpha(Commons.Color.menu.text, 0.025)
          border.width: 1
          border.color: Util.alpha(Commons.Color.menu.border, 0.14)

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

          RowLayout {
            id: rowLayout
            anchors.fill: parent
            anchors.leftMargin: Style.space(10)
            anchors.rightMargin: Style.space(10)
            anchors.topMargin: Style.space(6)
            anchors.bottomMargin: Style.space(6)
            spacing: Style.space(8)

            Controls.ToggleSwitch {
              id: enabledToggle
              checked: rowCard.cmdEnabled
              enabled: true
              Layout.alignment: Qt.AlignVCenter
              onToggled: function(nextChecked) {
                var r = root.setCommandEnabled(rowCard.cmdId, nextChecked)
                if (!r || !r.ok) {
                  enabledToggle.checked = Qt.binding(function() { return rowCard.cmdEnabled })
                }
              }
            }

            Rectangle {
              id: favoriteBtn
              implicitWidth: Style.space(26)
              implicitHeight: Style.space(26)
              Layout.preferredWidth: Style.space(26)
              Layout.minimumWidth: Style.space(26)
              Layout.preferredHeight: Style.space(26)
              radius: Style.cornerRadius
              Layout.alignment: Qt.AlignVCenter
              color: favMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.1) : "transparent"

              Text {
                anchors.centerIn: parent
                textFormat: Text.PlainText
                text: rowCard.isFavorite ? "★" : "☆"
                color: rowCard.isFavorite ? Commons.Color.warning : Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.title
              }

              MouseArea {
                id: favMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.toggleFavorite(rowCard.cmdId)
              }
            }

            ColumnLayout {
              id: textColumn
              Layout.fillWidth: true
              Layout.minimumWidth: 0
              Layout.alignment: Qt.AlignVCenter
              spacing: Style.space(2)
              opacity: rowCard.rowActive ? 1.0 : 0.62

              RowLayout {
                id: titleRow
                Layout.fillWidth: true
                spacing: Style.space(6)

                Text {
                  id: titleText
                  textFormat: Text.PlainText
                  text: rowCard.title
                  color: Commons.Color.menu.text
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.body
                  font.weight: Font.Medium
                  elide: Text.ElideRight
                  Layout.maximumWidth: Math.max(0, titleRow.width - sourceBadge.implicitWidth - (moduleOffBadge.visible ? moduleOffBadge.implicitWidth : 0) - (moduleOffBadge.visible ? 3 : 2) * titleRow.spacing)
                }

                Rectangle {
                  id: sourceBadge
                  implicitWidth: sourceBadgeText.implicitWidth + Style.space(10)
                  implicitHeight: sourceBadgeText.implicitHeight + Style.space(4)
                  Layout.preferredWidth: implicitWidth
                  Layout.minimumWidth: implicitWidth
                  Layout.preferredHeight: implicitHeight
                  radius: Style.cornerRadius
                  color: rowCard.sourceGroup === "quicklink"
                    ? Util.alpha(Commons.Color.menu.selectedText, 0.14)
                    : Util.alpha(Commons.Color.menu.text, 0.08)
                  border.width: 1
                  border.color: rowCard.sourceGroup === "quicklink"
                    ? Util.alpha(Commons.Color.menu.selectedText, 0.35)
                    : Util.alpha(Commons.Color.menu.border, 0.16)
                  Layout.alignment: Qt.AlignVCenter

                  Text {
                    id: sourceBadgeText
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: root.sourceBadgeLabel(rowCard.sourceGroup)
                    color: rowCard.sourceGroup === "quicklink" ? Commons.Color.menu.selectedText : Commons.Color.muted
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                  }
                }

                Rectangle {
                  id: moduleOffBadge
                  visible: !rowCard.moduleEnabled
                  implicitWidth: moduleOffText.implicitWidth + Style.space(10)
                  implicitHeight: moduleOffText.implicitHeight + Style.space(4)
                  Layout.preferredWidth: implicitWidth
                  Layout.minimumWidth: implicitWidth
                  Layout.preferredHeight: implicitHeight
                  radius: Style.cornerRadius
                  color: Util.alpha(Commons.Color.warning, 0.16)
                  border.width: 1
                  border.color: Util.alpha(Commons.Color.warning, 0.45)
                  Layout.alignment: Qt.AlignVCenter

                  Text {
                    id: moduleOffText
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: "Module Off"
                    color: Commons.Color.warning
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                    font.weight: Font.DemiBold
                  }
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

            TextField {
              id: aliasField
              Layout.preferredWidth: Style.space(96)
              Layout.minimumWidth: Style.space(80)
              Layout.maximumWidth: Style.space(112)
              Layout.alignment: Qt.AlignVCenter
              implicitHeight: Style.space(28)
              placeholderText: "alias"
              text: rowCard.savedAlias
              color: Commons.Color.menu.text
              placeholderTextColor: Commons.Color.muted
              selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
              selectedTextColor: Commons.Color.menu.text
              font.family: Style.font.family
              font.pixelSize: Style.font.bodySmall
              leftPadding: Style.space(8)
              rightPadding: Style.space(8)
              topPadding: Style.space(4)
              bottomPadding: Style.space(4)
              onAccepted: {
                if (rowCard.commitAlias()) aliasField.focus = false
              }
              onEditingFinished: rowCard.commitAlias()
              Keys.onEscapePressed: function(event) {
                aliasField.text = rowCard.savedAlias
                aliasField.focus = false
                event.accepted = true
              }

              background: Rectangle {
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, aliasField.activeFocus ? 0.08 : 0.04)
                border.width: 1
                border.color: aliasField.activeFocus
                  ? Commons.Color.menu.selectedText
                  : Util.alpha(Commons.Color.menu.border, 0.22)
              }
            }

            Controls.HotkeyRecorder {
              id: hotkeyRec
              Layout.alignment: Qt.AlignVCenter
              combo: rowCard.hotkey
              placeholder: "Key"
              displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
              hasConflict: root.comboHasConflict(rowCard.hotkey)
              conflictText: root.conflictMessage(rowCard.cmdId, rowCard.hotkey)
              onRecorded: function(nextCombo) { root.setHotkey(rowCard.cmdId, nextCombo) }
              onCleared: root.removeHotkey(rowCard.cmdId)
            }

            Item {
              Layout.preferredWidth: Style.space(28)
              Layout.preferredHeight: Style.space(28)
              Layout.alignment: Qt.AlignVCenter

              Rectangle {
                id: resetBtn
                anchors.fill: parent
                visible: rowCard.frecency > 1
                enabled: rowCard.frecency > 1
                radius: Style.cornerRadius
                color: resetMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.1) : "transparent"
                border.width: resetMouse.containsMouse ? 1 : 0
                border.color: Util.alpha(Commons.Color.menu.border, 0.25)

                Text {
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: "↺"
                  color: Commons.Color.muted
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.body
                }

                ToolTip {
                  visible: resetBtn.visible && resetMouse.containsMouse
                  delay: 350
                  padding: Style.space(6)
                  background: Rectangle {
                    radius: Style.cornerRadius
                    color: Commons.Color.menu.background
                    border.width: 1
                    border.color: Util.alpha(Commons.Color.menu.border, 0.35)
                  }
                  contentItem: Text {
                    textFormat: Text.PlainText
                    text: "Reset ranking"
                    color: Commons.Color.menu.text
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                  }
                }

                MouseArea {
                  id: resetMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.resetRanking(rowCard.cmdId)
                }
              }
            }
          }
        }
      }

      Text {
        anchors.centerIn: parent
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
