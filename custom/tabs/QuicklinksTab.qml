import QtQuick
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

  // The saved quicklink behind the editor; null while a new one is drafted.
  readonly property var editingItem: {
    var list = root.allQuicklinks
    if (!root.editorOpen || root.editingId === "") return null
    for (var i = 0; i < list.length; i++) {
      if (list[i] && String(list[i].id || "") === root.editingId) return list[i]
    }
    return null
  }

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
    editorFlick.contentY = 0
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
    editorFlick.contentY = 0
    root.showLinkStart()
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
    editorFlick.contentY = 0
    root.showLinkStart()
    Qt.callLater(function() { nameField.forceActiveFocus() })
  }

  // Setting the text leaves the view at the tail; a long URL must show its start.
  function showLinkStart() {
    linkField.cursorPosition = 0
    Qt.callLater(function() { if (!linkField.activeFocus) linkField.cursorPosition = 0 })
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
    // The saved quicklink stays open in the editor, as a list selection would.
    root.editingId = String((res.item && res.item.id) || root.editingId)
    root.formError = ""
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
    function onCustomRevisionChanged() { root._syncTick++ }
    function onQuicklinksChanged() { root._syncTick++ }
    function onFeaturesChanged() { root._syncTick++ }
  }

  ColumnLayout {
    anchors.fill: parent
    anchors.leftMargin: Style.space(24)
    anchors.rightMargin: Style.space(24)
    anchors.topMargin: Style.space(4)
    anchors.bottomMargin: Style.space(20)
    spacing: Style.space(12)

    Components.Notice {
      visible: root.quicklinksDisabled
      title: "Quicklinks are off"
      text: "Turn them on so saved links and argument templates appear in root search."

      Components.ActionButton {
        text: "Enable Quicklinks"
        primary: true
        enabled: !!(root.bridge && typeof root.bridge.setFeature === "function")
        onClicked: root.enableQuicklinks()
      }
    }

    RowLayout {
      Layout.fillWidth: true
      Layout.fillHeight: true
      spacing: Style.space(16)

      ColumnLayout {
        Layout.preferredWidth: Style.space(250)
        Layout.minimumWidth: Style.space(220)
        Layout.maximumWidth: Style.space(250)
        Layout.fillHeight: true
        spacing: Style.space(8)

        RowLayout {
          Layout.fillWidth: true
          spacing: Style.space(8)

          Components.FormField {
            id: searchField
            Layout.fillWidth: true
            search: true
            placeholderText: "Search quicklinks…"
            text: root.searchQuery
            onTextChanged: {
              if (root.searchQuery !== text) root.searchQuery = text
            }
          }

          Components.ActionButton {
            implicitHeight: Style.space(30)
            text: "New"
            primary: true
            onClicked: root.openNewEditor()
          }
        }

        Rectangle {
          Layout.fillWidth: true
          Layout.fillHeight: true
          radius: Style.cornerRadius
          color: Util.alpha(Commons.Color.menu.text, 0.04)
          border.width: 1
          border.color: Util.alpha(Commons.Color.menu.text, 0.07)

          ListView {
            id: linkList
            anchors.fill: parent
            anchors.margins: Style.space(4)
            clip: true
            spacing: Style.space(2)
            boundsBehavior: Flickable.StopAtBounds
            model: root.filteredQuicklinks

            WheelScroll {
              flickable: linkList
              stepHeight: Style.space(46)
            }

            Text {
              anchors.centerIn: parent
              visible: root.filteredQuicklinks.length === 0
              textFormat: Text.PlainText
              text: root.allQuicklinks.length === 0 ? "No quicklinks yet" : "No matches"
              color: Commons.Color.muted
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
            }

            delegate: Rectangle {
              id: linkRow
              required property var modelData
              readonly property string itemId: String(modelData.id || "")
              readonly property string itemAlias: String(modelData.alias || "").trim()
              readonly property string itemGlyph: String(modelData.glyph || "")
              readonly property string itemIconName: String(modelData.iconName || "")
              readonly property bool current: root.editorOpen && root.editingId === itemId

              width: linkList.width
              height: Style.space(46)
              radius: Math.max(0, Style.cornerRadius - 2)
              color: linkRow.current
                ? Commons.Color.menu.selectedBackground
                : (linkMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.05) : "transparent")

              MouseArea {
                id: linkMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.openEditEditor(linkRow.modelData)
              }

              RowLayout {
                anchors.fill: parent
                anchors.leftMargin: Style.space(8)
                anchors.rightMargin: Style.space(8)
                spacing: Style.space(10)

                Rectangle {
                  Layout.preferredWidth: Style.space(26)
                  Layout.preferredHeight: Style.space(26)
                  radius: Math.min(Style.cornerRadius, Style.space(6))
                  color: Util.alpha(Commons.Color.menu.text, 0.07)

                  Image {
                    readonly property bool wanted: linkRow.itemIconName.length > 0 && linkRow.itemGlyph.length === 0
                    anchors.centerIn: parent
                    width: Style.space(18)
                    height: Style.space(18)
                    visible: wanted && status === Image.Ready
                    fillMode: Image.PreserveAspectFit
                    asynchronous: true
                    source: wanted ? Quickshell.iconPath(linkRow.itemIconName, "") : ""
                  }

                  Text {
                    anchors.centerIn: parent
                    visible: linkRow.itemGlyph.length > 0 || linkRow.itemIconName.length === 0
                    textFormat: Text.PlainText
                    text: linkRow.itemGlyph || ""
                    color: linkRow.current ? Commons.Color.menu.selectedText : Commons.Color.muted
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.body
                  }
                }

                ColumnLayout {
                  Layout.fillWidth: true
                  Layout.minimumWidth: 0
                  spacing: Style.space(1)

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: String(linkRow.modelData.name || linkRow.modelData.id || "")
                    color: linkRow.current ? Commons.Color.menu.selectedText : Commons.Color.menu.text
                    elide: Text.ElideRight
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.body
                    font.weight: linkRow.current ? Font.DemiBold : Font.Normal
                  }

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: String(linkRow.modelData.link || "")
                    color: Commons.Color.muted
                    elide: Text.ElideRight
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }
                }

                Components.Badge {
                  visible: linkRow.itemAlias.length > 0
                  tone: "accent"
                  mono: true
                  text: linkRow.itemAlias
                }
              }
            }
          }
        }
      }

      Flickable {
        id: editorFlick
        Layout.fillWidth: true
        Layout.fillHeight: true
        contentWidth: width
        contentHeight: editorCol.implicitHeight + Style.space(12)
        boundsBehavior: Flickable.StopAtBounds
        clip: true

        WheelScroll {
          flickable: editorFlick
          stepHeight: Style.space(46)
        }

        ColumnLayout {
          id: editorCol
          width: editorFlick.width
          spacing: Style.space(12)

          Components.SectionCard {
            visible: root.editorOpen
            title: root.editingId !== "" ? "Edit Quicklink" : "New Quicklink"
            footer: "{query} and {argument name=\"arg\" placeholder=\"value\"} become pills you fill in the launcher."

            Components.EditorField {
              label: "Name"

              Components.FormField {
                id: nameField
                Layout.fillWidth: true
                placeholderText: "GitHub Search"
                onTextEdited: if (root.formError) root.formError = ""
              }
            }

            Components.EditorField {
              label: "Link"

              Components.FormField {
                id: linkField
                Layout.fillWidth: true
                mono: true
                placeholderText: "https://github.com/search?q={query} or ~/Projects"
                onCursorPositionChanged: if (activeFocus) root._linkCursorPos = cursorPosition
                onTextEdited: {
                  root._linkCursorPos = cursorPosition
                  if (root.formError) root.formError = ""
                }
              }

              Flow {
                Layout.fillWidth: true
                spacing: Style.space(6)

                Repeater {
                  model: [
                    { label: "+ {query}", snippet: "{query}" },
                    { label: "+ {argument}", snippet: '{argument name="arg" placeholder="value"}' }
                  ]

                  delegate: Components.ActionButton {
                    required property var modelData
                    implicitHeight: Style.space(22)
                    text: modelData.label
                    onClicked: root.insertLinkSnippet(modelData.snippet)
                  }
                }
              }

              // Read-only: what the link asks for in the launcher.
              Flow {
                visible: root.editorPlaceholders.length > 0
                Layout.fillWidth: true
                spacing: Style.space(6)

                Text {
                  height: Style.space(18)
                  verticalAlignment: Text.AlignVCenter
                  textFormat: Text.PlainText
                  text: "Detected:"
                  color: Commons.Color.muted
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.caption
                }

                Repeater {
                  model: root.editorPlaceholders

                  delegate: Components.Badge {
                    required property var modelData
                    mono: true
                    text: {
                      var s = modelData.label
                      if (modelData.defaultValue) s += " = " + modelData.defaultValue
                      else if (modelData.placeholder) s += " (" + modelData.placeholder + ")"
                      return s
                    }
                  }
                }
              }
            }

            Components.EditorField {
              label: "Keywords"

              Components.FormField {
                id: keywordsField
                Layout.fillWidth: true
                placeholderText: "Optional, comma separated"
              }
            }

            Components.EditorField {
              label: "Alias"

              Components.FormField {
                id: aliasField
                Layout.fillWidth: true
                mono: true
                placeholderText: "gh"
              }
            }

            Components.EditorField {
              label: "Open With"

              Components.FormField {
                id: openWithField
                Layout.fillWidth: true
                mono: true
                placeholderText: "Optional app or desktop ID"
              }
            }

            Components.EditorField {
              label: "Icon"

              Row {
                spacing: Style.space(4)

                Repeater {
                  model: root.glyphPresets

                  delegate: Rectangle {
                    id: glyphOption
                    required property string modelData
                    readonly property bool selected: root.formGlyph === modelData
                    width: Style.space(30)
                    height: Style.space(30)
                    radius: Style.cornerRadius
                    color: glyphOption.selected
                      ? Util.alpha(Commons.Color.menu.selectedText, 0.20)
                      : (glyphMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.09) : Util.alpha(Commons.Color.menu.text, 0.05))

                    Text {
                      anchors.centerIn: parent
                      textFormat: Text.PlainText
                      text: glyphOption.modelData
                      color: glyphOption.selected ? Commons.Color.menu.selectedText : Commons.Color.menu.text
                      font.family: Style.font.menuFamily
                      font.pixelSize: Style.font.body
                    }

                    MouseArea {
                      id: glyphMouse
                      anchors.fill: parent
                      hoverEnabled: true
                      cursorShape: Qt.PointingHandCursor
                      onClicked: {
                        root.formGlyph = glyphOption.modelData
                        root.formIconName = ""
                      }
                    }
                  }
                }
              }
            }
          }

          Components.Notice {
            visible: root.editorOpen && root.formError.length > 0
            tone: "urgent"
            text: root.formError
          }

          RowLayout {
            visible: root.editorOpen
            Layout.fillWidth: true
            spacing: Style.space(8)

            Components.ActionButton {
              visible: root.editingItem !== null && root.confirmDeleteId !== root.editingId
              text: "Delete"
              destructive: true
              onClicked: root.confirmDeleteId = root.editingId
            }

            Components.ActionButton {
              visible: root.editingItem !== null && root.confirmDeleteId === root.editingId
              text: "Confirm Delete"
              destructive: true
              onClicked: root.deleteQuicklink(root.editingId)
            }

            Components.ActionButton {
              visible: root.editingItem !== null && root.confirmDeleteId === root.editingId
              text: "Keep"
              onClicked: root.confirmDeleteId = ""
            }

            Item { Layout.fillWidth: true }

            Components.ActionButton {
              visible: root.editingItem !== null && root.confirmDeleteId !== root.editingId
              text: "Open"
              enabled: root.editingItem !== null && !root.hasRequiredPlaceholders(root.editingItem.link) && !!(root.bridge && typeof root.bridge.openQuicklink === "function")
              onClicked: root.openQuicklink(root.editingId)
            }

            Components.ActionButton {
              visible: root.editingItem === null || root.confirmDeleteId !== root.editingId
              text: "Cancel"
              onClicked: root.closeEditor()
            }

            Components.ActionButton {
              visible: root.editingItem === null || root.confirmDeleteId !== root.editingId
              text: root.editingId !== "" ? "Save Changes" : "Save Quicklink"
              primary: true
              onClicked: root.saveQuicklink()
            }
          }

          Components.SectionCard {
            visible: !root.editorOpen
            title: "Start from a template"
            footer: "Pick a quicklink on the left to edit it."

            Repeater {
              model: root.starterTemplates

              delegate: Components.SettingRow {
                required property var modelData
                title: modelData.name
                subtitle: modelData.description

                Components.ActionButton {
                  text: "Use"
                  onClicked: root.useStarterTemplate(modelData)
                }
              }
            }
          }
        }
      }
    }
  }
}
