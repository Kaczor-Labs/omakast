import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons

// A pop-up picker for a choice that does not earn a row of pills.
Rectangle {
  id: root

  property var options: []
  property var currentValue: ""
  property string prefix: ""
  signal selected(var value)

  onVisibleChanged: {
    if (!visible && popup.opened) popup.close()
  }

  function currentLabel() {
    for (var i = 0; i < root.options.length; i++) {
      if (root.options[i].value === root.currentValue) return String(root.options[i].label)
    }
    return ""
  }

  implicitWidth: buttonRow.implicitWidth + Style.space(20)
  implicitHeight: Style.space(30)
  radius: Style.cornerRadius
  color: Util.alpha(Commons.Color.menu.text, popup.opened ? 0.12 : (mouse.containsMouse ? 0.09 : 0.05))
  border.width: 1
  border.color: Util.alpha(Commons.Color.menu.text, 0.08)

  Row {
    id: buttonRow
    anchors.centerIn: parent
    spacing: Style.space(6)

    Text {
      visible: root.prefix.length > 0
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: root.prefix
      color: Commons.Color.muted
      font.family: Style.font.menuFamily
      font.pixelSize: Style.font.bodySmall
    }

    Text {
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: root.currentLabel()
      color: Commons.Color.menu.text
      font.family: Style.font.menuFamily
      font.pixelSize: Style.font.bodySmall
      font.weight: Font.Medium
    }

    Text {
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: ""
      color: Commons.Color.muted
      font.family: Style.font.menuFamily
      font.pixelSize: Style.font.bodySmall
    }
  }

  MouseArea {
    id: mouse
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: popup.opened ? popup.close() : popup.open()
  }

  Popup {
    id: popup
    x: root.width - width
    y: root.height + Style.space(4)
    padding: Style.space(4)
    focus: true
    closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutsideParent

    background: Rectangle {
      radius: Style.cornerRadius
      color: Commons.Color.menu.background
      border.width: 1
      border.color: Util.alpha(Commons.Color.menu.text, 0.34)

      // Soft shadow, then a lift tint so the menu reads above the page.
      Rectangle {
        z: -1
        anchors.fill: parent
        anchors.margins: -Style.space(4)
        anchors.topMargin: -Style.space(1)
        anchors.bottomMargin: -Style.space(7)
        radius: parent.radius + Style.space(4)
        color: Qt.rgba(0, 0, 0, 0.22)
      }

      Rectangle {
        z: -1
        anchors.fill: parent
        anchors.margins: -Style.space(2)
        anchors.topMargin: 0
        anchors.bottomMargin: -Style.space(4)
        radius: parent.radius + Style.space(2)
        color: Qt.rgba(0, 0, 0, 0.30)
      }

      Rectangle {
        anchors.fill: parent
        anchors.margins: 1
        radius: parent.radius
        color: Util.alpha(Commons.Color.menu.text, 0.07)
      }
    }

    contentItem: Column {
      spacing: Style.space(2)

      Repeater {
        model: root.options

        Rectangle {
          id: option
          required property var modelData
          readonly property bool current: modelData.value === root.currentValue

          width: Math.max(root.width, Style.space(150))
          height: Style.space(28)
          radius: Math.max(0, Style.cornerRadius - 2)
          color: option.current
            ? Util.alpha(Commons.Color.menu.selectedText, optionMouse.containsMouse ? 0.24 : 0.16)
            : (optionMouse.containsMouse ? Util.alpha(Commons.Color.menu.text, 0.09) : "transparent")

          Text {
            anchors.left: parent.left
            anchors.leftMargin: Style.space(10)
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: String(option.modelData.label)
            color: option.current ? Commons.Color.menu.selectedText : Commons.Color.menu.text
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: option.current ? Font.DemiBold : Font.Normal
          }

          Text {
            visible: option.current
            anchors.right: parent.right
            anchors.rightMargin: Style.space(10)
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: ""
            color: Commons.Color.menu.selectedText
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.caption
          }

          MouseArea {
            id: optionMouse
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: {
              popup.close()
              root.selected(option.modelData.value)
            }
          }
        }
      }
    }
  }
}
