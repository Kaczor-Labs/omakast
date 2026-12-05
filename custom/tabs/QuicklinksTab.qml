import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../components" as Components

Item {
  id: root

  required property var bridge
  property var settingsWindow: null

  property string searchQuery: ""
  property bool editorOpen: false
  property string editingId: ""
  property string formIconName: ""
  property string formGlyph: "\uf0c1"
  property string formError: ""
  property string confirmDeleteId: ""
  property int _linkCursorPos: 0
  property int _syncTick: 0

  readonly property bool quicklinksDisabled: !root.bridge || !root.bridge.features || root.bridge.features.quicklinks === false

  readonly property var glyphPresets: [
    "\uf0c1",
    "\uf002",
    "\uf0ac",
    "\uf09b",
    "\uf121",
    "\uf07b",
    "\uf120",
    "\uf02e"
  ]

  readonly property var starterTemplates: [
    {
      name: "Google Search",
      link: "https://www.google.com/search?q={query}",
      keywords: "google, web, search",
      alias: "g",
      openWith: "",
      glyph: "\uf002",
      description: "Search the web using an inline {query} pill"
    },
    {
      name: "GitHub Repo",
      link: 'https://github.com/{argument name="owner" placeholder="torvalds"}/{argument name="repo" placeholder="linux"}',
      keywords: "github, git, repo",
      alias: "gh",
      openWith: "",
      glyph: "\uf09b",
      description: "Jump to a repository with named {argument} pills"
    },
    {
      name: "Local Docs Folder",
      link: "~/Documents",
      keywords: "docs, files, folder",
      alias: "docs",
      openWith: "",
      glyph: "\uf07b",
      description: "Open a local directory directly in your file manager"
    }
  ]

  readonly property var allQuicklinks: {
    var _ = root._syncTick
    return (root.bridge && Array.isArray(root.bridge.quicklinks)) ? root.bridge.quicklinks : []
  }

  readonly property var filteredQuicklinks: {
    var list = root.allQuicklinks
    var q = root.searchQuery.trim().toLowerCase()
    if (!q) return list
    var terms = q.split(/\s+/)
    var out = []
    for (var i = 0; i < list.length; i++) {
      var item = list[i]
      if (!item) continue
      var kw = root.formatKeywordsText(item.keywords)
      var hay = (
        String(item.name || "") + "\n" +
        String(item.link || "") + "\n" +
        kw + "\n" +
        String(item.alias || "") + "\n" +
        String(item.openWith || "")
      ).toLowerCase()
      var matched = true
      for (var t = 0; t < terms.length; t++) {
        if (hay.indexOf(terms[t]) < 0) {
          matched = false
          break
        }
      }
      if (matched) out.push(item)
    }
    return out
  }

  readonly property var editorPlaceholders: root.parseLinkPlaceholders(linkField.text)

  function showToast(style, message) {
    if (root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      root.settingsWindow.showToast(style, String(message || ""))
    } else if (root.bridge && typeof root.bridge.showToast === "function") {
      root.bridge.showToast(style, String(message || ""))
    }
  }

  function formatKeywordsText(raw) {
    if (Array.isArray(raw)) {
      var parts = []
      for (var i = 0; i < raw.length; i++) {
        var s = String(raw[i] || "").trim()
        if (s) parts.push(s)
      }
      return parts.join(", ")
    }
    return String(raw || "").trim()
  }

  function parseKeywordsList(raw) {
    if (Array.isArray(raw)) {
      var arr = []
      for (var i = 0; i < raw.length; i++) {
        var item = String(raw[i] || "").trim()
        if (item) arr.push(item)
      }
      return arr
    }
    var parts = String(raw || "").split(",")
    var out = []
    for (var j = 0; j < parts.length; j++) {
      var s = parts[j].trim()
      if (s) out.push(s)
    }
    return out
  }

  function parseLinkPlaceholders(link) {
    var str = String(link || "")
    var out = []
    var seen = {}
    var argIdx = 0
    var re = /\{([^{}]+)\}/g
    var m
    while ((m = re.exec(str)) !== null) {
      var inner = m[1].trim()
      if (!inner) continue
      var spaceIdx = inner.search(/\s/)
      var kind = (spaceIdx >= 0 ? inner.slice(0, spaceIdx) : inner).toLowerCase()
      var rest = spaceIdx >= 0 ? inner.slice(spaceIdx + 1) : ""
      if (kind !== "query" && kind !== "argument") continue
      var nameMatch = rest.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+))/)
      var defaultMatch = rest.match(/\bdefault\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+))/)
      var phMatch = rest.match(/\bplaceholder\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+))/)
      var defaultVal = defaultMatch ? (defaultMatch[1] !== undefined ? defaultMatch[1] : (defaultMatch[2] !== undefined ? defaultMatch[2] : (defaultMatch[3] || ""))) : ""
      var phVal = phMatch ? (phMatch[1] !== undefined ? phMatch[1] : (phMatch[2] !== undefined ? phMatch[2] : (phMatch[3] || ""))) : ""
      var label
      if (kind === "query") {
        label = "query"
      } else {
        argIdx++
        var rawName = nameMatch ? (nameMatch[1] !== undefined ? nameMatch[1] : (nameMatch[2] !== undefined ? nameMatch[2] : (nameMatch[3] || ""))) : ""
        label = rawName.trim() || ("argument " + argIdx)
      }
      var key = kind + ":" + label.toLowerCase()
      if (seen[key]) continue
      seen[key] = true
      out.push({
        kind: kind,
        label: label,
        placeholder: phVal,
        defaultValue: defaultVal,
        required: !defaultMatch
      })
    }
    return out
  }

  function hasRequiredPlaceholders(link) {
    var list = root.parseLinkPlaceholders(link)
    for (var i = 0; i < list.length; i++) {
      if (list[i].required) return true
    }
    return false
  }

  function focusSearch() {
    searchField.forceActiveFocus()
    searchField.selectAll()
  }

  function openNewEditor() {
    root.confirmDeleteId = ""
    root.editingId = ""
    root.formIconName = ""
    root.formGlyph = "\uf0c1"
    root.formError = ""
    nameField.text = ""
    linkField.text = ""
    keywordsField.text = ""
    aliasField.text = ""
    openWithField.text = ""
    root._linkCursorPos = 0
    root.editorOpen = true
    flick.contentY = 0
    Qt.callLater(function() { nameField.forceActiveFocus() })
  }

  function openEditEditor(item) {
    if (!item) return
    root.confirmDeleteId = ""
    root.editingId = String(item.id || "")
    root.formIconName = String(item.iconName || "")
    root.formGlyph = String(item.glyph || (root.formIconName ? "" : "\uf0c1"))
    root.formError = ""
    nameField.text = String(item.name || "")
    linkField.text = String(item.link || "")
    keywordsField.text = root.formatKeywordsText(item.keywords)
    aliasField.text = String(item.alias || "")
    openWithField.text = String(item.openWith || "")
    root._linkCursorPos = linkField.text.length
    root.editorOpen = true
    flick.contentY = 0
    Qt.callLater(function() { nameField.forceActiveFocus() })
  }

  function useStarterTemplate(tpl) {
    if (!tpl) return
    root.confirmDeleteId = ""
    root.editingId = ""
    root.formIconName = ""
    root.formGlyph = String(tpl.glyph || "\uf0c1")
    root.formError = ""
    nameField.text = String(tpl.name || "")
    linkField.text = String(tpl.link || "")
    keywordsField.text = String(tpl.keywords || "")
    aliasField.text = String(tpl.alias || "")
    openWithField.text = String(tpl.openWith || "")
    root._linkCursorPos = linkField.text.length
    root.editorOpen = true
    flick.contentY = 0
    Qt.callLater(function() { nameField.forceActiveFocus() })
  }

  function closeEditor() {
    root.editorOpen = false
    root.editingId = ""
    root.formError = ""
  }

  function insertLinkSnippet(snippet) {
    var cur = linkField.text || ""
    var pos = root._linkCursorPos
    if (linkField.activeFocus) {
      pos = linkField.cursorPosition
    } else if (pos < 0 || pos > cur.length) {
      pos = cur.length
    }
    var next = cur.slice(0, pos) + snippet + cur.slice(pos)
    linkField.text = next
    root._linkCursorPos = pos + snippet.length
    linkField.forceActiveFocus()
    linkField.cursorPosition = root._linkCursorPos
  }

  function enableQuicklinks() {
    if (!root.bridge || typeof root.bridge.setFeature !== "function") {
      root.showToast("failure", "Quicklinks feature toggle is unavailable")
      return
    }
    root.bridge.setFeature("quicklinks", true)
    root._syncTick++
    root.showToast("success", "Quicklinks enabled")
  }

  function saveQuicklink() {
    var nameVal = nameField.text.trim()
    var linkVal = linkField.text.trim()
    if (!nameVal) {
      root.formError = "Name is required."
      nameField.forceActiveFocus()
      return
    }
    if (!linkVal) {
      root.formError = "Link template is required."
      linkField.forceActiveFocus()
      return
    }
    if (!root.bridge || typeof root.bridge.saveQuicklink !== "function") {
      root.formError = "Quicklinks backend is unavailable."
      return
    }
    var payload = {
      id: root.editingId,
      editingId: root.editingId,
      name: nameVal,
      link: linkVal,
      keywords: root.parseKeywordsList(keywordsField.text),
      openWith: openWithField.text.trim(),
      iconName: root.formIconName,
      glyph: root.formGlyph,
      alias: aliasField.text.trim().toLowerCase()
    }
    var res = root.bridge.saveQuicklink(payload)
    if (!res || !res.ok) {
      root.formError = (res && res.error) ? String(res.error) : "Failed to save quicklink."
      return
    }
    var wasEditing = root.editingId !== ""
    root.closeEditor()
    root._syncTick++
    root.showToast("success", wasEditing ? "Quicklink updated" : "Quicklink created")
  }

  function openQuicklink(id) {
    if (!root.bridge || typeof root.bridge.openQuicklink !== "function") {
      root.showToast("failure", "Quicklinks launcher is unavailable")
      return
    }
    var res = root.bridge.openQuicklink(id, {})
    if (!res || !res.ok) {
      root.showToast("failure", (res && res.error) ? String(res.error) : "Failed to open quicklink")
      return
    }
    root.showToast("success", "Opened quicklink")
  }

  function deleteQuicklink(id) {
    if (!root.bridge || typeof root.bridge.deleteQuicklink !== "function") {
      root.showToast("failure", "Quicklinks backend is unavailable")
      return
    }
    var res = root.bridge.deleteQuicklink(id)
    if (!res || !res.ok) {
      root.showToast("failure", (res && res.error) ? String(res.error) : "Failed to delete quicklink")
      return
    }
    root.confirmDeleteId = ""
    if (root.editingId === id) root.closeEditor()
    root._syncTick++
    root.showToast("success", "Quicklink deleted")
  }

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onRevisionChanged() { root._syncTick++ }
    function onQuicklinksChanged() { root._syncTick++ }
    function onFeaturesChanged() { root._syncTick++ }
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
      id: vScrollBar
      policy: ScrollBar.AsNeeded
      background: Item {}
      contentItem: Rectangle {
        implicitWidth: Style.space(6)
        radius: width / 2
        color: Util.alpha(Commons.Color.menu.text, vScrollBar.pressed ? 0.45 : (vScrollBar.hovered ? 0.30 : 0.16))
      }
    }

    ColumnLayout {
      id: contentCol
      x: Style.space(24)
      y: Style.space(20)
      width: Math.max(0, flick.width - Style.space(48))
      spacing: Style.space(16)

      Rectangle {
        visible: root.quicklinksDisabled
        Layout.fillWidth: true
        implicitHeight: disabledBannerRow.implicitHeight + Style.space(20)
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.warning, 0.12)
        border.width: 1
        border.color: Util.alpha(Commons.Color.warning, 0.50)

        RowLayout {
          id: disabledBannerRow
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.top: parent.top
          anchors.margins: Style.space(10)
          spacing: Style.space(12)

          ColumnLayout {
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            spacing: Style.space(2)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Quicklinks are disabled"
              color: Commons.Color.warning
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.body
              font.weight: Font.DemiBold
            }

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Enable Quicklinks so saved links and argument templates appear in root search."
              color: Commons.Color.menu.text
              wrapMode: Text.WordWrap
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
            }
          }

          Components.ActionButton {
            text: "Enable Quicklinks"
            primary: true
            enabled: !!(root.bridge && typeof root.bridge.setFeature === "function")
            onClicked: root.enableQuicklinks()
          }
        }
      }

      RowLayout {
        Layout.fillWidth: true
        spacing: Style.space(8)

        TextField {
          id: searchField
          Layout.fillWidth: true
          implicitHeight: Style.space(34)
          placeholderText: "Filter quicklinks by name, URL, keywords, or alias…"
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
            if (root.searchQuery !== text) root.searchQuery = text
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
            color: clearSearchMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.12) : "transparent"

            Text {
              anchors.centerIn: parent
              textFormat: Text.PlainText
              text: "\u00D7"
              color: Commons.Color.muted
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.body
            }

            MouseArea {
              id: clearSearchMouse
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
          visible: root.allQuicklinks.length > 0
          textFormat: Text.PlainText
          text: root.filteredQuicklinks.length + " of " + root.allQuicklinks.length
          color: Commons.Color.muted
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.bodySmall
          Layout.alignment: Qt.AlignVCenter
        }

        Components.ActionButton {
          text: "+ New Quicklink"
          primary: true
          onClicked: root.openNewEditor()
        }
      }

      Components.SectionCard {
        visible: root.editorOpen
        title: root.editingId !== "" ? "Edit Quicklink" : "New Quicklink"
        subtitle: "Use {query} or {argument name=\"arg\" placeholder=\"value\"} for inline launcher pills"

        Rectangle {
          visible: root.formError.length > 0
          Layout.fillWidth: true
          implicitHeight: formErrorLabel.implicitHeight + Style.space(14)
          radius: Style.cornerRadius
          color: Util.alpha(Commons.Color.urgent, 0.12)
          border.width: 1
          border.color: Util.alpha(Commons.Color.urgent, 0.55)

          Text {
            id: formErrorLabel
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            anchors.margins: Style.space(10)
            textFormat: Text.PlainText
            text: root.formError
            color: Commons.Color.urgent
            wrapMode: Text.WordWrap
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        ColumnLayout {
          Layout.fillWidth: true
          spacing: Style.space(10)

          ColumnLayout {
            Layout.fillWidth: true
            spacing: Style.space(4)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Name *"
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
              font.weight: Font.Medium
            }

            TextField {
              id: nameField
              Layout.fillWidth: true
              implicitHeight: Style.space(34)
              placeholderText: "e.g. GitHub Search"
              color: Commons.Color.menu.text
              placeholderTextColor: Commons.Color.muted
              selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
              selectedTextColor: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
              leftPadding: Style.space(10)
              rightPadding: Style.space(10)
              topPadding: Style.space(6)
              bottomPadding: Style.space(6)
              onTextEdited: if (root.formError) root.formError = ""

              background: Rectangle {
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, 0.05)
                border.width: 1
                border.color: nameField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.18)
              }
            }
          }

          ColumnLayout {
            Layout.fillWidth: true
            spacing: Style.space(6)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Link *"
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
              font.weight: Font.Medium
            }

            TextField {
              id: linkField
              Layout.fillWidth: true
              implicitHeight: Style.space(34)
              placeholderText: "e.g. https://github.com/search?q={query} or ~/Projects"
              color: Commons.Color.menu.text
              placeholderTextColor: Commons.Color.muted
              selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
              selectedTextColor: Commons.Color.menu.text
              font.family: Style.font.family
              font.pixelSize: Style.font.bodySmall
              leftPadding: Style.space(10)
              rightPadding: Style.space(10)
              topPadding: Style.space(6)
              bottomPadding: Style.space(6)
              onCursorPositionChanged: if (activeFocus) root._linkCursorPos = cursorPosition
              onTextEdited: {
                root._linkCursorPos = cursorPosition
                if (root.formError) root.formError = ""
              }

              background: Rectangle {
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, 0.05)
                border.width: 1
                border.color: linkField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.18)
              }
            }

            Flow {
              Layout.fillWidth: true
              spacing: Style.space(6)

              Text {
                textFormat: Text.PlainText
                text: "Insert:"
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
                height: Style.space(24)
                verticalAlignment: Text.AlignVCenter
              }

              Repeater {
                model: [
                  { label: "+ {query}", snippet: "{query}" },
                  { label: '+ {argument name="arg" placeholder="value"}', snippet: '{argument name="arg" placeholder="value"}' }
                ]

                delegate: Rectangle {
                  required property var modelData
                  width: insertChipText.implicitWidth + Style.space(14)
                  height: Style.space(24)
                  radius: Style.cornerRadius
                  color: insertChipMouse.containsMouse ? Util.alpha(Commons.Color.menu.selectedText, 0.16) : Util.alpha(Commons.Color.menu.text, 0.06)
                  border.width: 1
                  border.color: insertChipMouse.containsMouse ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.16)

                  Text {
                    id: insertChipText
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: modelData.label
                    color: Commons.Color.menu.text
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }

                  MouseArea {
                    id: insertChipMouse
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: root.insertLinkSnippet(modelData.snippet)
                  }
                }
              }
            }

            Flow {
              Layout.fillWidth: true
              spacing: Style.space(6)

              Text {
                textFormat: Text.PlainText
                text: root.editorPlaceholders.length > 0 ? "Detected pills:" : "No placeholders detected \u2014 opens directly."
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
                height: Style.space(22)
                verticalAlignment: Text.AlignVCenter
              }

              Repeater {
                model: root.editorPlaceholders

                delegate: Rectangle {
                  required property var modelData
                  width: previewPillText.implicitWidth + Style.space(14)
                  height: Style.space(22)
                  radius: height / 2
                  color: Util.alpha(Commons.Color.menu.selectedText, 0.14)
                  border.width: 1
                  border.color: Util.alpha(Commons.Color.menu.selectedText, 0.42)

                  Text {
                    id: previewPillText
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: {
                      var s = modelData.label
                      if (modelData.defaultValue) s += " = " + modelData.defaultValue
                      else if (modelData.placeholder) s += " (" + modelData.placeholder + ")"
                      return s
                    }
                    color: Commons.Color.menu.selectedText
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                    font.weight: Font.Medium
                  }
                }
              }
            }
          }

          RowLayout {
            Layout.fillWidth: true
            spacing: Style.space(10)

            ColumnLayout {
              Layout.fillWidth: true
              spacing: Style.space(4)

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: "Keywords"
                color: Commons.Color.menu.text
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                font.weight: Font.Medium
              }

              TextField {
                id: keywordsField
                Layout.fillWidth: true
                implicitHeight: Style.space(34)
                placeholderText: "Optional, comma-separated (e.g. gh, code)"
                color: Commons.Color.menu.text
                placeholderTextColor: Commons.Color.muted
                selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
                selectedTextColor: Commons.Color.menu.text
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
                  border.color: keywordsField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.18)
                }
              }
            }

            ColumnLayout {
              Layout.preferredWidth: Style.space(160)
              spacing: Style.space(4)

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: "Alias"
                color: Commons.Color.menu.text
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                font.weight: Font.Medium
              }

              TextField {
                id: aliasField
                Layout.fillWidth: true
                implicitHeight: Style.space(34)
                placeholderText: "e.g. gh"
                color: Commons.Color.menu.text
                placeholderTextColor: Commons.Color.muted
                selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
                selectedTextColor: Commons.Color.menu.text
                font.family: Style.font.family
                font.pixelSize: Style.font.bodySmall
                leftPadding: Style.space(10)
                rightPadding: Style.space(10)
                topPadding: Style.space(6)
                bottomPadding: Style.space(6)

                background: Rectangle {
                  radius: Style.cornerRadius
                  color: Util.alpha(Commons.Color.menu.text, 0.05)
                  border.width: 1
                  border.color: aliasField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.18)
                }
              }
            }
          }

          RowLayout {
            Layout.fillWidth: true
            spacing: Style.space(10)

            ColumnLayout {
              Layout.fillWidth: true
              spacing: Style.space(4)

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: "Open With"
                color: Commons.Color.menu.text
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                font.weight: Font.Medium
              }

              TextField {
                id: openWithField
                Layout.fillWidth: true
                implicitHeight: Style.space(34)
                placeholderText: "Optional app or desktop ID (leave blank for default)"
                color: Commons.Color.menu.text
                placeholderTextColor: Commons.Color.muted
                selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
                selectedTextColor: Commons.Color.menu.text
                font.family: Style.font.family
                font.pixelSize: Style.font.bodySmall
                leftPadding: Style.space(10)
                rightPadding: Style.space(10)
                topPadding: Style.space(6)
                bottomPadding: Style.space(6)

                background: Rectangle {
                  radius: Style.cornerRadius
                  color: Util.alpha(Commons.Color.menu.text, 0.05)
                  border.width: 1
                  border.color: openWithField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.18)
                }
              }
            }

            ColumnLayout {
              spacing: Style.space(4)

              Text {
                textFormat: Text.PlainText
                text: "Glyph"
                color: Commons.Color.menu.text
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                font.weight: Font.Medium
              }

              Row {
                spacing: Style.space(4)

                Repeater {
                  model: root.glyphPresets

                  delegate: Rectangle {
                    required property string modelData
                    readonly property bool selected: root.formGlyph === modelData
                    width: Style.space(28)
                    height: Style.space(34)
                    radius: Style.cornerRadius
                    color: selected
                      ? Commons.Color.menu.selectedBackground
                      : (glyphMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.09) : Util.alpha(Commons.Color.menu.text, 0.04))
                    border.width: 1
                    border.color: selected ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.16)

                    Text {
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: modelData
                      color: parent.selected ? Commons.Color.menu.selectedText : Commons.Color.menu.text
                      font.family: Style.font.menuFamily
                      font.pixelSize: Style.font.body
                    }

                    MouseArea {
                      id: glyphMouse
                      anchors.fill: parent
                      hoverEnabled: true
                      cursorShape: Qt.PointingHandCursor
                      onClicked: {
                        root.formGlyph = modelData
                        root.formIconName = ""
                      }
                    }
                  }
                }
              }
            }
          }

          RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: Style.space(4)
            spacing: Style.space(8)

            Item { Layout.fillWidth: true }

            Components.ActionButton {
              text: "Cancel"
              onClicked: root.closeEditor()
            }

            Components.ActionButton {
              text: root.editingId !== "" ? "Save Changes" : "Save Quicklink"
              primary: true
              onClicked: root.saveQuicklink()
            }
          }
        }
      }

      Components.SectionCard {
        visible: root.allQuicklinks.length === 0 && !root.editorOpen
        title: "No quicklinks yet"
        subtitle: "Create shortcuts to URLs, searches, and folders with inline {query} or {argument} pills. Start from a template below or build your own."

        Repeater {
          model: root.starterTemplates

          delegate: Components.SettingRow {
            required property var modelData
            title: modelData.name
            subtitle: modelData.description + " (" + modelData.link + ")"

            Components.ActionButton {
              text: "Use Template"
              primary: true
              onClicked: root.useStarterTemplate(modelData)
            }
          }
        }
      }

      Components.SectionCard {
        visible: root.allQuicklinks.length > 0 && root.filteredQuicklinks.length === 0
        title: "No matching quicklinks"
        subtitle: "Nothing matched \"" + root.searchQuery.trim() + "\"."

        Components.SettingRow {
          title: "Filter active"
          subtitle: "Clear the search filter to show all " + root.allQuicklinks.length + " quicklinks"

          Components.ActionButton {
            text: "Clear Filter"
            onClicked: {
              searchField.text = ""
              searchField.forceActiveFocus()
            }
          }
        }
      }

      Repeater {
        model: root.filteredQuicklinks

        delegate: Rectangle {
          id: rowCard
          required property var modelData
          readonly property string itemId: String(modelData.id || "")
          readonly property string itemName: String(modelData.name || modelData.id || "")
          readonly property string itemLink: String(modelData.link || "")
          readonly property string itemAlias: String(modelData.alias || "").trim()
          readonly property string itemOpenWith: String(modelData.openWith || "").trim()
          readonly property string itemGlyph: String(modelData.glyph || "")
          readonly property string itemIconName: String(modelData.iconName || "")
          readonly property var itemKeywords: root.parseKeywordsList(modelData.keywords)
          readonly property var itemPlaceholders: root.parseLinkPlaceholders(itemLink)
          readonly property bool needsInput: root.hasRequiredPlaceholders(itemLink)
          readonly property bool confirmingDelete: root.confirmDeleteId === itemId

          Layout.fillWidth: true
          implicitHeight: rowLayout.implicitHeight + Style.space(20)
          radius: Style.cornerRadius
          color: rowHover.hovered
            ? Util.alpha(Commons.Color.menu.text, 0.055)
            : Util.alpha(Commons.Color.menu.text, 0.03)
          border.width: 1
          border.color: root.editingId === itemId && root.editorOpen
            ? Commons.Color.menu.selectedText
            : Util.alpha(Commons.Color.menu.text, 0.12)

          HoverHandler {
            id: rowHover
          }

          RowLayout {
            id: rowLayout
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: Style.space(10)
            spacing: Style.space(12)

            Rectangle {
              Layout.preferredWidth: Style.space(34)
              Layout.preferredHeight: Style.space(34)
              Layout.alignment: Qt.AlignTop
              radius: Style.cornerRadius
              color: Util.alpha(Commons.Color.menu.text, 0.06)
              border.width: 1
              border.color: Util.alpha(Commons.Color.menu.text, 0.12)

              Image {
                readonly property bool wanted: rowCard.itemIconName.length > 0 && rowCard.itemGlyph.length === 0
                anchors.centerIn: parent
                width: Style.space(20)
                height: Style.space(20)
                visible: wanted && status === Image.Ready
                fillMode: Image.PreserveAspectFit
                asynchronous: true
                source: wanted ? Quickshell.iconPath(rowCard.itemIconName, "") : ""
              }

              Text {
                anchors.centerIn: parent
                visible: rowCard.itemGlyph.length > 0 || rowCard.itemIconName.length === 0
                textFormat: Text.PlainText
                text: rowCard.itemGlyph || "\uf0c1"
                color: Commons.Color.menu.selectedText
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.title
              }
            }

            ColumnLayout {
              Layout.fillWidth: true
              Layout.minimumWidth: 0
              spacing: Style.space(4)

              RowLayout {
                Layout.fillWidth: true
                spacing: Style.space(6)

                Text {
                  Layout.fillWidth: true
                  Layout.minimumWidth: 0
                  textFormat: Text.PlainText
                  text: rowCard.itemName
                  color: Commons.Color.menu.text
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.body
                  font.weight: Font.Medium
                  elide: Text.ElideRight
                }

                Rectangle {
                  visible: rowCard.itemAlias.length > 0
                  Layout.preferredWidth: aliasBadgeText.implicitWidth + Style.space(10)
                  Layout.minimumWidth: Layout.preferredWidth
                  Layout.preferredHeight: aliasBadgeText.implicitHeight + Style.space(4)
                  Layout.alignment: Qt.AlignVCenter
                  radius: Style.cornerRadius
                  color: Util.alpha(Commons.Color.menu.selectedText, 0.14)
                  border.width: 1
                  border.color: Util.alpha(Commons.Color.menu.selectedText, 0.35)

                  Text {
                    id: aliasBadgeText
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: rowCard.itemAlias
                    color: Commons.Color.menu.selectedText
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                    font.weight: Font.Medium
                  }
                }

                Rectangle {
                  visible: rowCard.itemOpenWith.length > 0
                  Layout.preferredWidth: openWithBadgeText.implicitWidth + Style.space(10)
                  Layout.minimumWidth: Layout.preferredWidth
                  Layout.preferredHeight: openWithBadgeText.implicitHeight + Style.space(4)
                  Layout.alignment: Qt.AlignVCenter
                  radius: Style.cornerRadius
                  color: Util.alpha(Commons.Color.menu.text, 0.07)
                  border.width: 1
                  border.color: Util.alpha(Commons.Color.menu.text, 0.16)

                  Text {
                    id: openWithBadgeText
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: rowCard.itemOpenWith
                    color: Commons.Color.muted
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                  }
                }
              }

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: rowCard.itemLink
                color: Commons.Color.muted
                font.family: Style.font.family
                font.pixelSize: Style.font.bodySmall
                elide: Text.ElideRight
                maximumLineCount: 1
              }

              Flow {
                visible: rowCard.itemPlaceholders.length > 0 || rowCard.itemKeywords.length > 0
                Layout.fillWidth: true
                spacing: Style.space(5)

                Repeater {
                  model: rowCard.itemPlaceholders

                  delegate: Rectangle {
                    required property var modelData
                    width: phLabel.implicitWidth + Style.space(12)
                    height: phLabel.implicitHeight + Style.space(4)
                    radius: height / 2
                    color: Util.alpha(Commons.Color.menu.selectedText, 0.12)
                    border.width: 1
                    border.color: Util.alpha(Commons.Color.menu.selectedText, 0.35)

                    Text {
                      id: phLabel
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: "{" + modelData.label + "}"
                      color: Commons.Color.menu.selectedText
                      font.family: Style.font.family
                      font.pixelSize: Style.font.caption
                    }
                  }
                }

                Repeater {
                  model: rowCard.itemKeywords

                  delegate: Rectangle {
                    required property string modelData
                    width: kwLabel.implicitWidth + Style.space(10)
                    height: kwLabel.implicitHeight + Style.space(4)
                    radius: Style.cornerRadius
                    color: Util.alpha(Commons.Color.menu.text, 0.06)
                    border.width: 1
                    border.color: Util.alpha(Commons.Color.menu.text, 0.14)

                    Text {
                      id: kwLabel
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: modelData
                      color: Commons.Color.muted
                      font.family: Style.font.menuFamily
                      font.pixelSize: Style.font.caption
                    }
                  }
                }
              }
            }

            Row {
              Layout.alignment: Qt.AlignVCenter
              spacing: Style.space(6)

              Components.ActionButton {
                visible: !rowCard.confirmingDelete
                text: "Open"
                enabled: !rowCard.needsInput && !!(root.bridge && typeof root.bridge.openQuicklink === "function")
                onClicked: root.openQuicklink(rowCard.itemId)
              }

              Components.ActionButton {
                visible: !rowCard.confirmingDelete
                text: "Edit"
                onClicked: root.openEditEditor(rowCard.modelData)
              }

              Components.ActionButton {
                visible: !rowCard.confirmingDelete
                text: "Delete"
                destructive: true
                onClicked: root.confirmDeleteId = rowCard.itemId
              }

              Components.ActionButton {
                visible: rowCard.confirmingDelete
                text: "Confirm"
                destructive: true
                onClicked: root.deleteQuicklink(rowCard.itemId)
              }

              Components.ActionButton {
                visible: rowCard.confirmingDelete
                text: "Cancel"
                onClicked: root.confirmDeleteId = ""
              }
            }
          }
        }
      }
    }
  }
}
