import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons

// Compact progress and result pill for Tailnet transfers. Never takes keyboard focus.
PanelWindow {
  id: pill

  required property var service

  readonly property bool shown: !!(pill.service && pill.service.pillVisible && pill.service.pillText)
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
      Qt.callLater(function() { pill.mapped = pill.shown })
      return
    }
    if (!pill.mapped) pill.pinnedScreen = pill.focusedScreen()
    pill.mapped = true
  }

  visible: pill.mapped
  screen: pill.pinnedScreen
  color: "transparent"
  implicitWidth: Math.max(Style.space(220), Math.min(Style.space(460), row.implicitWidth + Style.space(28)))
  implicitHeight: Style.space(40)
  anchors { bottom: true }
  margins { bottom: Math.round((pill.pinnedScreen ? pill.pinnedScreen.height : 1080) * 0.16) }
  exclusionMode: ExclusionMode.Ignore
  WlrLayershell.namespace: "omacast-tailnet"
  WlrLayershell.layer: WlrLayer.Overlay
  WlrLayershell.keyboardFocus: WlrKeyboardFocus.None

  Rectangle {
    anchors.fill: parent
    radius: height / 2
    color: Commons.Color.menu.background
    border.width: Math.max(1, Style.space(1))
    border.color: pill.service && pill.service.pillTone === "failure"
      ? Commons.Color.urgent
      : Commons.Color.menu.border

    RowLayout {
      id: row
      anchors.centerIn: parent
      spacing: Style.space(10)

      Text {
        text: "\uf1d8"
        font.family: Style.font.monoFamily
        font.pixelSize: Style.font.bodySmall
        color: pill.service && pill.service.pillTone === "failure"
          ? Commons.Color.urgent
          : Commons.Color.menu.selectedText
        textFormat: Text.PlainText
      }

      Text {
        text: pill.service ? String(pill.service.pillText || "") : ""
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.bodySmall
        color: Commons.Color.menu.text
        textFormat: Text.PlainText
        elide: Text.ElideMiddle
        Layout.maximumWidth: Style.space(320)
      }

      Rectangle {
        visible: !!(pill.service && pill.service.pillCanCancel)
        implicitWidth: cancelLbl.implicitWidth + Style.space(14)
        implicitHeight: Style.space(24)
        radius: height / 2
        color: cancelMouse.containsMouse
          ? Util.alpha(Commons.Color.urgent, 0.25)
          : Util.alpha(Commons.Color.menu.text, 0.10)

        Text {
          id: cancelLbl
          anchors.centerIn: parent
          text: "Cancel"
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.caption
          color: Commons.Color.menu.text
          textFormat: Text.PlainText
        }

        MouseArea {
          id: cancelMouse
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: if (pill.service) pill.service.cancelSend()
        }
      }
    }
  }
}
