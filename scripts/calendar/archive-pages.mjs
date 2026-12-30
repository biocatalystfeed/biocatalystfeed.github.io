// Archive pages for calendar URLs that were published and later left the rolling window.
// A previously published URL stays reachable. The page states that there are no current
// events, keeps the Weekly Digest signup, and links to the parent calendar. It does not
// redirect, and it does not invent events, dates, or claims.

import { DIGEST_CSS, insertDigestSignup } from "./digest-signup.mjs";
import { extractFdaEvents, extractSections, stripTags } from "./entity-pages.mjs";

export const SITE = "https://biocat.ai";
export const ARCHIVE_MARK = 'data-calendar-archive="true"';

const CSS =
  "table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left;vertical-align:top}small{color:#777}.tag{font-size:12px;padding:1px 6px;border-radius:8px;background:#eef;white-space:nowrap}.cols{columns:3 260px}h2{margin-top:28px}.archive-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}" +
  DIGEST_CSS;

const KIND_PARENT = {
  drug: { href: "../../drug/", label: "drug calendar", noun: "drug" },
  sponsor: { href: "../../sponsor/", label: "sponsor calendar", noun: "sponsor" },
  company: { href: "../../company/", label: "company calendar", noun: "company" },
  alternative: { href: "../../alternative/", label: "alternatives calendar", noun: "drug" },
  mechanism: { href: "../../mechanism/", label: "mechanism calendar", noun: "mechanism" },
  modality: { href: "../../modality/", label: "modality calendar", noun: "modality" },
  condition: { href: "../../condition/", label: "disease-area calendar", noun: "disease area" },
  month: { href: "../../month/", label: "month calendar", noun: "month" },
};

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

export function decodeBasic(value) {
  return String(value ?? "")
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

export function isArchiveHtml(html) {
  return String(html || "").includes(ARCHIVE_MARK);
}

export function calendarPagePath(filePath) {
  const normalized = String(filePath || "").replace(/\\/g, "/");
  const match = normalized.match(/(?:^|\/)(calendar\/(?:[^/]+\/)+)index\.html$/);
  if (!match) return "";
  return `/${match[1]}`;
}

export function parseCalendarUrl(urlPath) {
  const path = String(urlPath || "").replace(/\/+$/, "") + "/";
  const entity = path.match(/^\/calendar\/([^/]+)\/([^/]+)\/$/);
  if (entity) return { kind: entity[1], slug: entity[2], path: `/calendar/${entity[1]}/${entity[2]}/`, index: false };
  const index = path.match(/^\/calendar\/([^/]+)\/$/);
  if (index) return { kind: index[1], slug: "", path: `/calendar/${index[1]}/`, index: true };
  return null;
}

export function isEntityCalendarUrl(urlPath) {
  return Boolean(parseCalendarUrl(urlPath));
}

function nctsIn(html) {
  return [...new Set(String(html || "").match(/NCT\d+/g) || [])];
}

export function findSuccessor({ oldUrl, oldHtml, currentPages, addedUrls = [] }) {
  const parsed = parseCalendarUrl(oldUrl);
  if (!parsed || parsed.index) return null;
  const oldNcts = nctsIn(oldHtml);
  const added = new Set(addedUrls);
  const candidates = [];
  for (const [url, html] of currentPages) {
    if (url === oldUrl) continue;
    const other = parseCalendarUrl(url);
    if (!other || other.index) continue;
    if (isArchiveHtml(html)) continue;
    const overlap = oldNcts.filter((nct) => html.includes(nct));
    const sameKind = other.kind === parsed.kind;
    const tickerMove =
      parsed.kind === "company" &&
      (other.kind === "company" || other.kind === "sponsor") &&
      (other.slug === parsed.slug || other.slug.toLowerCase().includes(parsed.slug.toLowerCase()));
    if (!overlap.length && !tickerMove) continue;
    const ratio = oldNcts.length ? overlap.length / oldNcts.length : 0;
    if (oldNcts.length && ratio < 0.5 && !tickerMove) continue;
    if (!sameKind && !tickerMove) continue;
    const newlyAdded = added.has(url);
    const slugRelated = parsed.slug.split("-").filter((part) => part.length >= 5).some((part) => other.slug.includes(part));
    if (!newlyAdded && !slugRelated && !tickerMove) continue;
    candidates.push({
      url,
      kind: other.kind,
      slug: other.slug,
      name: entityNameFromHtml(html, url),
      overlap: overlap.length,
      ratio,
      newlyAdded,
    });
  }
  candidates.sort((a, b) => b.ratio - a.ratio || b.overlap - a.overlap || Number(b.newlyAdded) - Number(a.newlyAdded) || a.url.localeCompare(b.url));
  if (!candidates.length) return null;
  const best = candidates[0];
  const rival = candidates[1];
  if (rival && rival.ratio === best.ratio && rival.overlap === best.overlap && rival.newlyAdded === best.newlyAdded) return null;
  if (!best.newlyAdded && best.ratio < 1) return null;
  return best;
}

// A later refresh rewrites archive pages from the previously published HTML.
// Keep a successor link already on that page when the successor URL is still live.
export function successorFromPublishedHtml(html, currentPages) {
  const match = String(html || "").match(
    /This calendar URL was replaced by <a href="\.\.\/\.\.\/([^"/]+)\/([^"/]+)\/">([^<]*)<\/a>/,
  );
  if (!match) return null;
  const url = `/calendar/${match[1]}/${match[2]}/`;
  const live = currentPages instanceof Map ? currentPages.get(url) : "";
  if (!live || isArchiveHtml(live)) return null;
  return {
    url,
    kind: match[1],
    slug: match[2],
    name: decodeBasic(match[3]),
  };
}

export function collectPublishedRecords(pages) {
  const trials = new Map();
  const fda = [];
  for (const [url, html] of pages) {
    if (isArchiveHtml(html)) continue;
    const extracted = extractSections(html);
    for (const trial of extracted.trials) {
      if (!trials.has(trial.nct)) trials.set(trial.nct, { ...trial, sourceUrl: url });
    }
    const events = extracted.fda.length ? extracted.fda : url === "/calendar/fda/" ? extractFdaEvents(html) : [];
    for (const event of events) fda.push({ ...event, sourceUrl: url });
  }
  return { trials, fda };
}

export function recordsForArchive({ oldHtml, name, slug, kind, records }) {
  const trials = [];
  for (const nct of nctsIn(oldHtml)) {
    const trial = records.trials.get(nct);
    if (trial) trials.push(trial);
  }
  const fda = [];
  const seen = new Set();
  const needle = String(name || slug || "").toLowerCase();
  for (const event of records.fda) {
    const key = `${event.date}|${event.kind}|${event.url}|${event.drugSlug}|${event.company}`;
    if (seen.has(key)) continue;
    const slugHit = event.drugSlug && event.drugSlug === slug;
    const nameHit = needle && String(event.drugName || "").toLowerCase() === needle;
    const companyHit = kind === "company" && event.ticker === slug;
    const sponsorHit = kind === "sponsor" && needle && String(event.company || "").toLowerCase().includes(needle.replace(/\s+[a-z0-9.]+$/i, "").trim());
    if (!(slugHit || nameHit || companyHit || sponsorHit)) continue;
    seen.add(key);
    fda.push(event);
  }
  return { trials, fda };
}

export function entityNameFromHtml(html, urlPath) {
  const parsed = parseCalendarUrl(urlPath);
  const stored = String(html || "").match(/data-calendar-name="([^"]*)"/);
  if (stored) return decodeBasic(stored[1]);
  const heading = String(html || "").match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1 = heading ? stripTags(heading[1]) : "";
  if (!parsed) return h1;
  if (parsed.kind === "drug") return h1.replace(/:\s*trial readouts.*$/i, "").trim() || parsed.slug;
  if (parsed.kind === "sponsor") return h1.replace(/\s+trials, drugs and catalysts$/i, "").trim() || parsed.slug;
  if (parsed.kind === "company") {
    const intro = String(html || "").match(/<\/h1>\s*<p>([\s\S]*?)<\/p>/i);
    const named = intro ? stripTags(intro[1]).match(/^(.+?):\s/) : null;
    if (named) return `${named[1].trim()} (${parsed.slug})`;
    return parsed.slug;
  }
  if (parsed.kind === "alternative") return h1.replace(/^Alternatives to\s+/i, "").trim() || parsed.slug;
  return h1 || parsed.slug;
}

function nav(kind) {
  const items = [
    ["../../", "Readout calendar"],
    ["../../fda/", "FDA decisions"],
    ["../../drug/", "Drugs"],
    ["../../condition/", "Disease areas"],
    ["../../company/", "Companies"],
    ["../../month/", "Months"],
  ];
  if (kind === "sponsor" || kind === "modality" || kind === "mechanism" || kind === "alternative") {
    items.push(
      ["../../sponsor/", "Sponsors"],
      ["../../modality/", "Modalities"],
      ["../../alternative/", "Alternatives"],
      ["../../mechanism/", "Mechanisms"],
    );
  }
  return `${items.map(([href, label]) => `<a href="${href}">${esc(label)}</a>`).join(" / ")} / <a href="https://app.biocat.ai/">Sign in</a>`;
}

function titleFor(kind, name) {
  if (kind === "drug") return `${name} clinical trial readouts and FDA decisions`;
  if (kind === "sponsor") return `${name} clinical trials and catalysts`;
  if (kind === "company") return `${name} catalysts: trial readouts and FDA decisions`;
  if (kind === "alternative") return `Alternatives to ${name}`;
  if (kind === "mechanism") return `${name} drugs`;
  if (kind === "modality") return `${name} drugs and trials`;
  return `${name} calendar`;
}

function headingFor(kind, name) {
  if (kind === "drug") return `${name}: trial readouts and FDA decisions`;
  if (kind === "sponsor") return `${name} trials, drugs and catalysts`;
  if (kind === "company") return `${name} upcoming catalysts`;
  if (kind === "alternative") return `Alternatives to ${name}`;
  return name;
}

export function archiveStatement(kind, name) {
  const parent = KIND_PARENT[kind] || { noun: "calendar entry" };
  if (kind === "alternative") return `There are no current events for this drug.`;
  return `There are no current events for this ${parent.noun}.`;
}

function readoutTable(trials) {
  if (!trials.length) return "";
  const rows = trials.map((trial) => {
    const est = trial.estimated ? " <small>est.</small>" : "";
    return `<tr><td>${esc(trial.date)}${est}</td><td>${esc(trial.phase)}</td><td>${esc(trial.sponsor)}</td><td><a href="https://clinicaltrials.gov/study/${esc(trial.nct)}">${esc(trial.nct)}</a> ${esc((trial.title || "").slice(0, 160))}</td><td>${esc((trial.conditions || "").slice(0, 100))}</td><td>${esc(trial.status || "")}</td><td>${esc(trial.enrollment || "")}</td></tr>`;
  });
  return `<h2>Readouts still in this dataset</h2><div class="archive-scroll"><table><thead><tr><th>Readout</th><th>Phase</th><th>Sponsor</th><th>Trial</th><th>Conditions</th><th>Status</th><th>Enrollment</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

function fdaTable(events) {
  if (!events.length) return "";
  const rows = events.map((event) => {
    const source = event.url ? `<a href="${esc(event.url)}">${esc((event.title || event.url).slice(0, 170))}</a>` : esc(event.title || "");
    return `<tr><td>${esc(event.date)}</td><td><span class=tag>${esc(event.kind || "")}</span></td><td>${esc(event.status || "")}</td><td>${esc(event.company || "")}</td><td>${esc(event.drugName || "")}</td><td>${source}</td></tr>`;
  });
  return `<h2>FDA events still in this dataset</h2><div class="archive-scroll"><table><thead><tr><th>Date</th><th>Event</th><th>Status</th><th>Company</th><th>Drug</th><th>Source</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

export function renderArchivePage({ kind, slug, name, generatedAt, successor = null, trials = [], fda = [] }) {
  const path = slug ? `/calendar/${kind}/${slug}/` : `/calendar/${kind}/`;
  const parentHref = slug ? `../../${kind}/` : "../";
  const parent = KIND_PARENT[kind] || { href: parentHref, label: "readout calendar", noun: "calendar entry" };
  const safeName = name || slug || kind;
  const statement = archiveStatement(kind, safeName);
  const description = `${safeName}: no current events in this calendar. Not medical advice.`;
  const successorHtml = successor
    ? `<p>This calendar URL was replaced by <a href="../../${esc(successor.kind)}/${esc(successor.slug)}/">${esc(successor.name)}</a>.</p>`
    : "";
  const historyNote = trials.length || fda.length
    ? `<p>Past readouts or FDA events that are still in the published calendar data are listed below. No new dates or claims were added.</p>`
    : "";
  const body =
    `<h1>${esc(headingFor(kind, safeName))}</h1>` +
    `<p>${esc(statement)} This page is kept so the published URL stays available. ` +
    `<a href="${esc(parent.href || parentHref)}">See the ${esc(parent.label)}</a> or the ` +
    `<a href="../../">readout calendar</a>.</p>` +
    successorHtml +
    historyNote +
    `<!-- calendar-archive -->` +
    readoutTable(trials) +
    fdaTable(fda);
  const html = `<!doctype html>
<html lang="en" ${ARCHIVE_MARK} data-calendar-name="${esc(safeName)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titleFor(kind, safeName))} - BioCatalystFeed</title>
<meta name="description" content="${esc(description)}"><link rel="canonical" href="${esc(SITE + path)}">
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/style.css"><style>${CSS}</style>
</head>
<body><main style="max-width:1100px;margin:auto;padding:16px">
<p><a href="/">BioCatalystFeed</a> / ${nav(kind)}</p>
${body}
<p><small>Readout = ClinicalTrials.gov primary completion date (sponsor-reported; <small>est.</small> dates often slip; top-line
results usually follow weeks to months later). FDA events: PDUFA dates are extracted from company 8-K filings (SEC EDGAR) and are
company-disclosed and UNVERIFIED - read the filing; AdCom meetings come from Federal Register notices; approvals from Drugs@FDA
(openFDA); complete response letters from openFDA (published with a lag). Tickers are matched by name with a confidence score.
Generated ${esc(generatedAt || "")}. Same data: <code>bcf readouts search</code>, <code>bcf fda-decisions search</code>, MCP
<code>readout_calendar</code> / <code>fda_decisions</code>. Not investment advice. Not medical advice.</small></p>
</main></body></html>
`;
  return insertDigestSignup(html);
}

export function addArchiveSitemapUrls(xml, urls, lastmod) {
  let next = String(xml || "");
  if (!next.includes("</urlset>")) return next;
  const missing = [];
  for (const url of urls) {
    const loc = `${SITE}${url}`;
    if (next.includes(`<loc>${loc}</loc>`)) continue;
    missing.push(`<url><loc>${loc}</loc><lastmod>${esc(lastmod)}</lastmod></url>`);
  }
  if (!missing.length) return next;
  return next.replace("</urlset>", `${missing.join("")}</urlset>`);
}
