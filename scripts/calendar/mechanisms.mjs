// Curated mechanism (drug class / target) matching.
//
// A drug page is listed only when its name matches a name on the class list.
// Matching is the whole name or a whole name inside a combination ("dapagliflozin"
// matches "baxdrostat/dapagliflozin"). A shorter token that is only part of a
// longer token does not match ("ibrutinib" does not match "remibrutinib").
// Trial titles are not read. Classes with fewer than the minimum number of
// matching drug pages are not returned.

import { readFileSync } from "node:fs";

export function normalizeMechanismName(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/&amp;/g, " and ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function prepareMechanismCatalog(catalog) {
  const list = Array.isArray(catalog) ? catalog : [];
  const used = new Set();
  const classes = [];
  for (const item of list) {
    const slug = String(item?.slug || "").trim();
    const label = String(item?.label || "").trim();
    if (!slug || !label || used.has(slug)) continue;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) continue;
    const names = [];
    const seen = new Set();
    for (const name of item.names || []) {
      const key = normalizeMechanismName(name);
      if (key.length < 4 || seen.has(key)) continue;
      seen.add(key);
      names.push(key);
    }
    if (!names.length) continue;
    used.add(slug);
    classes.push({ slug, label, names });
  }
  return classes;
}

export function loadMechanismCatalog(raw) {
  const data = raw ?? JSON.parse(readFileSync(new URL("./data/mechanisms.json", import.meta.url), "utf8"));
  return prepareMechanismCatalog(data.classes || data);
}

export function mechanismSlugsForName(name, catalog) {
  const hay = ` ${normalizeMechanismName(name)} `;
  if (hay.trim() === "") return [];
  const hits = [];
  for (const item of catalog || []) {
    if (item.names.some((key) => hay.includes(` ${key} `))) hits.push(item.slug);
  }
  return hits;
}

export function isOnOrAfter(date, today) {
  const value = String(date || "").trim();
  const start = String(today || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10) >= start;
  if (/^\d{4}-\d{2}$/.test(value)) return value >= start.slice(0, 7);
  return false;
}

function asSet(value) {
  return value instanceof Set ? value : new Set(value || []);
}

function involvesDrug(drug, trial) {
  if (drug.ncts.has(trial.nct)) return true;
  return (trial.drugSlugs || []).includes(drug.slug);
}

function dedupeEvents(events) {
  const seen = new Set();
  const out = [];
  for (const event of events || []) {
    const key = `${event.date}|${event.kind}|${event.drugSlug}|${event.url}|${event.company}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(event);
  }
  return out;
}

export function planMechanisms({ drugs, trials, fda, today, months, companies, catalog, minDrugs = 3 }) {
  const prepared = prepareMechanismCatalog(catalog);
  const monthSet = months == null ? null : (months instanceof Set ? months : new Set(months));
  const companyByTicker = new Map((companies || []).map((company) => [company.ticker, company]));
  const buckets = new Map(prepared.map((item) => [item.slug, []]));
  for (const drug of drugs || []) {
    if (drug.junk || !drug.slug || !drug.name) continue;
    const record = { ...drug, ncts: asSet(drug.ncts) };
    for (const slug of mechanismSlugsForName(record.name, prepared)) {
      const list = buckets.get(slug);
      if (list && !list.some((item) => item.slug === record.slug)) list.push(record);
    }
  }

  const events = dedupeEvents(fda);
  const pages = [];
  for (const item of prepared) {
    const unique = buckets.get(item.slug) || [];
    if (unique.length < minDrugs) continue;
    const rows = unique.map((drug) => {
      const drugTrials = (trials || []).filter((trial) => involvesDrug(drug, trial));
      const tickers = new Set();
      for (const trial of drugTrials) {
        if (trial.ticker) tickers.add(trial.ticker);
      }
      for (const event of events) {
        if (event.ticker && event.drugSlug === drug.slug) tickers.add(event.ticker);
      }
      const companyPages = [...tickers].sort().map((ticker) => ({
        ticker,
        name: companyByTicker.get(ticker)?.name || "",
      }));
      const seenMonths = new Set();
      const readouts = [];
      for (const trial of drugTrials) {
        if (!isOnOrAfter(trial.date, today)) continue;
        const month = String(trial.date).slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(month) || seenMonths.has(month)) continue;
        if (monthSet && !monthSet.has(month)) continue;
        seenMonths.add(month);
        readouts.push(month);
      }
      readouts.sort();
      return {
        slug: drug.slug,
        name: drug.name,
        modality: drug.modality || null,
        count: drugTrials.length,
        companies: companyPages,
        readouts,
      };
    }).sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));
    const memberSlugs = new Set(rows.map((row) => row.slug));
    const upcoming = events
      .filter((event) => memberSlugs.has(event.drugSlug) && isOnOrAfter(event.date, today))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.drugName || "").localeCompare(String(b.drugName || "")));
    pages.push({ slug: item.slug, label: item.label, drugs: rows, fda: upcoming });
  }
  pages.sort((a, b) => a.label.localeCompare(b.label));

  const bySlug = new Map();
  for (const page of pages) {
    for (const drug of page.drugs) {
      if (!bySlug.has(drug.slug)) bySlug.set(drug.slug, []);
      bySlug.get(drug.slug).push({ slug: page.slug, label: page.label });
    }
  }
  for (const list of bySlug.values()) list.sort((a, b) => a.label.localeCompare(b.label));
  return { pages, bySlug };
}
