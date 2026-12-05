import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "../components" as Components

Item {
  id: root

  required property var bridge
  required property var settingsWindow

  property var stateData: ({})
  property int _syncTick: 0
  property bool _dirty: false

  readonly property var features: (bridge && bridge.features) ? bridge.features : ({})
  readonly property var dl: (bridge && bridge.downloads) ? bridge.downloads : ({
    downloadDir: "",
    markdownDir: "",
    distillDir: "",
    fastDownloads: true,
    timestamps: false,
    audioFormat: "m4a",
    bonding: true
  })
  readonly property var statusData: {
    var _ = root._syncTick
    return (bridge && bridge.downloadStatus) ? bridge.downloadStatus : ({})
  }
  readonly property var tools: statusData.tools || ({})
  readonly property var interfaces: Array.isArray(statusData.interfaces) ? statusData.interfaces : []
  readonly property var bondedPair: statusData.bondedPair || null
  readonly property var netMerge: statusData.netMerge || ({})
  readonly property var queueItems: Array.isArray(statusData.queue) ? statusData.queue : []
  readonly property var jobs: Array.isArray(statusData.jobs) ? statusData.jobs : []
  readonly property var resolvedPaths: statusData.paths || ({})

  function showToast(style, msg) {
    if (root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      root.settingsWindow.showToast(style, String(msg || ""))
    }
  }

  function refresh() {
    if (root.bridge && typeof root.bridge.refreshDownloadStatus === "function") {
      root.bridge.refreshDownloadStatus()
    }
    root._syncTick++
  }

  function saveFeature(key, enabled) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setFeature", { key: key, enabled: enabled })
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to update feature")
      return
    }
    root._syncTick++
  }

  function saveDownloads(patch) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync("custom.setDownloads", patch)
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to update Downloads settings")
      return
    }
    root._syncTick++
  }

  function saveDirs() {
    root.saveDownloads({
      downloadDir: dlDirField.text.trim(),
      markdownDir: mdDirField.text.trim(),
      distillDir: distillDirField.text.trim()
    })
    root.showToast("success", "Download folders saved")
  }

  Component.onCompleted: root.refresh()
  onVisibleChanged: if (root.visible) { root._dirty = false; root.refresh() }

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onRevisionChanged() { root._syncTick++ }
    function onDownloadStatusChanged() { root._syncTick++ }
  }

  Flickable {
    id: flick
    anchors.fill: parent
    contentWidth: width
    contentHeight: contentCol.implicitHeight + Style.space(40)
    boundsBehavior: Flickable.StopAtBounds
    clip: true

    WheelScroll { flickable: flick; stepHeight: Style.space(44) }

    ScrollBar.vertical: ScrollBar {
      policy: ScrollBar.AsNeeded
      background: Item {}
      contentItem: Rectangle {
        implicitWidth: Style.space(6)
        radius: width / 2
        color: Util.alpha(Commons.Color.menu.text, parent.pressed ? 0.45 : (parent.hovered ? 0.30 : 0.16))
      }
    }

    ColumnLayout {
      id: contentCol
      x: Style.space(24)
      y: Style.space(20)
      width: Math.max(0, flick.width - Style.space(48))
      spacing: Style.space(16)

      Components.SectionCard {
        title: "Modules"
        subtitle: "Media, webpage, Distill queue, and aria2c torrent commands"

        Components.SettingRow {
          title: "Downloads (Video, Audio, Transcript, Webpage)"
          subtitle: "Save video/audio via yt-dlp, captions as Markdown, and webpages via rsrc / firecrawl-local"

          Components.ToggleSwitch {
            checked: root.features.downloads !== false
            onToggled: function(v) { root.saveFeature("downloads", v) }
          }
        }

        Components.SettingRow {
          title: "Distill Batch Queue"
          subtitle: "Queue links from clipboard or argument and process them into Distill/Raw"

          Components.ToggleSwitch {
            checked: root.features.distill !== false
            onToggled: function(v) { root.saveFeature("distill", v) }
          }
        }

        Components.SettingRow {
          title: "Torrents (aria2c)"
          subtitle: "Download magnets and .torrent files with --seed-time=0"

          Components.ToggleSwitch {
            checked: root.features.torrents !== false
            onToggled: function(v) { root.saveFeature("torrents", v) }
          }
        }
      }

      Components.SectionCard {
        title: "Options & Paths"
        subtitle: "Leave paths empty to use standard XDG defaults under ~/Downloads"

        Components.SettingRow {
          title: "Fast Downloads (aria2c)"
          subtitle: "Use multi-connection aria2c external downloader for yt-dlp video/audio"

          Components.ToggleSwitch {
            checked: root.dl.fastDownloads !== false
            onToggled: function(v) { root.saveDownloads({ fastDownloads: v }) }
          }
        }

        Components.SettingRow {
          title: "Use Wi-Fi + Plugged-In iPhone Together"
          subtitle: "Pass --multiple-interface=<wifi>,<iphone> when both connections have usable IPv4"

          Components.ToggleSwitch {
            checked: root.dl.bonding !== false
            onToggled: function(v) { root.saveDownloads({ bonding: v }) }
          }
        }

        Components.SettingRow {
          title: "Include Timestamps in Transcripts"
          subtitle: "Prepend [HH:MM:SS] markers to folded subtitle cues"

          Components.ToggleSwitch {
            checked: root.dl.timestamps === true
            onToggled: function(v) { root.saveDownloads({ timestamps: v }) }
          }
        }

        Components.SettingRow {
          title: "Audio Format"
          subtitle: "Target container for Download Audio"

          Components.SegmentedPicker {
            options: [
              { value: "m4a", label: "M4A" },
              { value: "mp3", label: "MP3" },
              { value: "opus", label: "Opus" }
            ]
            currentValue: root.dl.audioFormat || "m4a"
            onSelected: function(v) { root.saveDownloads({ audioFormat: v }) }
          }
        }

        Components.SettingRow {
          title: "Downloads Folder"
          subtitle: root.resolvedPaths.downloadDir || "~/Downloads"

          Rectangle {
            implicitWidth: Style.space(220)
            implicitHeight: Style.space(30)
            Layout.preferredWidth: implicitWidth
            Layout.minimumWidth: implicitWidth
            Layout.preferredHeight: implicitHeight
            radius: Style.cornerRadius
            color: Util.alpha(Commons.Color.menu.text, 0.05)
            border.width: 1
            border.color: dlDirField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

            TextInput {
              id: dlDirField
              anchors.fill: parent
              anchors.leftMargin: Style.space(8)
              anchors.rightMargin: Style.space(8)
              verticalAlignment: TextInput.AlignVCenter
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
              clip: true
              text: root.dl.downloadDir || ""
            }
          }
        }

        Components.SettingRow {
          title: "Markdown Folder"
          subtitle: root.resolvedPaths.markdownDir || "~/Downloads/Markdown"

          Rectangle {
            implicitWidth: Style.space(220)
            implicitHeight: Style.space(30)
            Layout.preferredWidth: implicitWidth
            Layout.minimumWidth: implicitWidth
            Layout.preferredHeight: implicitHeight
            radius: Style.cornerRadius
            color: Util.alpha(Commons.Color.menu.text, 0.05)
            border.width: 1
            border.color: mdDirField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

            TextInput {
              id: mdDirField
              anchors.fill: parent
              anchors.leftMargin: Style.space(8)
              anchors.rightMargin: Style.space(8)
              verticalAlignment: TextInput.AlignVCenter
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
              clip: true
              text: root.dl.markdownDir || ""
            }
          }
        }

        Components.SettingRow {
          title: "Distill Folder"
          subtitle: root.resolvedPaths.distillDir || "~/Downloads/Distill/Raw"

          Rectangle {
            implicitWidth: Style.space(220)
            implicitHeight: Style.space(30)
            Layout.preferredWidth: implicitWidth
            Layout.minimumWidth: implicitWidth
            Layout.preferredHeight: implicitHeight
            radius: Style.cornerRadius
            color: Util.alpha(Commons.Color.menu.text, 0.05)
            border.width: 1
            border.color: distillDirField.activeFocus ? Commons.Color.menu.selectedText : Util.alpha(Commons.Color.menu.text, 0.14)

            TextInput {
              id: distillDirField
              anchors.fill: parent
              anchors.leftMargin: Style.space(8)
              anchors.rightMargin: Style.space(8)
              verticalAlignment: TextInput.AlignVCenter
              color: Commons.Color.menu.text
              font.family: Style.font.menuFamily
              font.pixelSize: Style.font.caption
              clip: true
              text: root.dl.distillDir || ""
            }
          }

          Components.ActionButton {
            text: "Save Paths"
            onClicked: root.saveDirs()
          }
        }
      }

      Components.SectionCard {
        title: "Network Bonding & Tools"
        subtitle: "Live Linux Wi-Fi + iPhone USB (ipheth/usbmuxd) & net-merge detection"

        Components.SettingRow {
          title: "aria2c Multi-Interface Bonding"
          subtitle: root.bondedPair
            ? ("Ready: " + root.bondedPair.wifi + " (" + root.bondedPair.wifiIp + ") + " + root.bondedPair.iphone + " (" + root.bondedPair.iphoneIp + ")")
            : "Single link (plug in iPhone with Personal Hotspot over USB + Trust to bond)"

          Components.ActionButton {
            text: "Refresh"
            onClicked: root.refresh()
          }
        }

        Components.SettingRow {
          title: "net-merge"
          subtitle: root.netMerge.summary || "Not detected"

          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: root.netMerge.installed ? (root.netMerge.active ? "Running" : "Installed") : "Missing"
            color: root.netMerge.active ? Commons.Color.menu.selectedText : Commons.Color.muted
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
            font.weight: Font.Medium
          }
        }

        Components.SettingRow {
          title: "iPhone USB Tether Stack (usbmuxd)"
          subtitle: "Socket-activated daemon for USB iPhone Trust & Personal Hotspot Ethernet (ipheth)"

          Text {
            anchors.verticalCenter: parent.verticalCenter
            textFormat: Text.PlainText
            text: root.statusData.usbmuxdActive ? "Active" : (root.tools.usbmuxd ? "Ready (on plug)" : "Missing")
            color: root.statusData.usbmuxdActive ? Commons.Color.menu.selectedText : Commons.Color.muted
            font.family: Style.font.menuFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        Components.SettingRow {
          title: "Backends Installed"
          subtitle: [
            "yt-dlp: " + (root.tools["yt-dlp"] ? "ok" : "missing"),
            "ffmpeg: " + (root.tools.ffmpeg ? "ok" : "missing"),
            "aria2c: " + (root.tools.aria2c ? "ok" : "missing"),
            "rsrc: " + (root.tools.rsrc ? "ok" : "missing"),
            "firecrawl-local: " + (root.tools["firecrawl-local"] ? "ok" : "missing")
          ].join("  \u00B7  ")
        }
      }

      Components.SectionCard {
        title: "Distill Queue & Recent Jobs"
        subtitle: root.queueItems.length + " in queue  \u00B7  " + root.jobs.length + " recent jobs"

        RowLayout {
          Layout.fillWidth: true
          spacing: Style.space(8)

          Components.ActionButton {
            text: "Run Distill"
            enabled: root.queueItems.some(function(x) { return x && x.status === "queued" })
            onClicked: if (root.bridge) root.bridge.runDownloadCommand("run-distill", "")
          }

          Components.ActionButton {
            text: "Cancel Torrents"
            onClicked: if (root.bridge) root.bridge.runDownloadCommand("cancel-torrents", "")
          }

          Components.ActionButton {
            text: "Clear Done"
            onClicked: if (root.bridge) root.bridge.mutateDownloadQueue("queue-clear-done", "")
          }
        }
      }
    }
  }
}
