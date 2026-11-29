import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sourceFiles } from "./check.mjs";
import { slugFromFilename, splitDocument } from "./front-matter.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch]));
}

function inline(text) {
  return escapeHtml(text)
    .replace(/\[(\d+)\]/g, "<a href=\"#source-$1\">[$1]</a>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

function renderBody(body) {
  return String(body || "").trim().split(/\n\s*\n/).map((block) => {
    const text = block.trim();
    if (!text) return "";
    const heading = /^(#{1,3})\s+(.+)$/.exec(text);
    if (heading) return `<h${heading[1].length + 1}>${inline(heading[2])}</h${heading[1].length + 1}>`;
    return `<p>${inline(text).replace(/\n/g, " ")}</p>`;
  }).filter(Boolean).join("\n");
}

function page({ title, description, canonical, body }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="/assets/brand/favicon.ico" sizes="48x48">
<link rel="icon" href="/assets/brand/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/headlines/headlines.css">
</head>
<body>
${body}
</body>
</html>
`;
}

function footer(data) {
  const corrections = (data.corrections || []).length
    ? (data.corrections || []).map((note) => escapeHtml(note)).join(" ")
    : "none.";
  return `<footer class="foot">
  <p>Where the evidence stands: ${escapeHtml(data.evidence_stage)} — ${escapeHtml(data.evidence_note)}</p>
  <p>Informational only, not medical advice.</p>
  <p>Corrections: ${corrections}</p>
  <p><a href="mailto:contact@biocat.ai">contact@biocat.ai</a></p>
</footer>`;
}

function articleHtml(data, body, canonical) {
  const sources = (data.sources || []).map((source) => `<li id="source-${escapeHtml(source.id)}">${escapeHtml(source.publisher)}. ${escapeHtml(source.title)}. <a href="${escapeHtml(source.url)}">${escapeHtml(source.url)}</a></li>`).join("\n");
  const inner = `<header class="mast">
  <p class="dek"><a href="/articles/">Articles</a></p>
  <h1>${escapeHtml(data.title)}</h1>
  <p class="dek">${escapeHtml(data.dek)}</p>
  <p class="dek">${escapeHtml(data.author)} · ${escapeHtml(data.date)}</p>
</header>
<main>
${renderBody(body)}
<section class="sources">
  <h2>Sources</h2>
  <ol>
${sources}
  </ol>
</section>
</main>
${footer(data)}`;
  return page({ title: data.title, description: data.dek, canonical, body: inner });
}

function indexHtml(articles) {
  const list = articles.length
    ? `<ul>\n${articles.map((article) => `  <li><a href="${escapeHtml(article.url)}">${escapeHtml(article.title)}</a> <span class="dek">${escapeHtml(article.date)}</span></li>`).join("\n")}\n</ul>`
    : `<p class="empty">No articles yet.</p>`;
  const inner = `<header class="mast">
  <h1>BIOCAT ARTICLES</h1>
  <p class="dek">Explainers from public records. Not medical advice.</p>
</header>
<main>
${list}
</main>
<footer class="foot">
  <p>Informational only, not medical advice.</p>
  <p><a href="/">biocat.ai</a></p>
</footer>`;
  return page({
    title: "BioCat Articles",
    description: "Explainers from public records. Not medical advice.",
    canonical: "https://biocat.ai/articles/",
    body: inner,
  });
}

export function loadApproved(srcDir) {
  const articles = [];
  for (const name of sourceFiles(srcDir)) {
    const parsed = slugFromFilename(name);
    const doc = splitDocument(fs.readFileSync(path.join(srcDir, name), "utf8"));
    if (doc.data.status !== "approved") continue;
    const url = `/articles/${parsed.year}/${parsed.slug}/`;
    articles.push({ ...doc.data, slug: parsed.slug, year: parsed.year, url, body: doc.body, file: name });
  }
  articles.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.slug.localeCompare(b.slug)));
  return articles;
}

export function buildArticles({ srcDir, outDir, origin = "https://biocat.ai" }) {
  const articles = loadApproved(srcDir);
  fs.mkdirSync(outDir, { recursive: true });
  const publicArticles = articles.map((article) => {
    const dir = path.join(outDir, article.year, article.slug);
    fs.mkdirSync(dir, { recursive: true });
    const canonical = `${origin}${article.url}`;
    fs.writeFileSync(path.join(dir, "index.html"), articleHtml(article, article.body, canonical));
    const primary = (article.sources || []).find((source) => source.type !== "transcript") || (article.sources || [])[0] || {};
    return {
      title: article.title,
      dek: article.dek,
      date: article.date,
      url: article.url,
      slug: article.slug,
      status: "approved",
      show: article.claim?.show || "",
      tags: article.tags || [],
      related_headline_id: article.related_headline_id || "",
      evidence_stage: article.evidence_stage,
      primary_source_url: primary.url || "",
      sources: article.sources || [],
    };
  });
  fs.writeFileSync(path.join(outDir, "index.html"), indexHtml(publicArticles));
  fs.writeFileSync(path.join(outDir, "feed.json"), `${JSON.stringify({ schema: "biocat-articles/1", articles: publicArticles }, null, 2)}\n`);
  return publicArticles;
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const count = buildArticles({
    srcDir: path.join(root, "articles", "_src"),
    outDir: path.join(root, "articles"),
  }).length;
  console.log(`articles build: ${count} approved`);
}
