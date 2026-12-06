import QtQuick
import qs.Commons

// A form row that binds one global shortcut id. It reads the binding and its
// conflicts from the bridge and writes through custom.setHotkey/removeHotkey.
SettingRow {
  id: root

  required property var bridge
  property var settingsWindow: null
  property string hotkeyId: ""
  // Optional function(id) -> display name, for the conflict tooltip.
  property var describe: null

  readonly property string combo: String((root.bridge && root.bridge.hotkeys && root.bridge.hotkeys[root.hotkeyId]) || "")
  readonly property var rivals: {
    var map = (root.bridge && root.bridge.conflicts) || ({})
    var mine = root.combo
    if (!mine) return []
    var list = map[mine]
    if (!Array.isArray(list)) {
      var lower = mine.toLowerCase()
      for (var key in map) {
        if (String(key).toLowerCase() === lower) {
          list = map[key]
          break
        }
      }
    }
    if (!Array.isArray(list)) return []
    var out = []
    for (var i = 0; i < list.length; i++) {
      if (list[i] !== root.hotkeyId) out.push(root.describe ? root.describe(String(list[i])) : String(list[i]))
    }
    return out
  }

  function toast(style, message) {
    if (root.settingsWindow && typeof root.settingsWindow.showToast === "function") {
      root.settingsWindow.showToast(style, String(message || ""))
    }
  }

  function write(method, payload, doneMessage, failMessage) {
    if (!root.bridge || !root.bridge.backend) return
    var r = root.bridge.backend.callSync(method, payload)
    if (!r || !r.ok) {
      root.toast("failure", (r && r.error) || failMessage)
      return
    }
    if (r.data && r.data.lastHotkeyError) root.toast("failure", r.data.lastHotkeyError)
    else root.toast("success", doneMessage)
  }

  title: "Shortcut"

  HotkeyRecorder {
    combo: root.combo
    displayHyperSymbol: !root.bridge || root.bridge.displayHyperSymbol !== false
    hasConflict: root.rivals.length > 0
    conflictText: "Conflicts with: " + root.rivals.join(", ")
    onRecorded: function(combo) { root.write("custom.setHotkey", { id: root.hotkeyId, combo: combo }, "Hotkey updated", "Failed to set hotkey") }
    onCleared: root.write("custom.removeHotkey", { id: root.hotkeyId }, "Hotkey cleared", "Failed to remove hotkey")
  }
}
