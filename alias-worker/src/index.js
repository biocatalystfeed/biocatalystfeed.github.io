const ORIGIN = "https://biocat.ai";
const ALIAS = "https://biocatnews.com";
const WWW = "www.biocatnews.com";
const ASSET = /\.(?:css|js|mjs|svg|png|jpe?g|gif|webp|ico|json|txt|xml|pdf|woff2?|map)$/i;

export function rewriteHomeHref(href) {
  if (href === "/") return `${ORIGIN}/`;
  if (typeof href === "string" && href.startsWith("/#")) return `${ORIGIN}/${href.slice(1)}`;
  return "";
}

export function rewriteLocation(value) {
  const location = String(value || "");
  if (location === ORIGIN || location.startsWith(`${ORIGIN}/`)) return `${ALIAS}${location.slice(ORIGIN.length)}`;
  return location;
}

export function cacheTtlFor(pathname) {
  return ASSET.test(pathname) ? 300 : 60;
}

class HomeLinkRewriter {
  element(element) {
    const href = element.getAttribute("href");
    const next = rewriteHomeHref(href);
    if (next) element.setAttribute("href", next);
  }
}

function safeHeaders(upstream) {
  const headers = new Headers();
  for (const name of ["content-type", "cache-control", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get("location");
    if (location) headers.set("location", rewriteLocation(location));
  }
  headers.set("x-biocat-alias", "1");
  return headers;
}

function originUrl(pathname, search) {
  if (pathname === "/" || pathname === "/index.html") return `${ORIGIN}/headlines/`;
  return `${ORIGIN}${pathname}${search}`;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET, HEAD", "x-biocat-alias": "1" },
      });
    }
    if (url.hostname.toLowerCase() === WWW) {
      return new Response(null, {
        status: 301,
        headers: {
          Location: `${ALIAS}${url.pathname}${url.search}`,
          "x-biocat-alias": "1",
        },
      });
    }
    const target = originUrl(url.pathname, url.search);
    const upstream = await fetch(target, {
      method,
      redirect: "manual",
      cf: { cacheTtl: cacheTtlFor(url.pathname) },
    });
    const headers = safeHeaders(upstream);
    if (method === "HEAD") return new Response(null, { status: upstream.status, headers });
    const type = upstream.headers.get("content-type") || "";
    if (!type.toLowerCase().includes("text/html")) {
      return new Response(upstream.body, { status: upstream.status, headers });
    }
    return new HTMLRewriter().on("a", new HomeLinkRewriter()).transform(
      new Response(upstream.body, { status: upstream.status, headers }),
    );
  },
};
