import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

// A list of short strings (app ids, window classes) as removable chips, with
// one field to add another.
ColumnLayout {
  id: root

  property var tokens: []
  property string placeholder: ""
  signal addRequested(string value)
  signal removeRequested(string value)

  function clearInput() {
    input.text = ""
  }

  function submit() {
    var value = input.text.trim()
    if (value.length > 0) root.addRequested(value)
  }

  Layout.fillWidth: true
  spacing: Style.space(8)

  Flow {
    Layout.fillWidth: true
    spacing: Style.space(6)
    visible: root.tokens.length > 0

    Repeater {
      model: root.tokens

      Rectangle {
        id: chip
        required property string modelData
        width: chipRow.implicitWidth + Style.space(12)
        height: Style.space(24)
        radius: Style.cornerRadius
        color: Util.alpha(Commons.Color.menu.text, 0.08)

        Row {
          id: chipRow
          anchors.centerIn: parent
          spacing: Style.space(2)

          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: chip.modelData
            color: Commons.Color.menu.text
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
          }

          IconButton {
            anchors.verticalCenter: parent.verticalCenter
            implicitWidth: Style.space(18)
            implicitHeight: Style.space(18)
            glyph: "×"
            glyphSize: Style.font.bodySmall
            onClicked: root.removeRequested(chip.modelData)
          }
        }
      }
    }
  }

  RowLayout {
    Layout.fillWidth: true
    spacing: Style.space(8)

    FormField {
      id: input
      Layout.fillWidth: true
      mono: true
      placeholderText: root.placeholder
      onAccepted: root.submit()
    }

    ActionButton {
      text: "Add"
      enabled: input.text.trim().length > 0
      onClicked: root.submit()
    }
  }
}
