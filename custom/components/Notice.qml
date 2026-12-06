import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

// A warning or error strip above a page. Buttons go in the default slot,
// longer detail in `body`.
Rectangle {
  id: root

  // "warning" or "urgent"
  property string tone: "warning"
  property string title: ""
  property string text: ""
  default property alias actions: actionSlot.data
  property alias body: bodySlot.data

  readonly property color tint: root.tone === "urgent" ? Commons.Color.urgent : Commons.Color.warning

  Layout.fillWidth: true
  implicitHeight: noticeRow.implicitHeight + Style.space(20)
  radius: Style.cornerRadius
  color: Util.alpha(root.tint, 0.10)
  border.width: 1
  border.color: Util.alpha(root.tint, 0.28)

  RowLayout {
    id: noticeRow
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    anchors.leftMargin: Style.space(14)
    anchors.rightMargin: Style.space(14)
    spacing: Style.space(12)

    ColumnLayout {
      Layout.fillWidth: true
      Layout.minimumWidth: 0
      spacing: Style.space(3)

      Text {
        Layout.fillWidth: true
        visible: root.title.length > 0
        textFormat: Text.PlainText
        text: root.title
        color: root.tint
        wrapMode: Text.WordWrap
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.body
        font.weight: Font.DemiBold
      }

      Text {
        Layout.fillWidth: true
        visible: root.text.length > 0
        textFormat: Text.PlainText
        text: root.text
        color: Commons.Color.menu.text
        wrapMode: Text.Wrap
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.bodySmall
      }

      ColumnLayout {
        id: bodySlot
        visible: children.length > 0
        Layout.fillWidth: true
        Layout.topMargin: Style.space(3)
        spacing: Style.space(6)
      }
    }

    Row {
      id: actionSlot
      visible: children.length > 0
      Layout.alignment: Qt.AlignVCenter
      spacing: Style.space(8)
    }
  }
}
