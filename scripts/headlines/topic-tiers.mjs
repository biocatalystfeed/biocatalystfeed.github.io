import config from "./topic_tiers.json" with { type: "json" };

/**
 * Reference matcher for scripts/headlines/topic_tiers.json.
 * The podcast poller and the X picks review read that same file.
 * Headline text wins over the blurb. Within a tier the longest phrase wins.
 */

const TIERS = [...(config.tiers || [])].sort((a, b) => a.tier - b.tier);
const BY_TIER = new Map(TIERS.map((row) => [row.tier, row]));
const WEIGHTS = config.weights || {};
const NARROW_APPROVAL = new RegExp(config.narrow_approval, "i");
const patterns = new Map();

function phrasePattern(phrase) {
  const cached = patterns.get(phrase);
  if (cached) return cached;
  const body = String(phrase).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const plural = /[A-Za-z]$/.test(phrase) && !/s$/i.test(phrase) ? "s?" : "";
  const start = /^[A-Za-z0-9]/.test(phrase) ? "\\b" : "(?<![A-Za-z0-9])";
  // A phrase that ends on a symbol ($ or +) may be followed by a number, as in "raises $153".
  const end = /[A-Za-z0-9]$/.test(phrase) ? "\\b" : "";
  const pattern = new RegExp(`${start}${body}${plural}${end}`, "i");
  patterns.set(phrase, pattern);
  return pattern;
}

function findPhrase(text, phrases) {
  let found = "";
  for (const phrase of phrases || []) {
    if (!phrasePattern(phrase).test(text)) continue;
    if (phrase.length > found.length) found = phrase;
  }
  return found;
}

function rowResult(tier, phrase, matched) {
  const weight = topicWeight(tier);
  const label = BY_TIER.get(tier)?.label || "";
  return { tier, weight, phrase: phrase || "", label, matched };
}

export function topicWeight(tier) {
  const weight = Number(WEIGHTS[String(tier)]);
  if (!Number.isFinite(weight) || weight <= 0) throw new Error(`missing topic weight for tier ${tier}`);
  return weight;
}

function unmatched() {
  return rowResult(Number(config.default_tier) || 3, "", false);
}

export function matchText(text) {
  const value = String(text || "");
  if (!value.trim()) return unmatched();
  const approval = NARROW_APPROVAL.test(value);
  for (const tier of [1, 4, 2]) {
    const row = BY_TIER.get(tier);
    const phrase = findPhrase(value, row?.phrases);
    if (!phrase) continue;
    if (tier === 2 && approval) return rowResult(3, phrase, true);
    return rowResult(tier, phrase, true);
  }
  const tier3 = findPhrase(value, BY_TIER.get(3)?.phrases);
  if (tier3 || approval) return rowResult(3, tier3 || "narrow approval", true);
  return unmatched();
}

export function classifyTopic(headline, blurb) {
  const fromHeadline = matchText(headline);
  if (fromHeadline.matched) return fromHeadline;
  if (blurb != null && String(blurb).trim()) {
    const fromBlurb = matchText(blurb);
    if (fromBlurb.matched) return fromBlurb;
  }
  return unmatched();
}

export function topicText(item) {
  return {
    headline: item?.headline || "",
    blurb: item?.blurb || "",
  };
}

export const TOPIC_TIERS = config;
