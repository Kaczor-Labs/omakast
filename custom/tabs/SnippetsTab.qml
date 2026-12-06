import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../components" as Components
import "../Snippets.js" as Snippets

Item {
  id: root

  required property var bridge
  property var settingsWindow: null

  property string searchQuery: ""
  property string editingId: ""
  property string formError: ""
  property string confirmDeleteId: ""
  property int _syncTick: 0
  // Typing in the editor moves only the preview, not the snippet list.
  property int _previewTick: 0

  readonly property bool snippetsDisabled: !root.bridge || !root.bridge.features || root.bridge.features.snippets === false

  readonly property var allSnippets: {
    var _ = root._syncTick
    return (root.bridge && Array.isArray(root.bridge.snippets)) ? root.bridge.snippets : []
  }

  readonly property var filteredSnippets: {
    var list = root.allSnippets
    var q = root.searchQuery.trim().toLowerCase()
    if (!q) return list
    var out = []
    for (var i = 0; i < list.length; i++) {
      var s = list[i]
      if (!s) continue
      var hay = (
        String(s.name || "") + "\n" +
        String(s.keyword || "") + "\n" +
        String(s.content || "") + "\n" +
        (Array.isArray(s.tags) ? s.tags.join(",") : "")
      ).toLowerCase()
      if (hay.indexOf(q) >= 0) out.push(s)
    }
    return out
  }

  readonly property string previewText: {
    var _ = root._previewTick
    return Snippets.expandSnippet(contentArea.text || "", {
      clipboard: "<clipboard>",
      uuid: "11111111-2222-4333-8444-555555555555",
      snippetsByName: root.allSnippets
    }).text
  }

  function showToast(style, message) {
    if (root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      root.settingsWindow.showToast(style, String(message || ""))
    }
  }

  function focusSearch() {
    searchField.forceActiveFocus()
    searchField.selectAll()
  }

  function openNew() {
    root.confirmDeleteId = ""
    root.editingId = ""
    root.formError = ""
    nameField.text = ""
    keywordField.text = ""
    tagsField.text = ""
    contentArea.text = ""
    nameField.forceActiveFocus()
  }

  function loadSnippet(item) {
    if (!item) return
    root.confirmDeleteId = ""
    root.editingId = String(item.id || "")
    root.formError = ""
    nameField.text = String(item.name || "")
    keywordField.text = String(item.keyword || "")
    tagsField.text = Array.isArray(item.tags) ? item.tags.join(", ") : ""
    contentArea.text = String(item.content || "")
  }

  // Drops the draft and the selection, back to an empty form.
  function cancelEdit() {
    root.openNew()
  }

  function insertPlaceholder(token) {
    var pos = contentArea.cursorPosition
    if (pos < 0 || pos > contentArea.text.length) pos = contentArea.text.length
    var cur = contentArea.text || ""
    contentArea.text = cur.slice(0, pos) + token + cur.slice(pos)
    contentArea.forceActiveFocus()
    contentArea.cursorPosition = pos + token.length
  }

  function saveCurrent() {
    if (!root.bridge || !root.bridge.backend) return
    var res = root.bridge.saveSnippet({
      id: root.editingId,
      editingId: root.editingId,
      name: nameField.text.trim(),
      keyword: keywordField.text.trim(),
      tags: tagsField.text,
      content: contentArea.text
    })
    if (!res || !res.ok) {
      root.formError = (res && res.error) ? String(res.error) : "Failed to save snippet"
      return
    }
    root.formError = ""
    root.editingId = String(res.id || "")
    root._syncTick++
    root.showToast("success", "Snippet saved")
  }

  function deleteById(id) {
    if (!root.bridge) return
    var res = root.bridge.deleteSnippet(id)
    if (!res || !res.ok) {
      root.showToast("failure", (res && res.error) ? String(res.error) : "Failed to delete snippet")
      return
    }
    root.confirmDeleteId = ""
    if (root.editingId === id) root.openNew()
    root._syncTick++
    root.showToast("success", "Snippet deleted")
  }

  function copyPreview() {
    if (root.bridge && root.bridge.backend && typeof root.bridge.backend.copyText === "function") {
      root.bridge.backend.copyText(root.previewText)
      root.showToast("success", "Expanded preview copied")
    }
  }

  function enableSnippets() {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setFeature", { key: "snippets", enabled: true })
    if (r && r.ok) {
      root._syncTick++
      root.showToast("success", "Snippets enabled")
    }
  }

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onCustomRevisionChanged() { root._syncTick++ }
    function onSnippetsChanged() { root._syncTick++ }
  }

  ColumnLayout {
    anchors.fill: parent
    anchors.leftMargin: Style.space(24)
    anchors.rightMargin: Style.space(24)
    anchors.topMargin: Style.space(4)
    anchors.bottomMargin: Style.space(20)
    spacing: Style.space(12)

    Components.Notice {
      visible: root.snippetsDisabled
      title: "Snippets are off"
      text: "Turn them on to use your snippets from the launcher."

      Components.ActionButton {
        text: "Enable Snippets"
        primary: true
        onClicked: root.enableSnippets()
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
            placeholderText: "Search snippets…"
            onTextChanged: root.searchQuery = text
          }

          Components.ActionButton {
            implicitHeight: Style.space(30)
            text: "New"
            primary: true
            onClicked: root.openNew()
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
            id: snipList
            anchors.fill: parent
            anchors.margins: Style.space(4)
            clip: true
            spacing: Style.space(2)
            boundsBehavior: Flickable.StopAtBounds
            model: root.filteredSnippets

            WheelScroll { flickable: snipList; stepHeight: Style.space(46) }

            Text {
              anchors.centerIn: parent
              visible: root.filteredSnippets.length === 0
              textFormat: Text.PlainText
              text: root.allSnippets.length === 0 ? "No snippets yet" : "No matches"
              color: Commons.Color.muted
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
            }

            delegate: Rectangle {
              id: snipRow
              required property var modelData
              readonly property bool current: root.editingId === String(modelData.id || "")
              readonly property string keyword: String(modelData.keyword || "")
              width: snipList.width
              height: Style.space(46)
              radius: Math.max(0, Style.cornerRadius - 2)
              color: snipRow.current
                ? Commons.Color.menu.selectedBackground
                : (snipMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.05) : "transparent")

              MouseArea {
                id: snipMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.loadSnippet(snipRow.modelData)
              }

              RowLayout {
                anchors.fill: parent
                anchors.leftMargin: Style.space(10)
                anchors.rightMargin: Style.space(8)
                spacing: Style.space(8)

                ColumnLayout {
                  Layout.fillWidth: true
                  Layout.minimumWidth: 0
                  spacing: Style.space(1)

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: String(snipRow.modelData.name || "")
                    color: snipRow.current ? Commons.Color.menu.selectedText : Commons.Color.menu.text
                    elide: Text.ElideRight
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.body
                    font.weight: snipRow.current ? Font.DemiBold : Font.Normal
                  }

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: String(snipRow.modelData.content || "").replace(/[\r\n]+/g, " ")
                    color: Commons.Color.muted
                    elide: Text.ElideRight
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                  }
                }

                Components.Badge {
                  visible: snipRow.keyword.length > 0
                  tone: "accent"
                  mono: true
                  text: snipRow.keyword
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

        WheelScroll { flickable: editorFlick; stepHeight: Style.space(46) }

        ColumnLayout {
          id: editorCol
          width: editorFlick.width
          spacing: Style.space(12)

          Components.SectionCard {
            title: root.editingId ? "Edit Snippet" : "New Snippet"

            Components.EditorField {
              label: "Name"

              Components.FormField {
                id: nameField
                Layout.fillWidth: true
              }
            }

            Components.EditorField {
              label: "Keyword"

              Components.FormField {
                id: keywordField
                Layout.fillWidth: true
                mono: true
                placeholderText: "Optional alias"
              }
            }

            Components.EditorField {
              label: "Tags"

              Components.FormField {
                id: tagsField
                Layout.fillWidth: true
                placeholderText: "Optional, comma separated"
              }
            }

            Components.EditorField {
              label: "Content"

              Rectangle {
                Layout.fillWidth: true
                implicitHeight: Style.space(148)
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, contentArea.activeFocus ? 0.08 : 0.05)
                border.width: 1
                border.color: contentArea.activeFocus ? Util.alpha(Commons.Color.accent, 0.5) : Util.alpha(Commons.Color.menu.text, 0.08)

                ScrollView {
                  anchors.fill: parent
                  anchors.margins: Style.space(4)
                  clip: true

                  TextArea {
                    id: contentArea
                    wrapMode: TextEdit.Wrap
                    color: Commons.Color.menu.text
                    selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
                    selectedTextColor: Commons.Color.menu.text
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.bodySmall
                    background: Item {}
                    onTextChanged: root._previewTick++
                  }
                }
              }

              Flow {
                Layout.fillWidth: true
                spacing: Style.space(6)

                Repeater {
                  model: [
                    { label: "{date}", insert: '{date format="yyyy-MM-dd"}' },
                    { label: "{time}", insert: '{time format="HH:mm"}' },
                    { label: "{clipboard}", insert: "{clipboard}" },
                    { label: "{uuid}", insert: "{uuid}" },
                    { label: "{argument}", insert: '{argument name="value"}' }
                  ]

                  delegate: Components.ActionButton {
                    required property var modelData
                    implicitHeight: Style.space(22)
                    text: modelData.label
                    onClicked: root.insertPlaceholder(modelData.insert)
                  }
                }
              }
            }
          }

          Components.SectionCard {
            title: "Preview"

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: root.previewText || "(empty)"
              color: root.previewText ? Commons.Color.menu.text : Commons.Color.muted
              wrapMode: Text.WrapAnywhere
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.bodySmall
            }
          }

          Components.Notice {
            visible: root.formError.length > 0
            tone: "urgent"
            text: root.formError
          }

          RowLayout {
            Layout.fillWidth: true
            spacing: Style.space(8)

            Components.ActionButton {
              visible: root.editingId.length > 0 && root.confirmDeleteId !== root.editingId
              text: "Delete"
              destructive: true
              onClicked: root.confirmDeleteId = root.editingId
            }

            Components.ActionButton {
              visible: root.editingId.length > 0 && root.confirmDeleteId === root.editingId
              text: "Confirm Delete"
              destructive: true
              onClicked: root.deleteById(root.editingId)
            }

            Components.ActionButton {
              visible: root.editingId.length > 0 && root.confirmDeleteId === root.editingId
              text: "Keep"
              onClicked: root.confirmDeleteId = ""
            }

            Item { Layout.fillWidth: true }

            Components.ActionButton {
              visible: root.confirmDeleteId !== root.editingId || root.editingId.length === 0
              text: "Copy Preview"
              enabled: root.previewText.length > 0
              onClicked: root.copyPreview()
            }

            Components.ActionButton {
              visible: (root.confirmDeleteId !== root.editingId || root.editingId.length === 0)
                && (root.editingId.length > 0 || nameField.text.length > 0 || keywordField.text.length > 0 || tagsField.text.length > 0 || contentArea.text.length > 0)
              text: "Cancel"
              onClicked: root.cancelEdit()
            }

            Components.ActionButton {
              visible: root.confirmDeleteId !== root.editingId || root.editingId.length === 0
              text: root.editingId.length > 0 ? "Save Changes" : "Save Snippet"
              primary: true
              onClicked: root.saveCurrent()
            }
          }
        }
      }
    }
  }
}
