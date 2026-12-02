import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseRobots, robotsDecision } from "../headlines/http.mjs";
import { classifyTopic } from "../headlines/topic-tiers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const USER_AGENT = "BioCatalystFeed-Shows/0.1 (+https://biocat.ai/; contact@biocat.ai)";
export const SHOWS_FILE = path.join(root, "scripts", "articles", "shows.json");
export const TOPICS_FILE = path.join(root, "scripts", "shows", "topics.json");
export const OUTPUT_FILE = path.join(root, "data", "show_candidates.json");

const REQUEST_TIMEOUT_MS = 25000;
const ROBOTS_TIMEOUT_MS = 15000;
const HOST_DELAY_MS = 1500;
const DESCRIPTION_CAP = 12000;
const TRANSCRIPT_CAP = 100000;
const MAX_FEED_CHARS = 25_000_000;
const PENALTY_CAP = 400;
const STRONG_PENALTY_CAP = 200;
const DESCRIPTION_WEIGHT = 0.65;
const TRANSCRIPT_WEIGHT = 0.4;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeRegExp(value) {
  return value.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function decodeEntities(value) {
  return String(value || "")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      const code = Number.parseInt(n, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

export function decodeXml(value) {
  let text = String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  for (let pass = 0; pass < 2; pass++) {
    const next = decodeEntities(text);
    if (next === text) break;
    text = next;
  }
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function tagText(body, tag) {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i").exec(body);
  return match ? match[1].trim() : "";
}

function atomLink(body) {
  let fallback = "";
  for (const tag of body.matchAll(/<link\b([^>]*)\/?>/gi)) {
    const href = /href=["']([^"']+)["']/i.exec(tag[1] || "");
    if (!href) continue;
    const rel = /rel=["']([^"']+)["']/i.exec(tag[1] || "");
    const value = decodeXml(href[1]);
    if (!rel || rel[1].toLowerCase() === "alternate") return value;
    if (!fallback) fallback = value;
  }
  return fallback;
}

function enclosureUrl(body) {
  const tag = /<enclosure\b([^>]*)\/?>/i.exec(body);
  if (!tag) return "";
  const url = /url=["']([^"']+)["']/i.exec(tag[1] || "");
  return url ? decodeXml(url[1]) : "";
}

function entryLink(body) {
  const text = decodeXml(tagText(body, "link"));
  if (/^https?:\/\//i.test(text)) return text;
  const atom = atomLink(body);
  if (/^https?:\/\//i.test(atom)) return atom;
  const guidTag = /<guid\b([^>]*)>([\s\S]*?)<\/guid>/i.exec(body);
  if (guidTag) {
    const perma = /isPermaLink=["']([^"']+)["']/i.exec(guidTag[1] || "");
    const guid = decodeXml(guidTag[2]);
    if (/^https?:\/\//i.test(guid) && (!perma || perma[1].toLowerCase() !== "false")) return guid;
  }
  const enclosure = enclosureUrl(body);
  if (/^https?:\/\//i.test(enclosure)) return enclosure;
  return text || atom || "";
}

export function parseDuration(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const seconds = Math.round(Number(raw));
    return Number.isFinite(seconds) ? seconds : null;
  }
  const parts = raw.split(":").map((part) => Number(part));
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !Number.isFinite(part) || part < 0)) return null;
  const [hours, minutes, seconds] = parts.length === 3 ? parts : [0, parts[0], parts[1]];
  return Math.round(hours * 3600 + minutes * 60 + seconds);
}

function durationSeconds(body) {
  const text = decodeXml(tagText(body, "itunes:duration") || tagText(body, "duration"));
  const fromText = parseDuration(text);
  if (fromText != null) return fromText;
  for (const tag of body.matchAll(/<(?:media:content|yt:duration)\b([^>]*)\/?>/gi)) {
    const duration = /duration=["']([^"']+)["']/i.exec(tag[1] || "") || /seconds=["']([^"']+)["']/i.exec(tag[1] || "");
    const parsed = parseDuration(duration ? duration[1] : "");
    if (parsed != null) return parsed;
  }
  return null;
}

function entryDescription(body) {
  const parts = [
    tagText(body, "content:encoded"),
    tagText(body, "itunes:summary"),
    tagText(body, "description"),
    tagText(body, "media:description"),
    tagText(body, "summary"),
  ];
  for (const part of parts) {
    const text = decodeXml(part);
    if (text) return text.slice(0, DESCRIPTION_CAP);
  }
  return "";
}

function entryPublished(body) {
  return decodeXml(tagText(body, "pubDate") || tagText(body, "published") || tagText(body, "dc:date") || tagText(body, "updated"));
}

function transcriptUrl(body) {
  let fallback = "";
  for (const tag of body.matchAll(/<podcast:transcript\b([^>]*)\/?>/gi)) {
    const href = /url=["']([^"']+)["']/i.exec(tag[1] || "");
    if (!href) continue;
    const type = /type=["']([^"']+)["']/i.exec(tag[1] || "");
    const url = decodeXml(href[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    if (type && /vtt|plain/i.test(type[1])) return url;
    if (!fallback) fallback = url;
  }
  return fallback;
}

export function transcriptText(value) {
  const raw = String(value || "").replace(/^\uFEFF/, "");
  const text = /WEBVTT|-->/.test(raw)
    ? raw
      .replace(/^WEBVTT[^\n]*\n+/i, " ")
      .replace(/\d{2}:\d{2}:\d{2}[.,]\d{3}\s+-->\s+[^\n]+/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/^\s*\d+\s*$/gm, " ")
    : decodeXml(raw);
  return text.replace(/\s+/g, " ").trim().slice(0, TRANSCRIPT_CAP);
}

export function toIso(value) {
  const parsed = Date.parse(String(value || "").trim());
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toISOString();
}

function feedChunks(xml) {
  const text = String(xml || "").replace(/^\uFEFF/, "");
  const chunks = [];
  for (const part of text.split(/<item\b[^>]*>/i).slice(1)) chunks.push(part.split(/<\/item>/i)[0]);
  for (const part of text.split(/<entry\b[^>]*>/i).slice(1)) chunks.push(part.split(/<\/entry>/i)[0]);
  return chunks;
}

export function parseFeed(xml) {
  return feedChunks(xml).map((body) => ({
    title: decodeXml(tagText(body, "title")),
    link: entryLink(body),
    published: toIso(entryPublished(body)),
    duration: durationSeconds(body),
    description: entryDescription(body),
    transcript: transcriptUrl(body),
  })).filter((entry) => entry.title);
}

export function recentEntries(entries, now, days = 7) {
  const end = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(end)) return [];
  const start = end - Number(days) * 864e5;
  const latest = end + 6 * 36e5;
  return (entries || []).filter((entry) => {
    const published = Date.parse(entry.published);
    return Number.isFinite(published) && published >= start && published <= latest;
  });
}

function termPattern(term) {
  const words = String(term || "").toLowerCase().trim().split(/\s+/).filter(Boolean).map(escapeRegExp);
  if (!words.length) return "";
  const last = words[words.length - 1];
  if (/^[a-z]{4,}$/.test(last)) words[words.length - 1] = `${last}s?`;
  return words.join("\\s+");
}

export function containsTerm(haystack, term) {
  const pattern = termPattern(term);
  if (!pattern) return false;
  const hay = ` ${String(haystack || "").toLowerCase()} `;
  return new RegExp(`(?:^|[^a-z0-9+])${pattern}(?=$|[^a-z0-9+])`, "i").test(hay);
}

function roundScore(milli) {
  return Math.max(0, Math.min(1000, milli)) / 1000;
}

export function scoreEpisode(entry, config) {
  const title = String(entry?.title || "").toLowerCase();
  const description = String(entry?.description || "").toLowerCase();
  const transcript = String(entry?.transcriptText || "").toLowerCase();
  const matched = [];
  let positive = 0;
  let strongHit = false;
  for (const topic of config?.topics || []) {
    const terms = topic.terms || [];
    const titleHits = terms.filter((term) => containsTerm(title, term));
    const descriptionHits = terms.filter((term) => containsTerm(description, term));
    const transcriptHits = terms.filter((term) => containsTerm(transcript, term));
    if (!titleHits.length && !descriptionHits.length && !transcriptHits.length) continue;
    for (const term of [...titleHits, ...descriptionHits, ...transcriptHits]) {
      if (!matched.includes(term)) matched.push(term);
    }
    const weight = Math.round(Number(topic.weight) * 1000);
    const factor = titleHits.length ? 1 : descriptionHits.length ? DESCRIPTION_WEIGHT : TRANSCRIPT_WEIGHT;
    positive += Math.round(weight * factor);
    if (topic.strong && (titleHits.length || descriptionHits.length)) strongHit = true;
  }
  let penalty = 0;
  for (const down of config?.downweight || []) {
    const hits = (down.terms || []).filter((term) => containsTerm(title, term) || containsTerm(description, term));
    if (!hits.length) continue;
    for (const term of hits) {
      if (!matched.includes(term)) matched.push(term);
    }
    const amount = down.unless_strong && strongHit ? Number(down.penalty_if_strong ?? 0.1) : Number(down.penalty);
    penalty += Math.round(amount * 1000);
  }
  const score = roundScore(positive - Math.min(penalty, strongHit ? STRONG_PENALTY_CAP : PENALTY_CAP));
  const threshold = Number(config?.threshold);
  return {
    score,
    matched,
    verdict: score >= threshold ? "candidate" : "skip",
  };
}

export function canonicalUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  url.hash = "";
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0];
    return id ? `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` : "";
  }
  if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
    const id = url.searchParams.get("v");
    if (id && url.pathname.replace(/\/+$/, "") === "/watch") return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  }
  url.protocol = "https:";
  url.hostname = url.hostname.toLowerCase();
  const params = [...url.searchParams.entries()].filter(([key]) => !/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i.test(key));
  params.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  url.search = "";
  for (const [key, val] of params) url.searchParams.append(key, val);
  let out = url.toString();
  if (out.endsWith("/") && url.pathname !== "/") out = out.slice(0, -1);
  return out;
}

export function isYouTubeFeed(value) {
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\./, "");
    return host === "youtube.com" || host === "youtu.be" || host === "m.youtube.com";
  } catch {
    return false;
  }
}

function topicFields(row, score) {
  const hasStoredTier = Number.isFinite(Number(row.topic_tier)) && Number.isFinite(Number(row.topic_weight));
  const topic = row.description || !hasStoredTier
    ? classifyTopic(row.title, row.description || "")
    : { tier: Number(row.topic_tier), weight: Number(row.topic_weight) };
  return {
    topic_tier: topic.tier,
    topic_weight: topic.weight,
    weighted_score: Math.round(score * topic.weight * 1000) / 1000,
  };
}

function episodeRecord(row, firstSeen) {
  const url = canonicalUrl(row.url || row.link || "");
  if (!url) return null;
  const score = Number(row.score);
  const base = Number.isFinite(score) ? Math.round(score * 1000) / 1000 : 0;
  return {
    show: String(row.show || ""),
    tier: String(row.tier || ""),
    title: String(row.title || ""),
    url,
    published: String(row.published || ""),
    score: base,
    ...topicFields(row, base),
    matched: Array.isArray(row.matched) ? row.matched.map((term) => String(term)) : [],
    verdict: row.verdict === "candidate" ? "candidate" : "skip",
    first_seen: String(firstSeen || ""),
  };
}

export function orderEpisodes(episodes, limit = 200) {
  const ranked = [...episodes].sort((a, b) => {
    const byScore = (b.weighted_score || 0) - (a.weighted_score || 0);
    if (byScore) return byScore;
    return (b.published || "").localeCompare(a.published || "") || a.url.localeCompare(b.url);
  });
  if (ranked.length && Number(ranked[0].topic_tier) === 4) {
    const index = ranked.findIndex((episode) => Number(episode.topic_tier) !== 4);
    if (index > 0) {
      const [picked] = ranked.splice(index, 1);
      ranked.unshift(picked);
    }
  }
  return ranked.slice(0, limit);
}

export function mergeEpisodes(previous, incoming, { generatedAt, limit = 200 } = {}) {
  const byUrl = new Map();
  const put = (row, firstSeen) => {
    const record = episodeRecord(row, firstSeen);
    if (!record) return;
    const existing = byUrl.get(record.url);
    if (existing) record.first_seen = existing.first_seen || record.first_seen;
    byUrl.set(record.url, record);
  };
  for (const row of previous || []) put(row, row.first_seen || generatedAt);
  for (const row of incoming || []) {
    const url = canonicalUrl(row.url || row.link || "");
    const existing = url ? byUrl.get(url) : null;
    put(row, existing?.first_seen || generatedAt);
  }
  return orderEpisodes([...byUrl.values()], limit);
}

function showRow(show, status, error = null) {
  return {
    name: String(show?.name || ""),
    tier: String(show?.tier || ""),
    feed: show?.feed || null,
    status,
    error,
  };
}

async function withTranscript(entry, fetchText) {
  if (!entry.transcript) return entry;
  try {
    const spoken = transcriptText(await fetchText(entry.transcript));
    if (!spoken) return entry;
    return { ...entry, transcriptText: spoken };
  } catch {
    return entry;
  }
}

async function readText(fetchImpl, url, { userAgent, timeoutMs }) {
  const response = await fetchImpl(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      "User-Agent": userAgent,
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
    },
  });
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  const text = await response.text();
  if (text.length > MAX_FEED_CHARS) throw new Error(`feed exceeded ${MAX_FEED_CHARS} characters`);
  return text;
}

export async function pollShows(shows, {
  topics,
  previous = [],
  now = new Date(),
  fetchImpl = globalThis.fetch,
  delayMs = HOST_DELAY_MS,
  userAgent = USER_AGENT,
} = {}) {
  const generatedAt = (now instanceof Date ? now : new Date(now)).toISOString();
  const windowDays = Number(topics?.window_days) || 7;
  const limit = Number(topics?.max_episodes) || 200;
  const showsOut = [];
  const fresh = [];
  const robotsCache = new Map();
  let lastAt = 0;

  const pace = async (minMs = delayMs) => {
    const wait = Math.max(0, minMs - (Date.now() - lastAt));
    if (lastAt && wait) await sleep(wait);
    lastAt = Date.now();
  };

  const allowFeed = async (url) => {
    const origin = new URL(url).origin;
    if (!robotsCache.has(origin)) {
      let text = "";
      try {
        await pace();
        const response = await fetchImpl(new URL("/robots.txt", origin), {
          redirect: "follow",
          signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS),
          headers: { "User-Agent": userAgent, Accept: "text/plain, */*" },
        });
        text = response.status === 200 ? await response.text() : "";
      } catch {
        text = "";
      }
      robotsCache.set(origin, parseRobots(text));
    }
    return robotsDecision(robotsCache.get(origin), userAgent, new URL(url).pathname);
  };

  for (const show of shows || []) {
    if (!show?.feed) {
      showsOut.push(showRow(show, "no_feed"));
      continue;
    }
    try {
      let crawlDelay = 0;
      if (!isYouTubeFeed(show.feed)) {
        const decision = await allowFeed(show.feed);
        if (!decision.allowed) throw new Error(`robots.txt disallows ${show.feed}`);
        crawlDelay = decision.delayMs || 0;
      }
      await pace(Math.max(delayMs, crawlDelay));
      const xml = await readText(fetchImpl, show.feed, { userAgent, timeoutMs: REQUEST_TIMEOUT_MS });
      if (!/<rss[\s>]|<feed[\s>]|<item[\s>]|<entry[\s>]/i.test(xml)) throw new Error("did not return a feed");
      const entries = recentEntries(parseFeed(xml), now, windowDays);
      const seen = new Set();
      for (const rawEntry of entries) {
        const url = canonicalUrl(rawEntry.link);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        const entry = await withTranscript(rawEntry, async (transcriptUrl) => {
          if (!isYouTubeFeed(transcriptUrl)) {
            const decision = await allowFeed(transcriptUrl);
            if (!decision.allowed) throw new Error(`robots.txt disallows ${transcriptUrl}`);
            await pace(Math.max(delayMs, decision.delayMs || 0));
          } else {
            await pace();
          }
          return readText(fetchImpl, transcriptUrl, { userAgent, timeoutMs: REQUEST_TIMEOUT_MS });
        });
        const scored = scoreEpisode(entry, topics);
        fresh.push({
          show: show.name,
          tier: show.tier,
          title: entry.title,
          description: entry.description,
          url,
          published: entry.published,
          score: scored.score,
          matched: scored.matched,
          verdict: scored.verdict,
        });
      }
      showsOut.push(showRow(show, "ok"));
    } catch (error) {
      showsOut.push(showRow(show, "error", error instanceof Error ? error.message : String(error)));
    }
  }

  return {
    generated_at: generatedAt,
    shows: showsOut,
    episodes: mergeEpisodes(previous, fresh, { generatedAt, limit }),
  };
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function summarize(doc) {
  const lines = [`generated_at ${doc.generated_at}`];
  for (const show of doc.shows || []) {
    const rows = (doc.episodes || []).filter((episode) => episode.show === show.name);
    const candidates = rows.filter((episode) => episode.verdict === "candidate");
    lines.push(`${show.name}\t${show.status}${show.error ? `\t${show.error}` : ""}\tepisodes ${rows.length}\tcandidates ${candidates.length}`);
  }
  const candidates = (doc.episodes || []).filter((episode) => episode.verdict === "candidate");
  lines.push(`candidates ${candidates.length} of ${doc.episodes.length}`);
  const top = [...candidates].sort((a, b) => (b.weighted_score || 0) - (a.weighted_score || 0) || (b.published || "").localeCompare(a.published || "")).slice(0, 5);
  for (const row of top) lines.push(`- ${row.weighted_score.toFixed(3)} tier ${row.topic_tier} [${row.show}] ${row.title}`);
  return lines.join("\n");
}

export async function main() {
  const shows = readJson(SHOWS_FILE, { shows: [] }).shows || [];
  const topics = readJson(TOPICS_FILE, {});
  const previous = readJson(OUTPUT_FILE, { episodes: [] }).episodes || [];
  const doc = await pollShows(shows, { topics, previous, now: new Date() });
  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(summarize(doc));
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
