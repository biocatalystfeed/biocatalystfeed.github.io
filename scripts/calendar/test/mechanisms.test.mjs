import assert from "node:assert/strict";
import test from "node:test";
import {
  addSitemapUrls,
  calendarHubLinks,
  drugLinkParagraph,
  indexNav,
  planEntities,
  renderMechanism,
  renderModality,
  THRESHOLDS,
} from "../entity-pages.mjs";
import {
  loadMechanismCatalog,
  mechanismSlugsForName,
  planMechanisms,
  prepareMechanismCatalog,
} from "../mechanisms.mjs";

const EXPECTED_SLUGS = [
  "alk-inhibitor",
  "androgen-receptor-inhibitor",
  "btk-inhibitor",
  "cdk4-6-inhibitor",
  "egfr-targeted",
  "glp-1-receptor-agonist",
  "her2-targeted",
  "incretin-multi-agonist",
  "jak-inhibitor",
  "mek-inhibitor",
  "met-inhibitor",
  "parp-inhibitor",
  "pd-1-pd-l1",
  "pi3k-inhibitor",
  "sglt2-inhibitor",
  "trop2-targeted",
  "vegfr-inhibitor",
];

test("curated mechanism names match a whole name and skip short or lookalike tokens", () => {
  const catalog = loadMechanismCatalog();
  assert.deepEqual(catalog.map((item) => item.slug).sort(), EXPECTED_SLUGS);
  assert.equal(THRESHOLDS.minMechanismDrugs, 3);
  assert.deepEqual(mechanismSlugsForName("Semaglutide", catalog), ["glp-1-receptor-agonist"]);
  assert.deepEqual(mechanismSlugsForName("OZEMPIC", catalog), ["glp-1-receptor-agonist"]);
  assert.deepEqual(mechanismSlugsForName("WEGOVY FLEXTOUCH", catalog), ["glp-1-receptor-agonist"]);
  assert.deepEqual(mechanismSlugsForName("Teduglutide", catalog), []);
  assert.deepEqual(mechanismSlugsForName("Tirzepatide", catalog), ["incretin-multi-agonist"]);
  assert.deepEqual(mechanismSlugsForName("semaglutidefoo", catalog), []);
  assert.deepEqual(mechanismSlugsForName("Baxdrostat/dapagliflozin", catalog), ["sglt2-inhibitor"]);
  assert.deepEqual(mechanismSlugsForName("Remibrutinib", catalog), ["btk-inhibitor"]);
  assert.deepEqual(mechanismSlugsForName("Sunitinib Malate", catalog), ["vegfr-inhibitor"]);
  assert.deepEqual(mechanismSlugsForName("Osimertinib", catalog), ["egfr-targeted"]);
  assert.deepEqual(mechanismSlugsForName("Deucravacitinib", catalog), []);
  assert.deepEqual(mechanismSlugsForName("Abiraterone acetate", catalog), []);
  assert.deepEqual(mechanismSlugsForName("Fuzuloparib , Abiraterone acetate", catalog), ["parp-inhibitor"]);
  assert.deepEqual(mechanismSlugsForName("Dato-DXd", catalog), ["trop2-targeted"]);
  assert.deepEqual(mechanismSlugsForName("Trastuzumab deruxtecan", catalog), ["her2-targeted"]);
  assert.deepEqual(mechanismSlugsForName("Lorlatanib", catalog), ["alk-inhibitor"]);
  const onlyIbrutinib = prepareMechanismCatalog([
    { slug: "btk-inhibitor", label: "BTK inhibitor", names: ["ibrutinib"] },
  ]);
  assert.deepEqual(mechanismSlugsForName("Remibrutinib", onlyIbrutinib), []);
  assert.deepEqual(mechanismSlugsForName("Ibrutinib", onlyIbrutinib), ["btk-inhibitor"]);
});

test("a mechanism page needs three drug pages and links drug, company, month and FDA records", () => {
  const catalog = [
    { slug: "sglt2-inhibitor", label: "SGLT2 inhibitor", names: ["dapagliflozin", "empagliflozin"] },
    { slug: "kras-inhibitor", label: "KRAS inhibitor", names: ["adagrasib", "sotorasib"] },
    { slug: "placebo-class", label: "Placebo class", names: ["placebo", "comparator", "vehicle"] },
  ];
  const trial = (nct, slug, date, ticker = "AZN") => ({
    nct,
    date,
    estimated: true,
    phase: "P3",
    sponsor: "AstraZeneca",
    ticker,
    title: "Study",
    conditions: "Example",
    status: "recruiting",
    enrollment: "10",
    drugSlugs: [slug],
    areas: [],
  });
  const drugs = [
    { slug: "dapagliflozin", name: "Dapagliflozin", ncts: ["NCT1"] },
    { slug: "empagliflozin", name: "Empagliflozin", ncts: ["NCT2"] },
    { slug: "baxdrostat-dapagliflozin", name: "Baxdrostat/dapagliflozin", ncts: ["NCT3"] },
    { slug: "adagrasib", name: "Adagrasib", ncts: ["NCT4"] },
    { slug: "placebo", name: "Placebo", ncts: ["NCT5"] },
    { slug: "comparator", name: "Comparator", ncts: ["NCT6"] },
    { slug: "vehicle", name: "Vehicle", ncts: ["NCT7"] },
  ];
  const plan = planEntities({
    today: "2026-12-09",
    companies: [{ ticker: "AZN", name: "AstraZeneca", ncts: [] }],
    areaNames: new Map(),
    drugs,
    trials: [
      trial("NCT1", "dapagliflozin", "2027-03-01"),
      trial("NCT2", "empagliflozin", "2026-11-01"),
      trial("NCT3", "baxdrostat-dapagliflozin", "2027-04"),
      trial("NCT4", "adagrasib", "2027-05-01"),
    ],
    fda: [
      { date: "2027-06-01", kind: "PDUFA date (company-disclosed)", status: "pending", company: "AstraZeneca", ticker: "AZN", drugSlug: "dapagliflozin", drugName: "Dapagliflozin", url: "https://example.test/pdufa", title: "PDUFA date" },
      { date: "2020-01-01", kind: "FDA approval", status: "approved", company: "AstraZeneca", ticker: "AZN", drugSlug: "dapagliflozin", drugName: "Dapagliflozin", url: "https://example.test/old", title: "Old record" },
    ],
    mechanisms: catalog,
    months: ["2027-03", "2027-04"],
  });
  assert.deepEqual(plan.mechanisms.map((page) => page.slug), ["sglt2-inhibitor"]);
  const page = plan.mechanisms[0];
  assert.deepEqual(page.drugs.map((drug) => drug.slug).sort(), ["baxdrostat-dapagliflozin", "dapagliflozin", "empagliflozin"]);
  const dapa = page.drugs.find((drug) => drug.slug === "dapagliflozin");
  assert.deepEqual(dapa.companies.map((company) => company.ticker), ["AZN"]);
  assert.deepEqual(dapa.readouts, ["2027-03"]);
  const empa = page.drugs.find((drug) => drug.slug === "empagliflozin");
  assert.deepEqual(empa.readouts, []);
  assert.equal(page.fda.length, 1);
  assert.equal(page.fda[0].date, "2027-06-01");
  assert.deepEqual(plan.drugLinks.get("dapagliflozin").mechanisms, [{ slug: "sglt2-inhibitor", label: "SGLT2 inhibitor" }]);
  assert.deepEqual(plan.drugLinks.get("adagrasib")?.mechanisms || [], []);

  const html = renderMechanism(page, "2026-12-09T17:53:21Z", "2026-12-09");
  assert.match(html, /<link rel="canonical" href="https:\/\/biocat\.ai\/calendar\/mechanism\/sglt2-inhibitor\/">/);
  assert.match(html, /<link rel="icon" href="\/favicon\.svg">/);
  assert.doesNotMatch(html, /<img\b|og:image/i);
  assert.match(html, /href="\.\.\/\.\.\/drug\/dapagliflozin\/"/);
  assert.match(html, /href="\.\.\/\.\.\/company\/AZN\/"/);
  assert.match(html, /href="\.\.\/\.\.\/month\/2027-03\/"/);
  assert.match(html, /href="\.\.\/\.\.\/fda\/"/);
  assert.match(html, /https:\/\/example\.test\/pdufa/);
  assert.doesNotMatch(html, /example\.test\/old/);
  assert.match(html, /class="disclaimer"/);
  assert.match(html, /Not medical advice/);
  assert.match(html, /Not investment advice/);
  assert.match(html, /href="\.\.\/\.\.\/mechanism\/"/);
  const body = html
    .replace(/<head>[\s\S]*?<\/head>/, "")
    .replace(/<p class="disclaimer">[\s\S]*?<\/p>/, "")
    .replace(/<p><small>[\s\S]*<\/small><\/p>/, "");
  assert.doesNotMatch(body, /\befficac/i);
  assert.doesNotMatch(body, /\bsafety\b/i);
  assert.doesNotMatch(body, /\brecommend/i);
  assert.doesNotMatch(body, /\bsuperior\b|\binferior\b|\bbetter\b|\bworse\b/i);
  assert.match(drugLinkParagraph({ slug: "dapagliflozin", name: "Dapagliflozin", mechanisms: [{ slug: "sglt2-inhibitor", label: "SGLT2 inhibitor" }] }), /Mechanism, from a curated name list/);
});

test("modality pages link to mechanisms that list one of their drugs", () => {
  const names = ["Pembrolizumab", "Nivolumab", "Cemiplimab", "Dostarlimab"];
  const plan = planEntities({
    today: "2026-12-09",
    companies: [],
    areaNames: new Map(),
    drugs: names.map((name) => ({ slug: name.toLowerCase(), name, ncts: [] })),
    trials: [],
    fda: [],
    mechanisms: [{ slug: "pd-1-pd-l1", label: "PD-1 and PD-L1", names }],
  });
  const modality = plan.modalities.find((page) => page.id === "mab");
  assert.ok(modality);
  assert.deepEqual(modality.mechanisms, [{ slug: "pd-1-pd-l1", label: "PD-1 and PD-L1", count: 4 }]);
  const html = renderModality(modality, "2026-12-09T17:53:21Z");
  assert.match(html, /href="\.\.\/\.\.\/mechanism\/pd-1-pd-l1\/"/);
  assert.match(html, /Mechanism pages that list a drug from this modality/);
});

test("mechanism nav and sitemap entries are idempotent", () => {
  const withAlts = '<p><a href="../alternative/">Alternatives</a></p>';
  const nav = indexNav(withAlts);
  assert.match(nav, /href="\.\.\/mechanism\/"/);
  assert.equal(indexNav(nav), nav);
  const hub = calendarHubLinks('<a href="alternative/">alternatives</a>');
  assert.match(hub, /href="mechanism\/"/);
  assert.equal(calendarHubLinks(hub), hub);
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://biocat.ai/calendar/mechanism/old/</loc></url></urlset>\n';
  const added = addSitemapUrls(xml, ["/calendar/mechanism/sglt2-inhibitor/"], "2026-12-09");
  assert.match(added, /<loc>https:\/\/biocat\.ai\/calendar\/mechanism\/sglt2-inhibitor\/<\/loc>/);
  assert.doesNotMatch(added, /mechanism\/old/);
  assert.equal(addSitemapUrls(added, ["/calendar/mechanism/sglt2-inhibitor/"], "2026-12-09"), added);
});

test("two named drugs do not publish a mechanism page", () => {
  const result = planMechanisms({
    today: "2026-12-09",
    drugs: [
      { slug: "adagrasib", name: "Adagrasib", junk: false, ncts: [] },
      { slug: "sotorasib", name: "Sotorasib", junk: false, ncts: [] },
    ],
    trials: [],
    fda: [],
    catalog: [{ slug: "kras-inhibitor", label: "KRAS inhibitor", names: ["adagrasib", "sotorasib"] }],
    minDrugs: 3,
  });
  assert.equal(result.pages.length, 0);
});
