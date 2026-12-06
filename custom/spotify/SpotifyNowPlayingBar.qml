import QtQuick
import Quickshell.Widgets
import qs.Commons
import "SpotifyModel.js" as SpotifyModel

// The strip under the Spotify list: what plays, where, and the three
// transport buttons. While Spotify is not ready it shows the one step that is
// missing instead.
Item {
  id: bar

  required property var service
  // The launcher window: its px() and r() follow the zoom and the theme's corners.
  required property var launcher
  required property var look

  readonly property var banner: { bar.service.revision; return SpotifyModel.bannerFor(bar.service.st, bar.service.playerAvailable) }
  readonly property bool hasTrack: bar.service.trackTitle.length > 0
  // A pairing code waits to be typed in at Spotify.
  readonly property bool pairing: bar.service.pairingCode.length > 0
  // The list row above the bar spells these two banners out already: here they keep to one line.
  readonly property bool compact: !!bar.banner && (bar.banner.kind === "pairing" || bar.banner.kind === "pair")
  readonly property real fraction: SpotifyModel.progress(bar.service.positionMs, bar.service.lengthMs)

  // The banner's button: one of the Spotify action ids.
  signal actionRequested(string actionId)

  implicitHeight: bar.launcher.px(58)

  Rectangle {
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    height: 1
    color: Util.alpha(bar.look.foreground, 0.10)
  }

  Item {
    id: content
    anchors.fill: parent
    anchors.topMargin: 1
    anchors.leftMargin: bar.launcher.px(8)
    anchors.rightMargin: bar.launcher.px(8)
    anchors.bottomMargin: bar.launcher.px(5)

    ClippingRectangle {
      id: art
      anchors.left: parent.left
      anchors.verticalCenter: parent.verticalCenter
      width: bar.launcher.px(38)
      height: width
      radius: bar.launcher.r(6)
      color: Util.alpha(bar.look.foreground, 0.06)

      Text {
        anchors.centerIn: parent
        visible: cover.status !== Image.Ready
        textFormat: Text.PlainText
        text: bar.pairing ? "\uf0c1" : bar.banner ? "" : ""
        color: bar.pairing ? bar.look.accent : Util.alpha(bar.look.foreground, 0.45)
        font.family: bar.look.fontFamily
        font.pixelSize: Math.round(Style.font.body * bar.launcher.zoom)
      }

      Image {
        id: cover
        anchors.fill: parent
        visible: status === Image.Ready
        source: bar.banner ? "" : bar.service.artUrl
        sourceSize.width: 128
        sourceSize.height: 128
        fillMode: Image.PreserveAspectCrop
        asynchronous: true
        cache: false
      }
    }

    Column {
      anchors.left: art.right
      anchors.leftMargin: bar.launcher.px(10)
      anchors.right: bar.banner ? bannerButton.left : transport.left
      anchors.rightMargin: bar.launcher.px(10)
      anchors.verticalCenter: parent.verticalCenter
      spacing: Math.max(1, bar.launcher.px(1))

      Row {
        width: parent.width
        spacing: bar.launcher.px(8)

        Text {
          anchors.verticalCenter: parent.verticalCenter
          width: Math.min(implicitWidth, parent.width - (codePill.visible ? codePill.width + parent.spacing : 0))
          textFormat: Text.PlainText
          elide: Text.ElideRight
          maximumLineCount: 1
          text: bar.pairing ? "Enter this code at " + SpotifyModel.PAIR_DISPLAY_URL : bar.banner ? bar.banner.title : bar.hasTrack ? bar.service.trackTitle : "Nothing Playing"
          color: bar.look.foreground
          font.family: bar.look.fontFamily
          font.pixelSize: Math.round(Style.font.body * bar.launcher.zoom)
        }

        Rectangle {
          id: codePill
          visible: bar.pairing
          anchors.verticalCenter: parent.verticalCenter
          width: codeLabel.implicitWidth + bar.launcher.px(14)
          height: codeLabel.implicitHeight + bar.launcher.px(6)
          radius: bar.launcher.r(6)
          color: Util.alpha(bar.look.accent, 0.18)

          Text {
            id: codeLabel
            anchors.centerIn: parent
            textFormat: Text.PlainText
            text: bar.service.pairingCode
            color: bar.look.accent
            font.family: Style.font.family
            font.bold: true
            font.pixelSize: Math.round(Style.font.body * bar.launcher.zoom)
          }
        }
      }

      Text {
        width: parent.width
        textFormat: Text.PlainText
        elide: Text.ElideRight
        maximumLineCount: 1
        text: bar.compact ? "" : bar.banner ? bar.banner.detail : bar.hasTrack ? bar.service.trackArtist : bar.service.playerAvailable ? "Pick something to play" : "The Spotify player is not running"
        visible: text.length > 0
        color: Util.alpha(bar.look.foreground, 0.60)
        font.family: bar.look.fontFamily
        font.pixelSize: Math.round(Style.font.bodySmall * bar.launcher.zoom)
      }
    }

    Rectangle {
      id: bannerButton
      visible: !!bar.banner && bar.banner.actionId.length > 0
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      width: visible ? bannerLabel.implicitWidth + bar.launcher.px(22) : 0
      height: bar.launcher.px(28)
      radius: bar.launcher.r(6)
      color: bannerArea.containsMouse ? Util.alpha(bar.look.accent, 0.24) : Util.alpha(bar.look.accent, 0.14)
      border.width: 1
      border.color: Util.alpha(bar.look.accent, 0.45)

      Text {
        id: bannerLabel
        anchors.centerIn: parent
        textFormat: Text.PlainText
        text: bar.banner ? bar.banner.actionLabel : ""
        color: bar.look.accent
        font.family: bar.look.fontFamily
        font.pixelSize: Math.round(Style.font.bodySmall * bar.launcher.zoom)
      }

      MouseArea {
        id: bannerArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: bar.actionRequested(bar.banner.actionId)
      }
    }

    Row {
      id: transport
      visible: !bar.banner
      anchors.right: device.visible ? device.left : parent.right
      anchors.rightMargin: device.visible ? bar.launcher.px(12) : 0
      anchors.verticalCenter: parent.verticalCenter
      spacing: bar.launcher.px(2)

      Repeater {
        model: [
          { name: "previous", glyph: "" },
          { name: "play-pause", glyph: "" },
          { name: "next", glyph: "" }
        ]

        Rectangle {
          id: button
          required property var modelData
          readonly property bool main: modelData.name === "play-pause"
          width: bar.launcher.px(main ? 32 : 28)
          height: width
          anchors.verticalCenter: parent.verticalCenter
          radius: bar.launcher.r(6)
          opacity: bar.service.playerAvailable ? 1 : 0.35
          color: buttonArea.containsMouse && bar.service.playerAvailable ? Util.alpha(bar.look.foreground, 0.10) : "transparent"

          Text {
            anchors.centerIn: parent
            textFormat: Text.PlainText
            text: button.main ? (bar.service.playing ? "" : "") : button.modelData.glyph
            color: button.main ? bar.look.accent : bar.look.foreground
            font.family: bar.look.fontFamily
            font.pixelSize: Math.round((button.main ? Style.font.title : Style.font.body) * bar.launcher.zoom)
          }

          MouseArea {
            id: buttonArea
            anchors.fill: parent
            hoverEnabled: true
            enabled: bar.service.playerAvailable
            cursorShape: Qt.PointingHandCursor
            onClicked: {
              if (button.main) bar.service.playPause()
              else if (button.modelData.name === "next") bar.service.next()
              else bar.service.previous()
            }
          }
        }
      }
    }

    Row {
      id: device
      visible: !bar.banner && bar.service.activeDevice.length > 0
      anchors.right: parent.right
      anchors.verticalCenter: parent.verticalCenter
      spacing: bar.launcher.px(5)

      Text {
        anchors.verticalCenter: parent.verticalCenter
        textFormat: Text.PlainText
        text: ""
        color: bar.look.accent
        font.family: bar.look.fontFamily
        font.pixelSize: Math.round(Style.font.bodySmall * bar.launcher.zoom)
      }

      Text {
        anchors.verticalCenter: parent.verticalCenter
        width: Math.min(implicitWidth, bar.launcher.px(130))
        textFormat: Text.PlainText
        elide: Text.ElideRight
        text: bar.service.activeDevice
        color: Util.alpha(bar.look.foreground, 0.70)
        font.family: bar.look.fontFamily
        font.pixelSize: Math.round(Style.font.bodySmall * bar.launcher.zoom)
      }
    }
  }

  // Progress: a click or drag on it seeks.
  Item {
    id: progress
    visible: !bar.banner && bar.hasTrack && bar.service.lengthMs > 0
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    anchors.leftMargin: bar.launcher.px(8)
    anchors.rightMargin: bar.launcher.px(8)
    height: bar.launcher.px(8)

    Rectangle {
      id: track
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.bottom: parent.bottom
      height: Math.max(2, bar.launcher.px(3))
      radius: height / 2
      color: Util.alpha(bar.look.foreground, 0.12)

      Rectangle {
        width: Math.round(parent.width * bar.fraction)
        height: parent.height
        radius: parent.radius
        color: bar.look.accent
      }
    }

    MouseArea {
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      onClicked: function(mouse) { bar.service.seek(bar.service.lengthMs * Math.max(0, Math.min(1, mouse.x / width))) }
    }
  }
}
