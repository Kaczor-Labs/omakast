import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons
import "Dictation.js" as Dictation

// The dictation HUD: a small pill near the bottom of the focused screen.
// Listening shows the live 21-band spectrum, transcribing a travelling wave.
// It never takes the keyboard, so the app being dictated into keeps focus.
// Left click stops and accepts, right click cancels.
PanelWindow {
  id: pill

  required property var service

  readonly property string phase: pill.service ? String(pill.service.state) : "idle"
  readonly property bool working: pill.phase === "transcribing" || pill.phase === "delivering"
  property bool flashing: false
  readonly property bool shown: pill.phase !== "idle" || pill.flashing

  // The screen is chosen before the surface maps: a mapped layer cannot move.
  property bool mapped: false
  property var pinnedScreen: null
  readonly property bool usingHyprland: !!Quickshell.env("HYPRLAND_INSTANCE_SIGNATURE")
  function focusedScreen() {
    var monitor = pill.usingHyprland ? Hyprland.focusedMonitor : null
    var screens = Quickshell.screens
    for (var i = 0; i < screens.length; i++) {
      if (monitor && screens[i].name === monitor.name) return screens[i]
    }
    return pill.pinnedScreen || (screens.length ? screens[0] : null)
  }
  onShownChanged: {
    if (!pill.shown) {
      // A failed session turns idle just before its error arrives: wait for
      // that, so the red flash does not unmap and remap the surface.
      Qt.callLater(function() { pill.mapped = pill.shown })
      return
    }
    if (!pill.mapped) pill.pinnedScreen = pill.focusedScreen()
    pill.mapped = true
  }

  visible: pill.mapped
  screen: pill.pinnedScreen
  color: "transparent"
  implicitWidth: Style.space(144)
  implicitHeight: Style.space(44)
  anchors { bottom: true }
  margins { bottom: Math.round((pill.pinnedScreen ? pill.pinnedScreen.height : 1080) * 0.1) }
  exclusionMode: ExclusionMode.Ignore
  WlrLayershell.namespace: "omacast-dictation"
  WlrLayershell.layer: WlrLayer.Overlay
  WlrLayershell.keyboardFocus: WlrKeyboardFocus.None

  readonly property int barWidth: Style.space(3)
  readonly property int barGap: Style.space(2)
  readonly property int barArea: Style.space(26)
  property real wavePhase: 0

  function barValue(index) {
    if (pill.working) return Dictation.waveLevel(index, Dictation.BAR_COUNT, pill.wavePhase)
    if (pill.phase === "listening") return Dictation.barLevel(pill.service.levels, index, Dictation.BAR_COUNT)
    return 0
  }

  // One turn of the wave a second at 60 fps. With reduced motion it stands still.
  Timer {
    interval: 16
    repeat: true
    running: pill.mapped && pill.working && !Style.reduceMotion
    onTriggered: pill.wavePhase = (pill.wavePhase + Math.PI / 30) % (2 * Math.PI)
  }

  Timer {
    id: flashTimer
    interval: 900
    onTriggered: pill.flashing = false
  }

  Connections {
    target: pill.service
    ignoreUnknownSignals: true
    function onFailed(message) {
      pill.flashing = true
      flashTimer.restart()
    }
  }

  Rectangle {
    anchors.fill: parent
    radius: height / 2
    color: Commons.Color.menu.background
    border.width: Math.max(1, Style.space(1))
    border.color: pill.flashing ? Commons.Color.urgent : Commons.Color.menu.border
    Behavior on border.color { ColorAnimation { duration: Style.duration(120) } }

    Row {
      anchors.centerIn: parent
      spacing: pill.barGap

      Repeater {
        model: Dictation.BAR_COUNT

        Item {
          id: slot
          required property int index
          width: pill.barWidth
          height: pill.barArea

          Rectangle {
            anchors.centerIn: parent
            width: slot.width
            // A silent bar is a dot: never shorter than it is wide.
            height: Math.max(width, Math.round(slot.height * pill.barValue(slot.index)))
            radius: width / 2
            color: pill.flashing ? Commons.Color.urgent : (pill.working ? Commons.Color.menu.selectedText : Commons.Color.menu.text)
            opacity: pill.phase === "starting" ? 0.4 : 1
            Behavior on height { NumberAnimation { duration: Style.duration(28); easing.type: Easing.OutCubic } }
          }
        }
      }
    }

    MouseArea {
      anchors.fill: parent
      acceptedButtons: Qt.LeftButton | Qt.RightButton
      cursorShape: Qt.PointingHandCursor
      onClicked: function(mouse) {
        if (!pill.service) return
        if (mouse.button === Qt.RightButton) pill.service.cancel()
        else pill.service.stop()
      }
    }
  }
}
