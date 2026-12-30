// Insert the Weekly Digest signup on every committed /calendar/ HTML page.
// Does not read or write .ics feeds, calendar.json, or sitemaps.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { insertDigestSignup } from "./digest-signup.mjs";
import { applyCalendarAppLinks } from "./apply-app-links.mjs";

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

export function applyDigestSignup(root = calendar) {
  const files = walkHtml(root);
  let updated = 0;
  let unchanged = 0;
  for (const file of files) {
    const html = fs.readFileSync(file, "utf8");
    const next = insertDigestSignup(html);
    if (next !== html) {
      fs.writeFileSync(file, next);
      updated += 1;
    } else {
      unchanged += 1;
    }
  }
  const appLinks = applyCalendarAppLinks(root);
  return { pages: files.length, updated, unchanged, appLinks };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) console.log(JSON.stringify(applyDigestSignup(), null, 2));
