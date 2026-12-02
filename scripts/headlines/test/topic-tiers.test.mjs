import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ARTICLE_BOOST, LEAD_MAX_ITEM_HOURS, LEAD_ROTATION_BUCKET_HOURS, assignLead, enforceTopSlots, rankScore, resolveTopicTier, rotationBucket, scoreItem } from "../ranking.mjs";
import { classifyTopic, TOPIC_TIERS, topicWeight } from "../topic-tiers.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const fixtures = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/topic-tiers.json"), "utf8"));
const NOW = new Date("2026-12-02T19:18:15.058Z");

test("topic phrases use word boundaries and the shared weights", () => {
  assert.equal(TOPIC_TIERS.schema, "biocat-topic-tiers/1");
  assert.deepEqual(TOPIC_TIERS.consumers.includes("podcast-poller"), true);
  assert.deepEqual(TOPIC_TIERS.consumers.includes("x-picks-review"), true);
  assert.equal(topicWeight(1), 2.8);
  assert.equal(topicWeight(2), 1.35);
  assert.equal(topicWeight(3), 1);
  assert.equal(topicWeight(4), 0.7);
  for (const row of fixtures.cases) {
    const found = classifyTopic(row.text);
    assert.equal(found.tier, row.tier, row.text);
    assert.equal(found.matched, row.matched, row.text);
    assert.equal(found.weight, topicWeight(row.tier), row.text);
  }
  assert.equal(classifyTopic("packaging the samples").phrase, "");
  assert.equal(classifyTopic(fixtures.sl100.headline, fixtures.sl100.blurb).tier, 1);
  assert.equal(classifyTopic(fixtures.er100.headline, fixtures.er100.blurb).tier, 1);
  assert.equal(classifyTopic(fixtures.gist.headline, fixtures.gist.blurb).tier, 3);
  const headlineWins = classifyTopic(fixtures.gist.headline, "A longevity and healthspan note buried in the blurb.");
  assert.equal(headlineWins.tier, 3);
  const blurbOnly = classifyTopic("A lab note", "The page describes a lifespan extension study.");
  assert.equal(blurbOnly.tier, 1);
});

test("an approved SL-100 explainer is topic tier 1 and outranks the GIST approval", () => {
  const scored = scoreItem({
    id: "bcf-articles:sinclair-sl-100-pill-moonshots",
    rule: "bcf-explainer",
    headline: fixtures.sl100.headline,
    blurb: fixtures.sl100.blurb,
    published_at: "2026-12-02",
    scout_source: "bcf-articles",
    adjustments: [],
  }, "2026-12-02", new Map());
  assert.equal(scored.topic_tier, 1);
  assert.equal(scored.topic_weight, topicWeight(1));
  const article = {
    id: "bcf-articles:sinclair-sl-100-pill-moonshots",
    headline: fixtures.sl100.headline,
    blurb: fixtures.sl100.blurb,
    published_at: "2026-12-02",
    significance: scored.significance,
    topic_tier: scored.topic_tier,
    scout_source: "bcf-articles",
    drop: false,
  };
  const gist = {
    id: "openfda-drugsfda:NDA221283:2026-11-24:ORIG:1",
    headline: fixtures.gist.headline,
    blurb: fixtures.gist.blurb,
    published_at: "2026-11-24",
    significance: 100,
    scout_source: "openfda-drugsfda",
    drop: false,
  };
  assert.equal(resolveTopicTier(gist), 3);
  assert.ok(rankScore(article, NOW) > rankScore(gist, NOW));
  const placed = assignLead([gist, article], {}, NOW);
  assert.equal(placed.items[0].id, article.id);
  assert.equal(placed.items[0].topic_tier || resolveTopicTier(placed.items[0]), 1);
});

test("a tier 3 regulator cannot lead and similar tier 1 items rotate by time bucket", () => {
  const at = (hours) => new Date(NOW.getTime() - hours * 36e5).toISOString();
  const headlines = {
    a: "A mouse lifespan study reports a longer healthspan",
    b: "Senolytics clear senescent cells in aged muscle",
    c: "Partial reprogramming restores youthful gene expression",
  };
  const item = (id, hours) => ({
    id,
    headline: headlines[id],
    blurb: `Distinct longevity result ${id}.`,
    source_url: `https://example.com/${id}`,
    source_type: "news",
    source_name: "Example",
    published_at: at(hours),
    significance: 92,
    topic_tier: 1,
    scout_source: "fda-press",
    doi: `10.1000/${id}`,
    drop: false,
  });
  const gist = {
    id: "gist",
    headline: fixtures.gist.headline,
    blurb: fixtures.gist.blurb,
    source_url: "https://example.com/gist",
    published_at: at(3),
    significance: 100,
    scout_source: "openfda-drugsfda",
    doi: "10.1000/gist",
    drop: false,
  };
  const peers = [item("a", 3), item("b", 3), item("c", 3)];
  const first = assignLead([gist, ...peers], {}, NOW);
  assert.notEqual(first.items[0].id, "gist");
  assert.equal(first.state.leads[0].itemId === "gist", false);
  const lead = first.items[0].id;
  let sameBucketAt = null;
  for (const minutes of [15, 30, 45, -15, -30]) {
    const candidate = new Date(NOW.getTime() + minutes * 60 * 1000);
    if (rotationBucket(candidate) === rotationBucket(NOW)) sameBucketAt = candidate;
  }
  const held = assignLead(first.items, first.state, sameBucketAt);
  assert.equal(held.items[0].id, lead);
  const nextBucket = new Date(NOW.getTime() + LEAD_ROTATION_BUCKET_HOURS * 36e5);
  assert.notEqual(rotationBucket(nextBucket), rotationBucket(NOW));
  const rotated = assignLead(first.items, first.state, nextBucket);
  assert.notEqual(rotated.items[0].id, lead);
  assert.notEqual(rotated.items[0].id, "gist");
  const capped = assignLead(first.items, first.state, new Date(NOW.getTime() + LEAD_MAX_ITEM_HOURS * 36e5));
  assert.notEqual(capped.items[0].id, lead);
  const aged = enforceTopSlots([
    { id: "old-longevity", headline: "A healthspan study", significance: 70, topic_tier: 1, published_at: at(72), scout_source: "fda-press", drop: false },
    ...[1, 2, 3, 4].map((n) => ({ id: `fresh-${n}`, headline: `Fresh notice ${n}`, significance: 40, published_at: at(24), scout_source: `source-${n}`, drop: false })),
  ], NOW);
  assert.equal(aged[0].id, "old-longevity");
  const generic = enforceTopSlots([
    { id: "old-generic", headline: "Old high score", significance: 100, published_at: at(72), scout_source: "fda-press", drop: false },
    ...[1, 2, 3, 4].map((n) => ({ id: `fresh-${n}`, headline: `Fresh notice ${n}`, significance: 40, published_at: at(24), scout_source: `source-${n}`, drop: false })),
  ], NOW);
  assert.equal(generic.slice(0, 4).some((item) => item.id === "old-generic"), false);
  assert.equal(ARTICLE_BOOST, 1.35);
});
