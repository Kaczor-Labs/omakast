import QtQuick
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  property bool checked: false
  signal toggled(bool nextChecked)

  readonly property int trackWidth: Math.max(36, Style.space(38))
  readonly property int trackHeight: Math.max(20, Style.space(22))
  readonly property int knobPadding: Math.max(2, Style.space(3))
  readonly property int knobSize: Math.max(8, trackHeight - knobPadding * 2)
  readonly property bool rounded: Style.cornerRadius > 0

  implicitWidth: trackWidth
  implicitHeight: trackHeight
  opacity: root.enabled ? 1.0 : 0.45
  activeFocusOnTab: root.enabled

  Keys.onSpacePressed: function(event) {
    if (!root.enabled) return
    root.toggled(!root.checked)
    event.accepted = true
  }
  Keys.onReturnPressed: function(event) {
    if (!root.enabled) return
    root.toggled(!root.checked)
    event.accepted = true
  }

  Rectangle {
    id: track
    anchors.fill: parent
    radius: root.rounded ? height / 2 : 0
    color: root.checked
      ? Commons.Color.menu.selectedText
      : Util.alpha(Commons.Color.menu.text, mouse.containsMouse ? 0.18 : 0.12)
    border.width: 1
    border.color: root.checked
      ? Commons.Color.menu.selectedText
      : (root.activeFocus
          ? Commons.Color.menu.selectedText
          : Util.alpha(Commons.Color.menu.text, mouse.containsMouse ? 0.36 : 0.24))

    Behavior on color { ColorAnimation { duration: Style.duration(120) } }
    Behavior on border.color { ColorAnimation { duration: Style.duration(120) } }

    Rectangle {
      id: knob
      width: root.knobSize
      height: root.knobSize
      radius: root.rounded ? height / 2 : 0
      y: Math.round((track.height - height) / 2)
      x: root.checked
        ? track.width - width - root.knobPadding
        : root.knobPadding
      color: root.checked
        ? Commons.Color.menu.background
        : Util.alpha(Commons.Color.menu.text, 0.85)

      Behavior on x { NumberAnimation { duration: Style.duration(120); easing.type: Easing.OutCubic } }
      Behavior on color { ColorAnimation { duration: Style.duration(120) } }
    }
  }

  MouseArea {
    id: mouse
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: root.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
    onClicked: {
      if (!root.enabled) return
      root.forceActiveFocus()
      root.toggled(!root.checked)
    }
  }
}
