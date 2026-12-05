import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

Rectangle {
  id: root

  property string title: ""
  property string subtitle: ""
  property bool showMasterToggle: false
  property bool masterChecked: true
  signal masterToggled(bool enabled)

  property alias headerExtra: extraSlot.data
  default property alias content: bodyCol.data

  readonly property bool hasHeader: root.title.length > 0 || root.subtitle.length > 0 || root.showMasterToggle || extraSlot.children.length > 0
  readonly property bool hasBody: bodyCol.children.length > 0

  Layout.fillWidth: true
  implicitWidth: Style.space(520)
  implicitHeight: cardCol.implicitHeight + Style.space(28)
  radius: Style.cornerRadius
  color: Util.alpha(Commons.Color.menu.text, 0.03)
  border.width: 1
  border.color: Util.alpha(Commons.Color.menu.text, 0.12)

  ColumnLayout {
    id: cardCol
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.margins: Style.space(14)
    spacing: Style.space(10)

    RowLayout {
      id: headerRow
      visible: root.hasHeader
      Layout.fillWidth: true
      spacing: Style.space(12)

      ColumnLayout {
        Layout.fillWidth: true
        Layout.alignment: Qt.AlignVCenter
        spacing: Style.space(2)

        Text {
          Layout.fillWidth: true
          visible: root.title.length > 0
          textFormat: Text.PlainText
          text: root.title
          color: Commons.Color.menu.text
          wrapMode: Text.WordWrap
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.title
          font.bold: true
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
        id: extraSlot
        Layout.alignment: Qt.AlignRight | Qt.AlignVCenter
        spacing: Style.space(8)
      }

      ToggleSwitch {
        visible: root.showMasterToggle
        Layout.alignment: Qt.AlignRight | Qt.AlignVCenter
        checked: root.masterChecked
        onToggled: function(nextChecked) { root.masterToggled(nextChecked) }
      }
    }

    Rectangle {
      visible: root.hasHeader && root.hasBody
      Layout.fillWidth: true
      Layout.preferredHeight: 1
      color: Util.alpha(Commons.Color.menu.text, 0.08)
    }

    ColumnLayout {
      id: bodyCol
      visible: root.hasBody
      Layout.fillWidth: true
      spacing: Style.space(4)
      opacity: (!root.showMasterToggle || root.masterChecked) ? 1.0 : 0.65

      Behavior on opacity { NumberAnimation { duration: Style.duration(120) } }
    }
  }
}
