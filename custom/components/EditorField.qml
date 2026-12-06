import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

// One editor row: a fixed label column on the left, the field on the right.
Item {
  id: root

  property string label: ""
  property int labelWidth: Style.space(92)
  default property alias content: contentCol.data

  readonly property bool isSettingRow: true

  Layout.fillWidth: true
  implicitWidth: Style.space(420)
  implicitHeight: Math.max(Style.space(46), contentCol.implicitHeight + Style.space(16))

  Rectangle {
    visible: root.y > 0.5
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    height: 1
    color: Util.alpha(Commons.Color.menu.text, 0.08)
  }

  Text {
    anchors.left: parent.left
    anchors.top: parent.top
    anchors.topMargin: Style.space(8)
    width: root.labelWidth
    height: Style.space(30)
    verticalAlignment: Text.AlignVCenter
    textFormat: Text.PlainText
    text: root.label
    color: Commons.Color.menu.text
    elide: Text.ElideRight
    font.family: Style.font.menuFamily
    font.pixelSize: Style.font.body
  }

  ColumnLayout {
    id: contentCol
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.leftMargin: root.labelWidth + Style.space(12)
    anchors.topMargin: Style.space(8)
    spacing: Style.space(8)
  }
}
