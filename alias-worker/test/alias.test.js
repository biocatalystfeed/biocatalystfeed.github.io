import assert from "node:assert/strict";
import test from "node:test";
import worker, { cacheTtlFor, rewriteHomeHref, rewriteLocation } from "../src/index.js";

class ElementStub {
  constructor(attrs) {
    this.attrs = { ...attrs };
  }

  getAttribute(name) {
    return this.attrs[name] ?? null;
  }

  setAttribute(name, value) {
    this.attrs[name] = value;
  }
}

class HTMLRewriterStub {
  constructor() {
    this.rules = [];
  }

  on(selector, handler) {
    this.rules.push({ selector, handler });
    return this;
  }

  transform(response) {
    const rules = this.rules;
    const body = new ReadableStream({
      async start(controller) {
        let html = await response.text();
        for (const { selector, handler } of rules) {
          if (selector !== "a" || !handler?.element) continue;
          html = html.replace(/<a\b([^>]*)>/gi, (full, attrs) => {
            const match = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
            if (!match) return full;
            const href = match[1] ?? match[2];
            const element = new ElementStub({ href });
            handler.element(element);
            const next = element.getAttribute("href");
            if (!next || next === href) return full;
            const quote = match[0].includes("\"") ? "\"" : "'";
            return full.replace(match[0], `href=${quote}${next}${quote}`);
          });
        }
        controller.enqueue(new TextEncoder().encode(html));
        controller.close();
      },
    });
    return new Response(body, { status: response.status, headers: response.headers });
  }
}

globalThis.HTMLRewriter = HTMLRewriterStub;

function installFetch(routes) {
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    assert.equal(url.startsWith("https://biocat.ai"), true, url);
    const hit = routes[url];
    if (!hit) return new Response("missing", { status: 404, headers: { "content-type": "text/plain" } });
    return new Response(hit.body ?? "", { status: hit.status ?? 200, headers: hit.headers || {} });
  };
  return calls;
}

test("root serves the headlines body and does not redirect", async () => {
  const calls = installFetch({
    "https://biocat.ai/headlines/": {
      body: "<html><body>headlines page</body></html>",
      headers: { "content-type": "text/html; charset=utf-8", etag: "\"h\"" },
    },
  });
  const response = await worker.fetch(new Request("https://biocatnews.com/"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-biocat-alias"), "1");
  assert.equal(response.headers.get("location"), null);
  assert.match(await response.text(), /headlines page/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://biocat.ai/headlines/");
  assert.equal(calls[0].init.cf.cacheTtl, 60);
  assert.equal(calls[0].init.redirect, "manual");
});

test("/index.html also serves headlines", async () => {
  const calls = installFetch({
    "https://biocat.ai/headlines/": { body: "headlines", headers: { "content-type": "text/html" } },
  });
  const response = await worker.fetch(new Request("https://biocatnews.com/index.html"));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "headlines");
  assert.equal(calls[0].url, "https://biocat.ai/headlines/");
});

test("an article path is proxied to the same biocat.ai path", async () => {
  const calls = installFetch({
    "https://biocat.ai/articles/2026/x/?q=1": {
      status: 200,
      body: "article",
      headers: { "content-type": "text/html", "cache-control": "public", "last-modified": "Sun, 29 Nov 2026 00:00:00 GMT" },
    },
  });
  const response = await worker.fetch(new Request("https://biocatnews.com/articles/2026/x/?q=1"));
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "article");
  assert.equal(response.headers.get("cache-control"), "public");
  assert.equal(response.headers.get("last-modified"), "Sun, 29 Nov 2026 00:00:00 GMT");
  assert.equal(calls[0].url, "https://biocat.ai/articles/2026/x/?q=1");
  assert.equal(calls[0].init.cf.cacheTtl, 60);
});

test("a non-HTML asset uses a 300 second cache", async () => {
  const calls = installFetch({
    "https://biocat.ai/assets/brand/favicon.svg": {
      body: "<svg></svg>",
      headers: { "content-type": "image/svg+xml" },
    },
  });
  const response = await worker.fetch(new Request("https://biocatnews.com/assets/brand/favicon.svg"));
  assert.equal(response.status, 200);
  assert.equal(calls[0].init.cf.cacheTtl, 300);
  assert.equal(cacheTtlFor("/assets/brand/favicon.svg"), 300);
  assert.equal(await response.text(), "<svg></svg>");
});

test("www redirects to the apex and keeps path and query", async () => {
  installFetch({});
  const response = await worker.fetch(new Request("https://www.biocatnews.com/articles/2026/x/?q=1"));
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("Location"), "https://biocatnews.com/articles/2026/x/?q=1");
  assert.equal(response.headers.get("x-biocat-alias"), "1");
});

test("POST is rejected", async () => {
  installFetch({});
  const response = await worker.fetch(new Request("https://biocatnews.com/headlines/", { method: "POST" }));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "GET, HEAD");
  assert.equal(response.headers.get("x-biocat-alias"), "1");
});

test("homepage links are rewritten and canonical is left alone", async () => {
  installFetch({
    "https://biocat.ai/headlines/": {
      headers: { "content-type": "text/html" },
      body: [
        "<link rel=\"canonical\" href=\"https://biocat.ai/headlines/\">",
        "<a href=\"/\">Home</a>",
        "<a href=\"/#top\">Top</a>",
        "<a href=\"/headlines/\">Headlines</a>",
        "<a href=\"/articles/2026/x/\">Article</a>",
        "<a href=\"/data/headlines.json\">Data</a>",
        "<a href=\"/assets/brand/favicon.svg\">Icon</a>",
      ].join(""),
    },
  });
  const response = await worker.fetch(new Request("https://biocatnews.com/"));
  const html = await response.text();
  assert.match(html, /<link rel="canonical" href="https:\/\/biocat\.ai\/headlines\/">/);
  assert.match(html, /<a href="https:\/\/biocat\.ai\/">Home<\/a>/);
  assert.match(html, /<a href="https:\/\/biocat\.ai\/#top">Top<\/a>/);
  assert.match(html, /<a href="\/headlines\/">/);
  assert.match(html, /<a href="\/articles\/2026\/x\/">/);
  assert.match(html, /<a href="\/data\/headlines.json">/);
  assert.match(html, /<a href="\/assets\/brand\/favicon.svg">/);
  assert.equal(rewriteHomeHref("/"), "https://biocat.ai/");
  assert.equal(rewriteHomeHref("/#top"), "https://biocat.ai/#top");
  assert.equal(rewriteHomeHref("/headlines/"), "");
});

test("a redirect location is rewritten onto the alias", async () => {
  installFetch({
    "https://biocat.ai/old": {
      status: 301,
      headers: { location: "https://biocat.ai/articles/2026/x/?q=1", "content-type": "text/plain" },
      body: "",
    },
  });
  const response = await worker.fetch(new Request("https://biocatnews.com/old"));
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "https://biocatnews.com/articles/2026/x/?q=1");
  assert.equal(rewriteLocation("https://biocat.ai/headlines/"), "https://biocatnews.com/headlines/");
});

test("a missing path stays a 404 and nothing but biocat.ai is fetched", async () => {
  const calls = installFetch({});
  const response = await worker.fetch(new Request("https://biocatnews.com/missing"));
  assert.equal(response.status, 404);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://biocat.ai/missing");
  assert.equal(calls.every((call) => call.url.startsWith("https://biocat.ai/")), true);
});
