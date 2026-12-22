#!/usr/bin/env bash
# Reproducible macOS Xcode project generator for LessonFlow Safari Web Extension.
# Run from project/ root. Never hardcodes machine paths or Apple Developer Team IDs.
#
# Usage:
#   bash safari-extension/scripts/generate-xcode-project.sh [--method auto|xcodegen|packager|converter] [--build-dir <dir>]
#
# Environment overrides:
#   BUILD_DIR          Output directory (default: build/xcode)
#   DEVELOPMENT_TEAM   Optional Apple Developer Team ID (empty for unsigned inspection)
#
# Exit codes:
#   0  Complete dual-target Xcode project generated & verified (all native files, entitlements,
#      Info.plist templates, xcconfig, AppIcon, and Web Extension resources integrated)
#   1  Invalid arguments or generation/verification failure
#   2  Toolchain missing (no full Xcode / required generator)
#   3  BLOCKED: Generator produced an unintegrated scaffold (manual native integration not supported)

set -euo pipefail

METHOD="auto"
BUILD_DIR="${BUILD_DIR:-}"

usage() {
  cat <<'EOF'
Usage: bash safari-extension/scripts/generate-xcode-project.sh [options]

Options:
  --method <auto|xcodegen|packager|converter>
      auto       Prefer xcodegen (full zero-manual-step dual-target integration).
                 Blocks with exit code 3 if only packager/converter is available.
      xcodegen   Generate integrated dual-target .xcodeproj from macos-host/project.yml.
      packager   Run Apple xcrun safari-web-extension-packager and verify native integration;
                 blocks with exit code 3 if native files/entitlements/Keychain are not integrated.
      converter  Run legacy xcrun safari-web-extension-converter and verify native integration;
                 blocks with exit code 3 if native files/entitlements/Keychain are not integrated.
  --build-dir <dir>
      Output directory (default: build/xcode)
  -h, --help
      Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --method)
      [[ $# -ge 2 ]] || { echo "ERROR: --method requires a value" >&2; usage >&2; exit 1; }
      METHOD="$2"
      shift 2
      ;;
    --method=*)
      METHOD="${1#--method=}"
      shift
      ;;
    --build-dir)
      [[ $# -ge 2 ]] || { echo "ERROR: --build-dir requires a value" >&2; usage >&2; exit 1; }
      BUILD_DIR="$2"
      shift 2
      ;;
    --build-dir=*)
      BUILD_DIR="${1#--build-dir=}"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

case "$METHOD" in
  auto|xcodegen|packager|converter) ;;
  *)
    echo "ERROR: Unsupported --method '$METHOD' (expected auto, xcodegen, packager, or converter)" >&2
    exit 1
    ;;
esac

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
EXT_DIR="$PROJECT_ROOT/safari-extension"
BUILD_DIR="${BUILD_DIR:-$PROJECT_ROOT/build/xcode}"
HOST_BUNDLE_ID="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("safari-extension/config.json","utf8")).hostBundleId)')"
APP_NAME="LessonFlow"

cd "$PROJECT_ROOT"

verify_integrated_project() {
  local proj="$1"
  local pbxproj="$proj/project.pbxproj"
  if [[ ! -f "$pbxproj" ]]; then
    echo "ERROR: Missing project.pbxproj at $pbxproj" >&2
    return 1
  fi
  local missing=()
  local required=(
    "LessonFlowApp.swift"
    "KeyRevealController.swift"
    "SafariWebExtensionHandler.swift"
    "KeychainStore.swift"
    "LessonFlowHost.entitlements"
    "LessonFlowExtension.entitlements"
    "Info.plist.template"
    "Extension-Info.plist.template"
    "LessonFlow.xcconfig.template"
    "INFOPLIST_FILE"
    "CODE_SIGN_ENTITLEMENTS"
    "Assets.xcassets"
    "resources"
  )
  for item in "${required[@]}"; do
    if ! grep -Fq "$item" "$pbxproj"; then
      missing+=("$item")
    fi
  done
  if grep -Fq "KeychainStoreTests.swift" "$pbxproj"; then
    echo "ERROR: KeychainStoreTests.swift leaked into $pbxproj!" >&2
    return 1
  fi
  if [[ ${#missing[@]} -gt 0 ]]; then
    echo "BLOCKED: Generated project at $proj is an unintegrated scaffold missing required native components:" >&2
    for m in "${missing[@]}"; do
      echo "  - $m" >&2
    done
    echo "Apple's safari-web-extension-packager / converter cannot automatically wire the SwiftUI host, shared KeychainStore, dual entitlements, xcconfig, Info.plist templates, and AppIcon." >&2
    echo "Install xcodegen (brew install xcodegen) and run:" >&2
    echo "  bash safari-extension/scripts/generate-xcode-project.sh --method xcodegen" >&2
    return 3
  fi
  return 0
}

echo "[1/4] Syncing core script and validating Safari Web Extension resources..."
node "$EXT_DIR/build-extension.mjs"

echo "[2/4] Checking local macOS Xcode toolchain..."
if ! node "$EXT_DIR/check-toolchain.mjs" --require-xcode; then
  echo "" >&2
  echo "BLOCKED: Full Xcode (xcodebuild + xcodegen) is required to generate an integrated .xcodeproj." >&2
  echo "On a Mac with Xcode 15+ and xcodegen installed, run from project/:" >&2
  echo "  bash safari-extension/scripts/generate-xcode-project.sh --method xcodegen" >&2
  exit 2
fi

mkdir -p "$BUILD_DIR"

SELECTED="$METHOD"
if [[ "$SELECTED" == "auto" ]]; then
  if command -v xcodegen >/dev/null 2>&1; then
    SELECTED="xcodegen"
  else
    echo "BLOCKED: xcodegen is required for fully reproducible dual-target native integration (Host SwiftUI + Extension Handler + shared KeychainStore + entitlements + Info.plist + xcconfig + AppIcon)." >&2
    echo "Fallback packager/converter paths only create an unintegrated Apple scaffold and will not be reported as a complete project." >&2
    echo "Install xcodegen (brew install xcodegen) and re-run, or inspect the Apple scaffold explicitly with --method packager (which will exit 3 until integrated)." >&2
    exit 3
  fi
fi

echo "[3/4] Generating dual-target macOS Xcode project into $BUILD_DIR (method=$SELECTED)..."
TEMPLATE_GUARD_FILES=(
  "$EXT_DIR/macos-host/Info.plist.template"
  "$EXT_DIR/macos-host/Extension-Info.plist.template"
  "$EXT_DIR/macos-host/LessonFlowHost.entitlements"
  "$EXT_DIR/macos-host/LessonFlowExtension.entitlements"
)
BEFORE_TEMPLATE_SUMS="$(shasum -a 256 "${TEMPLATE_GUARD_FILES[@]}")"

case "$SELECTED" in
  xcodegen)
    command -v xcodegen >/dev/null 2>&1 || {
      echo "BLOCKED: xcodegen not found in PATH." >&2
      exit 2
    }
    ABS_BUILD_DIR="$(cd "$BUILD_DIR" && pwd -P)"
    ABS_HOST_DIR="$(cd "$EXT_DIR/macos-host" && pwd -P)"
    REL_HOST_DIR="$(node -e 'const path=require("path"); console.log(path.relative(process.argv[1], process.argv[2]))' "$ABS_BUILD_DIR" "$ABS_HOST_DIR")"
    for req_tpl in Info.plist.template Extension-Info.plist.template LessonFlowHost.entitlements LessonFlowExtension.entitlements; do
      [[ -f "$ABS_BUILD_DIR/$REL_HOST_DIR/$req_tpl" ]] || {
        echo "ERROR: Resolved LF_MACOS_HOST_DIR ($REL_HOST_DIR) does not contain $req_tpl" >&2
        exit 1
      }
    done
    SPEC_TO_USE="$EXT_DIR/macos-host/project.yml"
    if [[ "$REL_HOST_DIR" != "../../safari-extension/macos-host" ]]; then
      SPEC_TO_USE="$ABS_BUILD_DIR/project.resolved.yml"
      cat > "$SPEC_TO_USE" <<EOF
include:
  - ${REL_HOST_DIR}/project.yml
settings:
  base:
    LF_MACOS_HOST_DIR: \$(PROJECT_DIR)/${REL_HOST_DIR}
EOF
      echo "Using custom --build-dir wrapper spec with LF_MACOS_HOST_DIR=\$(PROJECT_DIR)/${REL_HOST_DIR}"
    fi
    xcodegen generate --spec "$SPEC_TO_USE" --project "$ABS_BUILD_DIR"
    XCODEPROJ="$ABS_BUILD_DIR/$APP_NAME.xcodeproj"
    ;;
  packager)
    xcrun --find safari-web-extension-packager >/dev/null 2>&1 || {
      echo "BLOCKED: xcrun safari-web-extension-packager not found." >&2
      exit 2
    }
    xcrun safari-web-extension-packager "$EXT_DIR/resources" \
      --project-location "$BUILD_DIR" \
      --app-name "$APP_NAME" \
      --bundle-identifier "$HOST_BUNDLE_ID" \
      --macos-only \
      --swift \
      --copy-resources \
      --no-open
    XCODEPROJ="$BUILD_DIR/$APP_NAME/$APP_NAME.xcodeproj"
    ;;
  converter)
    xcrun --find safari-web-extension-converter >/dev/null 2>&1 || {
      echo "BLOCKED: xcrun safari-web-extension-converter not found." >&2
      exit 2
    }
    xcrun safari-web-extension-converter "$EXT_DIR/resources" \
      --project-location "$BUILD_DIR" \
      --app-name "$APP_NAME" \
      --bundle-identifier "$HOST_BUNDLE_ID" \
      --macos-only \
      --swift \
      --copy-resources \
      --no-open
    XCODEPROJ="$BUILD_DIR/$APP_NAME/$APP_NAME.xcodeproj"
    ;;
esac

echo "[4/4] Verifying native template integrity, target integration, and schemes via xcodebuild -list..."
AFTER_TEMPLATE_SUMS="$(shasum -a 256 "${TEMPLATE_GUARD_FILES[@]}")"
if [[ "$BEFORE_TEMPLATE_SUMS" != "$AFTER_TEMPLATE_SUMS" ]]; then
  echo "ERROR: Project generator modified existing plist or entitlements templates!" >&2
  exit 1
fi
verify_integrated_project "$XCODEPROJ"
xcodebuild -list -project "$XCODEPROJ"
echo "Generated and verified integrated project: $XCODEPROJ"
