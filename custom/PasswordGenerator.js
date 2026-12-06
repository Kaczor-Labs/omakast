// Passwords, passphrases, PINs and UUIDs from caller-supplied CSPRNG bytes.
// This file has no random source of its own: QML runs entropyArgv() (the
// kernel CSPRNG) and passes its output through bytesFromHex(); tests pass
// crypto.randomBytes(). Missing or used-up bytes throw. Nothing here may fall
// back to a non-cryptographic generator.

var ENTROPY_BYTES = 1024
var COPY_HELPER = "omacast-copy-secret"

var CLASSES = {
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lower: "abcdefghijklmnopqrstuvwxyz",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?"
}
var AMBIGUOUS = "Il1O0o|`'\";:,."

var PRESETS = [
  { id: "strong", title: "Strong Password", detail: "20 chars", kind: "chars", length: 20, classes: ["upper", "lower", "digits", "symbols"], unambiguous: true },
  { id: "long", title: "Long Password", detail: "32 chars", kind: "chars", length: 32, classes: ["upper", "lower", "digits", "symbols"], unambiguous: false },
  { id: "passphrase", title: "Memorable Passphrase", detail: "4 words", kind: "passphrase", words: 4, separator: "-" },
  { id: "pin", title: "PIN", detail: "6 digits", kind: "chars", length: 6, classes: ["digits"], unambiguous: false },
  { id: "alphanumeric", title: "Alphanumeric", detail: "16 chars", kind: "chars", length: 16, classes: ["upper", "lower", "digits"], unambiguous: false },
  { id: "uuid", title: "UUID v4", detail: "", kind: "uuid" }
]

// 1024 words, so one word is exactly 10 bits and no pick is ever rejected.
var WORDS = (
  "able acid acre actor adobe adult agent agile agree ahead ajar alarm alert algae alien alike " +
  "alley alloy aloft alone altar amber ample amuse angle ankle apple apply aqua arbor argue armor " +
  "array arrow atlas atom audio audit avid avoid award aware axis bacon bagel baker bamboo banjo " +
  "basic basil batch bath beach bead bean beard beech began being belt berry bike birch bird " +
  "blade blank blaze blend blimp blink block bloom bluff blunt board boat bolt bonus boost boot " +
  "born boss bowl boxer brain brake brass brave break brick brief bring broad broil broom brush " +
  "budge buggy bulb bulk bunny cabin cache cadet cake calm camp canal cane canoe cape card " +
  "carol carry case cash catch cause cedar cello chair chalk chant charm chase cheek chef chess " +
  "chew chief chili chill chip chirp choir chomp chord chore cider cigar circle city clad claim " +
  "clap clash class claw clean clear click cliff cling clip clock clone cloud clove club clue " +
  "coal coast cobra cocoa coil coin cold colt comic cook copy coral cork corn count court " +
  "cozy craft crate crawl cream creek crest crew crisp crop crowd crown crush crust cuff curl " +
  "curve cycle dairy daisy dare dark dash data dawn deal debug decal decor deed deer delay " +
  "demo denim dent depth desk dial dice diet dime diner dish ditch dizzy dock doll dome " +
  "donut door dough dove doze draft drama draw dress drift drink drive drop drum duet duke " +
  "dusk dust dwarf dwell early earn easel east eaten ebony edge edit elbow elder elope elude " +
  "ember emit enact enjoy entry envoy equal equip erupt essay evade even every exact excel exit " +
  "extra fable fact fade faith fall fancy fang fast fawn feed felt fern ferry fever fiber " +
  "fifty file final finch fire firm fish five flag flake flap flash fleet flick flint flip " +
  "flock flood flour flow fluid flute focus foil folk font foot force fork form forum found " +
  "fresh fried frog front froze fruit fuel full funny fuse gain gala gate gauge gear gecko " +
  "ghost giant gills ginger glad glass gleam glide globe glory glove glow goal goat gold golf " +
  "good goose gown grab grade grain grant grape grasp grass gray graze green greet grill grin " +
  "grit groom grove grow guard guava guest guide gulf gull guru gush habit hair hall halo " +
  "hang happy hardy harp haven hawk heap heart heavy hedge hello helm herb hero hill hint " +
  "hobby hold holly home hood hoof hoop horn host hotel hour house hull human hump hunt " +
  "husk hydro icing icon idle igloo inbox inch infer inlet input iris island issue ivory jade " +
  "jeans jeep jewel jiffy joke jolly juice jumbo june junk kale karma keep kelp kettle kick " +
  "kind king kite kitty knack knee knelt knife knob knock koala label lake lamb land lane " +
  "large laser late lava layer leaf learn lease least ledge legal lemon lens level light lilac " +
  "limb lime line linen lion list live llama loaf loan local lodge logic long loom loop " +
  "loud love luck lucky lunch lure lyric macaw magma maid main major mango manor march mark " +
  "mask match math mayor maze meant medal melon memo menu mercy merit merry metal meter midst " +
  "mild mill mimic mind mine minus mirth mitt moat modal model mold mole month mood moose " +
  "moral moss motel motor motto mount mouse move movie muffin mulch mural muse musk mute nail " +
  "name navy near neck need nerve nest next nice niece night noble noise noon north note " +
  "noun nudge nurse oasis ocean offer often olive omega onion onset opal open optic orbit order " +
  "organ otter ounce oval oven owner oxide pace pack pail paint palm panda pansy pant park " +
  "party paste patch patio pause peace peach pearl pecan peel peer perch perk phone photo pick " +
  "pier pine pink pipe pitch pixel pizza plaid plain plank plant play plaza plot plow plum " +
  "plus poet point pole polo pony pool port pose pouch pound power prank price pride print " +
  "prism probe prong prose proud prowl prune pulse puma punch pupil purse push quack quail quart " +
  "queen quest quick quill quilt quite quota rabbit race radar radio rail rain rake rally ranch " +
  "range rate raven reach react ready realm recap reef relax relay remix rent reset rest rhyme " +
  "rice ride ridge rigid ring ripe rise rival river roam roar robe robin rock rodeo role " +
  "roll room root rose rotor rough round rover royal rule rumor rush rust sack safe sage " +
  "sail salon salsa same sand satin sauce save scale scene scent scoop scope scout scrap scrub " +
  "seal sedan seed self sell sense serve shade shaft shape share sharp shawl sheep sheet shell " +
  "shift ship shirt shoe shop short show side sift sign silk silo silver sink siren skate " +
  "skill skirt slab sled sleek slept slice slim sling slope slot small smart smoke snack snap " +
  "snare snow snug soap soar soda sofa soil solar solo solve soon sound south space span " +
  "spark spear speed spend spice spin spine spoon sport spray spree spun spur stack staff stain " +
  "stair stamp stand start stash stay steak steel steep step stew still sting stock stone stop " +
  "store story stout straw stray strum stub stuff stump suds sugar sunny super sushi swamp swap " +
  "sway sweet swept swim swing sword syrup tack taco take tale tall tank tart task taxi " +
  "teach tell tempo term test thank thaw thick thing third thorn throw thumb tidy tiger tilt " +
  "time tiny tire toast today tone tool torch total tour towel town trace trade trail trait " +
  "tray tree trek trial tribe trim trio troop trout true trunk truth tuba tulip tuna turf " +
  "turn tutor tweed twig twin twist type uncle under union unit until upper urge usage usual " +
  "utter valid value vapor vase vegan veil velvet vent verb verse vibe video vigor villa vinyl " +
  "viola visa visit vista vital vocal vogue volt vote wade wafer wagon waist walk wall wand " +
  "want wash wasp water wave wedge week well west wheat wheel while whim whisk white wick " +
  "wide width wife will wilt wing wink wire wise witty wolf wool word world worm woven " +
  "wrap wrist write yard yarn yeast yell yield yoga yolk young yoyo zebra zest zinc zone"
).split(" ")

function entropyArgv() {
  // -v: od must not fold repeated lines into "*".
  return ["od", "-An", "-v", "-tx1", "-N", String(ENTROPY_BYTES), "/dev/urandom"]
}

function bytesFromHex(text) {
  var hex = String(text === null || text === undefined ? "" : text).replace(/\s+/g, "")
  if (!/^([0-9a-fA-F]{2})+$/.test(hex)) throw new Error("PasswordGenerator needs CSPRNG bytes as hex")
  var out = []
  for (var i = 0; i < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16))
  return out
}

function reader(bytes) {
  if (!bytes || typeof bytes !== "object" || typeof bytes.length !== "number") throw new Error("PasswordGenerator needs CSPRNG bytes")
  var pos = 0
  function next() {
    if (pos >= bytes.length) throw new Error("PasswordGenerator ran out of CSPRNG bytes")
    var b = bytes[pos++]
    if (typeof b !== "number" || b !== (b & 255)) throw new Error("PasswordGenerator got a non-byte value")
    return b
  }
  // Uniform in [0, n): values past the last full bucket are drawn again, so
  // no index is more likely than another.
  function below(n) {
    if (typeof n !== "number" || n !== Math.floor(n) || n < 1 || n > 65536) throw new Error("PasswordGenerator pick out of range")
    var span = n <= 256 ? 256 : 65536
    var limit = span - span % n
    for (;;) {
      var v = n <= 256 ? next() : next() * 256 + next()
      if (v < limit) return v % n
    }
  }
  return { next: next, below: below }
}

function presetById(id) {
  for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i]
  throw new Error("Unknown password preset: " + String(id))
}

function presetLabel(preset) {
  return preset.detail ? preset.title + " (" + preset.detail + ")" : preset.title
}

function clampInt(value, fallback, min, max) {
  var n = typeof value === "number" ? Math.floor(value) : NaN
  if (n !== n) return fallback
  return Math.max(min, Math.min(max, n))
}

function resolve(id, overrides) {
  var p = presetById(id)
  var o = overrides && typeof overrides === "object" ? overrides : {}
  var spec = { id: p.id, kind: p.kind }
  if (p.kind === "chars") {
    spec.unambiguous = typeof o.unambiguous === "boolean" ? o.unambiguous : p.unambiguous
    spec.sets = p.classes.map(function(name) {
      var set = CLASSES[name]
      if (!spec.unambiguous) return set
      return set.split("").filter(function(ch) { return AMBIGUOUS.indexOf(ch) < 0 }).join("")
    })
    spec.length = clampInt(o.length, p.length, p.classes.length > 1 ? 8 : 4, 128)
  } else if (p.kind === "passphrase") {
    spec.words = clampInt(o.words, p.words, 3, 10)
    spec.separator = p.separator
  }
  return spec
}

function log2(x) {
  return Math.log(x) / Math.LN2
}

// Bits for `length` uniform picks from the joined sets, given that every set
// must appear at least once (inclusion-exclusion over the missing sets).
function charsEntropy(sizes, length) {
  var total = 0
  for (var i = 0; i < sizes.length; i++) total += sizes[i]
  var kept = 0
  for (var mask = 0; mask < (1 << sizes.length); mask++) {
    var missing = 0
    var sign = 1
    for (var j = 0; j < sizes.length; j++) {
      if (mask & (1 << j)) { missing += sizes[j]; sign = -sign }
    }
    kept += sign * Math.pow((total - missing) / total, length)
  }
  return length * log2(total) + log2(kept)
}

function entropyOfSpec(spec) {
  if (spec.kind === "uuid") return 122
  if (spec.kind === "passphrase") return spec.words * log2(WORDS.length) + log2(10)
  return charsEntropy(spec.sets.map(function(s) { return s.length }), spec.length)
}

function entropyOf(id, overrides) {
  return entropyOfSpec(resolve(id, overrides))
}

function strength(bits) {
  if (bits < 40) return "Weak"
  if (bits < 64) return "Fair"
  if (bits < 100) return "Strong"
  return "Very Strong"
}

function badge(bits) {
  return Math.floor(bits) + "-bit · " + strength(bits)
}

function makeChars(spec, r) {
  var all = spec.sets.join("")
  for (;;) {
    var out = ""
    for (var i = 0; i < spec.length; i++) out += all.charAt(r.below(all.length))
    var complete = true
    for (var s = 0; s < spec.sets.length && complete; s++) {
      var found = false
      for (var c = 0; c < out.length && !found; c++) found = spec.sets[s].indexOf(out.charAt(c)) >= 0
      complete = found
    }
    // A candidate without every class is dropped whole, which keeps the
    // accepted ones uniform.
    if (complete) return out
  }
}

function makePassphrase(spec, r) {
  var parts = []
  for (var i = 0; i < spec.words; i++) {
    var word = WORDS[r.below(WORDS.length)]
    parts.push(word.charAt(0).toUpperCase() + word.slice(1))
  }
  parts.push(String(r.below(10)))
  return parts.join(spec.separator)
}

function makeUuid(r) {
  var hex = ""
  for (var i = 0; i < 16; i++) {
    var b = r.next()
    if (i === 6) b = (b & 0x0f) | 0x40
    if (i === 8) b = (b & 0x3f) | 0x80
    hex += (b < 16 ? "0" : "") + b.toString(16)
  }
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20)
}

function generateWith(r, id, overrides) {
  var spec = resolve(id, overrides)
  var value = spec.kind === "uuid" ? makeUuid(r) : (spec.kind === "passphrase" ? makePassphrase(spec, r) : makeChars(spec, r))
  var bits = entropyOfSpec(spec)
  return { id: spec.id, value: value, entropyBits: Math.floor(bits), strength: strength(bits), badge: badge(bits) }
}

function generate(id, bytes, overrides) {
  return generateWith(reader(bytes), id, overrides)
}

// One value per preset from a single buffer; no byte is used twice.
// overridesById is optional: { strong: { length: 24 }, passphrase: { words: 5 } }.
function generateAll(bytes, overridesById) {
  var r = reader(bytes)
  var o = overridesById && typeof overridesById === "object" ? overridesById : {}
  return PRESETS.map(function(p) { return generateWith(r, p.id, o[p.id]) })
}

// Launcher rows. The value is the title, so the user sees what Enter copies.
// A row has no `run`: the caller writes `value` to COPY_HELPER's stdin.
function rows(bytes, overridesById) {
  return generateAll(bytes, overridesById).map(function(g) {
    return {
      id: "password:" + g.id,
      type: "password",
      kind: "password",
      title: g.value,
      subtitle: presetLabel(presetById(g.id)) + " · " + g.entropyBits + "-bit",
      typeLabel: g.strength,
      accessory: g.badge,
      glyph: "",
      glyphFont: "",
      keywords: [],
      preset: g.id,
      value: g.value,
      entropyBits: g.entropyBits,
      strength: g.strength,
      rootSearch: { when: "never" }
    }
  })
}

function actionsFor(row) {
  return [
    { id: "copy-secret", title: "Copy to Clipboard", shortcut: "↵", section: "primary", icon: "" },
    { id: "regenerate", title: "Regenerate", shortcut: "Ctrl R", section: "primary", icon: "" }
  ]
}

if (typeof module !== "undefined") {
  module.exports = {
    ENTROPY_BYTES: ENTROPY_BYTES,
    COPY_HELPER: COPY_HELPER,
    PRESETS: PRESETS,
    WORDS: WORDS,
    entropyArgv: entropyArgv,
    bytesFromHex: bytesFromHex,
    reader: reader,
    presetLabel: presetLabel,
    charsEntropy: charsEntropy,
    entropyOf: entropyOf,
    strength: strength,
    badge: badge,
    generate: generate,
    generateAll: generateAll,
    rows: rows,
    actionsFor: actionsFor
  }
}
