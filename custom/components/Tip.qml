import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons

ToolTip {
  id: root

  delay: 350
  padding: Style.space(6)

  contentItem: Text {
    textFormat: Text.PlainText
    text: root.text
    color: Commons.Color.tooltip.text
    font.family: Style.font.menuFamily
    font.pixelSize: Style.font.caption
  }

  background: Rectangle {
    radius: Style.cornerRadius
    color: Commons.Color.tooltip.background
    border.width: 1
    border.color: Util.alpha(Commons.Color.tooltip.border, 0.3)
  }
}
