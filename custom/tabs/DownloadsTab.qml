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
  readonly property var transcriber: (tools.transcriber && typeof tools.transcriber === "object") ? tools.transcriber : ({})
  readonly property string transcriberLabel: {
    var t = root.transcriber
    if (!t.available) return ""
    var detail = [String(t.model || ""), t.quantization].filter(function(x) { return x }).join(" ")
    return String(t.engine || "local") + (detail ? " (" + detail + ")" : "")
  }
  readonly property var interfaces: Array.isArray(statusData.interfaces) ? statusData.interfaces : []
  readonly property var bondedPair: statusData.bondedPair || null
  readonly property var netMerge: statusData.netMerge || ({})
  readonly property var queueItems: Array.isArray(statusData.queue) ? statusData.queue : []
  readonly property var jobs: Array.isArray(statusData.jobs) ? statusData.jobs : []
  readonly property var resolvedPaths: statusData.paths || ({})
  readonly property bool statusLoaded: root.tools["yt-dlp"] !== undefined
  readonly property var missingCore: ["yt-dlp", "ffmpeg"].filter(function(n) { return !root.tools[n] })
  readonly property var missingOptional: ["aria2c", "rsrc", "firecrawl-local"].filter(function(n) { return !root.tools[n] })
    .concat(root.transcriber.available ? [] : ["local-stt"])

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
    if (!root.bridge || !root.bridge.backend) return false
    var r = root.bridge.backend.callSync("custom.setDownloads", patch)
    if (!r || !r.ok) {
      root.showToast("failure", (r && r.error) || "Failed to update Downloads settings")
      return false
    }
    root._syncTick++
    return true
  }

  function saveDirs() {
    if (!root.saveDownloads({
      downloadDir: dlDirField.text.trim(),
      markdownDir: mdDirField.text.trim(),
      distillDir: distillDirField.text.trim()
    })) return
    root.showToast("success", "Download folders saved")
  }

  function countLabel(n, noun) {
    return n + " " + noun + (n === 1 ? "" : "s")
  }

  Component.onCompleted: root.refresh()
  onVisibleChanged: if (root.visible) { root._dirty = false; root.refresh() }

  Connections {
    target: root.bridge || null
    ignoreUnknownSignals: true
    function onCustomRevisionChanged() { root._syncTick++ }
    function onDownloadStatusChanged() { root._syncTick++ }
  }

  Flickable {
    id: flick
    anchors.fill: parent
    contentWidth: width
    contentHeight: contentCol.implicitHeight + Style.space(32)
    boundsBehavior: Flickable.StopAtBounds
    clip: true

    WheelScroll { flickable: flick; stepHeight: Style.space(46) }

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
      y: Style.space(4)
      width: Math.max(0, flick.width - Style.space(48))
      spacing: Style.space(22)

      Components.Notice {
        visible: root.statusLoaded && root.missingCore.length > 0
        tone: "urgent"
        title: "Downloads cannot run"
        text: "Not installed: " + root.missingCore.join(", ")

        Components.ActionButton {
          text: "Refresh"
          onClicked: root.refresh()
        }
      }

      Components.SectionCard {
        title: "Modules"

        Components.SettingRow {
          title: "Downloads"
          subtitle: "Video, audio, transcripts and webpages as Markdown"

          Components.ToggleSwitch {
            checked: root.features.downloads !== false
            onToggled: function(v) { root.saveFeature("downloads", v) }
          }
        }

        Components.SettingRow {
          title: "Distill Batch Queue"
          subtitle: "Queue links and files, then process them in one batch"

          Components.ToggleSwitch {
            checked: root.features.distill !== false
            onToggled: function(v) { root.saveFeature("distill", v) }
          }
        }

        Components.SettingRow {
          title: "Torrents"
          subtitle: "Magnets and .torrent files through aria2c, no seeding"

          Components.ToggleSwitch {
            checked: root.features.torrents !== false
            onToggled: function(v) { root.saveFeature("torrents", v) }
          }
        }
      }

      Components.SectionCard {
        title: "Options & Paths"
        footer: "Empty paths use the XDG defaults under ~/Downloads."

        Components.SettingRow {
          title: "Fast Downloads"
          subtitle: "Multi-connection aria2c for yt-dlp video and audio"

          Components.ToggleSwitch {
            checked: root.dl.fastDownloads !== false
            onToggled: function(v) { root.saveDownloads({ fastDownloads: v }) }
          }
        }

        Components.SettingRow {
          title: "Bond Wi-Fi and iPhone USB"
          subtitle: "Uses both links when each has IPv4"

          Components.ToggleSwitch {
            checked: root.dl.bonding !== false
            onToggled: function(v) { root.saveDownloads({ bonding: v }) }
          }
        }

        Components.SettingRow {
          title: "Transcript Timestamps"
          subtitle: "Adds [HH:MM:SS] markers to captions and local speech-to-text"

          Components.ToggleSwitch {
            checked: root.dl.timestamps === true
            onToggled: function(v) { root.saveDownloads({ timestamps: v }) }
          }
        }

        Components.SettingRow {
          title: "Audio Format"
          subtitle: "Container for Download Audio"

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
          monoSubtitle: true
          subtitleLines: 1

          Components.FormField {
            id: dlDirField
            width: Style.space(220)
            mono: true
            placeholderText: "Default"
            text: root.dl.downloadDir || ""
          }
        }

        Components.SettingRow {
          title: "Markdown Folder"
          subtitle: root.resolvedPaths.markdownDir || "~/Downloads/Markdown"
          monoSubtitle: true
          subtitleLines: 1

          Components.FormField {
            id: mdDirField
            width: Style.space(220)
            mono: true
            placeholderText: "Default"
            text: root.dl.markdownDir || ""
          }
        }

        Components.SettingRow {
          title: "Distill Folder"
          subtitle: root.resolvedPaths.distillDir || "~/Downloads/Distill/Raw"
          monoSubtitle: true
          subtitleLines: 1

          Components.FormField {
            id: distillDirField
            width: Style.space(220)
            mono: true
            placeholderText: "Default"
            text: root.dl.distillDir || ""
          }
        }

        Components.SettingRow {
          title: "Folders"

          Components.ActionButton {
            text: "Save Paths"
            primary: true
            onClicked: root.saveDirs()
          }
        }
      }

      Components.SectionCard {
        title: "Network & Tools"

        Components.SettingRow {
          title: "Multi-Interface Bonding"
          subtitle: root.bondedPair
            ? (root.bondedPair.wifi + " (" + root.bondedPair.wifiIp + ") + " + root.bondedPair.iphone + " (" + root.bondedPair.iphoneIp + ")")
            : "Plug in an iPhone with Personal Hotspot over USB to bond"
          subtitleLines: 1
          value: root.bondedPair ? "Ready" : "Single link"
          valueColor: root.bondedPair ? Commons.Color.menu.selectedText : Commons.Color.muted

          Components.ActionButton {
            text: "Refresh"
            onClicked: root.refresh()
          }
        }

        Components.SettingRow {
          title: "net-merge"
          subtitle: root.netMerge.summary || (root.statusLoaded ? "Not detected" : "")
          subtitleLines: 1
          value: !root.statusLoaded
            ? "Checking…"
            : (root.netMerge.installed ? (root.netMerge.active ? "Running" : "Installed") : "Missing")
          valueColor: !root.statusLoaded
            ? Commons.Color.muted
            : (root.netMerge.active
              ? Commons.Color.menu.selectedText
              : (root.netMerge.installed ? Commons.Color.muted : Commons.Color.warning))
        }

        Components.SettingRow {
          title: "iPhone USB Tether"
          subtitle: "usbmuxd daemon for iPhone Trust and Personal Hotspot over USB"
          value: !root.statusLoaded
            ? "Checking…"
            : (root.statusData.usbmuxdActive ? "Active" : (root.tools.usbmuxd ? "Ready on plug" : "Missing"))
          valueColor: !root.statusLoaded
            ? Commons.Color.muted
            : (root.statusData.usbmuxdActive
              ? Commons.Color.menu.selectedText
              : (root.tools.usbmuxd ? Commons.Color.muted : Commons.Color.warning))
        }

        Components.SettingRow {
          title: "Local Speech-to-Text"
          subtitle: root.transcriber.available
            ? (root.transcriberLabel + " · offline fallback for transcripts and Distill")
            : (root.statusLoaded
              ? (root.transcriber.error || "omacast-transcribe is not installed")
              : "Offline fallback for transcripts and Distill")
          subtitleLines: 2
          value: !root.statusLoaded
            ? "Checking…"
            : (root.transcriber.available ? "Ready" : "Missing")
          valueColor: !root.statusLoaded
            ? Commons.Color.muted
            : (root.transcriber.available ? Commons.Color.menu.selectedText : Commons.Color.warning)
        }

        Components.SettingRow {
          title: "Backends"
          subtitle: "yt-dlp, ffmpeg, aria2c, rsrc, firecrawl-local, local-stt"
          value: !root.statusLoaded
            ? "Checking…"
            : (root.missingCore.length + root.missingOptional.length === 0 ? "All installed" : "Missing")
          valueColor: root.statusLoaded && root.missingCore.length + root.missingOptional.length > 0
            ? Commons.Color.warning
            : Commons.Color.muted

          Repeater {
            model: root.statusLoaded ? root.missingCore.concat(root.missingOptional) : []

            Components.Badge {
              required property string modelData
              anchors.verticalCenter: parent.verticalCenter
              tone: "warning"
              mono: true
              text: modelData
            }
          }
        }
      }

      Components.SectionCard {
        title: "Distill Queue"
        footer: root.queueItems.length + " in queue  ·  " + root.countLabel(root.jobs.length, "recent job")

        Components.SettingRow {
          title: "Queue"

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
