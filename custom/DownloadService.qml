import QtQuick
import Quickshell
import Quickshell.Io
import "Downloads.js" as Downloads

Item {
  id: service

  required property var store
  required property var backend

  readonly property string workerPath: decodeURIComponent(Qt.resolvedUrl("download-worker.mjs").toString().replace(/^file:\/\//, ""))
  property var statusData: ({ tools: {}, interfaces: [], bondedPair: null, usbmuxdActive: false, netMerge: { installed: false, active: false, summary: "Checking..." }, queue: [], jobs: [], paths: {} })
  property bool refreshing: false
  property string lastError: ""
  property int revision: 0

  signal finished(string style, string title, string detail)

  function _emitChanged() {
    service.revision++
    if (service.backend && service.backend.emit) {
      service.backend.emit("downloads.stateChanged", { revision: service.revision })
    }
  }

  function refreshStatus() {
    if (statusProc.running) return false
    service.refreshing = true
    statusProc.outText = ""
    statusProc.pendingText = JSON.stringify(service.store ? service.store.downloads : {})
    statusProc.command = ["node", service.workerPath, "status"]
    statusProc.stdinEnabled = true
    statusProc.running = true
    return true
  }

  function runCommand(action, inlineSource) {
    var clean = String(action || "").trim()
    var trimmed = String(inlineSource || "").trim()
    if (clean === "bonding-status") {
      service.refreshStatus()
      return { push: { kind: "downloads", title: "Downloads & Distill" } }
    }
    if (clean === "cancel-torrents") {
      service._startAction("cancel-torrents", "")
      return { close: true, toast: { style: "success", title: "Stopping active torrents…" } }
    }
    if (clean === "run-distill") {
      var payload = JSON.stringify({ config: service.store ? service.store.downloads : {} })
      service._startAction("distill-run", payload)
      return { close: true, hud: "Running Distill Queue…" }
    }
    if (trimmed) {
      return service._dispatchWithSource(clean, trimmed)
    }
    // No inline URL argument: read clipboard cleanly over stdout -> worker stdin (never argv).
    clipReadProc.pendingAction = clean
    clipReadProc.outText = ""
    clipReadProc.running = false
    clipReadProc.running = true
    return clean === "queue-link"
      ? { toast: { style: "success", title: "Reading clipboard links…" } }
      : { close: true, hud: "Starting download…" }
  }

  function _dispatchWithSource(action, sourceText) {
    if (!String(sourceText || "").trim()) {
      var err = "Clipboard is empty — copy a link first"
      service.lastError = err
      service.finished("failure", err, "")
      return { toast: { style: "failure", title: err } }
    }
    if (action === "queue-link") {
      service._startAction("queue-add", String(sourceText))
      return { close: true, hud: "Link queued for Distill" }
    }
    var payload = JSON.stringify({
      kind: action,
      source: String(sourceText),
      config: service.store ? service.store.downloads : {}
    })
    service._startAction("run", payload)
    return { close: true, hud: action === "transcript" ? "Started transcript (captions or local STT)" : ("Started " + action + " download") }
  }

  function queueMutate(subcmd, arg) {
    var argv = arg ? ["node", service.workerPath, subcmd, String(arg)] : ["node", service.workerPath, subcmd]
    mutateProc.outText = ""
    mutateProc.command = argv
    mutateProc.running = false
    mutateProc.running = true
  }

  function _startAction(subcmd, stdinPayload) {
    var comp = jobRunnerComponent.createObject(service, {
      workerPath: service.workerPath,
      subcmd: subcmd,
      stdinPayload: stdinPayload
    })
    if (!comp) service.lastError = "Could not spawn download runner"
  }

  Component.onCompleted: service.refreshStatus()

  Connections {
    target: service.store
    ignoreUnknownSignals: true
    function onDownloadsChanged() { service.refreshStatus() }
  }

  Component {
    id: jobRunnerComponent
    Process {
      id: runner
      property string workerPath: ""
      property string subcmd: ""
      property string stdinPayload: ""
      property string outText: ""
      property string errText: ""
      command: ["node", workerPath, subcmd]
      stdinEnabled: stdinPayload.length > 0
      stdout: StdioCollector { onStreamFinished: runner.outText = String(text || "") }
      stderr: StdioCollector { onStreamFinished: runner.errText = String(text || "") }
      onStarted: {
        if (runner.stdinEnabled) {
          write(runner.stdinPayload)
          runner.stdinPayload = ""
          runner.stdinEnabled = false
        }
      }
      onExited: function(exitCode) {
        var parsed = null
        try { parsed = JSON.parse(runner.outText || "{}") } catch (e) {}
        if (exitCode !== 0 || (parsed && parsed.ok === false)) {
          var msg = (parsed && parsed.error) || runner.errText.trim() || ("Worker failed (" + exitCode + ")")
          service.lastError = msg
          service.finished("failure", "Download failed", msg)
        } else {
          service.lastError = ""
          var title = runner.subcmd === "queue-add"
            ? ("Queued " + ((parsed && parsed.addedCount) || 0) + " link(s)")
            : (runner.subcmd === "distill-run"
                ? ("Distill: " + ((parsed && parsed.succeeded) || 0) + " saved")
                : "Download finished")
          service.finished("success", title, "")
        }
        service.refreshStatus()
        runner.destroy()
      }
      Component.onCompleted: runner.running = true
    }
  }

  Process {
    id: clipReadProc
    property string pendingAction: ""
    property string outText: ""
    command: ["wl-paste", "--no-newline"]
    stdout: StdioCollector { onStreamFinished: clipReadProc.outText = String(text || "") }
    onExited: function() {
      var act = clipReadProc.pendingAction
      var txt = clipReadProc.outText
      clipReadProc.pendingAction = ""
      clipReadProc.outText = ""
      if (act) service._dispatchWithSource(act, txt)
    }
  }

  Process {
    id: statusProc
    property string pendingText: ""
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: statusProc.outText = String(text || "") }
    onStarted: {
      if (statusProc.stdinEnabled) {
        write(statusProc.pendingText)
        statusProc.pendingText = ""
        statusProc.stdinEnabled = false
      }
    }
    onExited: function(exitCode) {
      service.refreshing = false
      if (exitCode === 0 && statusProc.outText) {
        try {
          service.statusData = JSON.parse(statusProc.outText)
          service.lastError = ""
          service._emitChanged()
        } catch (e) {
          service.lastError = "Invalid status JSON"
        }
      }
    }
  }

  Process {
    id: mutateProc
    property string outText: ""
    stdout: StdioCollector { onStreamFinished: mutateProc.outText = String(text || "") }
    onExited: function() { service.refreshStatus() }
  }
}
