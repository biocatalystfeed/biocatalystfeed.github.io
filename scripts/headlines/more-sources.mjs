import fs from "node:fs";
import path from "node:path";
import {
  arxivCopy,
  companyName,
  edgarIndexUrl,
  grantCopy,
  isoFromRfc822,
  modelCopy,
  OUTCOME_CLAIM,
  aiBiologyTitle,
  offTopicText,
  paperRecords,
  personName,
  preferHttps,
  preprintCopy,
  pressCopy,
  pressProduct,
  rssEntries,
  safeItems,
  secCopy,
  usd,
} from "./copy.mjs";
import { SEC_USER_AGENT } from "./http.mjs";
import { addDays, titleCaseCaps } from "./text.mjs";

const WORKER = "https://biocatalystfeed-api.biocatalystfeed.workers.dev";
const REPORTER = "https://api.reporter.nih.gov/v2/projects/search";
const FDA_PRESS = "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml";
const NIH_FEEDS = [
  "https://www.nih.gov/news-events/news-releases/rss.xml",
  "https://www.nih.gov/news-events/news-releases/rss",
];
const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const DRUGISH = /\b(drug|biologic|approv|clinical|therap|vaccine|gene|cancer|oncolog|antibod|inhibitor|immunotherap|neurolog|rare disease|orphan|cell and gene)\b/i;
const FOODISH = /\b(food|infant formula|tobacco|cosmetic|restaurant|animal feed)\b/i;
const BIO_CATS = /^(bioinformatics|genomics|synthetic biology|systems biology|pharmacology and toxicology|bioengineering)$/i;
// molecular biology stays off BIO_CATS. Those preprints pass only when the title matches aiBiologyTitle.
const MED_CATS = /pharmacolog|genetic|genomic|oncolog|immunolog|infectious|endocrin|cardiovascular|hematolog|neurolog|gastroenterolog|nephrolog|dermatolog|respiratory|ophthalmolog|transplant|rheumatolog/;
const MED_TITLE = /\b(trial|phase|drug|therap|vaccine|antibod|gene|inhibitor|biologic|dose|patient|randomi[sz]ed)\b/i;
const GRANT_QUERIES = ["gene therapy", "cell therapy", "monoclonal antibody", "CRISPR", "drug discovery"];

function secGet(polite, url) {
  return polite.getBuffer(url, { userAgent: SEC_USER_AGENT, timeout: 60000 });
}

export function pressItems(entries, today, { scout, sourceName, rule, feed, sourceType }) {
  const from = addDays(today, -45);
  const rows = [];
  for (const entry of entries) {
    const published = isoFromRfc822(entry.date);
    if (!published || published < from || published > today) continue;
    const title = String(entry.title || "").replace(/\s+/g, " ").trim();
    if (!title) continue;
    if (scout === "fda-press" && (!DRUGISH.test(`${title} ${entry.description || ""}`) || (FOODISH.test(title) && !DRUGISH.test(title)))) continue;
    const id = `${scout}:${entry.link || title}`;
    const product = pressProduct(entry.description || "");
    const inn = /\(([a-z][a-z0-9-]{4,})\)/.exec(product)?.[1] || "";
    const copy = pressCopy(id, {
      title,
      product,
      description: entry.description || "",
      published,
      feed,
    });
    if (!copy) continue;
    rows.push({
      id,
      headline: copy.headline,
      blurb: copy.blurb,
      source_url: preferHttps(entry.link),
      source_type: sourceType,
      source_name: sourceName,
      published_at: published,
      scout_source: scout,
      rule,
      image_entity: inn ? { kind: "inn", name: inn } : null,
      dedupe_key: `${scout}:${title.toLowerCase()}`,
    });
  }
  return safeItems(rows);
}

export function grantItems(records) {
  const rows = [];
  const seen = new Set();
  for (const record of records) {
    const idNum = record.appl_id;
    if (!idNum || seen.has(idNum)) continue;
    seen.add(idNum);
    const published = String(record.project_start_date || "").slice(0, 10);
    const title = String(record.project_title || "").replace(/\s+/g, " ").trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(published)) continue;
    const org = titleCaseCaps((record.organization || {}).org_name || "");
    const agency = record.agency_ic_admin || {};
    const institute = agency.name ? `${agency.name}${agency.abbreviation ? ` (${agency.abbreviation})` : ""}` : "";
    const id = `nih-reporter:${idNum}`;
    const copy = grantCopy(id, {
      title,
      org,
      amount: usd(record.award_amount),
      activity: record.activity_code || "",
      institute,
      pi: personName(record.contact_pi_name || ""),
      projectNum: record.project_num || "",
      published,
    });
    if (!copy) continue;
    rows.push({
      id,
      headline: copy.headline,
      blurb: copy.blurb,
      source_url: `https://reporter.nih.gov/project-details/${idNum}`,
      source_type: "grant",
      source_name: "NIH RePORTER",
      published_at: published,
      scout_source: "nih-reporter",
      rule: "nih-grant",
      dedupe_key: `grant:${idNum}`,
    });
  }
  return safeItems(rows);
}

const ROUTINE_ITEMS = new Set(["2.02", "5.02", "5.03", "5.07", "9.01"]);
const CLINICAL_EVENT = /\b(?:phase\s*(?:1\/2|2\/3|[123]|i{1,3})|pivotal|topline|top-line|interim (?:results|data|analysis)|primary endpoint|clinical (?:results|data|update)|proof of concept)\b/i;
const REGULATORY_EVENT = /\b(?:complete response letter|\bcrl\b|pdufa|(?:nda|bla)s?\b|fda (?:approv(?:al|es|ed)|accept(?:s|ed|ance)|clear(?:s|ed|ance)|review)|ema (?:approv|authoris)|marketing authori[sz]ation|clinical hold|trial authori[sz]ation|orphan drug)\b/i;
const STRONG_REGULATORY = /\b(?:complete response letter|\bcrl\b|pdufa|clinical hold|fda (?:approv(?:al|es|ed)|accept(?:s|ed|ance))|marketing authori[sz]ation)\b/i;
const CORPORATE_NOISE = /\b(?:underwrit\w*|public offering|registered offering|follow-on offering|at[- ]the[- ]market|\batm\b|shelf registration|prospectus supplement|dividend|earnings|financial results|quarterly results|revenue guidance|full-year .{0,20}guidance|merger|acquisition|to acquire|board of directors|appoint(?:s|ed|ment)|chief executive officer|annual meeting|shareholder meeting|special meeting|reorganization|restructuring|workforce reduction|investor conference|to participate at|to present at)\b/i;

export function classifySecDisclosure(text, itemCodes = []) {
  const blob = String(text || "");
  if (STRONG_REGULATORY.test(blob)) return "regulatory";
  if (CLINICAL_EVENT.test(blob)) return "clinical";
  if (REGULATORY_EVENT.test(blob)) return "regulatory";
  if (CORPORATE_NOISE.test(blob)) return "corporate";
  const codes = Array.isArray(itemCodes) ? itemCodes : [];
  const substantive = codes.filter((code) => code !== "9.01");
  if (substantive.length && substantive.every((code) => ROUTINE_ITEMS.has(code) || (code === "7.01" && substantive.includes("2.02")))) {
    return "corporate";
  }
  return "other";
}

export function ciksForItemLookup(rows) {
  const seen = [];
  const have = new Set();
  for (const row of rows || []) {
    const cik = String(row?.cik || "");
    if (!cik || have.has(cik)) continue;
    have.add(cik);
    seen.push(cik);
  }
  return seen;
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;|&mdash;/gi, "-")
    .replace(/\u00a0|\u2009|\u202f/g, " ");
}

function htmlLines(html) {
  const text = decodeHtml(String(html || "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|tr|table)>/gi, "\n")
    .replace(/<[^>]+>/g, " "));
  return text.split(/\n+/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function cellText(value) {
  return decodeHtml(String(value || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function exhibitsFromIndexJson(payload) {
  const raw = payload?.directory?.item || [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((item) => ({
    name: String(item?.name || "").trim(),
    type: String(item?.type || "").trim(),
    description: String(item?.description || "").trim(),
  })).filter((item) => item.name);
}

export function exhibitsFromIndexHtml(html) {
  const rows = [];
  for (const match of String(html || "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => cellText(cell[1]));
    if (cells.length < 4) continue;
    if (/^seq$/i.test(cells[0]) || /^description$/i.test(cells[1])) continue;
    const document = cells[2].replace(/\s+iXBRL$/i, "").trim();
    if (!document) continue;
    rows.push({ name: document, type: cells[3], description: cells[1] });
  }
  return rows;
}

function isReadableDoc(name) {
  return /\.(?:htm|html|txt)$/i.test(name) && !/-index(?:-headers)?\.html?$/i.test(name) && !/\.xml$/i.test(name);
}

function exhibitRank(row) {
  const label = `${row.type || ""} ${row.description || ""}`;
  const name = String(row.name || "");
  if (!isReadableDoc(name)) return 99;
  if (/\bEX-99\.0?1\b/i.test(label)) return 1;
  if (/(?:^|[^a-z0-9])(?:ex|dex|exh)[-_]?99[-_.]?1(?:[^0-9]|$)/i.test(name) || /ex991/i.test(name)) return 2;
  if (/\bEX-99\.0?2\b/i.test(label)) return 3;
  if (/(?:^|[^a-z0-9])(?:ex|dex|exh)[-_]?99[-_.]?2(?:[^0-9]|$)/i.test(name) || /ex992/i.test(name)) return 4;
  if (/(?:^|[^a-z0-9])(?:ex|dex|exh)[-_]?99/i.test(name) || /exhibit[-_]?99/i.test(name)) return 5;
  if (/press[-_]?release/i.test(name) && /(?:ex-?)?99/i.test(label)) return 6;
  return 99;
}

export function choosePressExhibit(indexJson, indexHtml) {
  const merged = new Map();
  const preferExhibitLabel = (next, prev) => {
    if (/\bEX-99(?:\.\d+)?\b/i.test(next || "")) return next;
    if (/\bEX-99(?:\.\d+)?\b/i.test(prev || "")) return prev;
    if (/^(?:8-K|8-K\/A)$/i.test(next || "")) return next;
    if (/^(?:8-K|8-K\/A)$/i.test(prev || "")) return prev;
    return next || prev || "";
  };
  for (const row of [...exhibitsFromIndexJson(indexJson), ...exhibitsFromIndexHtml(indexHtml)]) {
    const prev = merged.get(row.name) || { name: row.name, type: "", description: "" };
    merged.set(row.name, {
      name: row.name,
      type: preferExhibitLabel(row.type, prev.type),
      description: preferExhibitLabel(row.description, prev.description),
    });
  }
  const ranked = [...merged.values()]
    .map((row) => ({ row, rank: exhibitRank(row) }))
    .filter((item) => item.rank < 99)
    .sort((a, b) => a.rank - b.rank || a.row.name.localeCompare(b.row.name));
  return ranked[0]?.row || null;
}

export function primaryDocumentFromIndex(indexJson, indexHtml, fallback = "") {
  if (fallback) return fallback;
  const rows = [...exhibitsFromIndexHtml(indexHtml), ...exhibitsFromIndexJson(indexJson)];
  const hit = rows.find((row) => /^(?:8-K|8-K\/A)$/i.test(row.type) || /^(?:8-K|8-K\/A)$/i.test(row.description));
  if (hit?.name && isReadableDoc(hit.name)) return hit.name;
  return "";
}

function skipPressLine(line) {
  return /^(?:ex-?99(?:\.\d+)?|document|exhibit\s+99(?:\.\d+)?|\d+|graphic)$/i.test(line)
    || /^[\w.-]+\.(?:htm|html|txt)$/i.test(line);
}

function looksLikeDateline(line) {
  return /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2},\s+20\d{2}\b/i.test(line)
    && /--|—|–|-/.test(line);
}

function looksLikeBullet(line) {
  return /^(?:[•●▪∙·\u2022\u2023\u25E6\u2043\u2219\u0095]|[-*]\s)/.test(line);
}

function titleContinuation(prev, next) {
  if (!prev || !next) return false;
  if (/^[a-z(]/.test(next)) return true;
  if (/^(?:Phase|Study|Trial|Type|of|in|for|and|to|with|from)\b/.test(next)) return true;
  if (wordCountSafe(next) <= 5) return true;
  return /\b(?:from|of|for|in|and|the|a|an|with|to)$/i.test(prev);
}

export function extractPressRelease(html) {
  const lines = htmlLines(html).filter((line) => !skipPressLine(line));
  if (!lines.length) return { title: "", lead: "" };
  const titleParts = [];
  let index = 0;
  while (index < lines.length && titleParts.join(" ").split(/\s+/).filter(Boolean).length < 28) {
    const line = lines[index].split(/\s+[•●▪∙·\u2022\u0095]\s+/)[0].trim();
    if (!line || looksLikeBullet(lines[index]) || looksLikeDateline(line)) break;
    if (/^about\b/i.test(line) || /^forward[- ]looking/i.test(line)) break;
    if (titleParts.length && !titleContinuation(titleParts.at(-1), line) && wordCountSafe(titleParts.join(" ")) >= 8) break;
    titleParts.push(line);
    index += 1;
    if (/[.!?]$/.test(line) && titleParts.join(" ").split(/\s+/).length >= 6) break;
  }
  const title = titleParts.join(" ").replace(/\s+/g, " ").trim();
  let lead = "";
  for (let i = index; i < lines.length; i++) {
    const line = lines[i];
    if (/^about\b/i.test(line) || /^forward[- ]looking/i.test(line) || /^cautionary note/i.test(line)) break;
    if (looksLikeDateline(line) || /\btoday announced\b/i.test(line)) {
      const parts = [line];
      for (let j = i + 1; j < lines.length && wordCountSafe(parts.join(" ")) < 55; j++) {
        if (looksLikeBullet(lines[j]) || /^about\b/i.test(lines[j]) || /^forward[- ]looking/i.test(lines[j])) break;
        parts.push(lines[j]);
        const joined = parts.join(" ");
        if (/[.!?]["”]?$/.test(joined) && !/\b(?:Inc|Corp|Ltd|U\.S|No)\.$/.test(joined) && wordCountSafe(joined) >= 18) break;
      }
      lead = parts.join(" ");
      break;
    }
  }
  if (!lead) {
    const bullet = lines.slice(index).find((line) => looksLikeBullet(line));
    lead = (bullet || lines[index] || "").replace(/^(?:[•●▪∙·\u2022\u0095]|[-*]\s)\s*/, "").trim();
  }
  return { title, lead };
}

function wordCountSafe(value) {
  return String(value || "").trim().split(/\s+/).filter(Boolean).length;
}

export function extractEightKItems(html, itemCodes = []) {
  const text = htmlLines(html).join(" ");
  const wanted = (itemCodes || []).filter((code) => code === "7.01" || code === "8.01");
  const codes = wanted.length ? wanted : ["7.01", "8.01"];
  const chunks = [];
  for (const code of codes) {
    const pattern = new RegExp(`Item\\s+${code.replace(".", "\\.")}[\\s\\S]*?(?=Item\\s+\\d+\\.\\d+|SIGNATURE\\b|$)`, "i");
    const match = pattern.exec(text);
    if (match) chunks.push(match[0].replace(new RegExp(`^Item\\s+${code.replace(".", "\\.")}\\.?\\s*(?:Regulation FD Disclosure|Other Events)?\\.?\\s*`, "i"), "").trim());
  }
  const body = chunks.join(" ").replace(/\s+/g, " ").trim();
  if (!body) return { title: "", lead: "", body: "" };
  const sentences = body
    .replace(/\b(?:Inc|Corp|Ltd|Co|Dr|Mr|Ms|Mrs|U\.S\.A|U\.S|No)\./gi, (token) => token.replaceAll(".", "\u0000"))
    .split(/(?<=[.!?])\s+/)
    .map((bit) => bit.replace(/\u0000/g, ".").replace(/^(?:[•●▪∙]|[-*]\s)\s*/, "").trim())
    .filter((bit) => wordCountSafe(bit) >= 6);
  const ranked = sentences.find((bit) => STRONG_REGULATORY.test(bit))
    || sentences.find((bit) => CLINICAL_EVENT.test(bit) || REGULATORY_EVENT.test(bit))
    || sentences[0]
    || "";
  const title = ranked.replace(/^(?:On\s+[A-Z][a-z]+\s+\d{1,2},\s+20\d{2},\s+)/, "").trim();
  const lead = sentences[0] || ranked;
  return { title, lead, body };
}

export function filingDocumentUrl(cik, accession, filename) {
  const nodash = String(accession || "").replaceAll("-", "");
  const cikNum = String(Number(cik));
  const name = String(filename || "").split("/").pop();
  if (!nodash || !cikNum || cikNum === "NaN" || !name) return "";
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${nodash}/${name}`;
}

export function filingIndexJsonUrl(cik, accession) {
  const nodash = String(accession || "").replaceAll("-", "");
  const cikNum = String(Number(cik));
  if (!nodash || !cikNum || cikNum === "NaN") return "";
  return `https://www.sec.gov/Archives/edgar/data/${cikNum}/${nodash}/index.json`;
}

export function secItems(rows) {
  const built = [];
  for (const row of rows) {
    const id = `sec-edgar:${row.accession}`;
    const disclosure = `${row.pressTitle || ""} ${row.pressLead || ""} ${row.itemText || ""}`;
    const kind = classifySecDisclosure(disclosure, row.itemCodes || []);
    if (kind === "corporate") continue;
    const copy = secCopy(id, row);
    if (!copy) continue;
    const codes = row.itemCodes || [];
    const substantive = codes.filter((code) => code !== "9.01");
    const routine = substantive.length > 0 && substantive.every((code) => ROUTINE_ITEMS.has(code) || (code === "7.01" && substantive.includes("2.02")));
    const adjustments = [];
    if (kind === "clinical") adjustments.push("clinical-readout");
    if (kind === "regulatory") adjustments.push("regulatory-event");
    if (kind === "clinical" && /\b(?:phase\s*(?:3|iii)|pivotal)\b/i.test(disclosure)) adjustments.push("pivotal-readout");
    if (routine && kind === "other") adjustments.push("routine-filing");
    built.push({
      id,
      headline: copy.headline,
      blurb: copy.blurb,
      source_url: row.url,
      source_type: "filing",
      source_name: "SEC EDGAR",
      published_at: row.date,
      scout_source: "sec-edgar-8k",
      rule: "sec-8k",
      adjustments,
      dedupe_key: `sec:${row.accession}`,
    });
  }
  return safeItems(built);
}

export function preprintItems(records, server) {
  const rows = [];
  for (const record of records) {
    const doi = String(record.doi || "");
    const title = String(record.title || "").replace(/\s+/g, " ").trim();
    const date = String(record.date || "").slice(0, 10);
    if (!doi || !title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (/withdrawn|retract/i.test(`${title} ${record.type || ""}`)) continue;
    if (offTopicText(title)) continue;
    if (OUTCOME_CLAIM.test(title)) continue;
    const category = String(record.category || "").replace(/\s+/g, " ").trim();
    const ai = aiBiologyTitle(title);
    const med = server === "medrxiv";
    if (med) {
      if (!ai && !(MED_CATS.test(category) && MED_TITLE.test(title))) continue;
    } else if (!ai && !BIO_CATS.test(category)) continue;
    const id = `${server}:${doi}`;
    const copy = preprintCopy(id, {
      title,
      server,
      date,
      category,
      version: record.version,
      license: record.license || "",
      institution: record.author_corresponding_institution || "",
      abstract: record.abstract || "",
    });
    if (!copy) continue;
    const host = med ? "www.medrxiv.org" : "www.biorxiv.org";
    rows.push({
      id,
      headline: copy.headline,
      blurb: copy.blurb,
      source_url: `https://${host}/content/${doi}`,
      source_type: "paper",
      source_name: med ? "medRxiv" : "bioRxiv",
      published_at: date,
      scout_source: server,
      rule: ai ? "paper-ai" : med ? "paper-medrxiv" : "paper-preprint",
      dedupe_key: `paper:${doi}`,
    });
  }
  return safeItems(rows);
}

export function aiDiscoveryItems(records, today) {
  const from = addDays(today, -45);
  const rows = [];
  const seen = new Set();
  for (const record of records || []) {
    const key = String(record.id || record.title || "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const published = String(record.published || record.verified_as_of || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(published) || published < from || published > today) continue;
    const title = String(record.title || record.name || "").replace(/\s+/g, " ").trim();
    if (!title) continue;
    const urls = record.urls || {};
    const url = urls.paper || urls.blog || urls.weights || urls.page || urls.code || "";
    const curated = record.provenance === "curated-seed" || record.source_tier === "model_release";
    const tags = Array.isArray(record.tags) ? record.tags.join(", ") : "";
    if (!curated && !aiBiologyTitle(title) && !/q-bio|chem-ph|mtrl-sci|protein|genom|molecul|drug|enzyme|antibody|chemist/i.test(`${title} ${tags}`)) continue;
    const id = `bcf-ai:${key}`;
    const copy = curated
      ? modelCopy(id, {
        title,
        org: record.org || "the listed organization",
        license: record.license || "",
        base: record.base_model || "",
        params: record.params || "",
        verified: String(record.verified_as_of || "").slice(0, 10),
        disclaimer: record.disclaimer_class || "",
        summary: record.summary || "",
      })
      : arxivCopy(id, {
        title,
        authors: record.org || "",
        tags,
        date: published,
        disclaimer: record.disclaimer_class || "",
        summary: record.summary || "",
      });
    if (!copy) continue;
    rows.push({
      id,
      headline: copy.headline,
      blurb: copy.blurb,
      source_url: url,
      source_type: curated ? "model" : "paper",
      source_name: "BioCatalystFeed AI discovery",
      published_at: published,
      scout_source: "bcf-ai-discovery",
      rule: curated ? "ai-model" : "ai-preprint",
      dedupe_key: curated ? `model:${key}` : `paper:${url || key}`,
    });
  }
  return safeItems(rows);
}

async function fetchPress(ctx) {
  const buf = await ctx.polite.getBuffer(FDA_PRESS, { timeout: 60000 });
  if (!buf) throw new Error("FDA press release feed was not available");
  const items = pressItems(rssEntries(buf.toString("utf8")), ctx.today, {
    scout: "fda-press",
    sourceName: "FDA press releases",
    rule: "fda-press",
    feed: "FDA press release feed",
    sourceType: "news",
  });
  return {
    items,
    note: "FDA press-release RSS. U.S. government work, published for syndication. Items are kept when the title or description names a drug, biologic, vaccine, trial, or related topic. The headline is the agency's title. The blurb adds the publication date and, when the description names a product before an outcome clause, that product text.",
  };
}

async function fetchNihNews(ctx) {
  let last = "no NIH news feed responded";
  for (const url of NIH_FEEDS) {
    try {
      const buf = await ctx.polite.getBuffer(url, { timeout: 45000 });
      if (!buf) {
        last = `${url} returned 404`;
        continue;
      }
      const text = buf.toString("utf8");
      if (!/<rss|<feed|<item|<entry/i.test(text)) {
        last = `${url} did not return a feed`;
        continue;
      }
      const items = pressItems(rssEntries(text), ctx.today, {
        scout: "nih-news",
        sourceName: "NIH news releases",
        rule: "nih-news",
        feed: "NIH news release feed",
        sourceType: "news",
      });
      return {
        items,
        note: `NIH news-release RSS (${url}). NIH news releases are U.S. government works. Headlines are the release titles.`,
      };
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(last);
}

async function fetchGrants(ctx) {
  const from = addDays(ctx.today, -75);
  const merged = [];
  for (const search_text of GRANT_QUERIES) {
    const payload = await ctx.polite.postJson(REPORTER, {
      criteria: {
        project_start_date: { from_date: from, to_date: ctx.today },
        advanced_text_search: { operator: "and", search_field: "projecttitle", search_text },
      },
      include_fields: ["ApplId", "ProjectTitle", "Organization", "AwardAmount", "ActivityCode", "ProjectStartDate", "ContactPiName", "AgencyIcAdmin", "ProjectNum"],
      limit: 8,
      sort_field: "project_start_date",
      sort_order: "desc",
    });
    merged.push(...(payload?.results || []));
  }
  return {
    items: grantItems(merged),
    note: `NIH RePORTER project search for titles matching ${GRANT_QUERIES.join(", ")} with a project start from ${from} to ${ctx.today}. Award amounts and activity codes are the API fields. Abstracts are not copied. The API is the public RePORTER service; project pages are linked.`,
  };
}

function calendarTickers(root) {
  const file = path.join(root, "calendar", "calendar.json");
  const calendar = JSON.parse(fs.readFileSync(file, "utf8"));
  const tickers = new Set();
  for (const event of calendar.events || []) {
    const ticker = String(event.ticker || "").trim().toUpperCase();
    if (/^[A-Z][A-Z0-9.\-]{0,7}$/.test(ticker)) tickers.add(ticker);
  }
  return tickers;
}

function indexDays(today, count) {
  const out = [];
  for (let offset = 0; offset < count; offset++) {
    const iso = addDays(today, -offset);
    const [year, month, day] = iso.split("-");
    const quarter = Math.floor((Number(month) - 1) / 3) + 1;
    out.push({
      iso,
      url: `https://www.sec.gov/Archives/edgar/daily-index/${year}/QTR${quarter}/master.${year}${month}${day}.idx`,
    });
  }
  return out;
}

function parseMaster(text, wanted, tickerByCik) {
  const hits = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line || line.startsWith("CIK|") || line.startsWith("Description:") || line.startsWith("-")) continue;
    const parts = line.split("|");
    if (parts.length < 5) continue;
    const form = parts[parts.length - 3];
    if (form !== "8-K" && form !== "8-K/A") continue;
    const cik = Number(parts[0]);
    if (!wanted.has(cik)) continue;
    const filename = parts[parts.length - 1];
    const filed = parts[parts.length - 2];
    const date = `${filed.slice(0, 4)}-${filed.slice(4, 6)}-${filed.slice(6, 8)}`;
    const company = companyName(parts.slice(1, parts.length - 3).join("|"));
    const accession = filename.split("/").pop().replace(/\.txt$/i, "");
    hits.push({
      company,
      ticker: tickerByCik.get(cik) || "",
      amended: form === "8-K/A",
      date,
      cik: String(cik),
      accession,
      url: edgarIndexUrl(cik, filename),
    });
  }
  return hits;
}

async function fetchSec(ctx) {
  const tickers = calendarTickers(ctx.root);
  const buf = await secGet(ctx.polite, TICKERS_URL);
  if (!buf) throw new Error("SEC company tickers file was not available");
  const table = JSON.parse(buf.toString("utf8"));
  const wanted = new Set();
  const tickerByCik = new Map();
  const rows = Array.isArray(table) ? table : Object.values(table || {});
  for (const row of rows) {
    const ticker = String(row.ticker || "").toUpperCase();
    if (!tickers.has(ticker)) continue;
    const cik = Number(row.cik_str);
    if (!cik) continue;
    wanted.add(cik);
    tickerByCik.set(cik, ticker);
  }
  const hits = [];
  let missingDays = 0;
  for (const day of indexDays(ctx.today, 16)) {
    let body = null;
    try {
      body = await secGet(ctx.polite, day.url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A day that is not posted yet, a weekend, or a holiday comes back 403 or 404.
      if (/\b(403|404)\b/.test(message)) {
        missingDays += 1;
        continue;
      }
      throw error;
    }
    if (!body) {
      missingDays += 1;
      continue;
    }
    hits.push(...parseMaster(body.toString("utf8"), wanted, tickerByCik));
  }
  const from = addDays(ctx.today, -12);
  const recent = hits.filter((row) => row.date >= from && row.date <= ctx.today && row.url);
  await attachSecItems(ctx.polite, recent);
  await attachSecPress(ctx.polite, recent);
  return {
    items: secItems(recent),
    note: `SEC EDGAR daily index Form 8-K rows for ${wanted.size} tickers already listed in calendar/calendar.json. ${missingDays} index days were not posted (403 or 404), which is how SEC answers for a weekend, a holiday, or a file that is not up yet. Requests use BioCatalystFeed contact@biocat.ai, per the SEC fair-access User-Agent rule, and stay on /files and /Archives (not /cgi-bin, which robots.txt disallows). Item codes come from the data.sec.gov submissions index for every matched company. Item 7.01 and 8.01 filings are opened for an EX-99 press release, or for the Item 7.01/8.01 body when no exhibit is furnished. Headlines use the extracted title. Clinical readouts and regulatory updates rank above routine corporate filings such as offerings, dividends, and earnings.`,
  };
}

async function attachSecItems(polite, rows) {
  const byCik = new Map();
  for (const row of rows) {
    const list = byCik.get(row.cik) || [];
    list.push(row);
    byCik.set(row.cik, list);
  }
  const ciks = ciksForItemLookup(rows);
  for (const cik of ciks) {
    const padded = String(cik).padStart(10, "0");
    try {
      const buf = await secGet(polite, `https://data.sec.gov/submissions/CIK${padded}.json`);
      if (!buf) continue;
      const data = JSON.parse(buf.toString("utf8"));
      const recent = data.filings?.recent || {};
      const forms = recent.form || [];
      const accessions = recent.accessionNumber || [];
      const items = recent.items || [];
      const primary = recent.primaryDocument || [];
      const index = new Map();
      for (let i = 0; i < forms.length; i++) {
        if (forms[i] === "8-K" || forms[i] === "8-K/A") {
          index.set(accessions[i], { items: String(items[i] || ""), primary: String(primary[i] || "") });
        }
      }
      for (const row of byCik.get(cik) || []) {
        const hit = index.get(row.accession) || { items: "", primary: "" };
        row.itemCodes = hit.items.split(",").map((code) => code.trim()).filter(Boolean);
        row.primaryDocument = hit.primary;
      }
    } catch {
      /* One company's submissions file should not fail the SEC source. */
    }
  }
}

async function attachSecPress(polite, rows) {
  for (const row of rows) {
    const codes = row.itemCodes || [];
    if (!codes.includes("7.01") && !codes.includes("8.01")) continue;
    try {
      await enrichSecFiling(polite, row);
    } catch {
      /* One filing body should not fail the SEC source. */
    }
  }
}

async function enrichSecFiling(polite, row) {
  const indexUrl = filingIndexJsonUrl(row.cik, row.accession);
  let indexJson = null;
  if (indexUrl) {
    const buf = await secGet(polite, indexUrl);
    if (buf) {
      try { indexJson = JSON.parse(buf.toString("utf8")); } catch { indexJson = null; }
    }
  }
  let indexHtml = "";
  const htmlBuf = row.url ? await secGet(polite, row.url) : null;
  if (htmlBuf) indexHtml = htmlBuf.toString("utf8");
  const exhibit = choosePressExhibit(indexJson, indexHtml);
  if (exhibit?.name) {
    const exhibitUrl = filingDocumentUrl(row.cik, row.accession, exhibit.name);
    const exhibitBuf = exhibitUrl ? await secGet(polite, exhibitUrl) : null;
    if (exhibitBuf) {
      const extracted = extractPressRelease(exhibitBuf.toString("utf8"));
      if (extracted.title || extracted.lead) {
        row.pressTitle = extracted.title;
        row.pressLead = extracted.lead;
        row.url = exhibitUrl;
        return;
      }
    }
  }
  const primary = primaryDocumentFromIndex(indexJson, indexHtml, row.primaryDocument);
  const primaryUrl = filingDocumentUrl(row.cik, row.accession, primary);
  if (!primaryUrl) return;
  const primaryBuf = await secGet(polite, primaryUrl);
  if (!primaryBuf) return;
  const extracted = extractEightKItems(primaryBuf.toString("utf8"), row.itemCodes || []);
  row.itemText = extracted.body || "";
  if (extracted.title || extracted.lead) {
    row.pressTitle = extracted.title;
    row.pressLead = extracted.lead;
    row.url = primaryUrl;
  }
}

async function fetchPreprint(ctx, server) {
  const from = addDays(ctx.today, -6);
  const kept = [];
  let cursor = 0;
  let scanned = 0;
  for (let page = 0; page < 4 && kept.length < 16; page++) {
    const url = `https://api.biorxiv.org/details/${server}/${from}/${ctx.today}/${cursor}`;
    const payload = await ctx.polite.getJson(url);
    const batch = payload?.collection || [];
    if (!batch.length) break;
    scanned += batch.length;
    kept.push(...preprintItems(batch, server));
    const count = Number(payload?.messages?.[0]?.count || batch.length);
    cursor += count || batch.length;
    if (batch.length < 5) break;
  }
  return {
    items: kept,
    note: `${server} details API, ${from} to ${ctx.today}, ${scanned} metadata rows scanned. Titles are linked to the preprint page. A blurb uses one results sentence of at most 25 words when the abstract is present, and otherwise says the server and that the item is a preprint, not peer-reviewed. The abstract is not copied. Category filter is bioinformatics, genomics, synthetic biology, systems biology, pharmacology, or bioengineering for bioRxiv, and clinical categories with a therapy or trial word for medRxiv, plus AI-method titles. A molecular biology bioRxiv preprint is kept only when the title matches those AI-method terms.`,
  };
}

async function fetchBiorxiv(ctx) {
  return fetchPreprint(ctx, "biorxiv");
}

async function fetchMedrxiv(ctx) {
  return fetchPreprint(ctx, "medrxiv");
}

async function fetchWorkerPapers(ctx) {
  const from = addDays(ctx.today, -21);
  const query = `FIRST_PDATE:[${from} TO ${ctx.today}] AND (TITLE:"protein language" OR TITLE:"machine learning" OR TITLE:CRISPR OR TITLE:"single-cell" OR TITLE:agentic OR TITLE:"ai agent" OR TITLE:"ai agents" OR TITLE:llm OR TITLE:llms OR TITLE:"large language model" OR TITLE:"large language models")`;
  const payload = await ctx.polite.getJson(`${WORKER}/papers?q=${encodeURIComponent(query)}`);
  return {
    items: paperRecords(payload?.resultList?.result || [], {
      mode: "ai",
      scout: "bcf-papers",
      sourceName: "Europe PMC via BioCatalystFeed papers API",
      rule: "paper-ai",
      label: "Europe PMC",
      from,
      today: ctx.today,
    }),
    note: "BioCatalystFeed Worker /papers, which proxies the Europe PMC search API. Same metadata terms as a direct Europe PMC call. Titles that assert efficacy are skipped. Duplicate DOIs collapse with the direct Europe PMC source.",
  };
}

async function fetchAiDiscovery(ctx) {
  const plain = await ctx.polite.getJson(`${WORKER}/ai-discovery`);
  const searched = await ctx.polite.getJson(`${WORKER}/ai-discovery?q=${encodeURIComponent("protein")}`);
  const records = [...(plain?.items || []), ...(searched?.items || [])];
  return {
    items: aiDiscoveryItems(records, ctx.today),
    note: "BioCatalystFeed Worker /ai-discovery. Curated model cards are included only when verified_as_of or published falls in the last 45 days. arXiv rows come from the worker's allowlisted category query and are labeled as preprints. Summaries are not copied. No X client is called.",
  };
}

import { labFeedSources } from "./lab-feeds.mjs";

export const MORE_SOURCES = [
  { id: "biorxiv", enabled: true, fetch: fetchBiorxiv },
  { id: "medrxiv", enabled: true, fetch: fetchMedrxiv },
  { id: "bcf-papers", enabled: true, fetch: fetchWorkerPapers },
  { id: "bcf-ai-discovery", enabled: true, fetch: fetchAiDiscovery },
  { id: "nih-reporter", enabled: true, fetch: fetchGrants },
  { id: "sec-edgar-8k", enabled: true, fetch: fetchSec },
  { id: "fda-press", enabled: true, fetch: fetchPress },
  { id: "nih-news", enabled: true, fetch: fetchNihNews },
  ...labFeedSources(),
];
