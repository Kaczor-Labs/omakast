import QtQuick
import qs.Commons
import qs.Commons as Commons

Rectangle {
  id: root

  property string text: ""
  property bool primary: false
  property bool destructive: false
  signal clicked()

  readonly property color tint: root.destructive
    ? Commons.Color.urgent
    : (root.primary ? Commons.Color.menu.selectedText : Commons.Color.menu.text)
  readonly property real baseAlpha: (root.primary || root.destructive) ? 0.16 : 0.11

  implicitWidth: Math.max(Style.space(52), label.implicitWidth + Style.space(22))
  implicitHeight: Style.space(28)
  radius: Style.cornerRadius
  // Disabled dims the fill and the label separately, so the label stays readable.
  color: root.enabled
    ? Util.alpha(root.tint, root.baseAlpha + (mouse.pressed ? 0.10 : (mouse.containsMouse ? 0.05 : 0)))
    : Util.alpha(root.tint, 0.06)

  Behavior on color { ColorAnimation { duration: Style.duration(100) } }

  Text {
    id: label
    anchors.centerIn: parent
    textFormat: Text.PlainText
    text: root.text
    color: root.tint
    opacity: root.enabled ? 1.0 : 0.5
    font.family: Style.font.menuFamily
    font.pixelSize: Style.font.bodySmall
    font.weight: Font.Medium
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
