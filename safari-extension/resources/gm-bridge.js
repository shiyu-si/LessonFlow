// Classic content-script GM compatibility bridge for LessonFlow Safari Web Extension.
// Injected immediately before content/lessonflow-core.js so core logic stays 100% shared.
(function (scope) {
  "use strict";
  function createGMBridge(extApi) {
    let reqSeq = 0;
    return {
      runtime: "safari-extension",
      async getValue(key, fallback) {
        const res = await extApi.runtime.sendMessage({
          type: "lf.storage.get",
          key,
        });
        if (!res?.ok) throw new Error(res?.error || "GM_GET_FAILED");
        return res.found ? res.value : fallback;
      },
      async setValue(key, value) {
        const res = await extApi.runtime.sendMessage({
          type: "lf.storage.set",
          key,
          value,
        });
        if (!res?.ok) throw new Error(res?.error || "GM_SET_FAILED");
      },
      async requestNativeReveal({ keySlot, keyFingerprint, keyVer }) {
        const res = await extApi.runtime.sendMessage({
          type: "lf.key.requestReveal",
          key: keySlot,
          keyFingerprint,
          keyVer,
        });
        if (!res || typeof res !== "object") {
          return { ok: false, error: "REVEAL_REQUEST_FAILED" };
        }
        return {
          ok: !!res.ok,
          requestId: typeof res.requestId === "string" ? res.requestId : "",
          expiresAt: Number(res.expiresAt) || 0,
          profileScoped: !!res.profileScoped,
          error: res.ok ? "" : String(res.error || "REVEAL_REQUEST_FAILED"),
        };
      },
      xmlHttpRequest(options) {
        const requestId = "lf-req-" + ++reqSeq + "-" + Date.now();
        let settled = false;
        const method = String(options.method || "POST").toUpperCase();
        const promise = extApi.runtime
          .sendMessage({
            type: "lf.http.request",
            requestId,
            url: options.url,
            method,
            timeout: options.timeout || 60000,
            headers: options.headers || {},
            data: method === "GET" ? "" : options.data || "",
          })
          .then((res) => {
            if (settled) return res;
            settled = true;
            if (res?.ok) {
              options.onload?.(res);
              return res;
            }
            if (res?.timedOut) options.ontimeout?.(res);
            else if (res?.aborted) options.onabort?.(res);
            else options.onerror?.(res || { status: 0 });
            return res;
          })
          .catch(() => {
            if (settled) return { status: 0 };
            settled = true;
            options.onerror?.({ status: 0 });
            return { status: 0 };
          });
        return {
          abort() {
            if (settled) return;
            settled = true;
            extApi.runtime
              .sendMessage({ type: "lf.http.abort", requestId })
              .catch(() => {});
            options.onabort?.({ status: 0 });
          },
          then: promise.then.bind(promise),
        };
      },
    };
  }

  if (typeof scope.browser !== "undefined" && typeof scope.GM === "undefined") {
    scope.GM = createGMBridge(scope.browser);
  }
  scope.__LessonFlowCreateGMBridge = createGMBridge;
})(globalThis);
