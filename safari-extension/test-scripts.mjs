// Isolated mock-toolchain behavioral tests for R4–R7 (requires NO full Xcode).
// Verifies actual execution paths of generate-xcode-project.sh, package-macos.sh,
// and LessonFlow.xcconfig.template SWIFT_VERSION against real swiftc.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const PROJECT_ROOT = path.resolve(
  new URL("..", import.meta.url).pathname,
);
const GEN_SCRIPT = path.join(
  PROJECT_ROOT,
  "safari-extension/scripts/generate-xcode-project.sh",
);
const PKG_SCRIPT = path.join(
  PROJECT_ROOT,
  "safari-extension/scripts/package-macos.sh",
);

function makeExe(dir, name, content) {
  const filePath = path.join(dir, name);
  writeFileSync(filePath, content, "utf8");
  chmodSync(filePath, 0o755);
  return filePath;
}

function createMockToolchain({
  withXcodegen = true,
  withPackager = true,
  leakTests = false,
  corruptSignedEntitlements = false,
  emptyAppexResources = false,
  omitDocBridge = false,
  staleCoreHash = false,
  badExtPlist = false,
  binaryPlists = false,
  wrongHostBundleId = false,
  wrongExtBundleId = false,
  deleteLfExtIdWithDecoy = false,
  principalClassSuffix = "",
  emptyContentScripts = false,
  wrongContentScriptOrder = false,
  mismatchKeychainGroup = false,
} = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "lf-mock-tc-"));
  const binDir = path.join(root, "bin");
  const logFile = path.join(root, "invocations.log");
  const buildDir = path.join(root, "build-xcode");
  const outDir = path.join(root, "build-release");
  mkdirSync(binDir, { recursive: true });
  writeFileSync(logFile, "", "utf8");

  // Mock xcodebuild: supports -version, -list, -list -json, build, and archive
  makeExe(
    binDir,
    "xcodebuild",
    `#!/usr/bin/env bash
set -euo pipefail
echo "xcodebuild $*" >> "${logFile}"
if [[ "\${1:-}" == "-version" ]]; then
  echo "Xcode 16.2 (mock)"
  exit 0
fi
if [[ "\${1:-}" == "-list" ]]; then
  if [[ "\${2:-}" == "-json" ]]; then
    echo '{"project":{"name":"LessonFlow","schemes":["LessonFlow"],"targets":["LessonFlow","LessonFlowExtension"]}}'
  else
    echo "Information about project \\"LessonFlow\\": Targets: LessonFlow, LessonFlowExtension; Schemes: LessonFlow"
  fi
  exit 0
fi
MODE=""
BUILD_OUT=""
ARCHIVE_OUT=""
TEAM=""
for arg in "$@"; do
  case "$arg" in
    CONFIGURATION_BUILD_DIR=*) BUILD_OUT="\${arg#CONFIGURATION_BUILD_DIR=}" ;;
    DEVELOPMENT_TEAM=*) TEAM="\${arg#DEVELOPMENT_TEAM=}" ;;
    build) MODE="build" ;;
    archive) MODE="archive" ;;
  esac
done
ARGS=("$@")
for ((i=0; i<\${#ARGS[@]}; i++)); do
  if [[ "\${ARGS[$i]}" == "-archivePath" ]]; then
    ARCHIVE_OUT="\${ARGS[$((i+1))]}"
  fi
done
create_bundle() {
  local target_app="$1"
  local group_val="\${TEAM:-TEAM000000}.local.lessonflow.macos.shared"
  local ext_group_val="${mismatchKeychainGroup ? "OTHER00000.local.lessonflow.macos.shared" : "${group_val}"}"
  local appex="$target_app/Contents/PlugIns/LessonFlow Extension.appex"
  mkdir -p "$appex/Contents/Resources"
  cat > "$target_app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${wrongHostBundleId ? "local.lessonflow.macos.host.WRONG" : "local.lessonflow.macos.host"}</string>
  ${
    deleteLfExtIdWithDecoy
      ? `<key>CFBundleGetInfoString</key><string>local.lessonflow.macos.host.Extension</string>`
      : `<key>LFExtensionBundleIdentifier</key><string>local.lessonflow.macos.host.Extension</string>`
  }
  <key>LFKeychainService</key><string>local.lessonflow.deepseek</string>
  <key>LFKeychainAccessGroup</key><string>\${group_val}</string>
</dict></plist>
EOF
  cat > "$appex/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${wrongExtBundleId ? "local.lessonflow.macos.host.WrongExt" : "local.lessonflow.macos.host.Extension"}</string>
  <key>LFKeychainService</key><string>local.lessonflow.deepseek</string>
  <key>LFKeychainAccessGroup</key><string>\${ext_group_val}</string>
  <key>NSExtension</key><dict>
    <key>NSExtensionPointIdentifier</key><string>${badExtPlist ? "com.apple.wrong.extension" : "com.apple.Safari.web-extension"}</string>
    <key>NSExtensionPrincipalClass</key><string>LessonFlowExtension.SafariWebExtensionHandler${principalClassSuffix}</string>
  </dict>
</dict></plist>
EOF
  if [[ "${binaryPlists ? "1" : "0"}" == "1" ]]; then
    plutil -convert binary1 "$target_app/Contents/Info.plist"
    plutil -convert binary1 "$appex/Contents/Info.plist"
  fi
  if [[ "${emptyAppexResources ? "1" : "0"}" == "0" ]]; then
    cp -R "${PROJECT_ROOT}/safari-extension/resources/"* "$appex/Contents/Resources/"
    if [[ "${omitDocBridge ? "1" : "0"}" == "1" ]]; then
      rm -f "$appex/Contents/Resources/doc-frame-bridge.js"
    fi
    if [[ "${staleCoreHash ? "1" : "0"}" == "1" ]]; then
      echo "// stale" >> "$appex/Contents/Resources/content/lessonflow-core.js"
    fi
    if [[ "${emptyContentScripts ? "1" : "0"}" == "1" ]]; then
      node -e 'const fs=require("fs");const p=process.argv[1];const m=JSON.parse(fs.readFileSync(p,"utf8"));m.content_scripts=[];fs.writeFileSync(p,JSON.stringify(m,null,2));' "$appex/Contents/Resources/manifest.json"
    fi
    if [[ "${wrongContentScriptOrder ? "1" : "0"}" == "1" ]]; then
      node -e 'const fs=require("fs");const p=process.argv[1];const m=JSON.parse(fs.readFileSync(p,"utf8"));m.content_scripts[0].js=["content/lessonflow-core.js","gm-bridge.js"];fs.writeFileSync(p,JSON.stringify(m,null,2));' "$appex/Contents/Resources/manifest.json"
    fi
  fi
  echo "mock-app-binary" > "$target_app/Contents/mock-bin"
}
if [[ "$MODE" == "build" ]]; then
  mkdir -p "$BUILD_OUT"
  create_bundle "$BUILD_OUT/LessonFlow.app"
  exit 0
fi
if [[ "$MODE" == "archive" ]]; then
  mkdir -p "$ARCHIVE_OUT/Products/Applications"
  create_bundle "$ARCHIVE_OUT/Products/Applications/LessonFlow.app"
  exit 0
fi
exit 0
`,
  );

  // Mock xcodegen (optional)
  if (withXcodegen) {
    makeExe(
      binDir,
      "xcodegen",
      `#!/usr/bin/env bash
set -euo pipefail
echo "xcodegen $*" >> "${logFile}"
SPEC=""
PROJ_DIR=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --spec) SPEC="$2"; shift 2 ;;
    --project) PROJ_DIR="$2"; shift 2 ;;
    *) shift ;;
  esac
done
mkdir -p "$PROJ_DIR/LessonFlow.xcodeproj"
cat > "$PROJ_DIR/LessonFlow.xcodeproj/project.pbxproj" <<'EOF'
// Mock integrated pbxproj generated from project.yml
LessonFlowApp.swift
KeyRevealController.swift
SafariWebExtensionHandler.swift
KeychainStore.swift
LessonFlowHost.entitlements
LessonFlowExtension.entitlements
Info.plist.template
Extension-Info.plist.template
LessonFlow.xcconfig.template
INFOPLIST_FILE
CODE_SIGN_ENTITLEMENTS
Assets.xcassets
resources
${leakTests ? "KeychainStoreTests.swift" : ""}
EOF
`,
    );
  }

  // Mock xcrun (supports --find, safari-web-extension-packager, safari-web-extension-converter, notarytool, stapler)
  makeExe(
    binDir,
    "xcrun",
    `#!/usr/bin/env bash
set -euo pipefail
echo "xcrun $*" >> "${logFile}"
if [[ "\${1:-}" == "--find" ]]; then
  case "\${2:-}" in
    safari-web-extension-packager)
      ${withPackager ? `echo "${binDir}/safari-web-extension-packager"; exit 0` : "exit 1"}
      ;;
    safari-web-extension-converter)
      exit 1
      ;;
    notarytool|stapler)
      echo "${binDir}/\${2}"
      exit 0
      ;;
    *)
      exit 1
      ;;
  esac
fi
SUB="\${1:-}"
shift || true
case "$SUB" in
  safari-web-extension-packager|safari-web-extension-converter)
    LOC=""
    APP="LessonFlow"
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --project-location) LOC="$2"; shift 2 ;;
        --app-name) APP="$2"; shift 2 ;;
        *) shift ;;
      esac
    done
    mkdir -p "$LOC/$APP/$APP.xcodeproj"
    # Stock Apple scaffold lacks LessonFlowApp.swift, KeychainStore.swift, dual entitlements, xcconfig, etc.
    cat > "$LOC/$APP/$APP.xcodeproj/project.pbxproj" <<'EOF'
// Stock Apple scaffold pbxproj (unintegrated)
ViewController.swift
SafariWebExtensionHandler.swift
resources
EOF
    exit 0
    ;;
  notarytool)
    echo "status: Accepted"
    exit 0
    ;;
  stapler)
    ACT="\${1:-}"
    TARGET="\${2:-}"
    if [[ "$ACT" == "staple" ]]; then
      echo "STAPLED_TICKET_V1" > "$TARGET/Contents/CodeResources.stapled"
    elif [[ "$ACT" == "validate" ]]; then
      [[ -f "$TARGET/Contents/CodeResources.stapled" ]] || { echo "Not stapled" >&2; exit 1; }
    fi
    exit 0
    ;;
esac
exit 0
`,
  );

  // Mock codesign: stores passed entitlements inside the bundle so -d --entitlements :- returns what was actually signed!
  makeExe(
    binDir,
    "codesign",
    `#!/usr/bin/env bash
set -euo pipefail
echo "codesign $*" >> "${logFile}"
ENT_FILE=""
DO_VERIFY=0
DO_DUMP=0
SIGN_ID=""
TARGET=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --entitlements) ENT_FILE="$2"; shift 2 ;;
    --sign) SIGN_ID="$2"; shift 2 ;;
    --verify) DO_VERIFY=1; shift ;;
    -d) DO_DUMP=1; shift ;;
    --force|--options|--timestamp|--deep|--strict|--verbose=*)
      if [[ "$1" == "--options" ]]; then shift 2; else shift; fi
      ;;
    *) TARGET="$1"; shift ;;
  esac
done
if [[ "$DO_DUMP" == "1" ]]; then
  if [[ "${corruptSignedEntitlements ? "1" : "0"}" == "1" ]]; then
    echo '<plist><dict><key>keychain-access-groups</key><array><string>$(AppIdentifierPrefix)bad</string></array></dict></plist>'
    exit 0
  fi
  cat "$TARGET/Contents/.mock-signed-entitlements"
  exit 0
fi
if [[ "$DO_VERIFY" == "1" ]]; then
  [[ -f "$TARGET/Contents/.mock-signed-entitlements" ]] || { echo "Unsigned" >&2; exit 1; }
  exit 0
fi
if [[ -n "$ENT_FILE" ]]; then
  cp "$ENT_FILE" "$TARGET/Contents/.mock-signed-entitlements"
  echo "$SIGN_ID" > "$TARGET/Contents/.mock-sign-id"
fi
exit 0
`,
  );

  // Mock spctl
  makeExe(
    binDir,
    "spctl",
    `#!/usr/bin/env bash
set -euo pipefail
echo "spctl $*" >> "${logFile}"
echo "accepted (mock)"
`,
  );

  // Mock hdiutil: creates a real file containing a manifest of srcfolder + stapled marker so we can inspect it
  makeExe(
    binDir,
    "hdiutil",
    `#!/usr/bin/env bash
set -euo pipefail
echo "hdiutil $*" >> "${logFile}"
SRC=""
OUT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -srcfolder) SRC="$2"; shift 2 ;;
    -volname|-format) shift 2 ;;
    create|-ov) shift ;;
    *) OUT="$1"; shift ;;
  esac
done
STAPLED="no"
[[ -f "$SRC/LessonFlow.app/Contents/CodeResources.stapled" ]] && STAPLED="yes"
printf 'MOCK_DMG stapled=%s\n' "$STAPLED" > "$OUT"
`,
  );

  const env = {
    ...process.env,
    PATH: `${binDir}:${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
  };
  return { root, binDir, logFile, buildDir, outDir, env };
}

function runScript(scriptPath, args, env) {
  return spawnSync("bash", [scriptPath, ...args], {
    cwd: PROJECT_ROOT,
    env,
    encoding: "utf8",
  });
}

// --- R7: SWIFT_VERSION validity in xcconfig + real swiftc check ---
{
  const xcconfig = readFileSync(
    path.join(
      PROJECT_ROOT,
      "safari-extension/macos-host/LessonFlow.xcconfig.template",
    ),
    "utf8",
  );
  const m = xcconfig.match(/^SWIFT_VERSION\s*=\s*([^\s]+)$/m);
  assert.ok(m, "LessonFlow.xcconfig.template must define SWIFT_VERSION");
  assert.equal(m[1], "5", `SWIFT_VERSION must be '5', got '${m[1]}'`);
  const hostDir = path.join(PROJECT_ROOT, "safari-extension/macos-host");
  execFileSync(
    "swiftc",
    [
      "-swift-version",
      m[1],
      "-typecheck",
      "-parse-as-library",
      "KeychainStore.swift",
      "KeyRevealController.swift",
      "LessonFlowApp.swift",
    ],
    { cwd: hostDir, stdio: "pipe" },
  );
  execFileSync(
    "swiftc",
    [
      "-swift-version",
      m[1],
      "-typecheck",
      "-parse-as-library",
      "KeychainStore.swift",
      "SafariWebExtensionHandler.swift",
    ],
    { cwd: hostDir, stdio: "pipe" },
  );
  console.log(
    "PASS Scripts(R7): LessonFlow.xcconfig.template SWIFT_VERSION=5 accepted by real swiftc on both targets",
  );
}

// --- R4: generate-xcode-project.sh argument parsing, xcodegen integration, and packager blocking ---
{
  const tc = createMockToolchain({ withXcodegen: true, withPackager: true });
  try {
    // 4a. Reject unknown arguments
    const badArg = runScript(GEN_SCRIPT, ["--bogus"], tc.env);
    assert.equal(badArg.status, 1, "unknown flag must fail with exit 1");

    // 4b. --method xcodegen generates and verifies integrated project
    const genOk = runScript(
      GEN_SCRIPT,
      ["--method", "xcodegen", "--build-dir", tc.buildDir],
      tc.env,
    );
    assert.equal(
      genOk.status,
      0,
      `xcodegen path should pass, stderr=${genOk.stderr}`,
    );
    assert.match(genOk.stdout, /Generated and verified integrated project/);
    assert.ok(existsSync(path.join(tc.buildDir, "LessonFlow.xcodeproj/project.pbxproj")));

    // 4c. --method packager parses flag AND blocks (exit 3) because Apple packager produces unintegrated scaffold
    const packagerDir = path.join(tc.root, "build-packager");
    const packagerRes = runScript(
      GEN_SCRIPT,
      ["--method", "packager", "--build-dir", packagerDir],
      tc.env,
    );
    assert.equal(
      packagerRes.status,
      3,
      `--method packager must BLOCK (exit 3) on unintegrated scaffold, got ${packagerRes.status}`,
    );
    assert.match(packagerRes.stderr, /BLOCKED:/);
    assert.match(packagerRes.stderr, /KeychainStore\.swift/);
    assert.match(packagerRes.stderr, /LessonFlowApp\.swift/);
    assert.doesNotMatch(packagerRes.stdout, /Generated and verified integrated project/);
  } finally {
    rmSync(tc.root, { recursive: true, force: true });
  }

  // 4d. --method auto without xcodegen blocks (exit 3) instead of falsely claiming success via packager
  const tcNoGen = createMockToolchain({ withXcodegen: false, withPackager: true });
  try {
    const autoNoGen = runScript(
      GEN_SCRIPT,
      ["--method", "auto", "--build-dir", tcNoGen.buildDir],
      tcNoGen.env,
    );
    assert.equal(
      autoNoGen.status,
      3,
      `--method auto without xcodegen must BLOCK (exit 3), got ${autoNoGen.status}`,
    );
    assert.match(autoNoGen.stderr, /BLOCKED:/);
  } finally {
    rmSync(tcNoGen.root, { recursive: true, force: true });
  }

  // 4e. Reject leaked KeychainStoreTests.swift in generated pbxproj
  const tcLeak = createMockToolchain({ withXcodegen: true, leakTests: true });
  try {
    const leakRes = runScript(
      GEN_SCRIPT,
      ["--method", "xcodegen", "--build-dir", tcLeak.buildDir],
      tcLeak.env,
    );
    assert.notEqual(leakRes.status, 0, "leaked KeychainStoreTests.swift must fail verification");
    assert.match(leakRes.stderr, /KeychainStoreTests\.swift leaked/);
  } finally {
    rmSync(tcLeak.root, { recursive: true, force: true });
  }
  console.log(
    "PASS Scripts(R4): generate-xcode-project.sh parses --method, verifies full integration, and blocks unintegrated scaffolds",
  );
}

// --- R5: package-macos.sh clean-directory --mode debug and --mode package ---
{
  const tc = createMockToolchain({ withXcodegen: true, withPackager: true });
  try {
    const genRes = runScript(
      GEN_SCRIPT,
      ["--method", "xcodegen", "--build-dir", tc.buildDir],
      tc.env,
    );
    assert.equal(genRes.status, 0);
    const xcodeproj = path.join(tc.buildDir, "LessonFlow.xcodeproj");
    const env = { ...tc.env, XCODEPROJ: xcodeproj, OUT_DIR: tc.outDir };

    // 5a. --mode debug outputs to $OUT_DIR/debug/LessonFlow.app
    const dbgRes = runScript(PKG_SCRIPT, ["--mode", "debug"], env);
    assert.equal(dbgRes.status, 0, `debug mode failed: ${dbgRes.stderr}`);
    assert.ok(existsSync(path.join(tc.outDir, "debug/LessonFlow.app")));

    // 5b. --mode package from a completely clean OUT_DIR builds Release archive automatically and produces ZIP, DMG, SHA256SUMS.txt
    const cleanOut = path.join(tc.root, "clean-pkg-out");
    const pkgRes = runScript(
      PKG_SCRIPT,
      ["--mode", "package"],
      { ...tc.env, XCODEPROJ: xcodeproj, OUT_DIR: cleanOut },
    );
    assert.equal(pkgRes.status, 0, `clean --mode package failed: ${pkgRes.stderr}`);
    const zipPath = path.join(cleanOut, "LessonFlow-macOS-v1.0.1.zip");
    const dmgPath = path.join(cleanOut, "LessonFlow-macOS-v1.0.1.dmg");
    const sumsPath = path.join(cleanOut, "SHA256SUMS.txt");
    assert.ok(existsSync(zipPath), "expected LessonFlow-macOS-v1.0.1.zip");
    assert.ok(existsSync(dmgPath), "expected LessonFlow-macOS-v1.0.1.dmg");
    assert.ok(existsSync(sumsPath), "expected SHA256SUMS.txt");
    execFileSync("shasum", ["-a", "256", "-c", "SHA256SUMS.txt"], {
      cwd: cleanOut,
      stdio: "pipe",
    });
  } finally {
    rmSync(tc.root, { recursive: true, force: true });
  }
  console.log(
    "PASS Scripts(R5): package-macos.sh builds clean --mode debug and self-contained --mode package with verified SHA256SUMS",
  );
}

// --- R6: SIGNING_IDENTITY + legacy SIGN_IDENTITY, resolved entitlements (zero $(...)), inside-out signing, post-staple final ZIP/DMG ---
{
  const tc = createMockToolchain({ withXcodegen: true, withPackager: true });
  try {
    const genRes = runScript(
      GEN_SCRIPT,
      ["--method", "xcodegen", "--build-dir", tc.buildDir],
      tc.env,
    );
    assert.equal(genRes.status, 0);
    const xcodeproj = path.join(tc.buildDir, "LessonFlow.xcodeproj");

    for (const [label, idEnv] of [
      ["SIGNING_IDENTITY", { SIGNING_IDENTITY: "Developer ID Application: Mock Dev (ABCD123456)" }],
      ["legacy SIGN_IDENTITY", { SIGN_IDENTITY: "Developer ID Application: Mock Dev (ABCD123456)" }],
    ]) {
      const cleanNotaryOut = path.join(tc.root, `notary-${label.replace(/\s+/g, "-")}`);
      const res = runScript(
        PKG_SCRIPT,
        ["--mode", "notarize"],
        {
          ...tc.env,
          XCODEPROJ: xcodeproj,
          OUT_DIR: cleanNotaryOut,
          DEVELOPMENT_TEAM: "ABCD123456",
          NOTARY_PROFILE: "mock-profile",
          ...idEnv,
        },
      );
      assert.equal(
        res.status,
        0,
        `notarize (${label}) failed: ${res.stderr}\n${res.stdout}`,
      );

      // Verify inside-out codesign order (.appex BEFORE .app) and resolved entitlements (zero $(...))
      const logLines = readFileSync(tc.logFile, "utf8").split("\n");
      const signLines = logLines.filter((l) => l.startsWith("codesign --force"));
      assert.ok(signLines.length >= 2, "expected at least 2 inside-out codesign calls");
      const lastTwo = signLines.slice(-2);
      assert.match(lastTwo[0], /\.appex/, "first codesign call must sign embedded .appex");
      assert.doesNotMatch(lastTwo[1], /\.appex/, "second codesign call must sign host .app");
      assert.doesNotMatch(
        lastTwo[0],
        /macos-host\/LessonFlowExtension\.entitlements/,
        "must NEVER pass raw template entitlements directly to codesign",
      );
      assert.doesNotMatch(
        lastTwo[1],
        /macos-host\/LessonFlowHost\.entitlements/,
        "must NEVER pass raw template entitlements directly to codesign",
      );

      // Inspect actually signed entitlements recorded in the bundle
      const hostEnt = readFileSync(
        path.join(cleanNotaryOut, "LessonFlow.app/Contents/.mock-signed-entitlements"),
        "utf8",
      );
      const extEnt = readFileSync(
        path.join(
          cleanNotaryOut,
          "LessonFlow.app/Contents/PlugIns/LessonFlow Extension.appex/Contents/.mock-signed-entitlements",
        ),
        "utf8",
      );
      assert.doesNotMatch(hostEnt, /\$\(/, "signed host entitlements must have zero $(...) placeholders");
      assert.doesNotMatch(extEnt, /\$\(/, "signed extension entitlements must have zero $(...) placeholders");
      assert.match(hostEnt, /<string>ABCD123456\.local\.lessonflow\.macos\.shared<\/string>/);
      assert.match(extEnt, /<string>ABCD123456\.local\.lessonflow\.macos\.shared<\/string>/);

      // Verify temporary pre-staple zip was removed and FINAL ZIP + DMG contain the STAPLED app!
      assert.equal(
        existsSync(path.join(cleanNotaryOut, "LessonFlow-macOS-v1.0.1-notarize-tmp.zip")),
        false,
        "temporary pre-staple zip should be removed",
      );
      const finalZip = path.join(cleanNotaryOut, "LessonFlow-macOS-v1.0.1.zip");
      const finalDmg = path.join(cleanNotaryOut, "LessonFlow-macOS-v1.0.1.dmg");
      assert.ok(existsSync(finalZip), "final stapled ZIP must exist");
      assert.ok(existsSync(finalDmg), "final stapled DMG must exist");
      assert.match(
        readFileSync(finalDmg, "utf8"),
        /stapled=yes/,
        "final DMG must be packaged AFTER stapler staple",
      );

      // Extract final ZIP and verify it actually contains the stapled ticket marker!
      const unzipDir = path.join(tc.root, `unzip-${label.replace(/\s+/g, "-")}`);
      mkdirSync(unzipDir, { recursive: true });
      execFileSync("ditto", ["-x", "-k", finalZip, unzipDir], { stdio: "pipe" });
      assert.ok(
        existsSync(path.join(unzipDir, "LessonFlow.app/Contents/CodeResources.stapled")),
        "final ZIP must contain the final stapled LessonFlow.app",
      );
      execFileSync("shasum", ["-a", "256", "-c", "SHA256SUMS.txt"], {
        cwd: cleanNotaryOut,
        stdio: "pipe",
      });
    }
  } finally {
    rmSync(tc.root, { recursive: true, force: true });
  }

  // 6b. Verify package-macos.sh rejects corrupt/unresolved signed entitlements from codesign -d
  const tcCorrupt = createMockToolchain({
    withXcodegen: true,
    corruptSignedEntitlements: true,
  });
  try {
    runScript(
      GEN_SCRIPT,
      ["--method", "xcodegen", "--build-dir", tcCorrupt.buildDir],
      tcCorrupt.env,
    );
    const badRes = runScript(
      PKG_SCRIPT,
      ["--mode", "notarize"],
      {
        ...tcCorrupt.env,
        XCODEPROJ: path.join(tcCorrupt.buildDir, "LessonFlow.xcodeproj"),
        OUT_DIR: tcCorrupt.outDir,
        DEVELOPMENT_TEAM: "ABCD123456",
        SIGNING_IDENTITY: "Developer ID Application: Mock Dev (ABCD123456)",
        NOTARY_PROFILE: "mock-profile",
      },
    );
    assert.notEqual(badRes.status, 0, "unresolved signed entitlements must fail verification");
    assert.match(badRes.stderr, /unresolved build variable placeholder/);
  } finally {
    rmSync(tcCorrupt.root, { recursive: true, force: true });
  }
  console.log(
    "PASS Scripts(R6): inside-out signing resolves entitlements, verifies shared keychain group, and repackages final stapled ZIP/DMG + SHA256SUMS",
  );
}

// --- R10 & R11: project.yml never overwrites plist/entitlements & verify_app_bundle rejects incomplete/stale .appex ---
{
  const yml = readFileSync(
    path.join(PROJECT_ROOT, "safari-extension/macos-host/project.yml"),
    "utf8",
  );
  assert.doesNotMatch(
    yml,
    /^\s+(info|entitlements):\s*$/m,
    "project.yml must not declare XcodeGen info:/entitlements: generator blocks",
  );
  assert.match(yml, /INFOPLIST_FILE:\s*\$\(LF_MACOS_HOST_DIR\)\/Info\.plist\.template/);
  assert.match(yml, /INFOPLIST_FILE:\s*\$\(LF_MACOS_HOST_DIR\)\/Extension-Info\.plist\.template/);
  assert.match(yml, /CODE_SIGN_ENTITLEMENTS:\s*\$\(LF_MACOS_HOST_DIR\)\/LessonFlowHost\.entitlements/);
  assert.match(yml, /CODE_SIGN_ENTITLEMENTS:\s*\$\(LF_MACOS_HOST_DIR\)\/LessonFlowExtension\.entitlements/);

  // Positive controls for R11: valid XML plists AND valid binary plists + custom --build-dir LF_MACOS_HOST_DIR resolution
  for (const [label, opts] of [
    ["valid XML plists", { binaryPlists: false }],
    ["valid binary plists", { binaryPlists: true }],
  ]) {
    const tcOk = createMockToolchain({ withXcodegen: true, ...opts });
    try {
      const g = runScript(
        GEN_SCRIPT,
        ["--method", "xcodegen", "--build-dir", tcOk.buildDir],
        tcOk.env,
      );
      assert.equal(g.status, 0, `${label} generate failed: ${g.stderr}`);
      // Custom --build-dir must produce project.resolved.yml with valid relative LF_MACOS_HOST_DIR
      const resolvedSpec = path.join(tcOk.buildDir, "project.resolved.yml");
      assert.ok(existsSync(resolvedSpec), "custom --build-dir must generate project.resolved.yml");
      const specText = readFileSync(resolvedSpec, "utf8");
      const relMatch = specText.match(/LF_MACOS_HOST_DIR:\s*\$\(PROJECT_DIR\)\/(.+)/);
      assert.ok(relMatch, "project.resolved.yml must define LF_MACOS_HOST_DIR relative to $(PROJECT_DIR)");
      assert.ok(
        existsSync(path.resolve(tcOk.buildDir, relMatch[1].trim(), "Info.plist.template")),
        "resolved LF_MACOS_HOST_DIR must point to real Info.plist.template",
      );

      const r = runScript(
        PKG_SCRIPT,
        ["--mode", "debug"],
        {
          ...tcOk.env,
          XCODEPROJ: path.join(tcOk.buildDir, "LessonFlow.xcodeproj"),
          OUT_DIR: tcOk.outDir,
        },
      );
      assert.equal(r.status, 0, `verify_app_bundle must pass on ${label}, stderr=${r.stderr}`);
      // Verify package-macos.sh passed resolved LF_MACOS_HOST_DIR to xcodebuild
      const logText = readFileSync(tcOk.logFile, "utf8");
      assert.match(logText, /LF_MACOS_HOST_DIR=.*safari-extension\/macos-host/);
    } finally {
      rmSync(tcOk.root, { recursive: true, force: true });
    }
  }

  // Negative tests for R11 verify_app_bundle (all 4 Codex bypasses + existing 5 negative cases)
  for (const [label, opts, expectedErr] of [
    ["wrong host CFBundleIdentifier with right extension ID", { wrongHostBundleId: true }, /Host CFBundleIdentifier mismatch/],
    ["deleted LFExtensionBundleIdentifier with decoy in other key", { deleteLfExtIdWithDecoy: true }, /Host LFExtensionBundleIdentifier mismatch/],
    ["NSExtensionPrincipalClass with trailing Old suffix", { principalClassSuffix: "Old" }, /NSExtensionPrincipalClass invalid/],
    ["empty manifest content_scripts with files still present", { emptyContentScripts: true }, /content_scripts must declare 2 entries/],
    ["wrong content_scripts[0].js load order", { wrongContentScriptOrder: true }, /main content_script js\/order mismatch/],
    ["wrong extension CFBundleIdentifier", { wrongExtBundleId: true }, /Extension CFBundleIdentifier mismatch/],
    ["mismatched Host/Extension LFKeychainAccessGroup", { mismatchKeychainGroup: true }, /LFKeychainAccessGroup mismatch/],
    ["empty .appex Resources", { emptyAppexResources: true }, /Missing manifest\.json/],
    ["missing doc-frame-bridge.js", { omitDocBridge: true }, /doc-frame-bridge\.js/],
    ["stale lessonflow-core.js hash", { staleCoreHash: true }, /SHA-256.*does not match/],
    ["invalid extension point", { badExtPlist: true }, /NSExtensionPointIdentifier mismatch/],
  ]) {
    const tcBad = createMockToolchain({ withXcodegen: true, ...opts });
    try {
      const g = runScript(
        GEN_SCRIPT,
        ["--method", "xcodegen", "--build-dir", tcBad.buildDir],
        tcBad.env,
      );
      assert.equal(g.status, 0);
      const r = runScript(
        PKG_SCRIPT,
        ["--mode", "debug"],
        {
          ...tcBad.env,
          XCODEPROJ: path.join(tcBad.buildDir, "LessonFlow.xcodeproj"),
          OUT_DIR: tcBad.outDir,
        },
      );
      assert.notEqual(r.status, 0, `verify_app_bundle must fail on ${label}`);
      assert.match(r.stderr, expectedErr, `unexpected stderr for ${label}: ${r.stderr}`);
    } finally {
      rmSync(tcBad.root, { recursive: true, force: true });
    }
  }
  console.log(
    "PASS Scripts(R10-R11): project.yml preserves templates, custom --build-dir resolves LF_MACOS_HOST_DIR, and plutil/manifest verifier passes XML+binary & rejects all 11 broken bundles",
  );
}
