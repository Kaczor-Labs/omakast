import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

// One feature in a list: icon, name, what it does and its switch. A feature
// with options unfolds them on click, so the list stays short by default.
Item {
  id: root

  property string icon: ""
  property string title: ""
  property string subtitle: ""
  property bool checked: true
  property bool expanded: false
  signal toggled(bool enabled)

  default property alias content: bodyCol.data

  readonly property bool isSettingRow: true
  readonly property bool hasBody: bodyCol.children.length > 0
  readonly property bool open: root.hasBody && root.expanded
  readonly property bool lastInGroup: !root.parent || root.y + root.height >= root.parent.height - 0.5

  Layout.fillWidth: true
  implicitWidth: Style.space(480)
  implicitHeight: header.height + (root.open ? bodyCol.implicitHeight + Style.space(12) : 0)

  Rectangle {
    visible: root.y > 0.5
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    height: 1
    color: Util.alpha(Commons.Color.menu.text, 0.08)
  }

  Item {
    id: header
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    height: Style.space(54)

    MouseArea {
      id: headerMouse
      anchors.fill: parent
      enabled: root.hasBody
      hoverEnabled: true
      cursorShape: root.hasBody ? Qt.PointingHandCursor : Qt.ArrowCursor
      onClicked: root.expanded = !root.expanded
    }

    RowLayout {
      anchors.fill: parent
      spacing: Style.space(12)

      Rectangle {
        Layout.preferredWidth: Style.space(28)
        Layout.preferredHeight: Style.space(28)
        Layout.alignment: Qt.AlignVCenter
        radius: Math.min(Style.cornerRadius, Style.space(7))
        color: Util.alpha(root.checked ? Commons.Color.menu.selectedText : Commons.Color.menu.text, root.checked ? 0.16 : 0.07)

        Text {
          anchors.centerIn: parent
          textFormat: Text.PlainText
          text: root.icon
          color: root.checked ? Commons.Color.menu.selectedText : Commons.Color.muted
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.title
        }
      }

      ColumnLayout {
        Layout.fillWidth: true
        Layout.alignment: Qt.AlignVCenter
        spacing: Style.space(2)
        opacity: root.checked ? 1.0 : 0.6

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: root.title
          color: Commons.Color.menu.text
          elide: Text.ElideRight
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.body
          font.weight: Font.DemiBold
        }

        Text {
          Layout.fillWidth: true
          visible: root.subtitle.length > 0
          textFormat: Text.PlainText
          text: root.subtitle
          color: Commons.Color.muted
          elide: Text.ElideRight
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.bodySmall
        }
      }

      Text {
        visible: root.hasBody
        Layout.alignment: Qt.AlignVCenter
        textFormat: Text.PlainText
        text: root.open ? "" : ""
        color: headerMouse.containsMouse ? Commons.Color.menu.text : Commons.Color.muted
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.body
      }

      ToggleSwitch {
        Layout.alignment: Qt.AlignVCenter
        checked: root.checked
        onToggled: function(nextChecked) { root.toggled(nextChecked) }
      }
    }
  }

  // The options of an open feature sit on their own inset surface.
  Rectangle {
    visible: root.open
    anchors.left: bodyCol.left
    anchors.right: parent.right
    anchors.top: header.bottom
    anchors.bottom: parent.bottom
    anchors.leftMargin: -Style.space(10)
    anchors.rightMargin: -Style.space(6)
    anchors.bottomMargin: Style.space(10)
    radius: Style.cornerRadius
    color: Util.alpha(Commons.Color.menu.text, 0.03)
  }

  ColumnLayout {
    id: bodyCol
    visible: root.open
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: header.bottom
    anchors.leftMargin: Style.space(40)
    spacing: 0
    opacity: root.checked ? 1.0 : 0.5
  }

  // Strengthens the hairline of the row below, so two open features stay apart.
  Rectangle {
    visible: root.open && !root.lastInGroup
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.bottom
    height: 1
    color: Util.alpha(Commons.Color.menu.text, 0.10)
  }
}
