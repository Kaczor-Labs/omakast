import QtQuick
import qs.Commons
import qs.Commons as Commons

Rectangle {
  id: root

  property string text: ""
  // "neutral", "accent" or "warning"
  property string tone: "neutral"
  property bool mono: false

  readonly property color tint: root.tone === "accent"
    ? Commons.Color.menu.selectedText
    : (root.tone === "warning" ? Commons.Color.warning : Commons.Color.menu.text)

  implicitWidth: label.implicitWidth + Style.space(10)
  implicitHeight: Style.space(18)
  radius: Math.min(Style.cornerRadius, Style.space(5))
  color: Util.alpha(root.tint, root.tone === "neutral" ? 0.08 : 0.15)

  Text {
    id: label
    anchors.centerIn: parent
    textFormat: Text.PlainText
    text: root.text
    color: root.tone === "neutral" ? Commons.Color.muted : root.tint
    font.family: root.mono ? Style.font.family : Style.font.menuFamily
    font.pixelSize: Style.font.caption
    font.weight: root.tone === "neutral" ? Font.Normal : Font.Medium
  }
}
