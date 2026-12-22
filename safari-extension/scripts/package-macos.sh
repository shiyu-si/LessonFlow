#!/usr/bin/env bash
# Reproducible macOS build, archive, ZIP/DMG packaging, and opt-in notarization helper.
# Run from project/ root on a Mac with full Xcode 15+.
#
# Usage:
#   bash safari-extension/scripts/package-macos.sh --mode debug [--dry-run]
#   bash safari-extension/scripts/package-macos.sh --mode release [--dry-run]
#   bash safari-extension/scripts/package-macos.sh --mode package [--dry-run]
#   bash safari-extension/scripts/package-macos.sh --mode notarize [--dry-run]
#
# Environment variables (never hardcoded):
#   XCODEPROJ          Path to generated .xcodeproj (default auto-detected under build/xcode)
#   SCHEME             Xcode scheme (default auto-detected via xcodebuild -list)
#   DEVELOPMENT_TEAM   Apple Developer Team ID (required for --mode notarize)
#   SIGNING_IDENTITY   Developer ID Application identity (required for --mode notarize;
#                      legacy SIGN_IDENTITY is also accepted as fallback)
#   NOTARY_PROFILE     Keychain profile for xcrun notarytool (required for --mode notarize)
#   OUT_DIR            Output directory (default: build/release)
#   REUSE_EXISTING_APP Set to 1 to skip rebuilding Release archive in package/notarize when
#                      $OUT_DIR/LessonFlow.app already exists

set -euo pipefail

MODE="debug"
DRY_RUN="0"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      [[ $# -ge 2 ]] || { echo "ERROR: --mode requires a value" >&2; exit 1; }
      MODE="$2"
      shift 2
      ;;
    --mode=*)
      MODE="${1#--mode=}"
      shift
      ;;
    --dry-run)
      DRY_RUN="1"
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
EXT_DIR="$PROJECT_ROOT/safari-extension"
OUT_DIR="${OUT_DIR:-$PROJECT_ROOT/build/release}"
VERSION="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("safari-extension/config.json","utf8")).version)')"
KEYCHAIN_GROUP_SUFFIX="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("safari-extension/config.json","utf8")).keychainAccessGroupSuffix)')"

# Standardize on SIGNING_IDENTITY while keeping backward-compatible SIGN_IDENTITY fallback
SIGNING_IDENTITY="${SIGNING_IDENTITY:-${SIGN_IDENTITY:-}}"

cd "$PROJECT_ROOT"

DEBUG_DIR="$OUT_DIR/debug"
ARCHIVE_PATH="$OUT_DIR/LessonFlow-v${VERSION}.xcarchive"
APP_PATH="$OUT_DIR/LessonFlow.app"
ZIP_PATH="$OUT_DIR/LessonFlow-macOS-v${VERSION}.zip"
DMG_PATH="$OUT_DIR/LessonFlow-macOS-v${VERSION}.dmg"

if [[ "$DRY_RUN" == "1" ]]; then
  echo "[DRY-RUN] mode=$MODE version=$VERSION out_dir=$OUT_DIR"
  echo "Would verify resources via: node safari-extension/build-extension.mjs"
  echo "Would check toolchain via:  node safari-extension/check-toolchain.mjs --require-xcode"
  echo "Would discover scheme via:  xcodebuild -list -project <XCODEPROJ>"
  case "$MODE" in
    debug)
      echo "Would build Debug macOS app + embedded .appex into $DEBUG_DIR/LessonFlow.app via xcodebuild -configuration Debug build"
      ;;
    release)
      echo "Would archive Release .xcarchive -> $APP_PATH and verify embedded .appex hygiene (no test files / secrets)"
      ;;
    package)
      echo "Would build Release .xcarchive -> $APP_PATH (unless REUSE_EXISTING_APP=1), then produce $(basename "$ZIP_PATH"), $(basename "$DMG_PATH"), and SHA256SUMS.txt"
      ;;
    notarize)
      echo "Would build Release .xcarchive -> $APP_PATH (unless REUSE_EXISTING_APP=1), render resolved entitlements (no \$(...) placeholders) for <DEVELOPMENT_TEAM>.${KEYCHAIN_GROUP_SUFFIX}, codesign inside-out (.appex then .app) with SIGNING_IDENTITY + --options runtime --timestamp, verify shared keychain-access-groups on both signed bundles, submit via xcrun notarytool --wait, staple via xcrun stapler, verify via spctl + codesign --verify --deep --strict, and repackage final $(basename "$ZIP_PATH"), $(basename "$DMG_PATH"), and SHA256SUMS.txt"
      ;;
    *)
      echo "Unsupported mode: $MODE" >&2
      exit 1
      ;;
  esac
  exit 0
fi

node "$EXT_DIR/build-extension.mjs"
node "$EXT_DIR/check-toolchain.mjs" --require-xcode

XCODEPROJ="${XCODEPROJ:-}"
if [[ -z "$XCODEPROJ" ]]; then
  if [[ -d "$PROJECT_ROOT/build/xcode/LessonFlow.xcodeproj" ]]; then
    XCODEPROJ="$PROJECT_ROOT/build/xcode/LessonFlow.xcodeproj"
  elif [[ -d "$PROJECT_ROOT/build/xcode/LessonFlow/LessonFlow.xcodeproj" ]]; then
    XCODEPROJ="$PROJECT_ROOT/build/xcode/LessonFlow/LessonFlow.xcodeproj"
  else
    echo "BLOCKED: No generated .xcodeproj found under build/xcode. Run safari-extension/scripts/generate-xcode-project.sh first." >&2
    exit 2
  fi
fi

SCHEME="${SCHEME:-}"
if [[ -z "$SCHEME" ]]; then
  SCHEME="$(xcodebuild -list -json -project "$XCODEPROJ" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const s=d.project?.schemes||[]; console.log(s.find(x=>/macOS/i.test(x))||s[0]||"")')"
fi
if [[ -z "$SCHEME" ]]; then
  echo "ERROR: Could not detect Xcode scheme from $XCODEPROJ" >&2
  exit 1
fi
echo "Using project=$XCODEPROJ scheme=$SCHEME mode=$MODE"

mkdir -p "$OUT_DIR"

verify_app_bundle() {
  local app="$1"
  [[ -d "$app" ]] || { echo "Missing .app at $app" >&2; exit 1; }
  local appex
  appex="$(find "$app/Contents/PlugIns" -maxdepth 1 -name '*.appex' -print -quit)"
  [[ -n "$appex" ]] || { echo "Missing embedded .appex in $app/Contents/PlugIns" >&2; exit 1; }
  if find "$app" -iname '*KeychainStoreTests*' | grep -q .; then
    echo "ERROR: Test files leaked into .app bundle!" >&2
    exit 1
  fi
  node -e '
    const fs = require("fs");
    const path = require("path");
    const crypto = require("crypto");
    const { execFileSync } = require("child_process");
    const assert = require("assert");
    const [appPath, appexPath, projectRoot] = process.argv.slice(1);
    const fail = (msg) => { console.error("ERROR: " + msg); process.exit(1); };

    function readPlistJson(plistPath, label) {
      if (!fs.existsSync(plistPath)) fail(`Missing ${label} Info.plist at ${plistPath}`);
      try {
        const jsonText = execFileSync("plutil", ["-convert", "json", "-o", "-", plistPath], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
        const obj = JSON.parse(jsonText);
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
          fail(`${label} Info.plist did not parse to a dictionary`);
        }
        return obj;
      } catch (err) {
        fail(`Failed to parse ${label} Info.plist via plutil: ${err.stderr || err.message}`);
      }
    }

    const cfg = JSON.parse(fs.readFileSync(path.join(projectRoot, "safari-extension/config.json"), "utf8"));
    const hostPlist = readPlistJson(path.join(appPath, "Contents/Info.plist"), "host");
    const extPlist = readPlistJson(path.join(appexPath, "Contents/Info.plist"), "extension");

    // 1. Exact host & extension bundle identifiers and native extension keys
    if (hostPlist.CFBundleIdentifier !== cfg.hostBundleId) {
      fail(`Host CFBundleIdentifier mismatch: expected "${cfg.hostBundleId}", got "${hostPlist.CFBundleIdentifier}"`);
    }
    if (hostPlist.LFExtensionBundleIdentifier !== cfg.extensionBundleId) {
      fail(`Host LFExtensionBundleIdentifier mismatch: expected "${cfg.extensionBundleId}", got "${hostPlist.LFExtensionBundleIdentifier}"`);
    }
    if (extPlist.CFBundleIdentifier !== cfg.extensionBundleId) {
      fail(`Extension CFBundleIdentifier mismatch: expected "${cfg.extensionBundleId}", got "${extPlist.CFBundleIdentifier}"`);
    }
    const nsExt = extPlist.NSExtension;
    if (!nsExt || typeof nsExt !== "object") {
      fail("Extension Info.plist missing NSExtension dictionary");
    }
    if (nsExt.NSExtensionPointIdentifier !== cfg.extensionPointIdentifier) {
      fail(`Extension NSExtensionPointIdentifier mismatch: expected "${cfg.extensionPointIdentifier}", got "${nsExt.NSExtensionPointIdentifier}"`);
    }
    const principalClass = String(nsExt.NSExtensionPrincipalClass || "");
    if (!/^(?:[A-Za-z_][A-Za-z0-9_]*\.)?SafariWebExtensionHandler$/.test(principalClass)) {
      fail(`Extension NSExtensionPrincipalClass invalid: "${principalClass}"`);
    }

    // 2. Dual-target Keychain configuration consistency (service + shared access group)
    if (hostPlist.LFKeychainService !== cfg.keychainService) {
      fail(`Host LFKeychainService mismatch: expected "${cfg.keychainService}", got "${hostPlist.LFKeychainService}"`);
    }
    if (extPlist.LFKeychainService !== cfg.keychainService) {
      fail(`Extension LFKeychainService mismatch: expected "${cfg.keychainService}", got "${extPlist.LFKeychainService}"`);
    }
    const hostGroup = String(hostPlist.LFKeychainAccessGroup || "");
    const extGroup = String(extPlist.LFKeychainAccessGroup || "");
    if (!hostGroup || !extGroup) {
      fail(`Both host and extension Info.plist must define LFKeychainAccessGroup (host="${hostGroup}", ext="${extGroup}")`);
    }
    if (/\$\([^)]+\)/.test(hostGroup) || /\$\([^)]+\)/.test(extGroup)) {
      fail(`Unresolved build variable in LFKeychainAccessGroup (host="${hostGroup}", ext="${extGroup}")`);
    }
    if (hostGroup !== extGroup) {
      fail(`Host/Extension LFKeychainAccessGroup mismatch: host="${hostGroup}" vs ext="${extGroup}"`);
    }
    if (!hostGroup.endsWith("." + cfg.keychainAccessGroupSuffix)) {
      fail(`LFKeychainAccessGroup "${hostGroup}" must end with ".${cfg.keychainAccessGroupSuffix}"`);
    }

    // 3. Locate Web Extension resources inside .appex (flat Resources/ or folder-ref Resources/resources/)
    const candA = path.join(appexPath, "Contents/Resources");
    const candB = path.join(appexPath, "Contents/Resources/resources");
    const resDir = fs.existsSync(path.join(candA, "manifest.json"))
      ? candA
      : fs.existsSync(path.join(candB, "manifest.json"))
        ? candB
        : null;
    if (!resDir) fail("Missing manifest.json inside embedded .appex Resources");

    const manifest = JSON.parse(fs.readFileSync(path.join(resDir, "manifest.json"), "utf8"));
    if (manifest.manifest_version !== 3) fail("Embedded manifest_version is not 3");
    if (manifest.version !== cfg.version) {
      fail(`Embedded manifest version (${manifest.version}) != config (${cfg.version})`);
    }

    // 4. Structured manifest declaration checks (background, popup, permissions, content_scripts order & all_frames)
    if (manifest.background?.service_worker !== "background.js") {
      fail(`Embedded manifest background.service_worker must be "background.js", got "${manifest.background?.service_worker}"`);
    }
    if (manifest.background?.type !== "module") {
      fail(`Embedded manifest background.type must be "module", got "${manifest.background?.type}"`);
    }
    if (manifest.action?.default_popup !== "popup.html") {
      fail(`Embedded manifest action.default_popup must be "popup.html", got "${manifest.action?.default_popup}"`);
    }
    const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
    for (const p of ["storage", "nativeMessaging"]) {
      if (!perms.includes(p)) fail(`Embedded manifest missing permission "${p}"`);
    }
    const hostPerms = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
    for (const hp of ["https://api.deepseek.com/*", ...cfg.safariMatches, ...cfg.docFrameMatches]) {
      if (!hostPerms.includes(hp)) fail(`Embedded manifest missing host_permission "${hp}"`);
    }
    if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length !== 2) {
      fail(`Embedded manifest content_scripts must declare 2 entries (main + doc-frame-bridge), got ${manifest.content_scripts?.length ?? 0}`);
    }
    const [mainCs, docCs] = manifest.content_scripts;
    try {
      assert.deepStrictEqual(mainCs.matches, cfg.safariMatches);
    } catch {
      fail(`Embedded manifest main content_script matches mismatch: ${JSON.stringify(mainCs.matches)}`);
    }
    try {
      assert.deepStrictEqual(mainCs.js, ["gm-bridge.js", "content/lessonflow-core.js"]);
    } catch {
      fail(`Embedded manifest main content_script js/order mismatch: ${JSON.stringify(mainCs.js)}`);
    }
    if (mainCs.all_frames !== false) {
      fail(`Embedded manifest main content_script all_frames must be false, got ${mainCs.all_frames}`);
    }
    if (mainCs.run_at !== "document_end") {
      fail(`Embedded manifest main content_script run_at must be "document_end", got "${mainCs.run_at}"`);
    }
    try {
      assert.deepStrictEqual(docCs.matches, cfg.docFrameMatches);
    } catch {
      fail(`Embedded manifest doc-frame-bridge matches mismatch: ${JSON.stringify(docCs.matches)}`);
    }
    try {
      assert.deepStrictEqual(docCs.js, ["doc-frame-bridge.js"]);
    } catch {
      fail(`Embedded manifest doc-frame-bridge js mismatch: ${JSON.stringify(docCs.js)}`);
    }
    if (docCs.all_frames !== true) {
      fail(`Embedded manifest doc-frame-bridge all_frames must be true, got ${docCs.all_frames}`);
    }
    if (docCs.run_at !== "document_end") {
      fail(`Embedded manifest doc-frame-bridge run_at must be "document_end", got "${docCs.run_at}"`);
    }

    // 5. Required files, icons, and byte-exact lessonflow-core.js SHA-256
    const requiredFiles = [
      "manifest.json",
      "background.js",
      "gm-bridge.js",
      "doc-frame-bridge.js",
      "content/lessonflow-core.js",
      "popup.html",
      "popup.js",
    ];
    for (const rel of requiredFiles) {
      const full = path.join(resDir, rel);
      if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
        fail("Missing or empty required extension resource in .appex: " + rel);
      }
    }

    const iconPaths = new Set([
      ...Object.values(manifest.icons || {}),
      ...Object.values(manifest.action?.default_icon || {}),
    ]);
    if (iconPaths.size === 0) fail("Embedded manifest declares no icons");
    for (const rel of iconPaths) {
      const full = path.join(resDir, rel);
      if (!fs.existsSync(full) || fs.statSync(full).size < 24) {
        fail("Missing or invalid icon in .appex: " + rel);
      }
    }

    const sha256 = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
    const srcHash = sha256(path.join(projectRoot, "LessonFlow.user.js"));
    const embeddedHash = sha256(path.join(resDir, "content/lessonflow-core.js"));
    if (srcHash !== embeddedHash) {
      fail(`Embedded lessonflow-core.js SHA-256 (${embeddedHash}) does not match LessonFlow.user.js (${srcHash})`);
    }
  ' "$app" "$appex" "$PROJECT_ROOT"
  echo "Verified embedded extension (structured plists, manifest, resources, icons, Keychain config & core SHA-256): $appex"
}

RESOLVED_HOST_DIR="$EXT_DIR/macos-host"

build_release_app() {
  if [[ "${REUSE_EXISTING_APP:-0}" == "1" && -d "$APP_PATH" ]]; then
    echo "Reusing existing Release app at $APP_PATH (REUSE_EXISTING_APP=1)"
    verify_app_bundle "$APP_PATH"
    return 0
  fi
  rm -rf "$ARCHIVE_PATH" "$APP_PATH"
  xcodebuild -project "$XCODEPROJ" -scheme "$SCHEME" -configuration Release \
    LF_MACOS_HOST_DIR="$RESOLVED_HOST_DIR" \
    ${DEVELOPMENT_TEAM:+DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM"} \
    archive -archivePath "$ARCHIVE_PATH"
  [[ -d "$ARCHIVE_PATH/Products/Applications/LessonFlow.app" ]] || {
    echo "ERROR: Archive did not produce Products/Applications/LessonFlow.app" >&2
    exit 1
  }
  cp -R "$ARCHIVE_PATH/Products/Applications/LessonFlow.app" "$APP_PATH"
  verify_app_bundle "$APP_PATH"
}

package_artifacts() {
  verify_app_bundle "$APP_PATH"
  local stage_dir
  stage_dir="$(mktemp -d)"
  cp -R "$APP_PATH" "$stage_dir/"
  ln -s /Applications "$stage_dir/Applications"
  rm -f "$ZIP_PATH" "$DMG_PATH"
  ditto -c -k --keepParent "$APP_PATH" "$ZIP_PATH"
  hdiutil create -volname "LessonFlow ${VERSION}" -srcfolder "$stage_dir" -ov -format UDZO "$DMG_PATH"
  rm -rf "$stage_dir"
  (cd "$OUT_DIR" && shasum -a 256 "$(basename "$ZIP_PATH")" "$(basename "$DMG_PATH")" > SHA256SUMS.txt)
  echo "Packaged artifacts in $OUT_DIR:"
  cat "$OUT_DIR/SHA256SUMS.txt"
}

render_entitlements() {
  local src="$1"
  local dst="$2"
  local team="$3"
  local suffix="$4"
  node -e '
    const fs = require("fs");
    const [src, dst, team, suffix] = process.argv.slice(1);
    const raw = fs.readFileSync(src, "utf8");
    const rendered = raw
      .replaceAll("$(AppIdentifierPrefix)", team + ".")
      .replaceAll("$(LF_KEYCHAIN_GROUP_SUFFIX)", suffix);
    if (/\$\([^)]+\)/.test(rendered)) {
      console.error("ERROR: Unresolved build variable remaining in rendered entitlements:", dst);
      process.exit(1);
    }
    const expected = `${team}.${suffix}`;
    if (!rendered.includes(`<string>${expected}</string>`)) {
      console.error("ERROR: Rendered entitlements missing expected shared keychain group:", expected);
      process.exit(1);
    }
    fs.writeFileSync(dst, rendered, "utf8");
  ' "$src" "$dst" "$team" "$suffix"
}

verify_signed_keychain_group() {
  local bundle="$1"
  local expected_group="$2"
  local label="$3"
  local ent_xml
  ent_xml="$(codesign -d --entitlements :- "$bundle" 2>/dev/null)"
  if printf '%s' "$ent_xml" | grep -Fq '$('; then
    echo "ERROR: Signed $label entitlements contain unresolved build variable placeholder!" >&2
    exit 1
  fi
  if ! printf '%s' "$ent_xml" | grep -Fq "<string>${expected_group}</string>"; then
    echo "ERROR: Signed $label entitlements missing expected shared keychain-access-group '${expected_group}'!" >&2
    exit 1
  fi
  local plist="$bundle/Contents/Info.plist"
  if [[ -f "$plist" ]]; then
    node -e '
      const { execFileSync } = require("child_process");
      const [plistPath, expectedGroup, label] = process.argv.slice(1);
      const obj = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", plistPath], { encoding: "utf8" }));
      const group = String(obj.LFKeychainAccessGroup || "");
      if (/\$\([^)]+\)/.test(group)) {
        console.error(`ERROR: ${label} Info.plist LFKeychainAccessGroup contains unresolved placeholder: ${group}`);
        process.exit(1);
      }
      if (group !== expectedGroup) {
        console.error(`ERROR: ${label} Info.plist LFKeychainAccessGroup (${group}) does not match expected (${expectedGroup})`);
        process.exit(1);
      }
    ' "$plist" "$expected_group" "$label"
  fi
  echo "Verified signed shared keychain group on $label: $expected_group"
}

case "$MODE" in
  debug)
    rm -rf "$DEBUG_DIR"
    mkdir -p "$DEBUG_DIR"
    xcodebuild -project "$XCODEPROJ" -scheme "$SCHEME" -configuration Debug \
      LF_MACOS_HOST_DIR="$RESOLVED_HOST_DIR" \
      ${DEVELOPMENT_TEAM:+DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM"} \
      CONFIGURATION_BUILD_DIR="$DEBUG_DIR" build
    verify_app_bundle "$DEBUG_DIR/LessonFlow.app"
    echo "Debug app ready: $DEBUG_DIR/LessonFlow.app"
    ;;

  release)
    build_release_app
    echo "Release app ready: $APP_PATH"
    ;;

  package)
    build_release_app
    package_artifacts
    ;;

  notarize)
    [[ -n "$SIGNING_IDENTITY" ]] || { echo "ERROR: SIGNING_IDENTITY is required for --mode notarize" >&2; exit 1; }
    [[ -n "${NOTARY_PROFILE:-}" ]] || { echo "ERROR: NOTARY_PROFILE is required for --mode notarize" >&2; exit 1; }
    [[ -n "${DEVELOPMENT_TEAM:-}" ]] || { echo "ERROR: DEVELOPMENT_TEAM is required for --mode notarize to resolve shared keychain-access-groups" >&2; exit 1; }
    if [[ ! "$DEVELOPMENT_TEAM" =~ ^[A-Za-z0-9]{10}$ ]]; then
      echo "ERROR: DEVELOPMENT_TEAM must be a 10-character Apple Team ID (got '$DEVELOPMENT_TEAM')" >&2
      exit 1
    fi

    build_release_app
    APPEX_PATH="$(find "$APP_PATH/Contents/PlugIns" -maxdepth 1 -name '*.appex' -print -quit)"
    EXPECTED_GROUP="${DEVELOPMENT_TEAM}.${KEYCHAIN_GROUP_SUFFIX}"

    ENT_TMP="$(mktemp -d)"
    trap 'rm -rf "$ENT_TMP"' EXIT
    HOST_ENT_RENDERED="$ENT_TMP/LessonFlowHost.rendered.entitlements"
    EXT_ENT_RENDERED="$ENT_TMP/LessonFlowExtension.rendered.entitlements"
    render_entitlements "$EXT_DIR/macos-host/LessonFlowHost.entitlements" "$HOST_ENT_RENDERED" "$DEVELOPMENT_TEAM" "$KEYCHAIN_GROUP_SUFFIX"
    render_entitlements "$EXT_DIR/macos-host/LessonFlowExtension.entitlements" "$EXT_ENT_RENDERED" "$DEVELOPMENT_TEAM" "$KEYCHAIN_GROUP_SUFFIX"

    # Inside-out signing: embedded .appex first, then host .app, using RESOLVED entitlements
    codesign --force --options runtime --timestamp \
      --entitlements "$EXT_ENT_RENDERED" \
      --sign "$SIGNING_IDENTITY" "$APPEX_PATH"
    codesign --force --options runtime --timestamp \
      --entitlements "$HOST_ENT_RENDERED" \
      --sign "$SIGNING_IDENTITY" "$APP_PATH"
    codesign --verify --deep --strict --verbose=2 "$APP_PATH"

    verify_signed_keychain_group "$APPEX_PATH" "$EXPECTED_GROUP" "extension (.appex)"
    verify_signed_keychain_group "$APP_PATH" "$EXPECTED_GROUP" "host (.app)"

    NOTARY_ZIP="$OUT_DIR/LessonFlow-macOS-v${VERSION}-notarize-tmp.zip"
    rm -f "$NOTARY_ZIP"
    ditto -c -k --keepParent "$APP_PATH" "$NOTARY_ZIP"
    xcrun notarytool submit "$NOTARY_ZIP" --keychain-profile "$NOTARY_PROFILE" --wait
    rm -f "$NOTARY_ZIP"

    xcrun stapler staple "$APP_PATH"
    xcrun stapler validate "$APP_PATH"
    spctl -a -vvv -t execute "$APP_PATH"

    # Repackage FINAL signed + notarized + stapled .app into final ZIP, DMG, and SHA256SUMS.txt
    package_artifacts
    echo "Signed, notarized, stapled, Gatekeeper-verified, and packaged final artifacts: $ZIP_PATH, $DMG_PATH"
    ;;

  *)
    echo "Unsupported mode: $MODE" >&2
    exit 1
    ;;
esac
