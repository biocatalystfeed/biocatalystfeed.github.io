// After a weekly calendar refresh, keep previously published calendar URLs.
//
// The private full-site renderer rewrites company, drug, and disease-area HTML and
// drops a page when that entity has no event in the current window. This script
// compares the previously published calendar URL list with the files now on disk.
// Any missing URL is flagged and written back as an archive page instead of being
// left as a 404. Search-impression data is not available inside the refresh unless
// a JSON file is passed with --impressions; without that file the check flags every
// deletion and says so.
//
// Does not read or write calendar/calendar.ics or calendar/calendar.json.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  SITE,
  addArchiveSitemapUrls,
  calendarPagePath,
  collectPublishedRecords,
  entityNameFromHtml,
  findSuccessor,
  successorFromPublishedHtml,
  isArchiveHtml,
  isEntityCalendarUrl,
  parseCalendarUrl,
  recordsForArchive,
  renderArchivePage,
} from "./archive-pages.mjs";

const repo = path.resolve(import.meta.dirname, "../..");
const calendar = path.join(repo, "calendar");
const publishedFile = path.join(calendar, "published-urls.json");

function read(file) {
  return fs.readFileSync(file, "utf8");
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function walkHtml(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkHtml(full, files);
    else if (entry.name === "index.html") files.push(full);
  }
  return files;
}

export function currentCalendarUrls(root = calendar) {
  return walkHtml(root)
    .map((file) => calendarPagePath(path.relative(repo, file)))
    .filter(Boolean)
    .sort();
}

export function loadPublishedUrls(file = publishedFile) {
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(read(file));
  const urls = Array.isArray(data) ? data : data.urls || [];
  return [...new Set(urls.map(String))].sort();
}

export function savePublishedUrls(urls, file = publishedFile) {
  const unique = [...new Set(urls)].sort();
  write(file, `${JSON.stringify({ urls: unique }, null, 2)}\n`);
  return unique;
}

function gitShow(rev, filePath) {
  try {
    return execFileSync("git", ["show", `${rev}:${filePath}`], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

function gitCalendarUrls(rev) {
  try {
    const out = execFileSync("git", ["ls-tree", "-r", "--name-only", rev, "calendar"], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split("\n")
      .map((line) => calendarPagePath(line))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function htmlForUrl(urlPath, baselineRev) {
  const rel = `${urlPath.replace(/^\//, "")}index.html`;
  const live = path.join(repo, rel);
  if (fs.existsSync(live)) return read(live);
  if (baselineRev) return gitShow(baselineRev, rel);
  return "";
}

function impressionMap(file) {
  if (!file) return null;
  const data = JSON.parse(read(file));
  const rows = Array.isArray(data) ? data : data.rows || data.pages || [];
  const map = new Map();
  for (const row of rows) {
    const page = row.page || row.url || (Array.isArray(row.keys) ? row.keys[0] : "");
    if (!page) continue;
    const pathOnly = String(page).replace(/^https?:\/\/[^/]+/, "");
    map.set(pathOnly.endsWith("/") ? pathOnly : `${pathOnly}/`, {
      impressions: Number(row.impressions || 0),
      clicks: Number(row.clicks || 0),
    });
  }
  return map;
}

function generatedAtNow() {
  const jsonFile = path.join(calendar, "calendar.json");
  if (!fs.existsSync(jsonFile)) return "";
  try {
    return JSON.parse(read(jsonFile)).generated_at || "";
  } catch {
    return "";
  }
}

export function findDeletedCalendarUrls({ published, current }) {
  const have = new Set(current);
  return published.filter((url) => isEntityCalendarUrl(url) && !have.has(url)).sort();
}

export function groupUrlsByType(urls) {
  const groups = {};
  for (const url of urls) {
    const parsed = parseCalendarUrl(url);
    const kind = parsed ? parsed.kind : "other";
    if (!groups[kind]) groups[kind] = [];
    groups[kind].push(url);
  }
  return groups;
}

function currentPageMap() {
  const pages = new Map();
  for (const url of currentCalendarUrls()) {
    const file = path.join(repo, url.replace(/^\//, ""), "index.html");
    if (fs.existsSync(file)) pages.set(url, read(file));
  }
  return pages;
}

export function preserveCalendarUrls({
  baselineRev = "",
  impressionsFile = "",
  writePages = true,
} = {}) {
  const current = currentCalendarUrls();
  const previousPublished = loadPublishedUrls();
  const published = new Set(previousPublished);
  for (const url of current) published.add(url);
  if (baselineRev) {
    for (const url of gitCalendarUrls(baselineRev)) published.add(url);
  }
  const publishedList = [...published].sort();
  const liveCurrent = current.filter((url) => {
    const file = path.join(repo, url.replace(/^\//, ""), "index.html");
    return fs.existsSync(file) && !isArchiveHtml(read(file));
  });
  const previousSet = previousPublished.length ? previousPublished : publishedList;
  const removedFromPrevious = findDeletedCalendarUrls({ published: previousSet, current: liveCurrent });
  const deleted = findDeletedCalendarUrls({ published: publishedList, current });
  const impressions = impressionMap(impressionsFile);
  const generatedAt = generatedAtNow();
  const lastmod = (generatedAt || "").slice(0, 10);
  const pages = currentPageMap();
  const records = collectPublishedRecords(pages);
  const baselineUrls = baselineRev ? gitCalendarUrls(baselineRev) : previousSet;
  const addedUrls = liveCurrent.filter((url) => !baselineUrls.includes(url));
  const flagged = [];
  const rewrite = new Set(deleted);

  for (const url of current) {
    const file = path.join(repo, url.replace(/^\//, ""), "index.html");
    if (fs.existsSync(file) && isArchiveHtml(read(file))) rewrite.add(url);
  }

  for (const url of [...rewrite].sort()) {
    const parsed = parseCalendarUrl(url);
    const live = pages.get(url) || "";
    const baselineHtml = baselineRev ? gitShow(baselineRev, `${url.replace(/^\//, "")}index.html`) : "";
    const sourceHtml = baselineHtml || (live && !isArchiveHtml(live) ? live : "");
    const name = sourceHtml ? entityNameFromHtml(sourceHtml, url) : parsed.slug || parsed.kind;
    const successor = sourceHtml
      ? findSuccessor({ oldUrl: url, oldHtml: sourceHtml, currentPages: pages, addedUrls })
        || successorFromPublishedHtml(sourceHtml, pages)
      : null;
    const kept = sourceHtml ? recordsForArchive({ oldHtml: sourceHtml, name, slug: parsed.slug, kind: parsed.kind, records }) : { trials: [], fda: [] };
    const stats = impressions ? impressions.get(url) || { impressions: 0, clicks: 0 } : null;
    flagged.push({
      url,
      type: parsed.kind,
      name,
      successor: successor ? successor.url : null,
      successorName: successor ? successor.name : null,
      records: kept.trials.length + kept.fda.length,
      impressions: stats ? stats.impressions : null,
      clicks: stats ? stats.clicks : null,
      hadImpressions: stats ? stats.impressions > 0 : null,
    });
    if (!writePages) continue;
    const file = path.join(repo, url.replace(/^\//, ""), "index.html");
    if (fs.existsSync(file) && !isArchiveHtml(read(file))) continue;
    write(file, renderArchivePage({ ...parsed, name, generatedAt, successor, trials: kept.trials, fda: kept.fda }));
  }

  const sitemapUrls = [...rewrite];
  if (writePages && sitemapUrls.length) {
    for (const file of [path.join(calendar, "sitemap.xml"), path.join(repo, "sitemap.xml")]) {
      if (!fs.existsSync(file)) continue;
      write(file, addArchiveSitemapUrls(read(file), sitemapUrls, lastmod || "1970-01-01"));
    }
  }

  const after = writePages ? currentCalendarUrls() : current;
  const stillMissing = findDeletedCalendarUrls({ published: publishedList, current: after });
  if (writePages) savePublishedUrls([...publishedList, ...after]);

  const impressionNote = impressions
    ? "Search-impression data was provided to this check."
    : "Search-impression data is not available inside the refresh. Every previously published calendar URL that the refresh would delete is flagged.";

  return {
    published: publishedList.length,
    current: after.length,
    deleted: flagged,
    removedFromPrevious,
    removedByType: groupUrlsByType(removedFromPrevious),
    previousCount: previousSet.filter((url) => isEntityCalendarUrl(url)).length,
    liveCount: liveCurrent.filter((url) => isEntityCalendarUrl(url)).length,
    stillMissing,
    impressionNote,
    impressionsAvailable: Boolean(impressions),
    site: SITE,
  };
}

function parseArgs(argv) {
  const opts = { baselineRev: "", impressionsFile: "", writePages: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--baseline") opts.baselineRev = argv[++i] || "";
    else if (arg === "--impressions") opts.impressionsFile = argv[++i] || "";
    else if (arg === "--dry-run") opts.writePages = false;
  }
  return opts;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const report = preserveCalendarUrls(parseArgs(process.argv.slice(2)));
  console.log(report.impressionNote);
  console.log(`Previous published entity URLs: ${report.previousCount}. Live entity URLs now: ${report.liveCount}.`);
  const types = Object.keys(report.removedByType).sort();
  if (!types.length) {
    console.log("No previously published calendar URL was removed from the live set.");
  } else {
    console.log("Removed URLs by type:");
    for (const type of types) {
      const urls = report.removedByType[type];
      console.log(`${type}: ${urls.length}`);
      for (const url of urls) console.log(`- ${url}`);
    }
  }
  if (!report.deleted.length) {
    console.log("No previously published calendar URL is missing.");
  } else {
    console.log(`Flagged ${report.deleted.length} previously published calendar URL(s) kept as archive pages:`);
    for (const row of report.deleted) {
      const extra =
        row.impressions == null
          ? ""
          : ` (${row.impressions} impression(s), ${row.clicks} click(s)${row.hadImpressions ? "; had search impressions" : ""})`;
      const succ = row.successor ? `; successor ${row.successor}` : "";
      const rec = row.records ? `; ${row.records} existing record(s)` : "";
      console.log(`- ${row.url}${extra}${succ}${rec}`);
    }
  }
  if (report.stillMissing.length) {
    console.error(`Still missing: ${report.stillMissing.join(", ")}`);
    process.exitCode = 1;
  }
}
