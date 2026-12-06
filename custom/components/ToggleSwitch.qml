import QtQuick
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  property bool checked: false
  signal toggled(bool nextChecked)

  readonly property int trackWidth: Math.max(34, Style.space(34))
  readonly property int trackHeight: Math.max(20, Style.space(20))
  readonly property int knobPadding: Math.max(3, Style.space(3))
  readonly property int knobSize: Math.max(8, trackHeight - knobPadding * 2)

  implicitWidth: trackWidth
  implicitHeight: trackHeight
  opacity: root.enabled ? 1.0 : 0.4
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
    // Always a pill, on square themes too: ON is a lit knob on the right in a
    // tinted track, OFF a muted knob on the left in a dark one.
    radius: height / 2
    color: root.checked
      ? Util.alpha(Commons.Color.accent, mouse.containsMouse ? 0.48 : 0.40)
      : Util.alpha(Commons.Color.menu.text, mouse.containsMouse ? 0.12 : 0.07)
    border.width: 1
    border.color: root.activeFocus
      ? Commons.Color.accent
      : (root.checked ? Util.alpha(Commons.Color.accent, 0.75) : Util.alpha(Commons.Color.menu.text, 0.20))

    Behavior on color { ColorAnimation { duration: Style.duration(120) } }
    Behavior on border.color { ColorAnimation { duration: Style.duration(120) } }

    Rectangle {
      id: knob
      width: root.knobSize
      height: root.knobSize
      radius: height / 2
      y: Math.round((track.height - height) / 2)
      x: root.checked
        ? track.width - width - root.knobPadding
        : root.knobPadding
      color: root.checked
        ? Commons.Color.accent
        : Util.alpha(Commons.Color.menu.text, 0.40)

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
