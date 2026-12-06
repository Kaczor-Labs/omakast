const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const Snippets = require("../custom/Snippets.js")

test("Snippets runs in clean ES5 VM context without Node or Qt globals", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "custom", "Snippets.js"), "utf8")
  const ctx = vm.createContext({})
  vm.runInContext(src, ctx)
  const out = ctx.expandSnippet("Hello {argument name=\"who\" default=\"world\"}!", { arguments: { who: "Omarchy" } })
  assert.equal(out.text, "Hello Omarchy!")
})

test("saveSnippet, keyword uniqueness, and deleteSnippet handle second item cleanly", () => {
  const r1 = Snippets.saveSnippet([], { name: "Signature", keyword: "!sig", content: "Best regards" }, "", 100)
  assert.equal(r1.ok, true)
  const r2 = Snippets.saveSnippet(r1.list, { name: "Greeting", keyword: "!hi", content: "Hi {argument name=\"name\"}" }, "", 200)
  assert.equal(r2.ok, true)
  assert.equal(r2.list.length, 2)

  const dup = Snippets.saveSnippet(r2.list, { name: "Other", keyword: "!sig", content: "x" }, "", 300)
  assert.equal(dup.ok, false)

  const edit2 = Snippets.saveSnippet(r2.list, { name: "Greeting Edited", keyword: "!hi", content: "Hey!" }, r2.item.id, 400)
  assert.equal(edit2.ok, true)
  assert.equal(edit2.list[1].name, "Greeting Edited")

  const del = Snippets.deleteSnippet(edit2.list, r2.item.id)
  assert.equal(del.ok, true)
  assert.deepEqual(del.list.map((s) => s.id), ["signature"])
})

test("expandSnippet evaluates dates, offsets, modifiers, clipboard, uuid, cursor, arguments, and nested snippets", () => {
  const fixedNow = new Date(2026, 11, 5, 14, 30, 0).getTime()
  const snippets = [
    { id: "sig", name: "Sig", content: "Regards,{cursor} Team" },
    { id: "cycle", name: "Cycle", content: "{snippet name=\"Cycle\"}" }
  ]

  const out = Snippets.expandSnippet(
    'Date={date format="yyyy-MM-dd" offset="+2d"}, Clip={clipboard | trim | uppercase}, UUID={uuid}, Arg={argument name="env" default="prod"}, Ref={snippet name="Sig"}',
    {
      nowMs: fixedNow,
      clipboard: "  hello world  ",
      uuid: () => "11111111-2222-4333-8444-555555555555",
      arguments: {},
      snippetsByName: snippets
    }
  )
  assert.equal(out.text, "Date=2026-12-07, Clip=HELLO WORLD, UUID=11111111-2222-4333-8444-555555555555, Arg=prod, Ref=Regards, Team")
  assert.equal(Snippets.needsClipboard("x {clipboard}"), true)
  assert.equal(Snippets.needsClipboard("x {uuid}"), false)

  const cyc = Snippets.expandSnippet('{snippet name="Cycle"}', { snippetsByName: snippets })
  assert.ok(typeof cyc.text === "string")
})

test("extractArguments, searchSections, and detailFor match launcher shapes", () => {
  const s = Snippets.normalizeSnippet({
    id: "pr",
    name: "PR Intro",
    keyword: "!pr",
    tags: ["git", "review"],
    content: 'PR {argument name="repo" default="app"} for {argument name="area"} ({clipboard})'
  }, 10)
  const cand = Snippets.toCandidate(s)
  assert.equal(cand.id, "snippet:pr")
  assert.equal(cand.kind, "snippet")
  assert.equal(cand.alias, "!pr")
  assert.equal(cand.arguments.length, 2)
  assert.equal(cand.arguments[0].required, false)
  assert.equal(cand.arguments[1].required, true)

  const secs = Snippets.searchSections([s], "!pr")
  assert.equal(secs[0].rows.length, 1)
  assert.equal(secs[0].rows[0].id, "snippet:pr")

  const detail = Snippets.detailFor(s, "PR app for auth (clip)")
  assert.equal(detail.text, "PR app for auth (clip)")
  assert.ok(detail.info.some((r) => r.label === "Keyword" && r.value === "!pr"))
})

test("toCandidate caps the snippet subtitle so the search helper accepts the index", () => {
  const big = Snippets.toCandidate(Snippets.normalizeSnippet({ id: "big", name: "Big", content: "lorem ipsum ".repeat(4000) }, 1))
  assert.ok(big.subtitle.length <= 201, String(big.subtitle.length))
  assert.ok(Buffer.byteLength(big.subtitle) < 16384)
  assert.ok(big.subtitle.endsWith("…"))
  const emoji = Snippets.toCandidate(Snippets.normalizeSnippet({ id: "e", name: "E", content: "a".repeat(199) + "\u{1F600}".repeat(10) }, 1))
  assert.ok(emoji.subtitle.isWellFormed(), "no half of a surrogate pair")
  assert.equal(Snippets.toCandidate(Snippets.normalizeSnippet({ id: "s", name: "S", content: "a\n\tb" }, 1)).subtitle, "a b")
  assert.equal(Snippets.toCandidate({ id: "lead", name: "L", content: " ".repeat(1000) + "abc" }).subtitle, "abc")
  const huge = Snippets.toCandidate({ id: "h", name: "n".repeat(20000), content: "x", tags: Array.from({ length: 2000 }, (_, i) => i + "t".repeat(20000)) })
  assert.ok(Buffer.byteLength(huge.title) < 16384)
  assert.ok(huge.keywords.length <= 64 && huge.keywords.every((k) => Buffer.byteLength(k) < 16384))
})
