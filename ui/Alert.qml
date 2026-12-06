import QtQuick
import qs.Commons

// A centered confirm dialog over the card (ref 04 §2.6 alert-store): ↵
// confirms, Esc cancels. spec: {title, message, primary, destructive}.
Rectangle {
  id: alert

  property var spec: null
  property var look: null
  property real zoom: 1

  signal confirmed()
  signal cancelled()

  function px(v) { return Math.round(Style.space(v) * alert.zoom) }
  // Square themes (Style.cornerRadius 0) stay square.
  function r(maxPx) { return Style.cornerRadius > 0 ? Math.min(alert.px(maxPx), Style.cornerRadius) : 0 }

  readonly property color danger: alert.look.urgent
  // Text on the destructive button: the theme colour farther from it in lightness.
  readonly property color onDanger: Math.abs(alert.look.background.hslLightness - alert.look.urgent.hslLightness) > Math.abs(alert.look.foreground.hslLightness - alert.look.urgent.hslLightness) ? alert.look.background : alert.look.foreground

  color: Util.alpha(alert.look.scrim, Math.max(alert.look.scrim.a, 0.72))

  MouseArea { anchors.fill: parent; onClicked: alert.cancelled() }

  Rectangle {
    id: box
    anchors.centerIn: parent
    width: alert.px(320)
    height: column.implicitHeight + alert.px(36)
    radius: alert.r(14)
    color: Util.alpha(alert.look.background, 1)
    border.width: 1
    border.color: Util.alpha(alert.look.foreground, 0.24)

    // The lift tint: first at z 0, so it paints over the box's fill and under its content.
    Rectangle {
      z: 0
      anchors.fill: parent
      anchors.margins: 1
      radius: box.radius
      color: Util.alpha(alert.look.foreground, 0.04)
    }
    // The drop shadow is the scrim, so a light theme gets no bright halo.
    Rectangle {
      z: -2
      anchors.fill: parent
      anchors.margins: -alert.px(8)
      anchors.bottomMargin: -alert.px(12)
      radius: box.radius > 0 ? box.radius + alert.px(8) : 0
      color: Util.alpha(alert.look.scrim, 0.45)
    }

    MouseArea { anchors.fill: parent }

    Column {
      id: column
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.top: parent.top
      anchors.margins: alert.px(18)
      spacing: alert.px(10)

      Text {
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        textFormat: Text.PlainText
        text: alert.spec ? alert.spec.title : ""
        color: alert.look.foreground
        wrapMode: Text.Wrap
        font.family: alert.look.fontFamily
        font.pixelSize: Math.round(Style.font.title * alert.zoom)
        font.bold: true
      }

      Text {
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        textFormat: Text.PlainText
        text: alert.spec ? alert.spec.message : ""
        visible: text.length > 0
        color: alert.look.foreground
        opacity: 0.7
        wrapMode: Text.Wrap
        font.family: alert.look.fontFamily
        font.pixelSize: Math.round(Style.font.bodySmall * alert.zoom)
      }

      Item { width: 1; height: alert.px(4) }

      Row {
        anchors.horizontalCenter: parent.horizontalCenter
        spacing: alert.px(10)

        Repeater {
          model: [
            { primary: false, title: "Cancel", key: "Esc" },
            { primary: true, title: alert.spec ? alert.spec.primary : "OK", key: "↵" }
          ]

          Rectangle {
            required property var modelData
            readonly property bool danger: modelData.primary && alert.spec && alert.spec.destructive
            width: (column.width - alert.px(10)) / 2
            height: alert.px(34)
            radius: alert.r(8)
            color: danger ? Util.alpha(alert.danger, 0.85)
              : modelData.primary ? alert.look.selectedBackground
              : Util.alpha(alert.look.foreground, 0.08)

            Row {
              anchors.centerIn: parent
              spacing: alert.px(8)

              Text {
                anchors.verticalCenter: parent.verticalCenter
                textFormat: Text.PlainText
                text: modelData.title
                color: parent.parent.danger ? alert.onDanger : alert.look.foreground
                font.family: alert.look.fontFamily
                font.pixelSize: Math.round(Style.font.body * alert.zoom)
              }
              KeyHint {
                anchors.verticalCenter: parent.verticalCenter
                keys: modelData.key
                color: parent.parent.danger ? alert.onDanger : alert.look.foreground
                outlined: parent.parent.danger
                fontFamily: alert.look.fontFamily
                zoom: alert.zoom
              }
            }

            MouseArea {
              anchors.fill: parent
              cursorShape: Qt.PointingHandCursor
              onClicked: modelData.primary ? alert.confirmed() : alert.cancelled()
            }
          }
        }
      }
    }
  }
}
