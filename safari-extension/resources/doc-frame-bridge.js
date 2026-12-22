// Minimal, tightly-scoped sub-frame reader bridge for LessonFlow Safari Web Extension.
// Injected ONLY into https://pan-yz.chaoxing.com/screen/* sub-frames so cross-subdomain
// embedded PDF image readers inside Chaoxing chapters remain operable under strict SOP.
// Never mounts UI, never reads credentials, and binds strictly to window.top (*.chaoxing.com)
// with per-session token, origin, source verification, TTL expiry, and lifecycle cleanup.
(function (scope) {
  "use strict";

  const ALLOWED_PARENT_ORIGIN_RE = /^https:\/\/[a-z0-9-]+\.chaoxing\.com$/i;
  const TOKEN_RE = /^lf-doc-[0-9a-f-]{16,64}$/i;
  const DEFAULT_SESSION_TTL_MS = 60000;
  const PRIMARY_SELECTORS =
    "#viewerContainer,.pdfViewerContainer,.pdf-container,.doc-reader,.imglook,[data-doc-scroll],.ppt-container,#panView,.panView,#fileBox,.fileBox,.mkeRcdc,.doc-content,.reader-container,.file-content,.view-content,.img-box,.page-list,.preview-content,.reader-body,.viewer-body,#imgBox,#img";
  const EXCLUDED_ANCESTORS =
    "#sidebarContainer,#thumbnailView,#outlineView,#attachmentsView,.sidebar,.thumbnails,.thumb-list,.outlineView,nav,aside,[role=navigation],[role=toolbar],.toolbar,.zoom-bar,.scale-bar,.tool-bar,.header,.footer";

  function createDocFrameBridge(win, options = {}) {
    if (!win || win === win.top) return null;
    const ttlMs = Math.max(100, Number(options.sessionTtlMs) || DEFAULT_SESSION_TTL_MS);
    const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
    const doc = win.document;

    let session = null; // { token, origin, source, expiresAt }
    let takeoverBound = false;

    const all = (root, sel) => Array.from(root?.querySelectorAll?.(sel) || []);
    const visible = (el) =>
      !!el?.getClientRects?.().length &&
      el.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !==
        false;

    function clearSession() {
      session = null;
    }

    function isSessionExpired(now) {
      return !session || now > session.expiresAt;
    }

    function isScrollable(el) {
      if (!el || el.clientHeight <= 0 || el.scrollHeight <= el.clientHeight + 1)
        return false;
      const style = win.getComputedStyle?.(el);
      return /auto|scroll|overlay/.test(style?.overflowY || "");
    }

    function isDocImg(img) {
      return (
        visible(img) &&
        (img.matches?.(".documentImg,.page-img,.pdf-img,.imglook img") ||
          img.naturalHeight >= 24 ||
          img.clientHeight >= 24 ||
          (img.getBoundingClientRect?.().height || 0) >= 24)
      );
    }

    function hasDocContent(el) {
      if (!el) return false;
      if (
        all(
          el,
          "canvas,.pdfViewer .page,[data-page-number],.documentImg,.imglook,.ppt-page,svg",
        ).some(visible)
      )
        return true;
      return all(el, "img").some(isDocImg);
    }

    function innermost(list) {
      return list.filter(
        (el) => !list.some((child) => el !== child && el.contains(child)),
      );
    }

    function locateReader() {
      const primary = innermost(
        all(doc, PRIMARY_SELECTORS).filter(
          (el) => visible(el) && isScrollable(el) && !el.closest?.(EXCLUDED_ANCESTORS),
        ),
      );
      let box = null;
      let mode = "none";
      if (primary.length === 1) {
        box = primary[0];
        mode = "container";
      } else if (primary.length > 1) {
        const ranked = [...primary].sort(
          (a, b) =>
            b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
        );
        if (
          ranked[0].clientWidth * ranked[0].clientHeight >=
          ranked[1].clientWidth * ranked[1].clientHeight * 1.5
        ) {
          box = ranked[0];
          mode = "container";
        }
      }

      if (!box) {
        const generic = innermost(
          all(doc, "div,main,section,article").filter(
            (el) =>
              visible(el) &&
              !el.closest?.(EXCLUDED_ANCESTORS) &&
              el.clientHeight >= 60 &&
              isScrollable(el) &&
              hasDocContent(el),
          ),
        );
        if (generic.length === 1) {
          box = generic[0];
          mode = "generic";
        } else if (generic.length > 1) {
          const ranked = [...generic].sort(
            (a, b) =>
              b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
          );
          if (
            ranked[0].clientWidth * ranked[0].clientHeight >=
            ranked[1].clientWidth * ranked[1].clientHeight * 1.5
          ) {
            box = ranked[0];
            mode = "generic";
          }
        }
      }

      if (!box) {
        const se = doc.scrollingElement;
        if (
          se &&
          se.clientHeight > 0 &&
          se.scrollHeight > se.clientHeight + 1 &&
          hasDocContent(doc.body || se)
        ) {
          box = se;
          mode = "scrolling";
        }
      }

      const imgs = all(doc, "img").filter(isDocImg).length;
      const canvases = all(doc, "canvas").filter(
        (c) => visible(c) && c.width > 0 && c.height > 0,
      ).length;
      const pages = all(
        doc,
        "[data-page-number],.pdfViewer .page,.documentImg",
      ).filter(visible).length;

      let singlePage = false;
      let target = box;
      if (
        !box &&
        doc.readyState === "complete" &&
        !all(doc, ".loading,[aria-busy=true]").some(visible)
      ) {
        const se = doc.scrollingElement;
        const loadedImg = all(doc, "img").some(
          (img) =>
            isDocImg(img) &&
            img.complete &&
            img.naturalWidth > 0 &&
            img.naturalHeight > 0,
        );
        if (
          se &&
          se.clientHeight > 0 &&
          se.scrollHeight <= se.clientHeight + 1 &&
          (canvases > 0 || loadedImg || pages > 0)
        ) {
          singlePage = true;
          target = doc.querySelector?.(PRIMARY_SELECTORS) || se;
          mode = "single-page";
        }
      }

      return {
        target,
        state: {
          ready: !!(box || singlePage),
          mode,
          scrollTop: Math.round(target?.scrollTop || 0),
          scrollHeight: Math.round(target?.scrollHeight || 0),
          clientHeight: Math.round(target?.clientHeight || 0),
          imgs,
          canvases,
          pages,
          singlePage,
        },
      };
    }

    function bindTakeoverOnce() {
      if (takeoverBound || !doc?.addEventListener) return;
      takeoverBound = true;
      for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
        doc.addEventListener(
          type,
          (e) => {
            if (!e.isTrusted) return;
            const now = nowFn();
            if (isSessionExpired(now)) {
              clearSession();
              return;
            }
            try {
              session.source.postMessage(
                { __lfDoc: 1, token: session.token, op: "userTakeover" },
                session.origin,
              );
            } catch {
              clearSession();
            }
          },
          { capture: true, passive: true },
        );
      }
    }

    function handleMessage(event) {
      if (!ALLOWED_PARENT_ORIGIN_RE.test(event?.origin || "")) return false;
      // Strictly accept messages ONLY from the top-level course window (never sibling/unrelated frames)
      if (!event?.source || event.source !== win.top) return false;
      if (typeof event.source.postMessage !== "function") return false;
      const msg = event.data;
      if (!msg || msg.__lfDoc !== 1 || typeof msg.token !== "string") return false;
      if (!TOKEN_RE.test(msg.token)) return false;

      const now = nowFn();
      if (session && now > session.expiresAt) {
        clearSession();
      }

      if (msg.op === "release") {
        if (
          session &&
          session.source === event.source &&
          session.origin === event.origin &&
          session.token === msg.token
        ) {
          clearSession();
          return true;
        }
        return false;
      }

      if (msg.op === "probe") {
        if (session) {
          // Reject any conflicting token/origin/source while an active session is bound
          if (
            session.source !== event.source ||
            session.origin !== event.origin ||
            session.token !== msg.token
          ) {
            return false;
          }
          session.expiresAt = now + ttlMs;
        } else {
          session = {
            token: msg.token,
            origin: event.origin,
            source: event.source,
            expiresAt: now + ttlMs,
          };
          bindTakeoverOnce();
        }
        const { state } = locateReader();
        event.source.postMessage(
          { __lfDoc: 1, token: session.token, op: "state", state },
          session.origin,
        );
        return true;
      }

      if (msg.op === "scroll") {
        if (
          !session ||
          session.source !== event.source ||
          session.origin !== event.origin ||
          session.token !== msg.token
        ) {
          return false;
        }
        session.expiresAt = now + ttlMs;
        const { target, state } = locateReader();
        if (target) {
          if (state.singlePage) {
            try {
              target.dispatchEvent(new Event("scroll", { bubbles: true }));
              doc.dispatchEvent?.(new Event("scroll"));
            } catch {}
          } else {
            const max = Math.max(0, target.scrollHeight - target.clientHeight);
            if (msg.direct) {
              target.scrollTo({ top: max, behavior: "instant" });
            } else {
              const delta = Math.max(1, Number(msg.delta) || 20);
              target.scrollTop = Math.min(max, target.scrollTop + delta);
            }
          }
        }
        const after = locateReader().state;
        event.source.postMessage(
          { __lfDoc: 1, token: session.token, op: "state", state: after },
          session.origin,
        );
        return true;
      }

      return false;
    }

    win.addEventListener?.("message", handleMessage);
    win.addEventListener?.("pagehide", clearSession);
    win.addEventListener?.("beforeunload", clearSession);

    return {
      handleMessage,
      clearSession,
      getSession: () => (session ? { ...session } : null),
    };
  }

  scope.__LessonFlowCreateDocFrameBridge = createDocFrameBridge;
  if (typeof scope.window !== "undefined" && scope.window !== scope.top) {
    createDocFrameBridge(scope.window);
  }
})(globalThis);
