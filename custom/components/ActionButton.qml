import QtQuick
import qs.Commons
import qs.Commons as Commons

Rectangle {
  id: root

  property string text: ""
  property bool primary: false
  property bool destructive: false
  signal clicked()

  implicitWidth: Math.max(Style.space(56), label.implicitWidth + Style.space(22))
  implicitHeight: Math.max(Style.space(30), label.implicitHeight + Style.space(12))
  radius: Style.cornerRadius
  opacity: root.enabled ? 1.0 : 0.45

  color: {
    if (root.destructive) return Util.alpha(Commons.Color.urgent, mouse.pressed ? 0.34 : (mouse.containsMouse ? 0.24 : 0.14))
    if (root.primary) return Util.alpha(Commons.Color.menu.selectedText, mouse.pressed ? 0.30 : (mouse.containsMouse ? 0.22 : 0.14))
    return Util.alpha(Commons.Color.menu.text, mouse.pressed ? 0.14 : (mouse.containsMouse ? 0.10 : 0.05))
  }

  border.width: 1
  border.color: {
    if (root.destructive) return Util.alpha(Commons.Color.urgent, mouse.containsMouse ? 0.80 : 0.50)
    if (root.primary) return Util.alpha(Commons.Color.menu.selectedText, mouse.containsMouse ? 0.80 : 0.45)
    return Util.alpha(Commons.Color.menu.text, mouse.containsMouse ? 0.30 : 0.16)
  }

  Behavior on color { ColorAnimation { duration: Style.duration(100) } }
  Behavior on border.color { ColorAnimation { duration: Style.duration(100) } }

  Text {
    id: label
    anchors.centerIn: parent
    textFormat: Text.PlainText
    text: root.text
    color: root.destructive
      ? Commons.Color.urgent
      : (root.primary ? Commons.Color.menu.selectedText : Commons.Color.menu.text)
    font.family: Style.font.menuFamily
    font.pixelSize: Style.font.bodySmall
    font.weight: root.primary || root.destructive ? Font.DemiBold : Font.Medium
  }

  MouseArea {
    id: mouse
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: root.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
    onClicked: {
      if (!root.enabled) return
      root.forceActiveFocus()
      root.clicked()
    }
  }
}
