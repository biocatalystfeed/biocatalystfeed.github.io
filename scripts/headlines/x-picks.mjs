import fs from "node:fs";
import allowlist from "./x-allowlist.json" with { type: "json" };
import { danglingEnd, echoesHeadline, HEADLINE_WORD_MAX, wordCount } from "./copy.mjs";
import { BIO_TOPIC } from "./lab-feeds.mjs";

const HANDLES = new Set(allowlist.handles.map((handle) => handle.toLowerCase()));
const HOSTS = allowlist.linkedHosts.map((host) => host.toLowerCase());
export const PASSIVE_HANDLES = new Set(
  (Array.isArray(allowlist.passiveHandles) ? allowlist.passiveHandles : []).map((handle) => String(handle).toLowerCase()),
);
export const FIRST_PARTY_HANDLES = new Set(
  (Array.isArray(allowlist.firstPartyHandles) ? allowlist.firstPartyHandles : []).map((handle) => String(handle).toLowerCase()),
);
export const HANDLE_KEYWORDS = new Map(
  Object.entries(allowlist.handleKeywords && typeof allowlist.handleKeywords === "object" ? allowlist.handleKeywords : {}).map(
    ([handle, terms]) => [String(handle).toLowerCase(), (Array.isArray(terms) ? terms : []).map((term) => String(term).trim()).filter(Boolean)],
  ),
);
const KINDS = new Set(["paper", "approval", "model", "other"]);
// Flagship AI-lab and bio-AI group accounts. Researcher and news handles stay
// off this list so ordinary commentary does not receive the release boost.
export const MAJOR_AI_BIO_HANDLES = new Set([
  "googledeepmind",
  "isomorphiclabs",
  "arcinstitute",
  "openai",
  "anthropicai",
  "aiatmeta",
  "nvidiahealth",
  "nvidiaai",
  "msftresearch",
  "allen_ai",
  "evoscaleai",
  "uwproteindesign",
  "futurehousesf",
  "recursionpharma",
  "insilicomed",
  "genesismolai",
  "orbital_ind",
  "deepprinciple",
]);
const AI_BIO_RELEASE = /\b(?:releases?|released|releasing|launch(?:es|ed|ing)?|introduc(?:e|es|ed|ing)|catalogs?|platforms?|conjectures?|models?|weights)\b/i;
const AI_BIO_MARK = /\b(?:ai|llm|llms|agentic|alphafold|claude conjectures)\b/i;

export function majorAiBiologyXPick(pick, handle) {
  const key = String(handle || pick?.handle || "").replace(/^@/, "").trim().toLowerCase();
  if (!MAJOR_AI_BIO_HANDLES.has(key)) return false;
  const text = `${pick?.headline || ""} ${pick?.blurb || ""} ${pick?.linkedTitle || ""}`;
  if (!BIO_TOPIC.test(text) && !AI_BIO_MARK.test(text)) return false;
  if (String(pick?.kind || "") === "model") return true;
  return AI_BIO_RELEASE.test(text);
}

const X_STATUS = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/?#]+\/status\/\d+/i;
const BLURB_SOURCES = new Set(["page-description", "abstract", "crossref"]);
const DOI = /^10\.\d{4,9}\/\S+$/;

export function canonUrl(value) {
  try {
    const url = new URL(String(value || ""));
    let host = url.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "dx.doi.org") host = "doi.org";
    let path = url.pathname.replace(/\/+$/, "");
    if (host === "doi.org") path = path.toLowerCase();
    const params = [];
    for (const [key, param] of url.searchParams) {
      if (/^utm_/i.test(key)) continue;
      params.push(`${encodeURIComponent(key)}=${encodeURIComponent(param)}`);
    }
    const search = params.length ? `?${params.join("&")}` : "";
    return `${url.protocol.toLowerCase()}//${host}${path}${search}`;
  } catch {
    return "";
  }
}

export function dedupeByCanonUrl(items) {
  const ranked = [...(items || [])].sort((a, b) => (b.significance || 0) - (a.significance || 0) || String(a.id).localeCompare(String(b.id)));
  const seen = new Set();
  const claimedByNonX = new Set();
  const kept = [];
  for (const item of ranked) {
    const post = canonUrl(item.source_url);
    const linked = canonUrl(item.linked_url);
    const handle = xAccountHandle(item);
    if (handle) {
      if ((post && seen.has(post)) || (linked && claimedByNonX.has(linked))) continue;
      kept.push(item);
      if (post) seen.add(post);
      if (linked) seen.add(linked);
      continue;
    }
    const keys = [post, linked].filter(Boolean);
    if (keys.some((key) => seen.has(key))) continue;
    kept.push(item);
    for (const key of keys) {
      seen.add(key);
      claimedByNonX.add(key);
    }
  }
  return kept;
}

export function hostAllowed(value) {
  let host = "";
  try {
    host = new URL(String(value || "")).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return false;
  }
  return HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

export function isPassiveHandle(handle) {
  const key = String(handle || "").replace(/^@/, "").trim().toLowerCase();
  return Boolean(key) && PASSIVE_HANDLES.has(key);
}

export function isFirstPartyHandle(handle) {
  const key = String(handle || "").replace(/^@/, "").trim().toLowerCase();
  return Boolean(key) && FIRST_PARTY_HANDLES.has(key);
}

export function isXStatusUrl(value) {
  return X_STATUS.test(String(value || ""));
}

function keywordPresent(text, keyword) {
  const raw = String(keyword || "").trim();
  if (!raw) return false;
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const start = /^[A-Za-z0-9]/.test(raw) ? "\\b" : "";
  const end = /[A-Za-z0-9]$/.test(raw) ? "\\b" : "";
  return new RegExp(`${start}${escaped}${end}`, "i").test(String(text || ""));
}

export function handleKeywordMatch(handle, text) {
  const key = String(handle || "").replace(/^@/, "").trim().toLowerCase();
  const terms = HANDLE_KEYWORDS.get(key);
  if (!terms || !terms.length) return true;
  return terms.some((term) => keywordPresent(text, term));
}

const FIRST_PARTY_SAYS = {
  bryan_johnson: "Bryan Johnson",
};

function mediaOnlyUrl(value) {
  let url;
  try {
    url = new URL(String(value || ""));
  } catch {
    return false;
  }
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  if (host === "twimg.com" || host.endsWith(".twimg.com")) return true;
  return /\.(?:png|jpe?g|gif|webp)$/i.test(url.pathname);
}

export function firstPartySourceAllowed(handle, linkedUrl) {
  if (!isFirstPartyHandle(handle)) return false;
  const linked = String(linkedUrl || "").trim();
  // An image attached to the post is not a paper. Treat it as no primary link.
  return !linked || isXStatusUrl(linked) || mediaOnlyUrl(linked);
}

export function firstPartyHeadline(handle, headline, allowlistedLink) {
  const name = FIRST_PARTY_SAYS[String(handle || "").replace(/^@/, "").trim().toLowerCase()];
  const cleaned = String(headline || "").replace(/\s+/g, " ").trim();
  if (!name || allowlistedLink) return cleaned;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let text = cleaned;
  if (!new RegExp(`^${escaped} says\\b`, "i").test(text)) {
    let rest = text;
    if (/^[A-Z][a-z]/.test(rest)) rest = `${rest.charAt(0).toLowerCase()}${rest.slice(1)}`;
    text = `${name} says ${rest}`.trim();
  }
  if (wordCount(text) <= HEADLINE_WORD_MAX && !danglingEnd(text)) return text;
  const match = /^(.+?\bsays)\s+([\s\S]+)$/i.exec(text);
  if (!match) return text;
  const lead = match[1];
  const budget = Math.max(1, HEADLINE_WORD_MAX - wordCount(lead));
  const words = match[2].split(/\s+/).filter(Boolean).slice(0, budget);
  while (words.length > 4 && danglingEnd(words.join(" "))) words.pop();
  return `${lead} ${words.join(" ")}`;
}

export function passiveTopicMatch(headline, blurb) {
  return BIO_TOPIC.test(String(headline || "")) || BIO_TOPIC.test(String(blurb || ""));
}

export function xAccountHandle(item) {
  if (item?.scout_source !== "x" && !item?.x_handle) return "";
  const explicit = String(item?.x_handle || "").replace(/^@/, "").trim();
  if (explicit) return explicit.toLowerCase();
  const match = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([^/?#]+)\/status\/\d+/i.exec(String(item?.source_url || ""));
  return match ? match[1].toLowerCase() : "";
}

export function xPickItems(file, existingUrls = []) {
  if (!file?.enabled) return [];
  const blocked = new Set(existingUrls.map(canonUrl).filter(Boolean));
  const seenPair = new Set();
  const out = [];
  for (const pick of file.picks || []) {
    const handle = String(pick.handle || "").replace(/^@/, "");
    const handleKey = handle.toLowerCase();
    const postUrl = String(pick.postUrl || "");
    const linkedUrl = String(pick.linkedUrl || "");
    const postedAt = String(pick.postedAt || "");
    const headline = String(pick.headline || "").replace(/\s+/g, " ").trim();
    let blurb = String(pick.blurb || "").replace(/\s+/g, " ").trim();
    const kind = String(pick.kind || "");
    if ("postText" in pick || "text" in pick) continue;
    if (!HANDLES.has(handleKey)) continue;
    if (!isXStatusUrl(postUrl)) continue;
    if (!handleKeywordMatch(handleKey, `${headline} ${blurb}`)) continue;
    const allowedLink = hostAllowed(linkedUrl);
    if (!(allowedLink || firstPartySourceAllowed(handleKey, linkedUrl)) || !KINDS.has(kind)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(postedAt) || !headline || !blurb) continue;
    const passive = isPassiveHandle(handleKey);
    if (passive && !passiveTopicMatch(headline, blurb)) continue;
    if (wordCount(blurb) > 30) continue;
    if (echoesHeadline(headline, blurb)) continue;
    if (pick.blurbSource != null && !BLURB_SOURCES.has(pick.blurbSource)) continue;
    if (pick.doi != null && !DOI.test(String(pick.doi))) continue;
    const resolvedLink = allowedLink ? linkedUrl : postUrl;
    const headlineOut = firstPartyHeadline(handleKey, headline, allowedLink);
    const key = canonUrl(resolvedLink);
    const pair = `${handleKey}|${key}`;
    if (!key || blocked.has(key) || seenPair.has(pair)) continue;
    seenPair.add(pair);
    if (!blurb.includes(resolvedLink)) blurb = `${blurb} ${resolvedLink}`;
    out.push({
      id: `x:${postUrl}`,
      headline: headlineOut,
      blurb,
      source_url: postUrl,
      source_type: "news",
      source_name: "X",
      published_at: postedAt,
      scout_source: "x",
      rule: "x-pick",
      adjustments: majorAiBiologyXPick(pick, handleKey) ? ["ai-biology-release"] : [],
      x_handle: handleKey,
      ...(passive ? { passive: true, deferTop: true } : {}),
      dedupe_key: `linked:${key}:${handleKey}`,
      linked_url: resolvedLink,
      ...(pick.doi ? { doi: String(pick.doi) } : {}),
      ...(pick.blurbSource ? { blurb_source: pick.blurbSource } : {}),
    });
  }
  return out;
}

export function readXPicks(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && typeof data === "object" ? data : { enabled: false, picks: [] };
  } catch {
    return { enabled: false, picks: [] };
  }
}
