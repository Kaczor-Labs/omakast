import QtQuick
import qs.Commons
import qs.Commons as Commons

// One pill holding a value between a minus and a plus.
Rectangle {
  id: root

  property string text: ""
  property bool canDecrement: true
  property bool canIncrement: true
  property int valueWidth: Style.space(54)
  signal decrement()
  signal increment()

  implicitWidth: row.implicitWidth
  implicitHeight: Style.space(28)
  radius: Style.cornerRadius
  color: Util.alpha(Commons.Color.menu.text, 0.06)
  opacity: root.enabled ? 1.0 : 0.4

  Row {
    id: row
    anchors.centerIn: parent

    IconButton {
      anchors.verticalCenter: parent.verticalCenter
      implicitWidth: Style.space(28)
      implicitHeight: root.implicitHeight
      glyph: "−"
      tint: Commons.Color.menu.text
      enabled: root.canDecrement
      onClicked: root.decrement()
    }

    Text {
      anchors.verticalCenter: parent.verticalCenter
      width: root.valueWidth
      horizontalAlignment: Text.AlignHCenter
      textFormat: Text.PlainText
      text: root.text
      color: Commons.Color.menu.text
      font.family: Style.font.menuFamily
      font.pixelSize: Style.font.bodySmall
      font.weight: Font.Medium
    }

    IconButton {
      anchors.verticalCenter: parent.verticalCenter
      implicitWidth: Style.space(28)
      implicitHeight: root.implicitHeight
      glyph: "+"
      tint: Commons.Color.menu.text
      enabled: root.canIncrement
      onClicked: root.increment()
    }
  }
}
