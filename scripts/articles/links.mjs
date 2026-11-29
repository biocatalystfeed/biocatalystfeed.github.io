import { parseRobots, robotsDecision, USER_AGENT } from "../headlines/http.mjs";

export const ARTICLES_USER_AGENT = "BioCatalystFeed-Articles/0.1 (+https://biocat.ai/articles/; contact@biocat.ai)";

export function linkPlan(robotsText, urls, userAgent = ARTICLES_USER_AGENT) {
  const groups = parseRobots(robotsText);
  return (urls || []).map((url) => {
    const target = new URL(url);
    const decision = robotsDecision(groups, userAgent || USER_AGENT, target.pathname);
    return { url, allowed: decision.allowed, delayMs: decision.delayMs };
  });
}

const invoked = process.argv[1] && process.argv[1].endsWith("links.mjs");
if (invoked) {
  console.log("Link checking is optional and does not fail the articles build. Pass robots text and URLs from a caller that already respects Crawl-delay.");
}
