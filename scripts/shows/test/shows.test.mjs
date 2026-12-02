import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  canonicalUrl,
  containsTerm,
  mergeEpisodes,
  parseDuration,
  parseFeed,
  pollShows,
  recentEntries,
  scoreEpisode,
  SHOWS_FILE,
  TOPICS_FILE,
  transcriptText,
} from "../poll.mjs";

const fixtureDir = path.join(import.meta.dirname, "fixtures");
const topics = JSON.parse(fs.readFileSync(TOPICS_FILE, "utf8"));
const now = new Date("2026-12-01T00:00:00.000Z");

test("rss fixtures keep title, link, date, duration, and show notes", () => {
  const entries = parseFeed(fs.readFileSync(path.join(fixtureDir, "podcast.rss"), "utf8"));
  assert.equal(entries.length, 3);
  assert.equal(entries[0].title, "Your Brain Is Not RAM — Viren Jain");
  assert.equal(entries[0].link, "https://example.com/brain");
  assert.equal(entries[0].published, "2026-11-30T18:51:36.000Z");
  assert.equal(entries[0].duration, 4893);
  assert.equal(entries[0].description, "Show notes on connectomics and the brain.");
  assert.equal(entries[0].transcript, "https://example.com/transcripts/brain.vtt");
  assert.match(transcriptText("WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nA fly connectome\n"), /fly connectome/);
  assert.equal(entries[1].title, "A cooking episode");
  assert.equal(entries[1].duration, 3723);
  assert.equal(parseDuration("21:33"), 1293);
  assert.equal(entries[1].description, "How to bake bread.");
  const recent = recentEntries(entries, now, topics.window_days);
  assert.deepEqual(recent.map((entry) => entry.title), [
    "Your Brain Is Not RAM — Viren Jain",
    "A cooking episode",
  ]);
});

test("an rss item with no webpage link keeps the audio enclosure", () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title>Can the GLP-1 Market Outpace the AI Market? Inside the Coming Longevity Boom With David Sinclair</title>
    <guid isPermaLink="false">8e5a46da-e932-11f1-82ed-63952dc62396</guid>
    <enclosure url="https://traffic.megaphone.fm/DVVTS4358873203.mp3" length="0" type="audio/mpeg"/>
    <pubDate>Sat, 28 Nov 2026 16:00:00 -0000</pubDate>
  </item></channel></rss>`;
  const [entry] = parseFeed(xml);
  assert.equal(entry.link, "https://traffic.megaphone.fm/DVVTS4358873203.mp3");
  assert.equal(entry.published, "2026-11-28T16:00:00.000Z");
});

test("atom fixtures prefer the alternate link, published date, and media description", () => {
  const entries = parseFeed(fs.readFileSync(path.join(fixtureDir, "youtube.atom"), "utf8"));
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, "Are Hair Loss Drugs the Next GLP-1s?");
  assert.equal(entries[0].link, "https://www.youtube.com/watch?v=HWi3BFFD1tI&t=10s");
  assert.equal(entries[0].published, "2026-11-28T18:39:36.000Z");
  assert.equal(entries[0].duration, 1404);
  assert.match(entries[0].description, /clinical trial/);
  assert.match(entries[0].description, /FDA/);
  assert.equal(entries[1].published, "2026-01-01T00:00:00.000Z");
  const recent = recentEntries(entries, now, 7);
  assert.deepEqual(recent.map((entry) => entry.title), ["Are Hair Loss Drugs the Next GLP-1s?"]);
});

test("scoring records matched terms and uses the topics threshold", () => {
  const brain = scoreEpisode({
    title: "Your Brain Is Not RAM: Your Personality Is In the Wetware — Viren Jain, Google Research",
    description: "",
  }, topics);
  assert.equal(brain.verdict, "candidate");
  assert.ok(brain.matched.includes("brain"));
  assert.equal(brain.score, 0.8);
  assert.ok(brain.score >= topics.threshold);
  assert.ok(brain.score <= 1);

  const noted = scoreEpisode({
    title: "Viren Jain, Google Research",
    description: "A conversation about connectomics.",
  }, topics);
  assert.equal(noted.verdict, "candidate");
  assert.ok(noted.matched.includes("connectomics"));

  const cooking = scoreEpisode({ title: "How to bake bread", description: "A recipe for sourdough." }, topics);
  assert.equal(cooking.verdict, "skip");
  assert.equal(cooking.score, 0);
  assert.deepEqual(cooking.matched, []);

  const mixed = scoreEpisode({ title: "Brain implants and bitcoin", description: "A crypto aside." }, topics);
  assert.ok(mixed.score < brain.score);
  assert.ok(mixed.score >= topics.threshold);
  assert.ok(mixed.matched.includes("brain"));
  assert.ok(mixed.matched.includes("bitcoin"));
  assert.equal(mixed.verdict, "candidate");

  const again = scoreEpisode({ title: "Brain implants and bitcoin", description: "A crypto aside." }, topics);
  assert.deepEqual(again, mixed);
  assert.equal(containsTerm("brainstorming session", "brain"), false);
  assert.equal(containsTerm("clinical trials open", "clinical trial"), true);
});

test("an older age-reversal episode outranks a newer approval and a newer funding round", () => {
  const generatedAt = "2026-12-02T00:00:00.000Z";
  const rows = [
    {
      show: "Moonshots with Peter Diamandis",
      tier: "B",
      title: "Series B financing closes",
      description: "Investors completed a financing round.",
      url: "https://example.com/fund",
      published: "2026-12-02T12:00:00.000Z",
      score: 0.8,
      matched: [],
      verdict: "candidate",
    },
    {
      show: "The Drive",
      tier: "A",
      title: "FDA approval in lung cancer",
      description: "A single-disease approval.",
      url: "https://example.com/fda",
      published: "2026-12-01T12:00:00.000Z",
      score: 0.8,
      matched: [],
      verdict: "candidate",
    },
    {
      show: "Lifespan with David Sinclair",
      tier: "B",
      title: "Age reversal and lifespan extension",
      description: "A longevity study.",
      url: "https://example.com/age",
      published: "2026-11-20T12:00:00.000Z",
      score: 0.8,
      matched: ["longevity"],
      verdict: "candidate",
    },
  ];
  const merged = mergeEpisodes([], rows, { generatedAt, limit: 10 });
  assert.deepEqual(merged.map((episode) => episode.url), [
    "https://example.com/age",
    "https://example.com/fda",
    "https://example.com/fund",
  ]);
  assert.equal(merged[0].topic_tier, 1);
  assert.equal(merged[0].weighted_score, 2.24);
  assert.equal(merged[1].topic_tier, 3);
  assert.equal(merged[1].weighted_score, 0.8);
  assert.equal(merged[2].topic_tier, 4);
  assert.equal(merged[2].weighted_score, 0.56);
  const guarded = mergeEpisodes([], [
    { show: "A", tier: "B", title: "Series B financing closes", url: "https://example.com/only-fund", published: "2026-12-02T00:00:00.000Z", score: 1, matched: [], verdict: "candidate" },
    { show: "B", tier: "B", title: "Office hours with the team", url: "https://example.com/plain", published: "2026-11-01T00:00:00.000Z", score: 0.2, matched: [], verdict: "skip" },
  ], { generatedAt, limit: 10 });
  assert.equal(guarded[0].url, "https://example.com/plain");
  assert.notEqual(guarded[0].topic_tier, 4);
  assert.equal(guarded[1].topic_tier, 4);
});

test("dedupe keeps the first time a url was seen and caps the newest episodes", () => {
  const generatedAt = "2026-12-01T00:00:00.000Z";
  const previous = [
    {
      show: "Latent Space",
      tier: "B",
      title: "Old title",
      url: "https://example.com/a/",
      published: "2026-11-20T00:00:00.000Z",
      score: 0.2,
      matched: [],
      verdict: "skip",
      first_seen: "2026-11-20T01:00:00.000Z",
    },
    {
      show: "Latent Space",
      tier: "B",
      title: "Middle",
      url: "https://youtu.be/abcdefghijk",
      published: "2026-11-25T00:00:00.000Z",
      score: 0.7,
      matched: ["brain"],
      verdict: "candidate",
      first_seen: "2026-11-25T01:00:00.000Z",
    },
    {
      show: "Latent Space",
      tier: "B",
      title: "Oldest",
      url: "https://example.com/old",
      published: "2026-10-01T00:00:00.000Z",
      score: 0.1,
      matched: [],
      verdict: "skip",
      first_seen: "2026-10-01T01:00:00.000Z",
    },
  ];
  const incoming = [{
    show: "Latent Space",
    tier: "B",
    title: "New title",
    url: "https://example.com/a?utm_source=rss",
    published: "2026-11-30T00:00:00.000Z",
    score: 0.8,
    matched: ["brain"],
    verdict: "candidate",
  }];
  assert.equal(canonicalUrl("https://www.youtube.com/watch?v=HWi3BFFD1tI&t=10s"), "https://www.youtube.com/watch?v=HWi3BFFD1tI");
  assert.equal(canonicalUrl("https://youtu.be/HWi3BFFD1tI"), "https://www.youtube.com/watch?v=HWi3BFFD1tI");
  const merged = mergeEpisodes(previous, incoming, { generatedAt, limit: 2 });
  assert.equal(merged.length, 2);
  assert.equal(merged[0].url, "https://example.com/a");
  assert.equal(merged[0].title, "New title");
  assert.equal(merged[0].first_seen, "2026-11-20T01:00:00.000Z");
  assert.equal(merged[0].verdict, "candidate");
  assert.equal(merged[1].url, "https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(merged[1].first_seen, "2026-11-25T01:00:00.000Z");
  assert.equal(merged.some((row) => row.title === "Oldest"), false);

  const added = mergeEpisodes([], [{
    show: "Huberman Lab",
    tier: "A",
    title: "Fresh",
    url: "https://example.com/fresh",
    published: "2026-11-30T00:00:00.000Z",
    score: 0.55,
    matched: ["sleep"],
    verdict: "candidate",
  }], { generatedAt, limit: 200 });
  assert.equal(added[0].first_seen, generatedAt);
});

test("non-youtube hosts honor robots.txt and youtube feeds are still fetched", async () => {
  const calls = [];
  const rss = `<?xml version="1.0"?><rss><channel><item><title>Brain health trial</title><link>https://allowed.example/ep</link><pubDate>Mon, 30 Nov 2026 00:00:00 GMT</pubDate><description>A clinical trial.</description></item></channel></rss>`;
  const fetchImpl = async (url) => {
    const href = String(url);
    calls.push(href);
    if (href.endsWith("/robots.txt")) {
      return new Response("User-agent: *\nDisallow: /private\nAllow: /shownotes\n", { status: 200 });
    }
    return new Response(rss, { status: 200 });
  };
  const denied = await pollShows(
    [{ name: "Secret", tier: "B", feed: "https://allowed.example/private/feed.xml" }],
    { topics, previous: [], now, fetchImpl, delayMs: 0 },
  );
  assert.equal(denied.shows[0].status, "error");
  assert.match(denied.shows[0].error, /robots\.txt disallows/);
  assert.equal(denied.episodes.length, 0);
  assert.equal(calls.some((href) => href.includes("/private/feed.xml")), false);

  const allowed = await pollShows(
    [{ name: "Shownotes", tier: "B", feed: "https://allowed.example/shownotes/feed.xml" }],
    { topics, previous: [], now, fetchImpl, delayMs: 0 },
  );
  assert.equal(allowed.shows[0].status, "ok");
  assert.equal(allowed.episodes[0].verdict, "candidate");
  assert.equal(allowed.episodes[0].show, "Shownotes");

  calls.length = 0;
  const youtube = await pollShows(
    [{ name: "Diary of a CEO", tier: "A", feed: "https://www.youtube.com/feeds/videos.xml?channel_id=UCGq-a57w-aPwyi3pW7XLiHw" }],
    { topics, previous: [], now, fetchImpl, delayMs: 0 },
  );
  assert.equal(youtube.shows[0].status, "ok");
  assert.equal(calls.some((href) => href.endsWith("/robots.txt")), false);
  assert.equal(calls.some((href) => href.includes("feeds/videos.xml")), true);

  const missing = await pollShows([{ name: "Today", tier: "A", feed: null }], { topics, previous: [], now, fetchImpl, delayMs: 0 });
  assert.equal(missing.shows[0].status, "no_feed");
  assert.equal(missing.shows[0].feed, null);

  const transcriptFeed = `<?xml version="1.0"?><rss><channel><item><title>Your Brain Is Not RAM — Viren Jain, Google Research</title><link>https://example.com/viren</link><pubDate>Mon, 30 Nov 2026 18:51:36 GMT</pubDate><description>A conversation about a fly brain.</description><podcast:transcript url="https://cdn.example/viren.vtt" type="text/vtt"/><podcast:transcript url="https://cdn.example/viren.html" type="text/html"/></item><item><title>The Revolution vs The Renaissance</title><link>https://example.com/market</link><pubDate>Wed, 25 Nov 2026 22:28:01 GMT</pubDate><description>An AI industry conversation about revenue.</description><podcast:transcript url="https://cdn.example/market.vtt" type="text/vtt"/></item></channel></rss>`;
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nThis Drosophila connectome is detailed neuroscience, a brain mapping of neurons.\n";
  const marketVtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nSomeone mentions the brain once while discussing the market and revenue.\n";
  const fetched = [];
  const transcriptFetch = async (url) => {
    const href = String(url);
    fetched.push(href);
    if (href.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
    if (href.endsWith("market.vtt")) return new Response(marketVtt, { status: 200 });
    if (href.endsWith("viren.vtt")) return new Response(vtt, { status: 200 });
    if (href.endsWith(".html")) throw new Error("html transcript should not be fetched");
    return new Response(transcriptFeed, { status: 200 });
  };
  const scored = await pollShows(
    [{ name: "Latent Space", tier: "B", feed: "https://api.substack.com/feed/podcast/1084089.rss" }],
    { topics, previous: [], now, fetchImpl: transcriptFetch, delayMs: 0 },
  );
  assert.equal(scored.shows[0].status, "ok");
  const viren = scored.episodes.find((episode) => episode.url === "https://example.com/viren");
  assert.equal(viren.verdict, "candidate");
  for (const term of ["connectome", "brain", "neuroscience"]) {
    assert.ok(viren.matched.includes(term), term);
  }
  const market = scored.episodes.find((episode) => episode.url === "https://example.com/market");
  assert.equal(market.verdict, "skip");
  assert.ok(market.score < topics.threshold);
  assert.ok(fetched.some((href) => href.endsWith("viren.vtt")));
  assert.equal(fetched.some((href) => href.endsWith(".html")), false);
});

test("a business drug pitch scores below the bar and a connectome episode scores above", () => {
  const cases = JSON.parse(fs.readFileSync(path.join(fixtureDir, "editorial.json"), "utf8"));
  const hair = scoreEpisode(cases.find((row) => row.name === "hair-loss-business"), topics);
  const connectome = scoreEpisode(cases.find((row) => row.name === "connectome"), topics);
  assert.equal(hair.verdict, "skip");
  assert.ok(hair.score < topics.threshold);
  assert.ok(hair.matched.includes("drug"));
  assert.ok(hair.matched.includes("business"));
  assert.equal(connectome.verdict, "candidate");
  assert.ok(connectome.score >= topics.threshold);
  assert.ok(connectome.score > hair.score);
  for (const term of ["connectome", "brain", "neuroscience"]) {
    assert.ok(connectome.matched.includes(term), term);
  }
  const withScience = scoreEpisode({
    title: "A phase 3 gene therapy trial for hair loss",
    description: "Investors are watching the market.",
  }, topics);
  assert.equal(withScience.verdict, "candidate");
  assert.ok(withScience.score >= topics.threshold);
  assert.ok(withScience.score < scoreEpisode({ title: "A phase 3 gene therapy trial for hair loss", description: "" }, topics).score);
});

test("the watch list uses the Latent Space podcast feed and leaves Patrick Kelly off", () => {
  const shows = JSON.parse(fs.readFileSync(SHOWS_FILE, "utf8")).shows;
  const latent = shows.find((show) => show.name === "Latent Space");
  assert.equal(latent.tier, "B");
  assert.equal(latent.feed, "https://api.substack.com/feed/podcast/1084089.rss");
  assert.equal(shows.some((show) => /patrick kelly/i.test(show.name)), false);
  for (const show of shows) {
    assert.ok(show.name);
    assert.match(show.tier, /^[AB]$/);
    assert.ok("feed" in show);
  }
});

test("the shows workflow commits only the candidates file", () => {
  const root = path.resolve(import.meta.dirname, "../../..");
  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "shows-poll.yml"), "utf8");
  assert.match(workflow, /cron:\s*"35 \*\/6 \* \* \*"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /contents:\s*write/);
  assert.match(workflow, /node scripts\/shows\/poll\.mjs/);
  assert.match(workflow, /git add data\/show_candidates\.json/);
  assert.match(workflow, /github-actions\[bot\]/);
  assert.doesNotMatch(workflow, /calendar\.ics|headlines\.json|index\.html|git add (?!data\/show_candidates\.json)/);
});
