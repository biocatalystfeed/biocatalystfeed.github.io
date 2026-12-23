import { combinationPartner, summarizeClass, summarizeIndication } from "./indication.mjs";
import { assertFactual, clip, factualViolation, httpUrl } from "./text.mjs";

export const OUTCOME_CLAIM = /\b(effective|efficacy|superior|improved|benefit|success|safe and well)\b/i;

// AI-in-biology title terms for bioRxiv, Europe PMC, and AI discovery.
// Bare "agent" / "agents" stay out so therapeutic, chemotherapeutic, and
// contrast-agent titles do not match.
export const AI_BIO_TITLE = /\b(machine learning|deep learning|artificial intelligence|neural network|protein language|foundation model|transformer|generative|alphafold|large language(?: models?)?|agentic|ai agents?|llms?)\b/i;

export function aiBiologyTitle(value) {
  return AI_BIO_TITLE.test(String(value || ""));
}

// Title gate for the aging-immunity Europe PMC query. "Children aged N months" is not immune aging.
export function agingImmunityTitle(value) {
  const title = String(value || "");
  if (/\bimmunosenescen|\binflammaging\b|\bimmune aging\b|\bimmune ageing\b|\bimmune senescence\b|\bthym(?:us|ic) involution\b/i.test(title)) return true;
  const child = /\b(?:children|child|pediatric|paediatric|infant|infants|newborn)\b/i.test(title);
  if (/\baged\b/i.test(title) && /\b(?:mice|mouse|murine)\b/i.test(title) && /\b(?:vaccine|vaccination|immune|dendritic)\b/i.test(title)) return true;
  if (!child && /\baged\b/i.test(title) && /\b(?:vaccine|vaccination|dendritic)\b/i.test(title)) return true;
  if (/\bolder adults?\b/i.test(title) && /\b(?:vaccine|vaccination)\b/i.test(title)) return true;
  return false;
}
export const NATURE_NEWS_DOI = /^10\.1038\/d41586-/i;
export const NATURE_NEWS_TOPIC = /\b(?:trials?|phases?|fda|pivotal|readouts?|approvals?)\b/i;
// Title-leading corrections and errata. "Correction of a mutation" stays, because that is a research title.
const CORRECTION_TITLE = /^\s*(?:author correction|publisher correction|department of error|erratum)\b|^\s*correction\s*:/i;
const CORRECTION_TYPE = /\b(?:published erratum|erratum|correction)\b/i;

export function natureNewsTrial(doi, title) {
  return NATURE_NEWS_DOI.test(String(doi || "")) && NATURE_NEWS_TOPIC.test(String(title || ""));
}

function publicationTypes(record) {
  const values = [];
  const push = (value) => {
    if (typeof value === "string") values.push(value);
    else if (Array.isArray(value)) value.forEach(push);
  };
  push(record?.pubType);
  push(record?.pubTypeList?.pubType);
  return values.join(" ");
}

// Nature news (10.1038/d41586-) and author corrections/errata are not research papers.
// Europe PMC core results often omit pubType, so the title and DOI checks stand alone.
export function isJournalNoise(record) {
  if (NATURE_NEWS_DOI.test(String(record?.doi || ""))) return true;
  const title = String(record?.title || "").replace(/<[^>]+>/g, " ");
  if (CORRECTION_TITLE.test(title)) return true;
  return CORRECTION_TYPE.test(publicationTypes(record));
}

function quotedAttr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i").exec(tag);
  return match ? match[2] : "";
}

export function metaDescription(html) {
  const tags = String(html || "").match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const name = quotedAttr(tag, "name") || quotedAttr(tag, "property");
    if (!/^(?:description|og:description)$/i.test(name)) continue;
    const content = quotedAttr(tag, "content");
    if (content.trim()) return unescapeBasic(content);
  }
  return "";
}

const JOURNAL_OK = new Set([
  "nature",
  "science",
  "cell",
  "the lancet",
  "lancet",
  "lancet oncology",
  "the lancet oncology",
  "jama",
  "jama oncology",
  "new england journal of medicine",
  "nature medicine",
  "nature biotechnology",
  "bmj",
  "the bmj",
]);

const FDA_KINDS = {
  "fda-nme": ["original approval", "Type 1 approval"],
  "fda-bla": ["original biologics license approval", "BLA approval"],
  "fda-biosimilar": ["biosimilar approval", "351(k) approval"],
  "fda-orig": ["original NDA approval", "NDA approval"],
  "fda-efficacy": ["efficacy supplement approval", "efficacy supplement"],
  "fda-anda": ["ANDA approval", "abbreviated approval"],
};

export function hashId(id) {
  let hash = 2166136261;
  const text = String(id || "");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function compose(id, templates) {
  const list = templates.filter(Boolean);
  if (!list.length) return null;
  const start = hashId(id) % list.length;
  for (let i = 0; i < list.length; i++) {
    const made = list[(start + i) % list.length]();
    if (made && String(made.headline || "").trim() && String(made.blurb || "").trim()) return made;
  }
  return null;
}

export function sentences(...parts) {
  const out = [];
  const seen = new Set();
  for (const part of parts.flat()) {
    const text = String(part || "").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`${text.charAt(0).toUpperCase()}${text.slice(1)}.`);
    if (out.length === 2) break;
  }
  return out.join(" ");
}

export function wordTokens(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9']+/g, " ").split(/\s+/).filter(Boolean);
}

export function echoesHeadline(headline, blurb) {
  const left = wordTokens(headline);
  const right = wordTokens(blurb).join(" ");
  if (!left.length || !right) return false;
  if (left.length >= 6) {
    for (let i = 0; i <= left.length - 6; i++) {
      if (right.includes(left.slice(i, i + 6).join(" "))) return true;
    }
  }
  return left.length >= 4 && right.includes(left.join(" "));
}

const ECHO_START = /^(?:the .+ post reports|the paper reports|this preprint\b.*\breports|the fda press release feed reports|the grant supports)\b/i;
const STOCK_OPENER = /^(?:in this (?:paper|study|work|article|preprint)|here,?|we (?:show|found|report|demonstrate|present|describe|introduce)|our (?:results|study|work|findings) (?:show|suggest|indicate|demonstrate)|this (?:study|paper|work|preprint) (?:shows|found|reports|demonstrates|presents)|researchers (?:report|found|showed)|the authors (?:report|found|showed))[:,]?\s+(?:that\s+)?/i;

function clipWords(value, maxWords) {
  const words = String(value || "").replace(/\s+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(" ");
  const clause = words.join(" ").split(/;|:\s+/)[0].trim();
  if (wordCount(clause) >= 8 && wordCount(clause) <= maxWords) return clause;
  let keep = maxWords;
  while (keep > 8 && danglingEnd(words.slice(0, keep).join(" "))) keep -= 1;
  return words.slice(0, keep).join(" ");
}

function joinPieces(pieces) {
  let out = "";
  for (const piece of pieces) {
    if (/^s$/i.test(piece) && out && !/\s$/.test(out)) out += "'s";
    else out += `${out ? " " : ""}${piece}`;
  }
  return out;
}

function afterOverlap(headline, sentence) {
  const wanted = wordTokens(headline);
  const pieces = String(sentence || "").split(/[^A-Za-z0-9']+/).filter(Boolean);
  const joined = pieces.map((piece) => piece.toLowerCase()).join(" ");
  for (let i = 0; i <= wanted.length - 6; i++) {
    const gram = wanted.slice(i, i + 6).join(" ");
    const at = joined.indexOf(gram);
    if (at < 0) continue;
    const beforeCount = joined.slice(0, at).trim().split(/\s+/).filter(Boolean).length;
    const used = joined.slice(0, at + gram.length).trim().split(/\s+/).filter(Boolean).length;
    const trimEdge = (value) => {
      let text = value;
      while (danglingEnd(text) && wordCount(text) > 6) text = text.replace(/\s+\S+$/, "");
      return text;
    };
    const before = trimEdge(joinPieces(pieces.slice(0, beforeCount)));
    const after = trimEdge(joinPieces(pieces.slice(used)));
    const beforeStops = /\b(approved|has|have|given|said|including)\b[.]*$/i.test(before);
    if (!beforeStops && wordCount(before) >= 6 && !danglingEnd(before)) return before;
    if (wordCount(after) >= 6 && !danglingEnd(after)) return after;
    if (wordCount(before) >= 6 && !danglingEnd(before)) return before;
  }
  return "";
}

function preferredPassage(plain) {
  const parts = plain.split(/\b(Importance|Objective|Background|Methods|Results|Conclusions|Findings|Interpretation)\b/i);
  const wanted = new Set(["results", "conclusions", "findings", "interpretation"]);
  for (let i = 1; i < parts.length; i += 2) {
    if (wanted.has(String(parts[i] || "").toLowerCase()) && wordCount(parts[i + 1] || "") >= 6) return parts[i + 1].trim();
  }
  return plain.replace(/^(?:Importance|Objective|Background|Methods|Results|Conclusions|Findings|Interpretation)\s+/i, "");
}

export function condenseFact(text, avoid, maxWords = 25) {
  const plain = preferredPassage(decodeXml(String(text || "")).replace(/\s+/g, " ").trim());
  if (!plain) return "";
  const bits = plain.split(/(?<=[.!?])\s+/).map((bit) => bit.trim()).filter((bit) => wordCount(bit) >= 6);
  const ranked = bits
    .map((bit, index) => ({ bit, index, score: (/\b(conclud|result|found|showed|approved|compared|aims|means|testing|tested)\b/i.test(bit) ? 2 : 0) - index * 0.01 }))
    .sort((a, b) => b.score - a.score);
  for (const { bit } of ranked) {
    let sentence = bit.replace(STOCK_OPENER, "").replace(/^that\s+/i, "").replace(/\s+/g, " ").trim();
    if (avoid && echoesHeadline(avoid, sentence)) {
      const rest = afterOverlap(avoid, sentence);
      const clause = /\b(is|are|was|were|will|has|have|aims|supports|helps|includes|means)\b/i.test(rest);
      sentence = rest ? (clause ? rest : `It covers ${leadIn(rest)}`) : "";
    }
    if (!sentence) continue;
    sentence = clipWords(sentence, maxWords).replace(/[,:;]\s*$/g, "");
    if ((sentence.match(/\(/g) || []).length > (sentence.match(/\)/g) || []).length) sentence = sentence.replace(/\s*\([^)]*$/g, "");
    if (wordCount(sentence) < 6 || wordCount(sentence) > maxWords) continue;
    if (!/[.!?]$/.test(sentence)) sentence += ".";
    sentence = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
    if (ECHO_START.test(sentence)) continue;
    if (avoid && echoesHeadline(avoid, sentence)) continue;
    if (factualViolation(sentence)) continue;
    return sentence;
  }
  return "";
}

export function joinName(brand, ingredient) {
  const left = String(brand || "").trim();
  const right = String(ingredient || "").trim();
  if (left && right && left.toLowerCase() !== right.toLowerCase()) return `${left} (${right})`;
  return left || right || "";
}

export function lowerFirst(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  return text.charAt(0).toLowerCase() + text.slice(1);
}

export function leadIn(value) {
  const text = sentenceCase(stripVenue(value));
  const first = text.split(/\s+/)[0] || "";
  if (/[A-Z]/.test(first.slice(1))) return text;
  return lowerFirst(text);
}

export function usd(amount) {
  const n = Math.round(Number(amount));
  if (!Number.isFinite(n) || n <= 0) return "";
  return `$${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

export function indicationPhrase(raw) {
  let text = String(raw || "").replace(/<[^>]+>/g, " ").replace(/[•●]/g, " ").replace(/\s+/g, " ").trim();
  text = text.replace(/^\d+\s*INDICATIONS AND USAGE\s*/i, "");
  text = text.replace(/\(\s*\d+(?:\.\d+)?\s*\)/g, " ");
  let phrase = "";
  const treat = /\bfor ((?:the )?treatment of [^:]{8,240})/i.exec(text);
  if (treat) phrase = treat[1];
  else {
    const match = /\bindicated(?:\s+for|:)\s+([^:]{8,240})/i.exec(text);
    if (match) phrase = match[1];
  }
  if (!phrase) return "";
  phrase = phrase.split(/\.(?:\s|$)|(?:\s+who\s+)/i)[0].replace(/\s+/g, " ").trim().replace(/[,\s]+$/g, "");
  if (phrase.length > 110) {
    const cut = phrase.slice(0, 110);
    const space = cut.lastIndexOf(" ");
    phrase = (space > 40 ? cut.slice(0, space) : cut).trim();
  }
  if (phrase.length < 8) return "";
  if (OUTCOME_CLAIM.test(phrase) || /\b(cure|breakthrough|miracle|promising)\b/i.test(phrase)) return "";
  return lowerFirst(phrase);
}

export function areaFromClass(value) {
  return String(value || "").replace(/\s*\[[^\]]+\]\s*$/g, "").replace(/\s+/g, " ").trim();
}

export function unescapeBasic(value) {
  return String(value || "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function decodeXml(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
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
    if (!rel || rel[1] === "alternate") return decodeXml(href[1]);
    if (!fallback) fallback = decodeXml(href[1]);
  }
  return fallback;
}

export function rssEntries(xml) {
  const text = String(xml || "");
  const chunks = [];
  for (const part of text.split(/<item\b[^>]*>/i).slice(1)) chunks.push(part.split(/<\/item>/i)[0]);
  for (const part of text.split(/<entry\b[^>]*>/i).slice(1)) chunks.push(part.split(/<\/entry>/i)[0]);
  return chunks.map((body) => ({
    title: decodeXml(tagText(body, "title")),
    link: decodeXml(tagText(body, "link")) || atomLink(body),
    date: decodeXml(tagText(body, "pubDate") || tagText(body, "updated") || tagText(body, "dc:date")),
    description: decodeXml(tagText(body, "description") || tagText(body, "summary") || tagText(body, "content")),
  })).filter((row) => row.title);
}

export function isoFromRfc822(value) {
  const parsed = Date.parse(String(value || ""));
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toISOString().slice(0, 10);
}

export function preferHttps(url) {
  return String(url || "").replace(/^http:\/\/((?:www\.)?(?:fda\.gov|nih\.gov|sec\.gov|ncbi\.nlm\.nih\.gov|reporter\.nih\.gov))\b/i, "https://$1");
}

export function pressProduct(description) {
  const text = String(description || "").replace(/\s+/g, " ").trim();
  const match = /\bapproved\s+([^.]{3,180})/i.exec(text);
  if (!match) return "";
  let phrase = match[1].split(/\b(?:to reduce|to help|for the treatment|for use|the first)\b/i)[0];
  phrase = phrase.split(",")[0].replace(/[.\s]+$/g, "").trim();
  if (phrase.length < 3 || phrase.length > 100) return "";
  if (OUTCOME_CLAIM.test(phrase) || /\b(cure|breakthrough|miracle|promising)\b/i.test(phrase)) return "";
  return phrase;
}

export function journalAllowed(name) {
  return JOURNAL_OK.has(String(name || "").trim().toLowerCase());
}

export const HEADLINE_WORD_TARGET = 12;
export const HEADLINE_WORD_MAX = 14;

export function wordCount(value) {
  return String(value || "").trim().split(/\s+/).filter(Boolean).length;
}

const HEADLINE_TRAILS = [
  /\s+in\s+(?:adult|adults|pediatric|paediatric|children|patients|people|women|men|healthy|certain|persons|individuals)\b[^:]*$/i,
  /\s+without\b[^:]*$/i,
  /\s+who\b[\s\S]*$/i,
  /\s+when\b[\s\S]*$/i,
  /\s+where\b[\s\S]*$/i,
  /\s+which\b[\s\S]*$/i,
  /\s+that\b[\s\S]*$/i,
  /\s+associated\b[\s\S]*$/i,
  /\s+related\b[\s\S]*$/i,
  /\s+following\b[\s\S]*$/i,
  /\s+using\b[\s\S]*$/i,
  /\s+via\b[\s\S]*$/i,
  /\s+among\b[\s\S]*$/i,
  /\s+during\b[\s\S]*$/i,
  /\s+after\b[\s\S]*$/i,
  /\s+before\b[\s\S]*$/i,
  /\s+across\b[\s\S]*$/i,
  /\s+between\b[\s\S]*$/i,
  /\s+through\b[\s\S]*$/i,
  /\s+from\b[\s\S]*$/i,
  /\s+of the\b[\s\S]*$/i,
  /\s+with\s+(?:overweight|obesity)\b[\s\S]*$/i,
];

const HEADLINE_LATE_TRAILS = [
  /\s+for\b[^:]*$/i,
  /\s+to\b[^:]*$/i,
];

function headlineCuts(text, { late = false } = {}) {
  const cuts = [];
  const add = (index, skip, minRight) => {
    const left = text.slice(0, index).replace(/[\s,:;—–-]+$/g, "").trim();
    const right = text.slice(index + skip).replace(/^[\s,:;—–-]+/g, "").trim();
    const n = wordCount(left);
    if (left && right && wordCount(right) >= minRight && n >= 4 && n < wordCount(text)) cuts.push({ left, right, n });
  };
  for (const match of text.matchAll(/\s*[:;]\s+/g)) add(match.index, match[0].length, 5);
  for (const match of text.matchAll(/\s+[–—]\s+/g)) add(match.index, match[0].length, 5);
  for (const match of text.matchAll(/\s+-\s+/g)) add(match.index, match[0].length, 5);
  for (const match of text.matchAll(/,\s+/g)) add(match.index, match[0].length, 1);
  for (const pattern of HEADLINE_TRAILS) {
    const match = pattern.exec(text);
    if (match) add(match.index, 0, 1);
  }
  if (late) {
    for (const pattern of HEADLINE_LATE_TRAILS) {
      const match = pattern.exec(text);
      if (match) add(match.index, 0, 1);
    }
  }
  return cuts;
}

export function compactIndication(phrase, maxWords = 6) {
  const original = String(phrase || "").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
  let text = original;
  const lead = /^(?:the\s+)?treatment\s+of\s+(?:(?:adults|adult|patients|children|people)\s+with\s+)?/i.exec(text);
  if (lead && lead[0].length < text.length) text = text.slice(lead[0].length).trim();
  const cut = shortenHeadline(text, maxWords, maxWords);
  const changed = cut.headline.toLowerCase() !== original.toLowerCase();
  return { core: cut.headline, extra: changed ? original : "" };
}

export function shortenPaperHeadline(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
  if (wordCount(text) <= HEADLINE_WORD_MAX) return { headline: text, extra: "" };
  const cuts = [];
  const add = (index, skip) => {
    const left = text.slice(0, index).replace(/[\s,:;—–-]+$/g, "").trim();
    const right = text.slice(index + skip).replace(/^[\s,:;—–-]+/g, "").trim();
    const n = wordCount(left);
    if (left && right && n >= 6 && n <= HEADLINE_WORD_MAX) cuts.push({ left, right, n });
  };
  for (const match of text.matchAll(/\s*[:;]\s+/g)) add(match.index, match[0].length);
  for (const match of text.matchAll(/\s+[–—]\s+/g)) add(match.index, match[0].length);
  for (const match of text.matchAll(/,\s+/g)) add(match.index, match[0].length);
  for (const pattern of [/\s+of\b/gi, /\s+for\b/gi, /\s+from\b/gi, /\s+to\b/gi, /\s+with\b/gi, /\s+in\b/gi, /\s+after\b/gi, /\s+using\b/gi, /\s+via\b/gi]) {
    for (const match of text.matchAll(pattern)) add(match.index, 0);
  }
  if (cuts.length) {
    cuts.sort((a, b) => b.n - a.n);
    return { headline: cuts[0].left, extra: cuts[0].right };
  }
  const words = text.split(/\s+/);
  const dangling = new Set(["a", "an", "the", "of", "and", "or", "for", "to", "in", "with", "on", "by", "from", "as"]);
  let keep = Math.min(HEADLINE_WORD_MAX, words.length);
  while (keep > 6 && dangling.has(words[keep - 1].toLowerCase().replace(/[^a-z]/g, ""))) keep -= 1;
  return { headline: words.slice(0, keep).join(" "), extra: words.slice(keep).join(" ") };
}

export function shortenHeadline(value, target = HEADLINE_WORD_TARGET, hardMax = HEADLINE_WORD_MAX) {
  let text = String(value || "").replace(/\s+/g, " ").trim();
  const removed = [];
  const peel = (limit, late) => {
    const choices = headlineCuts(text, { late }).filter((cut) => cut.n <= limit);
    if (!choices.length) return false;
    choices.sort((a, b) => b.n - a.n);
    text = choices[0].left;
    removed.unshift(choices[0].right);
    return true;
  };
  let guard = 0;
  while (wordCount(text) > target && guard < 6) {
    if (!peel(target, false)) break;
    guard += 1;
  }
  while (wordCount(text) > hardMax && guard < 10) {
    if (!peel(hardMax, true)) break;
    guard += 1;
  }
  if (wordCount(text) > hardMax) {
    const words = text.split(/\s+/);
    const dangling = new Set(["a", "an", "the", "of", "and", "or", "for", "to", "in", "with", "on", "by", "from", "as"]);
    let keep = hardMax;
    while (keep > 4 && dangling.has(words[keep - 1].toLowerCase().replace(/[^a-z]/g, ""))) keep -= 1;
    const left = words.slice(0, keep).join(" ");
    const right = words.slice(keep).join(" ");
    if (right) removed.unshift(right);
    text = left;
  }
  return {
    headline: text.replace(/[\s,:;—–-]+$/g, "").trim(),
    extra: removed.join(" ").replace(/\s+/g, " ").trim(),
  };
}

function firstSentence(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  const match = /^(.+?\.)(?:\s+|$)/.exec(text);
  return match ? match[1] : text;
}

export function makeItem(fields) {
  let raw = stripVenue(fields.headline);
  raw = raw.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (iso) => humanDate(iso) || iso);
  raw = sentenceCase(raw);
  const shortened = fields.source_type === "paper"
    ? shortenPaperHeadline(raw)
    : (fields.source_type === "trial" || fields.source_type === "news" || fields.source_type === "regulator" || wordCount(raw) <= HEADLINE_WORD_MAX)
      ? { headline: raw, extra: "" }
      : shortenHeadline(raw);
  const fragment = /^(in|for|to|with|of|from|through|by|on|at|into|via)\b/i.test(shortened.extra || "");
  if (danglingEnd(shortened.headline) || (fragment && wordCount(raw) <= HEADLINE_WORD_MAX)) {
    shortened.headline = raw;
    shortened.extra = "";
  } else if (fragment) {
    shortened.extra = "";
  }
  if (wordCount(shortened.headline) > HEADLINE_WORD_MAX) {
    const words = shortened.headline.split(/\s+/);
    let keep = HEADLINE_WORD_MAX;
    while (keep > 6 && danglingEnd(words.slice(0, keep).join(" "))) keep -= 1;
    shortened.headline = words.slice(0, keep).join(" ");
    shortened.extra = "";
  }
  shortened.headline = sentenceCase(shortened.headline);
  const blurbSource = fields.blurb || "";
  const headline = clip(shortened.headline, 220).replace(/\.{2,}/g, ".");
  const blurb = clip(blurbSource, 420).replace(/\.{2,}/g, ".");
  if (!headline.trim() || !blurb.trim()) return null;
  assertFactual(headline, fields.id);
  assertFactual(blurb, fields.id);
  const source_url = httpUrl(fields.source_url);
  if (!source_url || !/^\d{4}-\d{2}-\d{2}$/.test(fields.published_at)) return null;
  return {
    id: fields.id,
    headline,
    blurb,
    source_url,
    source_type: fields.source_type,
    source_name: fields.source_name,
    published_at: fields.published_at,
    scout_source: fields.scout_source,
    rule: fields.rule,
    adjustments: fields.adjustments || [],
    dedupe_key: fields.dedupe_key || fields.id,
    ...(fields.image_entity ? { image_entity: fields.image_entity } : {}),
  };
}

export function safeItems(rows) {
  const out = [];
  for (const row of rows) {
    try {
      const made = makeItem(row);
      if (made) out.push(made);
    } catch {
      /* A generated line failed the factual check. Drop it rather than rewrite it. */
    }
  }
  return out;
}

function kindOf(rule, id) {
  const list = FDA_KINDS[rule] || ["approval"];
  return list[hashId(`${id}:kind`) % list.length];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const CONDITION_RULES = [
  [/head and neck squamous cell carcinoma/i, "head and neck cancer"],
  [/non[-\s]?squamous non[-\s]?small cell lung cancer/i, "a common form of lung cancer"],
  [/non[-\s]?small cell lung cancer|\bnsclc\b/i, "a common form of lung cancer"],
  [/hypertension/i, "high blood pressure"],
  [/chronic hepatitis b\b/i, "chronic hepatitis B"],
  [/alzheimer(?:'s)? disease/i, "Alzheimer's disease"],
  [/type 2 diabetes(?: mellitus)?/i, "type 2 diabetes"],
];

export function humanDate(iso) {
  const text = String(iso || "").trim();
  const full = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (full) {
    const month = MONTHS[Number(full[2]) - 1];
    const day = Number(full[3]);
    if (!month || day < 1 || day > 31) return "";
    return `${month} ${day}`;
  }
  const monthOnly = /^(\d{4})-(\d{2})$/.exec(text);
  if (!monthOnly) return "";
  const month = MONTH_NAMES[Number(monthOnly[2]) - 1];
  if (!month) return "";
  return `in ${month} ${monthOnly[1]}`;
}

export function sentenceCase(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function stripVenue(value) {
  return String(value || "").replace(/^(?:jama|int j oncol|cytotechnology|biorxiv|medrxiv|nature medicine|nature biotechnology|nature|science|cell|the lancet|bmj|arxiv)\s*:\s+/i, "").trim();
}

export function danglingEnd(value) {
  return /\b(in|for|to|with|of|and|or|a|an|the|through|from|by|on|at|into|via|across|over|under|after|before|during)$/i.test(String(value || "").trim());
}

export function plainCondition(phrase) {
  let text = String(phrase || "").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
  text = text.replace(/^(?:the\s+)?treatment of\s+/i, "");
  text = text.replace(/^(?:adults|adult patients|patients|children|people)\s+with\s+/i, "");
  const adults = /\bin adults\b/i.test(text);
  for (const [pattern, plain] of CONDITION_RULES) {
    if (pattern.test(text)) return adults && !/in adults/i.test(plain) ? `${plain} in adults` : plain;
  }
  text = text.replace(/\s+in adult patients\b[\s\S]*$/i, "").replace(/\s+without\b[\s\S]*$/i, "").trim();
  if (wordCount(text) > 8) {
    const cut = text.split(/,|:/)[0].trim();
    text = wordCount(cut) >= 2 && wordCount(cut) <= 8 ? cut : text.split(/\s+/).slice(0, 6).join(" ");
  }
  return text;
}

export function sponsorShort(name) {
  let text = String(name || "").replace(/\s+/g, " ").trim();
  text = text.replace(/\b(l\.?l\.?c\.?|inc\.?|incorporated|ltd\.?|limited|gmbh|a\.?g\.?|a\.?b\.?|s\.?a\.?|n\.?v\.?|p\.?l\.?c\.?|b\.?v\.?|corp\.?|corporation|company|co\.?)\b/gi, " ");
  text = text.replace(/\b(healthcare|health care|pharmaceuticals|pharmaceutical|pharma|laboratories|labs|llc)\b/gi, " ");
  text = text.replace(/[^A-Za-z0-9&.\- ]/g, " ").replace(/\.(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  const words = text.split(" ").filter(Boolean).slice(0, 2);
  return words.join(" ");
}

export function possessive(name) {
  const short = sponsorShort(name);
  if (!short) return "";
  return /s$/i.test(short) ? `${short}'` : `${short}'s`;
}

export function offTopicText(value) {
  return /\b(estimands?|tale of two|microsoft outage|services during|new blog for science|cuda at 20|scientific computing|supercomput|slurm|mlperf|photonics|quantum computing|evidence gaps|public involvement)\b/i.test(String(value || ""));
}

export function blurbStartsMetadata(value) {
  return /^(accession|cik\b|authors listed|card fields|europe pmc|item dated|section headings include|indexed as)\b/i.test(String(value || "").trim());
}

function fitLead(options) {
  const ready = options.map((line) => sentenceCase(line)).filter((line) => line && wordCount(line) <= HEADLINE_WORD_MAX && !danglingEnd(line) && !/^[a-z]/.test(line));
  return ready[0] || sentenceCase(options[options.length - 1] || "");
}

function dropParenthetical(line) {
  return sentenceCase(String(line || "").replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").trim());
}

function leadFits(line, blurb) {
  return Boolean(line)
    && wordCount(line) <= HEADLINE_WORD_MAX
    && !danglingEnd(line)
    && !/^[a-z]/.test(line)
    && !echoesHeadline(line, blurb);
}

// fitLead only counts whitespace words, so a parenthetical proper name can stay
// under 14 words and still repeat six tokens that the blurb already states.
// Offer the same line with that clause removed before falling through.
function fitPurpleLead(options, blurb) {
  const originals = options.map((option) => sentenceCase(String(option || "").replace(/\s+/g, " ").trim())).filter(Boolean);
  const candidates = [];
  for (const line of originals) {
    candidates.push(line);
    const bare = dropParenthetical(line);
    if (bare && bare.toLowerCase() !== line.toLowerCase()) candidates.push(bare);
  }
  return candidates.find((line) => leadFits(line, blurb)) || originals[originals.length - 1] || "";
}

function approvalClassPhrase(facts) {
  const given = String(facts.classPhrase || "").trim();
  if (given) return given;
  const fromSource = summarizeClass({
    epc: facts.epc || facts.area || "",
    moa: facts.moa || "",
    mechanism: facts.mechanism || "",
    usage: facts.indication || "",
  });
  if (fromSource && !/new molecular entity/i.test(fromSource)) return fromSource;
  return "";
}

function shortIndication(phrase) {
  const text = String(phrase || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (wordCount(text) <= 6) return text;
  const gist = /\badvanced gastrointestinal stromal tumors(?:\s*\(GIST\))?/i.exec(text);
  if (gist && /\badults\b/i.test(text)) return "adults with advanced GIST";
  const cut = text.split(/\s+/).slice(0, 6).join(" ");
  return danglingEnd(cut) ? text.split(/\s+/).slice(0, 5).join(" ") : cut;
}

export function fdaApprovalCopy(id, facts) {
  const inn = String(facts.ingredient || "").toLowerCase();
  const who = facts.brand ? (inn ? `${facts.brand} (${inn})` : facts.brand) : (inn || "");
  const owner = possessive(String(facts.sponsor || "").split(/\s+/)[0]);
  const named = owner && facts.brand ? `${owner} ${who}` : who;
  const focus = facts.indication ? summarizeApprovalUse(facts.indication) : "";
  const combo = facts.combo || combinationPartner(facts.indication);
  const klass = approvalClassPhrase(facts);
  const classBit = klass ? `, ${klass}` : "";
  const when = facts.published ? humanDate(facts.published) : "";
  const product = facts.brand || who;
  const stamp = [facts.sponsor, facts.app ? `application ${facts.app}` : "", facts.published ? `approved ${facts.published}` : ""].filter(Boolean).join(", ");
  if (!focus) {
    const blurb = sentences("Indication not yet published", stamp || (when ? `approved ${when}` : ""));
    const templates = named
      ? [
        () => ({ headline: fitLead([`FDA approves ${named}`, `FDA approves ${product || named}`]), blurb }),
        () => ({ headline: fitLead([`${product || named} receives FDA approval`, `FDA approves ${product || named}`]), blurb }),
        () => ({ headline: fitLead([`FDA lists an approval for ${product || named}`, `FDA approves ${product || named}`]), blurb }),
      ]
      : [
        () => ({ headline: "FDA approves a new medicine with no brand listed", blurb }),
        () => ({ headline: "New FDA approval has no brand name yet", blurb }),
        () => ({ headline: "FDA posts an approval before the brand name", blurb }),
      ];
    const made = compose(id, templates);
    return made ? { ...made, deferTop: true } : null;
  }
  const headlineFocus = shortIndication(focus);
  const use = combo ? `${focus}, with ${combo}` : focus;
  const second = facts.secondIndication ? `Also labeled for ${facts.secondIndication}` : "";
  const blurbs = [
    sentences(`Approved ${when || facts.published || "on the FDA record"} for ${use}`, stamp),
    sentences(stamp, second || `Labeled for ${use}`),
    sentences(`The FDA record is for ${use}`, stamp),
  ];
  // A truncated indication in the headline is still the start of the label
  // sentence. Repeating those six words fails the published-headline check,
  // so the blurb keeps the application stamp when that happens.
  const blurbFor = (headline, preferred) => {
    if (!echoesHeadline(headline, preferred)) return preferred;
    const spare = sentences(stamp || (when ? `Approved ${when}` : "FDA approval record"));
    return spare && !echoesHeadline(headline, spare) ? spare : preferred;
  };
  const templates = [
    () => {
      const headline = fitLead([`FDA approves ${named}${classBit} for ${headlineFocus}`, `FDA approves ${product}${classBit} for ${headlineFocus}`, `FDA approves ${product} for ${headlineFocus}`]);
      return { headline, blurb: blurbFor(headline, blurbs[0]) };
    },
    () => {
      const headline = fitLead([`${named} wins FDA approval${classBit} for ${headlineFocus}`, `FDA approves ${product}${classBit} for ${headlineFocus}`, `FDA approves ${product} for ${headlineFocus}`]);
      return { headline, blurb: blurbFor(headline, blurbs[1]) };
    },
    () => {
      const headline = fitLead([`FDA approves ${who || product}${classBit} for ${headlineFocus}`, `FDA approves ${product} for ${headlineFocus}`]);
      return { headline, blurb: blurbFor(headline, blurbs[2]) };
    },
  ];
  return compose(id, templates);
}

function summarizeApprovalUse(raw) {
  return summarizeIndication(raw) || "";
}

export function crlCopy(id, facts) {
  const company = facts.company || "the sponsor";
  const owner = possessive(facts.company);
  const product = facts.product || "";
  const topics = facts.topics || [];
  const topicText = topics.length ? topics.join(" and ") : "";
  const why = topicText
    ? `A complete response letter means the application was not approved as submitted, and the headings name ${topicText}`
    : "A complete response letter means the application was not approved as submitted";
  const tail = [facts.apps ? `Application ${facts.apps}` : "", facts.published ? `letter date ${humanDate(facts.published)}` : ""].filter(Boolean).join(", ");
  const blurb = sentences(why, tail);
  const named = product ? `${owner || company} ${product}` : "";
  const templates = [
    () => ({ headline: fitLead([product ? `FDA rejects ${named} application${topicText ? `, citing ${topicText} issues` : ""}` : `FDA sends ${company} a complete response letter`, `FDA sends ${company} a complete response letter`]), blurb }),
    () => ({ headline: fitLead([`FDA sends ${company} a complete response letter`]), blurb }),
    () => ({ headline: fitLead([`${company} receives an FDA complete response letter`, `FDA sends ${company} a complete response letter`]), blurb }),
  ];
  return compose(id, templates);
}

export function orangeCopy(id, facts) {
  const who = facts.who;
  const codeLine = `Last unexpired listing is ${facts.kind} ${facts.code}`.trim();
  const caveat = facts.kind === "patent" ? "Listed patents are not verified by FDA" : "Exclusivity date is the Orange Book listing";
  const applicant = facts.applicant ? `Applicant listed as ${facts.applicant}` : "";
  const templates = [
    () => ({ headline: `${who} (NDA ${facts.applNo}): Orange Book last listed protection ${facts.date}`, blurb: sentences(applicant, codeLine) }),
    () => ({ headline: `Orange Book last listed protection for ${who} is ${facts.date}`, blurb: sentences(codeLine, caveat) }),
    () => ({ headline: `${who}: Orange Book protection date ${facts.date}`, blurb: sentences(`NDA ${facts.applNo}`, applicant || codeLine) }),
  ];
  return compose(id, templates);
}

export function purpleCopy(id, facts) {
  const who = facts.who;
  const applicant = facts.applicant ? facts.applicant : "";
  const license = facts.license ? `License type ${facts.license}` : "";
  const tail = [facts.bla ? `BLA ${facts.bla}` : "", facts.published ? `date ${humanDate(facts.published) || facts.published}` : "", applicant].filter(Boolean).join(", ");
  const templates = [];
  if (facts.event === "revoked") {
    const blurb = sentences(`The Purple Book lists ${who} licensure as ${facts.licensure}`, tail || license);
    templates.push(() => ({ headline: fitPurpleLead([`FDA lists ${who} licensure as ${facts.licensure}`, `${who} licensure listed as ${facts.licensure}`], blurb), blurb }));
    templates.push(() => ({ headline: fitPurpleLead([`${who}: Purple Book licensure is ${facts.licensure}`], blurb), blurb }));
    templates.push(() => ({ headline: fitPurpleLead([`Purple Book change for ${who}: ${facts.licensure}`], blurb), blurb }));
  } else if (facts.event === "interchangeable") {
    const ref = facts.ref ? ` with ${facts.ref}` : "";
    const blurb = sentences(`The Purple Book lists ${who} as interchangeable${ref}`, tail || license);
    templates.push(() => ({ headline: fitPurpleLead([`FDA lists ${who} as interchangeable${ref}`, facts.ref ? `${who} interchangeable with ${facts.ref}` : `${who} listed as interchangeable`], blurb), blurb }));
    templates.push(() => ({ headline: fitPurpleLead([facts.ref ? `${who} interchangeable with ${facts.ref} in the Purple Book` : `${who} listed as interchangeable in the Purple Book`], blurb), blurb }));
    templates.push(() => ({ headline: fitPurpleLead([`Purple Book: ${who} is interchangeable${ref}`], blurb), blurb }));
  } else {
    const substance = facts.substance && facts.substance.toLowerCase() !== who.toLowerCase() ? ` (${facts.substance})` : "";
    const blurb = sentences(`The Purple Book records a new biologics license for ${who}${substance}`, tail || license);
    templates.push(() => ({ headline: fitPurpleLead([`Purple Book lists a new license for ${who}`, `Purple Book adds ${who}`], blurb), blurb }));
    templates.push(() => ({ headline: fitPurpleLead([`${who}${substance} gets a Purple Book license`, `Purple Book adds ${who}`], blurb), blurb }));
    templates.push(() => ({ headline: fitPurpleLead([`Purple Book adds ${who}${substance}`], blurb), blurb }));
  }
  return compose(id, templates);
}

function shortCommittee(name) {
  const text = String(name || "").replace(/\s+/g, " ").trim();
  const cut = text.replace(/\s+of the\b[\s\S]*$/i, "").trim();
  return cut || text;
}

export function adcomCopy(id, facts) {
  const committee = shortCommittee(facts.committee);
  const full = facts.committee && facts.committee !== committee ? facts.committee : "";
  const when = facts.kind === "cancel" ? "" : facts.meeting;
  const lead = {
    meeting: `FDA advisory meeting ${facts.meeting}: ${committee}`,
    postpone: `FDA advisory meeting postponed to ${facts.meeting}: ${committee}`,
    cancel: `FDA advisory meeting cancelled: ${committee}`,
    amendment: `FDA advisory meeting amended for ${facts.meeting}: ${committee}`,
  }[facts.kind];
  const alt = {
    meeting: `${committee}: FDA advisory meeting ${facts.meeting}`,
    postpone: `${committee} postponed to ${facts.meeting}`,
    cancel: `${committee} meeting cancelled`,
    amendment: `${committee} notice amended ${facts.meeting}`,
  }[facts.kind];
  const detail = facts.rest ? clip(facts.rest, 180).replace(/[.\s]+$/g, "") : "";
  const templates = [
    () => ({ headline: lead, blurb: sentences(full || detail, `Federal Register publication date ${facts.published}`) }),
    () => ({ headline: alt, blurb: sentences(`Federal Register publication date ${facts.published}`, full || detail || "FDA advisory committee meeting notice") }),
    () => ({ headline: when ? `${facts.meeting}: ${committee}` : `${committee} advisory committee notice`, blurb: sentences(full || detail, `Federal Register publication date ${facts.published}`) }),
  ];
  return compose(id, templates);
}

export function emaCopy(id, facts) {
  const brand = unescapeBasic(facts.name);
  const inn = unescapeBasic(facts.inn || "");
  const name = inn ? `${inn} (${brand})` : brand;
  const event = facts.event;
  const fullIndication = facts.indication ? unescapeBasic(facts.indication).replace(/\.+$/, "") : "";
  const focus = fullIndication ? plainCondition(fullIndication) : "";
  const owner = possessive(unescapeBasic(facts.holder || ""));
  const named = owner && brand ? `${owner} ${brand}` : name;
  const nsclc = /non-?small|nsclc/i.test(fullIndication) ? " NSCLC means non-small cell lung cancer" : "";
  const why = fullIndication
    ? `The European record covers ${lowerFirst(fullIndication)}.${nsclc}`
    : `This is an EMA ${String(event || "update").toLowerCase()}`;
  const holder = facts.holder ? `Applicant ${unescapeBasic(facts.holder)}` : "";
  const tail = [holder, facts.productNumber ? `product number ${facts.productNumber}` : ""].filter(Boolean).join(", ");
  const blurbFor = (headline) => {
    const full = sentences(why, tail);
    if (!echoesHeadline(headline, full)) return full;
    // A long indication already sits in the headline. Repeating six of those words fails the page check.
    const spare = sentences(tail || `This is an EMA ${String(event || "update").toLowerCase()}`);
    return echoesHeadline(headline, spare) ? sentences(`EMA record ${facts.productNumber || brand}`) : spare;
  };
  const line = (options) => () => {
    const headline = fitLead(options);
    return { headline, blurb: blurbFor(headline) };
  };
  const templates = [];
  const positive = facts.rule === "ema-opinion" || facts.rule === "ema-authorisation";
  if (positive && focus) {
    templates.push(line([`Europe backs ${named} for ${focus}`, `EU recommends ${name} for ${focus}`, `Europe recommends ${brand} for ${focus}`]));
    templates.push(line([`EU recommends ${name} for ${focus}`, `Europe backs ${brand} for ${focus}`]));
    templates.push(line([`Europe recommends ${named} for ${focus}`, `Europe backs ${brand} for ${focus}`]));
  } else {
    templates.push(line([`${event} for ${brand}`, `${brand}: ${event}`]));
    templates.push(line([`${brand}: ${event}`]));
    templates.push(line([facts.rule === "ema-lapse" ? `EMA lists a status change for ${brand}` : `${event} for ${brand}`]));
  }
  return compose(id, templates);
}

export function healthCanadaCopy(id, facts) {
  const who = joinName(facts.brand, facts.ingredient) || `NOC ${facts.notice}`;
  const area = facts.therapeuticClass ? `, ${facts.therapeuticClass}` : "";
  const maker = facts.manufacturer ? `Manufacturer listed as ${facts.manufacturer}` : "";
  const notice = `Notice ${facts.notice}, date ${facts.published}`;
  const reason = facts.reason ? `Submission reason listed as ${facts.reason}` : "";
  const licence = "Source: Health Canada Notice of Compliance Database, Open Government Licence – Canada";
  const templates = facts.therapeuticClass
    ? [
      () => ({ headline: `${who} (${facts.therapeuticClass}): Health Canada ${facts.kind}`, blurb: sentences(maker, reason || notice) }),
      () => ({ headline: `Health Canada notice of compliance: ${who} for ${facts.therapeuticClass}`, blurb: sentences(notice, maker || licence) }),
      () => ({ headline: `${who}, ${facts.therapeuticClass}`, blurb: sentences(`${facts.kind}, notice ${facts.notice}`, maker || licence) }),
    ]
    : [
      () => ({ headline: `Health Canada notice of compliance: ${who} (${facts.kind}${area})`, blurb: sentences(maker, reason || notice) }),
      () => ({ headline: `${who}: Health Canada ${facts.kind}`, blurb: sentences(notice, reason || licence) }),
      () => ({ headline: `${who} receives a Health Canada notice of compliance`, blurb: sentences(`${facts.kind}, notice ${facts.notice}`, maker || licence) }),
    ];
  return compose(id, templates);
}

export function paperCopy(id, facts) {
  const title = sentenceCase(stripVenue(facts.title));
  const journal = facts.journal || "";
  const finding = condenseFact(facts.pageDescription, title) || condenseFact(facts.abstract, title);
  const venue = journal || (facts.preprint ? "" : "Europe PMC");
  const where = facts.preprint
    ? `Posted on ${facts.venue || "the preprint server"}. Preprint, not peer-reviewed`
    : `Published${facts.date ? ` ${facts.date}` : ""}${venue ? ` in ${venue}` : ""}${facts.recordId ? ` (${facts.recordId})` : ""}`;
  const blurb = finding
    ? sentences(finding, facts.preprint ? "Preprint, not peer-reviewed" : (journal ? `Published in ${journal}` : ""))
    : sentences(where);
  const templates = [
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
  ];
  return compose(id, templates) || { headline: title, blurb };
}

function drugToken(title) {
  const tokens = String(title || "").match(/\b\d*[A-Za-z][A-Za-z0-9-]*\b/g) || [];
  const codedSkip = new Set(["ii", "iii", "iv"]);
  const coded = tokens.find((token) => token.length >= 3 && !codedSkip.has(token.toLowerCase()) && (/\d/.test(token) || /[a-z][A-Z]|[A-Z]{3}/.test(token)));
  if (coded) return coded;
  const skip = new Set(["study", "phase", "evaluate", "safety", "efficacy", "program", "combined", "investigational", "healthy", "clinical", "adult", "patients", "treatment", "associated", "response", "immune", "compare", "learn", "about"]);
  return tokens.find((token) => token.length >= 3 && !skip.has(token.toLowerCase()) && token[0] === token[0].toUpperCase()) || "";
}

function testedClaim(title, drug, focus) {
  const text = String(title || "").replace(/\s+/g, " ").trim();
  const compare = /compar(?:e|ing)(?: the safety and efficacy of)? (.+?) and (.+?) in (.+?)(?:\.|$)/i.exec(text);
  if (compare) return softenPhrase(`${compare[1].trim()} with ${compare[2].trim()} in ${compare[3].replace(/\(.*/, "").trim()}`);
  const evaluate = /evaluat(?:e|ing) (.+?) as (?:a )?treatment for (.+?)(?:\(|$)/i.exec(text);
  if (evaluate) return softenPhrase(`${evaluate[1].trim()} for ${evaluate[2].replace(/\(.*/, "").trim()}`);
  const safety = /safety of (?:an? )?(.+?), when given to (.+?)(?:\.|$)/i.exec(text);
  if (safety) return softenPhrase(`${safety[1].trim()} in ${safety[2].trim()}`);
  if (drug && focus && drug.toLowerCase() !== focus.toLowerCase()) return softenPhrase(`${drug} in ${focus}`);
  const stripped = text
    .replace(/^(?:a |an )?(?:phase (?:[0-9iv]+|iii|ii) )?(?:clinical )?(?:study|trial) (?:to |on |of |for )?/i, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return softenPhrase(clipWords(stripped || focus || drug || "the listed intervention", 14));
}

function softenPhrase(value) {
  const small = new Set(["a", "an", "the", "of", "in", "on", "for", "and", "or", "with", "to", "from", "by", "as", "at"]);
  return String(value || "").replace(/\b[A-Za-z][A-Za-z'-]*\b/g, (word) => {
    if (word === "Alzheimer" || /[A-Z].*[A-Z]|\d/.test(word)) return word;
    if (word.length <= 2 && !small.has(word.toLowerCase())) return word;
    return word.toLowerCase();
  });
}

function layCondition(value) {
  return plainCondition(value).replace(/\b[A-Z][a-z]+(?:'[a-z]+)?\b/g, (word) => (/^Alzheimer/.test(word) ? word : word.toLowerCase()));
}

export function trialCopy(id, facts) {
  const phase = facts.phase3 ? "Phase 3" : "Phase 2";
  const title = facts.title || "";
  let focus = "";
  if (/alzheimer/i.test(`${facts.condition || ""} ${title}`) && /psychosis/i.test(title)) focus = "Alzheimer's psychosis";
  else if (facts.condition && !/\d/.test(facts.condition)) focus = layCondition(facts.condition);
  else {
    const fromTitle = title.match(/\bwith ([A-Za-z][^.]{2,40})/i);
    focus = fromTitle ? layCondition(fromTitle[1].split(/,| in | for /i)[0]) : (facts.condition ? layCondition(facts.condition) : "");
  }
  const when = humanDate(facts.date);
  const completion = when ? `reaches primary completion ${when}` : "";
  const dated = (line) => (completion ? `${line} ${completion}` : line);
  const drug = drugToken(title);
  const same = drug && focus && drug.toLowerCase() === focus.toLowerCase();
  const study = same
    ? (/vaccine/i.test(title) ? `${phase} ${focus} vaccine study` : `${phase} ${focus} study`)
    : drug && focus ? `${phase} ${drug} study in ${focus}` : focus ? `${phase} study in ${focus}` : drug ? `${phase} ${drug} study` : `${phase} study`;
  const sponsor = sponsorShort(facts.sponsor) || "The listed sponsor";
  const what = testedClaim(title, drug, focus);
  const blurbFor = (headline) => {
    const line = `${sponsor} is testing ${what}`;
    const safe = echoesHeadline(headline, line) ? `${sponsor} is the sponsor of this ${phase.toLowerCase()} study` : line;
    return sentences(safe);
  };
  const options = [
    dated(study),
    drug && !same ? dated(`${phase} ${drug} study`) : "",
    drug ? dated(`${phase} ${drug}`) : "",
    completion ? dated(`${phase} study`) : "",
  ].filter(Boolean);
  const withIts = options.map((line) => line.replace("reaches primary completion", "reaches its primary completion"));
  const templates = [
    () => {
      const headline = fitLead(options);
      return { headline, blurb: blurbFor(headline) };
    },
    () => {
      const headline = fitLead(withIts);
      return { headline, blurb: blurbFor(headline) };
    },
    () => {
      const headline = fitLead(options);
      return { headline, blurb: blurbFor(headline) };
    },
  ];
  return compose(id, templates);
}

export function pressLead(title) {
  const clean = sentenceCase(String(title || "").replace(/\s+/g, " ").trim());
  if (wordCount(clean) <= HEADLINE_WORD_MAX && !danglingEnd(clean)) return clean;
  const accel = /accelerated approval/i.test(clean);
  const condition = /head and neck/i.test(clean) ? "head and neck cancer"
    : /stroke/i.test(clean) ? "stroke"
    : (clean.match(/\bfor (?:the )?(?:treatment of )?([A-Za-z][^.]{3,40})/) || [])[1];
  const focus = condition ? plainCondition(condition) : "";
  if (/factor x[li1]a/i.test(clean) && /stroke/i.test(clean)) return "FDA approves a first Factor XIa inhibitor to prevent stroke";
  if (accel && focus) return fitLead([`FDA grants accelerated approval to new ${focus} treatment`, `FDA grants accelerated approval for ${focus}`]);
  if (focus) return fitLead([`FDA approves a new treatment for ${focus}`, `FDA approves a new ${focus} treatment`]);
  const clause = clean.split(/[:;]/)[0].trim();
  if (wordCount(clause) >= 4 && wordCount(clause) <= HEADLINE_WORD_MAX && !danglingEnd(clause)) return clause;
  const words = clean.split(/\s+/);
  let keep = Math.min(HEADLINE_WORD_MAX, words.length);
  while (keep > 4 && danglingEnd(words.slice(0, keep).join(" "))) keep -= 1;
  return sentenceCase(words.slice(0, keep).join(" "));
}

export function pressCopy(id, facts) {
  const headline = pressLead(facts.title);
  const fromFeed = condenseFact(facts.description, headline);
  const why = fromFeed || (facts.product ? `The announcement names ${facts.product}` : "The agency posted this announcement");
  const blurb = sentences(why);
  const templates = [
    () => ({ headline, blurb }),
    () => ({ headline, blurb }),
    () => ({ headline, blurb }),
  ];
  return compose(id, templates);
}

const ITEM_NAMES = {
  "1.01": "a material definitive agreement",
  "1.02": "termination of a material agreement",
  "2.01": "an acquisition or disposition",
  "2.02": "results of operations",
  "5.02": "a director or officer change",
  "5.03": "bylaw or charter amendments",
  "7.01": "a Regulation FD disclosure",
  "8.01": "other events",
  "9.01": "financial statements and exhibits",
};

export function grantCopy(id, facts) {
  const title = sentenceCase(stripVenue(facts.title));
  const org = facts.org || "The listed organization";
  const why = `${org} received${facts.amount ? ` ${facts.amount} in` : ""} NIH funding${facts.activity ? ` (${facts.activity})` : ""}`;
  const blurb = sentences(why, facts.published ? `Project start ${humanDate(facts.published)}` : "");
  const templates = [
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
  ];
  return compose(id, templates);
}

function usableSecTitle(value) {
  const text = sentenceCase(String(value || "").replace(/^(?:[•●▪∙]|[-*]\s)\s*/, "").replace(/\s+/g, " ").trim().replace(/\.+$/, ""));
  if (!text || wordCount(text) < 4) return "";
  if (factualViolation(text)) return "";
  if (/^(?:item\s+\d|form 8-k|united states|securities and exchange)/i.test(text)) return "";
  return text;
}

function clipSecLead(lead, avoid) {
  let text = String(lead || "")
    .replace(/^.*?20\d{2}(?:\s*\([^)]*\))?\s*(?:--|—|–|-)\s*/, "")
    .replace(/^.*?\btoday announced\b/i, "The company announced")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = (text
    .replace(/\b(?:Inc|Corp|Ltd|Co|Dr|Mr|Ms|Mrs|U\.S\.A|U\.S|No)\./gi, (token) => token.replaceAll(".", "\u0000"))
    .split(/(?<=[.!?])\s+/)[0] || text).replace(/\u0000/g, ".").replace(/[.!?]+$/, "").trim();
  let words = sentence.split(/\s+/).filter(Boolean);
  if (words.length > 25) words = words.slice(0, 25);
  while (words.length > 8 && (danglingEnd(words.join(" ")) || /['’]s$/i.test(words.at(-1) || ""))) words.pop();
  const clipped = words.join(" ").replace(/[,:;]\s*$/g, "");
  if (wordCount(clipped) < 6 || danglingEnd(clipped) || /^[\s(]/.test(clipped)) return "";
  if (avoid && echoesHeadline(avoid, clipped)) return "";
  if (factualViolation(clipped)) return "";
  return `${clipped.charAt(0).toUpperCase()}${clipped.slice(1)}.`;
}

function secHeadlineFromTitle(title) {
  const clean = usableSecTitle(title);
  if (!clean) return "";
  if (wordCount(clean) <= HEADLINE_WORD_MAX && !danglingEnd(clean)) return clean;
  const shortened = shortenHeadline(clean);
  if (shortened.headline && wordCount(shortened.headline) >= 4 && !danglingEnd(shortened.headline) && !factualViolation(shortened.headline)) {
    return sentenceCase(shortened.headline);
  }
  return "";
}

export function secCopy(id, facts) {
  const form = facts.amended ? "an amended 8-K" : "an 8-K";
  const codes = Array.isArray(facts.itemCodes) ? facts.itemCodes : [];
  const described = codes.map((code) => ITEM_NAMES[code]).filter(Boolean);
  const leadItem = described[0] || "";
  const extracted = secHeadlineFromTitle(facts.pressTitle);
  if (extracted) {
    const finding = clipSecLead(facts.pressLead || "", extracted);
    const filed = facts.date ? `Filed ${humanDate(facts.date)} on Form 8-K` : "Furnished on Form 8-K";
    const fallback = sentences(filed, facts.company ? `${facts.company} furnished the update` : "");
    let blurb = finding && !/^[\s(]/.test(finding) ? sentences(finding, filed) : fallback;
    if (!blurb || echoesHeadline(extracted, blurb) || factualViolation(blurb)) blurb = fallback;
    if (blurb && !echoesHeadline(extracted, blurb) && !factualViolation(blurb) && !factualViolation(extracted)) {
      const templates = [
        () => ({ headline: extracted, blurb }),
        () => ({ headline: extracted, blurb }),
        () => ({ headline: extracted, blurb }),
      ];
      const made = compose(id, templates);
      if (made) return made;
    }
  }
  const what = leadItem
    ? `${facts.company} discloses ${leadItem} in ${form}`
    : `${facts.company} files ${form}`;
  const why = leadItem
    ? `${facts.company} disclosed ${described.join(" and ")}`
    : (Array.isArray(facts.itemCodes) ? "The SEC submissions index did not list an item code for this filing" : "The filing is a current report on Form 8-K");
  const tail = facts.accession ? `Accession ${facts.accession}` : "";
  const blurb = sentences(why, tail);
  const templates = [
    () => ({ headline: fitLead([what, `${facts.company} files ${form}`]), blurb }),
    () => ({ headline: fitLead([what, `${facts.company} files ${form}`]), blurb }),
    () => ({ headline: fitLead([leadItem ? `${facts.company} reports ${leadItem}` : `${facts.company} files ${form}`, `${facts.company} files ${form}`]), blurb }),
  ];
  return compose(id, templates);
}

export function preprintCopy(id, facts) {
  const where = facts.server === "medrxiv" ? "medRxiv" : "bioRxiv";
  const title = sentenceCase(stripVenue(facts.title));
  const finding = condenseFact(facts.abstract, title);
  const blurb = finding
    ? sentences(finding, `Posted on ${where}. Preprint, not peer-reviewed`)
    : sentences(`Posted on ${where}. Preprint, not peer-reviewed`);
  const templates = [
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
  ];
  return compose(id, templates);
}

export function modelCopy(id, facts) {
  const title = sentenceCase(stripVenue(facts.title));
  const headline = fitLead([`${facts.org} releases ${title}`, title]);
  const fromCard = condenseFact(facts.summary, headline);
  const bits = [facts.license ? `${facts.license} license` : "", facts.base ? `base ${facts.base}` : "", facts.params ? facts.params : ""].filter(Boolean);
  const why = fromCard || `${facts.org} published a model card${bits.length ? ` listing ${bits.join(", ")}` : ""}`;
  const blurb = sentences(why, facts.disclaimer || "This is a model release, not an experimental finding");
  const templates = [
    () => ({ headline: fitLead([`${facts.org} releases ${title}`, title]), blurb }),
    () => ({ headline: title, blurb }),
    () => ({ headline: fitLead([`${title} model release from ${facts.org}`, title]), blurb }),
  ];
  return compose(id, templates);
}

export function arxivCopy(id, facts) {
  const title = sentenceCase(stripVenue(facts.title));
  const finding = condenseFact(facts.summary || facts.abstract, title);
  const blurb = finding
    ? sentences(finding, "Posted on arXiv. Preprint, not peer-reviewed")
    : sentences("Posted on arXiv. Preprint, not peer-reviewed");
  const templates = [
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
    () => ({ headline: title, blurb }),
  ];
  return compose(id, templates);
}

export function edgarIndexUrl(cik, filename) {
  const base = String(filename || "").split("/").pop().replace(/\.txt$/i, "");
  const nodash = base.replaceAll("-", "");
  const cikNum = String(Number(cik));
  if (!base || !nodash || !cikNum || cikNum === "NaN") return "";
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${nodash}/${base}-index.html`;
}

export function companyName(value) {
  const cleaned = String(value || "").replace(/\\[A-Za-z]{2}\\/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

export function paperRecords(results, options = {}) {
  const mode = options.mode || "phase3";
  const rows = [];
  for (const record of results || []) {
    const title = unescapeBasic(String(record.title || "").replace(/<[^>]+>/g, " "));
    const doiEarly = String(record.doi || "");
    const natureTrial = natureNewsTrial(doiEarly, title);
    if (!title || offTopicText(title)) continue;
    if (!natureTrial && OUTCOME_CLAIM.test(title)) continue;
    if (mode === "phase3") {
      if (!/\bphase\s*(3|iii)\b/i.test(title)) continue;
      if (!/\b(trial|study|randomi[sz]ed)\b/i.test(title)) continue;
    }
    const journal = String(record.journalTitle || record.journalInfo?.journal?.title || "").replace(/\s+/g, " ").trim();
    if (mode === "journal" && !journalAllowed(journal)) continue;
    if (mode === "ai" && !aiBiologyTitle(title) && !/\b(CRISPR|single-cell|genomic)\b/i.test(title)) continue;
    if (mode === "aging" && !agingImmunityTitle(title)) continue;
    const published = String(record.firstPublicationDate || "").slice(0, 10);
    if (options.from && (!published || published < options.from || (options.today && published > options.today))) continue;
    const doi = doiEarly;
    const source = String(record.source || "");
    const recordId = String(record.id || "");
    const url = /^10\.\d+\//.test(doi) ? `https://doi.org/${doi}` : (source && recordId ? `https://europepmc.org/article/${source}/${recordId}` : "");
    const scout = options.scout || "europepmc";
    const id = `${scout}:${source}:${recordId}`;
    const copy = paperCopy(id, {
      title,
      journal,
      date: /^\d{4}-\d{2}-\d{2}$/.test(published) ? published : "",
      label: options.label || "Europe PMC",
      recordId: `${source} ${recordId}`.trim(),
      authors: String(record.authorString || "").replace(/\s+/g, " ").trim(),
      abstract: String(record.abstractText || record.abstract || "").replace(/<[^>]+>/g, " "),
      pageDescription: natureTrial ? (options.pageDescriptions?.[doi] || "") : "",
    });
    if (!copy || !/^\d{4}-\d{2}-\d{2}$/.test(published)) continue;
    rows.push({
      id,
      headline: copy.headline,
      blurb: copy.blurb,
      source_url: url,
      source_type: "paper",
      source_name: options.sourceName || "Europe PMC",
      published_at: published,
      scout_source: scout,
      rule: options.rule || "paper-phase3",
      ...(natureTrial ? { adjustments: ["pivotal-readout"] } : {}),
      dedupe_key: `paper:${doi || recordId}`,
    });
  }
  return safeItems(rows);
}

export function personName(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const match = /^([^,]+),\s*(.+)$/.exec(text);
  const ordered = match ? `${match[2]} ${match[1]}` : text;
  if (ordered !== ordered.toUpperCase()) return ordered;
  return ordered.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}
