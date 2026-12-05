import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  property string title: ""
  property string subtitle: ""
  default property alias control: controlSlot.data

  Layout.fillWidth: true
  implicitWidth: Style.space(480)
  implicitHeight: Math.max(leftCol.implicitHeight, controlSlot.implicitHeight) + Style.space(12)

  RowLayout {
    anchors.fill: parent
    anchors.topMargin: Style.space(6)
    anchors.bottomMargin: Style.space(6)
    spacing: Style.space(16)

    ColumnLayout {
      id: leftCol
      Layout.fillWidth: true
      Layout.alignment: Qt.AlignVCenter
      spacing: Style.space(2)

      Text {
        Layout.fillWidth: true
        textFormat: Text.PlainText
        text: root.title
        color: Commons.Color.menu.text
        wrapMode: Text.WordWrap
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.body
        font.weight: Font.Medium
      }

      Text {
        Layout.fillWidth: true
        visible: root.subtitle.length > 0
        textFormat: Text.PlainText
        text: root.subtitle
        color: Commons.Color.muted
        wrapMode: Text.WordWrap
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.bodySmall
      }
    }

    Row {
      id: controlSlot
      Layout.alignment: Qt.AlignRight | Qt.AlignVCenter
      spacing: Style.space(8)
    }
  }
}
