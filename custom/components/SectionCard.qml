import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons

// A grouped form section: a muted label above one surface. The rows inside
// (SettingRow, FeatureRow, EditorField) draw the hairlines between them.
ColumnLayout {
  id: root

  property string title: ""
  property string subtitle: ""
  property string footer: ""
  property bool showMasterToggle: false
  property bool masterChecked: true
  signal masterToggled(bool enabled)

  property alias headerExtra: extraSlot.data
  default property alias content: bodyCol.data

  readonly property bool hasBody: bodyCol.implicitHeight > 0
  readonly property bool hasLabel: !root.showMasterToggle && (root.title.length > 0 || root.subtitle.length > 0 || extraSlot.children.length > 0)

  // A child that is not a form row brings no padding of its own.
  function padLooseChildren() {
    for (var i = 0; i < bodyCol.children.length; i++) {
      var child = bodyCol.children[i]
      if (!child || child.isSettingRow === true || child instanceof Repeater) continue
      if (child.Layout.topMargin === 0 && child.Layout.bottomMargin === 0) {
        child.Layout.topMargin = Style.space(12)
        child.Layout.bottomMargin = Style.space(12)
      }
    }
  }

  Layout.fillWidth: true
  spacing: Style.space(6)

  RowLayout {
    visible: root.hasLabel
    Layout.fillWidth: true
    Layout.leftMargin: Style.space(4)
    Layout.rightMargin: Style.space(4)
    spacing: Style.space(12)

    ColumnLayout {
      Layout.fillWidth: true
      Layout.alignment: Qt.AlignBottom
      spacing: Style.space(2)

      Text {
        Layout.fillWidth: true
        visible: root.title.length > 0
        textFormat: Text.PlainText
        text: root.title
        color: Commons.Color.muted
        elide: Text.ElideRight
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.caption
        font.weight: Font.DemiBold
        font.capitalization: Font.AllUppercase
        font.letterSpacing: 0.6
      }

      Text {
        Layout.fillWidth: true
        visible: root.subtitle.length > 0
        textFormat: Text.PlainText
        text: root.subtitle
        color: Commons.Color.muted
        opacity: 0.8
        wrapMode: Text.WordWrap
        font.family: Style.font.menuFamily
        font.pixelSize: Style.font.caption
      }
    }

    Row {
      id: extraSlot
      Layout.alignment: Qt.AlignRight | Qt.AlignBottom
      spacing: Style.space(8)
    }
  }

  Rectangle {
    // Opacity, not `visible`: hidden rows could never report a height again.
    opacity: root.hasBody || root.showMasterToggle ? 1 : 0
    Layout.fillWidth: true
    implicitHeight: surfaceCol.implicitHeight
    radius: Style.cornerRadius
    color: Util.alpha(Commons.Color.menu.text, 0.04)
    border.width: 1
    border.color: Util.alpha(Commons.Color.menu.text, 0.07)

    ColumnLayout {
      id: surfaceCol
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.top: parent.top
      anchors.leftMargin: Style.space(14)
      anchors.rightMargin: Style.space(14)
      spacing: 0

      RowLayout {
        visible: root.showMasterToggle
        Layout.fillWidth: true
        Layout.topMargin: Style.space(10)
        Layout.bottomMargin: Style.space(10)
        spacing: Style.space(16)

        ColumnLayout {
          Layout.fillWidth: true
          Layout.alignment: Qt.AlignVCenter
          spacing: Style.space(2)

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: root.title
            color: Commons.Color.menu.text
            elide: Text.ElideRight
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.body
            font.weight: Font.DemiBold
          }

          Text {
            Layout.fillWidth: true
            visible: root.subtitle.length > 0
            textFormat: Text.PlainText
            text: root.subtitle
            color: Commons.Color.muted
            wrapMode: Text.WordWrap
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        ToggleSwitch {
          Layout.alignment: Qt.AlignRight | Qt.AlignVCenter
          checked: root.masterChecked
          onToggled: function(nextChecked) { root.masterToggled(nextChecked) }
        }
      }

      Rectangle {
        visible: root.showMasterToggle && root.hasBody
        Layout.fillWidth: true
        Layout.preferredHeight: 1
        color: Util.alpha(Commons.Color.menu.text, 0.08)
      }

      ColumnLayout {
        id: bodyCol
        Layout.fillWidth: true
        spacing: 0
        opacity: (!root.showMasterToggle || root.masterChecked) ? 1.0 : 0.5
        onChildrenChanged: root.padLooseChildren()
        Component.onCompleted: root.padLooseChildren()

        Behavior on opacity { NumberAnimation { duration: Style.duration(120) } }
      }
    }
  }

  Text {
    visible: root.footer.length > 0
    Layout.fillWidth: true
    Layout.leftMargin: Style.space(4)
    Layout.rightMargin: Style.space(4)
    textFormat: Text.PlainText
    text: root.footer
    color: Commons.Color.muted
    wrapMode: Text.WordWrap
    font.family: Style.font.menuFamily
    font.pixelSize: Style.font.caption
  }
}
