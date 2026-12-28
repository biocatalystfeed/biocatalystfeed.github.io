// Newsworthy rows from the calendar files already in this repo.
//
// Reads calendar/fda/index.html, the published mechanism pages, calendar/calendar.json,
// the drug pages those mechanism pages link, and articles/feed.json. Nothing is fetched.
// calendar/calendar.ics is not read or written.
//
// A row is eligible only when one of its drugs is linked from a published mechanism page.
// Upcoming: a precise PDUFA (or advisory-committee) date within the next 7 days, status
// still pending. Resolved: the row records an outcome status (approved, complete response,
// or approved since) on a day that has arrived, inside the same 45-day window other
// decision sources use. A trial is included only when calendar.json itself has an outcome
// or result string and that readout date has passed. Recruitment status is not an outcome.
// Month, quarter, and half dates are left out, because the page does not name a day.

import fs from "node:fs";
import path from "node:path";
import { danglingEnd, HEADLINE_WORD_MAX, humanDate, safeItems, wordCount } from "./copy.mjs";
import { addDays, factualViolation } from "./text.mjs";
import { canonUrl } from "./x-picks.mjs";

export const UPCOMING_WINDOW_DAYS = 7;
export const RESOLVED_WINDOW_DAYS = 45;
export const CALENDAR_SOURCE = "calendar-mechanism";
export const SITE = "https://biocat.ai";
export const NEWS_ORIGIN = "https://biocatnews.com";

const RESOLVED_STATUS = new Set(["approved", "complete response", "approved since"]);
const OUTCOME_KEYS = ["outcome", "result", "results", "readout_result", "results_summary", "outcome_text"];
const RELATED_SOURCES = new Set([
  "openfda-drugsfda",
  "openfda-crl",
  "purple-book",
  "orange-book",
  "federal-register-adcom",
  "ema",
  "health-canada-noc",
  "mhra",
  "clinicaltrials-calendar",
  "sec-edgar-8k",
  "fda-press",
]);

function decodeBasic(value) {
  return String(value ?? "")
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&quot;/g, "\"")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function stripTags(value) {
  return decodeBasic(String(value ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function mentionsName(text, name) {
  const key = String(name || "").trim();
  if (key.length < 4) return false;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?:[^A-Za-z0-9]|$)`, "i").test(String(text || ""));
}

function chooseHeadline(options) {
  for (const option of options) {
    const text = String(option || "").replace(/\s+/g, " ").trim();
    if (!text || wordCount(text) > HEADLINE_WORD_MAX || danglingEnd(text) || /^[a-z]/.test(text) || factualViolation(text)) continue;
    return text;
  }
  return "";
}

function joinNames(values) {
  const list = [...new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean))];
  if (list.length <= 1) return list[0] || "";
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

function companyName(cell) {
  const ticker = (String(cell || "").match(/company\/([A-Z0-9.]+)\//) || [])[1] || "";
  let name = stripTags(cell);
  if (ticker) name = name.replace(new RegExp(`\\s+${ticker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "").trim();
  return name;
}

function drugAnchors(cell) {
  const out = [];
  const seen = new Set();
  for (const match of String(cell || "").matchAll(/<a\b[^>]*href="[^"]*\/drug\/([^"/]+)\/"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const slug = match[1];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, name: stripTags(match[2]) || slug });
  }
  return out;
}

function applicationFrom(title, href) {
  const named = /\b((?:NDA|BLA|ANDA)\s*\d{5,6})\b/i.exec(`${title || ""} ${href || ""}`);
  if (named) return named[1].replace(/\s+/g, "").toUpperCase();
  const appl = /ApplNo=(\d{5,6})/i.exec(String(href || ""));
  return appl ? `APPL${appl[1]}` : "";
}

function filingCodes(titles) {
  const codes = [];
  for (const title of titles || []) {
    const match = /\b((?:NDA|BLA|ANDA)\s*\d{5,6})(?:\s+(SUPPL\d+|ORIG\d+))?/i.exec(title || "");
    if (!match) continue;
    const code = `${match[1].replace(/\s+/g, "").toUpperCase()}${match[2] ? ` ${match[2].toUpperCase()}` : ""}`;
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}

export function mechanismDrugs(pages) {
  const map = new Map();
  for (const page of pages || []) {
    const slug = String(page?.slug || "").trim();
    const html = String(page?.html || "");
    if (!slug || !html) continue;
    const label = stripTags((html.match(/<h1>([\s\S]*?)<\/h1>/i) || [])[1] || "") || slug;
    const seen = new Set();
    for (const match of html.matchAll(/<a\b[^>]*href="[^"]*\/drug\/([^"/]+)\/"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const drugSlug = match[1];
      if (!drugSlug || seen.has(drugSlug)) continue;
      seen.add(drugSlug);
      const entry = map.get(drugSlug) || { slug: drugSlug, name: stripTags(match[2]) || drugSlug, mechanisms: [] };
      if (!entry.mechanisms.some((item) => item.slug === slug)) entry.mechanisms.push({ slug, label });
      map.set(drugSlug, entry);
    }
  }
  for (const entry of map.values()) entry.mechanisms.sort((a, b) => a.label.localeCompare(b.label) || a.slug.localeCompare(b.slug));
  return map;
}

export function parseFdaCalendar(html) {
  const events = [];
  for (const row of String(html || "").match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    if (/<th\b|colspan=/i.test(row)) continue;
    const cells = [...row.matchAll(/<td>([\s\S]*?)<\/td>/gi)].map((match) => match[1]);
    if (cells.length < 6) continue;
    const date = stripTags(cells[0]).replace(/\s*\([^)]*\)\s*/g, "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const href = decodeBasic((cells[5].match(/href="([^"]+)"/i) || [])[1] || "");
    const drugs = drugAnchors(cells[4]);
    if (!href || !drugs.length) continue;
    events.push({
      date,
      imprecise: /\((?:quarter|month|half)\)/i.test(cells[0]),
      kind: stripTags(cells[1]),
      status: stripTags(cells[2]).toLowerCase(),
      company: companyName(cells[3]),
      drugs,
      href,
      title: stripTags(cells[5]),
    });
  }
  return events;
}

function eligibleDrugs(drugs, catalog) {
  const out = [];
  for (const drug of drugs || []) {
    const known = catalog.get(drug.slug);
    if (!known) continue;
    out.push({
      slug: drug.slug,
      name: drug.name || known.name,
      mechanisms: known.mechanisms,
    });
  }
  return out;
}

function mechanismLinks(drugs) {
  const map = new Map();
  for (const drug of drugs || []) {
    for (const item of drug.mechanisms || []) {
      if (!map.has(item.slug)) map.set(item.slug, { ...item, url: `${SITE}/calendar/mechanism/${item.slug}/` });
    }
  }
  return [...map.values()];
}

function drugLinks(drugs) {
  return (drugs || []).map((drug) => ({ ...drug, url: `${SITE}/calendar/drug/${drug.slug}/` }));
}

export function biocatNewsUrl(url) {
  const value = String(url || "").trim();
  if (/^https?:\/\/(?:www\.)?biocat\.ai\//i.test(value)) return value.replace(/^https?:\/\/(?:www\.)?biocat\.ai/i, NEWS_ORIGIN);
  if (/^https?:\/\/(?:www\.)?biocatnews\.com\//i.test(value)) return value.replace(/^http:\/\//i, "https://");
  if (value.startsWith("/")) return `${NEWS_ORIGIN}${value}`;
  return "";
}

export function newsUrlForDrugs(articles, drugs) {
  const names = [];
  for (const drug of drugs || []) {
    if (drug.name) names.push(drug.name);
    if (drug.slug) {
      names.push(drug.slug);
      names.push(drug.slug.replace(/-/g, " "));
    }
  }
  const hits = (articles || []).filter((article) => {
    if (article?.status !== "approved") return false;
    const hay = `${article.title || ""} ${article.dek || ""} ${(article.tags || []).join(" ")}`;
    return names.some((name) => mentionsName(hay, name));
  });
  hits.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.slug || "").localeCompare(String(b.slug || "")));
  return hits[0] ? biocatNewsUrl(hits[0].url) : "";
}

function drugKeys(drugs) {
  const keys = [];
  for (const drug of drugs || []) {
    for (const value of [drug.name, drug.slug]) {
      const key = String(value || "").trim();
      if (key.length < 4 || keys.some((item) => item.toLowerCase() === key.toLowerCase())) continue;
      keys.push(key);
    }
  }
  return keys;
}

function packBlurb(parts) {
  const keep = parts.filter(Boolean);
  const join = (list) => list.join(" ");
  let text = join(keep);
  if (text.length <= 400) return text;
  const withoutTitles = keep.filter((part) => !part.startsWith("Recorded title:"));
  text = join(withoutTitles);
  if (text.length <= 400) return text;
  return text.slice(0, 400).replace(/\s+\S*$/, "").trim();
}

function blurbFor({ kind, status, phase, companies, indication, outcome, titles, hrefs, mechanisms, drugs, news, application }) {
  return packBlurb([
    kind ? `Recorded event: ${kind}.` : "",
    status ? `${kind === "trial readout" ? "Trial status" : "Recorded status"}: ${status}.` : "",
    phase ? `Phase: ${phase}.` : "",
    companies.length ? `Sponsor: ${companies.join("; ")}.` : "",
    application ? `Application: ${application}.` : "",
    indication ? `Indication: ${indication}.` : "",
    outcome ? `Recorded outcome: ${outcome}.` : "",
    titles.length ? `Recorded title: ${titles.join(" | ")}.` : "",
    hrefs.length ? `Source: ${hrefs.join(" ")}` : "",
    mechanisms.length ? `Mechanism: ${mechanisms.map((item) => item.url).join(" ")}` : "",
    drugs.length ? `Drug: ${drugs.map((item) => item.url).join(" ")}` : "",
    news ? `BioCat News: ${news}` : "",
  ]);
}

function headlineOptions({ lead, drugs, sponsors, indication, when, outcome }) {
  const drug = joinNames(drugs.map((item) => item.name));
  const firstDrug = drugs[0]?.name || "";
  const sponsor = joinNames(sponsors);
  const firstSponsor = sponsors[0] || "";
  const dated = when ? ` on ${when}` : "";
  const options = [];
  if (outcome) options.push(`${lead} ${drug}${sponsor ? ` (${sponsor})` : ""}${dated}: ${outcome}`);
  if (indication && sponsor) options.push(`${lead} ${drug} (${sponsor}) in ${indication}${dated}`);
  if (sponsor) options.push(`${lead} ${drug} (${sponsor})${dated}`);
  if (indication) options.push(`${lead} ${drug} in ${indication}${dated}`);
  options.push(`${lead} ${drug}${dated}`);
  if (firstSponsor && firstDrug && drugs.length > 1) options.push(`${lead} ${firstDrug} (${firstSponsor})${dated}`);
  if (firstDrug && firstDrug !== drug) options.push(`${lead} ${firstDrug}${dated}`);
  return options;
}

function ruleForFda(group) {
  if (group.upcoming) return "calendar-pdufa";
  if (/complete response/i.test(group.kind)) return "calendar-crl";
  if (/\bSUPPL/i.test(group.titles.join(" "))) return "calendar-supplement";
  if (/\bORIG/i.test(group.titles.join(" "))) return "calendar-approval";
  return "calendar-supplement";
}

function toItem(spec) {
  const headline = chooseHeadline(spec.options);
  if (!headline || !spec.blurb || !spec.href) return null;
  const made = safeItems([{
    id: spec.id,
    headline,
    blurb: spec.blurb,
    source_url: spec.href,
    source_type: spec.sourceType,
    source_name: "BioCat calendar",
    published_at: spec.date,
    scout_source: CALENDAR_SOURCE,
    rule: spec.rule,
    adjustments: [],
    dedupe_key: spec.dedupeKey,
  }]);
  const item = made[0];
  if (!item) return null;
  return {
    ...item,
    ...(spec.applicationId ? { application_id: spec.applicationId } : {}),
    ...(spec.nct ? { nct_id: spec.nct } : {}),
    drug_keys: spec.drugKeys,
  };
}

function groupFda(rows) {
  const groups = new Map();
  for (const row of rows) {
    const appl = applicationFrom(row.title, row.href);
    const slugs = row.drugs.map((drug) => drug.slug).sort().join(",");
    const key = `${row.date}|${row.kind}|${row.status}|${slugs}|${appl}`;
    const group = groups.get(key) || {
      ...row,
      companies: [],
      hrefs: [],
      titles: [],
      applicationId: appl,
    };
    if (row.company && !group.companies.includes(row.company)) group.companies.push(row.company);
    if (row.href && !group.hrefs.includes(row.href)) group.hrefs.push(row.href);
    if (row.title && !group.titles.includes(row.title)) group.titles.push(row.title);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function fdaItems(html, catalog, today, articles) {
  const from = addDays(today, -RESOLVED_WINDOW_DAYS);
  const until = addDays(today, UPCOMING_WINDOW_DAYS);
  const groups = groupFda(parseFdaCalendar(html).map((row) => ({ ...row, drugs: eligibleDrugs(row.drugs, catalog) })).filter((row) => row.drugs.length));
  const items = [];
  for (const group of groups) {
    if (group.imprecise || !/^\d{4}-\d{2}-\d{2}$/.test(group.date)) continue;
    const resolved = RESOLVED_STATUS.has(group.status) && /approval|complete response/i.test(group.kind) && group.date <= today && group.date >= from;
    const upcoming = /^(pending|scheduled)$/.test(group.status) && /pdufa|decision date|adcom|advisory committee/i.test(group.kind) && group.date >= today && group.date <= until;
    if (!resolved && !upcoming) continue;
    const when = humanDate(group.date);
    if (!when) continue;
    const mechanisms = mechanismLinks(group.drugs);
    const pages = drugLinks(group.drugs);
    const news = newsUrlForDrugs(articles, group.drugs);
    const lead = upcoming
      ? (/adcom|advisory/i.test(group.kind) ? `FDA advisory committee due ${when} for` : `FDA decision due ${when} for`)
      : (/^approved$/i.test(group.status) ? "FDA approved" : `FDA status ${group.status} for`);
    const spec = {
      id: `calendar-mechanism:${group.date}:${group.drugs.map((drug) => drug.slug).sort().join("-")}:${group.applicationId || group.status}`,
      dedupeKey: `calendar:${group.date}:${group.status}:${group.drugs.map((drug) => drug.slug).sort().join("-")}:${group.applicationId}`,
      date: group.date,
      href: group.hrefs[0],
      sourceType: "regulator",
      rule: ruleForFda({ ...group, upcoming }),
      applicationId: group.applicationId,
      drugKeys: drugKeys(group.drugs),
      blurb: blurbFor({
        kind: group.kind,
        status: group.status,
        companies: group.companies,
        application: filingCodes(group.titles).join("; "),
        titles: group.titles,
        hrefs: group.hrefs,
        mechanisms,
        drugs: pages,
        news,
      }),
      options: headlineOptions({
        lead,
        drugs: group.drugs,
        sponsors: group.companies,
        when: upcoming ? "" : when,
        indication: "",
      }),
    };
    const item = toItem(spec);
    if (item) items.push(item);
  }
  return items;
}

function cleanOutcome(event) {
  for (const key of OUTCOME_KEYS) {
    const value = event?.[key];
    if (typeof value !== "string") continue;
    const text = value.replace(/\s+/g, " ").trim();
    if (!text || /^(n\/?a|none|pending|not stated|unknown|not available)$/i.test(text)) continue;
    return text;
  }
  return "";
}

function trialSource(event, nct) {
  for (const key of ["results_url", "outcome_url"]) {
    const value = String(event?.[key] || "").trim();
    if (/^https:\/\//i.test(value) && !/\/api\//i.test(value)) return value;
  }
  const page = String(event?.url || "").trim();
  if (/^https:\/\/clinicaltrials\.gov\/study\//i.test(page)) return page;
  if (nct) return `https://clinicaltrials.gov/study/${nct}`;
  return "";
}

function nctDrugMap(drugPages, catalog) {
  const map = new Map();
  for (const page of drugPages || []) {
    const drug = catalog.get(page.slug);
    if (!drug) continue;
    for (const nct of new Set(String(page.html || "").match(/NCT\d{8}/g) || [])) {
      const list = map.get(nct) || [];
      if (!list.some((item) => item.slug === drug.slug)) list.push(drug);
      map.set(nct, list);
    }
  }
  return map;
}

function trialItems(trials, catalog, drugPages, today, articles) {
  const from = addDays(today, -RESOLVED_WINDOW_DAYS);
  const byNct = nctDrugMap(drugPages, catalog);
  const items = [];
  for (const event of trials || []) {
    const outcome = cleanOutcome(event);
    const nct = String(event?.nct_id || "").trim();
    const drugs = byNct.get(nct);
    if (!outcome || !nct || !drugs?.length) continue;
    const date = String(event.readout_date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || date < from) continue;
    const href = trialSource(event, nct);
    const when = humanDate(date);
    if (!href || !when) continue;
    const indication = String(event.conditions || "").replace(/\s+/g, " ").trim();
    const sponsor = String(event.sponsor || "").trim();
    const mechanisms = mechanismLinks(drugs);
    const pages = drugLinks(drugs);
    const news = newsUrlForDrugs(articles, drugs);
    const item = toItem({
      id: `calendar-mechanism:${nct}:${date}`,
      dedupeKey: `nct:${nct}:result`,
      date,
      href,
      nct,
      sourceType: "trial",
      rule: "calendar-readout",
      drugKeys: drugKeys(drugs),
      blurb: blurbFor({
        kind: "trial readout",
        status: String(event.status || "").trim(),
        phase: String(event.phase || "").trim(),
        companies: sponsor ? [sponsor] : [],
        indication,
        outcome,
        titles: [],
        hrefs: [href],
        mechanisms,
        drugs: pages,
        news,
      }),
      options: headlineOptions({
        lead: "Trial result for",
        drugs,
        sponsors: sponsor ? [sponsor] : [],
        indication,
        when,
        outcome,
      }),
    });
    if (item) items.push(item);
  }
  return items;
}

export function calendarMechanismItems({ today, fdaHtml = "", mechanismPages = [], trials = [], drugPages = [], articles = [] } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today || ""))) return [];
  const catalog = mechanismDrugs(mechanismPages);
  const items = [
    ...fdaItems(fdaHtml, catalog, today, articles),
    ...trialItems(trials, catalog, drugPages, today, articles),
  ];
  items.sort((a, b) => b.published_at.localeCompare(a.published_at) || a.id.localeCompare(b.id));
  return items;
}

export function loadCalendarMechanismInputs(root) {
  const fdaHtml = fs.readFileSync(path.join(root, "calendar", "fda", "index.html"), "utf8");
  const mechanismPages = [];
  const mechDir = path.join(root, "calendar", "mechanism");
  for (const slug of fs.readdirSync(mechDir)) {
    const file = path.join(mechDir, slug, "index.html");
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, "utf8");
    if (html.includes('data-calendar-archive="true"')) continue;
    mechanismPages.push({ slug, html });
  }
  const catalog = mechanismDrugs(mechanismPages);
  const drugPages = [];
  for (const slug of catalog.keys()) {
    const file = path.join(root, "calendar", "drug", slug, "index.html");
    if (!fs.existsSync(file)) continue;
    drugPages.push({ slug, html: fs.readFileSync(file, "utf8") });
  }
  const calendar = JSON.parse(fs.readFileSync(path.join(root, "calendar", "calendar.json"), "utf8"));
  let articles = [];
  try {
    const feed = JSON.parse(fs.readFileSync(path.join(root, "articles", "feed.json"), "utf8"));
    articles = Array.isArray(feed?.articles) ? feed.articles : [];
  } catch {
    articles = [];
  }
  return { fdaHtml, mechanismPages, trials: calendar.events || [], drugPages, articles };
}

export function fetchCalendarMechanism(ctx) {
  const inputs = loadCalendarMechanismInputs(ctx.root);
  return {
    items: calendarMechanismItems({ ...inputs, today: ctx.today }),
    note: "Local calendar files only. Reads calendar/fda/index.html, published calendar/mechanism pages, calendar/calendar.json, the drug pages those mechanism pages link, and articles/feed.json. Does not read or write calendar/calendar.ics and does not fetch. A precise PDUFA or advisory-committee date within 7 days is included when the drug is on a mechanism page. A decision is included after the day arrives, when the row status is approved, complete response, or approved since, and the day is within 45 days. A trial is included only when calendar.json has an outcome or result and that date has passed. The headline links to the calendar source. The blurb links the mechanism page, the drug page, and a biocatnews.com article when the article title, dek, or tags name the drug.",
  };
}

function blob(item) {
  return [item?.application_id, item?.nct_id, item?.id, item?.headline, item?.blurb, item?.source_url].filter(Boolean).join(" ");
}

function applicationIds(item) {
  const set = new Set();
  const text = blob(item);
  for (const match of text.matchAll(/\b(NDA|BLA|ANDA)\s*(\d{5,6})\b/gi)) set.add(`${match[1].toUpperCase()}${match[2]}`);
  for (const match of text.matchAll(/ApplNo=(\d{5,6})/gi)) set.add(`APPL${match[1]}`);
  const compact = String(item?.application_id || "").replace(/\s+/g, "").toUpperCase();
  const named = /^(NDA|BLA|ANDA)(\d{5,6})$/.exec(compact);
  if (named) {
    set.add(compact);
    set.add(`APPL${named[2]}`);
  }
  return set;
}

function sharedApplication(left, right) {
  const ids = applicationIds(left);
  for (const id of applicationIds(right)) if (ids.has(id)) return true;
  return false;
}

function nctIds(item) {
  const set = new Set();
  const own = String(item?.nct_id || "").toUpperCase();
  if (/^NCT\d{8}$/.test(own)) set.add(own);
  for (const match of blob(item).matchAll(/\bNCT\d{8}\b/gi)) set.add(match[0].toUpperCase());
  return set;
}

function sharedNct(left, right) {
  const ids = nctIds(left);
  for (const id of nctIds(right)) if (ids.has(id)) return true;
  return false;
}

function sameDayDrug(item, other) {
  const day = String(item?.published_at || "").slice(0, 10);
  if (!day || day !== String(other?.published_at || "").slice(0, 10)) return false;
  const hay = `${other?.headline || ""} ${other?.blurb || ""}`;
  return (item?.drug_keys || []).some((key) => mentionsName(hay, key));
}

function coverKind(item, other) {
  if (!item || !other || item.id === other.id || other.scout_source === CALENDAR_SOURCE) return "";
  const readoutVsDate = item.rule === "calendar-readout" && other.scout_source === "clinicaltrials-calendar" && (sharedNct(item, other) || (canonUrl(item.source_url) && canonUrl(item.source_url) === canonUrl(other.source_url)));
  if (readoutVsDate) return "replace-date";
  if (canonUrl(item.source_url) && canonUrl(item.source_url) === canonUrl(other.source_url)) return "drop-calendar";
  if (sharedApplication(item, other) || sharedNct(item, other)) return "drop-calendar";
  if (RELATED_SOURCES.has(other.scout_source) && sameDayDrug(item, other)) return "drop-calendar";
  return "";
}

export function dropCoveredCalendarItems(items) {
  const list = [...(items || [])];
  const drop = new Set();
  for (const item of list) {
    if (item?.scout_source !== CALENDAR_SOURCE) continue;
    for (const other of list) {
      const kind = coverKind(item, other);
      if (!kind) continue;
      if (kind === "replace-date" && (item.significance || 0) >= (other.significance || 0)) drop.add(other.id);
      else drop.add(item.id);
    }
  }
  return list.filter((item) => !drop.has(item.id));
}
