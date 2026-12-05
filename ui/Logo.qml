import QtQuick
import qs.Commons as Commons

// [omakast-seam] Theme-tinted Omarchy glyph replacing the fixed-color Typecraft SVG.
Item {
  id: logo

  property real size: 0
  property color color: Commons.Color.menu.selectedText

  width: size
  height: size

  Text {
    anchors.centerIn: parent
    textFormat: Text.PlainText
    text: "\ue900"
    font.family: "omarchy"
    font.pixelSize: Math.max(10, Math.round(logo.size * 0.85))
    color: logo.color
  }
}
