import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildArticles } from "../build.mjs";
import { checkDirectory, mainGateErrors } from "../check.mjs";
import { articleErrors, splitDocument } from "../front-matter.mjs";
import { linkPlan } from "../links.mjs";
import { buildHeadlines } from "../../headlines/populate.mjs";
import { eligibleExplainers, explainerItem, explainersFromFeed, placeExplainers } from "../../headlines/bcf-articles.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const fixture = `---
type: explainer
title: "Example explainer"
dek: "A short dek for the test."
date: 2026-11-29
updated: 2026-11-29
author: "BioCatalyst Feed staff"
tags: [explainer, example]
claim:
  speaker: "A speaker"
  show: "Huberman Lab"
  episode_title: "An episode"
  episode_date: 2026-11-25
  timestamps: ["01:00"]
  url: "https://example.com/episode"
  transcript_source: official
  audio_checked: false
evidence_stage: "In human trials"
evidence_note: "This is a registered test sentence."
status: draft
corrections: []
sources:
  - id: 1
    title: "A paper"
    publisher: "Nature"
    url: "https://doi.org/10.1000/example"
    type: paper
    fetched_at: 2026-11-29
---

## The claim

The speaker said "a short quote" in the episode [1].
`;

test("the published Sinclair explainer is public and main rejects a draft", () => {
  const index = fs.readFileSync(path.join(root, "articles", "index.html"), "utf8");
  const page = fs.readFileSync(path.join(root, "articles", "2026", "sinclair-er-100", "index.html"), "utf8");
  const feed = JSON.parse(fs.readFileSync(path.join(root, "articles", "feed.json"), "utf8"));
  assert.match(index, /\/articles\/2026\/sinclair-er-100\//);
  assert.match(page, /Where the evidence stands: In human trials — ER-100 is in a registered Phase 1 safety trial/);
  assert.match(page, /Informational only, not medical advice\./);
  assert.match(page, /Age reversal is in humans now\./);
  assert.doesNotMatch(page, /og:image|Reviewer notes|<img/i);
  const sinclair = feed.articles.find((article) => article.url === "/articles/2026/sinclair-er-100/");
  assert.ok(sinclair);
  assert.equal(sinclair.status, "approved");
  assert.ok(feed.articles.every((article) => article.status === "approved"));
  const handshake = fs.readFileSync(path.join(root, "articles", "2026", "handshake-ai-wet-lab-data", "index.html"), "utf8");
  assert.match(handshake, /Where the evidence stands: Unverified — The model scores come from Handshake AI(?:'|&#39;)s own VIALS benchmark/);
  assert.match(handshake, /Informational only, not medical advice\./);
  assert.doesNotMatch(handshake, /og:image|Reviewer notes|<img/i);
  assert.equal(fs.readdirSync(path.join(root, "articles", "_src")).some((name) => name.endsWith(".review.md")), false);
  assert.deepEqual(mainGateErrors(path.join(root, "articles")), []);
  const clean = fs.mkdtempSync(path.join(os.tmpdir(), "articles-clean-"));
  assert.deepEqual(mainGateErrors(clean), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articles-main-"));
  fs.mkdirSync(path.join(dir, "_src"));
  fs.writeFileSync(path.join(dir, "_src", "2026-11-29-example.md"), fixture);
  fs.writeFileSync(path.join(dir, "_src", "2026-11-29-example.review.md"), "notes");
  const blocked = mainGateErrors(dir);
  assert.ok(blocked.some((error) => /not approved|is draft/.test(error)));
  assert.ok(blocked.some((error) => /\.review\.md/.test(error)));
  const doc = splitDocument(fixture);
  assert.deepEqual(articleErrors(doc), []);
});

test("an approved article needs an audio check or an accepted official transcript", () => {
  const audio = splitDocument(fixture);
  audio.data.status = "approved";
  audio.data.claim.audio_checked = true;
  assert.deepEqual(articleErrors(audio), []);

  const transcript = splitDocument(fixture);
  transcript.data.status = "approved";
  transcript.data.quote_verification = "official_transcript_accepted_by_publisher";
  transcript.data.quote_verification_date = "2026-11-29";
  assert.equal(transcript.data.claim.audio_checked, false);
  assert.deepEqual(articleErrors(transcript), []);

  const refused = (mutate) => {
    const doc = splitDocument(fixture);
    doc.data.status = "approved";
    mutate(doc.data);
    return articleErrors(doc);
  };
  for (const errors of [
    refused(() => {}),
    refused((data) => {
      data.quote_verification = "publisher_notes";
      data.quote_verification_date = "2026-11-29";
    }),
    refused((data) => {
      data.quote_verification = "official_transcript_accepted_by_publisher";
    }),
    refused((data) => {
      data.quote_verification = "official_transcript_accepted_by_publisher";
      data.quote_verification_date = "November 29, 2026";
    }),
  ]) {
    assert.ok(errors.some((error) => /audio_checked: true or quote_verification/.test(error)));
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articles-approval-"));
  fs.mkdirSync(path.join(dir, "_src"));
  const unverified = fixture.replace("status: draft", "status: approved");
  fs.writeFileSync(path.join(dir, "_src", "2026-11-29-example.md"), unverified);
  assert.ok(mainGateErrors(dir).some((error) => /quote_verification/.test(error)));
  const accepted = unverified.replace(
    "audio_checked: false",
    "audio_checked: false\nquote_verification: official_transcript_accepted_by_publisher\nquote_verification_date: 2026-11-29",
  );
  fs.writeFileSync(path.join(dir, "_src", "2026-11-29-example.md"), accepted);
  assert.deepEqual(mainGateErrors(dir), []);
});

test("the builder renders an approved article and skips a draft", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articles-"));
  const src = path.join(dir, "src");
  const out = path.join(dir, "out");
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, "2026-11-29-example.md"), fixture);
  fs.writeFileSync(path.join(src, "2026-11-29-example.review.md"), "not an article");
  const approved = fixture.replace("status: draft", "status: approved").replace("audio_checked: false", "audio_checked: true");
  fs.writeFileSync(path.join(src, "2026-11-28-kept.md"), approved.replace("date: 2026-11-29", "date: 2026-11-28"));
  assert.deepEqual(checkDirectory(src), []);
  const articles = buildArticles({ srcDir: src, outDir: out });
  const draftOnly = path.join(dir, "draft-only");
  const emptyOut = path.join(dir, "empty");
  fs.mkdirSync(draftOnly);
  fs.writeFileSync(path.join(draftOnly, "2026-11-29-example.md"), fixture);
  assert.equal(buildArticles({ srcDir: draftOnly, outDir: emptyOut }).length, 0);
  assert.match(fs.readFileSync(path.join(emptyOut, "index.html"), "utf8"), /No articles yet\./);
  assert.equal(articles.length, 1);
  assert.equal(fs.existsSync(path.join(out, "2026", "example", "index.html")), false);
  const html = fs.readFileSync(path.join(out, "2026", "kept", "index.html"), "utf8");
  assert.match(html, /Where the evidence stands: In human trials — This is a registered test sentence\./);
  assert.match(html, /Informational only, not medical advice\./);
  assert.match(html, /mailto:contact@biocat\.ai/);
  assert.doesNotMatch(html, /og:image|Reviewer notes|<img/i);
  assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /Example explainer/);
});

test("the checker rejects a missing citation, a long quote, and a banned phrase", () => {
  const doc = splitDocument(fixture);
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
