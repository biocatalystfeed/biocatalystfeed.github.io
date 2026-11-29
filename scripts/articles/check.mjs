import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { approvalErrors, articleErrors, slugFromFilename, splitDocument } from "./front-matter.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function sourceFiles(dir) {
  if (!fs.existsSync(dir)) return [];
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
  if (!fs.existsSync(dir)) return problems;
  for (const name of sourceFiles(dir)) {
    const errors = checkFile(path.join(dir, name));
    for (const error of errors) problems.push(`${name}: ${error}`);
  }
  return problems;
}

function walk(dir, found = []) {
  if (!fs.existsSync(dir)) return found;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, found);
    else found.push(full);
  }
  return found;
}

export function mainGateErrors(articlesDir) {
  const errors = [];
  for (const file of walk(articlesDir)) {
    if (file.endsWith(".review.md")) errors.push(`${path.relative(articlesDir, file)} cannot be published`);
  }
  const src = path.join(articlesDir, "_src");
  if (fs.existsSync(src)) {
    for (const name of sourceFiles(src)) {
      const doc = splitDocument(fs.readFileSync(path.join(src, name), "utf8"));
      if (doc.data.status !== "approved") errors.push(`${name} is ${doc.data.status || "unmarked"}; only approved articles can be on main`);
      else for (const error of approvalErrors(doc.data)) errors.push(`${name}: ${error}`);
    }
  }
  return errors;
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const mainGate = process.argv.includes("--main") || process.env.GITHUB_REF === "refs/heads/main";
  const dir = process.argv.filter((arg) => !arg.startsWith("--"))[2] || path.join(root, "articles", "_src");
  const problems = checkDirectory(dir);
  if (mainGate) {
    for (const error of mainGateErrors(path.join(root, "articles"))) {
      if (!problems.includes(error)) problems.push(error);
    }
  }
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`articles check ok (${fs.existsSync(dir) ? sourceFiles(dir).length : 0} files)`);
}
