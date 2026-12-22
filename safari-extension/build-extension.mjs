import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const rootDir = new URL("../", import.meta.url);
const extDir = new URL("./", import.meta.url);
const coreSrc = new URL("../LessonFlow.user.js", import.meta.url);
const contentDir = new URL("./resources/content/", import.meta.url);
const coreDst = new URL("./resources/content/lessonflow-core.js", import.meta.url);

// 1. Sync single source of truth LessonFlow.user.js -> resources/content/lessonflow-core.js
mkdirSync(contentDir, { recursive: true });
copyFileSync(coreSrc, coreDst);

const config = JSON.parse(readFileSync(new URL("./config.json", extDir), "utf8"));
const coreText = readFileSync(coreDst, "utf8");
const coreVersionMatch = coreText.match(/^\/\/ @version\s+([^\s]+)$/m);
assert.ok(coreVersionMatch, "LessonFlow.user.js must declare @version");
assert.equal(
  coreVersionMatch[1],
  config.version,
  `config.json version (${config.version}) must match LessonFlow.user.js (${coreVersionMatch[1]})`,
);

// 2. Validate manifest.json structure, version, permissions, and icon assets
const manifest = JSON.parse(
  readFileSync(new URL("./resources/manifest.json", extDir), "utf8"),
);
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, config.version);
assert.deepEqual(manifest.content_scripts[0].js, [
  "gm-bridge.js",
  "content/lessonflow-core.js",
]);
assert.deepEqual(manifest.content_scripts[0].matches, config.safariMatches);
assert.equal(manifest.content_scripts[0].all_frames, false);
assert.equal(manifest.content_scripts.length, 2);
assert.deepEqual(manifest.content_scripts[1].matches, config.docFrameMatches);
assert.deepEqual(manifest.content_scripts[1].js, ["doc-frame-bridge.js"]);
assert.equal(manifest.content_scripts[1].all_frames, true);
assert.ok(manifest.permissions.includes("storage"));
assert.ok(manifest.permissions.includes("nativeMessaging"));
assert.ok(manifest.host_permissions.includes("https://api.deepseek.com/*"));
assert.ok(manifest.host_permissions.includes("https://pan-yz.chaoxing.com/screen/*"));
assert.deepEqual(
  [...manifest.host_permissions].sort(),
  [
    ...config.safariMatches,
    ...config.docFrameMatches,
    "https://api.deepseek.com/*",
  ].sort(),
  "manifest.json host_permissions must NOT expand beyond authorized Chaoxing and DeepSeek hosts",
);

function assertValidPng(fileUrl, expectedPx) {
  const buf = readFileSync(fileUrl);
  assert.ok(buf.length > 24, `PNG too small: ${fileUrl.pathname}`);
  assert.deepEqual(
    [...buf.subarray(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
    `Invalid PNG header: ${fileUrl.pathname}`,
  );
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  assert.equal(w, expectedPx, `Expected width ${expectedPx} for ${fileUrl.pathname}, got ${w}`);
  assert.equal(h, expectedPx, `Expected height ${expectedPx} for ${fileUrl.pathname}, got ${h}`);
}

for (const [sizeKey, relPath] of Object.entries(manifest.icons || {})) {
  const iconUrl = new URL(`./resources/${relPath}`, extDir);
  assert.ok(existsSync(iconUrl), `Missing manifest icon: ${relPath}`);
  assertValidPng(iconUrl, Number(sizeKey));
}
for (const [sizeKey, relPath] of Object.entries(manifest.action?.default_icon || {})) {
  const iconUrl = new URL(`./resources/${relPath}`, extDir);
  assert.ok(existsSync(iconUrl), `Missing action icon: ${relPath}`);
  assertValidPng(iconUrl, Number(sizeKey));
}

// 3. Validate AppIcon.appiconset
const appIconSetUrl = new URL("./macos-host/Assets.xcassets/AppIcon.appiconset/", extDir);
const appIconJson = JSON.parse(
  readFileSync(new URL("Contents.json", appIconSetUrl), "utf8"),
);
assert.ok(appIconJson.images.length >= 10, "AppIcon.appiconset must contain full macOS icon set");
for (const img of appIconJson.images) {
  const base = Number(img.size.split("x")[0]);
  const scale = Number(img.scale.replace("x", ""));
  const imgUrl = new URL(img.filename, appIconSetUrl);
  assert.ok(existsSync(imgUrl), `Missing AppIcon file: ${img.filename}`);
  assertValidPng(imgUrl, base * scale);
}

// 4. Validate unified identifiers, entitlements, plists, and dual-target Swift isolation
const bgText = readFileSync(new URL("./resources/background.js", extDir), "utf8");
const hostPlist = readFileSync(new URL("./macos-host/Info.plist.template", extDir), "utf8");
const extPlist = readFileSync(new URL("./macos-host/Extension-Info.plist.template", extDir), "utf8");
const hostEnt = readFileSync(new URL("./macos-host/LessonFlowHost.entitlements", extDir), "utf8");
const extEnt = readFileSync(new URL("./macos-host/LessonFlowExtension.entitlements", extDir), "utf8");
const xcconfig = readFileSync(new URL("./macos-host/LessonFlow.xcconfig.template", extDir), "utf8");
const projectYml = readFileSync(new URL("./macos-host/project.yml", extDir), "utf8");
const hostSwift = readFileSync(new URL("./macos-host/LessonFlowApp.swift", extDir), "utf8");
const revealSwift = readFileSync(new URL("./macos-host/KeyRevealController.swift", extDir), "utf8");
const handlerSwift = readFileSync(new URL("./macos-host/SafariWebExtensionHandler.swift", extDir), "utf8");
const kcSwift = readFileSync(new URL("./macos-host/KeychainStore.swift", extDir), "utf8");

assert.ok(bgText.includes(`"${config.hostBundleId}"`), "background.js NATIVE_APP_ID mismatch");
assert.ok(bgText.includes(`"${config.allowedApiEndpoint}"`), "background.js ALLOWED_ENDPOINT mismatch");
assert.ok(bgText.includes(`"${config.allowedBalanceEndpoint}"`), "background.js ALLOWED_BALANCE_ENDPOINT mismatch");
assert.ok(xcconfig.includes(`LF_HOST_BUNDLE_ID = ${config.hostBundleId}`), "xcconfig host bundle ID mismatch");
assert.ok(xcconfig.includes(`LF_EXTENSION_BUNDLE_ID = ${config.extensionBundleId}`), "xcconfig extension bundle ID mismatch");
assert.ok(xcconfig.includes(`LF_KEYCHAIN_SERVICE = ${config.keychainService}`), "xcconfig keychain service mismatch");
assert.ok(xcconfig.includes(`LF_KEYCHAIN_GROUP_SUFFIX = ${config.keychainAccessGroupSuffix}`), "xcconfig keychain group mismatch");
assert.ok(xcconfig.includes(`MARKETING_VERSION = ${config.version}`), "xcconfig version mismatch");
assert.ok(xcconfig.includes(`MACOSX_DEPLOYMENT_TARGET = ${config.minimumMacOS}`), "xcconfig minimumMacOS mismatch");
const swiftVersionMatch = xcconfig.match(/^SWIFT_VERSION\s*=\s*([^\s]+)$/m);
assert.ok(swiftVersionMatch, "xcconfig must declare SWIFT_VERSION");
const VALID_SWIFT_VERSIONS = new Set(["4", "4.2", "5", "6"]);
assert.ok(
  VALID_SWIFT_VERSIONS.has(swiftVersionMatch[1]),
  `xcconfig SWIFT_VERSION (${swiftVersionMatch[1]}) must be a valid swiftc -swift-version value (4, 4.2, 5, or 6)`,
);
const swiftVersion = swiftVersionMatch[1];

assert.ok(hostPlist.includes("<string>$(LF_HOST_BUNDLE_ID)</string>"), "Host Info.plist bundle ID placeholder missing");
assert.ok(hostPlist.includes("<string>$(LF_EXTENSION_BUNDLE_ID)</string>"), "Host Info.plist extension ID placeholder missing");
assert.ok(hostPlist.includes("<string>$(AppIdentifierPrefix)$(LF_KEYCHAIN_GROUP_SUFFIX)</string>"), "Host Info.plist Keychain access group missing");
assert.ok(extPlist.includes("<string>com.apple.Safari.web-extension</string>"), "Extension Info.plist NSExtensionPointIdentifier missing");
assert.ok(extPlist.includes("<string>$(PRODUCT_MODULE_NAME).SafariWebExtensionHandler</string>"), "Extension Info.plist NSExtensionPrincipalClass missing");
assert.ok(extPlist.includes("<string>$(AppIdentifierPrefix)$(LF_KEYCHAIN_GROUP_SUFFIX)</string>"), "Extension Info.plist Keychain access group missing");

for (const [label, ent] of [["host", hostEnt], ["extension", extEnt]]) {
  assert.ok(ent.includes("<key>com.apple.security.app-sandbox</key>"), `${label} sandbox entitlement missing`);
  assert.ok(ent.includes("<string>$(AppIdentifierPrefix)$(LF_KEYCHAIN_GROUP_SUFFIX)</string>"), `${label} keychain-access-groups missing`);
}
assert.ok(extEnt.includes("<key>com.apple.security.network.client</key>"), "Extension network client entitlement missing");

// Dual-target source separation in project.yml
const hostSection = projectYml.split("LessonFlowExtension:")[0];
const extSection = projectYml.split("LessonFlowExtension:")[1] || "";
assert.ok(hostSection.includes("LessonFlowApp.swift"), "LessonFlowApp.swift must belong to host target");
assert.ok(!extSection.includes("LessonFlowApp.swift"), "LessonFlowApp.swift must NOT belong to extension target");
assert.ok(hostSection.includes("KeyRevealController.swift"), "KeyRevealController.swift must belong to host target");
assert.ok(!extSection.includes("KeyRevealController.swift"), "KeyRevealController.swift must NOT belong to extension target");
assert.ok(hostSection.includes("LocalAuthentication.framework"), "Host target must link LocalAuthentication.framework");
assert.ok(extSection.includes("SafariWebExtensionHandler.swift"), "SafariWebExtensionHandler.swift must belong to extension target");
assert.ok(!hostSection.includes("SafariWebExtensionHandler.swift"), "SafariWebExtensionHandler.swift must NOT belong to host target");
assert.ok(hostSection.includes("KeychainStore.swift") && extSection.includes("KeychainStore.swift"), "KeychainStore.swift must be shared by both targets");
assert.ok(!projectYml.includes("KeychainStoreTests.swift"), "Test files must NEVER be included in release targets");
assert.doesNotMatch(
  projectYml,
  /^\s+(info|entitlements):\s*$/m,
  "project.yml must NOT use XcodeGen info:/entitlements: generator blocks that overwrite existing plist/entitlements templates",
);
assert.ok(
  hostSection.includes("INFOPLIST_FILE: $(LF_MACOS_HOST_DIR)/Info.plist.template") &&
    hostSection.includes("CODE_SIGN_ENTITLEMENTS: $(LF_MACOS_HOST_DIR)/LessonFlowHost.entitlements"),
  "Host target must reference existing Info.plist.template and LessonFlowHost.entitlements via build settings",
);
assert.ok(
  extSection.includes("INFOPLIST_FILE: $(LF_MACOS_HOST_DIR)/Extension-Info.plist.template") &&
    extSection.includes("CODE_SIGN_ENTITLEMENTS: $(LF_MACOS_HOST_DIR)/LessonFlowExtension.entitlements"),
  "Extension target must reference existing Extension-Info.plist.template and LessonFlowExtension.entitlements via build settings",
);

assert.ok(handlerSwift.includes("SFExtensionMessageKey"), "Handler must use SFExtensionMessageKey");
assert.ok(handlerSwift.includes("SFExtensionProfileKey"), "Handler must support SFExtensionProfileKey");
assert.ok(kcSwift.includes("kSecAttrAccessGroup"), "KeychainStore must support kSecAttrAccessGroup");
assert.ok(kcSwift.includes("kSecUseDataProtectionKeychain"), "KeychainStore must set kSecUseDataProtectionKeychain on macOS");
assert.ok(hostSwift.includes("LFExtensionBundleIdentifier"), "Host app must read extension bundle ID from Info.plist");
assert.ok(revealSwift.includes("deviceOwnerAuthentication"), "KeyRevealController must use LocalAuthentication deviceOwnerAuthentication");

// 5. Syntax & hygiene audit across extension scripts and Swift sources
const jsFiles = [
  "safari-extension/resources/background.js",
  "safari-extension/resources/gm-bridge.js",
  "safari-extension/resources/doc-frame-bridge.js",
  "safari-extension/resources/popup.js",
  "safari-extension/resources/content/lessonflow-core.js",
];
for (const file of jsFiles) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}
// Validate Swift sources with the exact SWIFT_VERSION declared in LessonFlow.xcconfig.template
try {
  execFileSync("which", ["swiftc"], { stdio: "ignore" });
  const hostDir = new URL("./macos-host/", extDir).pathname;
  execFileSync(
    "swiftc",
    ["-swift-version", swiftVersion, "-typecheck", "-parse-as-library", "KeychainStore.swift", "SafariWebExtensionHandler.swift"],
    { cwd: hostDir, stdio: "inherit" },
  );
  execFileSync(
    "swiftc",
    ["-swift-version", swiftVersion, "-typecheck", "-parse-as-library", "KeychainStore.swift", "KeyRevealController.swift", "LessonFlowApp.swift"],
    { cwd: hostDir, stdio: "inherit" },
  );
} catch (err) {
  if (err?.status !== undefined && err?.cmd !== "which") throw err;
}

const hygieneFiles = [
  ...jsFiles,
  "safari-extension/resources/manifest.json",
  "safari-extension/resources/popup.html",
  "safari-extension/macos-host/Info.plist.template",
  "safari-extension/macos-host/Extension-Info.plist.template",
  "safari-extension/macos-host/LessonFlowHost.entitlements",
  "safari-extension/macos-host/LessonFlowExtension.entitlements",
  "safari-extension/macos-host/LessonFlow.xcconfig.template",
  "safari-extension/macos-host/project.yml",
  "safari-extension/macos-host/KeychainStore.swift",
  "safari-extension/macos-host/KeyRevealController.swift",
  "safari-extension/macos-host/SafariWebExtensionHandler.swift",
  "safari-extension/macos-host/LessonFlowApp.swift",
];
const forbidden = [
  [/\/Users\/[^\s"'`]+/, "macOS personal user path"],
  [/\/home\/[^\s"'`]+/, "Linux personal user path"],
  [/\bsk-[a-zA-Z0-9]{20,}\b/, "API key literal"],
];
for (const rel of hygieneFiles) {
  const txt = readFileSync(new URL(rel, rootDir), "utf8");
  for (const [re, desc] of forbidden) {
    assert.doesNotMatch(txt, re, `Forbidden ${desc} found in ${rel}`);
  }
}

console.log(
  `Synced lessonflow-core.js (v${config.version}) and validated Safari Web Extension resources, icons, identifiers, entitlements, and dual-target spec.`,
);
