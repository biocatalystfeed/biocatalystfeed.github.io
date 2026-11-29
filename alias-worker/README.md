# biocatnews.com alias

Read-only Cloudflare Worker. `biocatnews.com` is an alias of `biocat.ai`.

`www.biocatnews.com` redirects to `biocatnews.com` with a 301, keeping the path and query. Only GET and HEAD are accepted. `/` and `/index.html` return the body of `https://biocat.ai/headlines/` with status 200, so the address bar stays on `biocatnews.com`. Every other path is fetched from `https://biocat.ai` with the same path and query. The worker returns that status and body, plus `content-type`, `cache-control`, `etag`, and `last-modified`. A 3xx `Location` that starts with `https://biocat.ai` is rewritten to `https://biocatnews.com`. A 404 stays a 404.

HTML responses run through HTMLRewriter. An `<a href>` that is exactly `/` or starts with `/#` is rewritten to `https://biocat.ai/` plus the hash, so the alias root does not loop back onto itself. Other root-relative links (`/headlines/`, `/articles/`, `/data/`, `/assets/`, and the rest) are left alone and resolve on `biocatnews.com`. `<link rel="canonical">` is not modified. Responses include `x-biocat-alias: 1` and do not add `X-Robots-Tag`.

HTML is cached for 60 seconds and other assets for 300 seconds, using the default Cloudflare cache (`cf.cacheTtl`). The worker has no secrets, KV, or bindings, and it only fetches `https://biocat.ai`.

Deployed by the BioCat Headlines agent via the Cloudflare API after merge; zone biocatnews.com must be active on Cloudflare.
