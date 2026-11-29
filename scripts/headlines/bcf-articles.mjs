import fs from "node:fs";
import { canonUrl } from "./x-picks.mjs";

export const EXPLAINER_MAX = 2;
export const EXPLAINER_MAX_AGE_HOURS = 72;
export const EXPLAINER_MATCH_DAYS = 7;
export const EXPLAINER_MATCH_SCORE = 75;
export const ARTICLE_ORIGIN = "https://biocat.ai";
export const ARTICLE_LABEL = "BioCat explainer";
// Calendar days, inclusive. A 29 Nov article is still eligible on 13 Dec and
// is gone on 14 Dec. Inside the window, rankScore recency ages it like any
// other date-only item.
export const ARTICLE_MAX_AGE_DAYS = 14;

function hoursBetween(date, now) {
  const start = Date.parse(`${String(date || "").slice(0, 10)}T00:00:00.000Z`);
  const end = now instanceof Date ? now.getTime() : Date.parse(String(now || ""));
  if (!Number.isFinite(start) || !Number.isFinite(end)) return Number.POSITIVE_INFINITY;
  return (end - start) / 36e5;
}

function showTier(show, shows) {
  const name = String(show || "").trim().toLowerCase();
  const row = (shows || []).find((item) => String(item.name || "").trim().toLowerCase() === name);
  return row?.tier || "";
}

function recentMatch(article, headlines, now) {
  const tags = (article.tags || []).map((tag) => String(tag).toLowerCase()).filter((tag) => tag.length >= 4 && tag !== "explainer");
  return (headlines || []).some((item) => {
    if ((Number(item.significance) || 0) < EXPLAINER_MATCH_SCORE) return false;
    if (hoursBetween(item.published_at, now) > EXPLAINER_MATCH_DAYS * 24) return false;
    if (article.related_headline_id && article.related_headline_id === item.id) return true;
    const hay = `${item.headline || ""} ${item.blurb || ""}`.toLowerCase();
    return tags.some((tag) => hay.includes(tag));
  });
}

export function eligibleExplainers(articles, { headlines = [], shows = [], now = new Date() } = {}) {
  return (articles || []).filter((article) => {
    if (article.status !== "approved") return false;
    if (hoursBetween(article.date, now) > EXPLAINER_MAX_AGE_HOURS) return false;
    if (showTier(article.show, shows) === "A") return true;
    return recentMatch(article, headlines, now);
  }).slice(0, EXPLAINER_MAX);
}

export function explainerItem(article) {
  const primary = (article.sources || []).find((source) => source.type !== "transcript") || (article.sources || [])[0] || {};
  return {
    id: `bcf-articles:${article.slug || article.url}`,
    headline: `BCF Explainer: ${article.title}`,
    blurb: primary.url ? `Primary source: ${primary.title || "Source"} ${primary.url}` : article.dek || "",
    source_url: article.url,
    source_type: "explainer",
    source_name: "BioCatalyst Feed",
    published_at: article.date,
    significance: 60,
    tier: 3,
    scout_source: "bcf-articles",
    primary_source_url: primary.url || "",
  };
}

export function placeExplainers(items, explainers) {
  const extra = (explainers || []).slice(0, EXPLAINER_MAX);
  if (!extra.length) return items;
  const rest = (items || []).filter((item) => item.scout_source !== "bcf-articles");
  if (rest.length < 4) return rest;
  return [...rest.slice(0, 4), ...extra, ...rest.slice(4)];
}

export function readFeed(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(data?.articles) ? data.articles : [];
  } catch {
    return [];
  }
}

export function readShows(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(data?.shows) ? data.shows : [];
  } catch {
    return [];
  }
}

export function explainersFromFeed(feedFile, headlines, today, showsFile) {
  const now = new Date(`${today}T00:00:00.000Z`);
  const shows = readShows(showsFile || new URL("../articles/shows.json", import.meta.url));
  return eligibleExplainers(readFeed(feedFile), { headlines, shows, now }).map(explainerItem);
}

export function articleAgeDays(date, now = new Date()) {
  const start = Date.parse(`${String(date || "").slice(0, 10)}T00:00:00.000Z`);
  const clock = now instanceof Date ? now : new Date(now || Date.now());
  const end = Date.parse(`${clock.toISOString().slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return Number.POSITIVE_INFINITY;
  return (end - start) / 864e5;
}

export function absoluteArticleUrl(url) {
  const value = String(url || "");
  if (/^https?:\/\//i.test(value)) return value;
  return `${ARTICLE_ORIGIN}${value.startsWith("/") ? value : `/${value}`}`;
}

export function articleCandidates(articles, now = new Date(), maxAgeDays = ARTICLE_MAX_AGE_DAYS) {
  return (articles || []).filter((article) => {
    if (article?.status !== "approved") return false;
    return articleAgeDays(article.date, now) <= maxAgeDays;
  }).map((article) => {
    const sourceUrl = absoluteArticleUrl(article.url);
    return {
      id: `bcf-articles:${article.slug || article.url}`,
      headline: article.title,
      blurb: article.dek || "",
      source_url: sourceUrl,
      source_type: "explainer",
      source_name: "BioCat",
      published_at: article.date,
      scout_source: "bcf-articles",
      rule: "bcf-explainer",
      adjustments: [],
      label: ARTICLE_LABEL,
      dedupe_key: `article:${sourceUrl}`,
    };
  });
}

export function withoutArticleDuplicates(picks, articles) {
  const urls = new Set((articles || []).map((article) => canonUrl(article.source_url)).filter(Boolean));
  if (!urls.size) return picks || [];
  return (picks || []).filter((item) => !urls.has(canonUrl(item.linked_url || "")));
}
