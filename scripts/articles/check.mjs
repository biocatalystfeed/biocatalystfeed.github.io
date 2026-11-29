import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { articleErrors, slugFromFilename, splitDocument } from "./front-matter.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function sourceFiles(dir) {
  return fs.readdirSync(dir)
    .filter((name) => slugFromFilename(name) && !name.endsWith(".review.md"))
    .sort();
}

export function checkFile(file) {
  let doc;
  try {
    doc = splitDocument(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  return articleErrors(doc);
}

export function checkDirectory(dir) {
  const problems = [];
  for (const name of sourceFiles(dir)) {
    const errors = checkFile(path.join(dir, name));
    for (const error of errors) problems.push(`${name}: ${error}`);
  }
  return problems;
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const dir = process.argv[2] || path.join(root, "articles", "_src");
  const problems = checkDirectory(dir);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`articles check ok (${sourceFiles(dir).length} files)`);
}
