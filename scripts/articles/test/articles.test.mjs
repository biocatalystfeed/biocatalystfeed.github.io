import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildArticles } from "../build.mjs";
import { checkDirectory, checkFile } from "../check.mjs";
import { articleErrors, splitDocument } from "../front-matter.mjs";
import { linkPlan } from "../links.mjs";
import { buildHeadlines } from "../../headlines/populate.mjs";
import { eligibleExplainers, explainerItem, explainersFromFeed, placeExplainers } from "../../headlines/bcf-articles.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const draftPath = path.join(root, "articles", "_src", "2026-11-29-sinclair-er-100.md");

test("the Sinclair draft checks and is not published", () => {
  assert.deepEqual(checkFile(draftPath), []);
  assert.equal(fs.existsSync(path.join(root, "articles", "2026", "sinclair-er-100", "index.html")), false);
  assert.equal(fs.existsSync(path.join(root, "articles", "_src", "2026-11-29-sinclair-er-100.review.md")), true);
  const index = fs.readFileSync(path.join(root, "articles", "index.html"), "utf8");
  const feed = JSON.parse(fs.readFileSync(path.join(root, "articles", "feed.json"), "utf8"));
  assert.match(index, /No articles yet\./);
  assert.doesNotMatch(index, /ER-100|og:image|<img/i);
  assert.deepEqual(feed.articles, []);
  const doc = splitDocument(fs.readFileSync(draftPath, "utf8"));
  doc.data.status = "approved";
  const errors = articleErrors(doc);
  assert.ok(errors.some((error) => /audio_checked/.test(error)));
});

test("the builder renders an approved article and skips a draft", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articles-"));
  const src = path.join(dir, "src");
  const out = path.join(dir, "out");
  fs.mkdirSync(src);
  const draft = fs.readFileSync(draftPath, "utf8");
  fs.writeFileSync(path.join(src, "2026-11-29-sinclair-er-100.md"), draft);
  fs.writeFileSync(path.join(src, "2026-11-29-sinclair-er-100.review.md"), "not an article");
  const approved = draft.replace("status: draft", "status: approved").replace("audio_checked: false", "audio_checked: true").replace("2026-11-29-sinclair-er-100", "kept");
  fs.writeFileSync(path.join(src, "2026-11-28-kept.md"), approved.replace("date: 2026-11-29", "date: 2026-11-28"));
  assert.deepEqual(checkDirectory(src), []);
  const articles = buildArticles({ srcDir: src, outDir: out });
  assert.equal(articles.length, 1);
  assert.equal(fs.existsSync(path.join(out, "2026", "sinclair-er-100", "index.html")), false);
  const html = fs.readFileSync(path.join(out, "2026", "kept", "index.html"), "utf8");
  assert.match(html, /Where the evidence stands: In human trials — ER-100 is in a registered Phase 1 safety trial/);
  assert.match(html, /Informational only, not medical advice\./);
  assert.match(html, /mailto:contact@biocat\.ai/);
  assert.doesNotMatch(html, /og:image|Reviewer notes|<img/i);
  assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /Sinclair says age reversal/);
});

test("the checker rejects a missing citation, a long quote, and a banned phrase", () => {
  const doc = splitDocument(fs.readFileSync(draftPath, "utf8"));
  const missing = { ...doc, body: `${doc.body}\n\nThis paragraph names no source.\n` };
  assert.ok(articleErrors(missing).some((error) => /no citation/.test(error)));
  const longQuote = { ...doc, body: `${doc.body}\n\nA speaker said "${"word ".repeat(26).trim()}" in the interview [1].\n` };
  assert.ok(articleErrors(longQuote).some((error) => /26 words/.test(error)));
  const banned = { ...doc, body: `${doc.body}\n\nThe result is a breakthrough for patients [1].\n` };
  assert.ok(articleErrors(banned).some((error) => /banned phrase/.test(error)));
  const quoted = { ...doc, body: `${doc.body}\n\nHe said "this is not a breakthrough claim for patients today" [1].\n` };
  assert.equal(articleErrors(quoted).some((error) => /banned phrase/.test(error)), false);
});

test("explainers stay out of the top four and an empty feed does not change headlines", () => {
  const now = new Date("2026-11-29T00:00:00.000Z");
  const shows = [
    { name: "Huberman Lab", tier: "A" },
    { name: "Lifespan with David Sinclair", tier: "B" },
  ];
  const base = {
    status: "approved",
    date: "2026-11-28",
    title: "A fresh explainer",
    url: "/articles/2026/fresh/",
    show: "Huberman Lab",
    tags: ["longevity"],
    sources: [{ id: 1, type: "paper", title: "Paper", url: "https://doi.org/10.1000/example" }],
  };
  assert.equal(eligibleExplainers([{ ...base, status: "draft" }], { shows, now }).length, 0);
  assert.equal(eligibleExplainers([{ ...base, date: "2026-11-20" }], { shows, now }).length, 0);
  assert.equal(eligibleExplainers([{ ...base, show: "Lifespan with David Sinclair", tags: ["unmatched"] }], { shows, headlines: [], now }).length, 0);
  const matched = eligibleExplainers([{ ...base, show: "Lifespan with David Sinclair", related_headline_id: "story-1" }], {
    shows,
    now,
    headlines: [{ id: "story-1", headline: "Old", significance: 80, published_at: "2026-11-26" }],
  });
  assert.equal(matched.length, 1);
  const many = [0, 1, 2].map((n) => ({ ...base, title: `Item ${n}`, url: `/articles/2026/item-${n}/` }));
  assert.equal(eligibleExplainers(many, { shows, now }).length, 2);
  const page = [0, 1, 2, 3, 4, 5].map((n) => ({ id: `h${n}`, headline: `Headline ${n}`, scout_source: "fda-press", significance: 90 }));
  const placed = placeExplainers(page, matched.map(explainerItem));
  assert.deepEqual(placed.slice(0, 4).map((item) => item.id), ["h0", "h1", "h2", "h3"]);
  assert.equal(placed[4].scout_source, "bcf-articles");
  assert.match(placed[4].headline, /^BCF Explainer:/);
  assert.equal(placed[4].primary_source_url, "https://doi.org/10.1000/example");
  assert.equal(placeExplainers(page.slice(0, 3), matched.map(explainerItem)).some((item) => item.scout_source === "bcf-articles"), false);
  const payload = buildHeadlines({
    today: "2026-11-17",
    feedback: new Map(),
    sources: [],
    candidates: [{
      id: "ema:1",
      headline: "Kept opinion",
      blurb: "One sentence.",
      source_url: "https://www.ema.europa.eu/en/medicines/human/EPAR/example",
      source_type: "regulator",
      source_name: "European Medicines Agency",
      published_at: "2026-11-12",
      scout_source: "ema",
      rule: "ema-opinion",
      adjustments: [],
      dedupe_key: "b",
    }],
  });
  assert.equal(JSON.stringify(placeExplainers(payload.items, [])), JSON.stringify(payload.items));
  assert.deepEqual(explainersFromFeed(path.join(root, "articles", "feed.json"), payload.items, "2026-11-29", path.join(root, "scripts", "articles", "shows.json")), []);
});

test("the link checker honors robots.txt and does not run as part of the build", () => {
  const plan = linkPlan("User-agent: *\nDisallow: /private\nCrawl-delay: 10\n", [
    "https://example.com/public",
    "https://example.com/private/note",
  ]);
  assert.equal(plan[0].allowed, true);
  assert.equal(plan[0].delayMs, 10000);
  assert.equal(plan[1].allowed, false);
  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "articles.yml"), "utf8");
  assert.match(workflow, /node scripts\/articles\/check\.mjs/);
  assert.match(workflow, /node scripts\/articles\/build\.mjs/);
  assert.doesNotMatch(workflow, /calendar\.ics|scripts\/headlines\/populate/);
  assert.match(workflow, /git add articles/);
});
