// Background service worker for LessonFlow Safari Web Extension.
// Handles:
// 1. Strict DeepSeek-only HTTPS requests with timeout and abort support.
// 2. Routing sensitive credential keys ("deepseek:*") to the native macOS Keychain handler.
// 3. Per-user non-sensitive preferences in browser.storage.local with schema migration.
// 4. Unified full / partial failure semantics for clearAll & Keychain retry.

const ALLOWED_ENDPOINT = "https://api.deepseek.com/chat/completions";
const ALLOWED_BALANCE_ENDPOINT = "https://api.deepseek.com/user/balance";
const NATIVE_APP_ID = "local.lessonflow.macos.host";
const SCHEMA_VERSION = 1;
const DEFAULT_NATIVE_TIMEOUT_MS = 15000;

function sanitizeError(err, fallback = "UNKNOWN_ERROR") {
  const raw =
    typeof err === "string"
      ? err
      : typeof err?.message === "string"
        ? err.message
        : "";
  const cleaned = raw
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, "[REDACTED_IMAGE_DATA]")
    .replace(/sk-[A-Za-z0-9_-]{4,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\/Users\/[^\s"'`]+/g, "[REDACTED_PATH]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, 120) : fallback;
}

export function createBackgroundHandler(
  extApi,
  fetchImpl = globalThis.fetch,
  options = {},
) {
  const inflight = new Map();
  const nativeTimeoutMs = Math.min(
    Math.max(Number(options.nativeTimeoutMs) || DEFAULT_NATIVE_TIMEOUT_MS, 50),
    60000,
  );

  async function ensureSchema() {
    if (!extApi?.storage?.local?.get || !extApi?.storage?.local?.set) {
      throw new Error("STORAGE_UNAVAILABLE");
    }
    const res = await extApi.storage.local.get(["__lf_schema"]);
    if (!res?.__lf_schema) {
      await extApi.storage.local.set({ __lf_schema: SCHEMA_VERSION });
    }
  }

  async function handleKeychain(op, key, value) {
    if (!extApi?.runtime?.sendNativeMessage) {
      return { ok: false, error: "NATIVE_KEYCHAIN_UNAVAILABLE" };
    }
    let timer = null;
    try {
      const nativeCall = Promise.resolve().then(() =>
        extApi.runtime.sendNativeMessage(NATIVE_APP_ID, {
          op,
          key,
          value: value ?? null,
        }),
      );
      const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(
          () => resolve({ ok: false, timedOut: true, error: "NATIVE_TIMEOUT" }),
          nativeTimeoutMs,
        );
      });
      const reply = await Promise.race([nativeCall, timeoutPromise]);
      if (!reply || typeof reply !== "object") {
        return { ok: false, error: "INVALID_NATIVE_REPLY" };
      }
      if (!reply.ok) {
        return {
          ...reply,
          ok: false,
          error: sanitizeError(reply.error, "NATIVE_ERROR"),
        };
      }
      return reply;
    } catch (err) {
      return { ok: false, error: sanitizeError(err, "NATIVE_ERROR") };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return { ok: false, error: "BAD_MSG" };

    if (msg.type === "lf.storage.get") {
      const key = String(msg.key || "");
      if (key.startsWith("deepseek:")) {
        return handleKeychain("getSecret", key);
      }
      try {
        await ensureSchema();
        const data = await extApi.storage.local.get([key]);
        return {
          ok: true,
          found: Object.prototype.hasOwnProperty.call(data || {}, key),
          value: data?.[key],
        };
      } catch (err) {
        return { ok: false, error: sanitizeError(err, "STORAGE_UNAVAILABLE") };
      }
    }

    if (msg.type === "lf.storage.set") {
      const key = String(msg.key || "");
      if (key.startsWith("deepseek:")) {
        return msg.value == null
          ? handleKeychain("deleteSecret", key)
          : handleKeychain("setSecret", key, msg.value);
      }
      try {
        await ensureSchema();
        if (msg.value == null) {
          if (!extApi?.storage?.local?.remove) {
            throw new Error("STORAGE_UNAVAILABLE");
          }
          await extApi.storage.local.remove([key]);
        } else {
          await extApi.storage.local.set({ [key]: msg.value });
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: sanitizeError(err, "STORAGE_UNAVAILABLE") };
      }
    }

    if (msg.type === "lf.storage.clearAll") {
      let storageCleared = false;
      let storageError = null;
      try {
        if (!extApi?.storage?.local?.clear || !extApi?.storage?.local?.set) {
          throw new Error("STORAGE_UNAVAILABLE");
        }
        await extApi.storage.local.clear();
        await extApi.storage.local.set({ __lf_schema: SCHEMA_VERSION });
        storageCleared = true;
      } catch (err) {
        storageError = sanitizeError(err, "STORAGE_CLEAR_FAILED");
      }

      const kc = await handleKeychain("clearAll", "");
      const keychainCleared = !!kc?.ok;
      const keychainError = keychainCleared
        ? null
        : sanitizeError(kc?.error, "KEYCHAIN_CLEAR_FAILED");

      const ok = storageCleared && keychainCleared;
      const partial = storageCleared !== keychainCleared;
      if (ok) {
        return {
          ok: true,
          partial: false,
          storageCleared: true,
          keychainCleared: true,
          retryable: false,
        };
      }
      const combinedError =
        !keychainCleared && storageCleared
          ? keychainError
          : !storageCleared && keychainCleared
            ? storageError
            : `${storageError}; ${keychainError}`;
      return {
        ok: false,
        partial,
        storageCleared,
        keychainCleared,
        retryable: true,
        error: combinedError,
        storageError,
        keychainError,
      };
    }

    if (msg.type === "lf.storage.clearKeychain") {
      const kc = await handleKeychain("clearAll", "");
      const keychainCleared = !!kc?.ok;
      if (keychainCleared) {
        return {
          ok: true,
          partial: false,
          storageCleared: true,
          keychainCleared: true,
          retryable: false,
        };
      }
      const keychainError = sanitizeError(kc?.error, "KEYCHAIN_CLEAR_FAILED");
      return {
        ok: false,
        partial: true,
        storageCleared: true,
        keychainCleared: false,
        retryable: true,
        error: keychainError,
        storageError: null,
        keychainError,
      };
    }

    if (msg.type === "lf.key.requestReveal") {
      const key = String(msg.key || "");
      const keyFingerprint = String(msg.keyFingerprint || "").trim();
      const keyVer = String(msg.keyVer || "").trim();
      let validAccount = false;
      if (key.startsWith("deepseek:")) {
        try {
          const parsed = JSON.parse(key.slice("deepseek:".length));
          validAccount =
            Array.isArray(parsed) &&
            parsed.length === 2 &&
            typeof parsed[0] === "string" &&
            parsed[0].startsWith("https://") &&
            typeof parsed[1] === "string" &&
            parsed[1].trim().length > 0;
        } catch {
          validAccount = false;
        }
      }
      if (
        !validAccount ||
        !/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(keyFingerprint) ||
        !keyVer ||
        keyVer.length > 160
      ) {
        return { ok: false, error: "INVALID_REVEAL_REQUEST" };
      }
      const res = await handleKeychain("requestReveal", key, {
        keyFingerprint,
        keyVer,
      });
      if (!res?.ok) {
        return {
          ok: false,
          error: sanitizeError(res?.error, "REVEAL_REQUEST_FAILED"),
        };
      }
      // Strictly strip any secret/value fields: plaintext key must NEVER flow back to web/popup.
      return {
        ok: true,
        requestId: typeof res.requestId === "string" ? res.requestId : "",
        expiresAt: Number(res.expiresAt) || 0,
        profileScoped: !!res.profileScoped,
      };
    }

    if (msg.type === "lf.http.abort") {
      const ctrl = inflight.get(msg.requestId);
      if (ctrl) {
        ctrl.abort();
        inflight.delete(msg.requestId);
        return { ok: true, found: true };
      }
      return { ok: true, found: false };
    }

    if (msg.type === "lf.http.request") {
      const method = String(msg.method || "").toUpperCase();
      const isChat = msg.url === ALLOWED_ENDPOINT && method === "POST";
      const isBalance =
        msg.url === ALLOWED_BALANCE_ENDPOINT && method === "GET";
      if (!isChat && !isBalance) {
        return { ok: false, status: 0, error: "ENDPOINT_NOT_ALLOWED" };
      }
      if (isBalance && msg.data != null && String(msg.data) !== "") {
        return { ok: false, status: 0, error: "ENDPOINT_NOT_ALLOWED" };
      }
      if (typeof fetchImpl !== "function") {
        return {
          ok: false,
          status: 0,
          timedOut: false,
          aborted: false,
          error: "FETCH_UNAVAILABLE",
        };
      }
      const controller = new AbortController();
      inflight.set(msg.requestId, controller);
      const timeoutMs = Math.min(
        Math.max(Number(msg.timeout) || 60000, 1000),
        120000,
      );
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      try {
        const headers = {};
        if (msg.headers?.Authorization) {
          headers.Authorization = msg.headers.Authorization;
        }
        const fetchInit = {
          method,
          headers,
          redirect: "error",
          signal: controller.signal,
        };
        if (isChat) {
          headers["Content-Type"] = "application/json";
          fetchInit.body = String(msg.data || "");
        } else {
          headers.Accept = "application/json";
        }
        const targetUrl = isChat ? ALLOWED_ENDPOINT : ALLOWED_BALANCE_ENDPOINT;
        const resp = await fetchImpl(targetUrl, fetchInit);
        if (resp.status >= 300 && resp.status < 400) {
          return {
            ok: false,
            status: 0,
            timedOut: false,
            aborted: false,
            error: "REDIRECT_NOT_ALLOWED",
          };
        }
        const responseText = await resp.text();
        const headerLines = [];
        resp.headers?.forEach?.((v, k) => headerLines.push(`${k}: ${v}`));
        return {
          ok: true,
          status: resp.status,
          responseText,
          responseHeaders: headerLines.join("\r\n"),
        };
      } catch (err) {
        return {
          ok: false,
          status: 0,
          timedOut,
          aborted: !timedOut && err?.name === "AbortError",
          error: sanitizeError(err, "NETWORK_ERROR"),
        };
      } finally {
        clearTimeout(timer);
        inflight.delete(msg.requestId);
      }
    }

    return { ok: false, error: "UNKNOWN_TYPE" };
  }

  return { handleMessage };
}

if (
  typeof globalThis.browser !== "undefined" &&
  globalThis.browser.runtime?.onMessage
) {
  const { handleMessage } = createBackgroundHandler(globalThis.browser);
  globalThis.browser.runtime.onMessage.addListener((msg) => handleMessage(msg));
}
