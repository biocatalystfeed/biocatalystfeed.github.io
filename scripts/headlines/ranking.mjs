import { classifyTopic, topicText, topicWeight } from "./topic-tiers.mjs";
import { canonUrl, isPassiveHandle, xAccountHandle } from "./x-picks.mjs";

/**
 * Significance ranking for the headlines test page.
 *
 * This is the only file to tune. Change a number here and rerun
 * `node scripts/headlines/populate.mjs`. Do not hard-code scores in fetchers.
 *
 * A fetcher picks a `rule` key and zero or more `adjustments` keys. This module
 * adds recency and, when data/feedback/*.json exists, the newest CEO review for
 * that item id. Free-text notes are not parsed. A person reads them and edits
 * the tables below.
 *
 * published_at is the event date from the source (approval, letter, meeting,
 * readout, expiry, index date), not the time the script ran. A future event
 * date is treated as upcoming.
 *
 * Font tiers (also written onto each item as `tier`, from significance):
 *   5  88-100  lead scale
 *   4  75-87   large
 *   3  60-74   medium
 *   2  40-59   small
 *   1   0-39   brief
 *
 * Topic tiers (written as `topic_tier`) live in scripts/headlines/topic_tiers.json.
 * That file is the shared config for this ranker, the podcast poller, and X picks
 * review. Topic weight multiplies rankScore. It does not change the font tier.
 *
 * After per-source caps, regulator sources are kept to at most about half the
 * selected items when any non-regulator item is available. The returned order
 * is a score sort with a light swap so two adjacent items share a source only
 * when every remaining item is that source.
 *
 * Feedback deltas stack, except `dropped`, which removes the item.
 * The newest data/feedback JSON (by exported_at) wins per id. Files with
 * "sample": true are ignored. See data/feedback/README.md.
 */

export const RULES = {
  base: {
    "fda-nme": 90,
    "fda-bla": 86,
    "fda-biosimilar": 68,
    "fda-orig": 58,
    "fda-efficacy": 66,
    "fda-anda": 30,
    "fda-crl": 82,
    "purple-351a": 88,
    "purple-biosimilar": 66,
    "purple-interchangeable": 80,
    "purple-revoked": 72,
    "orange-loe-exclusivity": 64,
    "orange-loe-patent": 52,
    "adcom-meeting": 74,
    "adcom-postpone": 68,
    "adcom-cancel": 64,
    "adcom-amendment": 60,
    "ema-opinion": 84,
    "ema-authorisation": 80,
    "ema-refusal": 82,
    "ema-withdrawal": 70,
    "ema-lapse": 68,
    "hc-priority-nas": 80,
    "hc-nas": 76,
    "hc-noc-c": 74,
    "hc-nds": 62,
    "hc-snds": 46,
    "hc-ands": 34,
    "trial-phase3": 70,
    "trial-phase2": 52,
    // Upcoming decision dates stay in tier 2 after the within-7-days bump (50 + 6 = 56).
    // A recorded approval, complete response, or trial result starts at tier 3 or 4.
    "calendar-pdufa": 50,
    "calendar-supplement": 66,
    "calendar-readout": 76,
    "calendar-crl": 80,
    "calendar-approval": 84,
    "paper-phase3": 60,
    "paper-journal": 66,
    "paper-aging": 64,
    "paper-ai": 56,
    "paper-preprint": 50,
    "paper-medrxiv": 52,
    "ai-model": 62,
    "ai-preprint": 54,
    "nih-grant": 60,
    "sec-8k": 58,
    "fda-press": 70,
    "nih-news": 60,
    "ai-news": 68,
    "mhra-news": 74,
    "x-pick": 58,
    "science-news": 64,
    "bcf-explainer": 58,
  },
  labels: {
    "fda-nme": "Original FDA approval classed Type 1 (new molecular entity).",
    "fda-bla": "Original FDA biologics license approval.",
    "fda-biosimilar": "Original FDA approval classed as a new active ingredient or biosimilar.",
    "fda-orig": "Original FDA NDA approval that is not classed Type 1.",
    "fda-efficacy": "FDA efficacy supplement approval.",
    "fda-anda": "Original abbreviated new drug (generic) approval.",
    "fda-crl": "FDA complete response letter.",
    "purple-351a": "New 351(a) biologic in the Purple Book monthly changes report.",
    "purple-biosimilar": "New biosimilar in the Purple Book monthly changes report.",
    "purple-interchangeable": "Purple Book lists an interchangeability date in the report month.",
    "purple-revoked": "Purple Book licensure revoked or voluntarily revoked.",
    "orange-loe-exclusivity": "Soonest Orange Book loss of exclusivity is an exclusivity code.",
    "orange-loe-patent": "Soonest Orange Book loss of exclusivity is a listed patent.",
    "adcom-meeting": "Federal Register notice of an FDA advisory committee meeting.",
    "adcom-postpone": "Federal Register postponement of an FDA advisory committee meeting.",
    "adcom-cancel": "Federal Register cancellation of an FDA advisory committee meeting.",
    "adcom-amendment": "Federal Register amendment of an FDA advisory committee meeting notice.",
    "ema-opinion": "EMA opinion on a medicine that is not yet authorised in this export.",
    "ema-authorisation": "EMA marketing authorisation date falls in the window.",
    "ema-refusal": "EMA refusal of a marketing authorisation.",
    "ema-withdrawal": "EMA application withdrawn.",
    "ema-lapse": "EMA marketing authorisation withdrawn, expired, revoked, or lapsed.",
    "hc-priority-nas": "Health Canada notice of compliance, priority new active substance.",
    "hc-nas": "Health Canada notice of compliance, new active substance.",
    "hc-noc-c": "Health Canada notice of compliance with conditions.",
    "hc-nds": "Health Canada new drug submission notice of compliance.",
    "hc-snds": "Health Canada supplement to a new drug submission.",
    "hc-ands": "Health Canada abbreviated (generic) notice of compliance.",
    "trial-phase3": "Phase 3 primary completion date on the ClinicalTrials.gov study record.",
    "trial-phase2": "Phase 2 primary completion date on the ClinicalTrials.gov study record.",
    "calendar-pdufa": "Upcoming FDA decision date or advisory meeting on a mechanism-page drug. The day has not arrived, so this stays below a recorded decision or readout.",
    "calendar-supplement": "FDA approval already recorded on a mechanism-page drug. The calendar title marks a supplement, so it ranks below an original approval.",
    "calendar-readout": "Trial readout whose calendar record includes an outcome or result, for a drug on a mechanism page.",
    "calendar-crl": "Complete response already recorded on a mechanism-page drug. Slightly below the openFDA letter score so the letter wins a same-document tie.",
    "calendar-approval": "Original FDA approval already recorded on a mechanism-page drug. Below a Type 1 new molecular entity, above a supplement.",
    "paper-phase3": "Europe PMC record whose title names a phase 3 trial or study.",
    "paper-journal": "Europe PMC record from a journal on the high-impact list in the populator.",
    "paper-aging": "Europe PMC record whose title is about immune aging, immunosenescence, thymic involution, or vaccination in aged animals or older adults.",
    "paper-ai": "Paper whose title names a machine-learning or AI method in biology.",
    "paper-preprint": "bioRxiv preprint in a configured biology category. Not peer-reviewed.",
    "paper-medrxiv": "medRxiv preprint in a configured clinical category. Not peer-reviewed.",
    "ai-model": "Curated AI model-release card from the BioCatalystFeed AI discovery endpoint.",
    "ai-preprint": "arXiv preprint returned by the BioCatalystFeed AI discovery endpoint. Not peer-reviewed.",
    "nih-grant": "NIH RePORTER project with a start date in the window.",
    "sec-8k": "SEC Form 8-K for a company whose ticker is already in calendar/calendar.json. Clinical readouts and regulatory updates rank above routine corporate filings.",
    "fda-press": "FDA press release.",
    "nih-news": "NIH news release.",
    "ai-news": "Official lab blog post on an AI or biology topic.",
    "mhra-news": "UK MHRA news item from the GOV.UK atom feed.",
    "x-pick": "Curated X post. The post text is not copied. The item links to the post and to a primary source.",
    "science-news": "Science or mainstream news item from an official public feed.",
    "bcf-explainer": "Published BioCat explainer. The headline is the article title and the blurb is its dek.",
  },
  adjustments: {
    "priority-review": 8,
    "conditional": 4,
    "orphan": 0,
    "biosimilar": -8,
    "with-conditions": 4,
    "source-first": 12,
    "pivotal-readout": 8,
    "clinical-readout": 16,
    "regulatory-event": 14,
    // Lab-feed AI posts and major AI-biology X picks attach this. X picks used
    // to ship with an empty adjustments list, so a flagship release stayed at
    // the x-pick base of 58.
    "ai-biology-release": 10,
    "routine-filing": -18,
    "corporate-noise": -42,
  },
  past: [
    { maxDays: 7, delta: 6 },
    { maxDays: 21, delta: 3 },
    { maxDays: 45, delta: 0 },
    { maxDays: 90, delta: -6 },
    { maxDays: 150, delta: -12 },
    { maxDays: 100000, delta: -20 },
  ],
  upcoming: [
    { maxDays: 7, delta: 6 },
    { maxDays: 21, delta: 3 },
    { maxDays: 60, delta: 0 },
    { maxDays: 120, delta: -4 },
    { maxDays: 100000, delta: -10 },
  ],
  feedback: {
    up: 4,
    down: -8,
    bigger: 12,
    smaller: -12,
  },
  caps: {
    "openfda-drugsfda": 3,
    "openfda-crl": 2,
    "purple-book": 2,
    "orange-book": 1,
    "federal-register-adcom": 1,
    ema: 3,
    "health-canada-noc": 2,
    mhra: 3,
    "clinicaltrials-calendar": 4,
    "calendar-mechanism": 4,
    europepmc: 4,
    biorxiv: 3,
    medrxiv: 3,
    "bcf-papers": 3,
    "bcf-ai-discovery": 3,
    "nih-reporter": 3,
    "sec-edgar-8k": 3,
    "fda-press": 3,
    "nih-news": 2,
    deepmind: 3,
    "openai-news": 3,
    "nvidia-blog": 2,
    x: 8,
    "bcf-articles": 8,
  },
  ruleCaps: {
    "fda-anda": 3,
    "fda-orig": 3,
    "hc-ands": 1,
    "hc-snds": 2,
    "trial-phase2": 2,
    "ema-lapse": 2,
  },
  defaultCap: 3,
  globalCap: 56,
  // Of a full page, regulators stay near a quarter and no source exceeds about 15%.
  regulatorShare: 0.25,
  sourceShare: 0.15,
  minScore: 28,
  // Items under this score are the brief tier. Each source keeps up to two of
  // them even when higher scores would fill its cap, so the page is not all
  // large type.
  briefBelow: 45,
  tiers: [
    { min: 88, tier: 5 },
    { min: 75, tier: 4 },
    { min: 60, tier: 3 },
    { min: 40, tier: 2 },
    { min: 0, tier: 1 },
  ],
};

// A lead item keeps the slot through the current 2-hour bucket, and never for
// a continuous stint longer than 6 hours. The event can be updated for 24 hours
// after it first became the lead, and then no item of that event can lead again.
export const LEAD_MAX_ITEM_HOURS = 6;
export const LEAD_EVENT_WINDOW_HOURS = 24;
// Among the top lead-eligible items whose rankScore is within 15% of the best,
// the visible lead is the time bucket modulo the pool size (at most 5).
export const LEAD_ROTATION_BUCKET_HOURS = 2;
export const LEAD_ROTATION_POOL = 5;
export const LEAD_SIMILAR_RATIO = 0.15;
// Breaking boost on the lead-ranking score. Headline tiers stay on base significance.
export const BREAKING_MAX_BOOST = 0.35;
export const BREAKING_FULL_HOURS = 2;
export const BREAKING_ZERO_HOURS = 12;
// Tier 5 in RULES.tiers starts at 88. Only that top band is lead-worthy and
// receives the breaking boost, so a fresh low score cannot outrank a strong one.
export const LEAD_WORTHY_FLOOR = 88;
// Ordering decay. Half the weight every 24 hours, and never below a quarter.
// A date-only publish time ages from 00:00 UTC that day. A future date-only
// value and a missing time count as 24 hours. The day-bucket points inside
// scoreItem stay in significance for font tiers and the lead floor; rankScore
// does not add them a second time.
export const RECENCY_HALF_LIFE_HOURS = 24;
export const RECENCY_FLOOR = 0.25;
export const UNKNOWN_AGE_HOURS = 24;
// Ordinary items leave the top four slots after two days. Topic tier 1 and 2
// items can hold a top slot for seven days, so a longevity story is not pushed
// aside by a newer single-disease notice while its score is still ahead.
export const TOP_SLOTS_MAX_AGE_HOURS = 48;
export const TOPIC_TOP_SLOT_MAX_AGE_HOURS = 168;
export const TOP_SLOT_COUNT = 4;
// BioCat explainers compete in the normal list. 1.35 is the source boost.
// Topic weight is separate: a tier 1 explainer is multiplied by the tier-1
// weight in topic_tiers.json as well. A tier 1 or 2 explainer may lead.
// Explainers leave the page after 14 days (ARTICLE_MAX_AGE_DAYS in bcf-articles.mjs).
export const ARTICLE_BOOST = 1.35;
export const ARTICLE_MAX_AGE_DAYS = 14;

export function tierFor(score) {
  const n = Number(score);
  for (const row of RULES.tiers) if (n >= row.min) return row.tier;
  return 1;
}

export function dayDiff(fromIso, toIso) {
  const a = utc(fromIso);
  const b = utc(toIso);
  if (a == null || b == null) return null;
  return Math.round((b - a) / 86400000);
}

function utc(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function recency(publishedAt, today) {
  const delta = dayDiff(today, publishedAt);
  if (delta == null) return { delta: 0, label: "undated +0" };
  if (delta >= 0) {
    const row = RULES.upcoming.find((r) => delta <= r.maxDays) || RULES.upcoming.at(-1);
    return { delta: row.delta, label: `in ${delta}d ${signed(row.delta)}` };
  }
  const age = -delta;
  const row = RULES.past.find((r) => age <= r.maxDays) || RULES.past.at(-1);
  return { delta: row.delta, label: `${age}d old ${signed(row.delta)}` };
}

function signed(n) {
  return n > 0 ? `+${n}` : String(n);
}

function clamp(n) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function scoreItem(item, today, feedback) {
  const base = RULES.base[item.rule];
  if (base == null) throw new Error(`unknown ranking rule: ${item.rule}`);
  let total = base;
  const parts = [`${item.rule} ${base}`];
  for (const key of item.adjustments || []) {
    if (!(key in RULES.adjustments)) throw new Error(`unknown ranking adjustment: ${key}`);
    const d = RULES.adjustments[key];
    total += d;
    if (d) parts.push(`${key} ${signed(d)}`);
  }
  const rec = recency(item.published_at, today);
  total += rec.delta;
  parts.push(rec.label);
  const fb = feedback?.get?.(item.id) || feedback?.[item.id] || null;
  let drop = false;
  if (fb) {
    if (fb.size === "dropped") {
      drop = true;
      parts.push("feedback dropped");
    } else {
      if (fb.vote && fb.vote in RULES.feedback) {
        total += RULES.feedback[fb.vote];
        parts.push(`feedback ${fb.vote} ${signed(RULES.feedback[fb.vote])}`);
      }
      if (fb.size && fb.size in RULES.feedback) {
        total += RULES.feedback[fb.size];
        parts.push(`feedback ${fb.size} ${signed(RULES.feedback[fb.size])}`);
      }
    }
  }
  const significance = clamp(total);
  const label = RULES.labels[item.rule] || item.rule;
  const topic = topicInfo(item);
  return {
    significance,
    tier: tierFor(significance),
    topic_tier: topic.tier,
    topic_weight: topic.weight,
    drop,
    significance_rationale: `${parts.join("; ")} = ${significance}. ${label} Topic tier ${topic.tier} ×${topic.weight}${topic.phrase ? ` (${topic.phrase})` : ""}.`,
  };
}

export function topicInfo(item) {
  const set = Number(item?.topic_tier);
  if (Number.isInteger(set) && set >= 1 && set <= 4) {
    return { tier: set, weight: topicWeight(set), phrase: "", matched: true };
  }
  const text = topicText(item);
  return classifyTopic(text.headline, text.blurb);
}

export function resolveTopicTier(item) {
  return topicInfo(item).tier;
}

export function topicWeightOf(item) {
  return topicInfo(item).weight;
}

function cmp(a, b) {
  return b.significance - a.significance || (a.published_at < b.published_at ? 1 : a.published_at > b.published_at ? -1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function rankCmp(a, b, now) {
  return rankScore(b, now) - rankScore(a, now) || cmp(a, b);
}

export const REGULATOR_SOURCES = new Set([
  "openfda-drugsfda",
  "openfda-crl",
  "purple-book",
  "orange-book",
  "federal-register-adcom",
  "ema",
  "health-canada-noc",
  "mhra",
]);

export function diversify(items) {
  const rest = [...items];
  const out = [];
  while (rest.length) {
    const prev = out.length ? out[out.length - 1].scout_source : "";
    let index = 0;
    if (prev) {
      const alt = rest.findIndex((item) => item.scout_source !== prev);
      if (alt !== -1) index = alt;
    }
    out.push(rest.splice(index, 1)[0]);
  }
  return out;
}

function balanceRegulators(items) {
  const regs = items.filter((item) => REGULATOR_SOURCES.has(item.scout_source));
  const nons = items.filter((item) => !REGULATOR_SOURCES.has(item.scout_source));
  if (!nons.length) return items;
  const maxReg = Math.floor(nons.length * RULES.regulatorShare / (1 - RULES.regulatorShare));
  const kept = new Set(regs.slice(0, Math.max(0, maxReg)).map((item) => item.id));
  return items.filter((item) => !REGULATOR_SOURCES.has(item.scout_source) || kept.has(item.id));
}

function capSourceShare(items) {
  const maxSrc = Math.max(1, Math.floor(RULES.globalCap * RULES.sourceShare));
  const counts = {};
  const out = [];
  for (const item of items) {
    const n = counts[item.scout_source] || 0;
    if (n >= maxSrc) continue;
    counts[item.scout_source] = n + 1;
    out.push(item);
  }
  return out;
}

export function capPassiveItems(items, handles) {
  const list = items || [];
  const set = handles == null
    ? null
    : new Set((handles instanceof Set ? [...handles] : handles).map((handle) => String(handle).replace(/^@/, "").trim().toLowerCase()));
  if (set && !set.size) return list;
  const passiveOf = (item) => {
    const handle = xAccountHandle(item);
    return Boolean(handle) && (set ? set.has(handle) : isPassiveHandle(handle));
  };
  if (!list.some(passiveOf)) return list;
  let kept = false;
  const chosen = [];
  for (const item of [...list].sort(cmp)) {
    if (passiveOf(item)) {
      if (kept) continue;
      kept = true;
    }
    chosen.push(item);
  }
  return chosen;
}

export function selectHeadlines(items, now = new Date()) {
  const pool = capPassiveItems(items);
  const order = (a, b) => rankCmp(a, b, now);
  const groups = new Map();
  for (const item of pool) {
    if (item.drop || item.significance < RULES.minScore) continue;
    const list = groups.get(item.scout_source) || [];
    list.push(item);
    groups.set(item.scout_source, list);
  }
  const capped = [];
  for (const [source, list] of groups) {
    list.sort(order);
    if (source === "x") list.splice(0, list.length, ...limitXHandles(list));
    list.sort(order);
    const cap = RULES.caps[source] ?? RULES.defaultCap;
    const ruleCount = {};
    const high = [];
    const low = [];
    for (const item of list) {
      const ruleCap = RULES.ruleCaps[item.rule];
      if (ruleCap != null && (ruleCount[item.rule] || 0) >= ruleCap) continue;
      ruleCount[item.rule] = (ruleCount[item.rule] || 0) + 1;
      if (item.significance < RULES.briefBelow) low.push(item);
      else high.push(item);
    }
    const lowSlots = Math.min(2, low.length);
    const kept = high.slice(0, Math.max(0, cap - lowSlots));
    kept.push(...low.slice(0, cap - kept.length));
    capped.push(...kept);
  }
  const byId = new Map();
  const ranked = [...capped].sort(order);
  const picked = [];
  const seenSource = new Set();
  for (const item of ranked) {
    if (seenSource.has(item.scout_source) || byId.has(item.id)) continue;
    picked.push(item);
    byId.set(item.id, item);
    seenSource.add(item.scout_source);
    if (picked.length >= RULES.globalCap) break;
  }
  if (picked.length < RULES.globalCap) {
    for (const item of ranked) {
      if (byId.has(item.id)) continue;
      picked.push(item);
      byId.set(item.id, item);
      if (picked.length >= RULES.globalCap) break;
    }
  }
  return enforceTopSlots(diversify(capSourceShare(balanceRegulators(picked.sort(order)))), now);
}

export const X_ACCOUNT_CAP = 3;

function storyUrl(item) {
  if (item?.scout_source === "x") return canonUrl(item.linked_url || "");
  return canonUrl(item?.linked_url || item?.source_url || "");
}

function eventIds(item) {
  const blob = [item?.doi, item?.linked_url, item?.source_url, item?.headline, item?.id].filter(Boolean).join(" ");
  const ids = new Set();
  const doi = /\b(10\.\d{4,9}\/\S+?)(?=[)\].,;]|$)/i.exec(blob);
  if (doi) ids.add(`doi:${doi[1].toLowerCase()}`);
  for (const match of blob.matchAll(/\bNCT\d{8}\b/gi)) ids.add(`nct:${match[0].toUpperCase()}`);
  for (const match of blob.matchAll(/\b(?:NDA|BLA|ANDA)\s*-?\s*\d{5,6}\b/gi)) ids.add(`reg:${match[0].replace(/[\s-]+/g, "").toUpperCase()}`);
  for (const match of blob.matchAll(/\bEMEA\/H\/[A-Z]\/\d+\b/gi)) ids.add(`reg:${match[0].toUpperCase()}`);
  return ids;
}

function headlineTokens(value) {
  return new Set(String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter((token) => token.length >= 2));
}

export function headlineJaccard(left, right) {
  const a = headlineTokens(left);
  const b = headlineTokens(right);
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export function sameXEvent(left, right) {
  if (!left || !right) return false;
  const leftIds = eventIds(left);
  for (const id of eventIds(right)) if (leftIds.has(id)) return true;
  const leftUrl = storyUrl(left);
  const rightUrl = storyUrl(right);
  if (leftUrl && rightUrl && leftUrl === rightUrl) return true;
  return headlineJaccard(left.headline, right.headline) >= 0.6;
}

function xEligible(item) {
  return item && !item.drop && item.significance >= RULES.minScore && xAccountHandle(item);
}

function limitXHandles(list, cap = X_ACCOUNT_CAP) {
  const ranked = [...list].sort(cmp);
  const counts = {};
  const kept = [];
  const keptIds = new Set();
  for (const item of ranked) {
    if (keptIds.has(item.id)) continue;
    const handle = xAccountHandle(item);
    if (!handle) {
      kept.push(item);
      keptIds.add(item.id);
      continue;
    }
    if ((counts[handle] || 0) < cap) {
      counts[handle] = (counts[handle] || 0) + 1;
      kept.push(item);
      keptIds.add(item.id);
      continue;
    }
    const covered = kept.some((chosen) => xAccountHandle(chosen) !== handle && sameXEvent(item, chosen));
    if (covered) continue;
    const alternate = ranked.find((other) => {
      if (other.id === item.id || keptIds.has(other.id)) return false;
      const otherHandle = xAccountHandle(other);
      if (!otherHandle || otherHandle === handle || (counts[otherHandle] || 0) >= cap) return false;
      return sameXEvent(item, other);
    });
    if (!alternate) continue;
    counts[xAccountHandle(alternate)] = (counts[xAccountHandle(alternate)] || 0) + 1;
    keptIds.add(alternate.id);
    kept.push(alternate);
  }
  return kept;
}

export function capXAccounts(page, pool = page, cap = X_ACCOUNT_CAP) {
  const ranked = [...(page || [])].sort(cmp);
  const counts = {};
  const kept = [];
  const keptIds = new Set();
  const overflow = [];
  for (const item of ranked) {
    const handle = xAccountHandle(item);
    if (!handle) {
      kept.push(item);
      keptIds.add(item.id);
      continue;
    }
    if ((counts[handle] || 0) < cap) {
      counts[handle] = (counts[handle] || 0) + 1;
      kept.push(item);
      keptIds.add(item.id);
    } else {
      overflow.push(item);
    }
  }
  const alternates = [...(pool || [])].filter(xEligible).sort(cmp);
  for (const item of overflow) {
    const covered = kept.some((chosen) => chosen.id !== item.id && xAccountHandle(chosen) !== xAccountHandle(item) && sameXEvent(item, chosen));
    if (covered) continue;
    const alternate = alternates.find((other) => {
      if (other.id === item.id || keptIds.has(other.id)) return false;
      const handle = xAccountHandle(other);
      if (!handle || handle === xAccountHandle(item) || (counts[handle] || 0) >= cap) return false;
      return sameXEvent(item, other);
    });
    if (!alternate) continue;
    counts[xAccountHandle(alternate)] = (counts[xAccountHandle(alternate)] || 0) + 1;
    keptIds.add(alternate.id);
    kept.push(alternate);
  }
  return diversify(kept.sort(cmp));
}

function parsePublished(value) {
  const text = String(value || "").trim();
  if (!/T\d{2}:\d{2}/.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

function asDate(now) {
  const date = now instanceof Date ? now : new Date(now || Date.now());
  return Number.isFinite(date.getTime()) ? date : new Date();
}

function hoursSince(stamp, now) {
  const ms = Date.parse(String(stamp || ""));
  if (!Number.isFinite(ms)) return Number.POSITIVE_INFINITY;
  return (now.getTime() - ms) / 36e5;
}

export function breakingBoost(publishedAt, now = new Date()) {
  const published = parsePublished(publishedAt);
  if (published == null) return 0;
  const ageHours = (asDate(now).getTime() - published) / 36e5;
  if (!Number.isFinite(ageHours) || ageHours >= BREAKING_ZERO_HOURS) return 0;
  if (ageHours <= BREAKING_FULL_HOURS) return BREAKING_MAX_BOOST;
  const span = BREAKING_ZERO_HOURS - BREAKING_FULL_HOURS;
  return BREAKING_MAX_BOOST * (1 - (ageHours - BREAKING_FULL_HOURS) / span);
}

export function itemIsPassive(item) {
  return Boolean(item?.passive) || isPassiveHandle(xAccountHandle(item));
}

export function leadScore(item, now = new Date()) {
  const base = Number(item?.significance) || 0;
  if (base < LEAD_WORTHY_FLOOR || itemIsPassive(item)) return base;
  return base * (1 + breakingBoost(item?.published_at, now));
}

export function ageHours(publishedAt, now = new Date()) {
  const text = String(publishedAt || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const ms = Date.parse(`${text}T00:00:00.000Z`);
    if (!Number.isFinite(ms)) return UNKNOWN_AGE_HOURS;
    const hours = (asDate(now).getTime() - ms) / 36e5;
    // A future calendar date is the event, not a publish time.
    if (!Number.isFinite(hours) || hours < 0) return UNKNOWN_AGE_HOURS;
    return hours;
  }
  if (!/T\d{2}:\d{2}/.test(text)) return UNKNOWN_AGE_HOURS;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return UNKNOWN_AGE_HOURS;
  const hours = (asDate(now).getTime() - ms) / 36e5;
  if (!Number.isFinite(hours)) return UNKNOWN_AGE_HOURS;
  return Math.max(0, hours);
}

export function recencyFactor(publishedAt, now = new Date()) {
  const raw = 0.5 ** (ageHours(publishedAt, now) / RECENCY_HALF_LIFE_HOURS);
  return Math.max(RECENCY_FLOOR, raw);
}

function breakingApplies(item) {
  if (itemIsPassive(item)) return false;
  if ((Number(item?.significance) || 0) < LEAD_WORTHY_FLOOR) return false;
  const topic = topicInfo(item);
  return !(topic.matched && topic.tier >= 3);
}

export function rankScore(item, now = new Date()) {
  const base = Number(item?.significance) || 0;
  const boost = breakingApplies(item) ? breakingBoost(item?.published_at, now) : 0;
  const article = item?.scout_source === "bcf-articles" ? ARTICLE_BOOST : 1;
  return base * recencyFactor(item?.published_at, now) * topicWeightOf(item) * (1 + boost) * article;
}

export function rotationBucket(now = new Date()) {
  return Math.floor(asDate(now).getTime() / (LEAD_ROTATION_BUCKET_HOURS * 36e5));
}

function youngEnough(item, now) {
  const limit = resolveTopicTier(item) <= 2 ? TOPIC_TOP_SLOT_MAX_AGE_HOURS : TOP_SLOTS_MAX_AGE_HOURS;
  return ageHours(item?.published_at, now) < limit;
}

export function enforceTopSlots(items, now = new Date()) {
  const top = [];
  const deferred = [];
  const rest = [];
  for (const item of items || []) {
    if (!item?.deferTop && !itemIsPassive(item) && youngEnough(item, now) && top.length < TOP_SLOT_COUNT) top.push(item);
    else if (top.length < TOP_SLOT_COUNT) deferred.push(item);
    else rest.push(item);
  }
  return [...top, ...deferred, ...rest];
}

// sameXEvent reads a DOI only when punctuation or the end of the string follows
// it. A stored DOI usually has a space after it, so mark it for that matcher
// without changing the matcher the X-account cap uses.
function withEventMarks(item) {
  const doi = String(item?.doi || "").trim().replace(/[.,;]+$/, "");
  if (!/^10\.\d{4,9}\/\S+$/i.test(doi)) return item;
  return { ...item, doi: `${doi}.` };
}

function sameLeadEvent(left, right) {
  return sameXEvent(withEventMarks(left), withEventMarks(right));
}

function eventKey(item) {
  const marked = withEventMarks(item);
  const ids = [...eventIds(marked)];
  if (ids.length) return ids[0];
  const url = storyUrl(marked);
  if (url) return `url:${url}`;
  return `text:${[...headlineTokens(marked?.headline)].sort().join(" ")}`;
}

function recordAsItem(record) {
  return {
    id: record?.itemId,
    headline: record?.headline || "",
    doi: record?.doi || "",
    linked_url: record?.canonicalUrl || "",
    source_url: record?.sourceUrl || record?.canonicalUrl || "",
  };
}

function leadRecords(state) {
  return Array.isArray(state?.leads) ? state.leads : [];
}

function sameEventRecord(item, record) {
  return sameLeadEvent(item, recordAsItem(record));
}

function earliestEventRecord(item, records) {
  return records
    .filter((record) => sameEventRecord(item, record))
    .sort((a, b) => String(a.eventFirstLeadAt).localeCompare(String(b.eventFirstLeadAt)))[0] || null;
}

function eventLocked(item, records, now) {
  return records.some((record) => sameEventRecord(item, record) && hoursSince(record.eventFirstLeadAt, now) >= LEAD_EVENT_WINDOW_HOURS);
}

function chosenAt(record) {
  return String(record?.lastChosenAt || record?.stintStartedAt || record?.firstLeadAt || "");
}

function currentLead(records) {
  return [...records].sort((a, b) => chosenAt(b).localeCompare(chosenAt(a)))[0] || null;
}

function itemClockOpen(item, records, now) {
  const current = currentLead(records);
  if (!current || current.itemId !== item.id) return true;
  return hoursSince(current.stintStartedAt || current.firstLeadAt, now) < LEAD_MAX_ITEM_HOURS;
}

function regulatorBlocked(item) {
  return REGULATOR_SOURCES.has(item?.scout_source) && resolveTopicTier(item) > 2;
}

function leadWorthy(item) {
  if (!item || item.drop || item.deferTop || itemIsPassive(item) || regulatorBlocked(item)) return false;
  if (item.scout_source === "bcf-articles" && resolveTopicTier(item) <= 2) return true;
  return Number(item.significance) >= LEAD_WORTHY_FLOOR;
}

function byLeadScore(now) {
  return (a, b) => leadScore(b, now) - leadScore(a, now) || cmp(a, b);
}

function blankState(records = []) {
  return { schema: "biocat-lead-state/1", leads: records };
}

function rememberLead(item, records, now, eventFirstLeadAt) {
  const nowIso = now.toISOString();
  const priorItem = records.find((record) => record.itemId === item.id);
  const priorEvent = earliestEventRecord(item, records);
  const current = currentLead(records);
  const continuing = current?.itemId === item.id;
  const next = {
    itemId: item.id,
    canonicalUrl: storyUrl(item) || canonUrl(item.source_url || ""),
    eventKey: priorEvent?.eventKey || eventKey(item),
    firstLeadAt: priorItem?.firstLeadAt || nowIso,
    stintStartedAt: continuing ? (current.stintStartedAt || current.firstLeadAt || nowIso) : nowIso,
    lastChosenAt: nowIso,
    eventFirstLeadAt: eventFirstLeadAt || priorEvent?.eventFirstLeadAt || nowIso,
    publishedAt: item.published_at || "",
    headline: item.headline || "",
    doi: item.doi || "",
    sourceUrl: item.source_url || "",
  };
  const leads = records.filter((record) => record.itemId !== item.id);
  leads.push(next);
  return blankState(leads);
}

function similarLeadPool(items, now) {
  const scored = items.map((item) => ({ item, score: rankScore(item, now) }))
    .sort((a, b) => b.score - a.score || cmp(a.item, b.item));
  if (!scored.length) return [];
  const floor = scored[0].score * (1 - LEAD_SIMILAR_RATIO);
  const similar = scored.filter((row) => row.score >= floor).slice(0, LEAD_ROTATION_POOL);
  return (similar.length ? similar : scored.slice(0, 1)).map((row) => row.item);
}

function pickRotated(pool, now) {
  if (!pool.length) return null;
  return pool[rotationBucket(now) % pool.length];
}

export function assignLead(items, state = {}, now = new Date()) {
  const clock = asDate(now);
  const records = leadRecords(state);
  const list = [...(items || [])];
  const current = currentLead(records);
  const eligible = list.filter((item) => leadWorthy(item) && youngEnough(item, clock) && !eventLocked(item, records, clock) && itemClockOpen(item, records, clock));
  let chosen = null;
  let eventFirstLeadAt = null;
  const pool = similarLeadPool(eligible, clock);

  if (current) {
    const incumbent = list.find((item) => item.id === current.itemId) || null;
    const eventOpen = hoursSince(current.eventFirstLeadAt, clock) < LEAD_EVENT_WINDOW_HOURS;
    const incumbentOpen = Boolean(incumbent) && eventOpen && leadWorthy(incumbent) && youngEnough(incumbent, clock) && itemClockOpen(incumbent, records, clock);
    const sameBucket = rotationBucket(clock) === rotationBucket(new Date(current.stintStartedAt || current.firstLeadAt || 0));
    const priorPublished = parsePublished(current.publishedAt);
    const newer = eventOpen ? list.filter((item) => {
      if (!leadWorthy(item) || !youngEnough(item, clock) || item.id === current.itemId || !itemClockOpen(item, records, clock)) return false;
      if (!sameEventRecord(item, current)) return false;
      const published = parsePublished(item.published_at);
      return published != null && priorPublished != null && published > priorPublished;
    }).sort(byLeadScore(clock)) : [];
    if (newer[0]) {
      chosen = newer[0];
      eventFirstLeadAt = current.eventFirstLeadAt;
    } else if (incumbentOpen && sameBucket && pool.some((item) => item.id === incumbent.id)) {
      chosen = incumbent;
      eventFirstLeadAt = current.eventFirstLeadAt;
    } else {
      const expiredEvent = eventOpen ? recordAsItem(current) : null;
      const open = pool.filter((item) => {
        if (incumbent && !incumbentOpen && item.id === incumbent.id) return false;
        if (expiredEvent && sameLeadEvent(item, expiredEvent)) return false;
        return true;
      });
      chosen = pickRotated(open, clock);
      if (chosen && current && sameEventRecord(chosen, current)) eventFirstLeadAt = current.eventFirstLeadAt;
    }
  } else {
    chosen = pickRotated(pool, clock);
  }

  if (!chosen) return { items: enforceTopSlots(list, clock), state: blankState(records) };
  const rest = list.filter((item) => item.id !== chosen.id);
  return { items: enforceTopSlots([chosen, ...rest], clock), state: rememberLead(chosen, records, clock, eventFirstLeadAt) };
}
