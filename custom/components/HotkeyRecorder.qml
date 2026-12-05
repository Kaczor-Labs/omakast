import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import "../CustomConfig.js" as CustomConfig

Rectangle {
  id: root

  property string combo: ""
  property bool hasConflict: false
  property string conflictText: ""
  property string placeholder: "Set Hotkey"
  property bool displayHyperSymbol: true

  property bool _recording: false
  readonly property bool recording: _recording
  readonly property bool isHotkeyRecorder: true

  signal recorded(string combo)
  signal cleared()

  function startRecording() {
    if (!root.enabled) return
    root._recording = true
    root.forceActiveFocus()
  }

  function cancelRecording() {
    root._recording = false
  }

  function displayLabel() {
    if (root._recording) return "Press shortcut\u2026 (Esc cancels)"
    if (root.combo !== "") return CustomConfig.displayCombo(root.combo, root.displayHyperSymbol)
    return root.placeholder
  }

  implicitWidth: Math.max(Style.space(72), contentRow.implicitWidth + Style.space(20))
  implicitHeight: Math.max(Style.space(30), contentRow.implicitHeight + Style.space(10))
  radius: Style.cornerRadius
  opacity: root.enabled ? 1.0 : 0.45
  activeFocusOnTab: root.enabled

  color: root._recording
    ? Commons.Color.menu.selectedBackground
    : Util.alpha(Commons.Color.menu.text, mainMouse.containsMouse ? 0.09 : 0.05)

  border.width: 1
  border.color: root._recording
    ? Commons.Color.menu.selectedText
    : (root.hasConflict
        ? Commons.Color.warning
        : Util.alpha(Commons.Color.menu.text, mainMouse.containsMouse || root.activeFocus ? 0.34 : 0.18))

  Behavior on color { ColorAnimation { duration: Style.duration(100) } }
  Behavior on border.color { ColorAnimation { duration: Style.duration(100) } }

  onActiveFocusChanged: {
    if (!root.activeFocus && root._recording) root._recording = false
  }

  Keys.onPressed: function(event) {
    if (!root._recording) return
    if (event.key === Qt.Key_Escape) {
      root._recording = false
      event.accepted = true
      return
    }
    var hasMod = (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.ShiftModifier | Qt.MetaModifier)) !== 0
    if ((event.key === Qt.Key_Backspace || event.key === Qt.Key_Delete) && !hasMod && root.combo !== "") {
      root._recording = false
      root.cleared()
      event.accepted = true
      return
    }
    var formatted = CustomConfig.formatHyprKey(event.key, event.modifiers)
    if (formatted !== "") {
      root._recording = false
      root.recorded(formatted)
    }
    event.accepted = true
  }

  MouseArea {
    id: mainMouse
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: root.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
    onClicked: root.startRecording()
  }

  Row {
    id: contentRow
    anchors.centerIn: parent
    spacing: Style.space(6)

    Rectangle {
      id: conflictBadge
      visible: root.hasConflict && !root._recording
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(16)
      height: Style.space(16)
      radius: width / 2
      color: Util.alpha(Commons.Color.warning, 0.22)
      border.width: 1
      border.color: Commons.Color.warning

      Text {
        anchors.centerIn: parent
        textFormat: Text.PlainText
        text: "!"
        color: Commons.Color.warning
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.caption
        font.bold: true
      }

      MouseArea {
        id: conflictHover
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.NoButton
      }

      ToolTip {
        visible: conflictHover.containsMouse && conflictBadge.visible
        delay: 250
        contentItem: Text {
          textFormat: Text.PlainText
          text: root.conflictText !== "" ? root.conflictText : "Shortcut conflicts with another binding"
          color: Commons.Color.tooltip.text
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.caption
        }
        background: Rectangle {
          color: Commons.Color.tooltip.background
          border.width: 1
          border.color: Commons.Color.tooltip.border
          radius: Style.cornerRadius
        }
      }
    }

    Text {
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: root.displayLabel()
      color: root._recording
        ? Commons.Color.menu.selectedText
        : (root.combo !== "" ? Commons.Color.menu.text : Commons.Color.muted)
      font.family: Style.font.menuFamily
      font.pixelSize: Style.font.bodySmall
      font.weight: root.combo !== "" || root._recording ? Font.Medium : Font.Normal
    }

    Rectangle {
      visible: root.combo !== "" && !root._recording
      anchors.verticalCenter: parent.verticalCenter
      width: Style.space(18)
      height: Style.space(18)
      radius: Math.max(2, Style.cornerRadius - 2)
      color: clearMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.14) : "transparent"

      Text {
        anchors.centerIn: parent
        textFormat: Text.PlainText
        text: "\u00D7"
        color: Commons.Color.muted
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.bodySmall
        font.bold: true
      }

      MouseArea {
        id: clearMouse
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: root.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
        onClicked: function(mouseEvent) {
          mouseEvent.accepted = true
          if (root.enabled) root.cleared()
        }
      }
    }
  }
}
