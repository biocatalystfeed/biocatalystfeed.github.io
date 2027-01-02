import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  DIGEST_ACTION,
  DIGEST_NOTE,
  DIGEST_TITLE,
  DIGEST_VALUE,
  TURNSTILE_ORIGIN,
  TURNSTILE_SCRIPT,
  TURNSTILE_WIDGET,
  digestSignupHtml,
  insertDigestSignup,
} from "../digest-signup.mjs";
import { renderSponsor } from "../entity-pages.mjs";

const root = path.resolve(import.meta.dirname, "../../..");

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function assertDigestForm(html, label) {
  assert.match(html, /<aside class="calendar-digest"/, label);
  assert.match(html, new RegExp(`<h2>${DIGEST_TITLE}</h2>`), label);
  assert.match(html, new RegExp(DIGEST_VALUE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), label);
  assert.match(html, /<form method="post" action="https:\/\/bcf-mcp\.lively-recipe-5a12\.workers\.dev\/digest\/subscribe">/, label);
  assert.match(
    html,
    /<input name="email" type="email" required autocomplete="email" aria-label="Email address" placeholder="you@example.com">/,
    label,
  );
  assert.match(html, /<button type="submit">Subscribe<\/button>/, label);
  assert.equal(html.includes(TURNSTILE_WIDGET), true, label);
  assert.ok(
    html.indexOf(TURNSTILE_WIDGET) < html.indexOf('<button type="submit">Subscribe</button>'),
    `${label}: Turnstile widget sits before the submit button`,
  );
  assert.equal((html.match(/https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/g) || []).length, 1, `${label}: Turnstile script loads once`);
  assert.equal(html.includes(TURNSTILE_SCRIPT), true, label);
  assert.match(html, new RegExp(DIGEST_NOTE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), label);
  assert.equal(html.split(DIGEST_ACTION).length - 1 >= 1, true, label);
  const digestAt = html.indexOf('class="calendar-digest"');
  const h1At = html.search(/<h1[\s>]/);
  const tableAt = html.indexOf("<table");
  assert.ok(h1At >= 0 && digestAt > h1At, `${label}: digest follows the heading`);
  if (tableAt >= 0) assert.ok(digestAt < tableAt, `${label}: digest sits above the calendar table`);
}

test("insertDigestSignup places one compact form after the intro and is idempotent", () => {
  const html =
    "<html><head><style>table{width:100%}</style></head><body><h1>Example</h1><p>Intro.</p><h2>Upcoming</h2><table></table></body></html>";
  const once = insertDigestSignup(html);
  const twice = insertDigestSignup(once);
  assert.equal(once, twice);
  assert.equal(once.match(/class="calendar-digest"/g).length, 1);
  assertDigestForm(once, "fixture");
  assert.ok(once.indexOf('class="calendar-digest"') < once.indexOf("<h2>Upcoming</h2>"));
});

test("sponsor pages keep the digest under the short intro, above long drug lists", () => {
  const html =
    "<h1>Akeso trials, drugs and catalysts</h1><p>Akeso: 65 trial readout(s).</p><p>Drugs: AK112, Paclitaxel.</p><p>Disease areas: Lung cancer.</p><p class=\"disclaimer\">Not medical advice.</p><h2>FDA decision events</h2><table></table>";
  const next = insertDigestSignup(html);
  assert.ok(next.indexOf('class="calendar-digest"') < next.indexOf("<p>Drugs:"));
  assert.ok(next.indexOf("<p>Akeso:") < next.indexOf('class="calendar-digest"'));
  assert.equal(insertDigestSignup(next), next);
});

test("CSP form-action permits the homepage digest endpoint when a policy is present", () => {
  const html =
    '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; form-action \'self\'"></head><body><h1>Example</h1><p>Intro.</p><table></table></body></html>';
  const next = insertDigestSignup(html);
  assert.match(next, /form-action 'self' https:\/\/bcf-mcp\.lively-recipe-5a12\.workers\.dev\/digest\/subscribe/);
  assert.match(next, new RegExp(`script-src[^"]*${TURNSTILE_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(next, new RegExp(`frame-src[^"]*${TURNSTILE_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
});

test("CSP connect-src permits Turnstile when that directive is present", () => {
  const html =
    '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; connect-src \'self\'; form-action \'self\'"></head><body><h1>Example</h1><p>Intro.</p><table></table></body></html>';
  const next = insertDigestSignup(html);
  assert.match(next, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.match(next, /connect-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.match(next, /frame-src https:\/\/challenges\.cloudflare\.com/);
  assert.equal(insertDigestSignup(next), next);
});

test("generated sponsor pages include the digest signup", () => {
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
  assertDigestForm(html, "renderSponsor");
});

test("published /calendar/ and generated subpages render the digest signup", () => {
  const pages = [
    "calendar/index.html",
    "calendar/fda/index.html",
    "calendar/drug/ozempic/index.html",
    "calendar/company/MRNA/index.html",
    "calendar/sponsor/akeso/index.html",
    "calendar/condition/migraine/index.html",
    "calendar/month/2026-12/index.html",
    "calendar/mechanism/index.html",
    "calendar/modality/index.html",
    "calendar/alternative/index.html",
  ];
  for (const rel of pages) {
    assert.equal(fs.existsSync(path.join(root, rel)), true, rel);
    assertDigestForm(read(rel), rel);
  }
});

test("every calendar HTML page includes the digest form and calendar.ics is unchanged", () => {
  const missing = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "index.html") {
        const html = fs.readFileSync(full, "utf8");
        if (!html.includes(digestSignupHtml())) missing.push(full);
        if ((html.match(/class="calendar-digest"/g) || []).length !== 1) missing.push(`${full} (count)`);
        if ((html.match(/https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/g) || []).length !== 1) {
          missing.push(`${full} (turnstile script)`);
        }
        if (!html.includes(TURNSTILE_WIDGET)) missing.push(`${full} (turnstile widget)`);
      }
    }
  }
  walk(path.join(root, "calendar"));
  assert.deepEqual(missing, []);

  const ics = read("calendar/calendar.ics");
  assert.match(ics, /^BEGIN:VCALENDAR/m);
  assert.doesNotMatch(ics, /digest\/subscribe|calendar-digest|Weekly regulatory digest/);
  const tickerIcs = path.join(root, "calendar/company/MRNA/calendar.ics");
  if (fs.existsSync(tickerIcs)) {
    const feed = fs.readFileSync(tickerIcs, "utf8");
    assert.match(feed, /^BEGIN:VCALENDAR/m);
    assert.doesNotMatch(feed, /digest\/subscribe|calendar-digest/);
  }
});
