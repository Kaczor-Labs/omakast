import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons
import "core/Rpc.js" as Rpc
import "core/Paths.js" as Paths
import "core/Log.js" as Log
import "core/Schema.js" as Schema
import "core/Ranker.js" as Ranker
import "core/FleaSearch.js" as FleaSearch
import "core/Frecency.js" as Frecency
import "core/OmarchyMenu.js" as OmarchyMenu
import "core/RootSearch.js" as RootSearch
import "core/Calculator.js" as Calculator
import "core/ClipboardHistory.js" as ClipboardHistory
import "core/Themes.js" as Themes
import "core/Emoji.js" as Emoji
import "core/ScriptCommands.js" as ScriptCommands
import "custom/CustomConfig.js" as CustomConfig // [omakast-seam]
import "custom/OmarchyExtras.js" as OmarchyExtras // [omakast-seam]
import "custom/PasswordGenerator.js" as PasswordGenerator // [omakast-seam]
import "custom/EditorCommands.js" as EditorCommands // [omakast-seam]
import "services"

Item {
  id: backend

  readonly property string version: "0.1.0"
  readonly property var paths: Paths.resolve(function(name) { return Quickshell.env(name) })
  readonly property string desktop: Quickshell.env("HYPRLAND_INSTANCE_SIGNATURE") ? "hyprland" : "unknown"

  property var appLibrary: null
  property var summon: null
  // Whether the launcher window holds the keyboard; AppFocuser waits for it
  // to let go before focusing an app's window.
  property bool launcherHasKeyboard: false

  property var config: Schema.withConfigDefaults(null)
  property bool directoriesReady: false
  readonly property bool ready: directoriesReady && settingsStore.loaded && frecencyStore.loaded && calculatorStore.loaded && emojiStore.loaded

  readonly property var registry: Rpc.createRegistry()
  readonly property double startedAt: Date.now()
  readonly property var deps: ({ Ranker: Ranker, Frecency: Frecency, OmarchyMenu: OmarchyMenu })

  property var candidates: []
  property var candidatesById: ({})
  property int candidatesRevision: 0
  property var customFeatures: CustomConfig.DEFAULTS.features // [omakast-seam]
  property var allCandidates: [] // [omakast-seam]
  property var customBridge: null // [omakast-seam]
  readonly property int customQuicklinksRevision: customBridge ? customBridge.quicklinksRevision : 0 // [omakast-seam]
  readonly property int customSnippetsRevision: customBridge ? customBridge.snippetsRevision : 0 // [omakast-seam]
  onCustomFeaturesChanged: rebuildTimer.restart() // [omakast-seam]
  onCustomQuicklinksRevisionChanged: rebuildTimer.restart() // [omakast-seam]
  onCustomSnippetsRevisionChanged: rebuildTimer.restart() // [omakast-seam]
  readonly property bool loading: menuSource.loading || themeSource.loading || nativeSearch.pending !== null || emojiSearch.pending !== null
  // Bumped when exchange rates or zone offsets arrive, so an open
  // calculator row re-evaluates.
  readonly property int calculatorRevision: (calculatorData.rates ? 1 : 0) + calculatorData.ratesFetchedAt + calculatorData.zonesAt

  signal notification(string method, var data)


  function call(method, data) { return Rpc.call(backend.registry, method, data) }
  function callSync(method, data) { return Rpc.callSync(backend.registry, method, data) }
  function cancelSearch() { nativeSearch.cancel(); emojiSearch.cancel(); backend._passwordPending = null }

  function searchAsync(data, callback) {
    nativeSearch.cancel()
    // [omakast-seam] A new search takes over: an earlier one still waiting for random bytes gets no answer.
    backend._passwordPending = null
    var query = String(data && data.query || "").trim()
    var view = data && data.view
    // [omakast-seam] New passwords need fresh random bytes: the answer waits for them.
    if (view && view.kind === OmarchyExtras.PASSWORD_VIEW && backend.passwordStale) {
      backend._passwordPending = { data: data, callback: callback }
      if (!entropyProc.running) {
        // Half an answer left by an earlier run must not pair with this run's other half.
        entropyProc.hex = null
        entropyProc.exitCodeVal = null
        entropyProc.running = true
      }
      return
    }
    if (query && view && view.kind === "emoji") {
      emojiSearch.search(Ranker.transliterate(query.toLowerCase()), "medium", function(matches) {
        callback(backend.callSync("rootSearch.search", Object.assign({}, data, { fleaHits: matches })))
      })
      return
    }
    if (!query || (view && view.kind !== "root")) {
      callback(backend.callSync("rootSearch.search", data))
      return
    }
    nativeSearch.search(Ranker.transliterate(query.toLowerCase()), backend.searchContext().sensitivity, function(matches) {
      callback(backend.callSync("rootSearch.search", Object.assign({}, data, { fleaHits: matches })))
    })
  }

  NativeSearch {
    id: nativeSearch
    onFailed: function(message) { backend.log("warning", "search", message) }
  }

  // A second flea helper over the emoji list; null hits fall back to Emoji.matchScore.
  NativeSearch {
    id: emojiSearch
    ids: backend.emoji.list.map(function(e) { return e.symbol })
    entries: FleaSearch.entries(Emoji.searchEntries(backend.emoji.list), Ranker.transliterate)
    onFailed: function(message) { backend.log("warning", "emoji-search", message) }
  }
  function subscribe(method, callback) { return Rpc.subscribe(backend.registry, method, callback) }

  function emit(method, data) {
    Rpc.emit(backend.registry, method, data, function(m, error) {
      backend.log("error", "rpc", "subscriber of " + m + " threw: " + error)
    })
    backend.notification(method, data)
  }

  function log(level, category, message, metadata) {
    if (!Log.shouldLog(level, backend.config.logLevel)) return
    var line = Log.format(level, category, message, metadata)
    var i = Log.levelIndex(level)
    if (i >= Log.levelIndex("error")) console.error(line)
    else if (i >= Log.levelIndex("warning")) console.warn(line)
    else if (i >= Log.levelIndex("info")) console.info(line)
    else console.log(line)
  }


  function appEntries() {
    if (backend.appLibrary) return backend.appLibrary.sortedEntries("").map(function(row) { return row.entry })
    return (DesktopEntries.applications.values || []).filter(function(e) { return !e.noDisplay })
  }

  function rebuildCandidates() {
    var next = []
    var apps = backend.appEntries()
    for (var i = 0; i < apps.length; i++) if (apps[i] && apps[i].id) next.push(RootSearch.appCandidate(apps[i]))
    next = next.concat(RootSearch.menuCandidates(menuSource.tree, menuSource.guards, menuSource.providerItems, backend.deps))
    for (var b = 0; b < RootSearch.BUILTINS.length; b++) next.push(RootSearch.builtinCandidate(RootSearch.BUILTINS[b]))
    next.push(RootSearch.builtinCandidate(CustomConfig.SETTINGS_BUILTIN)) // [omakast-seam]
    next.push(RootSearch.builtinCandidate(CustomConfig.SWITCH_WINDOWS_BUILTIN)) // [omakast-seam]
    next.push(RootSearch.builtinCandidate(CustomConfig.SEARCH_SNIPPETS_BUILTIN)) // [omakast-seam]
    next.push(RootSearch.builtinCandidate(CustomConfig.PASTE_PLAIN_TEXT_BUILTIN)) // [omakast-seam]
    next.push(RootSearch.builtinCandidate(CustomConfig.QUIT_PROTECTION_BUILTIN)) // [omakast-seam]
    next.push(RootSearch.builtinCandidate(CustomConfig.DICTATION_BUILTIN)) // [omakast-seam]
    next = next.concat(EditorCommands.commands().map(RootSearch.builtinCandidate)) // [omakast-seam]
    next = next.concat(CustomConfig.SPOTIFY_BUILTINS.map(RootSearch.builtinCandidate)) // [omakast-seam]
    next = next.concat(CustomConfig.TAILNET_BUILTINS.map(RootSearch.builtinCandidate)) // [omakast-seam]
    next = next.concat(CustomConfig.KBD_BACKLIGHT_BUILTINS.map(RootSearch.builtinCandidate)) // [omakast-seam]
    next = next.concat(OmarchyExtras.commands()) // [omakast-seam]
    if (backend.customBridge && typeof backend.customBridge.quicklinkCandidates === "function") { // [omakast-seam]
      next = next.concat(backend.customBridge.quicklinkCandidates()) // [omakast-seam]
    } // [omakast-seam]
    if (backend.customBridge && typeof backend.customBridge.snippetCandidates === "function") { // [omakast-seam]
      next = next.concat(backend.customBridge.snippetCandidates()) // [omakast-seam]
    } // [omakast-seam]
    if (backend.customBridge && typeof backend.customBridge.windowManagementCandidates === "function") { // [omakast-seam]
      next = next.concat(backend.customBridge.windowManagementCandidates()) // [omakast-seam]
    } // [omakast-seam]
    if (backend.customBridge && typeof backend.customBridge.downloadCandidates === "function") { // [omakast-seam]
      next = next.concat(backend.customBridge.downloadCandidates()) // [omakast-seam]
    } // [omakast-seam]
    // A built-in that replaces an Omarchy command hides that command.
    var superseded = ({})
    RootSearch.BUILTINS.forEach(function(d) { (d.supersedes || []).forEach(function(id) { superseded[id] = true }) })
    next = next.filter(function(c) { return !superseded[c.id] })
    for (var s = 0; s < scriptSource.commands.length; s++) next.push(ScriptCommands.candidate(scriptSource.commands[s]))
    backend.allCandidates = next.slice() // [omakast-seam]
    var byId = ({})
    for (var j = 0; j < next.length; j++) byId[next[j].id] = next[j]
    next = next.filter(function(c) { return CustomConfig.isCandidateEnabled(c, backend.customFeatures) }) // [omakast-seam]
    var entries = FleaSearch.entries(next, Ranker.transliterate)
    var entriesJson = JSON.stringify(entries)
    backend.candidates = next
    backend.candidatesById = byId
    // Entries carry no ids, so the ids always follow the candidates. Only new
    // entries make the helper reindex (and answer a search in flight with null).
    nativeSearch.ids = next.map(function(c) { return c.id })
    if (entriesJson !== backend.lastEntriesJson) {
      backend.lastEntriesJson = entriesJson
      nativeSearch.entries = entries
    }
    backend.candidatesRevision++
  }
  property string lastEntriesJson: ""

  Timer {
    id: rebuildTimer
    interval: 30
    onTriggered: backend.rebuildCandidates()
  }

  function searchContext() {
    return {
      commands: settingsStore.loaded ? settingsStore.doc.commands : ({}),
      frecency: frecencyStore.loaded ? frecencyStore.doc.items : ({}),
      nowMs: Date.now(),
      sensitivity: settingsStore.loaded ? settingsStore.doc.general.rootSearchSensitivity : "medium"
    }
  }

  function decorated(id) {
    var c = backend.candidatesById[id]
    if (!c) return null
    var out = RootSearch.decorate(c, backend.searchContext(), backend.deps)
    if (out && out.kind === "app" && backend.customBridge) out.running = backend.customBridge.isAppRunning(out) // [omakast-seam]
    return out
  }

  // ------------------------------------------------------------ calculator

  // 12- or 24-hour clock from config.json clockFormat, else the Qt locale.
  readonly property bool hour12: backend.config.clockFormat === "auto"
    ? Qt.locale().timeFormat(Locale.ShortFormat).toLowerCase().indexOf("ap") >= 0
    : backend.config.clockFormat === "12h"

  function calculatorEnv() {
    return {
      nowMs: Date.now(),
      localOffset: -new Date().getTimezoneOffset(),
      hour12: backend.hour12,
      rates: backend.config.currencyRates ? calculatorData.rates : null,
      zones: calculatorData.zones,
      remToPxRate: backend.config.remToPxRate,
      workHoursPerDay: backend.config.workHoursPerDay
    }
  }

  function calculate(query) {
    try {
      return Calculator.evaluate(query, backend.calculatorEnv())
    } catch (e) {
      backend.log("error", "calculator", "evaluating failed: " + e, { query: query })
      return null
    }
  }

  function saveCalculation(entry) {
    calculatorStore.update(function(doc) {
      doc.history = Calculator.pushHistory(doc.history, {
        id: String(Date.now()), query: entry.query, result: entry.result, copy: entry.copy, kind: entry.kind
      }, Date.now())
    })
    backend.emit("calculator.historyStateChanged", null)
  }

  // An action on the inline Calculator row or a Calculator History entry.
  // entry: {query, result, copy, kind}; history: whether it is saved already.
  function calculatorAction(action, entry, historyId) {
    switch (action) {
      case "open":
      case "copy-answer":
        if (!historyId) backend.saveCalculation(entry)
        clipboard.copy(entry.copy)
        return { close: true, hud: "Copied to Clipboard" }
      case "paste-answer":
        if (!historyId) backend.saveCalculation(entry)
        // Copies, waits for our window to unmap, then pastes.
        clipboard.paste(entry.copy)
        return { close: true }
      case "copy-question-answer":
        if (!historyId) backend.saveCalculation(entry)
        clipboard.copy(entry.query + " = " + entry.result)
        return { close: true, hud: "Copied to Clipboard" }
      case "open-history":
        return { push: { kind: "calculator-history", title: "Calculator History" } }
      case "delete-entry":
        calculatorStore.update(function(doc) { doc.history = doc.history.filter(function(h) { return h.id !== historyId }) })
        backend.emit("calculator.historyStateChanged", null)
        return { toast: { style: "success", title: "Entry deleted" } }
      case "delete-all-entries":
        calculatorStore.update(function(doc) { doc.history = [] })
        backend.emit("calculator.historyStateChanged", null)
        return { toast: { style: "success", title: "History cleared" } }
    }
    throw new Error("Unknown action " + action)
  }

  function historyEntry(id) {
    var key = String(id).slice("calculator-history:".length)
    var list = calculatorStore.loaded ? calculatorStore.doc.history : []
    for (var i = 0; i < list.length; i++) if (list[i].id === key) return list[i]
    return null
  }

  // ---------------------------------------------------------------- emoji

  property string emojiRaw: ""
  property string emojiKeywordsRaw: ""
  property bool emojiDataLoaded: false
  // Settled once the keywords file loaded or failed; there is none without Omarchy.
  property bool emojiKeywordsSettled: !Quickshell.env("OMARCHY_PATH")
  // Both files load on their own; parsing waits for both so it runs once.
  readonly property bool emojiReady: emojiDataLoaded && emojiKeywordsSettled
  readonly property var emoji: backend.emojiReady ? Emoji.parse(backend.emojiRaw, backend.emojiKeywordsRaw) : Emoji.parse("", "")

  function emojiEntry(id) {
    var symbol = String(id).slice("emoji:".length)
    var list = backend.emoji.list
    for (var i = 0; i < list.length; i++) if (list[i].symbol === symbol) return list[i]
    return null
  }

  function emojiState(filter) {
    var doc = emojiStore.loaded ? emojiStore.doc : { items: {}, pinned: [], skinTone: "none" }
    var nowSec = Date.now() / 1000
    var recent = Object.keys(doc.items).sort(function(a, b) {
      return Frecency.score(doc.items[b].anchor, nowSec) - Frecency.score(doc.items[a].anchor, nowSec)
    })
    return { pinned: doc.pinned, recent: recent, tone: doc.skinTone, filter: filter || "all" }
  }

  function emojiCandidate(id) {
    var e = backend.emojiEntry(id)
    if (!e) throw new Error("Unknown emoji " + id)
    var state = backend.emojiState()
    return { entry: e, candidate: Emoji.candidate(e, state.tone, state.pinned) }
  }

  function setPinned(symbol, pin) {
    emojiStore.update(function(doc) {
      doc.pinned = doc.pinned.filter(function(s) { return s !== symbol })
      if (pin) doc.pinned.push(symbol)
    })
    backend.emit("emojiPicker.stateChanged", null)
  }

  function emojiAction(action, id, query) {
    var found = backend.emojiCandidate(id)
    var e = found.entry, c = found.candidate
    function uprank() {
      emojiStore.update(function(doc) { doc.items[e.symbol] = Frecency.recordVisit(doc.items[e.symbol] || null, Date.now(), query || "") })
    }
    switch (action) {
      case "open":
      case "paste":
        uprank()
        clipboard.paste(c.symbol)
        return { close: true }
      case "copy":
        uprank()
        clipboard.copy(c.symbol)
        return { close: true, hud: "Copied to Clipboard" }
      case "copy-name":
        clipboard.copy(c.title)
        return { close: true, hud: "Copied to Clipboard" }
      case "pin":
      case "unpin":
        backend.setPinned(e.symbol, action === "pin")
        return { toast: { style: "success", title: action === "pin" ? "Pinned" : "Unpinned" } }
      case "remove-recent":
        emojiStore.update(function(doc) { delete doc.items[e.symbol] })
        return { toast: { style: "success", title: "Removed from Recently Used" } }
      case "tone:none": case "tone:light": case "tone:medium-light": case "tone:medium": case "tone:medium-dark": case "tone:dark":
        backend.callSync("emojiPicker.setSkinTone", { tone: action.slice(5) })
        return { toast: { style: "success", title: "Skin tone set" } }
      case "clear-recent":
        emojiStore.update(function(doc) { doc.items = {} })
        return { toast: { style: "success", title: "Recently Used cleared" } }
    }
    throw new Error("Unknown action " + action)
  }

  // ----------------------------------------------------- clipboard history

  // Our own write from the history comes back through the watcher; it moves
  // the entry up without counting as a new copy.
  property string clipboardSelfHash: ""
  property double clipboardSelfAt: 0

  // The last recorded copy, re-offered when its app closes and the selection
  // goes with it. Our re-offer comes back through the watcher too; that echo
  // is not a new copy.
  property var persistableEntry: null
  property string expectingPersistedHash: ""
  readonly property string persistScriptPath: decodeURIComponent(Qt.resolvedUrl("bin/omacast-clipboard-persist").toString().replace(/^file:\/\//, ""))

  // The focused app: the source of a copy, and where a paste lands.
  function activeApp() {
    var t = ToplevelManager.activeToplevel
    var appId = t ? String(t.appId || "") : ""
    if (!appId) return null
    var entry = DesktopEntries.heuristicLookup(appId)
    return { appId: appId, name: entry && entry.name ? String(entry.name) : appId }
  }

  function clipboardEntries() { return clipboardStore.loaded ? clipboardStore.doc.entries : [] }

  function clipboardEntry(id) {
    var key = String(id).replace(/^clipboard:/, "")
    var list = backend.clipboardEntries()
    for (var i = 0; i < list.length; i++) if (list[i].id === key) return list[i]
    return null
  }

  function isClipboardFile(p) { return p.indexOf(backend.paths.clipboard + "/") === 0 && p.indexOf("/..") < 0 }

  // Only files inside our clipboard directory, whatever the store says.
  function deleteClipboardFiles(paths) {
    var mine = paths.filter(backend.isClipboardFile)
    if (mine.length) Quickshell.execDetached(["rm", "-f", "--"].concat(mine))
  }

  // Applies mutate(entries) → entries, then retention, and deletes the files
  // no entry uses any more.
  function updateClipboard(mutate) {
    if (!clipboardStore.loaded) throw new Error("Clipboard History is not loaded")
    var orphans = []
    clipboardStore.update(function(doc) {
      var before = doc.entries
      var pruned = ClipboardHistory.prune(mutate(before), Date.now(), backend.config.clipboardHistoryDuration)
      var kept = ({})
      pruned.entries.forEach(function(e) { kept[e.id] = true })
      var gone = before.filter(function(e) { return !kept[e.id] }).concat(pruned.removed)
      orphans = ClipboardHistory.orphanedPaths(gone, pruned.entries)
      doc.entries = pruned.entries
    })
    backend.deleteClipboardFiles(orphans)
    // A deleted or expired entry is never re-offered.
    if (backend.persistableEntry && !backend.inClipboardHistory(backend.persistableEntry.hash)) backend.persistableEntry = null
    backend.emit("clipboard.stateChanged", null)
  }

  function inClipboardHistory(hash) { return backend.clipboardEntries().some(function(e) { return e.hash === hash }) }

  function pruneClipboard() {
    if (!clipboardStore.loaded) return
    if (ClipboardHistory.prune(clipboardStore.doc.entries, Date.now(), backend.config.clipboardHistoryDuration).removed.length)
      backend.updateClipboard(function(entries) { return entries })
  }

  // [omakast-seam] md5 -> the time until which a clipboard write with that
  // hash is not a copy by the user: dictation's paste of the transcript, and
  // the earlier clipboard it puts back.
  property var _suppressedClipboardHashes: ({})

  function suppressClipboardHash(md5) {
    var hash = typeof md5 === "string" ? md5 : ""
    if (!/^[0-9a-f]{32}$/.test(hash)) return
    var now = Date.now()
    var map = backend._suppressedClipboardHashes
    for (var key in map) if (!(map[key] > now)) delete map[key]
    map[hash] = now + 8000
  }

  function isClipboardHashSuppressed(hash) {
    var now = Date.now()
    var map = backend._suppressedClipboardHashes
    for (var key in map) if (!(map[key] > now)) delete map[key]
    return typeof hash === "string" && Object.prototype.hasOwnProperty.call(map, hash)
  }

  function recordClipboard(obs) {
    if (obs && backend.isClipboardHashSuppressed(obs.hash)) {
      // One suppression covers one write: the same text copied by the user right after is recorded.
      delete backend._suppressedClipboardHashes[obs.hash]
      // Only its file may need removing; the history and the last copy stay as they are.
      if (clipboardStore.loaded) backend.deleteClipboardFiles(ClipboardHistory.orphanedPaths([obs], backend.clipboardEntries()))
      return
    }
    if (!clipboardStore.loaded || !obs || !obs.hash) return
    var known = backend.inClipboardHistory(obs.hash)
    var echo = obs.hash === backend.expectingPersistedHash
    backend.expectingPersistedHash = ""
    // Our own re-offer: it does not count as a copy or re-arm, and an entry
    // deleted while it was in flight stays deleted.
    if (echo) {
      if (!known) backend.deleteClipboardFiles(ClipboardHistory.orphanedPaths([obs], backend.clipboardEntries()))
      return
    }
    var armed = { type: obs.type, hash: obs.hash, mime: obs.mime || "text/plain", text: obs.text || "", path: obs.path || "" }
    // The selection that was there when the watcher started is old news.
    if (obs.initial && known) { backend.persistableEntry = armed; return }
    delete obs.initial
    var source = backend.activeApp()
    if (ClipboardHistory.isDisabledSource(source, backend.config.clipboardDisabledApplications)) {
      backend.persistableEntry = null
      backend.deleteClipboardFiles(ClipboardHistory.orphanedPaths([obs], backend.clipboardEntries()))
      return
    }
    obs.source = source
    // updateClipboard drops it again if the copy does not end up in the history.
    backend.persistableEntry = armed
    var now = Date.now()
    var self = obs.hash === backend.clipboardSelfHash && now - backend.clipboardSelfAt < 5000
    var id = now.toString(36) + Math.floor(Math.random() * 1e6).toString(36)
    backend.updateClipboard(function(entries) { return ClipboardHistory.add(entries, obs, now, id, self).entries })
  }

  function disarmClipboardPersist() {
    backend.persistableEntry = null
    backend.expectingPersistedHash = ""
  }

  // The selection is gone: re-offer the last copy if it is still in the history.
  function persistClipboard() {
    var entry = backend.persistableEntry
    backend.persistableEntry = null
    if (persistProc.running) return
    backend.expectingPersistedHash = ""
    if (!entry || !clipboardStore.loaded || !backend.inClipboardHistory(entry.hash)) return
    if (entry.path ? !backend.isClipboardFile(entry.path) : !entry.text) return
    backend.expectingPersistedHash = entry.hash
    persistProc.text = entry.path ? "" : entry.text
    persistProc.stdinEnabled = !entry.path
    persistProc.command = entry.path ? [backend.persistScriptPath, "file", entry.mime || "text/plain", entry.path] : [backend.persistScriptPath, "text", entry.mime || "text/plain"]
    persistProc.running = true
  }

  // Puts an entry back on the clipboard, pasting it into the focused app if asked.
  function writeClipboardEntry(e, paste) {
    backend.clipboardSelfHash = e.hash
    backend.clipboardSelfAt = Date.now()
    var mime = e.mime === "text/uri-list" || e.type === "image" ? e.mime : ""
    if (e.path) clipboard.copyFile(e.path, e.mime || "text/plain", paste)
    else if (paste) clipboard.paste(e.text, mime)
    else clipboard.copy(e.text, mime)
  }

  function clipboardAction(action, id, confirmed) {
    if (action === "delete-all-entries") {
      if (!confirmed) return { confirm: { title: "Delete All Entries", message: "This removes every unpinned entry from Clipboard History. Pinned entries are kept.", primary: "Delete All", destructive: true } }
      backend.updateClipboard(function(entries) { return entries.filter(function(e) { return typeof e.pinned === "number" }) })
      return { toast: { style: "success", title: "History cleared" } }
    }
    var e = backend.clipboardEntry(id)
    if (!e) throw new Error("No such clipboard entry")
    switch (action) {
      case "open":
      case "paste":
        backend.writeClipboardEntry(e, true)
        return { close: true }
      case "copy":
        backend.writeClipboardEntry(e, false)
        return { close: true, hud: "Copied to Clipboard" }
      case "open-link":
        var files = ClipboardHistory.filePaths(e.text)
        var target = files.length ? files[0] : String(e.text || "").trim()
        if (/^https?:/i.test(target)) Util.execArgv(["omarchy-launch-browser", target])
        else Util.execArgv(["xdg-open", target])
        return { close: true }
      case "pin":
      case "unpin":
        backend.updateClipboard(function(entries) { return ClipboardHistory.setPinned(entries, e.id, action === "pin") })
        return { toast: { style: "success", title: action === "pin" ? "Pinned" : "Unpinned" } }
      case "delete-entry":
        backend.updateClipboard(function(entries) { return entries.filter(function(x) { return x.id !== e.id }) })
        return { toast: { style: "success", title: "Entry deleted" } }
    }
    throw new Error("Unknown action " + action)
  }

  // ---------------------------------------------- password generator [omakast-seam]

  // The rows on screen. They hold secrets, so they go when the launcher hides
  // and when one of them was copied.
  property var passwordRows: []
  property bool passwordStale: true
  property var _passwordPending: null
  readonly property int passwordWords: 6
  readonly property string copySecretPath: decodeURIComponent(Qt.resolvedUrl("bin/" + PasswordGenerator.COPY_HELPER).toString().replace(/^file:\/\//, ""))

  function invalidatePasswords() {
    backend.passwordRows = []
    backend.passwordStale = true
  }

  function passwordRow(id) {
    for (var i = 0; i < backend.passwordRows.length; i++) if (backend.passwordRows[i].id === id) return backend.passwordRows[i]
    return null
  }

  // A query narrows by preset name and strength; it is never matched against a secret.
  function passwordSections(query) {
    var terms = String(query || "").toLowerCase().split(/\s+/).filter(function(t) { return t })
    var rows = backend.passwordRows.filter(function(r) {
      var hay = (r.subtitle + " " + r.preset).toLowerCase()
      return terms.every(function(t) { return hay.indexOf(t) >= 0 })
    })
    return rows.length ? [{ id: "passwords", title: "", rows: rows }] : []
  }

  function passwordInfo(id) {
    var row = backend.passwordRow(id)
    if (!row) return []
    return [
      { label: "Type", value: row.subtitle.split(" · ")[0] },
      { label: "Strength", value: row.strength },
      { label: "Entropy", value: row.entropyBits + " bits" }
    ]
  }

  // Runs once both the output and the exit code of entropyProc are in.
  function finishPasswordEntropy() {
    if (entropyProc.hex === null || entropyProc.exitCodeVal === null) return
    var hex = entropyProc.exitCodeVal === 0 ? entropyProc.hex : ""
    entropyProc.hex = null
    entropyProc.exitCodeVal = null
    var waiter = backend._passwordPending
    backend._passwordPending = null
    // A cancelled search: the bytes are dropped unused.
    if (!waiter) return
    try {
      var rows = PasswordGenerator.rows(PasswordGenerator.bytesFromHex(hex), { passphrase: { words: backend.passwordWords } })
      for (var i = 0; i < rows.length; i++) {
        // The preset's label names its own default word count.
        if (rows[i].preset === "passphrase") rows[i].subtitle = rows[i].subtitle.replace(/\(\d+ words\)/, "(" + backend.passwordWords + " words)")
      }
      backend.passwordRows = rows
      backend.passwordStale = false
    } catch (e) {
      backend.invalidatePasswords()
      backend.log("error", "password", "could not generate passwords: " + e)
      waiter.callback({ ok: false, error: "Could not read random bytes for a password" })
      return
    }
    waiter.callback(backend.callSync("rootSearch.search", waiter.data))
  }

  function passwordAction(action, id) {
    if (action === "regenerate") {
      backend.invalidatePasswords()
      return {}
    }
    if (action !== "open" && action !== "copy-secret") throw new Error("Unknown action " + action)
    var row = backend.passwordRow(id)
    if (!row) throw new Error("That password is no longer listed. Regenerate for new ones.")
    if (secretCopyProc.running) throw new Error("The previous password is still being copied")
    // The secret reaches the helper on stdin, never in its argv.
    secretCopyProc.secret = row.value
    secretCopyProc.stdinEnabled = true
    secretCopyProc.running = true
    backend.invalidatePasswords()
    return { close: true }
  }

  Process {
    id: entropyProc
    property var hex: null
    property var exitCodeVal: null
    command: PasswordGenerator.entropyArgv()
    stdout: StdioCollector {
      onStreamFinished: {
        entropyProc.hex = String(text || "")
        backend.finishPasswordEntropy()
      }
    }
    onExited: function(exitCode) {
      entropyProc.exitCodeVal = exitCode
      backend.finishPasswordEntropy()
    }
  }

  // bin/omacast-copy-secret marks the copy sensitive, so Clipboard History
  // skips it, and fails when it cannot. Launcher.qml shows the result.
  Process {
    id: secretCopyProc
    property string secret: ""
    command: [backend.copySecretPath]
    onStarted: function() {
      if (!secretCopyProc.stdinEnabled) return
      secretCopyProc.write(secretCopyProc.secret)
      secretCopyProc.secret = ""
      secretCopyProc.stdinEnabled = false
    }
    onExited: function(exitCode) {
      secretCopyProc.secret = ""
      if (exitCode !== 0) backend.log("warning", "password", "omacast-copy-secret failed (" + exitCode + ")")
      backend.emit("passwordGenerator.copied", exitCode === 0
        ? { ok: true, title: "Password copied (not saved to history)" }
        : { ok: false, title: "Could not copy the password" })
    }
  }

  // ----------------------------------------------------------------- themes

  function themeEntry(id) {
    var slug = String(id).replace(/^theme:/, "")
    return themeSource.themes.filter(function(t) { return t.slug === slug })[0] || null
  }

  // ------------------------------------------------------------- execution

  function summonPlugin(id, payload) {
    if (backend.summon && backend.summon(id, payload)) return
    Quickshell.execDetached(["omarchy-shell", "shell", "summon", id, payload || "{}"])
  }

  function runShell(command) {
    var summon = OmarchyMenu.summonAction(command)
    if (summon) backend.summonPlugin(summon.id, summon.payload)
    else Util.execDetached(command)
  }

  function recordVisit(id, query) {
    if (!frecencyStore.loaded) return
    frecencyStore.update(function(doc) {
      doc.items[id] = Frecency.recordVisit(doc.items[id] || null, Date.now(), query || "")
      if (query) doc.searchHistory = Schema.pushSearchHistory(doc.searchHistory, query)
    })
  }

  // [omakast-seam]
  function clearSearchHistory() {
    if (!frecencyStore.loaded) return
    frecencyStore.update(function(doc) { doc.searchHistory = [] })
    backend.emit("rootSearch.searchHistoryChanged", null)
  }

  // [omakast-seam]
  function focusWindowAddress(addr, minimized) {
    appFocuser.focusWindow(addr, minimized)
  }

  function updateCommand(id, mutator) {
    settingsStore.update(function(doc) {
      var current = doc.commands[id] || {}
      var next = mutator(JSON.parse(JSON.stringify(current)))
      var empty = true
      for (var k in next) if (next[k] !== null && next[k] !== undefined && next[k] !== "") empty = false
      if (empty) delete doc.commands[id]
      else doc.commands[id] = next
    })
    backend.emit("settings.commandSettingsChanged", { commandId: id })
  }

  function omarchyRouteFor(candidate) {
    if (candidate.kind === "omarchy-action") {
      var item = menuSource.tree.items[candidate.menuId]
      return item && item.parent ? item.parent : "root"
    }
    return candidate.kind === "omarchy-link" ? candidate.target : candidate.menuId
  }

  function openMenu(item) {
    if (item.provider && !OmarchyMenu.PROVIDERS[item.provider]) {
      backend.summonPlugin("omarchy.menu", JSON.stringify({ menu: item.id }))
      return { close: true }
    }
    menuSource.refresh(true)
    return { push: { kind: "menu", menuId: item.id, title: item.label } }
  }

  function launchApp(candidate) {
    if (backend.appLibrary) backend.appLibrary.launch(candidate.appId, candidate.title)
    else Util.execArgv(["uwsm-app", "--", "gtk-launch", candidate.appId + ".desktop"])
  }

  function performAction(data) {
    var id = String(data && data.id || "")
    var action = String(data && data.action || "open")
    var query = String(data && data.query || "").trim()
    var candidate = backend.decorated(id)
    if (!candidate) throw new Error("Unknown command " + id)

    if (action === "open") {
      switch (candidate.kind) {
        case "app":
          backend.recordVisit(id, query)
          appFocuser.open(candidate)
          return { close: true }
        case "omarchy-action":
          if (candidate.disabled) return { toast: { style: "failure", title: candidate.title + " is already set up" } }
          backend.recordVisit(id, query)
          backend.runShell(candidate.action)
          menuSource.markStale()
          return { close: true }
        case "omarchy-menu":
          backend.recordVisit(id, query)
          return backend.openMenu(menuSource.tree.items[candidate.menuId])
        case "omarchy-link":
          backend.recordVisit(id, query)
          var target = menuSource.tree.items[candidate.target]
          if (!target) return { toast: { style: "failure", title: "Menu " + candidate.target + " not found" } }
          return backend.openMenu(target)
        case "builtin":
          if (candidate.run.url) {
            var values = (data && data.arguments) || {}
            var missing = RootSearch.missingArgument(candidate.arguments, values)
            if (missing >= 0) throw new Error("Type a " + candidate.arguments[missing].placeholder.toLowerCase() + " first")
            backend.recordVisit(id, query)
            Util.execArgv(["omarchy-launch-browser", RootSearch.fillArguments(candidate.run.url, values)])
            return { close: true }
          }
          if (id.indexOf("builtin:spotify") === 0 && !CustomConfig.isCandidateEnabled(candidate, backend.customFeatures)) throw new Error("Spotify is turned off in Omakast Settings") // [omakast-seam]
          if (id.indexOf("builtin:tailnet-") === 0 && !CustomConfig.isCandidateEnabled(candidate, backend.customFeatures)) throw new Error("Tailnet is turned off in Omakast Settings") // [omakast-seam]
          backend.recordVisit(id, query)
          if (candidate.run.push && candidate.run.push.kind === "theme") themeSource.refresh()
          if (candidate.run.push && candidate.run.push.kind === "windows" && backend.customBridge) backend.customBridge.refreshWindows() // [omakast-seam]
          if (candidate.run.push && candidate.run.push.kind === EditorCommands.RECENT_VIEW && backend.customBridge) backend.customBridge.refreshEditorFiles() // [omakast-seam]
          if (candidate.run.push) return { push: candidate.run.push }
          if (candidate.run.customAction) return { close: true, customAction: candidate.run.customAction } // [omakast-seam]
          if (candidate.run.bridgeAction) { // [omakast-seam]
            if (candidate.arguments && candidate.arguments.length > 0) {
              var bValues = (data && data.arguments) || {}
              var bMissing = RootSearch.missingArgument(candidate.arguments, bValues)
              if (bMissing >= 0) throw new Error("Type " + candidate.arguments[bMissing].placeholder.toLowerCase() + " first")
            }
            return backend.customBridge ? backend.customBridge.runBuiltinAction(candidate.run.bridgeAction, data) : { close: true }
          }
          if (candidate.run.summon) backend.summonPlugin(candidate.run.summon, candidate.run.payload || "{}")
          return { close: true }
        case "quicklink": // [omakast-seam]
          var qlRes = backend.customBridge ? backend.customBridge.openQuicklinkCandidate(candidate, data) : { close: true }
          backend.recordVisit(id, query)
          return qlRes
        case "snippet": // [omakast-seam]
          var snRes = backend.customBridge ? backend.customBridge.openSnippetCandidate(candidate, "open", data) : { close: true }
          backend.recordVisit(id, query)
          return snRes
        case "wm": // [omakast-seam]
          backend.recordVisit(id, query)
          return backend.customBridge ? backend.customBridge.runWindowAction(candidate.run && candidate.run.action) : { close: true }
        case "download": // [omakast-seam]
          backend.recordVisit(id, query)
          if (candidate.run && candidate.run.push) {
            if (backend.customBridge) backend.customBridge.refreshDownloadStatus()
            return { push: candidate.run.push }
          }
          var dlValues = (data && data.arguments) || {}
          var dlInline = String(dlValues.url || dlValues.source || "").trim()
          return backend.customBridge ? backend.customBridge.runDownloadCommand(candidate.run && candidate.run.action, dlInline) : { toast: { style: "failure", title: "Downloads unavailable" } }
        case "extra": // [omakast-seam]
          if (!CustomConfig.isCandidateEnabled(candidate, backend.customFeatures)) throw new Error(candidate.title + " is turned off in Omakast Settings")
          backend.recordVisit(id, query)
          if (candidate.run.kind === "view") {
            backend.invalidatePasswords()
            return { push: { kind: candidate.run.view, title: candidate.title } }
          }
          // A constant from OmarchyExtras: no user text is part of it.
          backend.runShell(candidate.run.command)
          return { close: true }
        case "fallback":
          Util.execArgv(["omarchy-launch-browser", RootSearch.fallbackUrl(candidate, query)])
          return { close: true }
        case "script":
          var script = candidate.script
          var args = ScriptCommands.argv(script, (data && data.arguments) || {})
          if (args.error) throw new Error(args.error)
          if (script.needsConfirmation && !(data && data.confirmed))
            return { confirm: { title: script.title, message: "Are you sure you want to run this script?", primary: "Run", destructive: false } }
          backend.recordVisit(id, query)
          scriptRunner.run(script, args.argv)
          // silent closes and shows a HUD. shortcut: fullOutput and inline
          // run as compact (toast with the last line); add the output view
          // and inline refresh when a script needs them.
          if (script.mode === "silent") return { close: true }
          return { toast: { style: "success", title: "Running " + script.title + "…" } }
      }
      throw new Error("Cannot open " + id)
    }

    switch (action) {
      case "open-new":
        backend.recordVisit(id, query)
        backend.launchApp(candidate)
        return { close: true }
      case "quit-app": // [omakast-seam]
      case "force-quit-app":
        backend.recordVisit(id, query)
        return backend.customBridge ? backend.customBridge.quitApp(candidate, action === "force-quit-app") : { toast: { style: "failure", title: "App control unavailable" } }
      case "open-in-omarchy-menu":
        backend.summonPlugin("omarchy.menu", JSON.stringify({ menu: backend.omarchyRouteFor(candidate) }))
        return { close: true }
      case "copy-command":
      case "copy-id":
        clipboard.copy(action === "copy-id" ? candidate.appId + ".desktop" : candidate.action)
        return { close: true, hud: "Copied to Clipboard" }
      case "copy-link": // [omakast-seam]
        clipboard.copy((candidate.run && candidate.run.link) || candidate.subtitle || "")
        return { close: true, hud: "Copied to Clipboard" }
      case "copy-snippet": // [omakast-seam]
      case "edit-snippets":
        return backend.customBridge ? backend.customBridge.openSnippetCandidate(candidate, action, null) : { close: true }
      case "favorite-add":
      case "favorite-remove":
      case "favorite-up":
      case "favorite-down":
        var orders = RootSearch.reorderFavorites(settingsStore.doc.commands, id, action)
        settingsStore.update(function(doc) {
          for (var key in orders) {
            var entry = doc.commands[key] || {}
            if (orders[key] === null) delete entry.favoriteOrder
            else entry.favoriteOrder = orders[key]
            if (Object.keys(entry).length === 0) delete doc.commands[key]
            else doc.commands[key] = entry
          }
        })
        var titles = { "favorite-add": "Added to Favorites", "favorite-remove": "Removed from Favorites", "favorite-up": "Moved Up", "favorite-down": "Moved Down" }
        return { toast: { style: "success", title: titles[action] } }
      case "set-alias":
        return { push: { kind: "alias", commandId: id, title: "Alias for " + candidate.title, value: candidate.alias } }
      case "remove-alias":
        backend.updateCommand(id, function(s) { delete s.alias; return s })
        return { toast: { style: "success", title: "Alias removed" } }
      case "reset-ranking":
        frecencyStore.update(function(doc) { delete doc.items[id] })
        return { toast: { style: "success", title: "Ranking reset" } }
      case "disable":
        backend.updateCommand(id, function(s) { s.enabled = false; return s })
        // Undo on Ctrl+T: there is no settings window to re-enable it yet.
        return { toast: { style: "success", title: candidate.title + " disabled", actions: [
          { id: "undo", title: "Undo", done: candidate.title + " enabled",
            call: { method: "settings.updateCommandSettings", data: { commandId: id, enabled: true } } }
        ] } }
    }
    throw new Error("Unknown action " + action)
  }


  function registerServices() {
    Rpc.register(backend.registry, "system", {
      healthPing: function() { return null },
      healthDatabase: function() {
        var t0 = Date.now()
        JSON.stringify(settingsStore.doc)
        JSON.stringify(frecencyStore.doc)
        return {
          workMs: Date.now() - t0,
          settings: { loaded: settingsStore.loaded, readOnly: settingsStore.readOnly, error: settingsStore.lastError },
          frecency: { loaded: frecencyStore.loaded, readOnly: frecencyStore.readOnly, error: frecencyStore.lastError },
          loaded: settingsStore.loaded, readOnly: settingsStore.readOnly, error: settingsStore.lastError
        }
      },
      info: function() {
        return {
          version: backend.version,
          desktop: backend.desktop,
          ready: backend.ready,
          uptimeMs: Date.now() - backend.startedAt,
          candidates: backend.candidates.length,
          appLibrary: !!backend.appLibrary,
          methods: Rpc.methods(backend.registry)
        }
      },
      getPaths: function() { return backend.paths }
    })

    Rpc.register(backend.registry, "settings", {
      getGeneralSettings: function() {
        if (!settingsStore.loaded) throw new Error("settings not loaded")
        return settingsStore.doc.general
      },
      updateGeneralSettings: function(data) {
        if (!settingsStore.loaded) throw new Error("settings not loaded")
        if (settingsStore.readOnly) throw new Error("settings are read-only: " + (settingsStore.lastError || "written by a newer build"))
        var patch = data && typeof data === "object" ? data : {}
        var current = settingsStore.doc.general
        for (var key in patch) {
          if (current[key] === undefined) throw new Error("Unknown general setting " + key)
          if (typeof patch[key] !== typeof current[key]) throw new Error("Setting " + key + " must be a " + typeof current[key])
          var choices = Schema.generalChoices[key]
          if (choices && choices.indexOf(patch[key]) < 0) throw new Error("Setting " + key + " must be one of " + choices.join(", "))
        }
        settingsStore.update(function(doc) { for (var k in patch) doc.general[k] = patch[k] })
        backend.emit("settings.generalSettingsChanged", settingsStore.doc.general)
        return settingsStore.doc.general
      },
      getAllCommandSettings: function() { return settingsStore.doc.commands },
      getCommandSettings: function(data) { return settingsStore.doc.commands[String(data && data.commandId || "")] || {} },
      updateCommandSettings: function(data) {
        var id = String(data && data.commandId || "")
        if (!backend.candidatesById[id]) throw new Error("Unknown command " + id)
        if (data.alias !== undefined && data.alias !== null) {
          var alias = String(data.alias).trim().toLowerCase()
          if (/\s/.test(alias)) throw new Error("An alias cannot contain spaces")
          var commands = settingsStore.doc.commands
          for (var other in commands) {
            if (other !== id && commands[other].alias === alias && alias) throw new Error("Alias “" + alias + "” is already used by " + ((backend.candidatesById[other] || {}).title || other))
          }
        }
        backend.updateCommand(id, function(s) {
          if (data.alias !== undefined) { if (data.alias) s.alias = String(data.alias).trim().toLowerCase(); else delete s.alias }
          if (data.enabled !== undefined) { if (data.enabled === false) s.enabled = false; else delete s.enabled }
          return s
        })
        return settingsStore.doc.commands[id] || {}
      }
    })

    Rpc.register(backend.registry, "rootSearch", {
      search: function(data) {
        var query = String(data && data.query || "")
        var view = data && data.view
        var ctx = backend.searchContext()
        if (data && data.fleaHits) ctx.fleaHits = data.fleaHits
        var sections
        if (view && view.kind === "menu") sections = RootSearch.submenuSections(backend.candidates, view.menuId, query, ctx, backend.deps)
        else if (view && view.kind === "theme")
          sections = Themes.sections(themeSource.themes, themeSource.current, query)
        else if (view && view.kind === "clipboard") sections = ClipboardHistory.sections(backend.clipboardEntries(), query, String(data && data.filter || "all"), ctx.nowMs)
        else if (view && view.kind === "emoji") sections = Emoji.sections(backend.emoji.list, query, Object.assign(backend.emojiState(), { fleaHits: data.fleaHits || null }))
        else if (view && view.kind === "calculator-history") sections = RootSearch.historySections(calculatorStore.doc.history, query, ctx.nowMs, Calculator.filterHistory)
        else if (view && view.kind === "windows") sections = backend.customBridge ? backend.customBridge.windowSearch(query) : [] // [omakast-seam]
        else if (view && view.kind === "snippets") sections = backend.customBridge ? backend.customBridge.snippetSearch(query) : [] // [omakast-seam]
        else if (view && view.kind === "downloads") sections = backend.customBridge ? backend.customBridge.downloadsSearch(query) : [] // [omakast-seam]
        else if (view && view.kind === "spotify") sections = backend.customBridge ? backend.customBridge.spotifySearch(query, view) : [] // [omakast-seam]
        else if (view && view.kind === "tailnet-picker") sections = backend.customBridge ? backend.customBridge.tailnetSearch(query) : [] // [omakast-seam]
        else if (view && view.kind === OmarchyExtras.PASSWORD_VIEW) sections = backend.passwordSections(query) // [omakast-seam]
        else if (view && view.kind === EditorCommands.RECENT_VIEW) sections = backend.customBridge ? backend.customBridge.editorSearch(query) : [] // [omakast-seam]
        else {
          ctx.filter = String(data && data.filter || "all")
          if (query.trim() && ctx.filter === "all" && (!backend.customFeatures || backend.customFeatures.calculator !== false)) ctx.calculation = backend.calculate(query) // [omakast-seam]
          ctx.webFallbacks = !backend.customFeatures || backend.customFeatures.webFallbacks !== false // [omakast-seam]
          sections = RootSearch.rootSections(backend.candidates, query, ctx, backend.deps)
        }
        if (view && ["emoji", "windows", "snippets", "downloads", "spotify", "tailnet-picker", OmarchyExtras.PASSWORD_VIEW, EditorCommands.RECENT_VIEW].indexOf(view.kind) >= 0) return sections // [omakast-seam]
        return sections.map(function(s) {
          return { id: s.id, title: s.title, rows: s.rows.map(function(r) { return r.candidate }) }
        })
      },
      getActions: function(data) {
        var rowId = String(data && data.id || "")
        if (rowId === RootSearch.CALCULATOR_ID) return RootSearch.actionsFor({ kind: "calculator" })
        if (rowId.indexOf("calculator-history:") === 0) return RootSearch.actionsFor({ kind: "calculator-history" })
        if (rowId.indexOf("theme:") === 0) {
          var shown = backend.themeEntry(rowId)
          if (!shown) throw new Error("No such theme")
          return Themes.actionsFor(shown, themeSource.current)
        }
        if (rowId.indexOf("clipboard:") === 0) {
          var clip = backend.clipboardEntry(rowId)
          if (!clip) throw new Error("No such clipboard entry")
          var app = backend.activeApp()
          return ClipboardHistory.actionsFor(clip, app ? app.name : "")
        }
        if (rowId.indexOf("emoji:") === 0) return Emoji.actionsFor(backend.emojiCandidate(rowId).candidate, backend.emojiState().tone)
        if (rowId.indexOf("window:") === 0) return backend.customBridge ? backend.customBridge.windowActions(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("dl:") === 0 || rowId.indexOf("dlqueue:") === 0 || rowId.indexOf("dljob:") === 0) return backend.customBridge ? backend.customBridge.downloadsActions(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("spotify:") === 0) return backend.customBridge ? backend.customBridge.spotifyActions(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("tailnet:") === 0) return backend.customBridge ? backend.customBridge.tailnetActions(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("password:") === 0) return PasswordGenerator.actionsFor(backend.passwordRow(rowId)) // [omakast-seam]
        if (rowId.indexOf(EditorCommands.ROW_PREFIX) === 0) return backend.customBridge ? backend.customBridge.editorActions(rowId) : [] // [omakast-seam]
        var candidate = backend.decorated(rowId)
        if (!candidate) {
          var fallback = RootSearch.FALLBACKS.filter(function(f) { return f.id === data.id })[0]
          if (!fallback) throw new Error("Unknown command " + (data && data.id))
          return RootSearch.actionsFor({ kind: "fallback", title: fallback.title })
        }
        if (candidate.kind === "quicklink" && backend.customBridge) return backend.customBridge.quicklinkActions(candidate) // [omakast-seam]
        if (candidate.kind === "snippet" && backend.customBridge) return backend.customBridge.snippetActions(rowId).concat(RootSearch.actionsFor(candidate).filter(function(a) { return a && a.id !== "open" })) // [omakast-seam]
        return RootSearch.actionsFor(candidate)
      },
      getItemInfo: function(data) {
        var rowId = String(data && data.id || "")
        var nowMs = Date.now()
        if (rowId === RootSearch.CALCULATOR_ID) {
          var calc = backend.calculate(String(data.query || ""))
          return calc ? RootSearch.aboutFor(RootSearch.calculatorCandidate(calc), nowMs) : []
        }
        if (rowId.indexOf("calculator-history:") === 0) {
          var entry = backend.historyEntry(rowId)
          return entry ? RootSearch.aboutFor(RootSearch.historyCandidate(entry, nowMs), nowMs) : []
        }
        if (rowId.indexOf("clipboard:") === 0) {
          var clip = backend.clipboardEntry(rowId)
          return clip ? ClipboardHistory.detail(clip).info : []
        }
        if (rowId.indexOf("emoji:") === 0) {
          var found = backend.emojiCandidate(rowId)
          return Emoji.aboutFor(found.candidate, found.entry)
        }
        if (rowId.indexOf("window:") === 0) return backend.customBridge ? backend.customBridge.windowInfo(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("snippet:") === 0 && !backend.decorated(rowId)) { // [omakast-seam]
          var snD = backend.customBridge ? backend.customBridge.snippetDetail(rowId) : null
          return snD ? snD.info : []
        }
        if (rowId.indexOf("dl:") === 0 || rowId.indexOf("dlqueue:") === 0 || rowId.indexOf("dljob:") === 0) return backend.customBridge ? backend.customBridge.downloadsInfo(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("spotify:") === 0) return backend.customBridge ? backend.customBridge.spotifyInfo(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("tailnet:") === 0) return backend.customBridge ? backend.customBridge.tailnetInfo(rowId) : [] // [omakast-seam]
        if (rowId.indexOf("password:") === 0) return backend.passwordInfo(rowId) // [omakast-seam]
        if (rowId.indexOf(EditorCommands.ROW_PREFIX) === 0) return backend.customBridge ? backend.customBridge.editorInfo(rowId) : [] // [omakast-seam]
        var candidate = backend.decorated(rowId)
        if (!candidate) {
          var f = RootSearch.FALLBACKS.filter(function(x) { return x.id === rowId })[0]
          if (!f) throw new Error("Unknown command " + rowId)
          return RootSearch.aboutFor({ id: f.id, kind: "fallback", title: f.title, typeLabel: "Fallback", url: f.url }, nowMs)
        }
        if (candidate.kind === "quicklink" && backend.customBridge) return backend.customBridge.quicklinkInfo(candidate) // [omakast-seam]
        return RootSearch.aboutFor(candidate, nowMs)
      },
      performAction: function(data) {
        if (data && String(data.id).indexOf("theme:") === 0) {
          var theme = backend.themeEntry(data.id)
          if (!theme) throw new Error("No such theme")
          themeSource.apply(theme.slug)
          return { close: true }
        }
        if (data && String(data.id).indexOf("clipboard:") === 0)
          return backend.clipboardAction(String(data.action || "open"), data.id, !!data.confirmed)
        if (data && String(data.id).indexOf("window:") === 0) { // [omakast-seam]
          if (!backend.customBridge) throw new Error("Window switcher unavailable")
          return backend.customBridge.windowAction(String(data.action || "open"), data.id)
        }
        if (data && String(data.id).indexOf("snippet:") === 0 && !backend.candidatesById[data.id]) { // [omakast-seam]
          if (!backend.customBridge) throw new Error("Snippets unavailable")
          return backend.customBridge.openSnippetCandidate({ id: data.id }, String(data.action || "open"), data)
        }
        if (data && (String(data.id).indexOf("dl:") === 0 || String(data.id).indexOf("dlqueue:") === 0 || String(data.id).indexOf("dljob:") === 0)) { // [omakast-seam]
          if (!backend.customBridge) throw new Error("Downloads unavailable")
          return backend.customBridge.downloadsAction(String(data.action || "open"), data.id)
        }
        if (data && String(data.id).indexOf("spotify:") === 0) { // [omakast-seam]
          if (!backend.customBridge) throw new Error("Spotify is unavailable")
          return backend.customBridge.spotifyAction(String(data.action || "open"), String(data.id), !!data.confirmed)
        }
        if (data && String(data.id).indexOf("tailnet:") === 0) { // [omakast-seam]
          if (!backend.customBridge) throw new Error("Tailnet is unavailable")
          return backend.customBridge.tailnetAction(String(data.action || "open"), String(data.id))
        }
        if (data && String(data.id).indexOf("password:") === 0) return backend.passwordAction(String(data.action || "open"), String(data.id)) // [omakast-seam]
        if (data && String(data.id).indexOf(EditorCommands.ROW_PREFIX) === 0) { // [omakast-seam]
          if (!backend.customBridge) throw new Error("The editor is unavailable")
          return backend.customBridge.editorAction(String(data.action || "open"), String(data.id))
        }
        // Destructive commands come back as a confirmation unless confirmed.
        if (!(data && data.confirmed)) {
          var confirm = RootSearch.confirmationFor(String(data && data.id || ""), String(data && data.action || "open"))
          if (confirm) return { confirm: confirm }
        }
        var fallback = RootSearch.FALLBACKS.filter(function(f) { return f.id === (data && data.id) })[0]
        if (fallback) {
          Util.execArgv(["omarchy-launch-browser", RootSearch.fallbackUrl(fallback, data.query)])
          return { close: true }
        }
        // The calculator row is the query itself, evaluated again.
        if (data && data.id === RootSearch.CALCULATOR_ID) {
          var calc = backend.calculate(String(data.query || ""))
          if (!calc) throw new Error("Nothing to calculate")
          return backend.calculatorAction(String(data.action || "open"), { query: calc.input, result: calc.result, copy: calc.copy, kind: calc.kind }, "")
        }
        if (data && String(data.id).indexOf("calculator-history:") === 0) {
          var entry = backend.historyEntry(data.id)
          if (!entry) throw new Error("No such history entry")
          return backend.calculatorAction(String(data.action || "open"), entry, entry.id)
        }
        if (data && String(data.id).indexOf("emoji:") === 0) {
          var confirmClear = String(data.action) === "clear-recent" && !data.confirmed
          if (confirmClear) return { confirm: { title: "Clear Recently Used", message: "This forgets every emoji you have pasted or copied.", primary: "Clear", destructive: true } }
          return backend.emojiAction(String(data.action || "open"), data.id, String(data.query || ""))
        }
        return backend.performAction(data)
      },
      getSearchHistory: function() { return frecencyStore.loaded ? frecencyStore.doc.searchHistory : [] }
    })

    // Names from Raycast's calculator namespace (ref 02 §2).
    Rpc.register(backend.registry, "calculator", {
      calculate: function(data) { return backend.calculate(String(data && data.query || "")) },
      historyGetAll: function() { return calculatorStore.loaded ? calculatorStore.doc.history : [] },
      historyDelete: function(data) { return backend.calculatorAction("delete-entry", null, String(data && data.id || "")) },
      historyDeleteAll: function() { return backend.calculatorAction("delete-all-entries", null, "") },
      refreshCurrencies: function() {
        if (!backend.config.currencyRates) throw new Error("currencyRates is off in config.json")
        calculatorData.fetchRates()
        return null
      },
      getCurrencies: function() {
        var r = calculatorData.rates
        return {
          enabled: backend.config.currencyRates,
          date: r ? r.date : null,
          base: r ? r.base : null,
          currencies: r ? Object.keys(r.rates).concat([r.base]).sort() : [],
          fetchedAt: calculatorData.ratesFetchedAt || null,
          zones: Object.keys(calculatorData.zones).length
        }
      }
    })

    // Names from Raycast's emojiPicker namespace (ref 02 §2); setSkinTone and
    // getSkinTone stand in for its preference [D].
    Rpc.register(backend.registry, "emojiPicker", {
      search: function(data) { return Emoji.sections(backend.emoji.list, String(data && data.query || ""), backend.emojiState(data && data.filter)) },
      get: function(data) { return backend.emojiCandidate("emoji:" + String(data && data.symbol || "")).candidate },
      pin: function(data) { backend.emojiCandidate("emoji:" + data.symbol); backend.setPinned(String(data.symbol), true); return null },
      unpin: function(data) { backend.setPinned(String(data && data.symbol || ""), false); return null },
      uprank: function(data) { backend.emojiAction("open", "emoji:" + String(data && data.symbol || ""), ""); return null },
      resetRanking: function(data) { return backend.emojiAction("remove-recent", "emoji:" + String(data && data.symbol || ""), "") },
      getSkinTone: function() { return emojiStore.loaded ? emojiStore.doc.skinTone : "none" },
      setSkinTone: function(data) {
        var tone = String(data && data.tone || "")
        if (!Emoji.TONES.some(function(t) { return t.id === tone })) throw new Error("Skin tone must be one of " + Emoji.TONES.map(function(t) { return t.id }).join(", "))
        emojiStore.update(function(doc) { doc.skinTone = tone })
        backend.emit("emojiPicker.stateChanged", null)
        return tone
      }
    })

    // Names from Raycast's clipboard namespace (ref 02 §2); getDetail feeds
    // the detail pane [D].
    Rpc.register(backend.registry, "clipboard", {
      getAll: function() { return backend.clipboardEntries() },
      getDetail: function(data) {
        var e = backend.clipboardEntry(String(data && data.id || ""))
        return e ? ClipboardHistory.detail(e) : null
      },
      copy: function(data) { return backend.clipboardAction("copy", String(data && data.id || ""), true) },
      paste: function(data) { return backend.clipboardAction("paste", String(data && data.id || ""), true) },
      pin: function(data) { return backend.clipboardAction("pin", String(data && data.id || ""), true) },
      unpin: function(data) { return backend.clipboardAction("unpin", String(data && data.id || ""), true) },
      "delete": function(data) { return backend.clipboardAction("delete-entry", String(data && data.id || ""), true) },
      deleteAll: function() { return backend.clipboardAction("delete-all-entries", "", true) }
    })

    Rpc.register(backend.registry, "themes", {
      getAll: function() { return { current: themeSource.current, themes: themeSource.themes } },
      getDetail: function(data) {
        var t = backend.themeEntry(String(data && data.id || ""))
        return t ? Themes.detail(t, themeSource.current) : null
      }
    })

    // [omakast-seam]
    Rpc.register(backend.registry, "snippets", {
      getDetail: function(data) {
        return backend.customBridge ? backend.customBridge.snippetDetail(String(data && data.id || "")) : null
      }
    })

    // [omakast-seam]
    Rpc.register(backend.registry, "downloads", {
      getDetail: function(data) {
        return backend.customBridge ? backend.customBridge.downloadsDetail(String(data && data.id || "")) : null
      }
    })

    Rpc.register(backend.registry, "frecency", {
      visit: function(data) { backend.recordVisit(String(data.id), String(data.query || "")); return null },
      get: function(data) {
        var entry = frecencyStore.doc.items[String(data && data.id || "")]
        return entry ? { anchor: entry.anchor, openedAt: entry.openedAt, score: Frecency.score(entry.anchor, Date.now() / 1000), searchTerms: entry.searchTerms } : null
      }
    })
  }

  Component.onCompleted: {
    registerServices()
    mkdirs.running = true
  }

  onAppLibraryChanged: rebuildTimer.restart()

  Connections {
    target: backend.appLibrary
    ignoreUnknownSignals: true
    function onAppsChanged() { rebuildTimer.restart() }
  }

  Connections {
    target: backend.appLibrary ? null : DesktopEntries.applications
    ignoreUnknownSignals: true
    function onValuesChanged() { rebuildTimer.restart() }
  }

  Component.onDestruction: { settingsStore.flush(); frecencyStore.flush(); calculatorStore.flush(); emojiStore.flush(); clipboardStore.flush() }
  onNotification: function(method, data) {
    if (method === "window.visibilityChanged" && data && data.visible) {
      // Off the open path: none of this may hold the first frame.
      Qt.callLater(function() {
        menuSource.refresh()
        scriptSource.refresh()
        calculatorData.refresh()
        backend.pruneClipboard()
      })
      if (backend.customBridge) backend.customBridge.refreshWindows() // [omakast-seam]
    }
    if (method === "window.visibilityChanged" && data && !data.visible) backend.invalidatePasswords() // [omakast-seam]
  }

  // Clipboard text goes over stdin, never argv (other users can read argv).
  function copyText(text) { clipboard.copy(text) }
  function pasteText(text) { clipboard.paste(text) } // [omakast-seam]

  ClipboardWriter {
    id: clipboard
    launcherHasKeyboard: backend.launcherHasKeyboard
    onFailed: function(message) { backend.log("error", "clipboard", message, null) }
  }

  ClipboardWatcher {
    directory: backend.directoriesReady && clipboardStore.loaded ? backend.paths.clipboard : ""
    enabled: backend.config.clipboardHistory && (!backend.customFeatures || backend.customFeatures.clipboardHistory !== false) // [omakast-seam]
    onCaptured: function(observation) { backend.recordClipboard(observation) }
    onClipboardEmptied: backend.persistClipboard()
    onSensitiveOrCleared: backend.disarmClipboardPersist()
    onMessage: function(level, text) { backend.log(level, "clipboard", text, null) }
  }

  // Clipboard text goes over stdin, never argv. Exit 2 is the helper leaving
  // a clipboard that already holds something alone; no echo follows a failure.
  Process {
    id: persistProc
    property string text: ""
    onStarted: {
      if (!persistProc.stdinEnabled) return
      write(persistProc.text)
      persistProc.text = ""
      persistProc.stdinEnabled = false
    }
    onExited: function(exitCode) {
      persistProc.text = ""
      if (exitCode === 0) return
      backend.expectingPersistedHash = ""
      if (exitCode !== 2) backend.log("warning", "clipboard", "could not re-offer the clipboard (" + exitCode + ")", null)
    }
  }

  ThemeSource {
    id: themeSource
    onLoaded: backend.emit("themes.changed", null)
  }

  ScriptCommandSource {
    id: scriptSource
    directory: backend.directoriesReady ? backend.paths.scriptCommands : ""
    onDirectoryChanged: refresh()
    onRevisionChanged: rebuildTimer.restart()
    onMessage: function(level, text, metadata) { backend.log(level, "script-commands", text, metadata) }
  }

  // Launcher.qml shows the result as a toast while the window is open, else a HUD.
  ScriptRunner {
    id: scriptRunner
    onFinished: function(command, result) { backend.emit("scriptCommands.finished", { mode: command.mode, style: result.style, title: result.title }) }
  }

  AppFocuser {
    id: appFocuser
    launcherHasKeyboard: backend.launcherHasKeyboard
    windowBridge: backend.customBridge // [omakast-seam]
    focusExisting: !backend.customBridge || !backend.customBridge.behavior || backend.customBridge.behavior.focusExistingApp !== false // [omakast-seam]
    cycleWhenFocused: !backend.customBridge || !backend.customBridge.behavior || backend.customBridge.behavior.cycleAppWindows !== false // [omakast-seam]
    onLaunchRequested: function(candidate) { backend.launchApp(candidate) }
  }


  Process {
    id: mkdirs
    // Moves directories left under the old name, then creates everything
    // owner-only and repairs modes left readable by older builds.
    command: Paths.setupArgv(backend.paths, [Schema.documents.settings.file, Schema.documents.frecency.file, Schema.documents.calculator.file, Schema.documents.emoji.file, Schema.documents.clipboard.file]
      .map(function(file) { return backend.paths.db + "/" + file }))
    onExited: function(exitCode) {
      if (exitCode !== 0) backend.log("error", "paths", "could not create data directories", { exitCode: exitCode })
      backend.directoriesReady = true
    }
  }

  OmarchyMenuSource {
    id: menuSource
    onRevisionChanged: rebuildTimer.restart()
    onMessage: function(level, text, metadata) { backend.log(level, "omarchy-menu", text, metadata) }
  }

  JsonStore {
    id: settingsStore
    ready: backend.directoriesReady
    path: backend.paths.db + "/" + Schema.documents.settings.file
    migrations: Schema.documents.settings.migrations
    onMessage: function(level, text, metadata) { backend.log(level, "store", text, metadata) }
  }

  JsonStore {
    id: frecencyStore
    ready: backend.directoriesReady
    path: backend.paths.db + "/" + Schema.documents.frecency.file
    migrations: Schema.documents.frecency.migrations
    onMessage: function(level, text, metadata) { backend.log(level, "store", text, metadata) }
  }

  JsonStore {
    id: calculatorStore
    ready: backend.directoriesReady
    path: backend.paths.db + "/" + Schema.documents.calculator.file
    migrations: Schema.documents.calculator.migrations
    onMessage: function(level, text, metadata) { backend.log(level, "store", text, metadata) }
  }

  JsonStore {
    id: emojiStore
    ready: backend.directoriesReady
    path: backend.paths.db + "/" + Schema.documents.emoji.file
    migrations: Schema.documents.emoji.migrations
    onMessage: function(level, text, metadata) { backend.log(level, "store", text, metadata) }
  }

  FileView {
    path: decodeURIComponent(Qt.resolvedUrl("data/emoji.json").toString().replace(/^file:\/\//, ""))
    printErrors: false
    onLoaded: { backend.emojiRaw = text(); backend.emojiDataLoaded = true }
    onLoadFailed: backend.log("error", "emoji", "could not read " + path)
  }

  // Omarchy's emoji keywords (MIT, read in place) make searches like "lol" work.
  FileView {
    path: Quickshell.env("OMARCHY_PATH") ? Quickshell.env("OMARCHY_PATH") + "/shell/plugins/emojis/emojis.json" : ""
    printErrors: false
    onLoaded: { backend.emojiKeywordsRaw = text(); backend.emojiKeywordsSettled = true }
    onLoadFailed: backend.emojiKeywordsSettled = true
  }

  JsonStore {
    id: clipboardStore
    ready: backend.directoriesReady
    path: backend.paths.db + "/" + Schema.documents.clipboard.file
    migrations: Schema.documents.clipboard.migrations
    onMessage: function(level, text, metadata) { backend.log(level, "store", text, metadata) }
    onLoadedChanged: if (loaded) backend.pruneClipboard()
  }

  CalculatorData {
    id: calculatorData
    cacheDir: backend.directoriesReady ? backend.paths.cache : ""
    ratesEnabled: backend.config.currencyRates
    onMessage: function(level, text, metadata) { backend.log(level, "calculator", text, metadata) }
  }

  readonly property int dataRevision: candidatesRevision + (settingsStore.loaded ? 1 : 0) + (frecencyStore.loaded ? 1 : 0)
  property int storeRevision: 0
  Connections { target: settingsStore; function onChanged() { backend.storeRevision++ } }
  Connections { target: frecencyStore; function onChanged() { backend.storeRevision++ } }
  Connections { target: calculatorStore; function onChanged() { backend.storeRevision++ } }
  Connections { target: emojiStore; function onChanged() { backend.storeRevision++ } }

  FileView {
    path: backend.directoriesReady ? backend.paths.configFile : ""
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: {
      try {
        backend.config = Schema.withConfigDefaults(JSON.parse(text()))
      } catch (e) {
        backend.config = Schema.withConfigDefaults(null)
        backend.log("warning", "config", "ignoring unreadable " + path + ": " + e)
      }
    }
    onLoadFailed: backend.config = Schema.withConfigDefaults(null)
  }
}
