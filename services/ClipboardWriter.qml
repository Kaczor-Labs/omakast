import QtQuick
import Quickshell.Io

// Copies (and optionally pastes) text without putting it in any process's
// argv, where other local users could read it from /proc. The text goes to
// wl-copy on stdin; the paste is Ctrl+Shift+V in terminals and otherwise
// Shift+Insert, the keystroke omarchy-clipboard-paste-text sends.
//
// A paste is two steps. The copy runs at once; the keystroke goes out when
// the launcher gives the keyboard back, since a key sent sooner would land
// in the launcher itself.
Item {
  id: writer

  // Whether the launcher's surface holds the keyboard; bound by the backend.
  property bool launcherHasKeyboard: false
  property var queued: null
  // A paste whose copy landed and whose keystroke waits for the keyboard.
  property bool awaitingHandoff: false
  signal failed(string message)

  function copy(text, mime) { writer.send({ text: String(text), mime: mime || "", paste: false }) }
  function paste(text, mime) { writer.send({ text: String(text), mime: mime || "", paste: true }) }
  // A file of ours (a Clipboard History image or long text): its path and
  // MIME type are on the command line, never its contents.
  function copyFile(path, mime, paste) { writer.send({ file: String(path), mime: String(mime), paste: !!paste }) }

  function send(item) {
    if (proc.running || keys.running || writer.awaitingHandoff) { writer.queued = item; return }
    proc.paste = !!item.paste
    proc.text = item.file ? "" : item.text
    proc.command = ["bash", "-c", writer.copyScript, "omacast-copy", item.mime || "", item.file || ""]
    proc.stdinEnabled = !item.file
    proc.running = true
  }

  function copied(exitCode) {
    if (exitCode !== 0) writer.failed("Could not copy to the clipboard")
    if (exitCode !== 0 || !proc.paste) { writer.next(); return }
    writer.awaitingHandoff = true
    // The timer only covers a handoff that never reports back.
    if (writer.launcherHasKeyboard) handoffTimeout.restart()
    else writer.sendKeys()
  }

  function sendKeys() {
    if (!writer.awaitingHandoff) return
    writer.awaitingHandoff = false
    handoffTimeout.stop()
    keys.running = true
  }

  function next() {
    var item = writer.queued
    writer.queued = null
    if (item) writer.send(item)
  }

  onLauncherHasKeyboardChanged: if (!writer.launcherHasKeyboard) writer.sendKeys()

  // Constant scripts: no caller text ever reaches the command line. $1 is a
  // MIME type, $2 a file to copy instead of stdin.
  readonly property string copyScript: 'if [[ $2 ]]; then exec wl-copy ${1:+--type "$1"} <"$2"; else exec wl-copy ${1:+--type "$1"}; fi'
  // Copies, then sends the paste keystroke. The writer has copied already
  // and says so with OMACAST_COPIED, which leaves the keystroke.
  // Terminals take Ctrl+Shift+V (SPEC §5.3): most map Shift+Insert to the
  // primary selection, and Herdr passes it to the pane's program.
  readonly property string pasteScript: '[[ ${OMACAST_COPIED:-} ]] || { if [[ $2 ]]; then wl-copy ${1:+--type "$1"} <"$2"; else wl-copy ${1:+--type "$1"}; fi; } || exit
class=$(hyprctl activewindow -j 2>/dev/null | jq -r ".class // empty" 2>/dev/null)
case ${class,,} in
  *alacritty*|*kitty*|foot|footclient|*wezterm*|*ghostty*|*konsole*|*gnome-terminal*|*gnome.terminal*|*ptyxis*|*herdr*)
    wtype -M ctrl -M shift -k v -m shift -m ctrl 2>/dev/null || true ;;
  *) wtype -M shift -k Insert -m shift 2>/dev/null || true ;;
esac'

  Process {
    id: proc
    property string text: ""
    property bool paste: false
    onStarted: {
      if (!proc.stdinEnabled) return
      write(proc.text)
      proc.text = ""
      proc.stdinEnabled = false
    }
    onExited: function(exitCode) { writer.copied(exitCode) }
  }

  Process {
    id: keys
    command: ["bash", "-c", writer.pasteScript, "omacast-paste"]
    environment: ({ OMACAST_COPIED: "1" })
    onExited: writer.next()
  }

  Timer {
    id: handoffTimeout
    interval: 250
    onTriggered: writer.sendKeys()
  }
}
