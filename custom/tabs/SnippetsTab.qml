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
    var _ = root._syncTick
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
    function onRevisionChanged() { root._syncTick++ }
    function onSnippetsChanged() { root._syncTick++ }
  }

  ColumnLayout {
    anchors.fill: parent
    anchors.margins: Style.space(20)
    spacing: Style.space(12)

    Rectangle {
      visible: root.snippetsDisabled
      Layout.fillWidth: true
      implicitHeight: disabledRow.implicitHeight + Style.space(16)
      Layout.preferredHeight: implicitHeight
      radius: Style.cornerRadius
      color: Util.alpha(Commons.Color.warning, 0.12)
      border.width: 1
      border.color: Util.alpha(Commons.Color.warning, 0.50)

      RowLayout {
        id: disabledRow
        anchors.fill: parent
        anchors.margins: Style.space(8)
        spacing: Style.space(12)

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: "Snippets module is disabled in Features."
          color: Commons.Color.warning
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.bodySmall
          font.weight: Font.DemiBold
        }

        Components.ActionButton {
          text: "Enable Snippets"
          onClicked: root.enableSnippets()
        }
      }
    }

    RowLayout {
      Layout.fillWidth: true
      Layout.fillHeight: true
      spacing: Style.space(16)

      // Left master list
      Rectangle {
        Layout.preferredWidth: Style.space(270)
        Layout.minimumWidth: Style.space(240)
        Layout.fillHeight: true
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.menu.text, 0.03)
        border.width: 1
        border.color: Util.alpha(Commons.Color.menu.text, 0.09)

        ColumnLayout {
          anchors.fill: parent
          anchors.margins: Style.space(10)
          spacing: Style.space(8)

          RowLayout {
            Layout.fillWidth: true
            spacing: Style.space(6)

            Rectangle {
              Layout.fillWidth: true
              Layout.minimumWidth: Style.space(100)
              implicitHeight: Style.space(32)
              Layout.preferredHeight: Style.space(32)
              radius: Style.cornerRadius
              color: Util.alpha(Commons.Color.menu.text, 0.05)
              border.width: 1
              border.color: searchField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

              TextInput {
                id: searchField
                anchors.fill: parent
                anchors.leftMargin: Style.space(10)
                anchors.rightMargin: Style.space(10)
                verticalAlignment: TextInput.AlignVCenter
                color: Commons.Color.menu.text
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                clip: true
                onTextChanged: root.searchQuery = text

                Text {
                  anchors.fill: parent
                  verticalAlignment: Text.AlignVCenter
                  visible: !searchField.text
                  textFormat: Text.PlainText
                  text: "Filter snippets\u2026"
                  color: Commons.Color.muted
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.bodySmall
                }
              }
            }

            Components.ActionButton {
              text: "+ New"
              onClicked: root.openNew()
            }
          }

          ListView {
            id: snipList
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            spacing: Style.space(4)
            boundsBehavior: Flickable.StopAtBounds
            model: root.filteredSnippets

            WheelScroll { flickable: snipList; stepHeight: Style.space(44) }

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
              width: snipList.width
              height: Style.space(50)
              radius: Style.cornerRadius
              color: snipRow.current
                ? Commons.Color.menu.selectedBackground
                : (snipMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.06) : "transparent")
              border.width: snipRow.current ? 1 : 0
              border.color: Commons.Color.menu.selectedText

              RowLayout {
                anchors.fill: parent
                anchors.leftMargin: Style.space(10)
                anchors.rightMargin: Style.space(10)
                spacing: Style.space(8)

                ColumnLayout {
                  Layout.fillWidth: true
                  spacing: Style.space(2)

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: String(snipRow.modelData.name || "")
                    color: snipRow.current ? Commons.Color.menu.selectedText : Commons.Color.menu.text
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.bodySmall
                    font.weight: Font.DemiBold
                    elide: Text.ElideRight
                  }

                  Text {
                    Layout.fillWidth: true
                    textFormat: Text.PlainText
                    text: String(snipRow.modelData.content || "").replace(/[\r\n]+/g, " ")
                    color: Commons.Color.muted
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                  }
                }

                Rectangle {
                  visible: String(snipRow.modelData.keyword || "").length > 0
                  implicitWidth: kwLabel.implicitWidth + Style.space(10)
                  implicitHeight: Style.space(20)
                  Layout.preferredWidth: implicitWidth
                  Layout.minimumWidth: implicitWidth
                  Layout.preferredHeight: implicitHeight
                  radius: Style.space(4)
                  color: Util.alpha(Commons.Color.menu.text, 0.08)

                  Text {
                    id: kwLabel
                    anchors.centerIn: parent
                    textFormat: Text.PlainText
                    text: String(snipRow.modelData.keyword || "")
                    color: Commons.Color.muted
                    font.family: Style.font.menuFamily
                    font.pixelSize: Style.font.caption
                  }
                }
              }

              MouseArea {
                id: snipMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.loadSnippet(snipRow.modelData)
              }
            }
          }
        }
      }

      // Right detail editor
      Flickable {
        id: editorFlick
        Layout.fillWidth: true
        Layout.fillHeight: true
        contentWidth: width
        contentHeight: editorCol.implicitHeight + Style.space(12)
        boundsBehavior: Flickable.StopAtBounds
        clip: true

        WheelScroll { flickable: editorFlick; stepHeight: Style.space(44) }

        ColumnLayout {
          id: editorCol
          width: editorFlick.width
          spacing: Style.space(12)

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: root.editingId ? "Edit Snippet" : "New Snippet"
            color: Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.subtitle
            font.bold: true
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
                text: "Name"
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
              }

              Rectangle {
                Layout.fillWidth: true
                implicitHeight: Style.space(34)
                Layout.preferredHeight: Style.space(34)
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, 0.05)
                border.width: 1
                border.color: nameField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

                TextInput {
                  id: nameField
                  anchors.fill: parent
                  anchors.leftMargin: Style.space(10)
                  anchors.rightMargin: Style.space(10)
                  verticalAlignment: TextInput.AlignVCenter
                  color: Commons.Color.menu.text
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.bodySmall
                  clip: true
                }
              }
            }

            ColumnLayout {
              Layout.preferredWidth: Style.space(150)
              Layout.minimumWidth: Style.space(130)
              spacing: Style.space(4)

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: "Keyword / Alias"
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
              }

              Rectangle {
                Layout.fillWidth: true
                implicitHeight: Style.space(34)
                Layout.preferredHeight: Style.space(34)
                radius: Style.cornerRadius
                color: Util.alpha(Commons.Color.menu.text, 0.05)
                border.width: 1
                border.color: keywordField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

                TextInput {
                  id: keywordField
                  anchors.fill: parent
                  anchors.leftMargin: Style.space(10)
                  anchors.rightMargin: Style.space(10)
                  verticalAlignment: TextInput.AlignVCenter
                  color: Commons.Color.menu.text
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.bodySmall
                  clip: true
                }
              }
            }
          }

          ColumnLayout {
            Layout.fillWidth: true
            spacing: Style.space(4)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Tags (comma separated)"
              color: Commons.Color.muted
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
            }

            Rectangle {
              Layout.fillWidth: true
              implicitHeight: Style.space(32)
              Layout.preferredHeight: Style.space(32)
              radius: Style.cornerRadius
              color: Util.alpha(Commons.Color.menu.text, 0.05)
              border.width: 1
              border.color: tagsField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

              TextInput {
                id: tagsField
                anchors.fill: parent
                anchors.leftMargin: Style.space(10)
                anchors.rightMargin: Style.space(10)
                verticalAlignment: TextInput.AlignVCenter
                color: Commons.Color.menu.text
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
                clip: true
              }
            }
          }

          ColumnLayout {
            Layout.fillWidth: true
            spacing: Style.space(6)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: "Content"
              color: Commons.Color.muted
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
            }

            Rectangle {
              Layout.fillWidth: true
              implicitHeight: Style.space(148)
              Layout.preferredHeight: Style.space(148)
              radius: Style.cornerRadius
              color: Util.alpha(Commons.Color.menu.text, 0.05)
              border.width: 1
              border.color: contentArea.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

              ScrollView {
                anchors.fill: parent
                anchors.margins: Style.space(6)
                clip: true

                TextArea {
                  id: contentArea
                  wrapMode: TextEdit.Wrap
                  color: Commons.Color.menu.text
                  font.family: Style.font.menuFamily
                  font.pixelSize: Style.font.bodySmall
                  background: Item {}
                  onTextChanged: root._syncTick++
                }
              }
            }

            Flow {
              id: placeholderChips
              Layout.fillWidth: true
              Layout.preferredHeight: implicitHeight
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
                  text: modelData.label
                  onClicked: root.insertPlaceholder(modelData.insert)
                }
              }
            }
          }

          Rectangle {
            Layout.fillWidth: true
            implicitHeight: Math.max(Style.space(64), previewBody.implicitHeight + Style.space(22))
            Layout.preferredHeight: implicitHeight
            radius: Style.cornerRadius
            color: Util.alpha(Commons.Color.menu.text, 0.03)
            border.width: 1
            border.color: Util.alpha(Commons.Color.menu.text, 0.08)

            ColumnLayout {
              id: previewBody
              anchors.fill: parent
              anchors.margins: Style.space(10)
              spacing: Style.space(4)

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: "Preview"
                color: Commons.Color.muted
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.caption
                font.bold: true
              }

              Text {
                Layout.fillWidth: true
                textFormat: Text.PlainText
                text: root.previewText || "(empty)"
                color: Commons.Color.menu.text
                wrapMode: Text.WrapAnywhere
                font.family: Style.font.menuFamily
                font.pixelSize: Style.font.bodySmall
              }
            }
          }

          Text {
            visible: root.formError.length > 0
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: root.formError
            color: Commons.Color.urgent
            wrapMode: Text.WordWrap
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.caption
          }

          RowLayout {
            Layout.fillWidth: true
            spacing: Style.space(8)

            Components.ActionButton {
              text: "Save Snippet"
              onClicked: root.saveCurrent()
            }

            Components.ActionButton {
              text: "Copy Preview"
              enabled: root.previewText.length > 0
              onClicked: root.copyPreview()
            }

            Item { Layout.fillWidth: true }

            Components.ActionButton {
              visible: root.editingId.length > 0 && root.confirmDeleteId !== root.editingId
              text: "Delete"
              onClicked: root.confirmDeleteId = root.editingId
            }

            Components.ActionButton {
              visible: root.editingId.length > 0 && root.confirmDeleteId === root.editingId
              text: "Confirm Delete"
              onClicked: root.deleteById(root.editingId)
            }
          }
        }
      }
    }
  }
}
