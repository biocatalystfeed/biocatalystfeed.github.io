import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { HEADLINE_WORD_MAX, wordCount } from "../copy.mjs";
import {
  biocatNewsUrl,
  calendarMechanismItems,
  dropCoveredCalendarItems,
  fetchCalendarMechanism,
  loadCalendarMechanismInputs,
  newsUrlForDrugs,
  parseFdaCalendar,
} from "../calendar-events.mjs";
import { buildHeadlines } from "../populate.mjs";
import { RULES, scoreItem, selectHeadlines, tierFor } from "../ranking.mjs";
import { SOURCES } from "../sources.mjs";
import { factualViolation } from "../text.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const TODAY = "2026-12-10";

function mechanismPage(slug, label, drugs) {
  const rows = drugs.map((drug) => `<tr><td><a href="../../drug/${drug.slug}/">${drug.name}</a></td><td>none</td><td>none</td></tr>`).join("");
  return { slug, html: `<h1>${label}</h1><table><tbody>${rows}</tbody></table>` };
}

function fdaRow({ date, kind, status, company, ticker = "", drugs, href, title, imprecise = "" }) {
  const dateCell = imprecise ? `${date} <small>(${imprecise})</small>` : date;
  const companyCell = ticker ? `${company} <b><a href="../company/${ticker}/">${ticker}</a></b>` : company;
  const drugCell = drugs.map((drug) => `<a href="../drug/${drug.slug}/">${drug.name}</a>`).join(" ");
  return `<tr><td>${dateCell}</td><td><span class=tag>${kind}</span></td><td>${status}</td><td>${companyCell}</td><td>${drugCell}</td><td><a href="${href}">${title}</a></td></tr>`;
}

function fdaDoc(rows) {
  return `<table><thead><tr><th>Date</th><th>Event</th><th>Status</th><th>Company</th><th>Drug</th><th>Source</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

const glp = mechanismPage("glp-1-receptor-agonist", "GLP-1 receptor agonist", [
  { slug: "ozempic", name: "Ozempic" },
  { slug: "rybelsus", name: "Rybelsus" },
  { slug: "semaglutide", name: "Semaglutide" },
]);
const her2 = mechanismPage("her2-targeted", "HER2-targeted", [
  { slug: "zanidatamab", name: "zanidatamab" },
]);

function itemsFrom(rows, extras = {}) {
  return calendarMechanismItems({
    today: TODAY,
    fdaHtml: fdaDoc(rows),
    mechanismPages: extras.mechanismPages || [glp, her2],
    trials: extras.trials || [],
    drugPages: extras.drugPages || [],
    articles: extras.articles || [],
  });
}

test("calendar mechanism source is enabled and does not touch the ics feed", () => {
  const source = SOURCES.find((row) => row.id === "calendar-mechanism");
  assert.equal(source.enabled, true);
  assert.equal(typeof source.fetch, "function");
  assert.equal(RULES.caps["calendar-mechanism"], 4);
  const src = fs.readFileSync(path.join(root, "scripts/headlines/calendar-events.mjs"), "utf8");
  assert.match(src, /calendar\/calendar\.ics is not read or written/);
  assert.doesNotMatch(src, /readFileSync\([\s\S]{0,120}calendar\.ics/);
  assert.doesNotMatch(src, /writeFileSync\([\s\S]{0,120}calendar\.ics/);
  assert.equal(SOURCES.some((row) => row.id === "clinicaltrials-api" && row.enabled), false);
});

test("upcoming decision dates rank below recorded decisions and readouts", () => {
  const upcoming = scoreItem({ rule: "calendar-pdufa", published_at: "2026-12-12", adjustments: [] }, TODAY);
  const supplement = scoreItem({ rule: "calendar-supplement", published_at: "2026-12-02", adjustments: [] }, TODAY);
  const approval = scoreItem({ rule: "calendar-approval", published_at: "2026-12-02", adjustments: [] }, TODAY);
  const letter = scoreItem({ rule: "calendar-crl", published_at: "2026-12-02", adjustments: [] }, TODAY);
  const readout = scoreItem({ rule: "calendar-readout", published_at: "2026-12-08", adjustments: [] }, TODAY);
  assert.equal(upcoming.tier, 2);
  assert.equal(tierFor(upcoming.significance), 2);
  assert.equal(supplement.tier, 3);
  assert.equal(approval.tier, 4);
  assert.equal(letter.tier, 4);
  assert.equal(readout.tier, 4);
  assert.ok(upcoming.tier < supplement.tier);
  assert.ok(upcoming.tier < approval.tier);
  assert.ok(upcoming.tier < letter.tier);
  assert.ok(upcoming.tier < readout.tier);
  assert.ok(upcoming.significance < supplement.significance);
  assert.match(upcoming.significance_rationale, /calendar-pdufa 50/);
  assert.match(approval.significance_rationale, /calendar-approval 84/);
});

test("the calendar source cap keeps at most four items", () => {
  const items = Array.from({ length: 6 }, (_, index) => ({
    id: `calendar-mechanism:${index}`,
    scout_source: "calendar-mechanism",
    rule: "calendar-approval",
    significance: 90 - index,
    drop: false,
    published_at: "2026-12-02",
    headline: `Headline ${index}`,
  }));
  const selected = selectHeadlines(items, new Date("2026-12-10T15:00:00.000Z"));
  assert.equal(selected.length, 4);
  assert.ok(selected.every((item) => item.scout_source === "calendar-mechanism"));
});

test("an upcoming PDUFA within 7 days becomes a factual headline with mechanism, drug, and source links", () => {
  const [item] = itemsFrom([
    fdaRow({
      date: "2026-12-12",
      kind: "PDUFA date (company-disclosed)",
      status: "pending",
      company: "ANAPTYSBIO, INC",
      ticker: "ANAB",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://www.sec.gov/Archives/edgar/data/1370053/anab-ex99_1.htm",
      title: "PDUFA Dec. 12, 2026 - ANAPTYSBIO, INC (OZEMPIC)",
    }),
  ], {
    articles: [{
      status: "approved",
      title: "What the OZEMPIC date means",
      dek: "A calendar note.",
      date: "2026-12-01",
      url: "/articles/2026/ozempic-date/",
      slug: "ozempic-date",
      tags: ["OZEMPIC"],
    }],
  });
  assert.ok(item);
  assert.equal(item.headline, "FDA decision due Dec 12 for OZEMPIC (ANAPTYSBIO, INC)");
  assert.equal(item.rule, "calendar-pdufa");
  assert.equal(item.source_url, "https://www.sec.gov/Archives/edgar/data/1370053/anab-ex99_1.htm");
  assert.match(item.blurb, /Recorded event: PDUFA date \(company-disclosed\)/);
  assert.match(item.blurb, /Recorded status: pending/);
  assert.match(item.blurb, /Sponsor: ANAPTYSBIO, INC/);
  assert.ok(item.blurb.includes(item.source_url));
  assert.match(item.blurb, /https:\/\/biocat\.ai\/calendar\/mechanism\/glp-1-receptor-agonist\//);
  assert.match(item.blurb, /https:\/\/biocat\.ai\/calendar\/drug\/ozempic\//);
  assert.match(item.blurb, /https:\/\/biocatnews\.com\/articles\/2026\/ozempic-date\//);
  assert.equal(wordCount(item.headline) <= HEADLINE_WORD_MAX, true);
  assert.equal(factualViolation(item.headline), "");
  assert.equal(factualViolation(item.blurb), "");
  assert.doesNotMatch(item.headline, /\d{4}-\d{2}-\d{2}/);
  assert.equal(item.application_id, undefined);
});

test("PDUFA rows outside the window, off the mechanism pages, or without a real day are left out", () => {
  const rows = [
    fdaRow({
      date: "2026-12-18",
      kind: "PDUFA date (company-disclosed)",
      status: "pending",
      company: "NOVO",
      ticker: "NVO",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://www.sec.gov/Archives/edgar/data/1/late.htm",
      title: "PDUFA Dec. 18, 2026 - NOVO (OZEMPIC)",
    }),
    fdaRow({
      date: "2026-12-12",
      kind: "PDUFA date (company-disclosed)",
      status: "pending",
      company: "Vanda Pharmaceuticals Inc.",
      ticker: "VNDA",
      drugs: [{ slug: "imsidolimab", name: "imsidolimab" }],
      href: "https://www.sec.gov/Archives/edgar/data/2/vnda.htm",
      title: "PDUFA Dec. 12, 2026 - Vanda Pharmaceuticals Inc. (imsidolimab)",
    }),
    fdaRow({
      date: "2027-01-01",
      kind: "PDUFA date (company-disclosed)",
      status: "pending",
      company: "NOVO",
      ticker: "NVO",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://www.sec.gov/Archives/edgar/data/1/quarter.htm",
      title: "PDUFA first quarter of 2027 - NOVO (OZEMPIC)",
      imprecise: "quarter",
    }),
    fdaRow({
      date: "2026-08-25",
      kind: "PDUFA date (company-disclosed)",
      status: "date passed",
      company: "Zymeworks Inc.",
      ticker: "ZYME",
      drugs: [{ slug: "zanidatamab", name: "zanidatamab" }],
      href: "https://www.sec.gov/Archives/edgar/data/3/zyme.htm",
      title: "PDUFA August 25, 2026 - Zymeworks Inc. (zanidatamab)",
    }),
  ];
  assert.deepEqual(itemsFrom(rows), []);
});

test("a recorded approval states the status and keeps the supplement below an original approval", () => {
  const rows = [
    fdaRow({
      date: "2026-12-02",
      kind: "FDA approval",
      status: "approved",
      company: "NOVO",
      ticker: "NVO",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }, { slug: "rybelsus", name: "RYBELSUS" }],
      href: "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&amp;ApplNo=213051",
      title: "Approved 2026-12-02: OZEMPIC; RYBELSUS (NDA213051 SUPPL32)",
    }),
    fdaRow({
      date: "2026-12-04",
      kind: "FDA approval",
      status: "approved",
      company: "Example Sponsor",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&amp;ApplNo=999999",
      title: "Approved 2026-12-04: OZEMPIC (NDA999999 ORIG1)",
    }),
    fdaRow({
      date: "2026-11-20",
      kind: "Complete response letter",
      status: "complete response",
      company: "Elevar Therapeutics Inc.",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://download.open.fda.gov/crl/CRL_NDA216586_20261120.pdf",
      title: "CRL 2026-11-20: Elevar Therapeutics Inc. NDA 216586 (OZEMPIC tablet)",
    }),
  ];
  const items = itemsFrom(rows);
  const supplement = items.find((item) => item.application_id === "NDA213051");
  const original = items.find((item) => item.application_id === "NDA999999");
  const letter = items.find((item) => item.rule === "calendar-crl");
  assert.equal(supplement.headline, "FDA approved OZEMPIC and RYBELSUS (NOVO) on Dec 2");
  assert.equal(supplement.rule, "calendar-supplement");
  assert.equal(supplement.source_url, "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=213051");
  assert.ok(supplement.blurb.includes(supplement.source_url));
  assert.match(supplement.blurb, /NDA213051 SUPPL32/);
  assert.match(supplement.blurb, /drug\/ozempic\//);
  assert.match(supplement.blurb, /drug\/rybelsus\//);
  assert.equal(original.rule, "calendar-approval");
  assert.match(original.headline, /FDA approved OZEMPIC \(Example Sponsor\) on Dec 4/);
  assert.equal(letter.headline, "FDA status complete response for OZEMPIC (Elevar Therapeutics Inc.) on Nov 20");
  assert.match(letter.blurb, /Recorded status: complete response/);
  assert.doesNotMatch(`${letter.headline} ${letter.blurb}`, /reject|fail|effective|breakthrough/i);
  const scoredSupplement = scoreItem(supplement, TODAY);
  const scoredOriginal = scoreItem(original, TODAY);
  assert.ok(scoredSupplement.tier < scoredOriginal.tier);
});

test("two filings for the same decision become one item and name both sponsors", () => {
  const items = itemsFrom([
    fdaRow({
      date: "2026-12-12",
      kind: "PDUFA date (company-disclosed)",
      status: "pending",
      company: "ANAPTYSBIO, INC",
      ticker: "ANAB",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://www.sec.gov/Archives/edgar/data/1/anab.htm",
      title: "PDUFA Dec. 12, 2026 - ANAPTYSBIO, INC (OZEMPIC)",
    }),
    fdaRow({
      date: "2026-12-12",
      kind: "PDUFA date (company-disclosed)",
      status: "pending",
      company: "Vanda Pharmaceuticals Inc.",
      ticker: "VNDA",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://www.sec.gov/Archives/edgar/data/2/vnda.htm",
      title: "PDUFA December 12, 2026 - Vanda Pharmaceuticals Inc. (OZEMPIC)",
    }),
  ]);
  assert.equal(items.length, 1);
  assert.match(items[0].headline, /ANAPTYSBIO, INC and Vanda Pharmaceuticals Inc\./);
  assert.match(items[0].blurb, /https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1\/anab\.htm/);
  assert.match(items[0].blurb, /https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/2\/vnda\.htm/);
  assert.equal(items[0].source_url, "https://www.sec.gov/Archives/edgar/data/1/anab.htm");
});

test("an advisory meeting within 7 days uses the lower upcoming tier", () => {
  const [item] = itemsFrom([
    fdaRow({
      date: "2026-12-15",
      kind: "FDA AdCom",
      status: "pending",
      company: "NOVO",
      ticker: "NVO",
      drugs: [{ slug: "ozempic", name: "OZEMPIC" }],
      href: "https://www.federalregister.gov/documents/2026/12/01/2026-1/meeting",
      title: "AdCom 2026-12-15: Endocrinologic Drugs Advisory Committee",
    }),
  ]);
  assert.equal(item.headline, "FDA advisory committee due Dec 15 for OZEMPIC (NOVO)");
  assert.equal(item.rule, "calendar-pdufa");
  assert.equal(scoreItem(item, TODAY).tier, 2);
});

test("a trial is a headline only when the calendar record has an outcome and the date has passed", () => {
  const drugPages = [{
    slug: "semaglutide",
    html: `<a href="https://clinicaltrials.gov/study/NCT00000001">NCT00000001</a> <a href="https://clinicaltrials.gov/study/NCT00000002">NCT00000002</a>`,
  }];
  const base = {
    nct_id: "NCT00000001",
    title: "A study of semaglutide",
    readout_date: "2026-12-08",
    phase: "PHASE3",
    status: "ACTIVE_NOT_RECRUITING",
    sponsor: "Novo Nordisk A/S",
    conditions: "Type 2 diabetes mellitus",
    url: "https://clinicaltrials.gov/study/NCT00000001",
    source_url: "https://clinicaltrials.gov/api/v2/studies/NCT00000001",
  };
  const silent = itemsFrom([], { trials: [base], drugPages });
  assert.deepEqual(silent, []);
  const future = itemsFrom([], {
    trials: [{ ...base, nct_id: "NCT00000002", readout_date: "2026-12-20", result: "results posted" }],
    drugPages,
  });
  assert.deepEqual(future, []);
  const [item] = itemsFrom([], {
    trials: [{ ...base, result: "results posted", results_url: "https://www.novonordisk.com/news/semaglutide-readout.html" }],
    drugPages,
  });
  assert.equal(item.rule, "calendar-readout");
  assert.equal(item.headline, "Trial result for Semaglutide (Novo Nordisk A/S) on Dec 8: results posted");
  assert.equal(item.source_url, "https://www.novonordisk.com/news/semaglutide-readout.html");
  assert.match(item.blurb, /Recorded outcome: results posted/);
  assert.match(item.blurb, /Trial status: ACTIVE_NOT_RECRUITING/);
  assert.match(item.blurb, /Indication: Type 2 diabetes mellitus/);
  assert.match(item.blurb, /https:\/\/biocat\.ai\/calendar\/drug\/semaglutide\//);
  assert.doesNotMatch(item.source_url, /\/api\//);
  assert.equal(scoreItem(item, TODAY).tier, 4);
  const hype = itemsFrom([], {
    trials: [{ ...base, result: "highly effective in every patient" }],
    drugPages,
  });
  assert.deepEqual(hype, []);
});

test("the same application or study is not listed twice, and a paper that only names the drug stays", () => {
  const calendar = {
    id: "calendar-mechanism:ozempic",
    headline: "FDA approved OZEMPIC (NOVO) on Dec 2",
    blurb: "Source: https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=213051",
    source_url: "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=213051",
    scout_source: "calendar-mechanism",
    rule: "calendar-supplement",
    published_at: "2026-12-02",
    significance: 69,
    application_id: "NDA213051",
    drug_keys: ["OZEMPIC", "ozempic"],
  };
  const fda = {
    id: "openfda-drugsfda:NDA 213051:2026-12-02:SUPPL:32",
    headline: "FDA approves Ozempic",
    blurb: "NDA 213051 supplement.",
    source_url: "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=213051",
    scout_source: "openfda-drugsfda",
    published_at: "2026-12-02",
    significance: 66,
  };
  const paper = {
    id: "europepmc:1",
    headline: "A review mentions OZEMPIC",
    blurb: "The paper is about methods.",
    source_url: "https://europepmc.org/article/MED/1",
    scout_source: "europepmc",
    published_at: "2026-12-02",
    significance: 90,
  };
  const kept = dropCoveredCalendarItems([calendar, fda, paper]);
  assert.equal(kept.some((item) => item.id === calendar.id), false);
  assert.equal(kept.some((item) => item.id === fda.id), true);
  assert.equal(kept.some((item) => item.id === paper.id), true);

  const readout = {
    id: "calendar-mechanism:NCT00000001:2026-12-08",
    headline: "Trial result for Semaglutide on Dec 8",
    blurb: "Recorded outcome: results posted.",
    source_url: "https://clinicaltrials.gov/study/NCT00000001",
    scout_source: "calendar-mechanism",
    rule: "calendar-readout",
    published_at: "2026-12-08",
    significance: 82,
    nct_id: "NCT00000001",
    drug_keys: ["Semaglutide"],
  };
  const dateListing = {
    id: "clinicaltrials-calendar:NCT00000001:2026-12-08",
    headline: "Phase 3 semaglutide study reaches primary completion Dec 8",
    blurb: "Novo Nordisk is the sponsor.",
    source_url: "https://clinicaltrials.gov/study/NCT00000001",
    scout_source: "clinicaltrials-calendar",
    published_at: "2026-12-08",
    significance: 76,
  };
  const replaced = dropCoveredCalendarItems([readout, dateListing]);
  assert.deepEqual(replaced.map((item) => item.id), [readout.id]);
});

test("built headlines omit the calendar dedupe fields", () => {
  const payload = buildHeadlines({
    today: TODAY,
    feedback: new Map(),
    sources: [],
    now: new Date("2026-12-10T12:00:00.000Z"),
    leadState: { leads: [] },
    candidates: [
      {
        id: "calendar-mechanism:demo",
        headline: "FDA approved OZEMPIC (NOVO) on Dec 2",
        blurb: "Recorded status: approved.",
        source_url: "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=213051",
        source_type: "regulator",
        source_name: "BioCat calendar",
        published_at: "2026-12-02",
        scout_source: "calendar-mechanism",
        rule: "calendar-supplement",
        adjustments: [],
        dedupe_key: "calendar:demo",
        application_id: "NDA213051",
        drug_keys: ["OZEMPIC"],
      },
      {
        id: "openfda-drugsfda:NDA213051:2026-12-02:SUPPL:32",
        headline: "FDA approves a diabetes medicine",
        blurb: "NDA 213051.",
        source_url: "https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo=213051",
        source_type: "regulator",
        source_name: "FDA Drugs@FDA (openFDA)",
        published_at: "2026-12-02",
        scout_source: "openfda-drugsfda",
        rule: "fda-efficacy",
        adjustments: [],
        dedupe_key: "drugsfda:213051",
      },
    ],
  });
  assert.equal(payload.items.some((item) => item.scout_source === "calendar-mechanism"), false);
  assert.equal(payload.items.some((item) => item.id.startsWith("openfda-drugsfda")), true);
  assert.equal(payload.items.some((item) => "application_id" in item || "drug_keys" in item || "nct_id" in item), false);
});

test("biocatnews links use the alias path for an approved article", () => {
  assert.equal(biocatNewsUrl("/articles/2026/ozempic-date/"), "https://biocatnews.com/articles/2026/ozempic-date/");
  assert.equal(biocatNewsUrl("https://biocat.ai/articles/2026/ozempic-date/"), "https://biocatnews.com/articles/2026/ozempic-date/");
  const url = newsUrlForDrugs([
    { status: "draft", title: "OZEMPIC draft", dek: "", date: "2026-12-09", url: "/articles/2026/draft/", slug: "draft", tags: [] },
    { status: "approved", title: "Older OZEMPIC note", dek: "", date: "2026-11-01", url: "/articles/2026/old/", slug: "old", tags: [] },
    { status: "approved", title: "Newer note", dek: "About rybelsus tablets.", date: "2026-12-02", url: "/articles/2026/new/", slug: "new", tags: ["metabolism"] },
  ], [{ slug: "rybelsus", name: "RYBELSUS" }]);
  assert.equal(url, "https://biocatnews.com/articles/2026/new/");
});

test("the committed calendar extract yields only in-window mechanism-page decisions", () => {
  const ics = path.join(root, "calendar", "calendar.ics");
  const before = fs.statSync(ics).mtimeMs;
  const inputs = loadCalendarMechanismInputs(root);
  const items = calendarMechanismItems({ ...inputs, today: TODAY });
  assert.equal(fs.statSync(ics).mtimeMs, before);
  assert.ok(items.length >= 1);
  const parsed = parseFdaCalendar(inputs.fdaHtml);
  assert.ok(parsed.length > 20);
  for (const item of items) {
    assert.equal(item.scout_source, "calendar-mechanism");
    assert.equal(wordCount(item.headline) <= HEADLINE_WORD_MAX, true, item.headline);
    assert.equal(factualViolation(`${item.headline} ${item.blurb}`), "");
    assert.match(item.source_url, /^https:\/\//);
    assert.ok(item.blurb.includes(item.source_url), item.blurb);
    assert.match(item.blurb, /https:\/\/biocat\.ai\/calendar\/mechanism\//);
    assert.match(item.blurb, /https:\/\/biocat\.ai\/calendar\/drug\//);
    assert.doesNotMatch(item.headline, /\d{4}-\d{2}-\d{2}/);
    assert.doesNotMatch(item.headline, /^(in|for|to|with|of|and|or|a|an|the)$/i);
    assert.ok(item.published_at >= "2026-10-26" && item.published_at <= "2026-12-17", item.published_at);
    assert.equal(item.blurb.includes("https://biocatnews.com/"), false);
  }
  const ozempic = items.find((item) => item.headline.includes("OZEMPIC"));
  assert.ok(ozempic, items.map((item) => item.headline).join("\n"));
  // Drugs@FDA now lists NDA213051 products as OZEMPIC. RYBELSUS is NDA213182.
  assert.match(ozempic.headline, /FDA approved OZEMPIC \(NOVO\) on Dec 2/);
  assert.doesNotMatch(ozempic.headline, /RYBELSUS/);
  assert.match(ozempic.source_url, /ApplNo=213051/);
  assert.match(ozempic.blurb, /glp-1-receptor-agonist/);
  assert.equal(items.some((item) => /imsidolimab|date passed|zanidatamab/i.test(item.headline)), false);
  const fetched = fetchCalendarMechanism({ root, today: TODAY });
  assert.equal(fetched.items.length, items.length);
  assert.match(fetched.note, /calendar\.json/);
  assert.match(fetched.note, /does not read or write calendar\/calendar\.ics/i);
});
