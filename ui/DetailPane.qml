import QtQuick
import Quickshell.Widgets
import qs.Commons
import qs.Ui // [omakast-seam]

// The detail pane of a list/detail view (Clipboard History, SPEC §8.2): a preview (text,
// image or colour swatch) above its Information rows
// (ClipboardHistory.detail).
Item {
  id: pane

  property var detail: null
  property var look: null
  property real zoom: 1

  function px(v) { return Math.round(Style.space(v) * pane.zoom) }
  // Square themes (Style.cornerRadius 0) stay square.
  function r(maxPx) { return Style.cornerRadius > 0 ? Math.min(pane.px(maxPx), Style.cornerRadius) : 0 }

  Rectangle {
    anchors.left: parent.left
    anchors.top: parent.top
    anchors.bottom: parent.bottom
    width: 1
    color: Util.alpha(pane.look.foreground, 0.10)
  }

  Item {
    id: preview
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.bottom: info.top
    anchors.margins: pane.px(14)
    anchors.bottomMargin: pane.px(14)

    Flickable { // [omakast-seam]
      id: textScroll
      anchors.fill: parent
      visible: !!pane.detail && !pane.detail.image && !pane.detail.color
      clip: true
      contentWidth: width
      contentHeight: previewText.implicitHeight + pane.px(8)
      boundsBehavior: Flickable.StopAtBounds
      WheelScroll { flickable: textScroll; stepHeight: pane.px(20) }

      Text {
        id: previewText
        width: textScroll.width
        textFormat: Text.PlainText
        text: pane.detail ? pane.detail.text : ""
        // A new entry starts at its first line.
        onTextChanged: textScroll.contentY = 0
        color: pane.look.foreground
        wrapMode: Text.WrapAnywhere
        bottomPadding: pane.px(6)
        font.family: Style.fontFamily
        font.pixelSize: Math.round(Style.font.bodySmall * pane.zoom)
      }
    }

    // Two images: the new one decodes hidden and the old one stays up until it's
    // ready, so moving through a list doesn't flash an empty pane.
    readonly property url wanted: pane.detail && pane.detail.image ? Util.fileUrl(pane.detail.image) : ""
    property int front: 0
    onWantedChanged: {
      var back = images.itemAt(1 - preview.front)
      if (!back) return
      back.source = preview.wanted
      if (back.status === Image.Ready || !preview.wanted) preview.front = 1 - preview.front
    }

    // The frame hugs the image, so its rounded corners clip the picture
    // itself and not the letterbox around it.
    ClippingRectangle { // [omakast-seam]
      id: imageFrame
      readonly property Item shown: images.count === 2 ? images.itemAt(preview.front) : null
      readonly property real aspect: shown && shown.status === Image.Ready && shown.implicitHeight > 0 ? shown.implicitWidth / shown.implicitHeight : 0
      anchors.centerIn: parent
      visible: !!pane.detail && !!pane.detail.image && aspect > 0
      width: aspect > 0 ? Math.round(Math.min(preview.width, preview.height * aspect)) : preview.width
      height: aspect > 0 ? Math.round(Math.min(preview.height, preview.width / aspect)) : preview.height
      radius: pane.r(10)
      color: "transparent"
      border.width: 1
      border.color: Util.alpha(pane.look.foreground, 0.12)

      Repeater {
        id: images
        model: 2
        Image {
          anchors.fill: parent
          visible: index === preview.front
          fillMode: Image.PreserveAspectFit
          asynchronous: true
          cache: false
          // Decode at the pane's size: a 4K screenshot needn't cost 33 MB.
          sourceSize.width: Math.max(1, Math.round(preview.width * 2))
          sourceSize.height: Math.max(1, Math.round(preview.height * 2))
          Component.onCompleted: if (index === 0) source = preview.wanted
          onStatusChanged: if (index !== preview.front && source === preview.wanted && status !== Image.Loading) preview.front = index
        }
      }
    }

    Column {
      anchors.centerIn: parent
      visible: !!pane.detail && !!pane.detail.color
      spacing: pane.px(10)

      Rectangle {
        anchors.horizontalCenter: parent.horizontalCenter
        width: pane.px(96)
        height: pane.px(96)
        radius: pane.r(10)
        color: pane.detail && pane.detail.color ? pane.detail.color : "transparent"
        border.width: 1
        border.color: Util.alpha(pane.look.foreground, 0.2)
      }
      Text {
        anchors.horizontalCenter: parent.horizontalCenter
        textFormat: Text.PlainText
        text: pane.detail ? pane.detail.text.trim() : ""
        color: pane.look.foreground
        font.family: Style.fontFamily
        font.pixelSize: Math.round(Style.font.body * pane.zoom)
      }
    }
  }

  Column {
    id: info
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    anchors.leftMargin: pane.px(14)
    anchors.rightMargin: pane.px(14)
    anchors.bottomMargin: pane.px(6)

    Rectangle {
      width: parent.width
      height: 1
      color: Util.alpha(pane.look.foreground, 0.10)
    }

    Item {
      width: parent.width
      height: heading.implicitHeight + pane.px(14)

      Text {
        id: heading
        anchors.left: parent.left
        anchors.bottom: parent.bottom
        anchors.bottomMargin: pane.px(4)
        textFormat: Text.PlainText
        text: "Information"
        color: pane.look.foreground
        opacity: 0.6
        font.family: pane.look.fontFamily
        font.pixelSize: Math.round(Style.font.bodySmall * pane.zoom)
        font.weight: Font.Medium
      }
    }

    Repeater {
      model: {
        var rows = pane.detail ? (pane.detail.info || []) : []
        if (!pane.detail || !pane.detail.image) return rows
        return rows.filter(function(r) { return String(r.label || "") !== "Characters" })
      }

      Item {
        required property var modelData
        required property int index
        width: info.width
        height: label.implicitHeight + pane.px(5) * 2

        Rectangle {
          visible: parent.index > 0
          width: parent.width
          height: 1
          color: Util.alpha(pane.look.foreground, 0.08)
        }
        Text {
          id: label
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          textFormat: Text.PlainText
          text: modelData.label
          color: pane.look.foreground
          opacity: 0.6
          font.family: pane.look.fontFamily
          font.pixelSize: Math.round(Style.font.bodySmall * pane.zoom)
        }
        Text {
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width - label.implicitWidth - pane.px(12)
          horizontalAlignment: Text.AlignRight
          textFormat: Text.PlainText
          text: modelData.value
          color: pane.look.foreground
          elide: Text.ElideMiddle
          font.family: pane.look.fontFamily
          font.pixelSize: Math.round(Style.font.bodySmall * pane.zoom)
        }
      }
    }
  }
}
