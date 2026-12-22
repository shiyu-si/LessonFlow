import { webkit } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

mkdirSync("docs/screenshots", { recursive: true });

const script = readFileSync("LessonFlow.user.js", "utf8")
  .replace("mode:'closed'", "mode:'open'")
  .replace('mode: "closed"', 'mode: "open"');

const origin = "https://mooc1.chaoxing.com/mycourse/studentstudy";

const mockCourseHtml = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>模拟课程 · LessonFlow 样例</title>
<style>
  body{margin:0;font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:#eef2f5;color:#1d2b36;display:grid;grid-template-columns:250px 1fr;min-height:100vh}
  #coursetree{background:#fff;border-right:1px solid #d9e2ea;padding:16px}
  #coursetree h2{font-size:15px;margin:0 0 12px;color:#0f4c45}
  .posCatalog_select{display:block;width:100%;text-align:left;padding:9px 10px;margin:5px 0;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;cursor:pointer}
  .posCatalog_active{background:#e4f4f0;border-color:#88c7b8;font-weight:600;color:#0e5f50}
  main.stage{padding:20px 28px}
  .chapter-tabs{display:flex;gap:8px;margin-bottom:16px}
  .chapter-tabs button{padding:7px 14px;border-radius:8px;border:1px solid #cfd9e2;background:#fff;cursor:pointer}
  .chapter-tabs button[aria-selected="true"]{background:#0f7661;color:#fff;border-color:#0f7661}
  .player-shell{position:relative;max-width:680px;background:#111b22;border-radius:12px;overflow:hidden;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.12)}
  .player-canvas{height:340px;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:8px;background:linear-gradient(135deg,#18353a,#0e1e26)}
  .vjs-control-bar{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:rgba(0,0,0,.72);font-size:13px}
  .vjs-playback-rate{display:inline-flex;gap:6px;align-items:center}
  .vjs-menu-item{padding:2px 6px;border-radius:4px;background:rgba(255,255,255,.14);cursor:pointer}
  .chapter-practice{max-width:680px;background:#fff;padding:18px;border-radius:12px;border:1px solid #d9e2ea}
  .TiMu{margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid #edf2f7}
  .TiMu label{display:block;margin:4px 0}
  .submit-btn{background:#0f7661;color:#fff;border:0;padding:8px 18px;border-radius:8px;cursor:pointer}
  .modal-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.38);display:flex;align-items:center;justify-content:center;z-index:100}
  .modal-card{width:340px;background:#fff;border-radius:14px;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,.22)}
  .modal-card footer{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}
  .modal-card button{padding:7px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#f8fafc;cursor:pointer}
  .modal-card button.primary{background:#0f7661;color:#fff;border-color:#0f7661}
  @media (max-width: 520px){
    body{grid-template-columns:1fr}
    #coursetree{display:none}
    main.stage{padding:12px}
  }
</style>
<input type="hidden" id="courseId" value="demo-course">
<aside id="coursetree" data-complete="true">
  <h2>计算机基础（本地样例）</h2>
  <div id="cur1" data-chapter-id="ch1" class="posCatalog_select posCatalog_active">
    <span class="posCatalog_name">1.1 课程导论与混合任务</span>
    <input type="hidden" class="jobUnfinishCount" value="2">
  </div>
  <div id="cur2" data-chapter-id="ch2" class="posCatalog_select">
    <span class="posCatalog_name">1.2 章节测验与小结</span>
    <input type="hidden" class="jobUnfinishCount" value="1">
  </div>
</aside>
<main class="stage">
  <div class="chapter-tabs">
    <button role="tab" aria-selected="true" aria-controls="panel-video">视频讲授</button>
    <button role="tab" aria-controls="panel-quiz">章节测验</button>
    <button role="tab" aria-controls="panel-doc">课程讲义</button>
  </div>
  <div id="panel-video">
    <div class="ans-job video-js player-shell" id="demo-video-1">
      <div class="player-canvas">
        <video width="640" height="320" style="opacity:.02;position:absolute"></video>
        <div style="font-size:18px;font-weight:600">本地模拟视频播放器</div>
        <div style="font-size:13px;opacity:.78">1.1 课程导论 · 模拟课程画面</div>
      </div>
      <div class="vjs-control-bar">
        <span>▶ 05:12 / 15:00</span>
        <div class="vjs-playback-rate">
          <button class="vjs-button" style="background:none;border:0;color:#fff">倍速</button>
          <span class="vjs-menu-item"><span class="vjs-menu-item-text">1x</span></span>
          <span class="vjs-menu-item"><span class="vjs-menu-item-text">1.5x</span></span>
          <span class="vjs-menu-item"><span class="vjs-menu-item-text">2x</span></span>
        </div>
      </div>
    </div>
  </div>
  <div id="panel-quiz" hidden>
    <div class="ans-job" id="demo-quiz-1">
      <div class="chapter-practice" data-total="2">
        <div class="TiMu">
          <h3 class="Zy_TItle">【单选题】以下哪个数是偶数？</h3>
          <label><input type="radio" name="q1"> 3</label>
          <label><input type="radio" name="q1"> 4</label>
        </div>
        <div class="TiMu">
          <h3 class="Zy_TItle">【判断题】二进制由 0 和 1 组成。</h3>
          <label><input type="radio" name="q2"> 正确</label>
          <label><input type="radio" name="q2"> 错误</label>
        </div>
        <button class="submit-btn" type="submit">提交</button>
      </div>
    </div>
  </div>
  <div id="panel-doc" hidden><p>本章参考讲义（本地样例文字）。</p></div>
</main>
<script>
  const v = document.querySelector("video");
  let paused = true;
  Object.defineProperties(v, {
    paused: { get: () => paused },
    ended: { value: false },
    duration: { value: 900 },
    currentTime: { value: 312, writable: true },
    readyState: { value: 4 },
  });
  v.play = async () => { paused = false; };
  v.pause = () => { paused = true; };
  document.querySelectorAll(".vjs-menu-item").forEach((item) => {
    item.onclick = () => { v.playbackRate = parseFloat(item.textContent); };
  });
  window.GM = {
    async getValue(_k, fallback) { return fallback; },
    async setValue() {},
    xmlHttpRequest(o) {
      const q = JSON.parse(JSON.parse(o.data).messages[1].content);
      const a = { id: q.id, selected: [q.id === "q1" ? "o2" : "o1"], uncertain: false, explanation: "本地模拟解析" };
      setTimeout(() => o.onload({
        status: 200,
        responseText: JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(a) } }],
          usage: { prompt_tokens: 110, completion_tokens: 42, total_tokens: 152 },
        }),
      }), 30);
      return { abort() {} };
    },
  };
</script>`;

const browser = await webkit.launch();
try {
  async function newPage(width = 1280, height = 800, colorScheme = "light") {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme });
    const page = await ctx.newPage();
    page.on("dialog", (d) => d.accept());
    await page.route("**/*", (r) =>
      r.request().url().startsWith(origin)
        ? r.fulfill({ contentType: "text/html", body: mockCourseHtml })
        : r.abort(),
    );
    await page.goto(origin);
    await page.addScriptTag({ content: script });
    return { ctx, page };
  }

  // 1. Idle (light) with diagnostic snapshot timestamp
  {
    const { ctx, page } = await newPage(1280, 800, "light");
    await page.locator("#fold").click();
    await page.locator("#diag").click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: "docs/screenshots/01-idle-light.png" });
    await ctx.close();
  }

  // 2. Running (light) with progress, speed, scope badges, no overlap on video controls
  {
    const { ctx, page } = await newPage(1280, 800, "light");
    await page.locator("#fold").click();
    await page.locator("summary").first().click();
    await page.locator("#autoSpeed").check();
    await page.locator("summary").first().click();
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "正在播放" }).waitFor();
    await page.waitForTimeout(250);
    await page.screenshot({ path: "docs/screenshots/02-running-light.png" });
    await ctx.close();
  }

  // 3. Waiting for confirmation dialog (panel does NOT obscure center modal)
  {
    const { ctx, page } = await newPage(1280, 800, "light");
    await page.locator("#fold").click();
    await page.evaluate(() => {
      document.querySelector('[aria-controls="panel-video"]').setAttribute("aria-selected", "false");
      document.querySelector('[aria-controls="panel-quiz"]').setAttribute("aria-selected", "true");
      document.getElementById("panel-video").hidden = true;
      document.getElementById("panel-quiz").hidden = false;
      document.getElementById("demo-video-1").classList.add("ans-job-finished");
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div class="modal-backdrop"><div class="modal-card" role="dialog"><h3 style="margin:0 0 8px">提示</h3><p style="margin:0">确认提交本节章节测验？</p><footer><button>取消</button><button class="primary">确定</button></footer></div></div>',
      );
      const host = document.getElementById("lessonflow-host");
      const root = host.shadowRoot;
      root.getElementById("state").textContent = "运行中";
      root.getElementById("state").dataset.tone = "running";
      root.getElementById("pageScope").textContent = "当前页：已完成 0/1";
      root.getElementById("chapterScope").textContent = "整节：页签 2/3 · 已扫 3/3 · 待答测验 1";
      root.getElementById("currentTaskLine").textContent = "当前任务：第 1 项 · 测验 · 页签 2";
      root.getElementById("note").textContent = "已点击提交（发起提交 1/4），等待确认弹窗或平台收卷，请勿重复提交";
      root.getElementById("note").dataset.tone = "warn";
      root.getElementById("cancelled").hidden = false;
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: "docs/screenshots/03-waiting-confirm.png" });
    await ctx.close();
  }

  // 4. Error / Blocked state with explicit reason & inline panel alert banner
  {
    const { ctx, page } = await newPage(1280, 800, "light");
    await page.locator("#fold").click();
    await page.locator("summary").first().click();
    await page.evaluate(() => {
      window.Notification = { permission: "denied" };
    });
    await page.locator("#notify").check();
    await page.locator("summary").first().click();
    await page.evaluate(() => {
      document.querySelector('[aria-controls="panel-quiz"]').setAttribute("aria-disabled", "true");
      document.querySelector('[aria-controls="panel-quiz"]').classList.add("locked");
      document.getElementById("demo-video-1").classList.add("ans-job-finished");
    });
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "页签 2" }).waitFor({ timeout: 6000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: "docs/screenshots/04-error-blocked.png" });
    await ctx.close();
  }

  // 5. Finished summary (full course complete + deduped summary + API token/cost stats)
  {
    const { ctx, page } = await newPage(1280, 800, "light");
    await page.locator("#fold").click();
    await page.evaluate(() => {
      document.getElementById("cur2").remove();
      document.querySelector("#cur1 .jobUnfinishCount").value = "0";
      document.getElementById("demo-video-1").classList.add("ans-job-finished");
      document.querySelector('[aria-controls="panel-video"]').setAttribute("aria-selected", "false");
      document.querySelector('[aria-controls="panel-quiz"]').setAttribute("aria-selected", "true");
      document.getElementById("panel-video").hidden = true;
      document.getElementById("panel-quiz").hidden = false;
      document.querySelector('[aria-controls="panel-doc"]').remove();
      document.querySelector('[aria-controls="panel-video"]').remove();
      document.querySelector(".chapter-tabs").remove();
      document.querySelector("#demo-quiz-1 button[type=submit]").onclick = () => {
        setTimeout(() => document.getElementById("demo-quiz-1").classList.add("ans-job-finished"), 80);
      };
    });
    await page.locator("summary").first().click();
    await page.locator("#key").fill("demo-fake-key-only");
    await page.locator("#mode").selectOption("auto");
    await page.locator("summary").first().click();
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "完成 ·" }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: "docs/screenshots/05-finished-summary.png" });
    await ctx.close();
  }

  // 6. Dark mode + narrow viewport (390x780)
  {
    const { ctx, page } = await newPage(390, 780, "dark");
    await page.locator("#fold").click();
    await page.locator("#diag").click();
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "正在播放" }).waitFor();
    await page.waitForTimeout(250);
    await page.screenshot({ path: "docs/screenshots/06-dark-narrow.png" });
    await ctx.close();
  }

  console.log("Generated 6 local UI screenshots in docs/screenshots/");
} finally {
  await browser.close();
}
