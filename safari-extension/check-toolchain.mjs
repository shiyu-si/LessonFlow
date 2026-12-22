// Read-only macOS toolchain precheck for LessonFlow Safari Web Extension packaging.
// Never installs software, queries user signing certificates/keychain, or modifies Safari.
import { execFileSync } from "node:child_process";

function probe(cmd, args = []) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return { available: true, detail: out.split("\n")[0] || "ok" };
  } catch (err) {
    const stderr = String(err?.stderr || err?.message || "").trim();
    return {
      available: false,
      detail: stderr.split("\n")[0] || "not found",
    };
  }
}

const checks = {
  xcodebuild: probe("xcodebuild", ["-version"]),
  packager: probe("xcrun", ["--find", "safari-web-extension-packager"]),
  converterLegacy: probe("xcrun", ["--find", "safari-web-extension-converter"]),
  xcodegen: probe("which", ["xcodegen"]),
  swiftc: probe("swiftc", ["--version"]),
  codesign: probe("which", ["codesign"]),
  notarytool: probe("xcrun", ["--find", "notarytool"]),
  stapler: probe("xcrun", ["--find", "stapler"]),
  hdiutil: probe("which", ["hdiutil"]),
  spctl: probe("which", ["spctl"]),
  sips: probe("which", ["sips"]),
};

const hasFullXcode = checks.xcodebuild.available;
const hasGenerator =
  checks.packager.available ||
  checks.converterLegacy.available ||
  checks.xcodegen.available;

const stages = {
  "1_resource_validation": true,
  "2_xcode_compile": hasFullXcode && hasGenerator,
  "3_safari_local_load": hasFullXcode && hasGenerator,
  "4_external_distribution":
    hasFullXcode &&
    hasGenerator &&
    checks.codesign.available &&
    checks.notarytool.available &&
    checks.stapler.available &&
    checks.hdiutil.available &&
    checks.spctl.available,
};

const blockers = [];
if (!hasFullXcode) {
  blockers.push(
    "未安装完整 Xcode（当前仅有 Command Line Tools），无法运行 xcodebuild 编译或归档双目标 macOS 工程。",
  );
}
if (!hasGenerator) {
  blockers.push(
    "未找到 xcrun safari-web-extension-packager（及旧版 safari-web-extension-converter）或 xcodegen，无法自动生成 .xcodeproj。",
  );
}

const report = { checks, stages, blockers };
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log("=== LessonFlow Safari Extension Toolchain Precheck ===");
  for (const [name, res] of Object.entries(checks)) {
    console.log(`${res.available ? "[OK]  " : "[MISS]"} ${name.padEnd(16)} ${res.detail}`);
  }
  console.log("\n=== Stage Readiness ===");
  console.log(`1. 资源校验 (Resource Validation):  ${stages["1_resource_validation"] ? "READY" : "BLOCKED"}`);
  console.log(`2. 编译通过 (Xcode Compile):        ${stages["2_xcode_compile"] ? "READY" : "BLOCKED"}`);
  console.log(`3. 实机加载 (Safari Local Load):    ${stages["3_safari_local_load"] ? "READY" : "BLOCKED"}`);
  console.log(`4. 可对外分发 (Distribution Ready): ${stages["4_external_distribution"] ? "READY (requires user Developer ID cert & notary profile)" : "BLOCKED"}`);
  if (blockers.length) {
    console.log("\n=== Blockers ===");
    for (const b of blockers) console.log(`- ${b}`);
  }
}

if (process.argv.includes("--require-xcode") && !stages["2_xcode_compile"]) {
  process.exitCode = 2;
}
