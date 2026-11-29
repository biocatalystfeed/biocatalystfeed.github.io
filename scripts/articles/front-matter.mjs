const STAGES = new Set([
  "Early-stage (lab/animal)",
  "In human trials",
  "Supported by published human data",
  "Unverified",
]);
const SOURCE_TYPES = new Set(["regulator", "label", "registry", "paper", "meeting-abstract", "company-statement", "transcript"]);
const OFFICIAL_TRANSCRIPT = "official_transcript_accepted_by_publisher";

export function isIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
}

export function approvalErrors(data) {
  if (data?.status !== "approved") return [];
  const claim = data.claim || {};
  if (claim.audio_checked === true) return [];
  if (data.quote_verification === OFFICIAL_TRANSCRIPT && isIsoDate(data.quote_verification_date)) return [];
  return ["approved articles require claim.audio_checked: true or quote_verification: official_transcript_accepted_by_publisher with a quote_verification_date"];
}

export function splitDocument(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(text || ""));
  if (!match) throw new Error("missing front matter");
  return { data: parseFrontMatter(match[1]), body: match[2].replace(/^\r?\n/, "") };
}

function parseScalar(raw) {
  const text = String(raw || "").trim();
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null") return null;
  if (text === "[]") return [];
  if (text.startsWith("[") && text.endsWith("]")) return parseInlineList(text.slice(1, -1));
  if ((text.startsWith("\"") && text.endsWith("\"")) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1).replace(/\\"/g, "\"");
  }
  return text;
}

function parseInlineList(inner) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|([^,\s][^,]*)/g;
  let match;
  while ((match = re.exec(inner))) out.push((match[1] ?? match[2] ?? match[3] ?? "").trim());
  return out.filter((item) => item !== "");
}

export function parseFrontMatter(yaml) {
  const data = {};
  let parent = null;
  let list = null;
  let item = null;
  let pending = null;
  const openObject = (key) => {
    data[key] = {};
    parent = data[key];
    list = null;
    item = null;
    pending = null;
  };
  const openList = (key) => {
    data[key] = [];
    list = data[key];
    parent = null;
    item = null;
    pending = null;
  };
  for (const line of String(yaml || "").split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (pending && line.startsWith("  - ")) {
      openList(pending);
    } else if (pending && line.startsWith("  ") && !line.startsWith("   ")) {
      openObject(pending);
    }
    if (list && line.startsWith("  - ")) {
      const body = line.slice(4);
      const split = body.indexOf(":");
      item = {};
      list.push(item);
      if (split !== -1) item[body.slice(0, split).trim()] = parseScalar(body.slice(split + 1));
      continue;
    }
    if (item && line.startsWith("    ")) {
      const split = line.indexOf(":");
      item[line.slice(4, split).trim()] = parseScalar(line.slice(split + 1));
      continue;
    }
    if (parent && line.startsWith("  ") && !line.startsWith("   ")) {
      const split = line.indexOf(":");
      parent[line.slice(2, split).trim()] = parseScalar(line.slice(split + 1));
      continue;
    }
    const split = line.indexOf(":");
    if (split === -1) continue;
    const key = line.slice(0, split).trim();
    const value = line.slice(split + 1).trim();
    parent = null;
    list = null;
    item = null;
    if (value === "") {
      pending = key;
      continue;
    }
    pending = null;
    data[key] = parseScalar(value);
  }
  return data;
}

export function articleErrors(doc) {
  const errors = [];
  const data = doc?.data || {};
  const body = String(doc?.body || "");
  if (!data.title) errors.push("title is required");
  if (!data.dek) errors.push("dek is required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.date || ""))) errors.push("date must be YYYY-MM-DD");
  if (data.updated != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(data.updated))) errors.push("updated must be YYYY-MM-DD");
  if (data.author !== "BioCatalyst Feed staff") errors.push("author must be BioCatalyst Feed staff");
  if (data.type !== "explainer") errors.push("type must be explainer");
  if (!Array.isArray(data.tags) || !data.tags.length) errors.push("tags must be a non-empty list");
  if (!STAGES.has(data.evidence_stage)) errors.push("evidence_stage is not a known stage");
  if (!data.evidence_note || /[\r\n]/.test(String(data.evidence_note)) || !/[.!?]$/.test(String(data.evidence_note).trim())) {
    errors.push("evidence_note must be one sentence");
  }
  if (data.status !== "draft" && data.status !== "approved") errors.push("status must be draft or approved");
  errors.push(...approvalErrors(data));
  const claim = data.claim || {};
  for (const key of ["speaker", "show", "episode_title", "episode_date", "url", "transcript_source"]) {
    if (!claim[key]) errors.push(`claim.${key} is required`);
  }
  if (!Array.isArray(claim.timestamps) || !claim.timestamps.length) errors.push("claim.timestamps is required");
  if (typeof claim.audio_checked !== "boolean") errors.push("claim.audio_checked must be true or false");
  if (!Array.isArray(data.sources) || !data.sources.length) errors.push("sources are required");
  const ids = new Set();
  for (const source of data.sources || []) {
    if (!SOURCE_TYPES.has(source.type)) errors.push(`source ${source.id || "?"} has an unknown type`);
    if (!source.title || !source.publisher || !source.url || !source.fetched_at) errors.push(`source ${source.id || "?"} is incomplete`);
    ids.add(String(source.id));
  }
  if (!Array.isArray(data.corrections)) errors.push("corrections must be a list");
  const cited = new Set();
  for (const match of body.matchAll(/\[(\d+)\]/g)) cited.add(match[1]);
  for (const id of cited) if (!ids.has(id)) errors.push(`citation [${id}] has no source`);
  for (const paragraph of bodyParagraphs(body)) {
    if (!/\[\d+\]/.test(paragraph)) errors.push(`paragraph has no citation: ${paragraph.slice(0, 80)}`);
  }
  const bare = body.replace(/"[^"]*"/g, " ").replace(/“[^”]*”/g, " ");
  const banned = /\b(breakthrough|miracle|cures?|cured|game-changer|unprecedented|revolutionary|debunk|myth)\b|should take|ask your doctor if/i;
  if (banned.test(bare)) errors.push("banned phrase outside an attributed quote");
  for (const match of body.matchAll(/"([^"]*)"|“([^”]*)”/g)) {
    const quote = match[1] ?? match[2] ?? "";
    const words = quote.trim().split(/\s+/).filter(Boolean);
    if (words.length > 25) errors.push(`quote is ${words.length} words`);
  }
  if (/<img\b[^>]*src=["'](?!\/?[^"']+\.svg["'])[^"']+/i.test(body) || /<img\b(?![^>]*\.svg)/i.test(body)) {
    errors.push("only local SVG images are allowed");
  }
  if (/og:image/i.test(body)) errors.push("og:image is not allowed");
  return errors;
}

export function bodyParagraphs(body) {
  return String(body || "")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block && !/^#{1,6}\s/.test(block));
}

export function slugFromFilename(name) {
  const match = /^(\d{4})-\d{2}-\d{2}-(.+)\.md$/.exec(name);
  if (!match) return null;
  return { year: match[1], slug: match[2] };
}
