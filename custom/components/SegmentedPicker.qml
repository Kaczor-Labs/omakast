import QtQuick
import qs.Commons
import qs.Commons as Commons

Rectangle {
  id: root

  property var options: []
  property var currentValue: ""
  signal selected(var value)

  function optionValue(opt) {
    return (opt !== null && typeof opt === "object" && opt.value !== undefined) ? opt.value : opt
  }

  function optionLabel(opt) {
    return (opt !== null && typeof opt === "object" && opt.label !== undefined) ? String(opt.label) : String(opt)
  }

  function isSelected(opt) {
    return optionValue(opt) === root.currentValue
  }

  implicitWidth: row.implicitWidth + Style.space(4)
  implicitHeight: Style.space(28)
  radius: Style.cornerRadius
  color: Util.alpha(Commons.Color.menu.text, 0.06)
  opacity: root.enabled ? 1.0 : 0.4

  Row {
    id: row
    anchors.centerIn: parent
    spacing: Style.space(2)

    Repeater {
      model: root.options

      Rectangle {
        id: pill
        required property var modelData
        readonly property bool active: root.isSelected(modelData)
        readonly property bool hovered: pillMouse.containsMouse

        height: root.implicitHeight - Style.space(4)
        width: label.implicitWidth + Style.space(18)
        radius: Math.max(0, Style.cornerRadius - 2)
        color: pill.active
          ? Util.alpha(Commons.Color.menu.selectedText, 0.20)
          : (pill.hovered ? Util.alpha(Commons.Color.menu.text, 0.07) : "transparent")

        Behavior on color { ColorAnimation { duration: Style.duration(100) } }

        Text {
          id: label
          anchors.centerIn: parent
          textFormat: Text.PlainText
          text: root.optionLabel(pill.modelData)
          color: pill.active ? Commons.Color.menu.selectedText : Commons.Color.menu.text
          opacity: pill.active ? 1.0 : (pill.hovered ? 0.92 : 0.7)
          font.family: Style.font.menuFamily
          font.pixelSize: Style.font.bodySmall
          font.weight: pill.active ? Font.DemiBold : Font.Normal
        }

        MouseArea {
          id: pillMouse
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: root.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor
          onClicked: {
            if (!root.enabled) return
            root.forceActiveFocus()
            root.selected(root.optionValue(pill.modelData))
          }
        }
      }
    }
  }
}
