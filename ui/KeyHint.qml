import QtQuick
import qs.Commons
import qs.Commons as Commons

Row {
  id: hint

  property string keys: ""
  property color color: Commons.Color.menu.text
  property string fontFamily: Style.font.menuFamily
  property int pixelSize: Style.font.caption
  property real zoom: 1
  // Transparent with a 1px outline instead of the filled cap.
  property bool outlined: false

  function px(v) { return Math.round(Style.space(v) * hint.zoom) }
  // Square themes (Style.cornerRadius 0) stay square.
  function r(maxPx) { return Style.cornerRadius > 0 ? Math.min(hint.px(maxPx), Style.cornerRadius) : 0 }

  spacing: Math.max(2, hint.px(3))

  Repeater {
    model: hint.keys ? hint.keys.split(" ") : []

    Rectangle {
      required property string modelData
      height: Math.max(hint.px(18), label.implicitHeight + hint.px(4))
      width: Math.max(height, label.implicitWidth + hint.px(10))
      radius: hint.r(6)
      color: hint.outlined ? "transparent" : Util.alpha(hint.color, 0.10)
      border.width: hint.outlined ? 1 : 0
      border.color: Util.alpha(hint.color, 0.20)

      Text {
        id: label
        anchors.centerIn: parent
        // The return glyph sits high in most fonts.
        anchors.verticalCenterOffset: parent.modelData === "↵" ? 1 : 0
        textFormat: Text.PlainText
        text: parent.modelData
        color: hint.color
        opacity: 0.75
        font.family: hint.fontFamily
        font.pixelSize: Math.round(hint.pixelSize * hint.zoom)
      }
    }
  }
}
