import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const src = "LessonFlow.user.js";
const outDir = "dist";
const { version } = JSON.parse(readFileSync("safari-extension/config.json", "utf8"));
assert.match(version, /^\d+\.\d+\.\d+$/);
const filename = `LessonFlow-v${version}.user.js`;
const outFile = `${outDir}/${filename}`;

mkdirSync(outDir, { recursive: true });
copyFileSync(src, outFile);

const content = readFileSync(outFile, "utf8");

// 1. Syntax check
execFileSync(process.execPath, ["--check", outFile], { stdio: "inherit" });

// 2. Metadata & license checks
assert.ok(content.startsWith("// ==UserScript==\n"), "Must start with UserScript header");
assert.equal(content.match(/^\/\/ @version\s+(\S+)$/m)?.[1], version, "Userscript version mismatch");
assert.match(content, /MIT License/, "MIT license text must be preserved");
assert.match(content, /https:\/\/api\.deepseek\.com\/chat\/completions/, "Must target official DeepSeek endpoint");

// 3. Hygiene checks: no secrets, personal paths, dev deps, or module syntax
const forbiddenPatterns = [
  [/\/Users\/[^\s"'`]+/, "macOS personal user path"],
  [/\/home\/[^\s"'`]+/, "Linux personal user path"],
  [/[A-Z]:\\Users\\[^\s"'`]+/, "Windows personal user path"],
  [/\bsk-[a-zA-Z0-9]{20,}\b/, "API key literal"],
  [/\bplaywright\b/i, "Playwright dev dependency reference"],
  [/\bprettier\b/i, "Prettier dev dependency reference"],
  [/^\s*import\s+.*from\s+/m, "ES module import in single-file userscript"],
  [/\brequire\s*\(/, "CommonJS require in single-file userscript"],
];

for (const [re, label] of forbiddenPatterns) {
  assert.doesNotMatch(content, re, `Forbidden ${label} found in ${outFile}`);
}

const sha256 = createHash("sha256").update(content).digest("hex");
writeFileSync(`${outDir}/SHA256SUMS.txt`, `${sha256}  ${filename}\n`, "utf8");

console.log(`Built and audited ${outFile}`);
console.log(`SHA-256: ${sha256}`);
console.log(`Size: ${Buffer.byteLength(content, "utf8")} bytes`);
