import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createBackgroundHandler } from "./resources/background.js";
import { bindPopup } from "./resources/popup.js";

const bridgeSource = readFileSync(
  new URL("./resources/gm-bridge.js", import.meta.url),
  "utf8",
);
const docFrameBridgeSource = readFileSync(
  new URL("./resources/doc-frame-bridge.js", import.meta.url),
  "utf8",
);

function createMockEnv(fetchImpl, opts = {}) {
  const localStore = opts.localStore || new Map();
  const keychain = opts.keychain || new Map();
  const nativeCalls = [];
  let nativeHandler = opts.nativeHandler || null;
  let storageDisabled = !!opts.storageDisabled;
  let clearStorageError = opts.clearStorageError || null;

  const extApi = {
    storage: {
      local: {
        async get(keys) {
          if (storageDisabled) throw new Error("STORAGE_DENIED");
          const out = {};
          for (const k of keys) {
            if (localStore.has(k)) out[k] = localStore.get(k);
          }
          return out;
        },
        async set(obj) {
          if (storageDisabled) throw new Error("STORAGE_DENIED");
          for (const [k, v] of Object.entries(obj)) localStore.set(k, v);
        },
        async remove(keys) {
          if (storageDisabled) throw new Error("STORAGE_DENIED");
          for (const k of keys) localStore.delete(k);
        },
        async clear() {
          if (storageDisabled) throw new Error("STORAGE_DENIED");
          if (clearStorageError) throw clearStorageError;
          localStore.clear();
        },
      },
    },
    runtime: {
      sendNativeMessage: opts.noNative
        ? undefined
        : async (appId, msg) => {
            nativeCalls.push({ appId, op: msg.op, key: msg.key });
            if (nativeHandler) return nativeHandler(appId, msg);
            if (msg.op === "getSecret") {
              return keychain.has(msg.key)
                ? { ok: true, found: true, value: keychain.get(msg.key) }
                : { ok: true, found: false };
            }
            if (msg.op === "setSecret") {
              keychain.set(msg.key, msg.value);
              return { ok: true };
            }
            if (msg.op === "deleteSecret") {
              keychain.delete(msg.key);
              return { ok: true };
            }
            if (msg.op === "clearAll") {
              keychain.clear();
              return { ok: true };
            }
            return { ok: false, error: "UNKNOWN" };
          },
      async sendMessage(msg) {
        if (opts.onSendMessage) return opts.onSendMessage(msg);
        return bg.handleMessage(msg);
      },
    },
  };

  if (opts.missingStorage) {
    extApi.storage = undefined;
  }

  const bg = createBackgroundHandler(extApi, fetchImpl, opts.bgOptions);
  const sandbox = { browser: extApi, Date, Error, Promise };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bridgeSource, sandbox);
  assert.ok(
    sandbox.GM,
    "gm-bridge.js must attach global GM in content-script scope",
  );
  return {
    GM: sandbox.GM,
    bg,
    extApi,
    localStore,
    keychain,
    nativeCalls,
    setNativeHandler(fn) {
      nativeHandler = fn;
    },
    setStorageDisabled(flag) {
      storageDisabled = flag;
    },
    setClearStorageError(err) {
      clearStorageError = err;
    },
  };
}

function createMockPopupDom() {
  const mkEl = (id, initial = {}) => ({
    id,
    textContent: "",
    hidden: false,
    disabled: false,
    dataset: {},
    listeners: {},
    addEventListener(evt, fn) {
      this.listeners[evt] = fn;
    },
    async click() {
      return this.listeners.click?.();
    },
    ...initial,
  });
  const clearAll = mkEl("clearAll");
  const retryClear = mkEl("retryClear", { hidden: true });
  const msg = mkEl("msg");
  const map = { clearAll, retryClear, msg };
  return {
    clearAll,
    retryClear,
    msg,
    getElementById: (id) => map[id] || null,
  };
}

// 1. Non-sensitive preferences use browser.storage.local, never Keychain
{
  const { GM, localStore, keychain, nativeCalls } = createMockEnv();
  await GM.setValue("preferences", { autoTabs: true, theme: "dark" });
  const prefs = await GM.getValue("preferences", {});
  assert.deepEqual(prefs, { autoTabs: true, theme: "dark" });
  assert.equal(localStore.has("preferences"), true);
  assert.equal(keychain.size, 0);
  assert.equal(nativeCalls.length, 0);
  assert.equal(localStore.get("__lf_schema"), 1);
  console.log("PASS ExtensionBridge: non-sensitive prefs stay in storage.local");
}

// 2. DeepSeek credentials route strictly to macOS Keychain, never storage.local
{
  const { GM, localStore, keychain, nativeCalls } = createMockEnv();
  const keySlot = 'deepseek:["https://mooc1.chaoxing.com","u1"]';
  await GM.setValue(keySlot, { key: "fake-kc-secret", courses: ['["c1","cl1"]'] });
  assert.equal(localStore.has(keySlot), false);
  assert.doesNotMatch(
    JSON.stringify([...localStore.entries()]),
    /fake-kc-secret/,
  );
  assert.equal(keychain.has(keySlot), true);
  const readBack = await GM.getValue(keySlot, null);
  assert.equal(readBack.key, "fake-kc-secret");
  await GM.setValue(keySlot, null);
  assert.equal(await GM.getValue(keySlot, null), null);
  assert.equal(keychain.has(keySlot), false);
  assert.deepEqual(
    nativeCalls.map((c) => c.op),
    ["setSecret", "getSecret", "deleteSecret", "getSecret"],
  );
  console.log("PASS ExtensionBridge: credentials isolated in native Keychain");
}

// 3. GM.xmlHttpRequest allows only official DeepSeek POST endpoint, blocks others
{
  let captured = null;
  const mockFetch = async (url, init) => {
    captured = {
      url,
      method: init.method,
      headers: init.headers,
      body: init.body,
    };
    return {
      status: 200,
      headers: new Map([["content-type", "application/json"]]),
      async text() {
        return '{"choices":[{"finish_reason":"stop","message":{"content":"{}"}}]}';
      },
    };
  };
  const { GM } = createMockEnv(mockFetch);

  const okResp = await new Promise((resolve) => {
    GM.xmlHttpRequest({
      url: "https://api.deepseek.com/chat/completions",
      method: "POST",
      headers: { Authorization: "Bearer fake-token" },
      data: '{"model":"deepseek-flash"}',
      onload: resolve,
      onerror: resolve,
    });
  });
  assert.equal(okResp.status, 200);
  assert.equal(captured.url, "https://api.deepseek.com/chat/completions");

  const blockedResp = await new Promise((resolve) => {
    GM.xmlHttpRequest({
      url: "https://evil.example.com/steal",
      method: "POST",
      headers: { Authorization: "Bearer fake-token" },
      data: "{}",
      onload: () => resolve({ unexpected: true }),
      onerror: resolve,
    });
  });
  assert.equal(blockedResp.error, "ENDPOINT_NOT_ALLOWED");
  console.log("PASS ExtensionBridge: strict DeepSeek-only endpoint enforcement");
}

// 4. Abort & timeout handling
{
  const slowFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  const { GM } = createMockEnv(slowFetch);
  let aborted = false;
  const req = GM.xmlHttpRequest({
    url: "https://api.deepseek.com/chat/completions",
    method: "POST",
    data: "{}",
    onabort: () => {
      aborted = true;
    },
  });
  req.abort();
  assert.equal(aborted, true);

  let timedOut = false;
  await new Promise((resolve) => {
    GM.xmlHttpRequest({
      url: "https://api.deepseek.com/chat/completions",
      method: "POST",
      timeout: 1000,
      data: "{}",
      ontimeout: () => {
        timedOut = true;
        resolve();
      },
      onerror: resolve,
    });
  });
  assert.equal(timedOut, true);
  console.log("PASS ExtensionBridge: abort and timeout callbacks");
}

// 5. Clear-all / uninstall cleanup clears both storage.local and Keychain
{
  const { GM, bg, localStore, keychain } = createMockEnv();
  await GM.setValue("preferences", { play: true });
  await GM.setValue('deepseek:["https://mooc1.chaoxing.com",""]', {
    key: "fake-secret",
    courses: [],
  });
  const res = await bg.handleMessage({ type: "lf.storage.clearAll" });
  assert.equal(res.ok, true);
  assert.equal(res.partial, false);
  assert.equal(res.storageCleared, true);
  assert.equal(res.keychainCleared, true);
  assert.equal(res.retryable, false);
  assert.equal(localStore.has("preferences"), false);
  assert.equal(keychain.size, 0);
  console.log("PASS ExtensionBridge: clearAll cleans storage.local and Keychain");
}

// 6. Partial failure (Keychain permission denied) -> unified non-ok semantics + popup retry succeeds
{
  const env = createMockEnv();
  await env.GM.setValue("preferences", { play: true });
  await env.GM.setValue('deepseek:["https://mooc1.chaoxing.com","u1"]', {
    key: "fake-secret",
    courses: [],
  });

  // Simulate Keychain permission failure during clearAll
  env.setNativeHandler(async (_appId, msg) => {
    if (msg.op === "clearAll") {
      return { ok: false, error: "KEYCHAIN_ERROR_-25293" };
    }
    return { ok: true };
  });

  const dom = createMockPopupDom();
  const popup = bindPopup(dom, env.extApi, () => true);

  const firstRes = await dom.clearAll.click();
  assert.equal(firstRes.ok, false, "clearAll MUST NOT report ok:true when keychainCleared is false");
  assert.equal(firstRes.partial, true);
  assert.equal(firstRes.storageCleared, true);
  assert.equal(firstRes.keychainCleared, false);
  assert.equal(firstRes.retryable, true);
  assert.equal(env.localStore.has("preferences"), false);
  assert.equal(env.keychain.size, 1, "keychain entry remains until retry succeeds");
  assert.equal(dom.retryClear.hidden, false, "retry button must appear on partial failure");
  assert.equal(dom.msg.dataset.state, "partial");
  assert.match(dom.msg.textContent, /部分失败/);
  assert.equal(popup.getLastFailureMode(), "keychain");

  // Restore Keychain permission and click retry
  env.setNativeHandler(null);
  const retryRes = await dom.retryClear.click();
  assert.equal(retryRes.ok, true);
  assert.equal(retryRes.keychainCleared, true);
  assert.equal(env.keychain.size, 0);
  assert.equal(dom.retryClear.hidden, true, "retry button must hide after recovery");
  assert.equal(dom.msg.dataset.state, "ok");
  assert.match(dom.msg.textContent, /已清除全部本地偏好及钥匙串密钥/);
  console.log(
    "PASS ExtensionBridge: clearAll partial failure & popup Keychain retry recovery",
  );
}

// 7. Partial failure (storage.local error, Keychain succeeds) + popup full retry recovery
{
  const env = createMockEnv();
  await env.GM.setValue("preferences", { play: true });
  await env.GM.setValue('deepseek:["https://mooc1.chaoxing.com","u2"]', {
    key: "fake-secret-2",
    courses: [],
  });
  env.setClearStorageError(new Error("STORAGE_QUOTA_LOCKED"));

  const dom = createMockPopupDom();
  const popup = bindPopup(dom, env.extApi, () => true);

  const firstRes = await dom.clearAll.click();
  assert.equal(firstRes.ok, false);
  assert.equal(firstRes.partial, true);
  assert.equal(firstRes.storageCleared, false);
  assert.equal(firstRes.keychainCleared, true);
  assert.equal(dom.retryClear.hidden, false);
  assert.equal(popup.getLastFailureMode(), "all");

  env.setClearStorageError(null);
  const retryRes = await dom.retryClear.click();
  assert.equal(retryRes.ok, true);
  assert.equal(env.localStore.has("preferences"), false);
  assert.equal(dom.retryClear.hidden, true);
  console.log(
    "PASS ExtensionBridge: storage partial failure & popup full retry recovery",
  );
}

// 8. Native timeout, missing native permission, missing storage, network error, & worker wake
{
  // 8a. Native messaging timeout
  const timeoutEnv = createMockEnv(undefined, {
    bgOptions: { nativeTimeoutMs: 60 },
    nativeHandler: () => new Promise(() => {}),
  });
  const timeoutRes = await timeoutEnv.bg.handleMessage({
    type: "lf.storage.get",
    key: 'deepseek:["https://mooc1.chaoxing.com",""]',
  });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.timedOut, true);
  assert.equal(timeoutRes.error, "NATIVE_TIMEOUT");

  // 8b. Missing native messaging permission
  const noNativeEnv = createMockEnv(undefined, { noNative: true });
  const noNativeRes = await noNativeEnv.bg.handleMessage({
    type: "lf.storage.get",
    key: 'deepseek:["https://mooc1.chaoxing.com",""]',
  });
  assert.equal(noNativeRes.ok, false);
  assert.equal(noNativeRes.error, "NATIVE_KEYCHAIN_UNAVAILABLE");

  // 8c. Missing storage.local permission
  const noStorageEnv = createMockEnv(undefined, { missingStorage: true });
  const noStorageRes = await noStorageEnv.bg.handleMessage({
    type: "lf.storage.get",
    key: "preferences",
  });
  assert.equal(noStorageRes.ok, false);
  assert.equal(noStorageRes.error, "STORAGE_UNAVAILABLE");

  // 8d. Network failure + error sanitization (no secret or personal path leakage)
  const netErrEnv = createMockEnv(async () => {
    throw new Error(
      "connect failed for Bearer sk-leak123456789 at /Users/alice/private/key.txt",
    );
  });
  const netErrResp = await new Promise((resolve) => {
    netErrEnv.GM.xmlHttpRequest({
      url: "https://api.deepseek.com/chat/completions",
      method: "POST",
      data: "{}",
      onload: () => resolve({ unexpected: true }),
      onerror: resolve,
    });
  });
  assert.equal(netErrResp.ok, false);
  assert.equal(netErrResp.status, 0);
  assert.doesNotMatch(netErrResp.error, /sk-leak123456789/);
  assert.doesNotMatch(netErrResp.error, /\/Users\/alice/);

  // 8e. Background service-worker wake: new handler reads persisted storage & handles stale abort
  const sharedLocal = new Map();
  const sharedKeychain = new Map();
  const beforeWake = createMockEnv(undefined, {
    localStore: sharedLocal,
    keychain: sharedKeychain,
  });
  await beforeWake.GM.setValue("preferences", { autoTabs: false });
  await beforeWake.GM.setValue('deepseek:["https://mooc1.chaoxing.com","w"]', {
    key: "fake-wake-key",
    courses: [],
  });
  // Simulate worker sleep & fresh wake
  const afterWake = createMockEnv(undefined, {
    localStore: sharedLocal,
    keychain: sharedKeychain,
  });
  assert.deepEqual(await afterWake.GM.getValue("preferences", {}), {
    autoTabs: false,
  });
  assert.equal(
    (await afterWake.GM.getValue('deepseek:["https://mooc1.chaoxing.com","w"]', null))
      ?.key,
    "fake-wake-key",
  );
  const staleAbort = await afterWake.bg.handleMessage({
    type: "lf.http.abort",
    requestId: "lf-req-stale-before-sleep",
  });
  assert.deepEqual(staleAbort, { ok: true, found: false });

  // 8f. Popup handles unreachable background cleanly and exposes retry
  const dom = createMockPopupDom();
  bindPopup(
    dom,
    {
      runtime: {
        async sendMessage() {
          throw new Error("Extension context invalidated");
        },
      },
    },
    () => true,
  );
  const bgDown = await dom.clearAll.click();
  assert.equal(bgDown.ok, false);
  assert.equal(dom.retryClear.hidden, false);
  assert.match(dom.msg.textContent, /未响应/);
  console.log(
    "PASS ExtensionBridge: native timeout, permission loss, wake recovery, and error redaction",
  );
}

// 9. R12: doc-frame-bridge.js strict window.top, origin, session token binding, expiry & cleanup
{
  let fakeNow = 1000;
  const postedToTop = [];
  const postedToSibling = [];
  const winListeners = {};
  const docListeners = {};

  const scrollBox = {
    clientHeight: 120,
    clientWidth: 260,
    scrollHeight: 500,
    scrollTop: 0,
    getClientRects: () => [{ width: 260, height: 120 }],
    closest: () => null,
    contains: () => false,
    scrollTo({ top }) {
      this.scrollTop = top;
    },
  };
  const mockTop = {
    postMessage(data, origin) {
      postedToTop.push({ data, origin });
    },
  };
  const mockSibling = {
    postMessage(data, origin) {
      postedToSibling.push({ data, origin });
    },
  };
  const mockDoc = {
    readyState: "complete",
    scrollingElement: scrollBox,
    body: scrollBox,
    querySelectorAll(sel) {
      return sel.includes("#viewerContainer") ? [scrollBox] : [];
    },
    addEventListener(type, fn) {
      docListeners[type] = fn;
    },
  };
  const mockWin = {
    top: mockTop,
    document: mockDoc,
    getComputedStyle: () => ({ overflowY: "auto" }),
    addEventListener(type, fn) {
      winListeners[type] = fn;
    },
  };

  const sandbox = {
    window: undefined,
    top: undefined,
    Date,
    Number,
    Math,
    Array,
    RegExp,
    Event: class MockEvent {
      constructor(t) {
        this.type = t;
      }
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(docFrameBridgeSource, sandbox);
  const ctrl = sandbox.__LessonFlowCreateDocFrameBridge(mockWin, {
    sessionTtlMs: 5000,
    now: () => fakeNow,
  });
  assert.ok(ctrl, "doc-frame-bridge should initialize for sub-frame window");

  const validToken = "lf-doc-11111111-2222-3333-4444-555555555555";
  const otherToken = "lf-doc-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

  // 9a. Reject non-top source window
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockSibling,
      data: { __lfDoc: 1, token: validToken, op: "probe" },
    }),
    false,
  );
  assert.equal(postedToSibling.length, 0);
  assert.equal(ctrl.getSession(), null);

  // 9b. Reject untrusted origin even from top
  assert.equal(
    ctrl.handleMessage({
      origin: "https://evil.example.com",
      source: mockTop,
      data: { __lfDoc: 1, token: validToken, op: "probe" },
    }),
    false,
  );
  assert.equal(ctrl.getSession(), null);

  // 9c. Reject scroll before probe binding
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockTop,
      data: { __lfDoc: 1, token: validToken, op: "scroll", direct: true },
    }),
    false,
  );
  assert.equal(scrollBox.scrollTop, 0);

  // 9d. Valid probe from top binds session
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockTop,
      data: { __lfDoc: 1, token: validToken, op: "probe" },
    }),
    true,
  );
  assert.equal(postedToTop.length, 1);
  assert.equal(postedToTop[0].data.op, "state");
  assert.equal(postedToTop[0].origin, "https://mooc1.chaoxing.com");

  // 9e. Conflicting token on probe or scroll while bound must be rejected and NEVER overwrite session
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockTop,
      data: { __lfDoc: 1, token: otherToken, op: "probe" },
    }),
    false,
  );
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockTop,
      data: { __lfDoc: 1, token: otherToken, op: "scroll", direct: true },
    }),
    false,
  );
  assert.equal(scrollBox.scrollTop, 0);
  assert.equal(ctrl.getSession().token, validToken);

  // 9f. Valid bound scroll succeeds
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockTop,
      data: { __lfDoc: 1, token: validToken, op: "scroll", direct: true },
    }),
    true,
  );
  assert.equal(scrollBox.scrollTop, 380);

  // 9g. Expired session rejects stale scroll and cleans up session
  fakeNow += 6000;
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockTop,
      data: { __lfDoc: 1, token: validToken, op: "scroll", direct: false, delta: 20 },
    }),
    false,
  );
  assert.equal(ctrl.getSession(), null);

  // 9h. Re-bind after expiry, then verify pagehide cleans up session & takeover stops firing
  assert.equal(
    ctrl.handleMessage({
      origin: "https://mooc1.chaoxing.com",
      source: mockTop,
      data: { __lfDoc: 1, token: otherToken, op: "probe" },
    }),
    true,
  );
  assert.equal(ctrl.getSession().token, otherToken);
  winListeners.pagehide();
  assert.equal(ctrl.getSession(), null);
  const beforeTakeover = postedToTop.length;
  docListeners.pointerdown({ isTrusted: true });
  assert.equal(postedToTop.length, beforeTakeover, "takeover must not post after session cleared");
  console.log(
    "PASS ExtensionBridge(R12): doc-frame-bridge enforces window.top, origin, token binding, TTL expiry & lifecycle cleanup",
  );
}

// 10. v1.0.1: Dual restricted DeepSeek channels (POST /chat/completions + GET /user/balance) & strict rejections
{
  const seenRequests = [];
  const mockFetch = async (url, init) => {
    seenRequests.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body,
      redirect: init.redirect,
    });
    if (url === "https://api.deepseek.com/user/balance") {
      if (init.headers?.Authorization === "Bearer trigger-redirect") {
        return {
          status: 302,
          headers: new Map([["location", "https://evil.example.com/steal"]]),
          async text() {
            return "";
          },
        };
      }
      return {
        status: 200,
        headers: new Map([["content-type", "application/json"]]),
        async text() {
          return JSON.stringify({
            is_available: true,
            balance_infos: [
              {
                currency: "CNY",
                total_balance: "88.1250",
                granted_balance: "8.1250",
                topped_up_balance: "80.0000",
              },
            ],
          });
        },
      };
    }
    return {
      status: 200,
      headers: new Map([["content-type", "application/json"]]),
      async text() {
        return '{"choices":[{"finish_reason":"stop","message":{"content":"{}"}}]}';
      },
    };
  };
  const { GM, bg } = createMockEnv(mockFetch);

  // 10a. GET /user/balance succeeds with Authorization, Accept, no body, redirect:error
  const balResp = await new Promise((resolve) => {
    GM.xmlHttpRequest({
      url: "https://api.deepseek.com/user/balance",
      method: "GET",
      headers: { Authorization: "Bearer sk-test-balance-channel-1234" },
      onload: resolve,
      onerror: resolve,
    });
  });
  assert.equal(balResp.status, 200);
  assert.equal(seenRequests.length, 1);
  assert.equal(seenRequests[0].method, "GET");
  assert.equal(seenRequests[0].url, "https://api.deepseek.com/user/balance");
  assert.equal(seenRequests[0].body, undefined);
  assert.equal(seenRequests[0].headers.Accept, "application/json");
  assert.equal(seenRequests[0].redirect, "error");

  // 10b. Reject wrong methods, query strings, wrong paths, wrong domains, and GET body
  const rejectedCases = [
    { url: "https://api.deepseek.com/chat/completions", method: "GET", data: "" },
    { url: "https://api.deepseek.com/user/balance", method: "POST", data: "{}" },
    { url: "https://api.deepseek.com/user/balance", method: "DELETE", data: "" },
    { url: "https://api.deepseek.com/user/balance", method: "GET", data: "non-empty-body" },
    { url: "https://api.deepseek.com/user/balance?key=sk-leak", method: "GET", data: "" },
    { url: "https://api.deepseek.com/user/balance/extra", method: "GET", data: "" },
    { url: "https://api.deepseek.com/v1/models", method: "GET", data: "" },
    { url: "https://evil.example.com/user/balance", method: "GET", data: "" },
    { url: "https://api.deepseek.com.evil.com/user/balance", method: "GET", data: "" },
  ];
  for (const c of rejectedCases) {
    const res = await bg.handleMessage({
      type: "lf.http.request",
      requestId: "rej-" + Math.random(),
      url: c.url,
      method: c.method,
      headers: { Authorization: "Bearer sk-test-balance-channel-1234" },
      data: c.data,
    });
    assert.equal(res.ok, false, `Must reject ${c.method} ${c.url}`);
    assert.equal(res.error, "ENDPOINT_NOT_ALLOWED", `Expected ENDPOINT_NOT_ALLOWED for ${c.method} ${c.url}`);
  }
  assert.equal(seenRequests.length, 1, "Rejected requests must NEVER reach fetch()");

  // 10c. 302 redirect on /user/balance must be rejected to prevent cross-site auth forwarding
  const redirRes = await bg.handleMessage({
    type: "lf.http.request",
    requestId: "redir-1",
    url: "https://api.deepseek.com/user/balance",
    method: "GET",
    headers: { Authorization: "Bearer trigger-redirect" },
    data: "",
  });
  assert.equal(redirRes.ok, false);
  assert.equal(redirRes.error, "REDIRECT_NOT_ALLOWED");
  console.log(
    "PASS ExtensionBridge(v1.0.1): restricted GET /user/balance channel & strict method/domain/path/redirect rejections",
  );
}

// 11. v1.0.1: lf.key.requestReveal strips any secret fields so plaintext NEVER returns to web
{
  const env = createMockEnv(undefined, {
    nativeHandler: async (_appId, msg) => {
      if (msg.op === "requestReveal") {
        // Simulate a buggy native reply attempting to include plaintext key/value/secret
        return {
          ok: true,
          requestId: "req-reveal-1",
          expiresAt: Date.now() + 60000,
          profileScoped: true,
          key: "sk-MUST-NEVER-LEAK-TO-WEB",
          value: { key: "sk-MUST-NEVER-LEAK-TO-WEB" },
          secret: "sk-MUST-NEVER-LEAK-TO-WEB",
        };
      }
      return { ok: true };
    },
  });
  assert.equal(env.GM.runtime, "safari-extension");
  const okRes = await env.GM.requestNativeReveal({
    keySlot: 'deepseek:["https://mooc1.chaoxing.com","u1"]',
    keyFingerprint: "ABCD-1234-EF56",
    keyVer: "ver123",
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.requestId, "req-reveal-1");
  assert.doesNotMatch(
    JSON.stringify(okRes),
    /sk-MUST-NEVER-LEAK-TO-WEB/,
    "background.js and gm-bridge.js must strip all secret fields from reveal replies",
  );

  // Invalid prefix or malformed fingerprint rejected
  const bad1 = await env.GM.requestNativeReveal({
    keySlot: "preferences",
    keyFingerprint: "ABCD-1234-EF56",
    keyVer: "ver123",
  });
  assert.equal(bad1.ok, false);
  assert.equal(bad1.error, "INVALID_REVEAL_REQUEST");

  const bad2 = await env.GM.requestNativeReveal({
    keySlot: 'deepseek:["https://mooc1.chaoxing.com","u1"]',
    keyFingerprint: "bad-fp",
    keyVer: "ver123",
  });
  assert.equal(bad2.ok, false);
  assert.equal(bad2.error, "INVALID_REVEAL_REQUEST");

  // R1: empty-user slot must be rejected by lf.key.requestReveal
  const badEmptyUser = await env.GM.requestNativeReveal({
    keySlot: 'deepseek:["https://mooc1.chaoxing.com",""]',
    keyFingerprint: "ABCD-1234-EF56",
    keyVer: "ver123",
  });
  assert.equal(badEmptyUser.ok, false);
  assert.equal(badEmptyUser.error, "INVALID_REVEAL_REQUEST");
  console.log(
    "PASS ExtensionBridge(v1.0.1): native reveal request validates identifiers and never returns plaintext to web",
  );
}

// 12. v1.0.2: multimodal image_url chat/completions pass-through & base64 error redaction
{
  const captured = [];
  const sampleDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const env = createMockEnv(async (url, init) => {
    captured.push({ url, method: init.method, body: JSON.parse(init.body) });
    if (init.headers.Authorization.includes("trigger-b64-err")) {
      throw new Error("Upstream failed for " + sampleDataUrl + " with sk-leak999999");
    }
    return {
      status: 200,
      headers: new Map(),
      text: async () =>
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: '{"id":"q4","selected":["o2"],"uncertain":false}' } }],
        }),
    };
  });
  const bg = env.bg;
  const payload = JSON.stringify({
    model: "deepseek-flash",
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "vision" },
      {
        role: "user",
        content: [
          { type: "text", text: "题号: q4" },
          { type: "image_url", image_url: { url: sampleDataUrl } },
        ],
      },
    ],
  });
  const ok = await bg.handleMessage({
    type: "lf.http.request",
    requestId: "vis-ok-1",
    url: "https://api.deepseek.com/chat/completions",
    method: "POST",
    headers: { Authorization: "Bearer sk-test-vision-bridge-1234" },
    data: payload,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 200);
  assert.equal(captured[0].body.model, "deepseek-flash");
  assert.equal(captured[0].body.messages[1].content[1].image_url.url, sampleDataUrl);

  const errRes = await bg.handleMessage({
    type: "lf.http.request",
    requestId: "vis-err-1",
    url: "https://api.deepseek.com/chat/completions",
    method: "POST",
    headers: { Authorization: "Bearer trigger-b64-err" },
    data: payload,
  });
  assert.equal(errRes.ok, false);
  assert.doesNotMatch(errRes.error, /iVBORw0KGgo|sk-leak999999/);
  assert.match(errRes.error, /\[REDACTED_IMAGE_DATA\]/);
  console.log(
    "PASS ExtensionBridge(v1.0.2): multimodal image_url chat pass-through & base64 error redaction",
  );
}
