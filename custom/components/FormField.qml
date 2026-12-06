import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons

// The one text field of Settings. `search` adds the magnifier, a clear button
// and Esc-to-clear.
TextField {
  id: root

  property bool mono: false
  property bool search: false
  // Optional function() run on Esc instead of the default; return false to pass the key on.
  property var escapeAction: null

  implicitHeight: Style.space(30)
  color: Commons.Color.menu.text
  placeholderTextColor: Commons.Color.muted
  selectionColor: Util.alpha(Commons.Color.menu.selectedText, 0.35)
  selectedTextColor: Commons.Color.menu.text
  verticalAlignment: TextInput.AlignVCenter
  font.family: root.mono ? Style.font.family : Style.font.menuFamily
  font.pixelSize: Style.font.bodySmall
  leftPadding: root.search ? Style.space(28) : Style.space(10)
  rightPadding: clearButton.visible ? Style.space(28) : Style.space(10)
  topPadding: 0
  bottomPadding: 0

  Keys.onEscapePressed: function(event) {
    if (root.escapeAction) {
      event.accepted = root.escapeAction() !== false
    } else if (root.search && root.text.length > 0) {
      root.text = ""
      event.accepted = true
    } else {
      event.accepted = false
    }
  }

  background: Rectangle {
    radius: Style.cornerRadius
    color: Util.alpha(Commons.Color.menu.text, root.activeFocus ? 0.08 : 0.05)
    border.width: 1
    border.color: root.activeFocus
      ? Util.alpha(Commons.Color.accent, 0.5)
      : Util.alpha(Commons.Color.menu.text, 0.08)
  }

  Text {
    visible: root.search
    anchors.left: parent.left
    anchors.leftMargin: Style.space(10)
    anchors.verticalCenter: parent.verticalCenter
    textFormat: Text.PlainText
    text: ""
    color: Commons.Color.muted
    font.family: Style.font.menuFamily
    font.pixelSize: Style.font.bodySmall
  }

  IconButton {
    id: clearButton
    visible: root.search && root.text.length > 0
    anchors.right: parent.right
    anchors.rightMargin: Style.space(4)
    anchors.verticalCenter: parent.verticalCenter
    implicitWidth: Style.space(22)
    implicitHeight: Style.space(22)
    glyph: "×"
    onClicked: {
      root.text = ""
      root.forceActiveFocus()
    }
  }
}
