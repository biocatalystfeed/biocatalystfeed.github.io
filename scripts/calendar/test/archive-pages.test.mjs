import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ARCHIVE_MARK,
  addArchiveSitemapUrls,
  entityNameFromHtml,
  isArchiveHtml,
  parseCalendarUrl,
  renderArchivePage,
  successorFromPublishedHtml,
} from "../archive-pages.mjs";
import { TURNSTILE_SCRIPT, TURNSTILE_WIDGET, digestSignupHtml } from "../digest-signup.mjs";
import { findDeletedCalendarUrls, groupUrlsByType } from "../preserve-calendar-urls.mjs";

const root = path.resolve(import.meta.dirname, "../../..");

const RESTORED = [
  "/calendar/drug/raloxifene/",
  "/calendar/drug/olatorepatide/",
  "/calendar/sponsor/cassava-sciences-inc/",
  "/calendar/drug/kn057/",
  "/calendar/drug/hsk47388/",
];

test("archive pages state there are no current events and do not redirect", () => {
  const html = renderArchivePage({
    kind: "drug",
    slug: "raloxifene",
    name: "Raloxifene",
    generatedAt: "2026-12-23T17:56:54Z",
  });
  assert.equal(isArchiveHtml(html), true);
  assert.match(html, /There are no current events for this drug\./);
  assert.match(html, /href="\.\.\/\.\.\/drug\/"/);
  assert.match(html, /href="\.\.\/\.\.\/"/);
  assert.match(html, /<link rel="canonical" href="https:\/\/biocat\.ai\/calendar\/drug\/raloxifene\/">/);
  assert.match(html, new RegExp(ARCHIVE_MARK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(html.includes(digestSignupHtml()), true);
  assert.equal(html.includes(TURNSTILE_WIDGET), true);
  assert.equal(html.includes(TURNSTILE_SCRIPT), true);
  assert.doesNotMatch(html, /http-equiv=["']refresh["']/i);
  assert.doesNotMatch(html, /window\.location|location\.href|location\.replace/i);
  assert.doesNotMatch(html, /<table/i);
  assert.doesNotMatch(html, /NCT\d+/);
  assert.doesNotMatch(html, /2026-12-18/);
});

test("a renamed calendar URL stays as a page that names and links the successor", () => {
  const html = renderArchivePage({
    kind: "sponsor",
    slug: "cassava-sciences-inc",
    name: "Cassava Sciences, Inc.",
    generatedAt: "2026-12-23T17:56:54Z",
    successor: { kind: "sponsor", slug: "filana-therapeutics-inc-flna", name: "Filana Therapeutics, Inc. FLNA" },
  });
  assert.match(html, /replaced by <a href="\.\.\/\.\.\/sponsor\/filana-therapeutics-inc-flna\/">Filana Therapeutics, Inc\. FLNA<\/a>/);
  assert.doesNotMatch(html, /http-equiv=["']refresh["']/i);
  assert.match(html, /href="\.\.\/\.\.\/sponsor\/"/);
});

test("archive pages may list past records that are still in the published data", () => {
  const html = renderArchivePage({
    kind: "drug",
    slug: "kn057",
    name: "KN057",
    generatedAt: "2026-12-23T17:56:54Z",
    trials: [{
      nct: "NCT06747416",
      date: "2026-09-02",
      estimated: true,
      phase: "P2",
      sponsor: "Suzhou Alphamab Co., Ltd.",
      title: "KN057 Multiple Dose Study in Patients with Hemophilia a or Hemophilia B with or Without Inhibitors",
      conditions: "Hemophilia a and B",
      status: "not yet recruiting",
      enrollment: "24",
    }],
  });
  assert.match(html, /There are no current events for this drug\./);
  assert.match(html, /NCT06747416/);
  assert.match(html, /2026-09-02/);
  assert.doesNotMatch(html, /NCT06062810/);
});

test("sponsor archive pages name the sponsor and keep the digest signup", () => {
  const html = renderArchivePage({
    kind: "sponsor",
    slug: "cassava-sciences-inc",
    name: "Cassava Sciences, Inc.",
    generatedAt: "2026-12-23T17:56:54Z",
  });
  assert.match(html, /There are no current events for this sponsor\./);
  assert.match(html, /href="\.\.\/\.\.\/sponsor\/"/);
  assert.equal(html.includes(digestSignupHtml()), true);
  assert.equal(html.includes(TURNSTILE_WIDGET), true);
  assert.equal(html.includes(TURNSTILE_SCRIPT), true);
  assert.doesNotMatch(html, /http-equiv=["']refresh["']/i);
});

test("entity names come from the previously published page, not from invented labels", () => {
  assert.equal(
    entityNameFromHtml("<h1>Raloxifene: trial readouts and FDA decisions</h1>", "/calendar/drug/raloxifene/"),
    "Raloxifene",
  );
  assert.equal(
    entityNameFromHtml("<h1>Cassava Sciences, Inc. trials, drugs and catalysts</h1>", "/calendar/sponsor/cassava-sciences-inc/"),
    "Cassava Sciences, Inc.",
  );
  assert.equal(
    entityNameFromHtml("<h1>FULC upcoming catalysts</h1><p>Fulcrum Therapeutics: 0 upcoming</p>", "/calendar/company/FULC/"),
    "Fulcrum Therapeutics (FULC)",
  );
  assert.deepEqual(parseCalendarUrl("/calendar/drug/kn057/"), {
    kind: "drug",
    slug: "kn057",
    path: "/calendar/drug/kn057/",
    index: false,
  });
});

test("the refresh check flags every previously published entity URL that is missing", () => {
  const deleted = findDeletedCalendarUrls({
    published: [
      "/calendar/",
      "/calendar/drug/",
      "/calendar/drug/raloxifene/",
      "/calendar/drug/pembrolizumab/",
      "/calendar/sponsor/cassava-sciences-inc/",
    ],
    current: ["/calendar/", "/calendar/drug/", "/calendar/drug/pembrolizumab/"],
  });
  assert.deepEqual(deleted, ["/calendar/drug/raloxifene/", "/calendar/sponsor/cassava-sciences-inc/"]);
  assert.deepEqual(groupUrlsByType(deleted), {
    drug: ["/calendar/drug/raloxifene/"],
    sponsor: ["/calendar/sponsor/cassava-sciences-inc/"],
  });
});

test("a rewritten archive keeps a previously published successor while that page is live", () => {
  const previous =
    '<p>This calendar URL was replaced by <a href="../../sponsor/filana-therapeutics-inc-flna/">Filana Therapeutics, Inc. FLNA</a>.</p>';
  const pages = new Map([
    ["/calendar/sponsor/filana-therapeutics-inc-flna/", "<h1>Filana Therapeutics, Inc. FLNA trials, drugs and catalysts</h1>"],
  ]);
  assert.deepEqual(successorFromPublishedHtml(previous, pages), {
    url: "/calendar/sponsor/filana-therapeutics-inc-flna/",
    kind: "sponsor",
    slug: "filana-therapeutics-inc-flna",
    name: "Filana Therapeutics, Inc. FLNA",
  });
  pages.set(
    "/calendar/sponsor/filana-therapeutics-inc-flna/",
    '<html data-calendar-archive="true"><h1>Filana</h1></html>',
  );
  assert.equal(successorFromPublishedHtml(previous, pages), null);
});

test("archive sitemap entries are added once and kept", () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://biocat.ai/</loc></url></urlset>\n';
  const once = addArchiveSitemapUrls(xml, ["/calendar/drug/raloxifene/"], "2026-12-23");
  const twice = addArchiveSitemapUrls(once, ["/calendar/drug/raloxifene/"], "2026-12-23");
  assert.equal(once, twice);
  assert.match(once, /<loc>https:\/\/biocat\.ai\/calendar\/drug\/raloxifene\/<\/loc><lastmod>2026-12-23<\/lastmod>/);
});

test("the five named URLs and the other Dec 23 deletions are archive pages in the sitemap", () => {
  const published = JSON.parse(fs.readFileSync(path.join(root, "calendar/published-urls.json"), "utf8")).urls;
  const sitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
  const calendarSitemap = fs.readFileSync(path.join(root, "calendar/sitemap.xml"), "utf8");
  for (const url of RESTORED) {
    const file = path.join(root, url.replace(/^\//, ""), "index.html");
    assert.equal(fs.existsSync(file), true, url);
    const html = fs.readFileSync(file, "utf8");
    assert.equal(isArchiveHtml(html), true, url);
    assert.match(html, /There are no current events/);
    assert.equal(html.includes(digestSignupHtml()), true, url);
    assert.equal(html.includes(TURNSTILE_WIDGET), true, url);
    assert.equal(html.includes(TURNSTILE_SCRIPT), true, url);
    assert.doesNotMatch(html, /http-equiv=["']refresh["']/i);
  }
  const cassava = fs.readFileSync(path.join(root, "calendar/sponsor/cassava-sciences-inc/index.html"), "utf8");
  assert.match(cassava, /filana-therapeutics-inc-flna/);
  assert.match(cassava, /Filana Therapeutics/);
  const kn057 = fs.readFileSync(path.join(root, "calendar/drug/kn057/index.html"), "utf8");
  assert.match(kn057, /NCT06747416/);
  const askb = fs.readFileSync(path.join(root, "calendar/drug/askb589/index.html"), "utf8");
  assert.doesNotMatch(askb, /NCT06206733/);
  for (const url of RESTORED) {
    const html = fs.readFileSync(path.join(root, url.replace(/^\//, ""), "index.html"), "utf8");
    assert.equal(published.includes(url), true, url);
    assert.match(sitemap, new RegExp(`<loc>https://biocat\\.ai${url}</loc>`));
    assert.match(calendarSitemap, new RegExp(`<loc>https://biocat\\.ai${url}</loc>`));
  }
  const deleted = published.filter((url) => {
    if (!/^\/calendar\/[^/]+\/[^/]+\/$/.test(url)) return false;
    return !fs.existsSync(path.join(root, url.replace(/^\//, ""), "index.html"));
  });
  assert.deepEqual(deleted, []);
});

test("live calendar pages with current events are not archive pages", () => {
  const html = fs.readFileSync(path.join(root, "calendar/drug/pembrolizumab/index.html"), "utf8");
  assert.equal(isArchiveHtml(html), false);
  assert.match(html, /upcoming industry Phase 2\/3 readout/);
});

test("preserve-calendar-urls does not rewrite calendar.ics or calendar.json", () => {
  const ics = fs.readFileSync(path.join(root, "calendar/calendar.ics"));
  const json = fs.readFileSync(path.join(root, "calendar/calendar.json"));
  assert.equal(ics.includes(Buffer.from("calendar-archive")), false);
  const parsed = JSON.parse(json.toString("utf8"));
  assert.equal(parsed.generated_at, "2026-12-30T17:53:49Z");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-archive-"));
  fs.writeFileSync(path.join(tmp, "keep.txt"), "ok");
  assert.equal(fs.readFileSync(path.join(root, "calendar/calendar.ics")).equals(ics), true);
  assert.equal(fs.readFileSync(path.join(root, "calendar/calendar.json")).equals(json), true);
});
