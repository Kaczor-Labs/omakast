import QtQuick
import qs.Commons
import qs.Commons as Commons

// A borderless glyph button for row actions (edit, delete, reset).
Rectangle {
  id: root

  property string glyph: ""
  property string tooltip: ""
  property color tint: Commons.Color.muted
  property int glyphSize: Style.font.body
  signal clicked()

  implicitWidth: Style.space(26)
  implicitHeight: Style.space(26)
  radius: Style.cornerRadius
  opacity: root.enabled ? 1.0 : 0.4
  color: mouse.containsMouse && root.enabled ? Util.alpha(Commons.Color.menu.text, 0.10) : "transparent"

  Text {
    anchors.centerIn: parent
    textFormat: Text.PlainText
    text: root.glyph
    color: root.tint
    font.family: Style.font.menuFamily
    font.pixelSize: root.glyphSize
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

  // Built on hover only, so a long list holds no idle tooltips.
  Loader {
    active: mouse.containsMouse && root.tooltip.length > 0
    sourceComponent: Tip {
      text: root.tooltip
      visible: true
    }
  }
}
