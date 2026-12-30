import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  APP_HOME,
  applyAppLinks,
  insertSignInNav,
  insertTrackThis,
  trackHref,
  trackParamsForPath,
} from "../app-links.mjs";
import { renderArchivePage } from "../archive-pages.mjs";
import { renderSponsor } from "../entity-pages.mjs";

const root = path.resolve(import.meta.dirname, "../../..");

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

test("track URLs encode drug, company, disease, and FDA values", () => {
  assert.equal(
    trackHref({ drug: "Wegovy HD", label: "Wegovy HD" }),
    "https://app.biocat.ai/track?drug=Wegovy%20HD&label=Wegovy%20HD",
  );
  assert.equal(
    trackHref({ company: "LLY", label: "Eli Lilly and Company" }),
    "https://app.biocat.ai/track?company=LLY&label=Eli%20Lilly%20and%20Company",
  );
  assert.equal(
    trackHref({ disease: "Obesity", label: "Obesity" }),
    "https://app.biocat.ai/track?disease=Obesity&label=Obesity",
  );
  assert.equal(
    trackHref({ type: "pdufa", label: "FDA decision dates" }),
    "https://app.biocat.ai/track?type=pdufa&label=FDA%20decision%20dates",
  );
  assert.equal(
    trackHref({ type: "adcom", label: "FDA advisory committee dates" }),
    "https://app.biocat.ai/track?type=adcom&label=FDA%20advisory%20committee%20dates",
  );
});

test("page paths map to the specified track query params", () => {
  const drug = "<h1>WEGOVY: trial readouts and FDA decisions</h1>";
  assert.deepEqual(trackParamsForPath("/calendar/drug/wegovy/", drug), { drug: "WEGOVY", label: "WEGOVY" });
  const company = "<h1>LLY upcoming catalysts</h1><p>Eli Lilly and Company: 5 upcoming</p>";
  assert.deepEqual(trackParamsForPath("/calendar/company/LLY/", company), {
    company: "LLY",
    label: "Eli Lilly and Company",
  });
  const disease = "<h1>Obesity clinical trials and catalysts</h1>";
  assert.deepEqual(trackParamsForPath("/calendar/condition/obesity/", disease), {
    disease: "Obesity",
    label: "Obesity",
  });
  assert.deepEqual(trackParamsForPath("/calendar/fda/", "<h1>FDA decision calendar</h1>"), {
    type: "pdufa",
    label: "FDA decision dates",
  });
  assert.deepEqual(trackParamsForPath("/calendar/fda/", "<h1>FDA AdCom calendar</h1>"), {
    type: "adcom",
    label: "FDA advisory committee dates",
  });
  assert.equal(trackParamsForPath("/calendar/drug/", "<h1>Drugs</h1>"), null);
  assert.equal(trackParamsForPath("/calendar/company/", "<h1>Companies</h1>"), null);
});

test("Track this sits after the title, uses nofollow, and stays off archive pages", () => {
  const live =
    '<html lang="en"><body><main><p><a href="/">BioCatalystFeed</a></p><h1>WEGOVY: trial readouts and FDA decisions</h1><p>Intro.</p></main></body></html>';
  const once = applyAppLinks(live, "/calendar/drug/wegovy/");
  const twice = applyAppLinks(once, "/calendar/drug/wegovy/");
  assert.equal(once, twice);
  assert.match(once, /<h1>WEGOVY: trial readouts and FDA decisions<\/h1><p class="track-this-wrap"><a class="track-this" href="https:\/\/app\.biocat\.ai\/track\?drug=WEGOVY&amp;label=WEGOVY" rel="nofollow">Track this<\/a><\/p>/);
  assert.match(once, /href="https:\/\/app\.biocat\.ai\/">Sign in<\/a>/);
  assert.equal((once.match(/Track this/g) || []).length, 1);
  assert.equal((once.match(/>Sign in<\/a>/g) || []).length, 1);

  const archive = renderArchivePage({
    kind: "drug",
    slug: "vraylar",
    name: "VRAYLAR",
    generatedAt: "2026-12-30T17:53:49Z",
  });
  const archived = applyAppLinks(archive, "/calendar/drug/vraylar/");
  assert.match(archived, />Sign in<\/a>/);
  assert.doesNotMatch(archived, /Track this/);
  assert.equal(insertTrackThis(archived, "/calendar/drug/vraylar/"), archived);
});

test("generated sponsor pages include Sign in and skip Track this", () => {
  const html = renderSponsor(
    {
      slug: "example-sponsor",
      name: "Example Sponsor",
      company: null,
      trials: [
        {
          nct: "NCT1",
          date: "2026-12",
          estimated: true,
          phase: "P3",
          sponsor: "Example Sponsor",
          title: "Study one",
          conditions: "Influenza",
          status: "recruiting",
          enrollment: "100",
          drugSlugs: [],
        },
      ],
      drugs: [],
      areas: [],
      fda: [],
    },
    "2026-12-16T17:57:02Z",
    "2026-12-16",
  );
  assert.match(html, />Sign in<\/a>/);
  const next = applyAppLinks(html, "/calendar/sponsor/example-sponsor/");
  assert.match(next, />Sign in<\/a>/);
  assert.doesNotMatch(next, /Track this/);
});

test("published homepage, headlines, and sample calendar pages carry the dashboard links", () => {
  const home = read("index.html");
  assert.match(home, /Discord<\/a><a href="https:\/\/app\.biocat\.ai\/">Sign in<\/a>/);
  assert.match(home, /<a class="btn ghost" href="https:\/\/app\.biocat\.ai\/">Track catalysts free<\/a>/);
  assert.match(home, /pip install biocatalystfeed/);
  assert.match(home, />Get started<\/a>/);
  assert.match(home, /id="digest"/);
  assert.doesNotMatch(home, /Join the waitlist/);

  const headlines = read("headlines/index.html");
  assert.match(headlines, /href="https:\/\/app\.biocat\.ai\/">Sign in<\/a>/);
  assert.doesNotMatch(headlines, /Track this/);
  assert.doesNotMatch(headlines, /Track catalysts free/);

  for (const rel of ["terms/index.html", "privacy/index.html", "mcp/index.html"]) {
    assert.match(read(rel), /href="https:\/\/app\.biocat\.ai\/">Sign in<\/a>/, rel);
  }

  const samples = [
    ["calendar/drug/wegovy/index.html", /track\?drug=WEGOVY&amp;label=WEGOVY/],
    ["calendar/company/LLY/index.html", /track\?company=LLY&amp;label=Eli%20Lilly%20and%20Company/],
    ["calendar/condition/obesity/index.html", /track\?disease=Obesity&amp;label=Obesity/],
    ["calendar/fda/index.html", /track\?type=pdufa&amp;label=FDA%20decision%20dates/],
    ["calendar/month/2026-12/index.html", /track\?month=2026-12&amp;label=Biotech%20catalysts%20in%202026-12/],
  ];
  for (const [rel, href] of samples) {
    const html = read(rel);
    assert.match(html, />Sign in<\/a>/, rel);
    assert.match(html, /rel="nofollow">Track this<\/a>/, rel);
    assert.match(html, href, rel);
  }

  const retired = read("calendar/drug/vraylar/index.html");
  assert.match(retired, /data-calendar-archive="true"/);
  assert.match(retired, />Sign in<\/a>/);
  assert.doesNotMatch(retired, /Track this/);
  assert.equal(APP_HOME, "https://app.biocat.ai/");
});

test("every live calendar HTML page has Sign in, and listed live pages have Track this", () => {
  const missingSignIn = [];
  const missingTrack = [];
  const archiveTrack = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "index.html") {
        const html = fs.readFileSync(full, "utf8");
        const rel = path.relative(root, full).replace(/\\/g, "/");
        if (!html.includes(">Sign in</a>")) missingSignIn.push(rel);
        const archive = html.includes('data-calendar-archive="true"');
        const trackable =
          /^calendar\/(drug|company|condition)\/[^/]+\/index\.html$/.test(rel) ||
          /^calendar\/month\/\d{4}-\d{2}\/index\.html$/.test(rel) ||
          rel === "calendar/fda/index.html";
        if (archive && html.includes("Track this")) archiveTrack.push(rel);
        if (!archive && trackable && !html.includes('rel="nofollow">Track this</a>')) missingTrack.push(rel);
      }
    }
  }
  walk(path.join(root, "calendar"));
  assert.deepEqual(missingSignIn, []);
  assert.deepEqual(missingTrack, []);
  assert.deepEqual(archiveTrack, []);
});
