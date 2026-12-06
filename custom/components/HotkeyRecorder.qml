import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import "../CustomConfig.js" as CustomConfig

Rectangle {
  id: root

  property string combo: ""
  property bool hasConflict: false
  property string conflictText: ""
  property string placeholder: "Record Shortcut"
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
    if (root._recording) return "Type shortcut…"
    if (root.combo !== "") return CustomConfig.displayCombo(root.combo, root.displayHyperSymbol)
    return root.placeholder
  }

  implicitWidth: Math.max(Style.space(124), contentRow.implicitWidth + Style.space(16))
  implicitHeight: Style.space(28)
  radius: Style.cornerRadius
  opacity: root.enabled ? 1.0 : 0.4
  activeFocusOnTab: root.enabled

  color: root._recording
    ? Util.alpha(Commons.Color.menu.selectedText, 0.16)
    : Util.alpha(Commons.Color.menu.text, mainMouse.containsMouse ? 0.09 : 0.05)

  border.width: 1
  border.color: root._recording
    ? Commons.Color.menu.selectedText
    : (root.hasConflict
        ? Commons.Color.warning
        : Util.alpha(Commons.Color.menu.text, mainMouse.containsMouse || root.activeFocus ? 0.24 : 0.10))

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

  RowLayout {
    id: contentRow
    anchors.fill: parent
    anchors.leftMargin: Style.space(8)
    anchors.rightMargin: Style.space(4)
    spacing: Style.space(4)

    Rectangle {
      id: conflictBadge
      visible: root.hasConflict && !root._recording
      Layout.preferredWidth: Style.space(16)
      Layout.preferredHeight: Style.space(16)
      Layout.alignment: Qt.AlignVCenter
      radius: width / 2
      color: Util.alpha(Commons.Color.warning, 0.22)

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

      Loader {
        active: conflictHover.containsMouse && conflictBadge.visible
        sourceComponent: Tip {
          delay: 250
          text: root.conflictText !== "" ? root.conflictText : "Shortcut conflicts with another binding"
          visible: true
        }
      }
    }

    Text {
      Layout.fillWidth: true
      Layout.alignment: Qt.AlignVCenter
      horizontalAlignment: Text.AlignHCenter
      textFormat: Text.PlainText
      text: root.displayLabel()
      elide: Text.ElideRight
      color: root._recording
        ? Commons.Color.menu.selectedText
        : (root.combo !== "" ? Commons.Color.menu.text : Commons.Color.muted)
      font.family: Style.font.menuFamily
      font.pixelSize: Style.font.bodySmall
      font.weight: root.combo !== "" || root._recording ? Font.Medium : Font.Normal
    }

    IconButton {
      visible: root.combo !== "" && !root._recording
      Layout.preferredWidth: Style.space(20)
      Layout.preferredHeight: Style.space(20)
      Layout.alignment: Qt.AlignVCenter
      glyph: "×"
      glyphSize: Style.font.bodySmall
      enabled: root.enabled
      onClicked: root.cleared()
    }

    Item {
      visible: root.combo === "" || root._recording
      Layout.preferredWidth: Style.space(4)
    }
  }
}
