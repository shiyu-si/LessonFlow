import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webkit } from "playwright";
import { createBackgroundHandler } from "./resources/background.js";

const courseHtml = readFileSync("tests/course.html", "utf8");
const gmBridgeSource = readFileSync(
  "safari-extension/resources/gm-bridge.js",
  "utf8",
);
const docFrameBridgeSource = readFileSync(
  "safari-extension/resources/doc-frame-bridge.js",
  "utf8",
);
const coreScript = readFileSync(
  "safari-extension/resources/content/lessonflow-core.js",
  "utf8",
)
  .replace("mode:'closed'", "mode:'open'")
  .replace('mode: "closed"', 'mode: "open"');
const userscriptSource = readFileSync("LessonFlow.user.js", "utf8")
  .replace("mode:'closed'", "mode:'open'")
  .replace('mode: "closed"', 'mode: "open"');

const ORIGIN = "https://mooc1.chaoxing.com/mycourse/studentstudy";

function buildDeepSeekReply(bodyText) {
  const payload = JSON.parse(bodyText);
  const q = JSON.parse(payload.messages[1].content);
  const answer = {
    id: q.id,
    selected: q.id === "q2" ? ["o3", "o1"] : ["o2"],
    uncertain: false,
  };
  return JSON.stringify({
    choices: [
      {
        finish_reason: "stop",
        message: { content: JSON.stringify(answer) },
      },
    ],
  });
}

function createExtensionSession(opts = {}) {
  const { fetchImpl } = opts;
  const localStore = new Map();
  const keychain = new Map();
  let apiCalls = 0;

  const mockFetch = async (url, init) => {
    apiCalls += 1;
    if (fetchImpl) return fetchImpl(url, init, apiCalls);
    return {
      status: 200,
      headers: new Map([["content-type", "application/json"]]),
      async text() {
        return buildDeepSeekReply(init.body);
      },
    };
  };

  const extApi = {
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const k of keys) if (localStore.has(k)) out[k] = localStore.get(k);
          return out;
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) localStore.set(k, v);
        },
        async remove(keys) {
          for (const k of keys) localStore.delete(k);
        },
        async clear() {
          localStore.clear();
        },
      },
    },
    runtime: {
      async sendNativeMessage(_appId, msg) {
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
        if (msg.op === "requestReveal") {
          if (opts.onRequestReveal) return opts.onRequestReveal(msg);
          return {
            ok: keychain.has(msg.key),
            requestId: "mock-reveal-ticket-1",
            expiresAt: Date.now() + 60000,
            profileScoped: true,
          };
        }
        return { ok: false, error: "UNKNOWN" };
      },
    },
  };

  const bg = createBackgroundHandler(extApi, mockFetch);
  return {
    localStore,
    keychain,
    bg,
    getApiCalls: () => apiCalls,
  };
}

async function openExtensionPage(browser, session, query = "quiz") {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(5500);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("dialog", (d) => d.accept());

  await page.exposeFunction("__lfExtDispatch", (msg) =>
    session.bg.handleMessage(msg),
  );
  await page.route("**/*", (route) =>
    route.request().url().startsWith(ORIGIN)
      ? route.fulfill({ contentType: "text/html", body: courseHtml })
      : route.abort(),
  );
  await page.goto(`${ORIGIN}?${query}`);
  return { ctx, page, pageErrors };
}

async function injectExtension(page, { resetGlobalGM = true } = {}) {
  await page.evaluate((shouldReset) => {
    if (shouldReset) delete window.GM;
    window.browser = {
      runtime: {
        sendMessage: (msg) => window.__lfExtDispatch(msg),
      },
    };
  }, resetGlobalGM);
  await page.addScriptTag({ content: gmBridgeSource });
  await page.addScriptTag({ content: coreScript });
}

async function expandPanel(page) {
  if ((await page.locator("#fold").textContent()) === "展开") {
    await page.locator("#fold").click();
  }
}

const browser = await webkit.launch();

try {
  // 1. Dual-run prevention: Userscripts + Standalone Extension active simultaneously (both orders)
  for (const order of ["userscript-first", "extension-first"]) {
    const session = createExtensionSession();
    const { ctx, page, pageErrors } = await openExtensionPage(
      browser,
      session,
      "quiz",
    );
    await page.evaluate(() => {
      document.querySelector("[data-chapter-id=b]")?.remove();
    });

    if (order === "userscript-first") {
      // Userscript runs first using page's Userscripts GM mock
      await page.addScriptTag({ content: userscriptSource });
      // Standalone Safari extension runs second in the same document
      await injectExtension(page, { resetGlobalGM: false });
    } else {
      // Standalone Safari extension runs first
      await injectExtension(page, { resetGlobalGM: true });
      // Userscript runs second
      await page.addScriptTag({ content: userscriptSource });
    }

    const hostCount = await page.evaluate(
      () => document.querySelectorAll("#lessonflow-host").length,
    );
    assert.equal(hostCount, 1, `${order}: must mount exactly one #lessonflow-host`);

    await expandPanel(page);
    await page.locator("summary").first().click();
    await page.locator("#key").fill("fake-dual-run-secret");
    await page.locator("#mode").selectOption("auto");
    await page.locator("#go").click();

    await page
      .locator("#note")
      .filter({ hasText: /完成|已提交/ })
      .waitFor({ timeout: 5500 });

    const trace = await page.evaluate(() => trace);
    const usCalls = await page.evaluate(() => calls.length);
    const extCalls = session.getApiCalls();
    const submitCount = trace.filter((t) => t === "submit").length;
    assert.equal(submitCount, 1, `${order}: must submit exactly once`);
    // 3 questions in course.html -> exactly 3 API requests total (not 6!)
    assert.equal(
      usCalls + extCalls,
      3,
      `${order}: expected 3 API calls (1 per question), got us=${usCalls} ext=${extCalls}`,
    );
    assert.ok(
      (usCalls === 3 && extCalls === 0) || (usCalls === 0 && extCalls === 3),
      `${order}: only the winning runtime should issue API requests`,
    );
    assert.deepEqual(pageErrors, []);
    await ctx.close();
    console.log(
      `PASS ExtensionE2E: dual-run guard prevents duplicate host/API/submit (${order})`,
    );
  }

  // 2. Audio + embedded PDF mixed & cross-tab sequential tab order via Extension Bridge + Keychain
  {
    let seenAuthHeader = "";
    const session = createExtensionSession({
      fetchImpl: async (_url, init) => {
        seenAuthHeader = init.headers?.Authorization || "";
        return {
          status: 200,
          headers: new Map([["content-type", "application/json"]]),
          async text() {
            return buildDeepSeekReply(init.body);
          },
        };
      },
    });
    // Pre-seed Keychain via native bridge (synthetic key, never written to storage.local)
    session.keychain.set('deepseek:["https://mooc1.chaoxing.com","e2eUser"]', {
      key: "fake-kc-e2e-key",
      courses: ['["c1",""]'],
    });

    const { ctx, page, pageErrors } = await openExtensionPage(
      browser,
      session,
      "delay=40&cpi=e2eUser",
    );

    await page.evaluate(() => {
      document.querySelector("[data-chapter-id=b]")?.remove();
      area.innerHTML =
        '<div class="chapter-tabs">' +
        '<button role="tab" aria-selected="true" aria-controls="tabQuiz">章节练习</button>' +
        '<button role="tab" aria-selected="false" aria-controls="tabLearn">音频与课件</button>' +
        "</div>" +
        '<div id="tabQuiz">' +
        '<div class="ans-job" id="practice"><div class="chapter-practice" data-total="1">' +
        question(1, "单选", ["3", "4"]) +
        '<button type="submit">提交</button></div></div>' +
        "</div>" +
        '<div id="tabLearn" hidden>' +
        '<div class="ans-job" id="a1"><audio controls></audio></div>' +
        '<div class="ans-attach-ct"><div class="ans-job-icon" aria-label="任务点未完成"></div><iframe class="ans-attach-online ans-insertdoc-online" jobid="pdf-1"></iframe></div>' +
        "</div>";

      const tabs = area.querySelectorAll('[role="tab"]');
      const panels = [
        document.getElementById("tabQuiz"),
        document.getElementById("tabLearn"),
      ];
      tabs.forEach((btn, idx) => {
        btn.onclick = () => {
          record("tab" + idx);
          tabs.forEach((b, j) =>
            b.setAttribute("aria-selected", j === idx ? "true" : "false"),
          );
          panels.forEach((panel, j) => {
            panel.hidden = j !== idx;
          });
        };
      });

      // Quiz submit button
      area.querySelector("button[type=submit]").onclick = () => {
        record("quiz-submit");
        setTimeout(
          () => document.querySelector("#practice").classList.add("ans-job-finished"),
          80,
        );
      };

      // Audio fixture
      bind(area.querySelector("audio"));

      // Embedded PDF fixture
      const pdfFrame = area.querySelector('iframe[jobid="pdf-1"]');
      const pdfDoc = pdfFrame.contentDocument;
      pdfDoc.body.innerHTML =
        '<div id="viewerContainer" style="height:100px;overflow:auto"><div style="height:125px">PDF 合成课件</div></div>';
      const box = pdfDoc.getElementById("viewerContainer");
      box.onscroll = () => {
        if (box.scrollTop < box.scrollHeight - 100) return;
        record("pdf-done");
        pdfFrame.previousElementSibling.setAttribute(
          "aria-label",
          "任务点已完成",
        );
      };
    });

    await injectExtension(page, { resetGlobalGM: true });
    await expandPanel(page);
    await page.locator("summary").first().click();
    await page.locator("#mode").selectOption("auto");
    await page.locator("#go").click();

    await page
      .locator("#note")
      .filter({ hasText: /^完成 ·/ })
      .waitFor({ timeout: 10000 });

    const trace = await page.evaluate(() => trace);
    const idxAudio = trace.indexOf("a1");
    const idxPdf = trace.indexOf("pdf-done");
    const idxSubmit = trace.indexOf("quiz-submit");
    assert.ok(
      idxAudio >= 0,
      `expected audio to finish, got trace=${JSON.stringify(trace)}`,
    );
    assert.ok(
      idxPdf >= 0,
      `expected PDF to finish, got trace=${JSON.stringify(trace)}`,
    );
    assert.ok(
      idxSubmit >= 0,
      `expected quiz submit, got trace=${JSON.stringify(trace)}`,
    );
    assert.ok(
      idxSubmit < idxAudio && idxSubmit < idxPdf,
      `sequential tab order violated: trace=${JSON.stringify(trace)}`,
    );
    assert.equal(seenAuthHeader, "Bearer fake-kc-e2e-key");
    assert.equal(session.getApiCalls(), 1);
    assert.doesNotMatch(
      JSON.stringify([...session.localStore.entries()]),
      /fake-kc-e2e-key/,
      "Keychain secret must never appear in storage.local",
    );
    assert.deepEqual(pageErrors, []);
    await ctx.close();
    console.log(
      "PASS ExtensionE2E: audio + PDF mixed & cross-tab sequential tab order via Keychain bridge",
    );
  }

  // 3. Submit lock survives reload via Extension Bridge and blocks duplicate submit
  {
    const session = createExtensionSession();
    session.keychain.set('deepseek:["https://mooc1.chaoxing.com","e2eLockUser"]', {
      key: "fake-kc-lock-key",
      courses: ['["c1",""]'],
    });
    const { ctx, page, pageErrors } = await openExtensionPage(
      browser,
      session,
      "quiz&pending&cpi=e2eLockUser",
    );
    await page.evaluate(() => {
      document.querySelector("[data-chapter-id=b]")?.remove();
    });
    await injectExtension(page, { resetGlobalGM: true });
    await expandPanel(page);
    await page.locator("summary").first().click();
    await page.locator("#mode").selectOption("auto");
    await page.locator("#go").click();

    await page
      .locator("#note")
      .filter({ hasText: /未确认|提交|请确认/ })
      .waitFor({ timeout: 5500 });
    assert.equal(
      Number(await page.evaluate(() => sessionStorage.clicks || 0)),
      1,
      "first unconfirmed submit clicks once",
    );

    // Reload page and re-inject extension -> submit lock must block second submit
    await page.reload();
    await page.evaluate(() => {
      document.querySelector("[data-chapter-id=b]")?.remove();
    });
    await injectExtension(page, { resetGlobalGM: true });
    await page
      .locator("#note")
      .filter({ hasText: /待确认|提交/ })
      .waitFor({ timeout: 4500 });
    await page.waitForTimeout(150);
    await expandPanel(page);
    await page.locator("#go").waitFor({ state: "visible", timeout: 4500 });
    await page.locator("#go").click();
    await page.waitForTimeout(500);
    assert.equal(
      Number(await page.evaluate(() => sessionStorage.clicks || 0)),
      1,
      "submit lock must prevent duplicate submit after reload",
    );
    assert.deepEqual(pageErrors, []);
    await ctx.close();
    console.log(
      "PASS ExtensionE2E: submit lock survives reload and blocks duplicate submit",
    );
  }

  // 4. 60-second idle skip, manual pause, and submit lock protection via Extension Bridge
  {
    const session = createExtensionSession();
    const { ctx, page, pageErrors } = await openExtensionPage(
      browser,
      session,
      "quiz",
    );
    await page.evaluate(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML = '<div class="ans-job">unknown-block</div>';
    });
    await injectExtension(page, { resetGlobalGM: true });
    await expandPanel(page);
    await page.locator("#go").click();
    await page
      .locator("#note")
      .filter({ hasText: "无人处理" })
      .waitFor({ timeout: 4500 });

    await page.evaluate(() => {
      window.shift = 55000;
    });
    await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate(() => trace), []);

    await page.evaluate(() => {
      window.shift = 130000;
    });
    await page
      .locator("#note")
      .filter({ hasText: "完成 ·" })
      .waitFor({ timeout: 6500 });
    assert.deepEqual(await page.evaluate(() => trace), [
      "next",
      "v3",
      "donev3",
    ]);
    assert.match(await page.locator("#summary").textContent(), /第 1 节暂跳/);
    assert.deepEqual(pageErrors, []);
    await ctx.close();

    for (const guard of ["pause", "lock"]) {
      const s2 = createExtensionSession();
      const {
        ctx: ctx2,
        page: p2,
        pageErrors: err2,
      } = await openExtensionPage(browser, s2, "hold");
      await p2.evaluate(() => {
        window.shift = 0;
        const clock = Date.now;
        Date.now = () => clock() + window.shift;
        area.innerHTML = '<div class="ans-job">unknown-block</div>';
      });
      await injectExtension(p2, { resetGlobalGM: true });
      await expandPanel(p2);
      await p2.locator("#go").click();
      await p2
        .locator("#note")
        .filter({ hasText: "无人处理" })
        .waitFor({ timeout: 4500 });

      if (guard === "pause") {
        await p2.locator("#pause").click();
      } else {
        await p2.evaluate(() =>
          sessionStorage.setItem("lessonflow.pending", "locked"),
        );
      }

      await p2.evaluate(() => {
        window.shift = 75000;
      });
      await p2.waitForTimeout(800);
      assert.deepEqual(
        await p2.evaluate(() => trace),
        [],
        `${guard}: must not skip when protected`,
      );
      assert.deepEqual(err2, []);
      await ctx2.close();
    }
    console.log(
      "PASS ExtensionE2E: 60s idle skip, manual pause, and submit lock protection via extension bridge",
    );
  }

  // 5. Real cross-subdomain pan-yz.chaoxing.com/screen/v2/file_* 4-level image PDFs (3p + 9p)
  //    Verifies genuine WebKit cross-origin SOP isolation, doc-frame-bridge.js injection,
  //    strict task ownership isolation, delayed load discovery, forged-message rejection & user takeover.
  {
    const session = createExtensionSession();
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.setDefaultTimeout(6500);
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("dialog", (d) => d.accept());

    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8l8AAAAASUVORK5CYII=";
    const buildPanYzPage = (pagesCount, tag) => {
      const imgs = Array.from(
        { length: pagesCount },
        (_, i) =>
          `<img class="page-img" src="${tinyPng}" style="width:240px;height:140px;display:block;margin-bottom:8px" data-idx="${i + 1}">`,
      ).join("");
      return (
        `<!doctype html><meta charset="utf-8">` +
        `<div class="zoom-bar" role="toolbar" style="height:28px"><button>-</button><span>100%</span><button>+</button></div>` +
        `<div id="reader-${tag}" class="file-content" style="height:120px;overflow-y:auto">${imgs}</div>` +
        `<script>${docFrameBridgeSource}</script>` +
        `<script>
          const box = document.getElementById("reader-${tag}");
          box.addEventListener("scroll", () => {
            if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2 && !window.__doneReported) {
              window.__doneReported = true;
              window.parent.postMessage({ __testDocDone: "${tag}" }, "https://mooc1.chaoxing.com");
            }
          });
        </script>`
      );
    };

    await page.exposeFunction("__lfExtDispatch", (msg) =>
      session.bg.handleMessage(msg),
    );
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(ORIGIN)) {
        return route.fulfill({ contentType: "text/html", body: courseHtml });
      }
      if (url.startsWith("https://mooc1.chaoxing.com/mooc-ans/knowledge/cards")) {
        return route.fulfill({
          contentType: "text/html",
          body:
            '<div class="ans-cc">' +
            '<div class="ans-attach-ct" id="xdoc1"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
            '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="xpdf-3p" src="/ananas/modules/pdf/index.html?x=1" style="width:320px;height:170px"></iframe></div>' +
            '<div class="ans-attach-ct" id="xdoc2"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
            '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="xpdf-9p" src="/ananas/modules/pdf/index.html?x=2" style="width:320px;height:170px"></iframe></div>' +
            "</div>",
        });
      }
      if (url.startsWith("https://mooc1.chaoxing.com/ananas/modules/pdf/index.html?x=1")) {
        return route.fulfill({
          contentType: "text/html",
          body:
            '<div class="imglook"><iframe id="pan1" src="https://pan-yz.chaoxing.com/screen/v2/file_3p" style="width:300px;height:160px;border:0"></iframe></div>' +
            '<script>window.addEventListener("message", (e) => { if (e.origin === "https://pan-yz.chaoxing.com" && e.data?.__testDocDone === "3p") { parent.document.querySelector("#xdoc1 .ans-job-icon").setAttribute("aria-label", "任务点已完成"); top.record("x3p-done"); } });</script>',
        });
      }
      if (url.startsWith("https://mooc1.chaoxing.com/ananas/modules/pdf/index.html?x=2")) {
        return route.fulfill({
          contentType: "text/html",
          body:
            '<div class="imglook" id="pan2wrap"></div>' +
            '<script>' +
            'window.addEventListener("message", (e) => { if (e.origin === "https://pan-yz.chaoxing.com" && e.data?.__testDocDone === "9p") { parent.document.querySelector("#xdoc2 .ans-job-icon").setAttribute("aria-label", "任务点已完成"); top.record("x9p-done"); } });' +
            'setTimeout(() => { document.getElementById("pan2wrap").innerHTML = \'<iframe id="pan2" src="https://pan-yz.chaoxing.com/screen/v2/file_9p" style="width:300px;height:160px;border:0"></iframe>\'; }, 900);' +
            "</script>",
        });
      }
      if (url === "https://pan-yz.chaoxing.com/screen/v2/file_3p") {
        return route.fulfill({
          contentType: "text/html",
          body: buildPanYzPage(3, "3p"),
        });
      }
      if (url === "https://pan-yz.chaoxing.com/screen/v2/file_9p") {
        return route.fulfill({
          contentType: "text/html",
          body: buildPanYzPage(9, "9p"),
        });
      }
      return route.abort();
    });

    await page.goto(`${ORIGIN}?quiz`);
    await page.evaluate(() => {
      window.record = record;
      document.querySelector("[data-chapter-id=b]")?.remove();
      area.innerHTML =
        '<iframe id="cardsX" src="/mooc-ans/knowledge/cards?knowledgeid=a&courseid=c1" style="width:360px;height:400px"></iframe>';
    });

    // Wait for Level 3 cross-origin frame #1 to finish navigating to pan-yz.chaoxing.com and verify real WebKit SOP blocks contentDocument
    await page.waitForFunction(() => {
      const c = document.getElementById("cardsX")?.contentDocument;
      const pan1 = c
        ?.querySelector('iframe[jobid="xpdf-3p"]')
        ?.contentDocument?.getElementById("pan1");
      if (!pan1) return false;
      try {
        return pan1.contentDocument === null;
      } catch {
        return true;
      }
    });
    const isTrulyCrossOrigin = await page.evaluate(() => {
      const c = document.getElementById("cardsX").contentDocument;
      const pan1 = c
        .querySelector('iframe[jobid="xpdf-3p"]')
        .contentDocument.getElementById("pan1");
      try {
        return pan1.contentDocument === null;
      } catch {
        return true;
      }
    });
    assert.equal(
      isTrulyCrossOrigin,
      true,
      "pan-yz.chaoxing.com frame must be genuinely cross-origin in WebKit",
    );

    await injectExtension(page, { resetGlobalGM: true });
    await expandPanel(page);

    // Send a forged message with invalid token -> must be ignored without error
    await page.evaluate(() => {
      window.postMessage(
        { __lfDoc: 1, token: "forged-token", op: "userTakeover" },
        location.origin,
      );
      // Non-top frame (pdf/index.html) attempting to hijack pan1 with a conflicting token must be rejected by doc-frame-bridge
      const cards = document.getElementById("cardsX").contentDocument;
      const pdf1Win = cards.querySelector('iframe[jobid="xpdf-3p"]').contentWindow;
      const pan1 = pdf1Win.document.getElementById("pan1");
      pan1.contentWindow.postMessage(
        { __lfDoc: 1, token: "lf-doc-ffffffff-ffff-ffff-ffff-ffffffffffff", op: "probe" },
        "https://pan-yz.chaoxing.com",
      );
    });

    await page.locator("#go").click();
    await page
      .locator("#note")
      .filter({ hasText: /完成 ·/ })
      .waitFor({ timeout: 8500 });

    assert.deepEqual(await page.evaluate(() => trace), [
      "x3p-done",
      "x9p-done",
    ]);

    // Verify sanitized diagnostics include cross-subdomain counts and ZERO URLs/IDs
    await page.locator("#diag").click();
    const diagText = await page.locator("#info").textContent();
    assert.match(diagText, /跨子域帧=1/);
    assert.doesNotMatch(diagText, /pan-yz\.chaoxing\.com|file_3p|file_9p|xpdf/);

    // Verify trusted manual interaction inside pan-yz.chaoxing.com pauses cleanly
    await page.evaluate(() => {
      const c = document.getElementById("cardsX").contentDocument;
      c.querySelector("#xdoc1 .ans-job-icon").setAttribute(
        "aria-label",
        "任务点未完成",
      );
    });
    await page.locator("summary").first().click();
    await page.locator("#readSpeed").selectOption("20");
    await page.locator("summary").first().click();
    await page.locator("#go").click();
    await page
      .locator("#note")
      .filter({ hasText: /正在滚动|已到文档底部|等待内嵌阅读器/ })
      .waitFor({ timeout: 4500 });
    const pan1Frame = page.frames().find((f) => f.url().includes("file_3p"));
    assert.ok(pan1Frame, "must locate pan-yz sub-frame");
    await pan1Frame.locator("#reader-3p").click();
    await page
      .locator("#note")
      .filter({ hasText: "检测到手动阅读" })
      .waitFor({ timeout: 4500 });

    assert.deepEqual(pageErrors, []);
    await ctx.close();
    console.log(
      "PASS ExtensionE2E: real cross-subdomain pan-yz.chaoxing.com/screen/v2/file_* 4-level image PDFs (3p + 9p) with doc-frame-bridge & takeover",
    );
  }

  // 7. v1.0.1 KeyManager inside Standalone Safari Extension: Keychain storage, GET /user/balance channel & native reveal (zero plaintext to web)
  {
    const revealCalls = [];
    const balanceCalls = [];
    const testKey = "sk-ext-e2e-1111222233339f2a";
    const session = createExtensionSession({
      fetchImpl: async (url, init) => {
        if (url === "https://api.deepseek.com/user/balance") {
          balanceCalls.push({
            url,
            method: init.method,
            auth: init.headers?.Authorization,
            body: init.body,
          });
          return {
            status: 200,
            headers: new Map([["content-type", "application/json"]]),
            async text() {
              return JSON.stringify({
                is_available: true,
                balance_infos: [
                  {
                    currency: "CNY",
                    total_balance: "52.1250",
                    granted_balance: "2.1250",
                    topped_up_balance: "50.0000",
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
            return buildDeepSeekReply(init.body);
          },
        };
      },
      onRequestReveal: (msg) => {
        revealCalls.push(msg);
        return {
          ok: true,
          requestId: "ext-e2e-reveal-1",
          expiresAt: Date.now() + 60000,
          profileScoped: true,
          key: testKey, // intentionally injected to prove background.js strips it
        };
      },
    });
    session.keychain.set('deepseek:["https://mooc1.chaoxing.com","extUser1"]', {
      key: testKey,
      courses: [],
    });

    const { ctx, page, pageErrors } = await openExtensionPage(
      browser,
      session,
      "quiz&cpi=extUser1",
    );
    await injectExtension(page, { resetGlobalGM: true });
    await expandPanel(page);
    await page.locator("summary").first().click();

    assert.match(
      await page.locator("#kmStorage").textContent(),
      /macOS 系统钥匙串/,
    );
    assert.equal(await page.locator("#kmMasked").textContent(), "sk-ex••••9f2a");
    assert.equal(await page.locator("#kmSource").textContent(), "本机已保存 · 尚未核对");
    assert.equal(await page.locator("#nativeRevealBtn").isVisible(), true);
    assert.equal(balanceCalls.length, 0, "must NOT auto-query balance on load");

    // Explicit click on Verify & Refresh Balance hits GET /user/balance with zero quiz requests
    await page.locator("#checkBalance").click();
    await page
      .locator("#kmBalanceList")
      .filter({ hasText: "52.1250" })
      .waitFor({ timeout: 4500 });
    assert.equal(balanceCalls.length, 1);
    assert.equal(balanceCalls[0].method, "GET");
    assert.equal(balanceCalls[0].body, undefined);
    assert.equal(balanceCalls[0].auth, "Bearer " + testKey);
    assert.equal(await page.locator("#count").textContent(), "0");

    // Click Native Reveal -> sends only non-secret identifiers and NEVER displays plaintext in web
    await page.locator("#nativeRevealBtn").click();
    await page
      .locator("#note")
      .filter({ hasText: "60 秒单次查看请求" })
      .waitFor({ timeout: 4500 });
    assert.equal(revealCalls.length, 1);
    assert.equal(revealCalls[0].key, 'deepseek:["https://mooc1.chaoxing.com","extUser1"]');
    assert.match(revealCalls[0].value.keyFingerprint, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    const panelDump = await page.evaluate(() => {
      const sr = document.querySelector("#lessonflow-host").shadowRoot;
      return sr.textContent;
    });
    assert.doesNotMatch(panelDump, /sk-ext-e2e-1111222233339f2a/);
    assert.deepEqual(pageErrors, []);
    await ctx.close();
    console.log(
      "PASS ExtensionE2E(v1.0.1): KeyManager Keychain storage, GET /user/balance & native reveal (zero plaintext in web)",
    );
  }

  // 8. v1.0.2: Safari Web Extension multimodal vision quiz pass-through & per-user/course vision persistence
  {
    const testKey = "sk-ext-vision-1111222233339f2a";
    const sentPayloads = [];
    const pngA =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const pngB =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const pngC =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const session = createExtensionSession({
      fetchImpl: async (url, init) => {
        if (url === "https://api.deepseek.com/chat/completions") {
          const body = JSON.parse(init.body);
          sentPayloads.push(body);
          return {
            status: 200,
            headers: new Map(),
            text: async () =>
              JSON.stringify({
                choices: [
                  {
                    finish_reason: "stop",
                    message: {
                      content: JSON.stringify({
                        id: "q1",
                        selected: ["o2"],
                        uncertain: false,
                      }),
                    },
                  },
                ],
                usage: { prompt_tokens: 410, completion_tokens: 20, total_tokens: 430 },
              }),
          };
        }
        return { status: 404, headers: new Map(), text: async () => "" };
      },
    });
    session.keychain.set('deepseek:["https://mooc1.chaoxing.com","extVisUser"]', {
      key: testKey,
      courses: [],
    });

    const { ctx, page, pageErrors } = await openExtensionPage(
      browser,
      session,
      "quiz&cpi=extVisUser",
    );
    await page.evaluate(({ s, o1, o2 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="extVisQ"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】扩展视觉题<img alt="" src="${s}" width="16" height="16"></div>` +
        `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img alt="" src="${o1}" width="16" height="16"></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img alt="" src="${o2}" width="16" height="16"></a></li></ul>` +
        '<input type="hidden" name="answer1" value=""></div><button type="submit" id="extSub">提交</button></form></div>';
      const field = document.querySelector('input[name="answer1"]');
      document.querySelectorAll(".Zy_ulTop li").forEach((li) =>
        li.addEventListener("click", () => {
          document.querySelectorAll(".Zy_ulTop li").forEach((x) => x.classList.remove("check_answer"));
          li.classList.add("check_answer");
          field.value = li.querySelector(".num_option").getAttribute("data");
        }),
      );
      window.__extSubmitted = [];
      document.getElementById("extSub").onclick = (e) => {
        e.preventDefault();
        window.__extSubmitted.push(field.value);
        setTimeout(() => area.querySelector("#extVisQ").classList.add("ans-job-finished"), 80);
      };
    }, { s: pngA, o1: pngB, o2: pngC });

    await injectExtension(page, { resetGlobalGM: true });
    await expandPanel(page);
    await page.locator("summary").first().click();
    assert.equal(await page.locator("#visionEnabled").isChecked(), false);
    await page.locator("#visionEnabled").check();
    await page.waitForTimeout(80);
    assert.equal(
      session.localStore.has('vision:["https://mooc1.chaoxing.com","extVisUser"]'),
      true,
      "vision scope must persist in non-secret storage.local scoped by user",
    );
    await page.locator("#mode").selectOption("auto");
    await page.locator("#go").click();
    await page
      .locator("#note")
      .filter({ hasText: "完成 ·" })
      .waitFor({ timeout: 7000 });
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].model, "deepseek-flash");
    const imgBlocks = sentPayloads[0].messages[1].content.filter((b) => b.type === "image_url");
    assert.deepEqual(
      imgBlocks.map((b) => b.image_url.url),
      [pngA, pngB, pngC],
    );
    assert.deepEqual(await page.evaluate(() => window.__extSubmitted), ["B"]);
    assert.deepEqual(pageErrors, []);
    await ctx.close();
    console.log(
      "PASS ExtensionE2E(v1.0.2): multimodal vision quiz via Safari extension bridge & per-user storage.local persistence",
    );
  }

  // Test 9: Chaoxing font-cxsecret encryption protection & local Canvas vision fallback via Safari extension bridge
  {
    const sentPayloads = [];
    const session = createExtensionSession({
      fetchImpl: async (url, init) => {
        if (url === "https://api.deepseek.com/chat/completions") {
          const body = JSON.parse(init.body);
          sentPayloads.push(body);
          return {
            status: 200,
            headers: new Map([["content-type", "application/json"]]),
            async text() {
              return JSON.stringify({
                choices: [
                  {
                    finish_reason: "stop",
                    message: {
                      content: JSON.stringify({
                        id: "q1",
                        selected: ["o2"],
                        uncertain: false,
                        explanation: "ok",
                      }),
                    },
                  },
                ],
                usage: { prompt_tokens: 280, completion_tokens: 15, total_tokens: 295 },
              });
            },
          };
        }
        return { status: 404, headers: new Map(), async text() { return ""; } };
      },
    });
    session.keychain.set(
      'deepseek:["https://mooc1.chaoxing.com","extFontUser"]',
      {
        key: "sk-ext-font-1111222233334444",
        courses: [],
      },
    );

    // Build minimal spec-valid TTF for cipher char U+9A89 (not in table.json -> exercises Vision OFF block + Canvas fallback ON)
    const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff, 0); return b; };
    const i16 = (v) => { const b = Buffer.alloc(2); b.writeInt16BE(v, 0); return b; };
    const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b; };
    const rectGlyf = (x0, y0, x1, y1) => {
      const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      let px = 0, py = 0;
      const xs = [], ys = [];
      for (const [x, y] of pts) { xs.push(i16(x - px)); ys.push(i16(y - py)); px = x; py = y; }
      let g = Buffer.concat([i16(1), i16(x0), i16(y0), i16(x1), i16(y1), u16(3), u16(0), Buffer.from([1, 1, 1, 1]), ...xs, ...ys]);
      while (g.length % 4 !== 0) g = Buffer.concat([g, Buffer.from([0])]);
      return g;
    };
    const g0 = rectGlyf(100, 0, 900, 800);
    const g1 = rectGlyf(155, 155, 755, 755);
    const glyfTab = Buffer.concat([g0, g1]);
    const locaTab = Buffer.concat([u32(0), u32(g0.length), u32(g0.length + g1.length)]);
    const headTab = Buffer.alloc(54);
    headTab.writeUInt32BE(0x00010000, 0); headTab.writeUInt32BE(0x5f0f3cf5, 12);
    headTab.writeUInt16BE(1000, 18); headTab.writeInt16BE(1000, 40); headTab.writeInt16BE(900, 42);
    headTab.writeUInt16BE(8, 46); headTab.writeInt16BE(2, 48); headTab.writeInt16BE(1, 50);
    const hheaTab = Buffer.alloc(36);
    hheaTab.writeUInt32BE(0x00010000, 0); hheaTab.writeInt16BE(880, 4); hheaTab.writeInt16BE(-120, 6);
    hheaTab.writeUInt16BE(1000, 10); hheaTab.writeInt16BE(1, 18); hheaTab.writeUInt16BE(2, 34);
    const maxpTab = Buffer.alloc(32);
    maxpTab.writeUInt32BE(0x00010000, 0); maxpTab.writeUInt16BE(2, 4); maxpTab.writeUInt16BE(4, 6); maxpTab.writeUInt16BE(1, 8);
    const hmtxTab = Buffer.concat([u16(1000), i16(50), u16(1000), i16(50)]);
    const os2Tab = Buffer.alloc(78);
    os2Tab.writeUInt16BE(1, 0); os2Tab.writeInt16BE(1000, 2); os2Tab.writeUInt16BE(400, 4); os2Tab.writeUInt16BE(5, 6);
    os2Tab.writeUInt16BE(0x0040, 62); os2Tab.writeUInt16BE(0x9a89, 64); os2Tab.writeUInt16BE(0x9a89, 66);
    os2Tab.writeInt16BE(880, 68); os2Tab.writeInt16BE(-120, 70); os2Tab.writeUInt16BE(880, 74); os2Tab.writeUInt16BE(120, 76);
    const postTab = Buffer.alloc(32); postTab.writeUInt32BE(0x00030000, 0);
    const nameRaw = "font-cxsecret";
    const nameStr = Buffer.alloc(nameRaw.length * 2);
    for (let i = 0; i < nameRaw.length; i++) nameStr.writeUInt16BE(nameRaw.charCodeAt(i), i * 2);
    const nameTab = Buffer.concat([u16(0), u16(1), u16(18), u16(3), u16(1), u16(0x0409), u16(1), u16(nameStr.length), u16(0), nameStr]);
    const fmt4 = Buffer.concat([
      u16(4), u16(32), u16(0), u16(4), u16(2), u16(0), u16(2),
      u16(0x9a89), u16(0xffff), u16(0), u16(0x9a89), u16(0xffff),
      u16((1 - 0x9a89) & 0xffff), u16(1), u16(0), u16(0),
    ]);
    const cmapTab = Buffer.concat([u16(0), u16(1), u16(3), u16(1), u32(12), fmt4]);
    const tabs = [["OS/2", os2Tab], ["cmap", cmapTab], ["glyf", glyfTab], ["head", headTab], ["hhea", hheaTab], ["hmtx", hmtxTab], ["loca", locaTab], ["maxp", maxpTab], ["name", nameTab], ["post", postTab]].sort((a, b) => a[0].localeCompare(b[0]));
    let off = 12 + tabs.length * 16;
    const recs = [], bodies = [];
    for (const [tag, body] of tabs) {
      let pad = body;
      while (pad.length % 4 !== 0) pad = Buffer.concat([pad, Buffer.from([0])]);
      recs.push(Buffer.concat([Buffer.from(tag, "ascii"), u32(0), u32(off), u32(body.length)]));
      bodies.push(pad); off += pad.length;
    }
    const fontB64 = Buffer.concat([u32(0x00010000), u16(tabs.length), u16(128), u16(3), u16(tabs.length * 16 - 128), ...recs, ...bodies]).toString("base64");

    const { ctx, page, pageErrors } = await openExtensionPage(
      browser,
      session,
      "quiz&cpi=extFontUser&clazzid=clsFont",
    );
    await page.evaluate(({ fontB64 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      const style = document.createElement("style");
      style.id = "cxSecretStyle";
      style.textContent =
        `@font-face{font-family:'font-cxsecret';src:url('data:application/font-ttf;base64,${fontB64}') format('truetype');}` +
        `.font-cxsecret{font-family:'font-cxsecret'!important;}`;
      document.head.appendChild(style);
      area.innerHTML =
        '<div class="ans-job" id="extFontQ"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【单选题】<span class="font-cxsecret">含骉的加密题干</span></div>' +
        '<ul class="Zy_ulTop">' +
        '<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after">普通甲</a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after">普通乙</a></li>' +
        '</ul><input type="hidden" name="answer1" value=""></div><button type="submit" id="extFontSub">提交</button></form></div>';
      window.__extFontSubmitted = [];
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      document.getElementById("extFontSub").onclick = (e) => {
        e.preventDefault();
        window.__extFontSubmitted.push(document.querySelector('input[name="answer1"]').value);
        setTimeout(() => document.getElementById("extFontQ").classList.add("ans-job-finished"), 80);
      };
    }, { fontB64 });
    await injectExtension(page, { resetGlobalGM: true });
    await expandPanel(page);
    await page.locator("summary").first().click();
    await page.locator("#mode").selectOption("auto");
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "未能还原全部字符" }).waitFor({ timeout: 4500 });
    assert.equal(sentPayloads.length, 0, "extension must block unresolved secret-font gibberish when Vision OFF");

    // Enable Vision -> local Canvas fallback through Safari extension background.js
    await page.locator("#visionEnabled").check();
    await page.waitForTimeout(80);
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "完成 ·" }).waitFor({ timeout: 7000 });
    assert.equal(sentPayloads.length, 1);
    const imgBlocks = sentPayloads[0].messages[1].content.filter((b) => b.type === "image_url");
    assert.equal(imgBlocks.length, 1);
    assert(imgBlocks[0].image_url.url.startsWith("data:image/png;base64,"));
    assert.deepEqual(await page.evaluate(() => window.__extFontSubmitted), ["B"]);
    assert.deepEqual(pageErrors, []);
    await ctx.close();
    console.log(
      "PASS ExtensionE2E(font-cxsecret): encrypted font block & local Canvas vision fallback via Safari extension bridge",
    );
  }
} finally {
  await browser.close();
}
