import { webkit } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

mkdirSync("docs/screenshots", { recursive: true });

const script = readFileSync("LessonFlow.user.js", "utf8")
  .replace("mode:'closed'", "mode:'open'")
  .replace('mode: "closed"', 'mode: "open"');

const origin = "https://mooc1.chaoxing.com/mycourse/studentstudy";

const mockCourseHtml = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>章节详情 · LessonFlow 预览</title>
<style>
  *{box-sizing:border-box}
  body{
    margin:0;
    font:14px/1.6 -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;
    background:#f4f6f9;
    color:#2b3642;
    min-height:100vh;
    display:flex;
    flex-direction:column;
  }
  .cx-topbar{
    height:42px;
    background:#3d4d61;
    color:#e6edf5;
    display:flex;
    align-items:center;
    justify-content:center;
    position:relative;
    font-size:13px;
    flex:none;
  }
  .cx-topbar .back{
    position:absolute;
    left:20px;
    color:#cfd9e5;
    font-size:12.5px;
    display:flex;
    align-items:center;
    gap:4px;
  }
  .cx-shell{
    flex:1;
    display:grid;
    grid-template-columns:1fr 312px;
    background:#fff;
    min-height:calc(100vh - 42px);
  }
  main.stage{
    padding:26px 40px 28px 48px;
    background:#fff;
    position:relative;
    min-width:0;
  }
  .left-rail{
    position:fixed;
    left:12px;
    bottom:36px;
    display:flex;
    flex-direction:column;
    gap:8px;
    z-index:5;
  }
  .rail-btn{
    width:26px;
    height:26px;
    border-radius:6px;
    background:#435164;
    opacity:.78;
    display:flex;
    align-items:center;
    justify-content:center;
    color:#fff;
    font-size:11px;
  }
  .skel{
    display:inline-block;
    border-radius:6px;
    background:#dde3ea;
    vertical-align:middle;
  }
  .skel.light{background:#e7ecf2}
  .skel.dark{background:#cdd5df}
  .chapter-heading{
    margin:0 0 14px;
    display:flex;
    align-items:center;
    gap:10px;
  }
  .chapter-tabs{
    display:flex;
    gap:10px;
    margin-bottom:18px;
    flex-wrap:wrap;
  }
  .chapter-tabs button{
    padding:4px 12px;
    border-radius:14px;
    border:0;
    background:#edf2f7;
    color:#546578;
    font-size:12.5px;
    cursor:pointer;
  }
  .chapter-tabs button[aria-selected="true"]{
    background:#3b82f6;
    color:#fff;
    font-weight:500;
  }
  .job-banner{
    display:flex;
    align-items:center;
    gap:10px;
    margin-bottom:12px;
    font-size:12px;
    color:#8a97a6;
  }
  .job-dot{
    width:10px;
    height:10px;
    border-radius:50%;
    background:#f59e0b;
    display:inline-block;
  }
  .job-tag{
    color:#e08e1b;
    font-weight:500;
  }
  .job-cond{
    background:#f2f4f7;
    color:#8592a1;
    padding:2px 10px;
    border-radius:12px;
    font-size:11.5px;
  }
  .player-shell{
    position:relative;
    width:100%;
    max-width:860px;
    background:#0b0d10;
    border-radius:8px;
    overflow:hidden;
    color:#fff;
    box-shadow:0 8px 26px rgba(15,23,42,.12);
    border:1px solid #1e252e;
  }
  .player-canvas{
    aspect-ratio:16 / 9;
    min-height:420px;
    display:flex;
    align-items:center;
    justify-content:center;
    position:relative;
    background:radial-gradient(circle at 50% 48%, #1a1f26 0%, #090b0e 72%);
  }
  .play-center{
    width:82px;
    height:82px;
    border-radius:50%;
    background:rgba(255,255,255,.12);
    border:2px solid rgba(255,255,255,.28);
    display:flex;
    align-items:center;
    justify-content:center;
    box-shadow:0 8px 28px rgba(0,0,0,.45);
  }
  .play-triangle{
    width:0;
    height:0;
    margin-left:7px;
    border-style:solid;
    border-width:17px 0 17px 30px;
    border-color:transparent transparent transparent #ffffff;
  }
  .vjs-control-bar{
    display:flex;
    align-items:center;
    justify-content:space-between;
    gap:14px;
    padding:10px 16px;
    background:rgba(8,10,13,.92);
    border-top:1px solid rgba(255,255,255,.08);
    font-size:12.5px;
    color:#d8e1eb;
    font-variant-numeric:tabular-nums;
  }
  .vjs-progress-wrap{
    flex:1;
    height:4px;
    border-radius:999px;
    background:rgba(255,255,255,.18);
    overflow:hidden;
  }
  .vjs-progress-fill{
    width:14%;
    height:100%;
    background:#3b82f6;
    border-radius:999px;
  }
  .vjs-playback-rate{
    display:inline-flex;
    gap:6px;
    align-items:center;
  }
  .vjs-menu-item{
    padding:2px 7px;
    border-radius:4px;
    background:rgba(255,255,255,.12);
    cursor:pointer;
    font-size:11.5px;
  }
  .note-row{
    max-width:860px;
    display:flex;
    justify-content:flex-end;
    padding-top:12px;
    color:#4a86e8;
    font-size:12.5px;
  }
  .quiz-card{
    max-width:860px;
    background:#fff;
    border:1px solid #e6ebf1;
    border-radius:10px;
    overflow:hidden;
  }
  .quiz-card-hd{
    display:flex;
    align-items:center;
    justify-content:space-between;
    padding:10px 16px;
    background:#f7f9fc;
    border-bottom:1px solid #eaeff5;
    font-size:13px;
    color:#475569;
  }
  .quiz-status-pill{
    color:#e08e1b;
    font-size:12px;
    font-weight:500;
  }
  .chapter-practice{
    padding:20px 24px;
    background:#fff;
  }
  .quiz-meta{
    margin-bottom:18px;
    padding-bottom:14px;
    border-bottom:1px solid #f0f3f7;
  }
  .quiz-meta-sub{
    font-size:12px;
    color:#8a97a6;
    margin-top:6px;
  }
  .TiMu{
    margin-bottom:20px;
    padding-bottom:14px;
    border-bottom:1px solid #f1f5f9;
  }
  .TiMu:last-of-type{border-bottom:0;margin-bottom:10px}
  .Zy_TItle{
    margin:0 0 12px;
    font-size:14px;
    font-weight:500;
    display:flex;
    align-items:center;
    gap:8px;
    flex-wrap:wrap;
  }
  .q-tag{color:#7c8a99;font-size:13px;font-weight:500}
  .sr-q{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .opt-row{
    display:flex;
    align-items:center;
    gap:10px;
    margin:9px 0;
    cursor:pointer;
  }
  .opt-row input{position:absolute;width:16px;height:16px;opacity:.01;margin:0;cursor:pointer}
  .opt-badge{
    width:24px;
    height:24px;
    border-radius:50%;
    border:1px solid #cfd8e3;
    display:inline-flex;
    align-items:center;
    justify-content:center;
    font-size:12px;
    color:#64748b;
    flex:none;
    background:#fff;
  }
  .opt-row input:checked + .opt-badge{
    background:#3b82f6;
    border-color:#3b82f6;
    color:#fff;
    font-weight:600;
  }
  .submit-row{
    display:flex;
    justify-content:center;
    gap:14px;
    padding-top:12px;
  }
  .btn-save{
    background:#fff;
    color:#4a86e8;
    border:1px solid #b5cdf8;
    padding:7px 22px;
    border-radius:18px;
    font-size:13px;
  }
  .submit-btn{
    background:linear-gradient(90deg,#4d8df7,#5b73f5);
    color:#fff;
    border:0;
    padding:7px 28px;
    border-radius:18px;
    font-size:13px;
    cursor:pointer;
  }
  #coursetree{
    background:#fcfdff;
    border-left:1px solid #e6ebf1;
    padding:14px 16px;
    overflow:hidden;
  }
  .cat-tabs{
    display:flex;
    gap:20px;
    border-bottom:1px solid #eaedf2;
    padding-bottom:8px;
    margin-bottom:10px;
    font-size:13.5px;
    color:#64748b;
  }
  .cat-tabs .active{
    color:#3b82f6;
    font-weight:600;
    position:relative;
  }
  .cat-tabs .active::after{
    content:"";
    position:absolute;
    left:0;
    right:0;
    bottom:-9px;
    height:2px;
    background:#3b82f6;
  }
  .cat-search{
    height:30px;
    border-radius:15px;
    border:1px solid #e2e8f0;
    background:#fff;
    margin-bottom:12px;
    padding:0 12px;
    display:flex;
    align-items:center;
    color:#9aa6b4;
    font-size:12px;
  }
  .cat-group{
    margin:10px 0 6px;
    display:flex;
    align-items:center;
    gap:8px;
  }
  .cat-item,
  .posCatalog_select{
    display:flex;
    align-items:center;
    justify-content:space-between;
    width:100%;
    padding:8px 10px;
    margin:4px 0;
    border-radius:8px;
    background:transparent;
    cursor:pointer;
  }
  .posCatalog_active{
    background:#e8f1ff;
  }
  .cat-check{
    width:16px;
    height:16px;
    border-radius:50%;
    color:#34c789;
    font-size:12px;
    font-weight:700;
    display:inline-flex;
    align-items:center;
    justify-content:center;
    flex:none;
  }
  .cat-badge{
    width:18px;
    height:18px;
    border-radius:50%;
    background:#f8b146;
    color:#fff;
    font-size:11px;
    font-weight:600;
    display:inline-flex;
    align-items:center;
    justify-content:center;
    flex:none;
  }
  .modal-backdrop{
    position:fixed;
    inset:0;
    background:rgba(15,23,42,.34);
    display:flex;
    align-items:center;
    justify-content:center;
    z-index:100;
  }
  .modal-card{
    width:350px;
    background:#fff;
    border-radius:12px;
    padding:20px 22px;
    box-shadow:0 20px 50px rgba(0,0,0,.22);
  }
  .modal-card footer{
    display:flex;
    justify-content:flex-end;
    gap:10px;
    margin-top:18px;
  }
  .modal-card button{
    padding:6px 18px;
    border-radius:16px;
    border:1px solid #cbd5e1;
    background:#fff;
    color:#475569;
    font-size:13px;
    cursor:pointer;
  }
  .modal-card button.primary{
    background:#4d8df7;
    color:#fff;
    border-color:#4d8df7;
  }
  @media (max-width: 520px){
    .cx-shell{grid-template-columns:1fr}
    #coursetree,.left-rail{display:none}
    main.stage{padding:14px}
    .player-canvas{min-height:210px}
  }
</style>
<input type="hidden" id="courseId" value="demo-course">
<div class="cx-topbar">
  <span class="back">↩ 返回课程</span>
  <span>章节详情</span>
</div>
<div class="cx-shell">
  <main class="stage">
    <div class="left-rail">
      <div class="rail-btn">●</div>
      <div class="rail-btn">⊞</div>
      <div class="rail-btn">▤</div>
    </div>
    <div class="chapter-heading">
      <span class="skel dark" style="width:270px;height:18px"></span>
    </div>
    <div class="chapter-tabs">
      <button role="tab" aria-selected="true" aria-controls="panel-video">1 视频讲授</button>
      <button role="tab" aria-controls="panel-quiz">2 章节测验</button>
      <button role="tab" aria-controls="panel-doc">3 课件</button>
      <button role="tab" aria-controls="panel-ext">4 拓展</button>
    </div>
    <div class="job-banner">
      <span class="job-dot"></span>
      <span class="job-tag">任务点</span>
      <span class="job-cond">完成条件 观看时长需 ≥ 总时长的 90%（未完成任务点前，当前视频不可拖拽）</span>
    </div>
    <div id="panel-video">
      <div class="ans-job video-js player-shell" id="demo-video-1">
        <div class="player-canvas">
          <video width="640" height="360" style="opacity:.01;position:absolute"></video>
          <div class="play-center" aria-label="播放"><div class="play-triangle"></div></div>
        </div>
        <div class="vjs-control-bar">
          <span>▶ 02:22 / 17:19</span>
          <div class="vjs-progress-wrap"><div class="vjs-progress-fill"></div></div>
          <div class="vjs-playback-rate">
            <button class="vjs-button" style="background:none;border:0;color:#cbd5e1">倍速</button>
            <span class="vjs-menu-item"><span class="vjs-menu-item-text">1x</span></span>
            <span class="vjs-menu-item"><span class="vjs-menu-item-text">1.5x</span></span>
            <span class="vjs-menu-item"><span class="vjs-menu-item-text">2x</span></span>
          </div>
        </div>
      </div>
      <div class="note-row">✎ 写笔记</div>
    </div>
    <div id="panel-quiz" hidden>
      <div class="ans-job quiz-card" id="demo-quiz-1">
        <div class="quiz-card-hd">
          <span>章节测验</span>
          <span class="quiz-status-pill">● 待完成</span>
        </div>
        <div class="chapter-practice" data-total="2">
          <div class="quiz-meta">
            <div><span class="skel dark" style="width:140px;height:14px"></span></div>
            <div class="quiz-meta-sub">题量: 2 &nbsp;&nbsp; 满分: 100.0</div>
          </div>
          <div class="TiMu">
            <h3 class="Zy_TItle">
              <span class="q-tag">1 【单选题】</span>
              <span class="skel" style="width:320px;height:14px"></span>
              <span class="sr-q">【单选题】以下哪个数是偶数？</span>
            </h3>
            <label class="opt-row"><input type="radio" name="q1"><span class="opt-badge">A</span><span class="skel light" style="width:145px;height:12px"></span><span class="sr-q">3</span></label>
            <label class="opt-row"><input type="radio" name="q1"><span class="opt-badge">B</span><span class="skel light" style="width:185px;height:12px"></span><span class="sr-q">4</span></label>
            <label class="opt-row"><input type="radio" name="q1"><span class="opt-badge">C</span><span class="skel light" style="width:160px;height:12px"></span><span class="sr-q">5</span></label>
            <label class="opt-row"><input type="radio" name="q1"><span class="opt-badge">D</span><span class="skel light" style="width:130px;height:12px"></span><span class="sr-q">7</span></label>
          </div>
          <div class="TiMu">
            <h3 class="Zy_TItle">
              <span class="q-tag">2 【判断题】</span>
              <span class="skel" style="width:280px;height:14px"></span>
              <span class="sr-q">【判断题】二进制由 0 和 1 组成。</span>
            </h3>
            <label class="opt-row"><input type="radio" name="q2"><span class="opt-badge">A</span><span class="skel light" style="width:90px;height:12px"></span><span class="sr-q">错误</span></label>
            <label class="opt-row"><input type="radio" name="q2"><span class="opt-badge">B</span><span class="skel light" style="width:110px;height:12px"></span><span class="sr-q">正确</span></label>
          </div>
          <div class="submit-row">
            <button class="btn-save" type="button">暂时保存</button>
            <button class="submit-btn" type="submit">提交</button>
          </div>
        </div>
      </div>
    </div>
    <div id="panel-doc" hidden><p><span class="skel" style="width:260px;height:14px"></span></p></div>
    <div id="panel-ext" hidden><p><span class="skel" style="width:220px;height:14px"></span></p></div>
  </main>
  <aside id="coursetree" data-complete="true">
    <div class="cat-tabs"><span class="active">目录</span><span>讨论</span></div>
    <div class="cat-search">搜索</div>
    <div class="cat-group"><span class="skel dark" style="width:155px;height:13px"></span></div>
    <div class="cat-item"><span class="skel light" style="width:185px;height:12px"></span><span class="cat-check">✓</span></div>
    <div class="cat-item"><span class="skel light" style="width:165px;height:12px"></span><span class="cat-check">✓</span></div>
    <div class="cat-group"><span class="skel dark" style="width:175px;height:13px"></span></div>
    <div class="cat-item"><span class="skel light" style="width:195px;height:12px"></span><span class="cat-check">✓</span></div>
    <div id="cur1" data-chapter-id="ch1" class="posCatalog_select posCatalog_active">
      <span class="posCatalog_name" style="display:inline-flex;align-items:center"><span class="skel dark" style="width:190px;height:12px"></span><span class="sr-q">课程章节</span></span>
      <span class="cat-badge">2</span>
      <input type="hidden" class="jobUnfinishCount" value="2">
    </div>
    <div id="cur2" data-chapter-id="ch2" class="posCatalog_select">
      <span class="posCatalog_name" style="display:inline-flex;align-items:center"><span class="skel light" style="width:160px;height:12px"></span><span class="sr-q">章节测验</span></span>
      <span class="cat-badge">1</span>
      <input type="hidden" class="jobUnfinishCount" value="1">
    </div>
    <div class="cat-group"><span class="skel dark" style="width:140px;height:13px"></span></div>
    <div class="cat-item"><span class="skel light" style="width:180px;height:12px"></span><span class="cat-badge">2</span></div>
    <div class="cat-item"><span class="skel light" style="width:170px;height:12px"></span><span class="cat-badge">2</span></div>
    <div class="cat-item"><span class="skel light" style="width:150px;height:12px"></span><span class="cat-badge">1</span></div>
    <div class="cat-group"><span class="skel dark" style="width:165px;height:13px"></span></div>
    <div class="cat-item"><span class="skel light" style="width:185px;height:12px"></span><span class="cat-badge">2</span></div>
    <div class="cat-item"><span class="skel light" style="width:160px;height:12px"></span><span class="cat-badge">2</span></div>
    <div class="cat-item"><span class="skel light" style="width:145px;height:12px"></span><span class="cat-badge">1</span></div>
    <div class="cat-group"><span class="skel dark" style="width:150px;height:13px"></span></div>
    <div class="cat-item"><span class="skel light" style="width:175px;height:12px"></span><span class="cat-badge">2</span></div>
    <div class="cat-item"><span class="skel light" style="width:155px;height:12px"></span><span class="cat-badge">1</span></div>
  </aside>
</div>
<script>
  const v = document.querySelector("video");
  let paused = true;
  Object.defineProperties(v, {
    paused: { get: () => paused },
    ended: { value: false },
    duration: { value: 1039 },
    currentTime: { value: 142, writable: true },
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
      const a = { id: q.id, selected: [q.id === "q1" ? "o2" : "o2"], uncertain: false, explanation: "本地模拟解析" };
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

function redactPanelTitleScript(dark = false) {
  return (isDark) => {
    const host = document.getElementById("lessonflow-host");
    const root = host?.shadowRoot;
    const t = root?.getElementById("title");
    if (t) {
      const bg = isDark ? "#334643" : "#dce3ea";
      t.innerHTML = `<span style="display:inline-block;width:78%;height:14px;border-radius:5px;background:${bg};vertical-align:middle"></span>`;
    }
  };
}

const browser = await webkit.launch();
try {
  async function newPage(width = 1360, height = 840, colorScheme = "light") {
    const ctx = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
      colorScheme,
    });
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

  // 1. Idle (light): real Chaoxing video layout (black player + play triangle + skeleton catalog) with v1.0.9 panel & 2x2 quick toggles
  {
    const { ctx, page } = await newPage(1360, 840, "light");
    await page.locator("#fold").click();
    await page.locator("#diag").click();
    await page.evaluate(() => {
      const r = document.getElementById("lessonflow-host").shadowRoot;
      r.getElementById("quickAi").dataset.on = "true";
      r.getElementById("quickVision").dataset.on = "true";
      r.getElementById("quickSpeed").dataset.on = "false";
      r.getElementById("quickAdvance").dataset.on = "true";
    });
    await page.evaluate(redactPanelTitleScript(), false);
    await page.waitForTimeout(180);
    await page.screenshot({ path: "docs/screenshots/01-idle-light.png" });
    await ctx.close();
  }

  // 2. Running (light): video playback running with progress, PiP, 3-col actions & 2x2 lit pills
  {
    const { ctx, page } = await newPage(1360, 840, "light");
    await page.locator("#fold").click();
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "正在播放" }).waitFor();
    await page.evaluate(() => {
      const r = document.getElementById("lessonflow-host").shadowRoot;
      r.getElementById("quickAi").dataset.on = "true";
      r.getElementById("quickVision").dataset.on = "true";
      r.getElementById("quickSpeed").dataset.on = "false";
      r.getElementById("quickAdvance").dataset.on = "true";
    });
    await page.evaluate(redactPanelTitleScript(), false);
    await page.waitForTimeout(220);
    await page.screenshot({ path: "docs/screenshots/02-running-light.png" });
    await ctx.close();
  }

  // 3. Quiz waiting for confirmation dialog (real Chaoxing quiz card with skeleton questions + modal, non-occluded)
  {
    const { ctx, page } = await newPage(1360, 840, "light");
    await page.locator("#fold").click();
    await page.evaluate(() => {
      document.querySelector('[aria-controls="panel-video"]').setAttribute("aria-selected", "false");
      document.querySelector('[aria-controls="panel-quiz"]').setAttribute("aria-selected", "true");
      document.getElementById("panel-video").hidden = true;
      document.getElementById("panel-quiz").hidden = false;
      document.querySelector(".job-cond").style.display = "none";
      document.getElementById("demo-video-1").classList.add("ans-job-finished");
      document.querySelectorAll('#panel-quiz input[name="q1"]')[1].checked = true;
      document.querySelectorAll('#panel-quiz input[name="q2"]')[1].checked = true;
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div class="modal-backdrop"><div class="modal-card" role="dialog"><h3 style="margin:0 0 8px;font-size:15px">提示</h3><p style="margin:0;color:#475569">确认提交本节章节测验？</p><footer><button>取消</button><button class="primary">确定</button></footer></div></div>',
      );
      const r = document.getElementById("lessonflow-host").shadowRoot;
      r.getElementById("state").textContent = "运行中";
      r.getElementById("state").dataset.tone = "running";
      r.getElementById("pause").hidden = false;
      r.getElementById("go").hidden = true;
      r.getElementById("pageScope").textContent = "当前页：已完成 0/1";
      r.getElementById("chapterScope").textContent = "整节：页签 2/4 · 已扫 4/4 · 待答测验 1";
      r.getElementById("currentTaskLine").textContent = "当前任务：第 1 项 · 测验 · 页签 2";
      r.getElementById("note").textContent = "已点击提交（发起提交 1/4），等待确认弹窗或平台收卷，请勿重复提交";
      r.getElementById("note").dataset.tone = "warn";
      r.getElementById("cancelled").hidden = false;
      r.getElementById("quickAi").dataset.on = "true";
      r.getElementById("quickVision").dataset.on = "true";
      r.getElementById("quickAdvance").dataset.on = "true";
    });
    await page.evaluate(redactPanelTitleScript(), false);
    await page.waitForTimeout(180);
    await page.screenshot({ path: "docs/screenshots/03-waiting-confirm.png" });
    await ctx.close();
  }

  // 4. Quiz paused / blocked state (matches real Chaoxing quiz paused view with prominent 继续 + 重试本页)
  {
    const { ctx, page } = await newPage(1360, 840, "light");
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
    await page.evaluate(() => {
      document.getElementById("panel-video").hidden = true;
      document.getElementById("panel-quiz").hidden = false;
      document.querySelector(".job-cond").style.display = "none";
      const r = document.getElementById("lessonflow-host").shadowRoot;
      r.getElementById("quickAi").dataset.on = "true";
      r.getElementById("quickVision").dataset.on = "true";
      r.getElementById("quickAdvance").dataset.on = "true";
    });
    await page.evaluate(redactPanelTitleScript(), false);
    await page.waitForTimeout(180);
    await page.screenshot({ path: "docs/screenshots/04-error-blocked.png" });
    await ctx.close();
  }

  // 5. Finished summary (quiz submitted & full course complete + summary open)
  {
    const { ctx, page } = await newPage(1360, 840, "light");
    await page.locator("#fold").click();
    await page.evaluate(() => {
      document.getElementById("cur2").remove();
      document.querySelector("#cur1 .jobUnfinishCount").value = "0";
      document.getElementById("demo-video-1").classList.add("ans-job-finished");
      document.querySelector('[aria-controls="panel-video"]').setAttribute("aria-selected", "false");
      document.querySelector('[aria-controls="panel-quiz"]').setAttribute("aria-selected", "true");
      document.getElementById("panel-video").hidden = true;
      document.getElementById("panel-quiz").hidden = false;
      document.querySelector(".job-cond").style.display = "none";
      document.querySelector(".chapter-tabs").remove();
      document.querySelector("#demo-quiz-1 button[type=submit]").onclick = () => {
        setTimeout(() => document.getElementById("demo-quiz-1").classList.add("ans-job-finished"), 80);
      };
    });
    await page.locator("summary").first().click();
    await page.locator("#key").fill("sk-demo-fake-key-111122223333");
    await page.locator("#mode").selectOption("auto");
    await page.locator("summary").first().click();
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "完成 ·" }).waitFor({ timeout: 8000 });
    await page.evaluate(redactPanelTitleScript(), false);
    await page.waitForTimeout(180);
    await page.screenshot({ path: "docs/screenshots/05-finished-summary.png" });
    await ctx.close();
  }

  // 6. Dark mode + narrow viewport (390x780)
  {
    const { ctx, page } = await newPage(390, 780, "dark");
    await page.locator("#fold").click();
    await page.locator("#go").click();
    await page.locator("#note").filter({ hasText: "正在播放" }).waitFor();
    await page.evaluate(() => {
      const r = document.getElementById("lessonflow-host").shadowRoot;
      r.getElementById("quickAi").dataset.on = "true";
      r.getElementById("quickVision").dataset.on = "true";
      r.getElementById("quickSpeed").dataset.on = "true";
      r.getElementById("quickAdvance").dataset.on = "true";
    });
    await page.evaluate(redactPanelTitleScript(), true);
    await page.waitForTimeout(220);
    await page.screenshot({ path: "docs/screenshots/06-dark-narrow.png" });
    await ctx.close();
  }

  console.log("Generated 6 redacted v1.0.9 UI screenshots in docs/screenshots/");
} finally {
  await browser.close();
}
