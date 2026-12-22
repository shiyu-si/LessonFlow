const ERROR_LABELS = {
  NATIVE_KEYCHAIN_UNAVAILABLE: "系统钥匙串桥接不可用",
  NATIVE_TIMEOUT: "钥匙串响应超时",
  INVALID_NATIVE_REPLY: "钥匙串返回异常",
  STORAGE_UNAVAILABLE: "扩展本地存储不可用",
  STORAGE_CLEAR_FAILED: "本地存储清除失败",
  KEYCHAIN_CLEAR_FAILED: "钥匙串清除失败",
  NATIVE_ERROR: "钥匙串权限或原生通信异常",
};

export function formatClearReason(code) {
  const text = String(code || "").trim();
  if (!text) return "请检查扩展与钥匙串权限";
  if (ERROR_LABELS[text]) return ERROR_LABELS[text];
  if (text.includes("KEYCHAIN_ERROR")) return "钥匙串权限受限或写入失败";
  if (text.includes("NATIVE_TIMEOUT")) return ERROR_LABELS.NATIVE_TIMEOUT;
  if (text.includes("STORAGE_UNAVAILABLE")) return ERROR_LABELS.STORAGE_UNAVAILABLE;
  return text.slice(0, 60);
}

export function bindPopup(
  doc,
  extApi,
  confirmFn = (promptText) => globalThis.confirm?.(promptText) ?? false,
) {
  const clearBtn = doc?.getElementById("clearAll");
  const retryBtn = doc?.getElementById("retryClear");
  const msg = doc?.getElementById("msg");
  let lastFailureMode = null;

  function setBusy(busy) {
    if (clearBtn) clearBtn.disabled = busy;
    if (retryBtn) retryBtn.disabled = busy;
  }

  function applyResult(res) {
    if (res?.ok) {
      lastFailureMode = null;
      if (msg) {
        msg.textContent = "已清除全部本地偏好及钥匙串密钥";
        if (msg.dataset) msg.dataset.state = "ok";
      }
      if (retryBtn) retryBtn.hidden = true;
      return;
    }

    if (res?.partial && res?.storageCleared && !res?.keychainCleared) {
      lastFailureMode = "keychain";
      const reason = formatClearReason(res.keychainError || res.error);
      if (msg) {
        msg.textContent = `部分失败：已清除本地偏好，但钥匙串密钥未清除（${reason}），请检查钥匙串权限后重试`;
        if (msg.dataset) msg.dataset.state = "partial";
      }
      if (retryBtn) {
        retryBtn.textContent = "重试清除钥匙串";
        retryBtn.hidden = false;
      }
      return;
    }

    if (res?.partial && !res?.storageCleared && res?.keychainCleared) {
      lastFailureMode = "all";
      const reason = formatClearReason(res.storageError || res.error);
      if (msg) {
        msg.textContent = `部分失败：已清除钥匙串密钥，但本地偏好未清除（${reason}），请重试`;
        if (msg.dataset) msg.dataset.state = "partial";
      }
      if (retryBtn) {
        retryBtn.textContent = "重试清除全部数据";
        retryBtn.hidden = false;
      }
      return;
    }

    lastFailureMode = "all";
    const reason = formatClearReason(res?.error);
    if (msg) {
      msg.textContent = `清除失败：${reason}，请稍后重试`;
      if (msg.dataset) msg.dataset.state = "error";
    }
    if (retryBtn) {
      retryBtn.textContent = "重试清除全部数据";
      retryBtn.hidden = false;
    }
  }

  async function runClear(messageType) {
    setBusy(true);
    try {
      const res = await extApi.runtime.sendMessage({ type: messageType });
      applyResult(res);
      return res;
    } catch {
      lastFailureMode = "all";
      if (msg) {
        msg.textContent = "扩展后台未响应，请重试";
        if (msg.dataset) msg.dataset.state = "error";
      }
      if (retryBtn) {
        retryBtn.textContent = "重试清除全部数据";
        retryBtn.hidden = false;
      }
      return { ok: false, error: "BACKGROUND_UNREACHABLE" };
    } finally {
      setBusy(false);
    }
  }

  async function onClearClick() {
    if (!confirmFn("清除当前 macOS 用户的课序偏好、课程授权及钥匙串密钥？")) {
      return null;
    }
    return runClear("lf.storage.clearAll");
  }

  async function onRetryClick() {
    const type =
      lastFailureMode === "keychain"
        ? "lf.storage.clearKeychain"
        : "lf.storage.clearAll";
    return runClear(type);
  }

  clearBtn?.addEventListener("click", onClearClick);
  retryBtn?.addEventListener("click", onRetryClick);

  return { onClearClick, onRetryClick, getLastFailureMode: () => lastFailureMode };
}

if (typeof document !== "undefined" && typeof globalThis.browser !== "undefined") {
  bindPopup(document, globalThis.browser);
}
