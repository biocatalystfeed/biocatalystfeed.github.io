// Compact Weekly Digest signup for /calendar/ HTML pages.
// Posts to the same endpoint as the homepage #digest form. No popups or sticky bars.

export const DIGEST_ACTION = "https://bcf-mcp.lively-recipe-5a12.workers.dev/digest/subscribe";
export const TURNSTILE_SITEKEY = "0x4AAAAAAHNYqV0vmH3iA_bc";
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const TURNSTILE_SCRIPT = `<script src="${TURNSTILE_ORIGIN}/turnstile/v0/api.js" async defer></script>`;
export const TURNSTILE_WIDGET = `<div class="cf-turnstile" data-sitekey="${TURNSTILE_SITEKEY}"></div>`;

export const DIGEST_TITLE = "Weekly regulatory digest";
export const DIGEST_VALUE =
  "One email a week with FDA advisory committee meetings, Class I drug recalls, REMS changes, and Health Canada reviews — every item linked to its primary record.";
export const DIGEST_NOTE =
  "Informational only, not medical or investment advice. Double opt-in; one-click unsubscribe.";

export const DIGEST_CSS =
  ".calendar-digest{margin:10px 0 12px;padding:8px 10px;border:1px solid #ddd;background:#f8fafc;border-radius:6px}" +
  ".calendar-digest h2{margin:0 0 4px;font-size:15px;line-height:1.3;font-weight:650}" +
  ".calendar-digest p{margin:0 0 6px;font-size:13px;line-height:1.4;color:#334155}" +
  ".calendar-digest form{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0;position:relative}" +
  ".calendar-digest input[type=email]{flex:1 1 180px;min-width:min(100%,180px);padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a;font:inherit;font-size:14px}" +
  ".calendar-digest input[type=email]:focus{outline:2px solid #10b981;border-color:transparent}" +
  ".calendar-digest button{padding:6px 12px;border:0;border-radius:6px;background:#10b981;color:#04130d;font:inherit;font-size:14px;font-weight:600;cursor:pointer}" +
  ".calendar-digest .note{margin:4px 0 0;font-size:12px;line-height:1.35;color:#64748b}" +
  "@media(max-width:640px){.calendar-digest{margin:8px 0 10px;padding:6px 8px}.calendar-digest h2{font-size:14px}.calendar-digest p{font-size:12px}}";

const DIGEST_MARK = 'class="calendar-digest"';
const DIGEST_BLOCK = /<aside class="calendar-digest"[\s\S]*?<\/aside>/;
const CSP_META = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/i;

export function digestSignupHtml() {
  return (
    `<aside class="calendar-digest" id="digest">` +
    `<h2>${DIGEST_TITLE}</h2>` +
    `<p>${DIGEST_VALUE}</p>` +
    `<form method="post" action="${DIGEST_ACTION}">` +
    `<input name="email" type="email" required autocomplete="email" aria-label="Email address" placeholder="you@example.com">` +
    `<input class="hp" name="website" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">` +
    TURNSTILE_WIDGET +
    `<button type="submit">Subscribe</button>` +
    `</form>` +
    `<p class="note">${DIGEST_NOTE}</p>` +
    `</aside>`
  );
}

export function ensureDigestFormAction(html) {
  return html.replace(CSP_META, (full, content) => {
    if (content.includes(DIGEST_ACTION)) return full;
    let next = content;
    if (/form-action\s+/i.test(next)) {
      next = next.replace(/form-action\s+([^;]*)/i, (_, value) => {
        const trimmed = value.trim();
        if (!trimmed || trimmed === "'none'") return `form-action ${DIGEST_ACTION}`;
        return `form-action ${trimmed} ${DIGEST_ACTION}`;
      });
    } else {
      next = `${next.replace(/;?\s*$/, "")}; form-action ${DIGEST_ACTION}`;
    }
    return `<meta http-equiv="Content-Security-Policy" content="${next}">`;
  });
}

function allowCspHost(content, directive, host, { addIfMissing }) {
  const re = new RegExp(`(?:^|;)\\s*(${directive})\\s+([^;]*)`, "i");
  const match = content.match(re);
  if (match) {
    const value = match[2].trim();
    if (value.split(/\s+/).includes(host)) return content;
    return content.replace(re, (full, name, current) => {
      const prefix = full.startsWith(";") ? "; " : "";
      return `${prefix}${name} ${current.trim()} ${host}`;
    });
  }
  if (!addIfMissing) return content;
  return `${content.replace(/;?\s*$/, "")}; ${directive} ${host}`;
}

export function ensureTurnstileCsp(html) {
  return html.replace(CSP_META, (full, content) => {
    let next = allowCspHost(content, "script-src", TURNSTILE_ORIGIN, { addIfMissing: true });
    next = allowCspHost(next, "frame-src", TURNSTILE_ORIGIN, { addIfMissing: true });
    next = allowCspHost(next, "connect-src", TURNSTILE_ORIGIN, { addIfMissing: false });
    if (next === content) return full;
    return `<meta http-equiv="Content-Security-Policy" content="${next}">`;
  });
}

export function ensureTurnstileScript(html) {
  if (html.includes(`${TURNSTILE_ORIGIN}/turnstile/v0/api.js`)) return html;
  if (html.includes("</head>")) return html.replace("</head>", `${TURNSTILE_SCRIPT}</head>`);
  if (html.includes("</body>")) return html.replace("</body>", `${TURNSTILE_SCRIPT}</body>`);
  return `${html}${TURNSTILE_SCRIPT}`;
}

export function ensureDigestCss(html) {
  if (html.includes(".calendar-digest{")) return html;
  if (/<style>[\s\S]*?<\/style>/.test(html)) {
    return html.replace(/<\/style>/, `${DIGEST_CSS}</style>`);
  }
  if (html.includes("</head>")) {
    return html.replace("</head>", `<style>${DIGEST_CSS}</style></head>`);
  }
  return html;
}

function isLongFollowOn(paragraph) {
  return (
    /^<p[^>]*>\s*Drugs:/i.test(paragraph) ||
    /^<p[^>]*>\s*Disease areas:/i.test(paragraph) ||
    /class="disclaimer"/.test(paragraph) ||
    /class="entity-links"/.test(paragraph)
  );
}

function introEnd(html) {
  const h1 = html.match(/<h1[\s>][\s\S]*?<\/h1>/i);
  if (!h1) return -1;
  let i = h1.index + h1[0].length;
  let skippedIntro = false;
  while (i < html.length) {
    const rest = html.slice(i);
    const ws = rest.match(/^\s*/);
    i += ws[0].length;
    if (html.slice(i, i + 2).toLowerCase() === "<p") {
      const end = html.toLowerCase().indexOf("</p>", i);
      if (end === -1) break;
      const paragraph = html.slice(i, end + 4);
      if (skippedIntro && isLongFollowOn(paragraph)) break;
      skippedIntro = true;
      i = end + 4;
      continue;
    }
    break;
  }
  return i;
}

export function insertDigestSignup(html) {
  if (!html.includes("<h1")) return html;
  let next = ensureDigestFormAction(html);
  next = ensureTurnstileCsp(next);
  next = ensureDigestCss(next);
  next = ensureTurnstileScript(next);
  const snippet = digestSignupHtml();
  if (next.includes(DIGEST_MARK)) next = next.replace(DIGEST_BLOCK, "");
  const at = introEnd(next);
  if (at < 0) return next;
  return `${next.slice(0, at)}${snippet}${next.slice(at)}`;
}
