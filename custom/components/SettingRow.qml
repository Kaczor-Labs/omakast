import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

// One form row: title and subtitle on the left, a compact control on the
// right. `value` shows read-only text there, `extra` adds full-width content
// below. Every row but the first in its group draws a hairline above itself.
Item {
  id: root

  property string title: ""
  property string subtitle: ""
  property string value: ""
  property color valueColor: Commons.Color.muted
  property int subtitleLines: 3
  property bool monoSubtitle: false
  default property alias control: controlSlot.data
  property alias extra: extraSlot.data

  readonly property bool isSettingRow: true

  Layout.fillWidth: true
  implicitWidth: Style.space(480)
  implicitHeight: Math.max(Style.space(46), rowCol.implicitHeight + Style.space(18))

  Rectangle {
    visible: root.y > 0.5
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    height: 1
    color: Util.alpha(Commons.Color.menu.text, 0.08)
  }

  ColumnLayout {
    id: rowCol
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    spacing: 0

    RowLayout {
      Layout.fillWidth: true
      spacing: 0

      ColumnLayout {
        Layout.fillWidth: true
        Layout.minimumWidth: Style.space(120)
        Layout.alignment: Qt.AlignVCenter
        spacing: Style.space(2)

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: root.title
          color: Commons.Color.menu.text
          elide: Text.ElideRight
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.body
        }

        Text {
          Layout.fillWidth: true
          visible: root.subtitle.length > 0
          textFormat: Text.PlainText
          text: root.subtitle
          color: Commons.Color.muted
          wrapMode: root.monoSubtitle ? Text.WrapAnywhere : Text.WordWrap
          maximumLineCount: root.subtitleLines
          elide: Text.ElideRight
          font.family: root.monoSubtitle ? Style.font.family : Style.font.menuFamily
          font.pixelSize: Style.font.bodySmall
        }
      }

      Text {
        visible: root.value.length > 0
        Layout.leftMargin: Style.space(16)
        Layout.alignment: Qt.AlignRight | Qt.AlignVCenter
        Layout.maximumWidth: Style.space(320)
        textFormat: Text.PlainText
        text: root.value
        color: root.valueColor
        elide: Text.ElideRight
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.bodySmall
      }

      Row {
        id: controlSlot
        // Margins, not `visible`: a hidden slot hides its children and could never grow back.
        Layout.leftMargin: implicitWidth > 0 ? Style.space(16) : 0
        Layout.alignment: Qt.AlignRight | Qt.AlignVCenter
        spacing: Style.space(8)
      }
    }

    ColumnLayout {
      id: extraSlot
      Layout.topMargin: implicitHeight > 0 ? Style.space(10) : 0
      Layout.fillWidth: true
      spacing: Style.space(8)
    }
  }
}
