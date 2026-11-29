import fs from "node:fs";
import path from "node:path";

export const INDICATION_CACHE_SCHEMA = "biocat-indication-cache/1";
export const UNPUBLISHED_INDICATION = "Indication not yet published.";
export const LOOKUP_ORDER = [
  "openfda-label-application",
  "openfda-label-name",
  "fda-label-document",
  "sponsor-press",
];

const EFFICACY = /\b(hazard ratio|progression-free|overall survival|response rate|statistically significant|p-value|cure|breakthrough|miracle|promising|efficacy|effective)\b/i;

export function emptyIndicationCache() {
  return { schema: INDICATION_CACHE_SCHEMA, entries: {} };
}

export function loadIndicationCache(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!data || typeof data !== "object" || !data.entries || typeof data.entries !== "object") return emptyIndicationCache();
    return { schema: INDICATION_CACHE_SCHEMA, entries: data.entries };
  } catch {
    return emptyIndicationCache();
  }
}

export function saveIndicationCache(file, cache) {
  const body = {
    schema: INDICATION_CACHE_SCHEMA,
    entries: cache?.entries && typeof cache.entries === "object" ? cache.entries : {},
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
  return body;
}

export function applicationKey(value) {
  return String(value || "").replace(/\s+/g, "").toUpperCase();
}

export function summarizeIndication(raw) {
  let text = String(raw || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const kept = text.split(/(?<=[.])\s+/).filter((part) => part && !EFFICACY.test(part));
  if (!kept.length) return "";
  text = kept.join(" ");
  let phrase = "";
  const treatment = /\b(?:is )?indicated(?:\s+for|:)?\s+(?:the\s+)?treatment of\s+([^.]{8,240})/i.exec(text);
  if (treatment) phrase = treatment[1];
  if (!phrase) {
    const loose = /^(?:the\s+)?treatment of\s+([^.]{8,240})/i.exec(text);
    if (loose) phrase = loose[1];
  }
  if (!phrase && /^(?:adults|adult patients|patients|children)\b/i.test(text)) phrase = text.split(".")[0];
  if (!phrase) return "";
  phrase = phrase
    .replace(/\badult patients\b/gi, "adults")
    .replace(/\bwho have received prior treatment with\s+/gi, "after prior ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:]+$/g, "");
  if (phrase.length < 8 || EFFICACY.test(phrase)) return "";
  if (phrase.length > 110) phrase = phrase.slice(0, 110).replace(/\s+\S*$/, "").trim();
  return phrase.charAt(0).toLowerCase() + phrase.slice(1);
}

export function combinationPartner(raw) {
  const match = /\bin combination with\s+([A-Za-z][A-Za-z0-9-]{2,40})/i.exec(String(raw || ""));
  return match ? match[1] : "";
}

function withArticle(phrase) {
  const text = String(phrase || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!text) return "";
  return /^[aeiou]/.test(text) ? `an ${text}` : `a ${text}`;
}

function classFromOpenFda(value) {
  const clean = String(value || "").replace(/\s*\[[^\]]+\]\s*$/g, "").replace(/\s+/g, " ").trim();
  if (!clean || !/inhibitor/i.test(clean)) return "";
  return withArticle(clean.replace(/\binhibitors\b/i, "inhibitor"));
}

export function summarizeClass({ epc = "", moa = "", mechanism = "", usage = "" } = {}) {
  const mech = String(mechanism || "");
  if (/\binhibits (?:mutated )?KIT\b/i.test(mech) || /\bKIT\b[^.]{0,60}\binhibitor\b/i.test(mech)) return "a KIT inhibitor";
  const named = /\binhibits (?:mutated )?([A-Z]{2,12})\b/.exec(mech);
  if (named) return withArticle(`${named[1]} inhibitor`);
  const stated = /\bis an?\s+((?:[a-z0-9-]+\s+){0,4}inhibitor)\b/i.exec(`${usage} ${mech}`);
  if (stated) return withArticle(stated[1]);
  return classFromOpenFda(moa) || classFromOpenFda(epc) || classFromOpenFda(usage);
}

function firstResult(payload) {
  if (!payload) return null;
  if (Array.isArray(payload.results)) return payload.results[0] || null;
  if (payload.indications_and_usage || payload.openfda || payload.text) return payload;
  return null;
}

export function factsFromLabel(record) {
  const rec = firstResult(record);
  if (!rec) return null;
  const usage = String((rec.indications_and_usage || [])[0] || rec.text || "");
  const mechanism = String((rec.mechanism_of_action || [])[0] || rec.mechanism || "");
  const epc = String((rec.openfda?.pharm_class_epc || [])[0] || rec.epc || "");
  const moa = String((rec.openfda?.pharm_class_moa || [])[0] || rec.moa || "");
  const indication = summarizeIndication(usage);
  if (!indication) return null;
  return {
    indication,
    classPhrase: summarizeClass({ epc, moa, mechanism, usage }),
    combo: combinationPartner(usage),
    sourceUrl: rec.sourceUrl || rec.url || "",
  };
}

function labelSearchUrl(search) {
  return `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(search)}&limit=1`;
}

export async function lookupIndication(query, { cache = emptyIndicationCache(), fetchJson, fetchText } = {}) {
  const key = applicationKey(query?.applicationNumber);
  if (!cache.entries) cache.entries = {};
  if (key && cache.entries[key]) return { ...cache.entries[key], fromCache: true };
  const tried = [];
  const store = (entry) => {
    const saved = { ...entry, tried };
    if (key) cache.entries[key] = saved;
    return saved;
  };
  if (fetchJson && key) {
    tried.push("openfda-label-application");
    const parsed = factsFromLabel(await fetchJson(labelSearchUrl(`openfda.application_number:"${key}"`)));
    if (parsed?.indication) return store({ ...parsed, source: "openfda-label-application" });
  }
  const name = query?.brand || query?.generic || "";
  if (fetchJson && name) {
    tried.push("openfda-label-name");
    const field = query?.brand ? "openfda.brand_name" : "openfda.generic_name";
    const parsed = factsFromLabel(await fetchJson(labelSearchUrl(`${field}:"${name}"`)));
    if (parsed?.indication) return store({ ...parsed, source: "openfda-label-name" });
  }
  if (fetchText && key) {
    tried.push("fda-label-document");
    const doc = await fetchText({ kind: "fda-label-document", applicationNumber: key, brand: query?.brand || "", generic: query?.generic || "" });
    const parsed = factsFromLabel(doc);
    if (parsed?.indication) return store({ ...parsed, source: "fda-label-document", sourceUrl: doc?.url || parsed.sourceUrl || "" });
  }
  if (fetchText) {
    tried.push("sponsor-press");
    const doc = await fetchText({ kind: "sponsor-press", applicationNumber: key, brand: query?.brand || "", generic: query?.generic || "" });
    const parsed = factsFromLabel(doc);
    if (parsed?.indication) return store({ ...parsed, source: "sponsor-press", sourceUrl: doc?.url || parsed.sourceUrl || "" });
  }
  return store({ indication: "", classPhrase: "", combo: "", unpublished: true, source: "", sourceUrl: "" });
}
