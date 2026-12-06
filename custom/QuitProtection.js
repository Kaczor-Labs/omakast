var QUIT_PROTECTION_DEFAULTS = {
  mode: "doublePress",
  doublePressWindowMs: 1000,
  holdDurationMs: 800,
  excludedApps: []
}

var QUIT_PROTECTION_LIMITS = {
  doublePressWindowMs: { min: 300, max: 3000 },
  holdDurationMs: { min: 300, max: 2500 },
  excludedApps: 64,
  appLength: 128,
  desktopNames: 256,
  nameLength: 64
}

function qpIsPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function qpClampInt(val, fallback, lim) {
  var n = Number(val)
  if (val === null || val === undefined || val === "" || typeof val === "boolean" || !isFinite(n)) return fallback
  return Math.max(lim.min, Math.min(lim.max, Math.round(n)))
}

function qpCleanText(value, maxLen) {
  if (typeof value !== "string") return ""
  return value.replace(/[\u0000-\u001f\u007f]/g, "").replace(/^\s+|\s+$/g, "").slice(0, maxLen)
}

function normalizeQuitProtection(raw) {
  var src = qpIsPlainObject(raw) ? raw : {}
  var apps = []
  var seen = {}
  var list = Array.isArray(src.excludedApps) ? src.excludedApps : []
  for (var i = 0; i < list.length && apps.length < QUIT_PROTECTION_LIMITS.excludedApps; i++) {
    var app = qpCleanText(list[i], QUIT_PROTECTION_LIMITS.appLength)
    var key = app.toLowerCase()
    if (!app || Object.prototype.hasOwnProperty.call(seen, key)) continue
    seen[key] = true
    apps.push(app)
  }
  return {
    mode: src.mode === "hold" ? "hold" : "doublePress",
    doublePressWindowMs: qpClampInt(src.doublePressWindowMs, QUIT_PROTECTION_DEFAULTS.doublePressWindowMs, QUIT_PROTECTION_LIMITS.doublePressWindowMs),
    holdDurationMs: qpClampInt(src.holdDurationMs, QUIT_PROTECTION_DEFAULTS.holdDurationMs, QUIT_PROTECTION_LIMITS.holdDurationMs),
    excludedApps: apps
  }
}

function qpLuaString(s) {
  var str = String(s === undefined || s === null ? "" : s)
  var out = ""
  for (var i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i)
    var ch = str.charAt(i)
    if (ch === "\\") out += "\\\\"
    else if (ch === "\"") out += "\\\""
    else if (code < 32 || code === 127) {
      var dec = String(code)
      while (dec.length < 3) dec = "0" + dec
      out += "\\" + dec
    } else out += ch
  }
  return "\"" + out + "\""
}

function qpDesktopNames(desktopNames) {
  var out = []
  if (!qpIsPlainObject(desktopNames)) return out
  var seen = {}
  var keys = Object.keys(desktopNames).sort()
  for (var i = 0; i < keys.length && out.length < QUIT_PROTECTION_LIMITS.desktopNames; i++) {
    var key = qpCleanText(keys[i], QUIT_PROTECTION_LIMITS.appLength).toLowerCase()
    var name = qpCleanText(desktopNames[keys[i]], QUIT_PROTECTION_LIMITS.nameLength)
    if (!key || !name || Object.prototype.hasOwnProperty.call(seen, key)) continue
    seen[key] = true
    out.push("[" + qpLuaString(key) + "] = " + qpLuaString(name))
  }
  return out
}

function renderQuitProtectionLua(enabled, opts, desktopNames) {
  if (!enabled) return ""
  var o = normalizeQuitProtection(opts)
  var hold = o.mode === "hold"
  var excluded = o.excludedApps.map(function(app) { return qpLuaString(app.toLowerCase()) })
  var names = qpDesktopNames(desktopNames)
  var L = [
    "-- Quit Protection: managed by Omakast Settings.",
    "do",
    "  local excluded = { " + excluded.join(", ") + " }",
    "  local names = { " + names.join(", ") + " }",
    "  local function shell_quote(v)",
    "    return \"'\" .. string.gsub(tostring(v), \"'\", \"'\\\\''\") .. \"'\"",
    "  end",
    "  local function json_string(v)",
    "    local s = string.gsub(tostring(v), '[%c\"\\\\]', function(c)",
    "      if c == '\"' then return '\\\\\"' end",
    "      if c == '\\\\' then return '\\\\\\\\' end",
    "      return string.format('\\\\u%04x', string.byte(c))",
    "    end)",
    "    return '\"' .. s .. '\"'",
    "  end",
    "  local function osd(message, duration)",
    "    hl.exec_cmd(\"omarchy-shell osd show \" .. shell_quote('{\"icon\":\"\",\"message\":' .. json_string(message) .. ',\"duration\":' .. tostring(duration) .. '}'))",
    "  end",
    "  local function osd_close()",
    "    hl.exec_cmd(\"omarchy-shell osd close\")",
    "  end",
    "  local function app_label(w)",
    "    local cls = tostring(w.class or \"\")",
    "    local label = names[string.lower(cls)] or names[string.lower(tostring(w.initial_class or \"\"))]",
    "    if not label then",
    "      label = string.gsub(cls, \"^TUI%.\", \"\")",
    "      if string.match(label, \"^%a[%w%-]*%.[%w%-]+%.[%w%-%.]+$\") then label = string.match(label, \"([^%.]+)$\") end",
    "      label = string.gsub(label, \"^%l\", string.upper)",
    "    end",
    "    label = string.gsub(label, \"%c\", \"\")",
    "    if #label > 48 then label = string.gsub(string.sub(label, 1, 48), \"[\\128-\\255]+$\", \"\") end",
    "    if label == \"\" then label = \"App\" end",
    "    return label",
    "  end",
    "  local function is_excluded(w)",
    "    local a = string.lower(tostring(w.class or \"\"))",
    "    local b = string.lower(tostring(w.initial_class or \"\"))",
    "    for _, e in ipairs(excluded) do",
    "      if (a ~= \"\" and string.find(a, e, 1, true)) or (b ~= \"\" and string.find(b, e, 1, true)) then return true end",
    "    end",
    "    return false",
    "  end",
    "  local function close_window(addr)",
    "    if addr then hl.dispatch(hl.dsp.window.close({ window = \"address:\" .. addr }))",
    "    else hl.dispatch(hl.dsp.window.close()) end",
    "  end",
    "  hl.unbind(\"SUPER + Q\")"
  ]
  if (!hold) {
    L.push(
      "  local window_ms = " + o.doublePressWindowMs,
      "  local armed_addr, arm_gen = nil, 0",
      "  o.bind(\"SUPER + Q\", \"Quit Protection (Cmd+Q)\", function()",
      "    local w = hl.get_active_window()",
      "    if not w or not w.address or is_excluded(w) then close_window(w and w.address) return end",
      "    arm_gen = arm_gen + 1",
      "    if armed_addr == w.address then",
      "      armed_addr = nil",
      "      osd_close()",
      "      close_window(w.address)",
      "      return",
      "    end",
      "    armed_addr = w.address",
      "    local my_gen = arm_gen",
      "    osd(\"Press Cmd+Q again to quit \" .. app_label(w), window_ms)",
      "    hl.timer(function()",
      "      if arm_gen == my_gen then armed_addr = nil end",
      "    end, { timeout = window_ms, type = \"oneshot\" })",
      "  end)"
    )
  } else {
    L.push(
      "  local hold_ms = " + o.holdDurationMs,
      "  local holding, hold_gen = false, 0",
      "  local function has_key_state() return type(hl.is_key_down) == \"function\" end",
      "  local function key_down(code) return has_key_state() and hl.is_key_down(code) end",
      "  local function cancel_hold()",
      "    if not holding then return end",
      "    holding = false",
      "    hold_gen = hold_gen + 1",
      "    osd_close()",
      "  end",
      "  o.bind(\"SUPER + Q\", \"Quit Protection (Hold Cmd+Q)\", function()",
      "    local w = hl.get_active_window()",
      "    if not w or not w.address or is_excluded(w) then close_window(w and w.address) return end",
      "    if holding then return end",
      "    holding = true",
      "    hold_gen = hold_gen + 1",
      "    local my_gen, target_addr = hold_gen, w.address",
      "    osd(\"Hold Cmd+Q to quit \" .. app_label(w), hold_ms)",
      "    hl.timer(function()",
      "      if hold_gen == my_gen and holding then",
      "        holding = false",
      "        osd_close()",
      "        if not has_key_state() or key_down(133) or key_down(134) then close_window(target_addr) end",
      "      end",
      "    end, { timeout = hold_ms, type = \"oneshot\" })",
      "  end)",
      // Any released key that is not Super ends the hold, so no layout's Q position is assumed.
      // The event fires before Hyprland updates its key state: the released Super comes from the
      // event (133 and 134 are the Super keycodes) and the other one from hl.is_key_down.
      "  hl.on(\"input.keyboard.key\", function(code, time, state)",
      "    if not holding or state ~= 0 then return end",
      "    if (code ~= 133 and code ~= 134) or not key_down(267 - code) then cancel_hold() end",
      "  end)"
    )
  }
  L.push("end")
  return L.join("\n") + "\n"
}

if (typeof module !== "undefined") {
  module.exports = {
    QUIT_PROTECTION_DEFAULTS: QUIT_PROTECTION_DEFAULTS,
    QUIT_PROTECTION_LIMITS: QUIT_PROTECTION_LIMITS,
    normalizeQuitProtection: normalizeQuitProtection,
    renderQuitProtectionLua: renderQuitProtectionLua
  }
}
