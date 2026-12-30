// Dashboard links for the public calendar HTML.
// Sign in goes on the calendar breadcrumb of every /calendar/ page.
// Track this goes on live drug, company, disease-area, month, and FDA pages.
// Retired archive pages (data-calendar-archive="true") keep Sign in and skip Track this.
// The private full-site renderer rewrites company, drug, disease-area, month, and FDA HTML;
// run apply-app-links.mjs after that render so the weekly refresh puts the links back.

import { isArchiveHtml } from "./archive-pages.mjs";
import { decodeBasic, stripTags } from "./entity-pages.mjs";

export const APP_HOME = "https://app.biocat.ai/";
export const APP_TRACK = "https://app.biocat.ai/track";
export const SIGN_IN_HREF = APP_HOME;
export const SIGN_IN_LINK = `<a href="${SIGN_IN_HREF}">Sign in</a>`;
export const TRACK_MARK = 'class="track-this"';

const TRACK_BLOCK = /<p class="track-this-wrap">[\s\S]*?<\/p>/;
const BREADCRUMB = /(<body[^>]*>\s*<main[^>]*>\s*<p>)([\s\S]*?)(<\/p>)/i;

export function encodeQuery(value) {
  return encodeURIComponent(String(value ?? ""));
}

export function trackHref(params) {
  const query = Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeQuery(value)}`)
    .join("&");
  return `${APP_TRACK}?${query}`;
}

export function trackButtonHtml(params) {
  const href = trackHref(params).replace(/&/g, "&amp;");
  return `<p class="track-this-wrap"><a class="track-this" href="${href}" rel="nofollow">Track this</a></p>`;
}

export function insertSignInNav(html) {
  const source = String(html || "");
  if (source.includes(`href="${SIGN_IN_HREF}"`) && source.includes(">Sign in</a>")) return source;
  return source.replace(BREADCRUMB, (full, open, inner, close) => {
    if (!inner.includes("BioCatalystFeed")) return full;
    if (inner.includes(">Sign in</a>")) return full;
    return `${open}${inner} / ${SIGN_IN_LINK}${close}`;
  });
}

function headingText(html) {
  const match = String(html || "").match(/<h1[\s>][\s\S]*?<\/h1>/i);
  return match ? stripTags(match[0]) : "";
}

function drugNameFromHtml(html) {
  return headingText(html).replace(/:\s*trial readouts.*$/i, "").trim();
}

function companyNameFromHtml(html, ticker) {
  const intro = String(html || "").match(/<\/h1>\s*<p>([\s\S]*?)<\/p>/i);
  const named = intro ? stripTags(intro[1]).match(/^(.+?):\s/) : null;
  if (named) return named[1].trim();
  const title = String(html || "").match(/<title>([^<]*)<\/title>/i);
  const fromTitle = title ? decodeBasic(title[1]).match(/^[^(]+\((.*)\) catalysts:/) : null;
  if (fromTitle) return fromTitle[1].trim();
  return ticker;
}

function diseaseNameFromHtml(html) {
  return headingText(html).replace(/\s+clinical trials and catalysts$/i, "").trim();
}

function monthLabelFromHtml(html, month) {
  return headingText(html) || `Biotech catalysts in ${month}`;
}

export function trackParamsForPath(urlPath, html) {
  const path = String(urlPath || "").replace(/\/+$/, "") + "/";
  const drug = path.match(/^\/calendar\/drug\/([^/]+)\/$/);
  if (drug) {
    const name = drugNameFromHtml(html) || drug[1];
    return { drug: name, label: name };
  }
  const company = path.match(/^\/calendar\/company\/([^/]+)\/$/);
  if (company) {
    const ticker = company[1];
    return { company: ticker, label: companyNameFromHtml(html, ticker) };
  }
  const disease = path.match(/^\/calendar\/condition\/([^/]+)\/$/);
  if (disease) {
    const area = diseaseNameFromHtml(html) || disease[1];
    return { disease: area, label: area };
  }
  const month = path.match(/^\/calendar\/month\/(\d{4}-\d{2})\/$/);
  if (month) {
    return { month: month[1], label: monthLabelFromHtml(html, month[1]) };
  }
  if (path === "/calendar/fda/") {
    const heading = headingText(html);
    const adcomOnly = /\badcom\b/i.test(heading) && !/\bpdufa\b/i.test(heading);
    return adcomOnly
      ? { type: "adcom", label: "FDA advisory committee dates" }
      : { type: "pdufa", label: "FDA decision dates" };
  }
  return null;
}

export function insertTrackThis(html, urlPath) {
  const source = String(html || "");
  if (isArchiveHtml(source)) {
    return source.includes(TRACK_MARK) ? source.replace(TRACK_BLOCK, "") : source;
  }
  const params = trackParamsForPath(urlPath, source);
  if (!params) {
    return source.includes(TRACK_MARK) ? source.replace(TRACK_BLOCK, "") : source;
  }
  const button = trackButtonHtml(params);
  if (source.includes(TRACK_MARK)) return source.replace(TRACK_BLOCK, button);
  const h1 = source.match(/<h1[\s>][\s\S]*?<\/h1>/i);
  if (!h1) return source;
  const at = h1.index + h1[0].length;
  return `${source.slice(0, at)}${button}${source.slice(at)}`;
}

export function applyAppLinks(html, urlPath) {
  return insertTrackThis(insertSignInNav(html), urlPath);
}
