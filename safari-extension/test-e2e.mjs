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

  // 2. Audio + embedded PDF mixed & cross-tab learn-before-quiz via Extension Bridge + Keychain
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
      .filter({ hasText: /完成/ })
      .waitFor({ timeout: 6500 });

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
      idxAudio < idxSubmit && idxPdf < idxSubmit,
      `learn-before-quiz violated: trace=${JSON.stringify(trace)}`,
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
      "PASS ExtensionE2E: audio + PDF mixed & cross-tab learn-before-quiz via Keychain bridge",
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
} finally {
  await browser.close();
}
