// Insert Sign in and Track this on committed /calendar/ HTML.
// Run after the private full-site renderer, preserve-calendar-urls, apply-drug-names,
// and build-entity-pages so a weekly refresh keeps the dashboard links.
// Does not read or write .ics feeds, calendar.json, or sitemaps.
// Does not edit /headlines/.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { applyAppLinks } from "./app-links.mjs";
import { calendarPagePath } from "./archive-pages.mjs";

const repo = path.resolve(import.meta.dirname, "../..");
const calendar = path.join(repo, "calendar");

function walkHtml(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkHtml(full, files);
    else if (entry.name === "index.html") files.push(full);
  }
  return files;
}

export function applyCalendarAppLinks(root = calendar) {
  const files = walkHtml(root);
  let updated = 0;
  let unchanged = 0;
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    const urlPath = calendarPagePath(path.relative(repo, file));
    const next = applyAppLinks(html, urlPath);
    if (next !== html) {
      fs.writeFileSync(file, next);
      updated += 1;
    } else {
      unchanged += 1;
    }
  }
  return { pages: files.length, updated, unchanged };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) console.log(JSON.stringify(applyCalendarAppLinks(), null, 2));
