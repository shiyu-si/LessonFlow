import { webkit } from "playwright";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import assert from "node:assert/strict";
const browser = await webkit.launch();
const html = readFileSync("tests/course.html", "utf8");
const script = readFileSync("LessonFlow.user.js", "utf8")
  .replace("mode:'closed'", "mode:'open'")
  .replace('mode: "closed"', 'mode: "open"');
const origin = "https://mooc1.chaoxing.com/mycourse/studentstudy";
let p,
  errors = [];
async function open(query = "quiz") {
  await p?.context().close();
  p = await (await browser.newContext()).newPage();
  p.setDefaultTimeout(4500);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => d.accept());
  await p.route("**/*", (r) =>
    r.request().url().startsWith(origin)
      ? r.fulfill({ contentType: "text/html", body: html })
      : r.abort(),
  );
  await p.goto(origin + "?" + query);
  await inject();
}
async function inject() {
  await p.addScriptTag({ content: script });
  if ((await p.locator("#fold").textContent()) === "展开")
    await p.locator("#fold").click();
}
const ev = (f) => p.evaluate(f);
const click = (id) => p.locator("#" + id).click();
const wait = (msg, timeout = 4500) =>
  p.locator("#note").filter({ hasText: msg }).waitFor({ timeout });
const start = async (mode = "manual") => {
  if (mode !== "manual") {
    await p.locator("summary").first().click();
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption(mode);
  }
  await click("go");
};
const test = async (name, f) => {
  if (
    process.env.LESSONFLOW_FILTER &&
    !name.includes(process.env.LESSONFLOW_FILTER)
  )
    return;
  const n = errors.length;
  try {
    await f();
    assert.deepEqual(errors.slice(n), []);
    console.log("PASS", name);
  } catch (e) {
    process.exitCode = 1;
    console.error(
      "FAIL",
      name,
      e.message.slice(0, 320),
      errors.slice(n),
      await p
        .locator("#note")
        .textContent()
        .catch(() => ""),
      await ev(() => trace).catch(() => ""),
    );
  }
};
// Sanitized reconstruction of the Safari studentstudy card, no live IDs or text.
async function card() {
  await open();
  await ev(() => {
    document.querySelector("#coursetree").innerHTML =
      '<div id="cur101" class="posCatalog_select posCatalog_active"><span>第一节</span><input type=hidden class=jobUnfinishCount value=1></div><div id="cur102" class="posCatalog_select"><span class=posCatalog_name onclick="record(\'link\')">第二节</span></div>';
    area.innerHTML = "<iframe></iframe>";
    const d = area.firstChild.contentDocument;
    d.body.innerHTML =
      '<div class="ans-attach-ct videoContainer"><div class="ans-job-icon ans-job-video ans-job-icon-clear" aria-label="任务点未完成">任务</div><iframe class="ans-attach-online ans-insertvideo-online" jobid="local-123"></iframe></div><iframe class="ans-ballchart-module"></iframe>';
    const player = d.querySelector("iframe").contentDocument;
    player.body.innerHTML = "<video class=vjs-tech></video>";
    const v = player.querySelector("video");
    Object.defineProperties(v, {
      paused: { get: () => !trace.length },
      readyState: { value: 4 },
    });
    v.play = async () => record("play");
  });
}

async function speedPage(query = "hold") {
  await open(query);
  await ev(() => {
    window.speeds = [];
    window.menu = (el, rates) => {
      el.classList.add("video-js");
      const group = document.createElement("div");
      group.className = "vjs-playback-rate";
      group.innerHTML =
        '<button class="vjs-playback-rate vjs-button">倍速</button>';
      for (const n of rates) {
        const item = document.createElement("div");
        item.className = "vjs-menu-item";
        item.innerHTML = '<span class="vjs-menu-item-text">' + n + "x</span>";
        item.onclick = () => {
          speeds.push(n);
          el.querySelector("video").playbackRate = n;
        };
        group.append(item);
      }
      el.append(group);
      return group;
    };
  });
  await p.locator("summary").first().click();
}
const speedOn = () => p.locator("#autoSpeed").check();
const expectInfo = async (id, text) =>
  p
    .locator("#" + id)
    .filter({ hasText: text })
    .waitFor();
try {
  await test("Reference: native WebKit WAV with independent audio speed", async () => {
    await open();
    const data = Buffer.alloc(8044, 128);
    data.write("RIFF");
    data.writeUInt32LE(8036, 4);
    data.write("WAVEfmt ", 8);
    data.writeUInt32LE(16, 16);
    data.writeUInt16LE(1, 20);
    data.writeUInt16LE(1, 22);
    data.writeUInt32LE(8000, 24);
    data.writeUInt32LE(8000, 28);
    data.writeUInt16LE(1, 32);
    data.writeUInt16LE(8, 34);
    data.write("data", 36);
    data.writeUInt32LE(8000, 40);
    await p.evaluate(
      (src) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          "<div class=ans-job id=clip><audio controls muted></audio></div>";
        const a = area.querySelector("audio");
        a.onended = () => {
          record(a.playbackRate);
          area.firstChild.classList.add("ans-job-finished");
        };
        a.src = src;
      },
      "data:audio/wav;base64," + data.toString("base64"),
    );
    await p.locator("summary").first().click();
    await p.locator("#audioSpeed").check();
    await p.locator("#audioRate").selectOption("0.75");
    await start();
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), [0.75]);
  });
  await test("Reference: resume a saved task in another tab", async () => {
    await tabs();
    await ev(() => {
      sessionStorage.setItem(
        "lessonflow.run",
        JSON.stringify({
          course: "c1",
          chapter: "a",
          tabCount: 3,
          tab: 2,
          seenTabs: [0, 1],
          task: "sound",
          chapters: 1,
          phase: "paused",
          updated: Date.now(),
        }),
      );
    });
    // Recreate the script after reload, then restore the simulated tabs.
    await p.reload();
    await ev(() => {
      area.innerHTML =
        "<div class=chapter-tabs><button role=tab aria-selected=true aria-controls=one>视频</button><button role=tab aria-controls=two>课件</button><button role=tab aria-controls=three>音频</button></div><div id=one>" +
        job("movie") +
        "</div><div id=two hidden>参考文字</div><div id=three hidden><div class=ans-job id=sound><audio controls></audio></div></div>";
      const buttons = area.querySelectorAll("button");
      buttons[2].onclick = () => {
        record("restored");
        buttons[0].setAttribute("aria-selected", "false");
        buttons[2].setAttribute("aria-selected", "true");
        document.getElementById("one").hidden = true;
        document.getElementById("three").hidden = false;
      };
      bind(area.querySelector("audio"));
    });
    await inject();
    await click("go");
    await p.waitForFunction(() => trace.includes("sound"));
    assert.deepEqual(await ev(() => trace.slice(0, 2)), ["restored", "sound"]);
  });
  await test("Queue: audio, completed item, two videos, audio", async () => {
    await open("delay=100");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class=ans-job id=a1><audio controls></audio></div><div class="ans-job ans-job-finished" id=skip><video></video></div>' +
        job("m1") +
        job("m2") +
        "<div class=ans-job id=a2><audio controls></audio></div>";
      area.querySelectorAll("audio,video").forEach(bind);
    });
    await click("diag");
    assert.match(await p.locator("#info").textContent(), /音频 2/);
    assert.deepEqual(await ev(() => trace), []);
    await start();
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), [
      "a1",
      "donea1",
      "m1",
      "donem1",
      "m2",
      "donem2",
      "a2",
      "donea2",
    ]);
  });
  await test("Queue: native audio inside task iframe, no PiP", async () => {
    await card();
    await ev(() => {
      const d = area.firstChild.contentDocument;
      d.querySelector(".ans-job-icon").className = "ans-job-icon ans-job-audio";
      const frame = d.querySelector("iframe");
      frame.className = "ans-insertaudio-online";
      const inner = frame.contentDocument;
      inner.body.innerHTML = "<audio></audio>";
      const audio = inner.querySelector("audio");
      Object.defineProperties(audio, {
        paused: { get: () => !trace.length },
        readyState: { value: 4 },
      });
      audio.play = async () => record("audio");
    });
    await start();
    await wait("正在播放");
    assert.match(await p.locator("#time").textContent(), /音频 1\/1/);
    assert.deepEqual(await ev(() => trace), ["audio"]);
  });
  await test("Queue: Reading audio and PPT cards with duplicate wrapper IDs", async () => {
    await open();
    await ev(() => {
      area.innerHTML = [1, 2].map(i =>
        '<div class="ans-attach-ct"><div class="ans-job-icon" aria-label="任务点未完成">任务</div>' +
        '<iframe class="ans-attach-online ans-insertaudio" module="insertaudio" jobid="a' + i + '"></iframe></div>' +
        '<div id="shared" class="ans-attach-ct ans-job-finished"><span class="ans-job-icon">任务点已完成</span>' +
        '<iframe class="ans-attach-online insertdoc-online-ppt" jobid="d' + i + '"></iframe></div>'
      ).join("");
      area.querySelectorAll(".ans-insertaudio").forEach((f, i) => {
        const d = f.contentDocument;
        d.body.innerHTML = '<div class="vjs-audio"><audio class="vjs-tech" src="data:audio/mp3;base64,AA==" preload="none"></audio></div><div class="audio1_html5"><audio id="audio1_html5_api"></audio></div>';
        const a = d.querySelector("audio");
        Object.defineProperties(a, {
          paused: { get: () => !trace.includes("play" + i) },
          readyState: { value: 4 },
        });
        a.play = async () => record("play" + i);
      });
    });
    await click("diag");
    const info = () => p.locator("#info").textContent();
    assert.match(await info(), /任务 4 · 视频 0 · 音频 2 · 文档 2/);
    assert.match(await info(), /已完成 2 · 待播放 2/);
    await ev(() => area.querySelectorAll(".insertdoc-online-ppt")[1].setAttribute("jobid", "d1"));
    await click("diag");
    assert.match(await info(), /任务标识重复/);
    await ev(() => {
      area.querySelectorAll(".insertdoc-online-ppt")[1].setAttribute("jobid", "d2");
      area.querySelector("iframe").contentDocument.querySelector("#audio1_html5_api").src = "data:audio/mp3;base64,AA==";
    });
    await click("diag");
    assert.match(await info(), /有未识别的必做任务/);
    await ev(() => {
      const spare = area.querySelector("iframe").contentDocument.querySelector("#audio1_html5_api");
      const empty = spare.ownerDocument.createElement("audio");
      empty.id = spare.id;
      spare.replaceWith(empty);
    });
    await start();
    await wait("正在播放");
    assert.deepEqual(await ev(() => trace), ["play0"]);
  });
  await test("Queue: avoid concurrent playback", async () => {
    await open("hold");
    await ev(() => document.querySelectorAll("video")[1].play());
    await start();
    await wait("其他媒体");
    assert.deepEqual(await ev(() => trace), ["v2"]);
  });
  async function docs() {
    await open("delay=100");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        [1, 2]
          .map(
            (i) =>
              '<div class="ans-attach-ct"><span class="ans-job-icon ans-job-document" aria-label="任务点未完成">doc</span><iframe jobid="pdf' +
              i +
              '"></iframe></div>',
          )
          .join("") + job("end");
      bind(area.querySelector("video"));
      area.querySelectorAll("iframe").forEach((frame, i) => {
        const d = frame.contentDocument;
        d.body.innerHTML =
          '<div id=viewerContainer style="height:100px;overflow:auto"><div style="height:125px">PDF</div></div>';
        const box = d.querySelector("div");
        box.onscroll = () => {
          if (box.scrollTop < box.scrollHeight - 100) return;
          if (!i && box.scrollHeight === 30125) {
            box.firstChild.style.height = "31155px";
            record("lazy");
            return;
          }
          record("pdf" + i);
          frame.previousElementSibling.setAttribute(
            "aria-label",
            "任务点已完成",
          );
        };
      });
    });
  }
  await test("Queue: document defaults migrate and explicit choices survive reload", async () => {
    await open();
    const prefs = { readDocs: false, readSpeed: "40", autoTabs: false };
    await p.exposeFunction("readPrefs", (k, fallback) => k === "preferences" ? prefs : fallback);
    await p.exposeFunction("writePrefs", (k, v) => {
      if (k === "preferences") Object.assign(prefs, v);
    });
    const reloadPrefs = async () => {
      await p.reload();
      await ev(() => Object.assign(GM, { getValue: readPrefs, setValue: writePrefs }));
      await inject();
      await p.locator("summary").first().click();
      await p.waitForFunction(() => !document.querySelector("#lessonflow-host").shadowRoot.querySelector("#autoTabs").checked);
    };
    await reloadPrefs();
    assert.ok(await p.locator("#readDocs").isChecked());
    assert.equal(await p.locator("#readSpeed").inputValue(), "bottom");
    await p.locator("#readSpeed").selectOption("40");
    await p.locator("#readDocs").uncheck();
    await reloadPrefs();
    assert.equal(await p.locator("#readDocs").isChecked(), false);
    assert.equal(await p.locator("#readSpeed").inputValue(), "40");
  });
  await test("Idle: three blocked cases defer once and keep a review list", async () => {
    for (const kind of ["unknown", "frame", "pending"]) {
      await open();
      await p.evaluate(kind => {
        window.shift = 0;
        const clock = Date.now;
        Date.now = () => clock() + shift;
        if (kind === "pending") {
          area.innerHTML = '<div class="ans-job ans-job-finished">done</div>';
          document.querySelector(".posCatalog_active").insertAdjacentHTML("beforeend",
            '<input type=hidden class=jobUnfinishCount value=1>');
        } else area.innerHTML = kind === "frame"
          ? '<iframe sandbox="" srcdoc="blocked"></iframe>' : '<div class="ans-job">unknown</div>';
      }, kind);
      await start();
      await wait("无人处理");
      await ev(() => { shift = 55000; });
      await p.waitForTimeout(650);
      assert.deepEqual(await ev(() => trace), []);
      if (kind === "unknown") {
        await p.locator("article").click();
        await ev(() => { shift = 62000; });
        await p.waitForTimeout(650);
        assert.deepEqual(await ev(() => trace), []);
      }
      await ev(() => { shift = 130000; });
      await wait("完成 ·", 6500);
      assert.deepEqual(await ev(() => trace), ["next", "v3", "donev3"]);
      assert.match(await p.locator("#summary").textContent(), /第 1 节暂跳/);
      assert.doesNotMatch(await p.locator("#note").textContent(), /全课已完成/);
    }
  });
  await test("Idle: pause, recovery and submit lock prevent skipping", async () => {
    for (const action of ["pause","recover","lock"]) {
      await open("hold");
      await ev(() => {
        area.innerHTML = '<div class="ans-job">unknown</div>';
        window.shift = 0;
        const clock = Date.now;
        Date.now = () => clock() + shift;
      });
      await start();
      await wait("无人处理");
      if (action === "pause") await click("pause");
      if (action === "recover") await ev(() => {
        area.innerHTML = job("v1");
        bind(area.querySelector("video"));
      });
      if (action === "lock") await ev(() => sessionStorage.setItem("lessonflow.pending", "locked"));
      await ev(() => { shift = 70000; });
      await p.waitForTimeout(1000);
      assert.deepEqual(await ev(() => trace), action === "recover" ? ["v1"] : []);
    }
  });
  await test("Queue: static guide and unrecognized completed task markers", async () => {
    await open();
    await p.route("**/mooc-ans/knowledge/cards?*", r => r.fulfill({
      contentType: "text/html", body: '<div class="ans-cc"><p>单元学习指南</p></div><audio hidden></audio>',
    }));
    await ev(() => {
      area.innerHTML = '<iframe src="/mooc-ans/knowledge/cards?knowledgeid=a&courseid=c1"></iframe>';
    });
    await p.waitForFunction(() => area.querySelector("iframe").contentDocument?.querySelector(".ans-cc"));
    const check = async () => {
      await click("diag");
      return p.locator("#info").textContent();
    };
    assert.match(await check(), /已识别章节/);
    await ev(() => {
      window.guide = area.querySelector("iframe").contentDocument.querySelector(".ans-cc");
      guide.innerHTML += '<div class="ans-attach-ct"><span class="ans-job-icon" aria-label="任务点未完成">任务</span></div>';
    });
    assert.match(await check(), /未识别的必做任务/);
    await ev(() => {
      guide.querySelector("span").setAttribute("aria-label","任务点已完成");
      document.querySelector("[data-chapter-id=a]").insertAdjacentHTML("beforeend",
        '<input type=hidden class=jobUnfinishCount value=1>');
    });
    assert.match(await check(), /未识别的必做任务/);
    await ev(() => document.querySelector(".jobUnfinishCount").remove());
    assert.match(await check(), /已完成 1[\s\S]*已识别章节/);
    await start();
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), ["next", "v3", "donev3"]);
  });
  await test("Queue: empty chapter requires current nullpage and no pending work", async () => {
    await open();
    await p.route("**/mooc-ans/knowledge/cards?*", r => r.fulfill({
      contentType: "text/html",
      body: '<audio hidden></audio><div class="ans-cc"><div class="nullpage"><dl><dd>暂无内容</dd></dl></div></div>',
    }));
    await ev(() => {
      area.innerHTML = '<iframe src="/mooc-ans/knowledge/cards?knowledgeid=old&courseid=c1"></iframe>';
    });
    const loaded = () => p.waitForFunction(() =>
      area.querySelector("iframe").contentDocument?.querySelector(".nullpage"));
    await loaded();
    const diagnostic = async () => {
      await click("diag");
      return p.locator("#info").textContent();
    };
    assert.match(await diagnostic(), /未识别到可确认/);
    await ev(() => {
      area.querySelector("iframe").src = "/mooc-ans/knowledge/cards?knowledgeid=a&courseid=c1";
      document.querySelector("[data-chapter-id=a]").insertAdjacentHTML("beforeend",
        '<input type=hidden class=jobUnfinishCount value=1>');
    });
    await p.waitForFunction(() => area.querySelector("iframe").contentDocument?.URL.includes("knowledgeid=a"));
    await loaded();
    assert.match(await diagnostic(), /未识别到可确认/);
    await ev(() => {
      document.querySelector(".jobUnfinishCount").remove();
      area.querySelector("iframe").contentDocument.body.setAttribute("aria-busy", "true");
    });
    assert.match(await diagnostic(), /未识别到可确认/);
    await ev(() => area.querySelector("iframe").contentDocument.body.removeAttribute("aria-busy"));
    await start();
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), ["next", "v3", "donev3"]);
  });
  await test("Queue: delayed PDF frame loads beyond initial 2.5 seconds", async () => {
    await open();
    await p.route("**/ananas/modules/pdf/index.html", async r => {
      await new Promise(resolve => setTimeout(resolve, 3400));
      await r.fulfill({ contentType: "text/html", body:
        '<div id="viewerContainer" style="overflow:auto;height:110px"><div style="height:5000px"></div></div>' });
    });
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML = '<div class="ans-attach-ct"><span class="ans-job-icon">任务点</span>' +
        '<iframe class="insertdoc-online-pdf" jobid="doc" src="/ananas/modules/pdf/index.html"></iframe></div>';
    });
    await start();
    await wait("已到文档底部", 8500);
    assert.equal(await ev(() => trace.length), 0);
  });
  await test("Queue: Translation PPT and PDF without aria labels, nested scroll and completion", async () => {
    await open();
    await p.route("**/ananas/modules/pdf/index.html", r => r.fulfill({
      contentType: "text/html",
      body: '<iframe style="height:120px" srcdoc="<img style=height:160px;display:block>"></iframe>',
    }));
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML = ["ppt", "pdf"].map(type =>
        '<div class="ans-attach-ct"><span class="ans-job-icon">任务点</span>' +
        '<iframe class="ans-attach-online insertdoc-online-' + type +
        '" jobid="doc-' + type + '" src="/ananas/modules/pdf/index.html"></iframe></div>'
      ).join("");
    });
    await p.waitForFunction(() => [...area.querySelectorAll("iframe")].every(f =>
      f.contentDocument?.querySelector("iframe")?.contentDocument?.querySelector("img")));
    await ev(() => area.querySelectorAll("iframe").forEach((f, i) => {
      const d = f.contentDocument.querySelector("iframe").contentDocument;
      d.addEventListener("scroll", () => {
        const el = d.scrollingElement;
        if (el.scrollTop + el.clientHeight < el.scrollHeight - 1) return;
        record("bottom" + i);
        setTimeout(() => {
          record("confirmed" + i);
          f.parentElement.classList.add("ans-job-finished");
        }, 250);
      });
    }));
    await click("diag");
    assert.match(await p.locator("#info").textContent(), /文档 2[\s\S]*已识别章节/);
    assert.ok(await p.locator("#readDocs").isChecked());
    assert.equal(await p.locator("#readSpeed").inputValue(), "bottom");
    await start();
    await wait("完成 ·", 10000);
    assert.deepEqual(await ev(() => trace), ["bottom0", "confirmed0", "bottom1", "confirmed1"]);
  });
  await test("Queue: multiple embedded PDFs, lazy pages and video", async () => {
    await docs();
    await p.locator("summary").first().click();
    assert.equal(await p.locator("#readSpeed").inputValue(), "bottom");
    await ev(() => area.querySelector("iframe").contentDocument.querySelector("#viewerContainer > div").style.height = "30125px");
    await start();
    await wait("完成 ·", 7500);
    assert.deepEqual(await ev(() => trace), [
      "lazy",
      "pdf0",
      "pdf1",
      "end",
      "doneend",
    ]);
  });
  await test("Queue: manual document mode and user takeover", async () => {
    await docs();
    await p.locator("summary").first().click();
    await p.locator("#readDocs").uncheck();
    await p.locator("#readSpeed").selectOption("40");
    await p.locator("summary").first().click();
    await start();
    await wait("手动阅读");
    assert.deepEqual(await ev(() => trace), []);
    await click("pause");
    await p.locator("summary").first().click();
    await p.locator("#readDocs").check();
    await click("go");
    await wait("正在滚动");
    await p
      .frameLocator("article iframe")
      .first()
      .locator("#viewerContainer")
      .click();
    await wait("检测到手动阅读");
  });
  async function tabs() {
    await open("delay=100");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        "<div class=chapter-tabs><button role=tab aria-selected=true aria-controls=one>视频</button><button role=tab aria-controls=two>课件</button><button role=tab aria-controls=three>音频</button></div><div id=one>" +
        job("movie") +
        "</div><div id=two hidden>参考文字</div><div id=three hidden><div class=ans-job id=sound><audio controls></audio></div></div>";
      area.querySelectorAll("audio,video").forEach(bind);
      const buttons = [...area.querySelectorAll("button")];
      buttons.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            record("tab" + i);
            buttons.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
          }),
      );
    });
  }
  await test("Queue: media across three tabs, text tab and completion", async () => {
    await tabs();
    await start();
    await wait("完成 ·", 7500);
    assert.deepEqual(await ev(() => trace), [
      "movie",
      "donemovie",
      "tab1",
      "tab2",
      "sound",
      "donesound",
    ]);
  });
  await test("Queue: no tab click if disabled", async () => {
    await tabs();
    await p.locator("summary").first().click();
    await p.locator("#autoTabs").uncheck();
    await start();
    await wait("自动切换页签已关闭");
    assert.deepEqual(await ev(() => trace), ["movie", "donemovie"]);
  });
  async function crossTabABC({ startTab = 0, preDone = false } = {}) {
    await open("delay=60");
    await p.evaluate(
      ({ startTab, preDone }) => {
        const tree = document.querySelector("#coursetree");
        tree.innerHTML =
          '<div id="cur101" data-chapter-id="a" class="posCatalog_select posCatalog_active"><span class="posCatalog_name">第一节</span><input type="hidden" class="jobUnfinishCount" value="' +
          (preDone ? 5 : 6) +
          '"></div><div id="cur102" data-chapter-id="b" class="posCatalog_select"><span class="posCatalog_name" onclick="goNextChapter()">第二节</span><input type="hidden" class="jobUnfinishCount" value="1"></div>';
        const decCatalog = () => {
          const input = document.querySelector("#cur101 .jobUnfinishCount");
          if (input) input.value = String(Math.max(0, Number(input.value) - 1));
        };
        window.goNextChapter = () => {
          record("next");
          document
            .querySelector(".posCatalog_active")
            .classList.remove("posCatalog_active");
          document
            .querySelector("#cur102")
            .classList.add("posCatalog_active");
          area.innerHTML = job("v3");
          const v3 = area.querySelector("video");
          bind(v3);
          const origPlay = v3.play;
          v3.play = async () => {
            await origPlay();
            setTimeout(() => {
              const inp = document.querySelector("#cur102 .jobUnfinishCount");
              if (inp) inp.value = "0";
            }, 130);
          };
        };
        const mkPdf = (i) =>
          '<div class="ans-attach-ct" data-task-id="pdf' +
          i +
          '"><span class="ans-job-icon ans-job-document" aria-label="任务点未完成">doc</span><iframe jobid="pdf' +
          i +
          '"></iframe></div>';
        area.innerHTML =
          '<div class="chapter-tabs"><button role="tab" aria-controls="tabA">测验</button><button role="tab" aria-controls="tabB">视频</button><button role="tab" aria-controls="tabC">音频与课件</button></div>' +
          '<div id="tabA"><div class="ans-job" id="quizA"><div class="chapter-practice" data-total="3">' +
          question(1, "单选", ["3", "4"]) +
          question(2, "多选", ["6", "5", "8"]) +
          question(3, "判断", ["错误", "正确"]) +
          "<button type=submit>提交</button></div></div></div>" +
          '<div id="tabB">' +
          '<div class="ans-job' +
          (preDone ? " ans-job-finished" : "") +
          '" id="vidB1"><video width=200 height=100></video></div>' +
          job("vidB2") +
          "</div>" +
          '<div id="tabC"><div class="ans-job" id="audC1"><audio controls></audio></div>' +
          mkPdf(1) +
          mkPdf(2) +
          "</div>";
        const btns = [...area.querySelectorAll('[role="tab"]')];
        const panels = ["tabA", "tabB", "tabC"].map((id) =>
          document.getElementById(id),
        );
        const activate = (idx, logClick) => {
          if (logClick) record("tab" + idx);
          btns.forEach((b, i) => {
            b.setAttribute("aria-selected", String(i === idx));
            panels[i].hidden = i !== idx;
          });
        };
        activate(startTab, false);
        btns.forEach((b, i) => (b.onclick = () => activate(i, true)));
        area.querySelectorAll("video,audio").forEach((m) => {
          bind(m);
          const id = m.parentElement.id;
          const origPlay = m.play;
          m.play = async () => {
            await origPlay();
            setTimeout(() => {
              if (document.getElementById(id)?.classList.contains("ans-job-finished"))
                decCatalog();
            }, 140);
          };
        });
        area.querySelectorAll("#tabC iframe").forEach((frame, i) => {
          const d = frame.contentDocument;
          d.body.innerHTML =
            '<div id="viewerContainer" style="height:100px;overflow:auto"><div style="height:125px">PDF</div></div>';
          const box = d.querySelector("div");
          let done = false;
          box.onscroll = () => {
            if (done || box.scrollTop < box.scrollHeight - 100) return;
            done = true;
            record("pdf" + (i + 1));
            frame.previousElementSibling.setAttribute(
              "aria-label",
              "任务点已完成",
            );
            decCatalog();
          };
        });
        area.querySelector("#quizA button[type=submit]").onclick = () => {
          record("submitA");
          setTimeout(() => {
            document.getElementById("quizA").classList.add("ans-job-finished");
            record("doneQuizA");
            decCatalog();
          }, 120);
        };
        const origGM = GM.xmlHttpRequest;
        GM.xmlHttpRequest = (o) => {
          record("api");
          return origGM(o);
        };
      },
      { startTab, preDone },
    );
  }
  const useDeferredOrder = async () => {
    await p.locator("summary").first().click();
    await p.locator("#deferQuizzes").check();
    await p.locator("summary").first().click();
  };
  await test("Queue: CrossTab A(quiz) B(2 videos) C(audio+2 PDFs) learn first then A once then advance", async () => {
    await crossTabABC({ startTab: 0 });
    await useDeferredOrder();
    await p.locator("summary").first().click();
    await p.locator("#readDocs").check();
    await p.locator("#readSpeed").selectOption("80");
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("完成 ·", 18000);
    const t = await ev(() => trace);
    assert.deepEqual(t, [
      "tab1",
      "vidB1",
      "donevidB1",
      "vidB2",
      "donevidB2",
      "tab2",
      "audC1",
      "doneaudC1",
      "pdf1",
      "pdf2",
      "tab0",
      "api",
      "api",
      "api",
      "submitA",
      "doneQuizA",
      "next",
      "v3",
      "donev3",
    ]);
    assert.equal(await ev(() => calls.length), 3);
    const summaryText = await p.locator("#summary").textContent();
    assert.match(summaryText, /全课完成/);
    assert.match(summaryText, /确认章节[：:]\s*2/);
    assert.match(summaryText, /媒体\s*4/);
    assert.match(summaryText, /文档\s*2/);
    assert.match(summaryText, /测验\s*1/);
    assert.match(summaryText, /题目\s*3/);
  });
  await test("Queue: CrossTab start from middle tab B, pre-completed item, multiple quizzes and text tab", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-controls="pA">A测验</button><button role="tab" aria-selected="true" aria-controls="pB">B视频</button><button role="tab" aria-controls="pC">C说明</button><button role="tab" aria-controls="pD">D音频测验</button></div>' +
        '<div id="pA" hidden><div class="ans-job" id="quizA"><div class="chapter-practice" data-total="1">' +
        question(1, "单选", ["3", "4"]) +
        "<button type=submit>提交</button></div></div></div>" +
        '<div id="pB"><div class="ans-job ans-job-finished" id="preDoneV"><video width=200 height=100></video></div>' +
        job("vidB") +
        "</div>" +
        '<div id="pC" hidden><p>本章参考说明文字，无必做任务</p></div>' +
        '<div id="pD" hidden><div class="ans-job" id="audD"><audio controls></audio></div><div class="ans-job" id="quizD"><div class="chapter-practice" data-total="1">' +
        question(1, "判断", ["错误", "正确"]) +
        "<button type=submit>提交</button></div></div></div>";
      area.querySelectorAll("video,audio").forEach(bind);
      const btns = [...area.querySelectorAll('[role="tab"]')];
      btns.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            record("tab" + i);
            btns.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
          }),
      );
      for (const id of ["quizA", "quizD"]) {
        area.querySelector("#" + id + " button[type=submit]").onclick = () => {
          record("submit-" + id);
          setTimeout(() => {
            document.getElementById(id).classList.add("ans-job-finished");
            record("done-" + id);
          }, 80);
        };
      }
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        record("api");
        return origGM(o);
      };
    });
    await useDeferredOrder();
    await start("auto");
    await wait("完成 ·", 15000);
    const t = await ev(() => trace);
    assert.deepEqual(t, [
      "vidB",
      "donevidB",
      "tab2",
      "tab3",
      "audD",
      "doneaudD",
      "tab0",
      "api",
      "submit-quizA",
      "done-quizA",
      "tab3",
      "api",
      "submit-quizD",
      "done-quizD",
    ]);
    const summaryText = await p.locator("#summary").textContent();
    assert.match(summaryText, /预先已完成[：:]\s*1/);
    assert.match(summaryText, /媒体\s*2/);
    assert.match(summaryText, /测验\s*2/);
  });
  await test("Queue: CrossTab single-container lazy tabs and delayed task mount", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<ul id="prev_tab"><li class="active">测验页</li><li>视频页</li><li>文字页</li></ul><div id="stage"></div>';
      const stage = document.getElementById("stage");
      const items = [...area.querySelectorAll("#prev_tab li")];
      const mountTab = (idx) => {
        items.forEach((li, i) => li.classList.toggle("active", i === idx));
        stage.innerHTML = '<div class="loading">加载中</div>';
        setTimeout(() => {
          if (idx === 0) {
            if (window.quizADone) {
              stage.innerHTML =
                '<div class="ans-job ans-job-finished" id="lazyQuizA"><div class="chapter-practice" data-total="1">' +
                question(1, "单选", ["3", "4"]) +
                "<button type=submit>提交</button></div></div>";
              return;
            }
            stage.innerHTML =
              '<div class="ans-job" id="lazyQuizA"><div class="chapter-practice" data-total="1">' +
              question(1, "单选", ["3", "4"]) +
              "<button type=submit>提交</button></div></div>";
            stage.querySelector("button[type=submit]").onclick = () => {
              record("submitLazyA");
              window.quizADone = true;
              setTimeout(() => {
                document
                  .getElementById("lazyQuizA")
                  ?.classList.add("ans-job-finished");
                record("doneLazyA");
              }, 80);
            };
          } else if (idx === 1) {
            stage.innerHTML = "<h2>视频讲授</h2>";
            setTimeout(() => {
              stage.insertAdjacentHTML(
                "beforeend",
                '<div class="ans-job' +
                  (window.lazyVDone ? " ans-job-finished" : "") +
                  '" id="lazyV"><video width=200 height=100></video></div>',
              );
              const v = stage.querySelector("video");
              bind(v);
              const orig = v.play;
              v.play = async () => {
                window.lazyVDone = true;
                return orig();
              };
            }, 220);
          } else {
            stage.innerHTML = "<p>纯文字讲义页面</p>";
          }
        }, 180);
      };
      items.forEach((li, i) => {
        li.onclick = () => {
          record("lazyTab" + i);
          mountTab(i);
        };
      });
      mountTab(0);
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        record("api");
        return origGM(o);
      };
    });
    await p.waitForSelector("#lazyQuizA");
    await useDeferredOrder();
    await start("auto");
    await wait("完成 ·", 15000);
    assert.deepEqual(await ev(() => trace), [
      "lazyTab1",
      "lazyV",
      "donelazyV",
      "lazyTab2",
      "lazyTab0",
      "api",
      "submitLazyA",
      "doneLazyA",
    ]);
  });
  await test("Queue: CrossTab reload during submission keeps lock and dedupes stats", async () => {
    await open("delay=60&pending");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="pA">测验</button><button role="tab" aria-controls="pB">视频</button></div>' +
        '<div id="pA"><div class="ans-job" id="quizR"><div class="chapter-practice" data-total="1">' +
        question(1, "单选", ["3", "4"]) +
        "<button type=submit>提交</button></div></div></div>" +
        '<div id="pB" hidden>' +
        job("vidR") +
        "</div>";
      bind(area.querySelector("video"));
      const btns = [...area.querySelectorAll('[role="tab"]')];
      btns.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            record("tab" + i);
            btns.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
          }),
      );
      area.querySelector("#quizR button[type=submit]").onclick = () => {
        record("submitR");
        sessionStorage.clicks = Number(sessionStorage.clicks || 0) + 1;
      };
    });
    await useDeferredOrder();
    await start("auto");
    await wait("已点击提交", 10000);
    assert.equal(await ev(() => sessionStorage.clicks), "1");
    await p.reload();
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="pA">测验</button><button role="tab" aria-controls="pB">视频</button></div>' +
        '<div id="pA"><div class="ans-job" id="quizR"><div class="chapter-practice" data-total="1">' +
        question(1, "单选", ["3", "4"]) +
        "<button type=submit>提交</button></div></div></div>" +
        '<div id="pB" hidden><div class="ans-job ans-job-finished" id="vidR"><video width=200 height=100></video></div></div>';
      const btns = [...area.querySelectorAll('[role="tab"]')];
      btns.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            btns.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
          }),
      );
      area.querySelector("#quizR button[type=submit]").onclick = () => {
        sessionStorage.clicks = Number(sessionStorage.clicks || 0) + 1;
      };
    });
    await inject();
    await wait("待确认提交");
    assert.equal(await ev(() => sessionStorage.clicks), "1");
    await ev(() =>
      document.getElementById("quizR").classList.add("ans-job-finished"),
    );
    await click("go");
    await wait("完成 ·", 10000);
    assert.equal(await ev(() => sessionStorage.clicks), "1");
    const summaryText = await p.locator("#summary").textContent();
    assert.match(summaryText, /媒体\s*1/);
    assert.match(summaryText, /测验\s*1/);
    assert.match(summaryText, /确认章节[：:]\s*1/);
  });
  await test("Queue: CrossTab catalog count lag waits then navigates once", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("#coursetree").innerHTML =
        '<div id="cur1" data-chapter-id="a" class="posCatalog_select posCatalog_active"><span class="posCatalog_name">第一节</span><input type="hidden" class="jobUnfinishCount" value="1"></div>' +
        '<div id="cur2" data-chapter-id="b" class="posCatalog_select"><span class="posCatalog_name" onclick="goNext()">第二节</span></div>';
      window.goNext = () => {
        record("next");
        document
          .querySelector(".posCatalog_active")
          .classList.remove("posCatalog_active");
        document.querySelector("#cur2").classList.add("posCatalog_active");
        area.innerHTML = job("v3");
        bind(area.querySelector("video"));
      };
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="t1">视频</button><button role="tab" aria-controls="t2">音频</button></div>' +
        '<div id="t1">' +
        job("vA") +
        '</div><div id="t2" hidden><div class="ans-job" id="aB"><audio controls></audio></div></div>';
      area.querySelectorAll("video,audio").forEach(bind);
      const btns = [...area.querySelectorAll('[role="tab"]')];
      btns.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            record("tab" + i);
            btns.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
          }),
      );
    });
    await start();
    await wait("等待目录更新", 8000);
    assert.equal(
      await ev(() => trace.filter((x) => x === "next").length),
      0,
    );
    await ev(() => {
      document.querySelector("#cur1 .jobUnfinishCount").value = "0";
    });
    await wait("完成 ·", 10000);
    assert.equal(
      await ev(() => trace.filter((x) => x === "next").length),
      1,
    );
  });
  await test("Queue: CrossTab missed item located by bounded rescan", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("#coursetree").innerHTML =
        '<div id="cur1" data-chapter-id="a" class="posCatalog_select posCatalog_active"><span class="posCatalog_name">第一节</span><input type="hidden" class="jobUnfinishCount" value="1"></div>' +
        '<div id="cur2" data-chapter-id="b" class="posCatalog_select"><span class="posCatalog_name" onclick="goNext()">第二节</span></div>';
      window.goNext = () => {
        record("next");
        document
          .querySelector(".posCatalog_active")
          .classList.remove("posCatalog_active");
        document.querySelector("#cur2").classList.add("posCatalog_active");
        area.innerHTML = job("v3");
        bind(area.querySelector("video"));
      };
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="t1">视频1</button><button role="tab" aria-controls="t2">视频2</button></div>' +
        '<div id="t1">' +
        job("vA") +
        '</div><div id="t2" hidden>' +
        job("vB") +
        "</div>";
      area.querySelectorAll("video").forEach(bind);
      const btns = [...area.querySelectorAll('[role="tab"]')];
      let injectedMissed = false;
      btns.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            record("tab" + i);
            btns.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
            if (i === 1 && !injectedMissed) {
              injectedMissed = true;
              document
                .getElementById("t1")
                .insertAdjacentHTML("beforeend", job("missedV"));
              const mv = document.querySelector("#missedV video");
              bind(mv);
              const orig = mv.play;
              mv.play = async () => {
                await orig();
                setTimeout(() => {
                  document.querySelector("#cur1 .jobUnfinishCount").value = "0";
                }, 130);
              };
            }
          }),
      );
    });
    await start();
    await wait("完成 ·", 15000);
    const t = await ev(() => trace);
    assert.ok(t.includes("missedV"), "should find and play missedV: " + t);
    assert.equal(
      t.filter((x) => x === "next").length,
      1,
    );
  });
  await test("Queue: CrossTab unlocatable catalog count stops after bounded rescan", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("#coursetree").innerHTML =
        '<div id="cur1" data-chapter-id="a" class="posCatalog_select posCatalog_active"><span class="posCatalog_name">第一节</span><input type="hidden" class="jobUnfinishCount" value="2"></div>';
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="t1">页1</button><button role="tab" aria-controls="t2">页2</button></div>' +
        '<div id="t1"><div class="ans-job ans-job-finished" id="d1"><video></video></div></div>' +
        '<div id="t2" hidden><div class="ans-job ans-job-finished" id="d2"><video></video></div></div>';
      const btns = [...area.querySelectorAll('[role="tab"]')];
      btns.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            record("tab" + i);
            btns.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
          }),
      );
    });
    await start();
    await wait("无进展", 10000);
    const tabClicks = await ev(() => trace.length);
    assert.ok(tabClicks <= 3, "must not loop tab clicks, got " + tabClicks);
  });
  await test("Queue: CrossTab locked tab pauses with location and zero quiz requests", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="t1">测验</button><button role="tab" class="locked" aria-disabled="true" aria-controls="t2">视频</button></div>' +
        '<div id="t1"><div class="ans-job" id="qLock"><div class="chapter-practice" data-total="1">' +
        question(1, "单选", ["3", "4"]) +
        "<button type=submit>提交</button></div></div></div>" +
        '<div id="t2" hidden>' +
        job("vLock") +
        "</div>";
    });
    await useDeferredOrder();
    await start("auto");
    await wait("页签 2", 8000);
    assert.equal(await ev(() => calls.length), 0);
  });
  await test("Queue: CrossTab manual doc mode blocks before returning to quiz", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="t1">测验</button><button role="tab" aria-controls="t2">文档</button></div>' +
        '<div id="t1"><div class="ans-job" id="qDoc"><div class="chapter-practice" data-total="1">' +
        question(1, "单选", ["3", "4"]) +
        "<button type=submit>提交</button></div></div></div>" +
        '<div id="t2" hidden><div class="ans-attach-ct" data-task-id="doc1"><span class="ans-job-icon ans-job-document" aria-label="任务点未完成">doc</span><iframe jobid="doc1"></iframe></div></div>';
      const btns = [...area.querySelectorAll('[role="tab"]')];
      btns.forEach(
        (btn, i) =>
          (btn.onclick = () => {
            record("tab" + i);
            btns.forEach((b) => {
              b.setAttribute("aria-selected", String(b === btn));
              document.getElementById(b.getAttribute("aria-controls")).hidden =
                b !== btn;
            });
          }),
      );
      area.querySelector("#qDoc button[type=submit]").onclick = () => {
        record("submitDocQuiz");
        setTimeout(
          () =>
            document.getElementById("qDoc").classList.add("ans-job-finished"),
          80,
        );
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#readDocs").uncheck();
    await p.locator("summary").first().click();
    await useDeferredOrder();
    await start("auto");
    await wait("请手动阅读文档", 8000);
    assert.equal(await ev(() => calls.length), 0);
    await ev(() =>
      area
        .querySelector(".ans-job-icon")
        .setAttribute("aria-label", "任务点已完成"),
    );
    await wait("完成 ·", 10000);
    assert.equal(await ev(() => calls.length), 1);
    assert.deepEqual(await ev(() => trace), ["tab1", "tab0", "submitDocQuiz"]);
  });
  await test("Queue: CrossTab disabled autoTabs stays on current quiz tab", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="chapter-tabs"><button role="tab" aria-selected="true" aria-controls="t1">测验</button><button role="tab" aria-controls="t2">视频</button></div>' +
        '<div id="t1"><div class="ans-job" id="qOnly"><div class="chapter-practice" data-total="1">' +
        question(1, "单选", ["3", "4"]) +
        "<button type=submit>提交</button></div></div></div>" +
        '<div id="t2" hidden>' +
        job("vOther") +
        "</div>";
      area.querySelectorAll('[role="tab"]')[1].onclick = () => record("tab1");
      area.querySelector("#qOnly button[type=submit]").onclick = () => {
        record("submitQ");
        setTimeout(
          () =>
            document.getElementById("qOnly").classList.add("ans-job-finished"),
          80,
        );
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#autoTabs").uncheck();
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("自动切换页签已关闭", 8000);
    assert.deepEqual(await ev(() => trace), ["submitQ"]);
  });
  await test("Queue: R1 deferred quiz identity blocks replacement, stem change, reorder, disappearance, allows evidenced done", async () => {
    async function setupDeferredTab(onReturnAction) {
      await open("quiz&delay=60");
      await p.evaluate((action) => {
        document.querySelector("[data-chapter-id=b]").remove();
        const old = area.innerHTML;
        area.innerHTML =
          '<div class="chapter-tabs"><button role="tab" aria-controls="ta" aria-selected="true">测验</button><button role="tab" aria-controls="tb">资料</button></div><div id="ta">' +
          old +
          '</div><div id="tb" hidden>资料正文</div>';
        const buttons = [...area.querySelectorAll("[role=tab]")];
        buttons.forEach(
          (x, i) =>
            (x.onclick = () => {
              record("tab" + i);
              buttons.forEach((y, j) => {
                y.setAttribute("aria-selected", String(j === i));
                document.getElementById(
                  y.getAttribute("aria-controls"),
                ).hidden = j !== i;
              });
              if (i === 1 && action === "reorder") {
                const bar = area.querySelector(".chapter-tabs");
                bar.append(buttons[0]);
              }
              if (i === 0) {
                if (action === "replace") {
                  document.getElementById("practice").id = "different-paper";
                  area.querySelector("h3").innerText = "【单选题】替换试卷";
                } else if (action === "stemOnly") {
                  area.querySelector("h3").innerText = "【单选题】仅改题干";
                } else if (action === "disappear") {
                  document.getElementById("ta").innerHTML = "<p>原测验已移除</p>";
                } else if (action === "done") {
                  document
                    .getElementById("practice")
                    .classList.add("ans-job-finished");
                }
                const btn = area.querySelector("button[type=submit]");
                if (btn)
                  btn.onclick = () => {
                    record("submit");
                    setTimeout(
                      () =>
                        document
                          .getElementById("practice")
                          ?.classList.add("ans-job-finished"),
                      60,
                    );
                  };
              }
            }),
        );
      }, onReturnAction);
      await useDeferredOrder();
    }

    // 1. Replacement paper ID + stem -> pauses with 0 calls, 0 fills, 0 submits
    await setupDeferredTab("replace");
    await start("auto");
    await wait("已消失或被替换", 8000);
    assert.equal(await ev(() => calls.length), 0);
    assert.equal(
      await ev(() => document.querySelectorAll("input:checked").length),
      0,
    );
    assert.ok(!(await ev(() => trace.includes("submit"))));

    // 2. Stem-only change (same ID) -> pauses with 0 calls, 0 fills, 0 submits
    await setupDeferredTab("stemOnly");
    await start("auto");
    await wait("试卷内容或题目已变化", 8000);
    assert.equal(await ev(() => calls.length), 0);
    assert.ok(!(await ev(() => trace.includes("submit"))));

    // 3. Tab reordering while away -> pauses with 0 calls, 0 submits
    await setupDeferredTab("reorder");
    await start("auto");
    await wait("页签顺序或结构已变化", 8000);
    assert.equal(await ev(() => calls.length), 0);
    assert.ok(!(await ev(() => trace.includes("submit"))));

    // 4. Task disappeared on return -> pauses with 0 calls, 0 submits
    await setupDeferredTab("disappear");
    await start("auto");
    await wait("已消失或被替换", 8000);
    assert.equal(await ev(() => calls.length), 0);
    assert.ok(!(await ev(() => trace.includes("submit"))));

    // 5. Completed with evidence while away -> completes cleanly with 0 calls, 0 submits
    await setupDeferredTab("done");
    await start("auto");
    await wait("完成 ·", 8000);
    assert.equal(await ev(() => calls.length), 0);
    assert.ok(!(await ev(() => trace.includes("submit"))));

    // 6. Control: unchanged paper on return -> solves & submits once cleanly
    await setupDeferredTab("normal");
    await start("auto");
    await wait("完成 ·", 10000);
    assert.equal(await ev(() => calls.length), 3);
    assert.deepEqual(await ev(() => trace), ["tab1", "tab0", "submit"]);
  });
  await test("Queue: End vs False End vs Midway Start completion and summary", async () => {
    // 1. False end: no next button and no data-complete="true"
    await open("delay=60");
    await ev(() => {
      document.querySelector("#coursetree").removeAttribute("data-complete");
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job ans-job-finished" id="done1"><video></video></div>';
    });
    await start();
    await wait("目录状态不明", 5000);

    // 2. Midway start: 2 chapters in catalog, start on chapter 2 -> reached end, NOT full course complete
    await open("delay=60");
    await ev(() => {
      document
        .querySelector("[data-chapter-id=a]")
        .classList.remove("posCatalog_active");
      document
        .querySelector("[data-chapter-id=b]")
        .classList.add("posCatalog_active");
      area.innerHTML = job("vMid");
      bind(area.querySelector("video"));
    });
    await start();
    await wait("完成 ·", 8000);
    const noteText = await p.locator("#note").textContent();
    const summaryText = await p.locator("#summary").textContent();
    assert.match(noteText, /到达目录末尾|本次运行结束/);
    assert.doesNotMatch(noteText, /全课已完成/);
    assert.match(summaryText, /确认章节[：:]\s*1/);
    assert.match(summaryText, /未访问/);
    assert.doesNotMatch(summaryText, /全课完成/);
  });
  await test("Queue: R2 full catalog re-check catches reopened chapter, delayed sync, missing catalog, and full end", async () => {
    // 1. Earlier chapter reopens with 1 pending task upon entering last chapter -> must NOT claim 全课已完成
    await open("quiz&delay=60");
    await ev(() => {
      document
        .querySelector("[data-chapter-id=b]")
        .addEventListener("click", () =>
          document
            .querySelector("[data-chapter-id=a]")
            .insertAdjacentHTML(
              "beforeend",
              '<input class="jobUnfinishCount" type="hidden" value="1">',
            ),
        );
      area.firstElementChild.classList.add("ans-job-finished");
    });
    await start();
    await wait("到达目录末尾", 8000);
    const note1 = await p.locator("#note").textContent();
    const sum1 = await p.locator("#summary").textContent();
    assert.doesNotMatch(note1, /全课已完成/);
    assert.match(note1, /第 1 节/);
    assert.match(sum1, /目录第 1 节仍有未完成任务（剩余 1 项）/);

    // 2. Missing catalog nodes -> cannot confirm end, pauses with 目录状态不明
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("#coursetree").innerHTML = "";
      area.firstElementChild.classList.add("ans-job-finished");
    });
    await start();
    await wait("无法确认课程或章节", 5000);

    // 3. Delayed catalog sync on final chapter resolves to 0 -> normal 全课已完成
    await open("quiz&delay=60");
    await ev(() => {
      document
        .querySelector("[data-chapter-id=a]")
        .insertAdjacentHTML(
          "beforeend",
          '<input class="jobUnfinishCount" type="hidden" value="0">',
        );
      document
        .querySelector("[data-chapter-id=b]")
        .insertAdjacentHTML(
          "beforeend",
          '<input class="jobUnfinishCount" type="hidden" value="1">',
        );
      area.firstElementChild.classList.add("ans-job-finished");
      document
        .querySelector("[data-chapter-id=b]")
        .addEventListener("click", () => {
          setTimeout(() => {
            document.querySelector(
              "[data-chapter-id=b] .jobUnfinishCount",
            ).value = "0";
          }, 500);
        });
    });
    await start();
    await wait("完成 · 全课已完成", 10000);
    assert.match(await p.locator("#summary").textContent(), /全课完成/);
  });
  await test("Reference: blank Baidu embed on cards page vs required frame", async () => {
    const url = "https://mooc1.chaoxing.com/mooc-ans/knowledge/cards";
    await open("hold");
    await p.route(url, (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<h2>技术资料</h2><iframe src="https://baike.baidu.com/view/123.htm"></iframe>',
      }),
    );
    await p.evaluate(
      (src) =>
        new Promise((resolve) => {
          const frame = document.createElement("iframe");
          frame.onload = () => resolve(true);
          frame.src = src;
          document.body.append(frame);
        }),
      url,
    );
    await click("diag");
    assert.match(await p.locator("#info").textContent(), /独立资料 1/);
    await start();
    await wait("正在播放");
    await click("pause");
    await ev(() =>
      document
        .querySelector("iframe")
        .contentDocument.querySelector("iframe")
        .setAttribute("jobid", "required"),
    );
    await click("diag");
    assert.match(await p.locator("#info").textContent(), /框架不可访问/);
  });
  await test("Reference: chapter title updates before content loads", async () => {
    await open("hold");
    await start();
    await wait("正在播放");
    await ev(() => {
      document
        .querySelector(".posCatalog_active")
        .classList.remove("posCatalog_active");
      document
        .querySelector("[data-chapter-id=b]")
        .classList.add("posCatalog_active");
    });
    await wait("章节已变化");
    assert.match(await p.locator("#title").textContent(), /第二节/);
    assert.equal(await p.locator("#time").textContent(), "");
  });
  await test("Pagination: advance once then wait for confirmation", async () => {
    await open();
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id=deck data-kind=slides><span data-current-page="1">1</span><span data-page-count="2">2</span><button data-next-page>下一页</button></div>';
      area.querySelector("button").onclick = () => {
        record("turn");
        area.querySelector("span").dataset.currentPage = "2";
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#readDocs").check();
    await p.locator("#readSpeed").selectOption("80");
    await start();
    await wait("已到文档底部", 12000);
    assert.deepEqual(await ev(() => trace), ["turn"]);
    await ev(() => area.firstChild.classList.add("ans-job-finished"));
    await wait("完成 ·");
  });
  for (const restore of [false, true])
    await test(
      "Short: quiz first in DOM, video first in queue, confirm once, advance " +
        restore,
      async () => {
        await shortPaper();
        await ev(() => {
          area.insertAdjacentHTML("beforeend", job("late"));
          bind(area.querySelector("video"));
          window.recordSubmit = () => {
            record("submit");
            if (readBack().some((x) => x !== "测试答案")) record("bad");
            let modal = document.createElement("div");
            modal.setAttribute("role", "dialog");
            modal.innerHTML =
              '<header><a href="#"> </a>提示</header><p>确认提交？</p><footer><a role="button" aria-label="确定">提 交</a><button>取消</button></footer>';
            document.body.append(modal);
            modal.querySelector("[aria-label]").onclick = () => {
              record("confirm");
              modal.remove();
              setTimeout(() => {
                record("doneQuiz");
                area
                  .querySelector(".ans-job-icon")
                  .setAttribute("aria-label", "任务点已完成");
                area
                  .querySelector("iframe")
                  .contentDocument.querySelector("iframe")
                  .remove();
              }, 300);
            };
          };
        });
        if (restore) {
          await p.locator("summary").first().click();
          await p.getByText("恢复本页简答草稿").click();
          await p.locator("#draft").fill(
            JSON.stringify(
              [1, 2, 3].map((i) => ({
                stem: "测试题" + i,
                answer: "测试答案",
              })),
            ),
          );
          await click("resumeDraft");
        } else await start("auto");
        await wait("完成 ·", 9000);
        assert.deepEqual(await ev(() => trace), [
          "late",
          "donelate",
          "submit",
          "confirm",
          "doneQuiz",
          "next",
          "v3",
          "donev3",
        ]);
        assert.equal(await ev(() => calls.length), restore ? 0 : 3);
      },
    );
  await test("Short: extra warning blocks confirmation", async () => {
    await shortPaper();
    await ev(() => {
      window.recordSubmit = () => {
        record("submit");
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div role="dialog">提示 还有未答题 确认提交？<button onclick="record(1)">提交</button><button>取消</button></div>',
        );
      };
    });
    await start("auto");
    await wait("请检查登录", 7500);
    assert.deepEqual(await ev(() => trace), ["submit"]);
  });
  await test("Short: original plain confirmation still works", async () => {
    await shortPaper();
    await ev(() => {
      window.recordSubmit = () => {
        record("submit");
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div>确认提交？<button onclick="record(1)">确定</button><button>取消</button></div>',
        );
      };
    });
    await start("auto");
    await wait("已确认提交");
    assert.deepEqual(await ev(() => trace), ["submit", 1]);
  });
  await test("Short: missing answer during verification blocks submission", async () => {
    await shortPaper();
    await ev(() =>
      paperDoc()
        .querySelector("iframe")
        .contentDocument.body.addEventListener("input", (e) => {
          e.target.textContent = "";
        }),
    );
    await start("auto");
    await wait("发生变化");
    assert.deepEqual(await ev(() => trace), []);
  });
  async function installMemoryStore() {
    const values = new Map();
    await p.exposeFunction("readSetting", (k, f) =>
      values.has(k) ? values.get(k) : f,
    );
    await p.exposeFunction("writeSetting", (k, v) => {
      values.set(k, v);
    });
    await ev(() =>
      Object.assign(GM, { getValue: readSetting, setValue: writeSetting }),
    );
    return values;
  }
  async function reloadWithStore(course = "c1") {
    await p.reload();
    await p.evaluate((id) => {
      document.querySelector("#courseId").value = id;
      Object.assign(GM, { getValue: readSetting, setValue: writeSetting });
    }, course);
    await inject();
    await p.locator("summary").first().click();
  }
  async function authorizeCourse() {
    await p.locator("summary").first().click();
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("course");
    await wait("已保存密钥和本课");
  }
  await test("Remember: two tabs, two short questions after reload", async () => {
    await shortPaper(2, "quiz&cpi=remUser");
    await installMemoryStore();
    await authorizeCourse();
    await reloadWithStore();
    assert.equal(await p.locator("#mode").inputValue(), "course");
    assert.equal(await p.locator("#key").inputValue(), "");
    await ev(() => {
      area.innerHTML =
        "<div class=chapter-tabs><button role=tab aria-selected=true aria-controls=one>视频</button><button role=tab aria-controls=two>测验试题</button></div><div id=one>" +
        job("movie") +
        "</div><div id=two hidden></div>";
      bind(area.querySelector("video"));
      window.answer = { answer: "测试答案" };
      const send = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        record(
          o.headers.Authorization === "Bearer fake-secret" ? "api" : "bad",
        );
        return send(o);
      };
      window.recordSubmit = () => {
        const doc = area
          .querySelector("iframe")
          .contentDocument.querySelector("iframe").contentDocument;
        const answers = Array.from(doc.querySelectorAll("iframe"), (f) =>
          f.contentDocument.body.innerText.trim(),
        );
        record(
          answers.length === 2 && answers.every((x) => x === "测试答案")
            ? "submit"
            : "bad",
        );
        area
          .querySelector(".ans-job-icon")
          .setAttribute("aria-label", "任务点已完成");
      };
      const buttons = area.querySelectorAll("button");
      buttons[1].onclick = () => {
        record("tab2");
        buttons[0].setAttribute("aria-selected", "false");
        buttons[1].setAttribute("aria-selected", "true");
        document.getElementById("one").hidden = true;
        const panel = document.getElementById("two");
        panel.hidden = false;
        panel.innerHTML =
          '<div class="ans-attach-ct"><div class="ans-job-icon" aria-label="任务点未完成">任务</div><iframe src="/ananas/modules/work/index.html"></iframe></div>';
      };
    });
    await click("go");
    await wait("完成 ·", 12000);
    assert.deepEqual(await ev(() => trace), [
      "movie",
      "donemovie",
      "tab2",
      "api",
      "api",
      "submit",
      "next",
      "v3",
      "donev3",
    ]);
    assert.doesNotMatch(
      await ev(() => JSON.stringify([sessionStorage, localStorage])),
      /fake-secret/,
    );
  });
  await test("Remember: key alone, other course, opt out and forget", async () => {
    await open("quiz&cpi=remUser");
    const values = await installMemoryStore();
    await p.locator("summary").first().click();
    await p.locator("#key").fill("fake-secret");
    await click("saveKey");
    await wait("密钥已保存");
    await reloadWithStore();
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    await click("test");
    await wait("样题通过");
    await p.locator("#mode").selectOption("course");
    await wait("已保存密钥和本课");
    await click("stop");
    await reloadWithStore("c2");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    await reloadWithStore();
    assert.equal(await p.locator("#mode").inputValue(), "course");
    await p.locator("#mode").selectOption("manual");
    await wait("已取消本课");
    await reloadWithStore();
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    await click("forgetKey");
    await wait("已忘记");
    assert.doesNotMatch(JSON.stringify([...values]), /fake-secret/);
    await reloadWithStore();
    await click("test");
    await wait("重新输入密钥");
    assert.equal(await ev(() => calls.length), 0);
  });
  await test("Remember: no extension storage never enables persistent mode", async () => {
    await open("quiz&cpi=remUser");
    await p.locator("summary").first().click();
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("course");
    await wait("无法保存本课");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(await ev(() => calls.length), 0);
  });
  await test("Remember: R5 external revoke, dual-tab clear, storage failure, and this-run auto preserved", async () => {
    // 1. External deletion of deepseek:* before start -> 0 calls, 0 submits, reverts to manual
    await open("quiz&delay=60&cpi=remUser");
    const store1 = await installMemoryStore();
    await authorizeCourse();
    for (const k of [...store1.keys()])
      if (k.startsWith("deepseek:")) store1.delete(k);
    await click("go");
    await wait("外部撤销", 5000);
    assert.equal(await ev(() => calls.length), 0);
    assert.deepEqual(await ev(() => trace), []);
    assert.equal(await p.locator("#mode").inputValue(), "manual");

    // 2. Dual-tab revocation while request is in flight -> discards late response, 0 fills, 0 submits
    await open("quiz&delay=60&cpi=remUser");
    const store2 = await installMemoryStore();
    await authorizeCourse();
    const tab2 = await p.context().newPage();
    tab2.on("dialog", (d) => d.accept());
    await tab2.route("**/*", (r) =>
      r.request().url().startsWith(origin)
        ? r.fulfill({ contentType: "text/html", body: html })
        : r.abort(),
    );
    await tab2.exposeFunction("readSetting", (k, f) =>
      store2.has(k) ? store2.get(k) : f,
    );
    await tab2.exposeFunction("writeSetting", (k, v) => {
      if (v == null) store2.delete(k);
      else store2.set(k, v);
    });
    await tab2.goto(origin + "?quiz&cpi=remUser");
    await tab2.evaluate(() =>
      Object.assign(GM, { getValue: readSetting, setValue: writeSetting }),
    );
    await tab2.addScriptTag({ content: script });
    await tab2.locator("#fold").click();
    await tab2.locator("summary").first().click();
    await ev(() => (window.delay = 350));
    await click("go");
    await p.waitForFunction(() => calls.length === 1);
    // Revoke from second tab while Q1 is in flight
    await tab2.locator("#forgetKey").click();
    await wait("外部撤销", 6000);
    await p.waitForTimeout(450);
    assert.equal(
      await ev(() => document.querySelectorAll("input:checked").length),
      0,
    );
    assert.deepEqual(await ev(() => trace), []);
    await tab2.close();

    // 3. Storage read error during course mode -> halts cleanly without requesting or submitting
    await open("quiz&delay=60&cpi=remUser");
    await installMemoryStore();
    await authorizeCourse();
    await ev(() => {
      GM.getValue = async () => {
        throw new Error("storage offline");
      };
    });
    await click("go");
    await wait("无法读取扩展存储", 5000);
    assert.equal(await ev(() => calls.length), 0);
    assert.deepEqual(await ev(() => trace), []);

    // 4. This-run-only (auto) mode with in-memory key still works without extension storage
    await open("quiz&delay=60");
    await ev(() => document.querySelector("[data-chapter-id=b]").remove());
    await start("auto");
    await wait("完成 ·", 8000);
    assert.equal(await ev(() => calls.length), 3);
    assert.deepEqual(await ev(() => trace), ["submit"]);

    // 5. Submit-time async auth wait: user edit, stem mutation, stop, revoke must NEVER submit or leave stale lock; normal succeeds
    for (const action of ["edit", "stem", "stop", "revoke", "normal"]) {
      await open("quiz&delay=60&cpi=remUser");
      await ev(() => {
        document.querySelector("[data-chapter-id=b]").remove();
        window.settings = new Map();
        GM.getValue = (k, d) => settings.get(k) ?? d;
        GM.setValue = (k, v) => settings.set(k, v);
      });
      await authorizeCourse();
      await ev(() => {
        const read = GM.getValue;
        GM.getValue = async (k, d) => {
          if (k.startsWith("deepseek:") && area.querySelector("input:checked")) {
            record("auth-wait");
            await new Promise((resolve) => (window.releaseAuth = resolve));
          }
          return read(k, d);
        };
      });
      await click("go");
      await p.waitForFunction(() => !!window.releaseAuth);
      if (action === "edit")
        await p.locator("input[name=q1]").first().click();
      if (action === "stem")
        await ev(
          () => (area.querySelector("h3").innerText = "【单选题】新的题干"),
        );
      if (action === "stop") await click("stop");
      if (action === "revoke") await ev(() => settings.clear());
      await ev(() => releaseAuth());
      if (action === "normal") {
        await wait("完成 ·", 8000);
        assert.ok(await ev(() => trace.includes("submit")));
      } else {
        await p.waitForTimeout(500);
        assert.equal(await ev(() => trace.includes("submit")), false);
        assert.equal(await ev(() => trace.includes("next")), false);
        assert.equal(
          await ev(() => sessionStorage.getItem("lessonflow.pending")),
          null,
        );
        if (action === "edit") {
          assert.equal(
            await ev(() => document.querySelector("input[name=q1]").checked),
            true,
          );
        }
      }
    }
  });
  async function shortPaper(total = 3, query = "quiz") {
    await open(query);
    await p.route("**/ananas/modules/work/index.html", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<iframe src="/mooc-ans/work/doHomeWorkNew?jobid=work-11"></iframe>',
      }),
    );
    await p.route("**/mooc-ans/work/doHomeWorkNew?*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body:
          "<div>章节测验</div><p>题量: " +
          total +
          " 满分: 100</p>" +
          [1, 2, 3]
            .slice(0, total)
            .map(
              (i) =>
                '<div class="TiMu newTiMu"><div class=Zy_TItle>【简答题】测试题' +
                i +
                '</div><iframe src="about:blank" onload="this.contentDocument.body.contentEditable=true"></iframe></div>',
            )
            .join("") +
          '<a class="btnSubmit workBtnIndex" onclick="top.recordSubmit()">提交</a>',
      }),
    );
    await ev(() => {
      window.recordSubmit = () => record("submit");
      area.innerHTML =
        '<div class="ans-attach-ct"><div class="ans-job-icon" aria-label="任务点未完成">任务</div><iframe src="/ananas/modules/work/index.html"></iframe></div>';
      window.paperDoc = () =>
        area.querySelector("iframe").contentDocument?.querySelector("iframe")
          ?.contentDocument;
      window.readBack = () =>
        Array.from(paperDoc().querySelectorAll("iframe"), (f) =>
          f.contentDocument.body.innerText.trim(),
        );
      window.answer = { answer: "测试答案" };
    });
    await p.waitForFunction(
      (count) =>
        paperDoc()?.querySelectorAll(".TiMu").length === count &&
        Array.from(paperDoc().querySelectorAll("iframe")).every(
          (f) => f.contentDocument.body?.isContentEditable,
        ),
      total,
    );
  }
  await test("Short: preview does not change editors", async () => {
    await shortPaper();
    await click("diag");
    assert.match(await p.locator("#info").textContent(), /可解析 3 题/);
    await p.locator("summary").first().click();
    await p.locator("#key").fill("fake-secret");
    await click("preview");
    await wait("预览完成");
    assert.deepEqual(await ev(() => readBack()), ["", "", ""]);
    assert.equal(await ev(() => calls.length), 3);
    assert.deepEqual(await ev(() => calls[1].context), [
      "【简答题】测试题1",
      "【简答题】测试题3",
    ]);
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("Short: fill all three, keep final review", async () => {
    await shortPaper();
    await start("fill");
    await wait("已回填，请核对");
    assert.deepEqual(await ev(() => readBack()), Array(3).fill("测试答案"));
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("Short: preserve existing answer without network", async () => {
    await shortPaper();
    await ev(
      () =>
        (paperDoc().querySelector("iframe").contentDocument.body.textContent =
          "已有答案"),
    );
    await start("auto");
    await wait("已保留原答案");
    assert.deepEqual(await ev(() => readBack()), ["已有答案", "", ""]);
    assert.equal(await ev(() => calls.length), 0);
  });
  async function prepareReview() {
    await shortPaper();
    await p.locator("summary").first().click();
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("auto");
    await click("preview");
    await wait("预览完成");
  }
  await test("Short: only the script fills reviewed text once without new requests", async () => {
    await prepareReview();
    await ev(() => {
      window.answer.answer = "不应再次请求";
    });
    await click("applyReview");
    await wait("读回核对");
    assert.deepEqual(await ev(() => readBack()), Array(3).fill("测试答案"));
    assert.equal(await ev(() => calls.length), 3);
    assert.deepEqual(await ev(() => trace), []);
    assert.equal(await p.locator("#applyReview").isVisible(), false);
  });
  await test("Short: changed stem invalidates preview before any write", async () => {
    await prepareReview();
    await ev(
      () =>
        (paperDoc().querySelectorAll(".Zy_TItle")[2].textContent =
          "【简答题】替换"),
    );
    await click("applyReview");
    await wait("发生变化");
    assert.deepEqual(await ev(() => readBack()), ["", "", ""]);
  });
  await test("Short: edit mode rewrites each original once and never submits", async () => {
    await shortPaper();
    await ev(() => {
      area
        .querySelector(".ans-job-icon")
        .setAttribute("aria-label", "任务点已完成");
      Array.from(paperDoc().querySelectorAll("iframe")).forEach((f, i) => {
        const editor = f.contentDocument.body;
        editor.innerHTML = "<p>原文" + i + "</p>";
        editor.addEventListener("input", () => record(i));
      });
    });
    await click("diag");
    await click("repeatFill");
    await wait("3/3 题原文一致");
    assert.deepEqual(await ev(() => readBack()), ["原文0", "原文1", "原文2"]);
    assert.deepEqual(await ev(() => trace), [0, 1, 2]);
    assert.equal(await ev(() => calls.length), 0);
    await ev(
      () =>
        (paperDoc().querySelectorAll(
          "iframe",
        )[2].contentDocument.body.innerHTML = "<p><b>加粗</b></p>"),
    );
    await click("repeatFill");
    await wait("未改动答案");
    assert.deepEqual(await ev(() => trace), [0, 1, 2]);
  });
  async function abortedChapter() {
    await open();
    await ev(() => {
      document.querySelector("#practice").classList.add("ans-job-finished");
      document
        .querySelector("[data-chapter-id=b]")
        .addEventListener("click", () => {
          area.querySelector("video").play = async () => {
            record("interrupt");
            throw new DOMException("reload", "AbortError");
          };
        });
    });
    await start();
    await wait("等待播放器稳定");
  }
  await test("Restart on the replacement player after navigation", async () => {
    await abortedChapter();
    await ev(() => {
      const old = area.querySelector("video");
      const replacement = old.cloneNode();
      old.replaceWith(replacement);
      bind(replacement);
    });
    await wait("完成 ·");
    assert.deepEqual(await ev(() => trace), [
      "next",
      "interrupt",
      "v3",
      "donev3",
    ]);
  });
  await test("Repeated startup abort stops after one retry", async () => {
    await abortedChapter();
    await wait("请检查播放器后继续");
    assert.deepEqual(await ev(() => trace), ["next", "interrupt", "interrupt"]);
  });
  await test("Player interaction cancels startup retry", async () => {
    await abortedChapter();
    await p.locator("video").click();
    await wait("启动重试已取消");
    assert.deepEqual(await ev(() => trace), ["next", "interrupt"]);
  });
  await test("DeepSeek TXT import, sample and per-page request cap", async () => {
    await open();
    await ev(() => {
      const send = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        window.apiOK =
          o.url === "https://api.deepseek.com/chat/completions" &&
          o.headers.Authorization === "Bearer fake-secret" &&
          JSON.parse(o.data).model === "deepseek-flash";
        return send(o);
      };
    });
    await p.locator("summary").first().click();
    const upload = (value) =>
      p.locator("#keyFile").setInputFiles({
        name: "API.txt",
        mimeType: "text/plain",
        buffer: Buffer.from(value),
      });
    await upload("bad\nsecond-line");
    await wait("密钥文件无效");
    await upload("fake-secret\n");
    await wait("密钥已导入");
    await p.locator("#limit").fill("1");
    await click("test");
    await wait("样题通过");
    assert.equal(await ev(() => window.apiOK), true);
    await p.locator("#mode").selectOption("fill");
    await click("go");
    await wait("达到本页请求上限");
    assert.equal(await ev(() => calls.length), 1);
    await click("stop");
    assert.equal(await p.locator("#key").inputValue(), "");
  });
  await test("Nested work card with shuffled list options and plain text explanation", async () => {
    await open();
    await ev(() => {
      area.innerHTML =
        '<div class="ans-attach-ct"><span class="ans-job-icon ans-job-work" aria-label="任务点未完成">任务</span><iframe class="ans-attach-work" jobid="work1"></iframe></div>';
      const d = area.querySelector("iframe").contentDocument;
      d.title = "章节测验";
      d.body.innerHTML =
        '<form id="form1"><div class="mark_sum">共 1 题</div><div class="TiMu"><h3>【单选题】奇数</h3><ul><li><input type=radio name=q><span class=after>4</span></li><li><input type=radio name=q><span class=after>3</span></li></ul></div></form>';
      window.answer = { explanation: "<img>三是奇数" };
    });
    await start("fill");
    await wait("已回填");
    assert.equal(
      await ev(
        () =>
          area
            .querySelector("iframe")
            .contentDocument.querySelector("input:checked").nextElementSibling
            .textContent,
      ),
      "3",
    );
    assert.match(await p.locator("#answers").textContent(), /<img>三是奇数/);
    assert.equal(await p.locator("#answers img").count(), 0);
  });
  const readerURL =
    "https://readsvr-fanya.sslibrary.com/n/readsvr/book/mooc/mock";
  async function addBook(kind) {
    await p.route(readerURL, (r) =>
      r.fulfill({ contentType: "text/html", body: "<p>mock</p>" }),
    );
    await p.evaluate(
      ({ url, kind }) =>
        new Promise((resolve) => {
          const f = document.createElement("iframe");
          if (kind === "required") f.setAttribute("jobid", "book");
          f.onload = () => resolve();
          f.src = url;
          document.body.append(f);
        }),
      { url: readerURL, kind },
    );
  }
  await test("B01 independent reader allows video but not unconfirmed navigation", async () => {
    await open("hold");
    await addBook();
    await click("diag");
    assert.match(await p.locator("#info").innerText(), /独立资料 1/);
    await start();
    await wait("正在播放");
    await ev(() => {
      document.querySelector("video").dispatchEvent(new Event("ended"));
      document
        .querySelectorAll(".ans-job")
        .forEach((el) => el.classList.add("ans-job-finished"));
    });
    await wait("无法核实目录");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("B02 required reader still blocks", async () => {
    await open("hold");
    await addBook("required");
    await start();
    await wait("框架不可访问");
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("B03 named Chaoxing reader redirect", async () => {
    await open("hold");
    const url = "https://resapi.chaoxing.com/innerurl";
    await p.route(url, (r) =>
      r.fulfill({ contentType: "text/html", body: "reader" }),
    );
    await ev(
      () =>
        new Promise((resolve) => {
          const f = document.createElement("iframe");
          f.name = "bookifame";
          f.className = "ans-attach-online";
          f.src = "https://resapi.chaoxing.com/innerurl";
          f.onload = () => resolve();
          document.body.append(f);
        }),
    );
    await start();
    await wait("正在播放");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("B04 nested PDF preview outside task", async () => {
    await open("hold");
    await p.route("**/ananas/modules/pdf/index.html", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<div class="imglook"><iframe src="/mooc-ans/screen/file/mock" sandbox></iframe></div>',
      }),
    );
    await p.route("**/mooc-ans/screen/file/mock", (r) =>
      r.fulfill({ contentType: "text/html", body: "preview" }),
    );
    await ev(
      () =>
        new Promise((resolve) => {
          const f = document.createElement("iframe");
          f.onload = () => resolve();
          f.src = "/ananas/modules/pdf/index.html";
          document.body.append(f);
        }),
    );
    await click("diag");
    assert.match(await p.locator("#info").innerText(), /独立资料 1/);
    await start();
    await wait("正在播放");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  const interruptPlayback = () =>
    ev(() => {
      const v = document.querySelector("video");
      v.pause();
      v.dispatchEvent(new Event("pause"));
    });
  await test("P01 foreground interruption, one retry then stop", async () => {
    await open("hold");
    await start();
    await interruptPlayback();
    await p.waitForFunction(() => trace.length === 2);
    await interruptPlayback();
    await wait("短时间内再次暂停");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
  });
  const away = () =>
    ev(() => {
      document.hasFocus = () => false;
      window.dispatchEvent(new Event("blur"));
    });
  await test("Pause precedes window blur by 1.2 seconds", async () => {
    await open("hold");
    await start();
    await interruptPlayback();
    await p.waitForTimeout(1200);
    await away();
    await wait("正在播放（后台）");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
  });
  await test("Manual pause before blur stays paused", async () => {
    await open("hold");
    await start();
    await p.locator("video").first().click();
    await interruptPlayback();
    await away();
    await wait("检测到播放器操作");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("Continue adopts manually resumed video and recovers once on blur", async () => {
    await open("hold");
    await start();
    await click("pause");
    await ev(() => document.querySelector("video").play());
    await click("go");
    await wait("正在播放");
    await interruptPlayback();
    await away();
    await wait("正在播放（后台）");
    assert.deepEqual(await ev(() => trace), ["v1", "v1", "v1"]);
  });
  await test("Adopted video respects manual player pause", async () => {
    await open("hold");
    await ev(() => document.querySelector("video").play());
    await start();
    await p.locator("video").first().click();
    await interruptPlayback();
    await away();
    await wait("检测到播放器操作");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("BG05 focus transition and pause without browser events", async () => {
    await open("hold");
    await start();
    await ev(() => {
      document.hasFocus = () => false;
      document.querySelector("video").pause();
    });
    await wait("正在播放（后台）");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
    assert.match(await p.locator("#log").textContent(), /切页时检测到暂停状态/);
  });
  await test("BG06 pause consumed by player still captured", async () => {
    await open("hold");
    await ev(() =>
      document
        .querySelector("video")
        .addEventListener("pause", (e) => e.stopImmediatePropagation()),
    );
    await start();
    await away();
    await interruptPlayback();
    await wait("正在播放（后台）");
    assert.match(await p.locator("#log").textContent(), /收到暂停事件/);
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
  });
  await test("BG07 immediate pause before play promise resolves", async () => {
    await open("hold");
    await ev(() => {
      const v = document.querySelector("video"),
        play = v.play;
      v.play = async () => {
        await play();
        if (trace.length === 1) {
          document.hasFocus = () => false;
          window.dispatchEvent(new Event("blur"));
          v.pause();
          v.dispatchEvent(new Event("pause"));
        }
      };
    });
    await start();
    await wait("正在播放（后台）");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
  });
  await test("BG01 default recovers on blur once, no retry loop", async () => {
    await open("hold");
    await start();
    await away();
    await interruptPlayback();
    await wait("正在播放（后台）");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
    await away();
    await interruptPlayback();
    await wait("短时间内再次暂停");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
  });
  await test("BG02 pause well after leaving tab is not a focus interruption", async () => {
    await open("hold");
    await start();
    await away();
    await p.waitForTimeout(2100);
    await interruptPlayback();
    await wait("回到课程窗口");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("BG03 PiP toggle and user pause", async () => {
    await open("hold");
    await start();
    await ev(() => {
      const v = document.querySelector("video");
      Object.defineProperty(document, "pictureInPictureEnabled", {
        value: true,
      });
      Object.defineProperty(document, "pictureInPictureElement", {
        value: null,
        writable: true,
      });
      v.requestPictureInPicture = async () => {
        document.pictureInPictureElement = v;
      };
      document.exitPictureInPicture = async () => {
        document.pictureInPictureElement = null;
      };
    });
    await click("picture");
    await expectInfo("picture", "退出画中画");
    await click("picture");
    await expectInfo("picture", "画中画");
    await click("picture");
    await away();
    await interruptPlayback();
    await wait("视频已暂停");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("BG04 native media after simulated focus loss", async () => {
    await open();
    await p.evaluate(
      (src) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="clip"><video muted playsinline></video></div>';
        const v = area.querySelector("video");
        v.addEventListener("playing", () => record("playing"));
        v.addEventListener(
          "playing",
          () =>
            setTimeout(() => {
              document.hasFocus = () => false;
              window.dispatchEvent(new Event("blur"));
              v.pause();
            }, 100),
          { once: true },
        );
        v.onended = () => {
          record("ended");
          v.parentElement.classList.add("ans-job-finished");
        };
        v.src = src;
      },
      "data:video/mp4;base64," +
        readFileSync("tests/sample.mp4").toString("base64"),
    );
    await start();
    await wait("完成 ·", 8000);
    assert.deepEqual(await ev(() => trace), ["playing", "playing", "ended"]);
  });
  await test("P02 background interruption waits for focus when disabled", async () => {
    await open("hold");
    await p.locator("summary").first().click();
    await p.locator("#background").uncheck();
    await start();
    await ev(() => {
      document.hasFocus = () => false;
      window.dispatchEvent(new Event("blur"));
    });
    await interruptPlayback();
    await wait("回到课程窗口");
    await p.waitForTimeout(2700);
    assert.deepEqual(await ev(() => trace), ["v1"]);
    await ev(() => (document.hasFocus = () => true));
    await p.waitForFunction(() => trace.length === 2);
  });
  await test("P03 user pause stays paused", async () => {
    await open("hold");
    await start();
    await ev(() => {
      let v = document.querySelector("video");
      v.onclick = () => {
        v.pause();
        v.dispatchEvent(new Event("pause"));
      };
    });
    await p.locator("video").first().click();
    await wait("检测到播放器操作");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("P04 verification blocks pending recovery", async () => {
    await open("hold");
    await start();
    await interruptPlayback();
    await wait("等待播放器恢复");
    await ev(() =>
      document.body.insertAdjacentHTML(
        "beforeend",
        "<div role=dialog>验证</div>",
      ),
    );
    await wait("请检查登录");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("P05 recovery disabled", async () => {
    await open("hold");
    await p.locator("summary").first().click();
    await p.locator("#recover").uncheck();
    await start();
    await interruptPlayback();
    await wait("视频已暂停");
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("P06 WebKit native media interruption and natural completion", async () => {
    await open();
    await p.evaluate(
      (src) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="clip"><video muted playsinline></video></div>';
        const v = area.querySelector("video");
        v.addEventListener("playing", () => record("playing"));
        v.addEventListener("playing", () => setTimeout(() => v.pause(), 140), {
          once: true,
        });
        v.onended = () => {
          record("ended");
          v.parentElement.classList.add("ans-job-finished");
        };
        v.src = src;
      },
      "data:video/mp4;base64," +
        readFileSync("tests/sample.mp4").toString("base64"),
    );
    await start();
    await wait("完成 ·", 9000);
    assert.deepEqual(await ev(() => trace), ["playing", "playing", "ended"]);
  });
  await test("Stability: offline wait and bounded recovery on online without hijacking manual pause", async () => {
    await open("hold");
    await start();
    await wait("正在播放");
    await ev(() => {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => false,
      });
      window.dispatchEvent(new Event("offline"));
      const v = document.querySelector("video");
      v.pause();
      v.dispatchEvent(new Event("pause"));
    });
    await wait("网络已断开", 5000);
    assert.deepEqual(await ev(() => trace), ["v1"]);
    await ev(() => {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => true,
      });
      window.dispatchEvent(new Event("online"));
    });
    await wait("正在播放", 6000);
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);

    // Manual pause while offline must NEVER be hijacked when back online
    await open("hold");
    await start();
    await wait("正在播放");
    await p.locator("video").first().click();
    await ev(() => {
      const v = document.querySelector("video");
      v.pause();
      v.dispatchEvent(new Event("pause"));
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => false,
      });
      window.dispatchEvent(new Event("offline"));
    });
    await wait("检测到播放器操作", 5000);
    await ev(() => {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => true,
      });
      window.dispatchEvent(new Event("online"));
    });
    await p.waitForTimeout(400);
    assert.deepEqual(await ev(() => trace), ["v1"]);
  });
  await test("Stability: system wake / freeze jump re-verifies active task and recovers once", async () => {
    await open("hold");
    await start();
    await wait("正在播放");
    await ev(() => {
      const origNow = Date.now;
      let offset = 0;
      Date.now = () => origNow() + offset;
      setTimeout(() => {
        offset = 15000;
        const v = document.querySelector("video");
        v.pause();
        v.dispatchEvent(new Event("pause"));
      }, 150);
    });
    await wait("正在播放", 6000);
    await p.waitForFunction(() => trace.length === 2, null, { timeout: 6000 });
    assert.match(await p.locator("#log").textContent(), /系统唤醒|后台冻结/);
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
  });
  await test("Stability: source switch rebinds cleanly without duplicate listeners and keeps manual speed", async () => {
    await speedPage("hold");
    await ev(() => {
      menu(v1, [1, 1.25, 2]);
      window.mockSrc = "https://mooc1.chaoxing.com/v-720p.mp4";
      Object.defineProperty(v1.querySelector("video"), "currentSrc", {
        configurable: true,
        get: () => window.mockSrc,
      });
    });
    await speedOn();
    await start();
    await expectInfo("rateInfo", "实际 2×");
    await ev(() => (v1.querySelector("video").playbackRate = 1.25));
    await expectInfo("rateInfo", "实际 1.25×");
    await ev(() => {
      const v = v1.querySelector("video");
      window.mockSrc = "https://mooc1.chaoxing.com/v-1080p.mp4";
      v.dispatchEvent(new Event("loadedmetadata"));
    });
    await p.waitForTimeout(600);
    assert.equal(await ev(() => v1.querySelector("video").playbackRate), 1.25);
    assert.match(await p.locator("#log").textContent(), /媒体源切换/);
  });
  await test("Stability: adaptive scan reduces polling during steady playback and wakes on DOM change", async () => {
    await open("hold");
    await ev(() => document.querySelector("[data-chapter-id=b]").remove());
    await start();
    await wait("正在播放");
    await click("diag");
    const beforeMatch = (await p.locator("#info").textContent()).match(
      /扫描\s*(\d+)\s*次/,
    );
    assert.ok(beforeMatch, "diag should report scan count");
    const beforeCount = Number(beforeMatch[1]);
    await p.waitForTimeout(1600);
    await click("diag");
    const afterMatch = (await p.locator("#info").textContent()).match(
      /扫描\s*(\d+)\s*次/,
    );
    const delta = Number(afterMatch[1]) - beforeCount;
    assert.ok(
      delta <= 4,
      "expected adaptive scan <= 4 scans in 1.6s steady playback, got " + delta,
    );
    // DOM completion wakes promptly
    await ev(() => {
      const v = document.querySelector("video");
      v.dispatchEvent(new Event("ended"));
      v.parentElement.classList.add("ans-job-finished");
      document.querySelector("#v2").classList.add("ans-job-finished");
      document.querySelector("#practice").classList.add("ans-job-finished");
    });
    await wait("完成 ·", 3000);
  });
  await test("Stability: optional notifications never auto-request permission, fallback to panel when denied", async () => {
    // 1. Default off & never auto-request permission
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      document.querySelector("#v2").classList.add("ans-job-finished");
      document.querySelector("#practice").classList.add("ans-job-finished");
      window.notifLogs = [];
      window.reqCalls = 0;
      window.Notification = class MockNotification {
        static permission = "default";
        static async requestPermission() {
          window.reqCalls++;
          return (MockNotification.permission = "granted");
        }
        constructor(title, opts) {
          window.notifLogs.push({ title, body: opts?.body || "" });
        }
      };
    });
    await start();
    await wait("完成 ·", 6000);
    assert.equal(await ev(() => window.reqCalls), 0);
    assert.equal(await ev(() => window.notifLogs.length), 0);

    // 2. Denied permission: no auto-request, shows inline panel alert on completion/error
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      document.querySelector("#v2").classList.add("ans-job-finished");
      document.querySelector("#practice").classList.add("ans-job-finished");
      window.notifLogs = [];
      window.reqCalls = 0;
      window.Notification = class MockNotification {
        static permission = "denied";
        static async requestPermission() {
          window.reqCalls++;
          return "denied";
        }
        constructor(title, opts) {
          window.notifLogs.push({ title, body: opts?.body || "" });
        }
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#notify").check();
    assert.equal(await ev(() => window.reqCalls), 0);
    assert.match(await p.locator("#notifyHint").textContent(), /拒绝|不支持/);
    await click("go");
    await wait("完成 ·", 6000);
    assert.equal(await ev(() => window.reqCalls), 0);
    assert.equal(await ev(() => window.notifLogs.length), 0);
    assert.equal(await p.locator("#notifyBanner").isVisible(), true);
    assert.match(await p.locator("#notifyBanner").textContent(), /完成/);

    // 3. Explicit user request button grants permission and sends sanitized notification
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      document.querySelector("#v2").classList.add("ans-job-finished");
      document.querySelector("#practice").classList.add("ans-job-finished");
      window.notifLogs = [];
      window.reqCalls = 0;
      window.Notification = class MockNotification {
        static permission = "default";
        static async requestPermission() {
          window.reqCalls++;
          MockNotification.permission = "granted";
          return "granted";
        }
        constructor(title, opts) {
          window.notifLogs.push({ title, body: opts?.body || "" });
        }
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#notify").check();
    assert.equal(await ev(() => window.reqCalls), 0);
    await click("requestNotify");
    await p.waitForFunction(() => window.reqCalls === 1);
    await click("go");
    await wait("完成 ·", 6000);
    assert.equal(await ev(() => window.notifLogs.length), 1);
    assert.match(await ev(() => window.notifLogs[0].body), /完成/);
  });
  await test("S21 3x/4x/5x, platform reset and closed menu", async () => {
    await speedPage("hold&long");
    await ev(() => menu(v1, [1, 1.5, 2]));
    await p.locator("#targetRate").selectOption("3");
    await speedOn();
    await start();
    await expectInfo("rateInfo", "实际 3×");
    for (const rate of ["4", "5"]) {
      await p.locator("#targetRate").selectOption(rate);
      await expectInfo("rateInfo", "实际 " + rate + "×");
    }
    await expectInfo("time", "预计还需 9:00");
    await ev(() => (v1.querySelector("video").playbackRate = 1));
    await p.waitForTimeout(650);
    assert.equal(await ev(() => v1.querySelector("video").playbackRate), 1);
    await ev(() =>
      v1
        .querySelector(".vjs-playback-rate")
        .setAttribute("aria-disabled", "true"),
    );
    await p.locator("#targetRate").selectOption("3");
    await expectInfo("speedHint", "未开放");
    assert.equal(await ev(() => v1.querySelector("video").playbackRate), 1);
  });
  await test("S22 WebKit native 5x reaches ended without seeking", async () => {
    await speedPage();
    await p.evaluate(
      (src) => {
        area.innerHTML =
          "<div class=ans-job id=movie><video muted playsinline></video></div>";
        document.querySelector("[data-chapter-id=b]").remove();
        const v = area.querySelector("video");
        menu(area.firstChild, [1, 1.5, 2]);
        v.src = src;
        v.onseeking = () => record("seek");
        v.onended = () => {
          record(v.playbackRate);
          v.parentElement.classList.add("ans-job-finished");
        };
      },
      "data:video/mp4;base64," +
        readFileSync("tests/sample.mp4").toString("base64"),
    );
    await p.locator("#targetRate").selectOption("5");
    await speedOn();
    await start();
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), [5]);
  });
  await test("S23 course preferences survive reload, disabled on other course", async () => {
    await speedPage();
    await ev(() => {
      GM.setValue = (k, v) => sessionStorage.setItem(k, JSON.stringify(v));
    });
    await p.locator("#targetRate").selectOption("5");
    await speedOn();
    await p.reload();
    await ev(
      () =>
        (GM.getValue = (k, f) => JSON.parse(sessionStorage.getItem(k)) || f),
    );
    await inject();
    assert.equal(await p.locator("#targetRate").inputValue(), "5");
    assert.equal(await p.locator("#autoSpeed").isChecked(), true);
    await p.reload();
    await ev(() => {
      document.querySelector("#courseId").value = "c2";
      GM.getValue = (k, f) => JSON.parse(sessionStorage.getItem(k)) || f;
    });
    await inject();
    assert.equal(await p.locator("#autoSpeed").isChecked(), false);
  });
  await test("S14 optional speed, time estimate, target and reset", async () => {
    await speedPage("hold&long");
    await ev(() => menu(v1, [1, 1.25, 1.5, 2]));
    await start();
    assert.deepEqual(await ev(() => speeds), []);
    await speedOn();
    await expectInfo("rateInfo", "实际 2×");
    await expectInfo("time", "预计还需 22:30");
    await ev(() => {
      const v = v1.querySelector("video");
      Object.defineProperty(v, "currentTime", { value: 900 });
      v.dispatchEvent(new Event("timeupdate"));
    });
    await expectInfo("time", "预计还需 15:00");
    await p.locator("#targetRate").selectOption("1.75");
    await expectInfo("rateInfo", "实际 1.5×");
    await p.locator("#autoSpeed").uncheck();
    await click("normalRate");
    assert.deepEqual(await ev(() => speeds), [2, 1.5, 1]);
  });
  await test("S15 per-video fallback", async () => {
    await speedPage();
    await ev(() => {
      menu(v1, [1, 1.5]);
      menu(v2, [1, 2]);
    });
    await speedOn();
    await start();
    await expectInfo("rateInfo", "实际 1.5×");
    await ev(() => {
      v1.querySelector("video").dispatchEvent(new Event("ended"));
      v1.classList.add("ans-job-finished");
    });
    await expectInfo("rateInfo", "实际 2×");
    assert.deepEqual(await ev(() => speeds), [1.5, 2]);
  });
  await test("S16 missing, disabled and late choices", async () => {
    await speedPage();
    await speedOn();
    await start();
    await expectInfo("speedHint", "未识别");
    await ev(() => menu(v1, [1, 2]).setAttribute("aria-disabled", "true"));
    await expectInfo("speedHint", "未开放");
    assert.deepEqual(await ev(() => speeds), []);
    await ev(() =>
      v1.querySelector(".vjs-playback-rate").removeAttribute("aria-disabled"),
    );
    await expectInfo("rateInfo", "实际 2×");
    assert.deepEqual(await ev(() => speeds), [2]);
  });
  await test("S17 manual override survives replacement, no speed fight", async () => {
    await speedPage();
    await ev(() => menu(v1, [1, 1.25, 2]));
    await speedOn();
    await start();
    await ev(() => (v1.querySelector("video").playbackRate = 1.25));
    await expectInfo("rateInfo", "实际 1.25×");
    await ev(() => {
      const v = document.createElement("video");
      v1.querySelector("video").replaceWith(v);
      bind(v);
    });
    await p.waitForFunction(() => speeds.length === 2);
    await ev(() => (v1.querySelector("video").playbackRate = 1));
    await expectInfo("rateInfo", "实际 1×");
    await p.waitForTimeout(550);
    assert.deepEqual(await ev(() => speeds), [2, 1.25]);
  });
  await test("S18 no late speed after disable or stop", async () => {
    await speedPage();
    await speedOn();
    await start();
    await p.locator("#autoSpeed").uncheck();
    await ev(() => menu(v1, [1, 2]));
    await p.waitForTimeout(500);
    await click("stop");
    await ev(() =>
      v1.querySelector("video").dispatchEvent(new Event("loadedmetadata")),
    );
    assert.deepEqual(await ev(() => speeds), []);
  });
  await test("S19 unknown duration and transient pause", async () => {
    await speedPage("unknown&hold");
    await start();
    await expectInfo("time", "读取中");
    await ev(() => document.querySelector("video").pause());
    await wait("等待播放器恢复");
    await ev(() => document.querySelector("video").play());
    await wait("正在播放");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
    assert.doesNotMatch(await p.locator("#time").textContent(), /NaN|Infinity/);
  });
  await test("S20 wait for delayed platform marker at 2x", async () => {
    await speedPage("delay=5000");
    await ev(() => menu(v1, [1, 2]));
    await speedOn();
    await start();
    await wait("等待本节视频完成标志");
    assert.deepEqual(await ev(() => trace), ["v1"]);
    await p.waitForFunction(() => trace.includes("v2"), null, {
      timeout: 7500,
    });
    assert.deepEqual(await ev(() => trace), ["v1", "donev1", "v2"]);
    assert.deepEqual(await ev(() => speeds), [2]);
  });
  await test("T14 Safari card mapping and chapter name click", async () => {
    await card();
    await click("diag");
    assert.match(
      await p.locator("#info").innerText(),
      /任务 1 · 视频 1[\s\S]+待播放 1[\s\S]+下一节 已定位/,
    );
    assert.deepEqual(await ev(() => trace), []);
    await start();
    await p.waitForFunction(() => trace.length === 1);
    await ev(() => {
      area.firstChild.contentDocument
        .querySelector(".ans-job-icon")
        .setAttribute("aria-label", "任务点已完成");
      area.firstChild.contentDocument
        .querySelector("iframe")
        .contentDocument.querySelector("video")
        .dispatchEvent(new Event("ended"));
      document.querySelector(".jobUnfinishCount").value = "0";
    });
    await p.waitForFunction(() => trace.length === 2);
    assert.deepEqual(await ev(() => trace), ["play", "link"]);
  });
  await test("T16 early completion, delayed catalog and exactly one transition", async () => {
    await card();
    await ev(() => {
      const v = area.firstChild.contentDocument
        .querySelector("iframe")
        .contentDocument.querySelector("video");
      v.pause = () => record("pause");
    });
    await start();
    await p.waitForFunction(() => trace.length === 1);
    await ev(() =>
      area.firstChild.contentDocument
        .querySelector(".ans-job-icon")
        .setAttribute("aria-label", "任务点已完成"),
    );
    await wait("等待视频自然结束");
    assert.deepEqual(await ev(() => trace), ["play"]);
    await ev(() =>
      area.firstChild.contentDocument
        .querySelector("iframe")
        .contentDocument.querySelector("video")
        .dispatchEvent(new Event("ended")),
    );
    await wait("等待目录更新");
    assert.deepEqual(await ev(() => trace), ["play"]);
    await ev(() => (document.querySelector(".jobUnfinishCount").value = "0"));
    await wait("等待新章节标识");
    assert.deepEqual(await ev(() => trace.filter((x) => x === "link")), [
      "link",
    ]);
  });
  await test("T15 unknown marker or remaining chapter tasks", async () => {
    await card();
    await ev(() =>
      area.firstChild.contentDocument
        .querySelector(".ans-job-icon")
        .removeAttribute("aria-label"),
    );
    await click("diag");
    assert.match(await p.locator("#info").innerText(), /未识别/);
    await ev(() =>
      area.firstChild.contentDocument
        .querySelector(".ans-job-icon")
        .setAttribute("aria-label", "任务点已完成"),
    );
    await start();
    await wait("目录仍有未完成任务");
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("Native WebKit MP4 playback and platform confirmation", async () => {
    await open();
    await p.evaluate(
      (src) => {
        area.innerHTML =
          "<div class=ans-job id=movie><video muted playsinline></video></div>";
        document.querySelector("[data-chapter-id=b]").remove();
        const v = document.querySelector("video");
        v.src = src;
        v.onended = () => {
          record("native-ended");
          setTimeout(() => v.parentNode.classList.add("ans-job-finished"), 320);
        };
      },
      "data:video/mp4;base64," +
        readFileSync("tests/sample.mp4").toString("base64"),
    );
    await start();
    await wait("完成 ·", 7000);
    assert.deepEqual(await ev(() => trace), ["native-ended"]);
  });
  await test("T07 preserve user's answer during request", async () => {
    await open();
    await ev(() => (window.delay = 700));
    await start("auto");
    await p.locator("input[name=q1]").first().check();
    await wait("人工选择发生变化");
    assert.equal(
      await ev(() => document.querySelector("input[name=q1]").checked),
      true,
    );
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("T11 second tab and lost key", async () => {
    await open();
    await ev(() => (window.delay = 2000));
    await start("fill");
    const tab = await p.context().newPage();
    await tab.route("**/*", (r) =>
      r.fulfill({ contentType: "text/html", body: html }),
    );
    await tab.goto(origin + "?quiz");
    await tab.addScriptTag({ content: script });
    assert.equal(await tab.locator("#state").textContent(), "待机");
    await tab.close();
    await p.reload();
    await ev(() => (GM.getValue = async () => ({ mode: "fill" })));
    await inject();
    await wait("重新输入密钥");
    assert.equal(await ev(() => calls.length), 0);
  });
  await test("Continuous: two chapters, fresh requests and one submission each", async () => {
    await open("continuous");
    await ev(() => {
      const fresh = area.querySelector("#practice").cloneNode(true);
      fresh.id = "quizB";
      fresh.querySelector(".Zy_TItle").append("第二节");
      const next = document.querySelector("[data-chapter-id=b]");
      next.addEventListener("click", () => {
        area.prepend(fresh);
        fresh.querySelector("button").onclick = () => {
          record("submitB");
          setTimeout(() => {
            fresh.classList.add("ans-job-finished");
            record("doneB");
          }, 400);
        };
      });
      const request = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        record("api");
        return request(o);
      };
    });
    await start("auto");
    await wait("完成 ·", 15000);
    assert.deepEqual(await ev(() => trace), [
      "v1",
      "donev1",
      "v2",
      "donev2",
      "api",
      "api",
      "api",
      "submit",
      "next",
      "v3",
      "donev3",
      "api",
      "api",
      "api",
      "submitB",
      "doneB",
    ]);
    assert.match(await ev(() => calls[3].stem), /第二节/);
    assert.equal(
      await ev(() => sessionStorage.getItem("lessonflow.pending")),
      null,
    );
  });
  await test("T01 T09 delayed confirmation and single submission", async () => {
    await open("delay=5000");
    await start("auto");
    await wait("完成 ·", 23000);
    assert.deepEqual(await ev(() => trace), [
      "v1",
      "donev1",
      "v2",
      "donev2",
      "submit",
      "next",
      "v3",
      "donev3",
    ]);
  });
  await test("T02 nested documents and duplicate events", async () => {
    await open("replace");
    await ev(() => {
      for (let i = 0; i < 2; i++)
        document.body.append(document.createElement("iframe"));
      const f = document.querySelector("iframe");
      const v = document.querySelector("video");
      v.parentElement.append(f);
      f.contentDocument.body.append(v);
    });
    await click("diag");
    assert.match(await p.locator("#info").innerText(), /文档 3/);
    await start();
    await wait("请手动完成");
    assert.deepEqual(await ev(() => trace), ["v1", "donev1", "v2", "donev2"]);
  });
  await test("T03 autoplay denied, manual pause", async () => {
    await open("deny&hold");
    await start();
    await wait("点此播放");
    await click("go");
    await ev(() => document.querySelector("video").pause());
    await wait("视频已暂停");
    assert.deepEqual(await ev(() => trace), ["v1", "v1"]);
  });
  await test("T04 unknown end", async () => {
    await open();
    await ev(() => {
      document.querySelector("#coursetree").removeAttribute("data-complete");
      document.querySelector("[data-chapter-id=b]").remove();
      document.querySelector("#practice").classList.add("ans-job-finished");
    });
    await start();
    await wait("目录状态不明");
  });
  await test("T05 manual", async () => {
    await open();
    await start();
    await wait("请手动完成");
    await p.locator("#practice button").click();
    await wait("完成 ·");
    assert.equal(await ev(() => calls.length), 0);
  });
  await test("T06 T13 labels, privacy and fill only", async () => {
    await open();
    await start("fill");
    await wait("已回填");
    await click("diag");
    assert.deepEqual(
      await ev(() =>
        Array.from(
          document.querySelectorAll("input:checked"),
          (e) => e.parentElement.innerText,
        ),
      ),
      ["4", "6", "8", "正确"],
    );
    assert.equal(await ev(() => trace.length), 0);
    assert.deepEqual(await ev(() => Object.keys(calls[0])), [
      "id",
      "type",
      "stem",
      "options",
    ]);
    assert.doesNotMatch(
      (await p.locator("#log").textContent()) +
        (await p.locator("#info").textContent()) +
        (await ev(() => JSON.stringify(sessionStorage))),
      /fake-secret|样题/,
    );
  });
  await test("T13 actual exported diagnostic file and request payload sanitization", async () => {
    await open("quiz&cpi=998877&clazzid=776655&studentName=TestUser");
    await ev(() => {
      document.querySelector(".TiMu h3").textContent = "【单选题】敏感题干XYZ";
      window.rawRequests = [];
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        window.rawRequests.push({
          url: o.url,
          headers: Object.keys(o.headers || {}),
          body: JSON.parse(o.data),
        });
        return origGM(o);
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-fake-t13-secret-999");
    await p.locator("#mode").selectOption("fill");
    await click("go");
    await wait("已回填", 8000);
    await click("diag");
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      click("export"),
    ]);
    assert.equal(download.suggestedFilename(), "lessonflow-diagnostics.txt");
    const filePath = await download.path();
    const downloadedText = readFileSync(filePath, "utf8");
    assert.match(downloadedText, /采样时间/);
    assert.match(downloadedText, /可读文档/);
    assert.doesNotMatch(
      downloadedText,
      /sk-fake-t13-secret-999|敏感题干XYZ|TestUser|998877|776655|Authorization/i,
    );
    const reqs = await ev(() => window.rawRequests);
    assert.equal(reqs.length, 3);
    assert.equal(reqs[0].url, "https://api.deepseek.com/chat/completions");
    const payloadStr = JSON.stringify(reqs[0].body);
    assert.doesNotMatch(
      payloadStr,
      /sk-fake-t13-secret-999|TestUser|998877|776655|studentstudy/i,
    );
    assert.doesNotMatch(
      await ev(() => JSON.stringify([sessionStorage, localStorage])),
      /sk-fake-t13-secret-999|敏感题干XYZ/,
    );

    // R4: locked task with synthetic DOM ID, retry + error branches must NOT leak raw DOM ID or stems into exported file
    await open("quiz&cpi=998877");
    await ev(() => {
      area.firstElementChild.id = "job-FAKEUSER998877";
      area.firstElementChild.classList.add("locked");
    });
    await click("diag");
    const [lockedDownload] = await Promise.all([
      p.waitForEvent("download"),
      click("export"),
    ]);
    const lockedText = readFileSync(await lockedDownload.path(), "utf8");
    assert.match(lockedText, /第 1 项任务（测验）已锁定/);
    assert.doesNotMatch(lockedText, /FAKEUSER998877|job-FAKEUSER998877/);

    // Retry + error branch export sanitization
    await open("quiz");
    await ev(() => {
      document.querySelector(".TiMu h3").textContent = "【单选题】重试敏感题干888";
      window.empty = true;
    });
    await start("fill");
    await wait("已重试 3 次", 10000);
    await click("diag");
    const [retryDownload] = await Promise.all([
      p.waitForEvent("download"),
      click("export"),
    ]);
    const retryText = readFileSync(await retryDownload.path(), "utf8");
    assert.match(retryText, /准备重试/);
    assert.doesNotMatch(retryText, /重试敏感题干888|fake-secret|Authorization/i);
  });
  await test("Retry: only retry the uncertain short answer, accept fourth attempt", async () => {
    await shortPaper();
    await ev(() => {
      const request = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        window.answer = {
          answer: "测试答案",
          uncertain: calls.length >= 1 && calls.length <= 3,
        };
        return request(o);
      };
    });
    await start("fill");
    await wait("已回填，请核对", 10000);
    assert.deepEqual(await ev(() => calls.map((q) => q.id)), [
      "q1",
      "q2",
      "q2",
      "q2",
      "q2",
      "q3",
    ]);
    assert.deepEqual(await ev(() => readBack()), Array(3).fill("测试答案"));
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("Retry: exhausted invalid answers never submit", async () => {
    await shortPaper();
    await ev(() => (window.answer = { answer: "  " }));
    await start("auto");
    await wait("已重试 3 次", 10000);
    assert.equal(await ev(() => calls.length), 4);
    assert.deepEqual(await ev(() => readBack()), ["", "", ""]);
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("Retry: stop during backoff cancels next request", async () => {
    await open();
    await ev(() => (window.empty = true));
    await start("auto");
    await wait("准备重试");
    await click("stop");
    await p.waitForTimeout(700);
    assert.equal(await ev(() => calls.length), 1);
  });
  await test("Retry: page budget applies to retries", async () => {
    await open();
    await ev(() => (window.empty = true));
    await p.locator("#limit").evaluate((el) => (el.value = "1"));
    await start("auto");
    await wait("达到本页请求上限");
    assert.equal(await ev(() => calls.length), 1);
  });
  await test("QuizV2: mixed paper (single, multiple, judge, short) shuffled order fill and auto", async () => {
    await open("delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="mixedQuiz"><div class="chapter-practice" data-total="4">' +
        '<div class="TiMu"><h3 class="Zy_TItle">【判断题】地球绕太阳公转</h3><label><input name="mq1" type="radio">正确</label><label><input name="mq1" type="radio">错误</label></div>' +
        '<div class="TiMu"><h3 class="Zy_TItle">【简答题】简述水的三态</h3><div class="short-editor" contenteditable="true"></div></div>' +
        '<div class="questionLi"><h3 class="Zy_TItle">【多选题】以下属于偶数的是</h3><label><input name="mq3" type="checkbox">2</label><label><input name="mq3" type="checkbox">3</label><label><input name="mq3" type="checkbox">4</label></div>' +
        '<div class="questionLi"><h3 class="Zy_TItle">【单选题】1+1等于</h3><label><input name="mq4" type="radio">1</label><label><input name="mq4" type="radio">2</label></div>' +
        '<button type="submit">提交</button></div></div>';
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        const q = JSON.parse(JSON.parse(o.data).messages[1].content);
        calls.push(q);
        const a =
          q.type === "short"
            ? { id: q.id, answer: "固态、液态、气态", uncertain: false }
            : q.type === "judge"
              ? { id: q.id, selected: ["o1"], uncertain: false, explanation: "正确" }
              : q.type === "multiple"
                ? { id: q.id, selected: ["o1", "o3"], uncertain: false, explanation: "2和4" }
                : { id: q.id, selected: ["o2"], uncertain: false, explanation: "2" };
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify(a) } }],
                usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
              }),
            }),
          10,
        );
        return { abort() {} };
      };
      area.querySelector("button[type=submit]").onclick = () => {
        record("submitMixed");
        setTimeout(() => {
          document.getElementById("mixedQuiz").classList.add("ans-job-finished");
          record("doneMixed");
        }, 80);
      };
    });
    await start("fill");
    await wait("已回填，请核对", 8000);
    assert.deepEqual(await ev(() => trace), []);
    assert.equal(
      await ev(() => area.querySelector(".short-editor").innerText.trim()),
      "固态、液态、气态",
    );
    assert.deepEqual(
      await ev(() =>
        Array.from(
          area.querySelectorAll("input:checked"),
          (e) => e.parentElement.innerText.trim(),
        ),
      ),
      ["正确", "2", "4", "2"],
    );
    // Clear and run auto mode
    await click("stop");
    await ev(() => {
      area.querySelector(".short-editor").textContent = "";
      area.querySelectorAll("input:checked").forEach((i) => (i.checked = false));
    });
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("完成 ·", 10000);
    assert.deepEqual(await ev(() => trace), ["submitMixed", "doneMixed"]);
  });
  await test("QuizV2: explicit reasons for missing stem, garbled text, image and unknown type without API calls", async () => {
    const cases = [
      [
        () => {
          document.querySelector(".TiMu h3").textContent = "【单选题】";
        },
        "题干缺失",
      ],
      [
        () => {
          document.querySelector(".TiMu h3").textContent =
            "【单选题】\uE001\uE002\uFFFD乱码测试";
        },
        "乱码",
      ],
      [
        () => {
          document.querySelector(".TiMu h3").append(new Image());
        },
        "图片",
      ],
      [
        () => {
          document.querySelector(".TiMu h3").textContent =
            "【连线题】请将左右两侧匹配";
        },
        "未知题型",
      ],
    ];
    for (const [mutate, expectedMsg] of cases) {
      await open();
      await ev(mutate);
      await start("auto");
      await wait(expectedMsg, 5000);
      assert.equal(await ev(() => calls.length), 0);
      assert.deepEqual(await ev(() => trace), []);
    }
  });
  await test("QuizV2: resume from failed question without re-requesting earlier verified questions", async () => {
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      window.failQ2 = true;
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        const q = JSON.parse(JSON.parse(o.data).messages[1].content);
        if (q.id === "q2" && window.failQ2) {
          calls.push(q);
          setTimeout(() => o.onload({ status: 200, responseText: "" }), 10);
          return { abort() {} };
        }
        return origGM(o);
      };
    });
    await start("auto");
    await wait("已重试 3 次", 10000);
    assert.deepEqual(await ev(() => calls.map((q) => q.id)), [
      "q1",
      "q2",
      "q2",
      "q2",
      "q2",
    ]);
    assert.deepEqual(await ev(() => trace), []);
    // Now fix Q2 and continue -> must NOT re-request q1!
    await ev(() => (window.failQ2 = false));
    await click("go");
    await wait("完成 ·", 10000);
    assert.deepEqual(await ev(() => calls.map((q) => q.id)), [
      "q1",
      "q2",
      "q2",
      "q2",
      "q2",
      "q2",
      "q3",
    ]);
    assert.deepEqual(await ev(() => trace), ["submit"]);
    assert.doesNotMatch(
      await ev(() => JSON.stringify([sessionStorage, localStorage])),
      /样题|o2/,
    );
  });
  await test("QuizV2: cache invalidated on stem change, manual edit, and stop", async () => {
    // 1. Stem change invalidates cache -> q1 is re-requested
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      window.failQ2 = true;
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        const q = JSON.parse(JSON.parse(o.data).messages[1].content);
        if (q.id === "q2" && window.failQ2) {
          calls.push(q);
          setTimeout(() => o.onload({ status: 200, responseText: "" }), 10);
          return { abort() {} };
        }
        return origGM(o);
      };
    });
    await start("fill");
    await wait("已重试 3 次", 10000);
    assert.equal(await ev(() => calls.filter((q) => q.id === "q1").length), 1);
    await ev(() => {
      window.failQ2 = false;
      document.querySelector(".TiMu h3").textContent = "【单选题】改题后的样题1";
    });
    await click("go");
    await wait("已回填", 10000);
    assert.equal(await ev(() => calls.filter((q) => q.id === "q1").length), 2);

    // 2. Manual edit before resume invalidates cache & preserves manual edit
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      window.failQ2 = true;
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        const q = JSON.parse(JSON.parse(o.data).messages[1].content);
        if (q.id === "q2" && window.failQ2) {
          calls.push(q);
          setTimeout(() => o.onload({ status: 200, responseText: "" }), 10);
          return { abort() {} };
        }
        return origGM(o);
      };
    });
    await start("auto");
    await wait("已重试 3 次", 10000);
    await ev(() => (window.failQ2 = false));
    await p.locator("input[name=q1]").first().check();
    await click("go");
    await wait("存在冲突", 8000);
    assert.deepEqual(await ev(() => trace), []);

    // 3. Stop clears cache
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      window.failQ2 = true;
      const origGM = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        const q = JSON.parse(JSON.parse(o.data).messages[1].content);
        if (q.id === "q2" && window.failQ2) {
          calls.push(q);
          setTimeout(() => o.onload({ status: 200, responseText: "" }), 10);
          return { abort() {} };
        }
        return origGM(o);
      };
    });
    await start("fill");
    await wait("已重试 3 次", 10000);
    await click("stop");
    await ev(() => (window.failQ2 = false));
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("fill");
    await click("go");
    await wait("已回填", 10000);
    assert.equal(await ev(() => calls.filter((q) => q.id === "q1").length), 2);
  });
  await test("QuizV2: four-stage submission lifecycle (initiated, confirmed, received, completed)", async () => {
    await shortPaper(1);
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      window.recordSubmit = () => {
        record("submit");
        const modal = document.createElement("div");
        modal.setAttribute("role", "dialog");
        modal.innerHTML =
          '<p>确认提交？</p><button id="okSub">确定</button><button>取消</button>';
        document.body.append(modal);
        modal.querySelector("#okSub").onclick = () => {
          record("confirm");
          modal.remove();
          setTimeout(() => {
            record("received");
            paperDoc().body.classList.add("submitted");
            paperDoc().body.innerHTML = "<div>章节测验 · 待批阅</div>";
          }, 180);
        };
      };
    });
    await start("auto");
    await wait("平台已收卷", 8000);
    assert.match(await p.locator("#note").textContent(), /待批阅不等于答对/);
    assert.deepEqual(await ev(() => trace), ["submit", "confirm", "received"]);
    await ev(() =>
      area
        .querySelector(".ans-job-icon")
        .setAttribute("aria-label", "任务点已完成"),
    );
    await wait("完成 ·", 8000);
    assert.match(await p.locator("#log").textContent(), /发起提交|已确认提交弹窗|平台已收卷/);
  });
  await test("QuizV2: R3 disabled submit button or stem/answer text never falsely reports receipt", async () => {
    // 1. Disabled button + stem containing "已提交" -> must NOT claim 平台已收卷, keeps submit lock
    await open("quiz&delay=60&pending");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      document.querySelector(".TiMu h3").textContent =
        "【单选题】关于已提交作业的说明";
      const b = area.querySelector("button[type=submit]");
      b.onclick = () => {
        record("sending");
        b.disabled = true;
      };
    });
    await start("auto");
    await p.waitForFunction(() => trace.includes("sending"));
    await p.waitForTimeout(900);
    const note = await p.locator("#note").textContent();
    assert.doesNotMatch(note, /平台已收卷|已收卷/);
    assert.ok(await ev(() => sessionStorage.getItem("lessonflow.pending")));
    // Explicit receipt region appears -> now transitions to 3/4
    await ev(() =>
      area
        .querySelector(".chapter-practice")
        .insertAdjacentHTML(
          "afterbegin",
          '<div class="work-status">交卷成功，待批阅</div>',
        ),
    );
    await wait("平台已收卷（3/4", 4000);
    await ev(() =>
      document.getElementById("practice").classList.add("ans-job-finished"),
    );
    await wait("完成 ·", 6000);

    // 2. data-readonly="false" and data-readonly="true" must NOT report receipt; data-submitted="true" MUST report 3/4
    for (const attr of ["false", "true", "submitted"]) {
      await open("quiz&delay=60&pending");
      await p.evaluate((v) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.querySelector("button[type=submit]").onclick = () => {
          record("sending");
          area
            .querySelector(".chapter-practice")
            .setAttribute(
              v === "submitted" ? "data-submitted" : "data-readonly",
              v === "submitted" ? "true" : v,
            );
        };
      }, attr);
      await start("auto");
      await p.waitForFunction(() => trace.includes("sending"));
      if (attr === "submitted") {
        await wait("平台已收卷（3/4", 4500);
      } else {
        await p.waitForTimeout(900);
        assert.doesNotMatch(await p.locator("#note").textContent(), /已收卷/);
      }
    }
  });
  await test("QuizV2: API success/fail/retry/token stats and sourced cost estimation", async () => {
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      let q2Tries = 0;
      GM.xmlHttpRequest = (o) => {
        const q = JSON.parse(JSON.parse(o.data).messages[1].content);
        calls.push(q);
        if (q.id === "q2" && q2Tries++ === 0) {
          setTimeout(() => o.onload({ status: 200, responseText: "" }), 10);
          return { abort() {} };
        }
        const a = {
          id: q.id,
          selected: q.id === "q2" ? ["o3", "o1"] : ["o2"],
          uncertain: false,
        };
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify(a) } }],
                usage: {
                  prompt_tokens: 100,
                  completion_tokens: 50,
                  total_tokens: 150,
                },
              }),
            }),
          10,
        );
        return { abort() {} };
      };
    });
    await start("auto");
    await wait("完成 ·", 12000);
    const statsText = await p.locator("#apiStats").textContent();
    const summaryText = await p.locator("#summary").textContent();
    assert.match(statsText, /成功\s*3/);
    assert.match(statsText, /失败\s*1/);
    assert.match(statsText, /重试\s*1/);
    assert.match(statsText, /450/);
    assert.match(statsText, /DeepSeek 官方价目表/);
    assert.match(summaryText, /450/);

    // Missing usage or unlisted model -> cost displays 未知
    await open("quiz&delay=60");
    await ev(() => document.querySelector("[data-chapter-id=b]").remove());
    await p.locator("summary").first().click();
    await p.locator("#model").fill("unlisted-model-x");
    await p.locator("#key").fill("fake-secret");
    await p.locator("#mode").selectOption("fill");
    await click("go");
    await wait("已回填", 8000);
    const unknownText = await p.locator("#apiStats").textContent();
    assert.match(unknownText, /费用[：:]\s*未知/);
    assert.doesNotMatch(
      (await p.locator("#log").textContent()) +
        (await p.locator("#apiStats").textContent()) +
        (await p.locator("#summary").textContent()),
      /fake-secret/,
    );

    // R7: partial usage (1/3 returned tokens) -> total cost MUST be 未知, known subtotal & 1/3 listed separately
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      const orig = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) =>
        orig({
          ...o,
          onload: (r) => {
            const body = JSON.parse(r.responseText);
            if (calls.length === 1)
              body.usage = {
                prompt_tokens: 100,
                completion_tokens: 50,
                total_tokens: 150,
              };
            o.onload({ ...r, responseText: JSON.stringify(body) });
          },
        });
    });
    await start("fill");
    await wait("已回填", 8000);
    const partialText = await p.locator("#apiStats").textContent();
    assert.match(partialText, /费用：未知/);
    assert.match(partialText, /已知小计：约 \$/);
    assert.match(partialText, /已覆盖 1\/3/);

    // R7: full coverage including retry usage -> 4/4 covered, total cost shown with source
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      let retried = false;
      GM.xmlHttpRequest = (o) => {
        const q = JSON.parse(JSON.parse(o.data).messages[1].content);
        calls.push(q);
        const bad = q.id === "q2" && !retried;
        if (bad) retried = true;
        const a = bad
          ? { id: q.id, selected: [], uncertain: true }
          : {
              id: q.id,
              selected: q.id === "q2" ? ["o3", "o1"] : ["o2"],
              uncertain: false,
            };
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify(a) } }],
                usage: {
                  prompt_tokens: 100,
                  completion_tokens: 50,
                  total_tokens: 150,
                },
              }),
            }),
          10,
        );
        return { abort() {} };
      };
    });
    await start("fill");
    await wait("已回填", 10000);
    const fullRetryText = await p.locator("#apiStats").textContent();
    assert.match(fullRetryText, /Token 600/);
    assert.match(fullRetryText, /费用：约 \$/);
    assert.match(fullRetryText, /已覆盖 4\/4/);
    assert.doesNotMatch(fullRetryText, /费用：未知/);

    // R7: 503 network retry without usage MUST be included in coverage denominator (3/4, total cost 未知)
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      const orig = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) =>
        orig({
          ...o,
          onload: (r) => {
            if (calls.length === 1)
              return o.onload({ ...r, status: 503, responseText: "" });
            const body = JSON.parse(r.responseText);
            body.usage = {
              prompt_tokens: 100,
              completion_tokens: 50,
              total_tokens: 150,
            };
            o.onload({ ...r, responseText: JSON.stringify(body) });
          },
        });
    });
    await start("fill");
    await wait("已回填", 10000);
    const netRetryText = await p.locator("#apiStats").textContent();
    assert.match(netRetryText, /请求 4/);
    assert.match(netRetryText, /已覆盖 3\/4/);
    assert.match(netRetryText, /费用：未知/);
    assert.match(netRetryText, /已知小计：约 \$/);
  });
  await test("QuizV2: revoked authorization never submits and cancel unlock requires pending paper", async () => {
    // 1. Revoking course/auth mid-request prevents submission
    await open("quiz&delay=60");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      window.delay = 300;
    });
    await start("auto");
    await p.waitForTimeout(100);
    await ev(() => (document.querySelector("#courseId").value = "c-revoked"));
    await wait("当前页面或任务已变化", 6000);
    assert.deepEqual(await ev(() => trace), []);

    // 2. Cancelled confirmation dialog -> unlock only when paper still shows 待完成
    await shortPaper(1);
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      paperDoc().body.insertAdjacentHTML("afterbegin", "<span>待完成</span>");
      window.recordSubmit = () => {
        record("submit");
        const modal = document.createElement("div");
        modal.setAttribute("role", "dialog");
        modal.innerHTML =
          '<p>提示 还有未答题 确认提交？</p><button>提交</button><button id="cancelBtn">取消</button>';
        document.body.append(modal);
        modal.querySelector("#cancelBtn").onclick = () => modal.remove();
      };
    });
    await start("auto");
    await wait("请检查登录", 8000);
    await ev(() => document.getElementById("cancelBtn")?.click());
    assert.equal(await p.locator("#cancelled").isVisible(), true);
    await click("cancelled");
    await wait("已解除本卷提交锁", 5000);
    assert.equal(
      await ev(() => sessionStorage.getItem("lessonflow.pending")),
      null,
    );
  });
  await test("T07 incomplete or uncertain quiz", async () => {
    for (const change of [
      () => document.querySelector("h3").append(new Image()),
      () => (window.answer = { id: "q8" }),
      () => (window.answer = { selected: ["o7"] }),
      () => (window.answer = { uncertain: true }),
      () =>
        document
          .querySelector(".chapter-practice")
          .removeAttribute("data-total"),
    ]) {
      await open();
      await ev(change);
      await start("auto");
      await p
        .locator("#state")
        .filter({ hasText: "已暂停" })
        .waitFor({ timeout: 10000 });
      assert.equal(await ev(() => trace.length), 0);
    }
  });
  await test("T08 failures, retry and cancellation", async () => {
    for (const [prop, value, count] of [
      ["code", 401, 1],
      ["code", 429, 3],
      ["timeout", true, 3],
      ["empty", true, 4],
    ]) {
      await open();
      await p.evaluate(([k, v]) => (window[k] = v), [prop, value]);
      await start("auto");
      await p
        .locator("#state")
        .filter({ hasText: "已暂停" })
        .waitFor({ timeout: 10000 });
      assert.equal(await ev(() => calls.length), count);
    }
    await open();
    await ev(() => (window.delay = 600));
    await start("auto");
    await click("pause");
    await p.waitForTimeout(800);
    assert.deepEqual(await ev(() => trace), ["abort"]);
    assert.equal(
      await ev(() => document.querySelectorAll("input:checked").length),
      0,
    );
  });
  await test("T10 pending submission across reload and stop", async () => {
    await open("quiz&pending");
    await start("auto");
    await wait("已点击提交");
    await p.reload();
    await inject();
    await click("go");
    await wait("提交待确认");
    await click("stop");
    await click("go");
    await wait("提交待确认");
    assert.equal(await ev(() => sessionStorage.clicks), "1");
  });
  await test("T11 course change and reload", async () => {
    await open("hold");
    await start();
    await p.reload();
    await inject();
    await p.waitForFunction(() => trace.length === 1);
    await ev(() => (document.querySelector("#courseId").value = "other"));
    await wait("课程已变化");
  });
  await test("T12 blocked frame, captcha, unknown task", async () => {
    for (const setup of [
      () => {
        let f = document.createElement("iframe");
        f.sandbox = "";
        f.srcdoc = "blocked";
        document.body.append(f);
      },
      () =>
        document.body.insertAdjacentHTML(
          "beforeend",
          "<div class=captcha>验证</div>",
        ),
      () =>
        document.body.insertAdjacentHTML(
          "beforeend",
          "<div class=ans-job>其他</div>",
        ),
    ]) {
      await open();
      await ev(setup);
      await start();
      await wait("等待页面就绪");
      assert.equal(await ev(() => trace.length), 0);
    }
  });
  await test("UI: collapsed pause, scope badges, diagnostic timestamp & stale indicator", async () => {
    await open("hold");
    await click("diag");
    assert.match(await p.locator("#diagMeta").textContent(), /采样于 .*（最新）/);
    assert.match(await p.locator("#pageScope").textContent(), /当前页：已完成 0\/3/);
    await start();
    await wait("正在播放");
    // Header controls must stay single-line and 2x2 quick-toggle labels must not truncate
    const uiCheck = await ev(() => {
      const r = document.querySelector("#lessonflow-host").shadowRoot;
      const hdr = r.querySelector("header");
      const h = (el) => Math.round(el.getBoundingClientRect().height);
      return {
        headerOverflow: hdr.scrollWidth > hdr.clientWidth + 1,
        brandH: h(r.querySelector(".brand b")),
        pauseH: h(r.getElementById("pause")),
        foldH: h(r.getElementById("fold")),
        pillOverflows: [...r.querySelectorAll(".qpill .qlabel")].filter(
          (el) => el.scrollWidth > el.clientWidth + 1,
        ).length,
      };
    });
    assert.equal(uiCheck.headerOverflow, false, "header must not overflow horizontally");
    assert.ok(uiCheck.brandH <= 32, "brand title must not wrap vertically: " + uiCheck.brandH);
    assert.ok(uiCheck.pauseH <= 34, "pause button must not wrap vertically: " + uiCheck.pauseH);
    assert.ok(uiCheck.foldH <= 34, "fold button must not wrap vertically: " + uiCheck.foldH);
    assert.equal(uiCheck.pillOverflows, 0, "quick-toggle pill labels must not truncate");
    // Fold panel while running -> pause button remains visible and pauses playback
    await click("fold");
    assert.equal(await p.locator("#fold").getAttribute("aria-expanded"), "false");
    assert.equal(await p.locator("#pause").isVisible(), true);
    await click("pause");
    await wait("已暂停");
    // Mark first task done -> diagnostic snapshot becomes stale on next scan/diag update
    await ev(() => document.querySelector("#v1").classList.add("ans-job-finished"));
    await click("go");
    await p.locator("#diagMeta").filter({ hasText: "已过期" }).waitFor({ timeout: 5000 });
    await click("stop");
  });
  await test("UI: drag, narrow viewport, dark theme, keyboard Escape, and non-occlusion", async () => {
    await open("hold");
    // Theme switching
    await p.locator("summary").first().click();
    await p.locator("#theme").selectOption("dark");
    assert.equal(
      await ev(() => document.querySelector("#lessonflow-host").getAttribute("data-theme")),
      "dark",
    );
    await p.locator("#theme").selectOption("light");
    assert.equal(
      await ev(() => document.querySelector("#lessonflow-host").getAttribute("data-theme")),
      "light",
    );
    // Keyboard Escape folds panel when focused inside panel
    await p.locator("#fold").focus();
    await p.keyboard.press("Escape");
    assert.equal(await p.locator("#fold").getAttribute("aria-expanded"), "false");
    await click("fold");
    // Non-occlusion against confirmation modal placed near top-right
    await ev(() => {
      const m = document.createElement("div");
      m.setAttribute("role", "dialog");
      m.style.cssText =
        "position:fixed;right:20px;top:20px;width:300px;height:160px;background:#fff;border:1px solid #ccc;z-index:100";
      m.innerHTML = "<p>确认提交？</p><button>确定</button><button>取消</button>";
      document.body.append(m);
    });
    await start();
    await p.waitForTimeout(350);
    const overlap = await ev(() => {
      const a = document.querySelector("#lessonflow-host").getBoundingClientRect();
      const b = document.querySelector("[role=dialog]").getBoundingClientRect();
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    });
    assert.equal(overlap, false, "panel should move away from overlapping confirmation dialog");
    await click("stop");
    // Narrow viewport clamp (390x700)
    await p.setViewportSize({ width: 390, height: 700 });
    await p.waitForTimeout(150);
    const box = await ev(() => {
      const r = document.querySelector("#lessonflow-host").getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight };
    });
    assert.ok(box.left >= 0 && box.right <= box.w + 1, "narrow viewport horizontal overflow: " + JSON.stringify(box));
    assert.ok(box.top >= 0 && box.bottom <= box.h + 1, "narrow viewport vertical overflow: " + JSON.stringify(box));
    // Narrow viewport buttons remain visible and clickable
    await click("diag");
    assert.match(await p.locator("#info").textContent(), /可读文档/);

    // R6: 2-level nested same-origin iframe confirmation dialog must NOT overlap panel
    await open("hold");
    await ev(() => {
      const f = document.createElement("iframe");
      f.style =
        "position:fixed;right:0;top:0;width:385px;height:300px;border:none";
      document.body.append(f);
      const g = f.contentDocument.createElement("iframe");
      g.style =
        "position:absolute;top:0;left:0;width:380px;height:290px;border:none";
      f.contentDocument.body.append(g);
      g.contentDocument.body.innerHTML =
        '<div role="dialog" style="position:fixed;top:40px;left:55px;width:250px;height:120px;background:white">确认提交？<button>确定</button><button>取消</button></div>';
    });
    await start();
    await p.waitForTimeout(450);
    const nestedOverlap = await ev(() => {
      const a = document
        .querySelector("#lessonflow-host")
        .getBoundingClientRect();
      const f = document.querySelector("iframe"),
        rf = f.getBoundingClientRect();
      const g = f.contentDocument.querySelector("iframe"),
        rg = g.getBoundingClientRect();
      const b = g.contentDocument
        .querySelector("[role=dialog]")
        .getBoundingClientRect();
      const left = b.left + rg.left + rf.left,
        right = b.right + rg.left + rf.left,
        top = b.top + rg.top + rf.top,
        bottom = b.bottom + rg.top + rf.top;
      return a.left < right && a.right > left && a.top < bottom && a.bottom > top;
    });
    assert.equal(nestedOverlap, false, "panel overlapped 2-level nested iframe dialog");
    await click("stop");

    // Real pointer drag moves panel and clamps inside viewport
    const beforeDrag = await ev(() => {
      const r = document.querySelector("#lessonflow-host").getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    const headerBox = await p.locator("#lessonflow-host header").boundingBox();
    await p.mouse.move(headerBox.x + 20, headerBox.y + 12);
    await p.mouse.down();
    await p.mouse.move(headerBox.x + 140, headerBox.y + 120, { steps: 5 });
    await p.mouse.up();
    const afterDrag = await ev(() => {
      const r = document.querySelector("#lessonflow-host").getBoundingClientRect();
      return { left: r.left, top: r.top };
    });
    assert.ok(
      Math.abs(afterDrag.left - beforeDrag.left) > 30 ||
        Math.abs(afterDrag.top - beforeDrag.top) > 30,
      "real pointer drag should move panel",
    );
  });
  await test("Queue: PDF + plain images + PDF mixed layout with non-standard & single-page readers", async () => {
    await open();
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8l8AAAAASUVORK5CYII=";
    await p.evaluate((png) => {
      document.querySelector("[data-chapter-id=b]")?.remove();
      area.innerHTML =
        '<div class="ans-attach-ct" id="docCard1"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-mix-1"></iframe></div>' +
        `<p><img class="plain-pic" src="${png}" style="width:120px;height:80px;display:block"></p>` +
        `<p><img class="plain-pic" src="${png}" style="width:120px;height:80px;display:block"></p>` +
        '<div class="ans-attach-ct" id="docCard2"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-mix-2"></iframe></div>';

      // PDF #1: nested iframe with non-standard scroll container, image pages, sidebar, & hidden auxiliary iframe
      const f1 = document.querySelector('iframe[jobid="pdf-mix-1"]');
      f1.contentDocument.body.innerHTML =
        '<div class="wrapper"><iframe id="innerPdf1" style="width:300px;height:140px;border:0"></iframe>' +
        '<iframe style="display:none"></iframe></div>';
      const inner1 = f1.contentDocument.getElementById("innerPdf1");
      inner1.contentDocument.body.innerHTML =
        '<aside class="sidebar" style="width:40px;height:120px;overflow-y:auto"><div style="height:400px">thumbs</div></aside>' +
        '<div class="custom-scroll-box" style="width:240px;height:120px;overflow-y:auto">' +
        `<img class="documentImg" src="${png}" style="width:200px;height:200px;display:block">` +
        `<img class="documentImg" src="${png}" style="width:200px;height:200px;display:block">` +
        "</div>";
      const box1 = inner1.contentDocument.querySelector(".custom-scroll-box");
      box1.addEventListener("scroll", () => {
        if (box1.scrollTop + box1.clientHeight < box1.scrollHeight - 2) return;
        if (!document.querySelector("#docCard1").dataset.marked) {
          document.querySelector("#docCard1").dataset.marked = "1";
          record("pdf1-bottom");
          setTimeout(() => {
            record("pdf1-done");
            document
              .querySelector("#docCard1 .ans-job-icon")
              .setAttribute("aria-label", "任务点已完成");
          }, 120);
        }
      });

      // PDF #2: independent single-page PDF (scrollHeight <= clientHeight) rendered as loaded image
      const f2 = document.querySelector('iframe[jobid="pdf-mix-2"]');
      f2.style.height = "180px";
      f2.contentDocument.body.style.margin = "0";
      f2.contentDocument.body.innerHTML =
        `<div class="single-wrap"><img class="documentImg" src="${png}" style="width:160px;height:100px;display:block"></div>`;
      f2.contentDocument.addEventListener("scroll", () => {
        if (!document.querySelector("#docCard2").dataset.marked) {
          document.querySelector("#docCard2").dataset.marked = "1";
          record("pdf2-single-nudged");
          setTimeout(() => {
            record("pdf2-done");
            document
              .querySelector("#docCard2 .ans-job-icon")
              .setAttribute("aria-label", "任务点已完成");
          }, 120);
        }
      });
    }, tinyPng);

    await click("diag");
    const diagText = await p.locator("#info").textContent();
    assert.match(diagText, /文档 2/);
    assert.match(diagText, /非任务插图 2 张（已隔离）/);
    assert.match(diagText, /文档1\(待处理\):/);
    assert.match(diagText, /文档2\(待处理\):.*单页稳定/);
    assert.doesNotMatch(diagText, /data:image|pdf-mix-1/);

    await start();
    await wait("完成 ·", 9000);
    assert.deepEqual(await ev(() => trace), [
      "pdf1-bottom",
      "pdf1-done",
      "pdf2-single-nudged",
      "pdf2-done",
    ]);
  });
  await test("Queue: delayed PDF inner iframe & mid-read iframe replacement auto-recover without clicking continue", async () => {
    await open();
    await ev(() => {
      document.querySelector("[data-chapter-id=b]")?.remove();
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML =
        '<div class="ans-attach-ct" id="dynCard"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-dyn"></iframe></div>';
      const outer = document.querySelector('iframe[jobid="pdf-dyn"]');
      // Initially empty (no reader yet!) so readDocument begins before inner viewer exists
      outer.contentDocument.body.innerHTML = '<div id="mount"></div>';
    });

    await click("diag");
    assert.match(await p.locator("#info").textContent(), /文档1\(未匹配\):/);
    assert.match(await p.locator("#diagMeta").textContent(), /（最新）/);

    await start();
    await wait("等待内嵌阅读器加载", 4500);

    // Advance 3.5s while still empty -> triggers auto-recovery #1 (3s)
    await ev(() => {
      window.shift = 3500;
    });
    await wait("已自动重扫 1/4 次", 4500);

    // Dynamically insert inner viewer iframe -> auto-recovers immediately without clicking Continue!
    await ev(() => {
      const outer = document.querySelector('iframe[jobid="pdf-dyn"]');
      outer.contentDocument.getElementById("mount").innerHTML =
        '<iframe id="innerV1" style="width:260px;height:100px"></iframe>';
      const inner1 = outer.contentDocument.getElementById("innerV1");
      inner1.contentDocument.body.innerHTML =
        '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:600px">V1</div></div>';
      const box1 = inner1.contentDocument.getElementById("viewerContainer");
      box1.addEventListener("scroll", () => {
        if (window.replacedOnce) return;
        window.replacedOnce = true;
        record("v1-scrolled");
        // Mid-read: replace the entire inner iframe with a new document (v2)!
        outer.contentDocument.getElementById("mount").innerHTML =
          '<iframe id="innerV2" style="width:260px;height:100px"></iframe>';
        const inner2 = outer.contentDocument.getElementById("innerV2");
        inner2.contentDocument.body.innerHTML =
          '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:600px">V2</div></div>';
        const box2 = inner2.contentDocument.getElementById("viewerContainer");
        box2.addEventListener("scroll", () => {
          if (box2.scrollTop + box2.clientHeight < box2.scrollHeight - 2) return;
          if (!window.v2Done) {
            window.v2Done = true;
            record("v2-bottom");
            setTimeout(() => {
              record("v2-confirmed");
              document
                .querySelector("#dynCard .ans-job-icon")
                .setAttribute("aria-label", "任务点已完成");
            }, 100);
          }
        });
      });
    });

    // Must recover automatically without user clicking Continue, and mark prior diag snapshot stale!
    await wait("完成 ·", 8500);
    assert.deepEqual(await ev(() => trace), [
      "v1-scrolled",
      "v2-bottom",
      "v2-confirmed",
    ]);
    assert.match(await p.locator("#diagMeta").textContent(), /已过期/);
    assert.match(await p.locator("#log").textContent(), /自动重扫文档阅读器/);
  });
  await test("Queue: unreadable PDF yields to actionable PDF, runs bounded 3/10/20/40s retries, and honors 60s skip & manual pause", async () => {
    // Part A: [PDF #1 unreadable, plain img, PDF #2 readable] + Chapter 2 -> finishes PDF #2 first,
    // runs bounded retries (3/10/20/40s) without resetting 60s deadline, then skips to Chapter 2!
    await open();
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8l8AAAAASUVORK5CYII=";
    await p.evaluate((png) => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML =
        '<div class="ans-attach-ct" id="badDoc"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-bad"></iframe></div>' +
        `<img src="${png}" style="width:100px;height:60px;display:block">` +
        '<div class="ans-attach-ct" id="goodDoc"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-good"></iframe></div>';

      const bad = document.querySelector('iframe[jobid="pdf-bad"]');
      bad.contentDocument.body.innerHTML = "<div>empty-unreadable</div>";

      const good = document.querySelector('iframe[jobid="pdf-good"]');
      good.contentDocument.body.innerHTML =
        '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:400px">Good PDF</div></div>';
      const box = good.contentDocument.getElementById("viewerContainer");
      box.addEventListener("scroll", () => {
        if (box.scrollTop + box.clientHeight < box.scrollHeight - 2) return;
        if (!window.goodMarked) {
          window.goodMarked = true;
          record("good-pdf-bottom");
          setTimeout(() => {
            record("good-pdf-done");
            document
              .querySelector("#goodDoc .ans-job-icon")
              .setAttribute("aria-label", "任务点已完成");
          }, 100);
        }
      });
    }, tinyPng);

    await start();
    await wait("等待内嵌阅读器加载", 4500);

    // Advance past 3s & 10s -> bad PDF retries twice then yields to actionable PDF #2!
    await ev(() => {
      window.shift = 12000;
    });
    await p.waitForFunction(() => trace.includes("good-pdf-done"), null, {
      timeout: 5500,
    });

    // Advance to 45s -> triggers 20s & 40s bounded retries, MUST NOT skip before 60s total!
    await ev(() => {
      window.shift = 45000;
    });
    await p.waitForTimeout(800);
    assert.deepEqual(await ev(() => trace), [
      "good-pdf-bottom",
      "good-pdf-done",
    ]);

    // Advance to 65s -> total 60s timeout expires (not reset by retries!), skips to Chapter 2!
    await ev(() => {
      window.shift = 65000;
    });
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), [
      "good-pdf-bottom",
      "good-pdf-done",
      "next",
      "v3",
      "donev3",
    ]);
    assert.match(await p.locator("#summary").textContent(), /第 1 节暂跳/);
    const logText = await p.locator("#log").textContent();
    assert.match(logText, /第 1\/4 次自动重扫/);
    assert.match(logText, /第 4\/4 次自动重扫/);

    // Part B: Last chapter (!mayDefer) -> runs bounded 4 retries and cleanly pauses after 60s,
    // and manual pause halts recovery immediately!
    await open();
    await ev(() => {
      document.querySelector("[data-chapter-id=b]")?.remove();
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML =
        '<div class="ans-attach-ct" id="onlyBad"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-only-bad"></iframe></div>';
      document.querySelector('iframe[jobid="pdf-only-bad"]').contentDocument.body.innerHTML =
        "<div>still-empty</div>";
    });
    await start();
    await wait("等待内嵌阅读器加载", 4500);
    await click("pause");
    await wait("已暂停");
    await ev(() => {
      window.shift = 70000;
    });
    await p.waitForTimeout(450);
    // Manual pause must prevent any auto-recovery from firing
    assert.doesNotMatch(
      await p.locator("#log").textContent(),
      /自动重扫文档阅读器/,
    );
    // Resume -> runs bounded retries and exits cleanly after 60s total timeout
    await click("go");
    await ev(() => {
      window.shift = 140000;
    });
    await wait("未找到可操作的文档阅读器", 6500);
    assert.match(await p.locator("#log").textContent(), /第 4\/4 次自动重扫/);
  });
  await test("Queue: R1 deferred PDF #1 recovers while PDF #2 remains unreadable and is scheduled before skip", async () => {
    await open();
    await ev(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML =
        '<div class="ans-attach-ct" id="docR1A"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r1-a"></iframe></div>' +
        '<div class="ans-attach-ct" id="docR1B"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r1-b"></iframe></div>';
      document.querySelector('iframe[jobid="pdf-r1-a"]').contentDocument.body.innerHTML =
        '<div id="slotA">initially-empty</div>';
      document.querySelector('iframe[jobid="pdf-r1-b"]').contentDocument.body.innerHTML =
        '<div id="slotB">permanently-empty</div>';
    });

    await start();
    await wait("等待内嵌阅读器加载", 4500);

    // Advance past 10s so PDF #1 is deferred to deferredDocs and scheduler switches to PDF #2
    await ev(() => {
      window.shift = 12000;
    });
    await p
      .locator("#currentTaskLine")
      .filter({ hasText: /第 2 项 · 文档/ })
      .waitFor({ timeout: 5500 });

    // Now PDF #1 recovers while PDF #2 remains unreadable!
    await ev(() => {
      window.shift = 18000;
      const fA = document.querySelector('iframe[jobid="pdf-r1-a"]');
      fA.contentDocument.body.innerHTML =
        '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:420px">Recovered A</div></div>';
      const boxA = fA.contentDocument.getElementById("viewerContainer");
      boxA.addEventListener("scroll", () => {
        if (boxA.scrollTop + boxA.clientHeight < boxA.scrollHeight - 2) return;
        if (!window.r1AMarked) {
          window.r1AMarked = true;
          record("r1a-bottom");
          setTimeout(() => {
            record("r1a-done");
            document
              .querySelector("#docR1A .ans-job-icon")
              .setAttribute("aria-label", "任务点已完成");
          }, 100);
        }
      });
    });

    // Scheduler must pick up recovered PDF #1 and complete it before skipping chapter for PDF #2
    await p.waitForFunction(() => trace.includes("r1a-done"), null, {
      timeout: 5500,
    });
    assert.deepEqual(await ev(() => trace), ["r1a-bottom", "r1a-done"]);

    // Advance past 60s total for PDF #2 -> skips to Chapter 2 without missing PDF #1
    await ev(() => {
      window.shift = 80000;
    });
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), [
      "r1a-bottom",
      "r1a-done",
      "next",
      "v3",
      "donev3",
    ]);
    assert.match(await p.locator("#summary").textContent(), /第 1 节暂跳/);
  });
  await test("Queue: R2 unreadable PDF + quiz on same page runs quiz without task-changed error and preserves learn-before-quiz", async () => {
    // Part A: Unreadable PDF #1 + Quiz #1 (with confirmation dialog) -> defers PDF #1, runs quiz cleanly,
    // confirms dialog, then returns to PDF #1 and skips chapter at 60s
    await open("quiz");
    await ev(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      const quizHtml = area.innerHTML;
      area.innerHTML =
        '<div class="ans-attach-ct" id="docR2"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r2-bad"></iframe></div>' +
        quizHtml;
      document.querySelector('iframe[jobid="pdf-r2-bad"]').contentDocument.body.innerHTML =
        "<div>still-unreadable</div>";
      // Add standard submit confirmation dialog to verify confirmSubmission() too
      const btn = area.querySelector("button[type=submit]");
      btn.onclick = () => {
        record("submit-click");
        const dlg = document.createElement("div");
        dlg.setAttribute("role", "dialog");
        dlg.innerHTML =
          '<div>提示确认提交？<button type="button" id="okDlg">确定</button><button type="button" id="cancelDlg">取消</button></div>';
        document.body.append(dlg);
        dlg.querySelector("#okDlg").onclick = () => {
          record("confirm-ok");
          dlg.remove();
          setTimeout(() => {
            document.querySelector("#practice").classList.add("ans-job-finished");
            record("quiz-done");
          }, 120);
        };
      };
    });

    await start("auto");
    await wait("等待内嵌阅读器加载", 4500);
    await ev(() => {
      window.shift = 12000;
    });

    await p.waitForFunction(() => trace.includes("quiz-done"), null, {
      timeout: 7500,
    });
    assert.deepEqual(await ev(() => trace), [
      "submit-click",
      "confirm-ok",
      "quiz-done",
    ]);

    // After quiz finishes at t=12s, returns to unreadable PDF #1 and skips after 60s idle
    await ev(() => {
      window.shift = 76000;
    });
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), [
      "submit-click",
      "confirm-ok",
      "quiz-done",
      "next",
      "v3",
      "donev3",
    ]);

    // Part B: Learn-before-quiz protection — if deferred PDF recovers mid-quiz before submit,
    // active() must detect recovery and halt quiz with zero submissions!
    await open("quiz");
    await ev(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      window.delay = 250;
      const quizHtml = area.innerHTML;
      area.innerHTML =
        '<div class="ans-attach-ct" id="docR2B"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r2-recover"></iframe></div>' +
        quizHtml;
      document.querySelector('iframe[jobid="pdf-r2-recover"]').contentDocument.body.innerHTML =
        "<div>initially-unreadable</div>";
      const origXhr = window.GM.xmlHttpRequest;
      window.GM.xmlHttpRequest = (o) => {
        if (!window.recoveredMidQuiz) {
          window.recoveredMidQuiz = true;
          const f = document.querySelector('iframe[jobid="pdf-r2-recover"]');
          f.contentDocument.body.innerHTML =
            '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:400px">Recovered Mid-Quiz</div></div>';
        }
        return origXhr(o);
      };
      area.querySelector("button[type=submit]").onclick = () => record("unexpected-submit");
    });

    await start("auto");
    await wait("等待内嵌阅读器加载", 4500);
    await ev(() => {
      window.shift = 12000;
    });
    await wait("当前页面或任务已变化", 6500);
    assert.deepEqual(await ev(() => trace), []);
  });
  await test("Queue: R3 stable PDF task ID whose outer DOM is replaced every 8s does not reset 60s timeout", async () => {
    await open();
    await ev(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      window.mountPdfDom = (gen) => {
        area.innerHTML =
          `<div class="ans-attach-ct" data-gen="${gen}"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>` +
          '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r3-stable"></iframe></div>';
        document.querySelector('iframe[jobid="pdf-r3-stable"]').contentDocument.body.innerHTML =
          `<div>unreadable-gen-${gen}</div>`;
      };
      window.mountPdfDom(0);
    });

    await start();
    await wait("等待内嵌阅读器加载", 4500);

    // Replace the entire outer task DOM every 8 seconds up to 56s while keeping stable jobid
    for (let step = 1; step <= 7; step++) {
      await ev((s) => {
        window.shift = s * 8000;
        window.mountPdfDom(s);
      }, step);
      await p.waitForTimeout(320);
    }
    // At 56s (< 60s): must NOT have skipped early
    assert.deepEqual(await ev(() => trace), []);

    // Advance to 64s (well before 72s!): must finish bounded retries and skip Chapter 1 cleanly
    await ev(() => {
      window.shift = 64000;
      window.mountPdfDom(8);
    });
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), ["next", "v3", "donev3"]);
    assert.match(await p.locator("#summary").textContent(), /第 1 节暂跳/);
    const logText = await p.locator("#log").textContent();
    assert.match(logText, /第 1\/4 次自动重扫/);
    assert.match(logText, /第 4\/4 次自动重扫/);
  });
  await test("Queue: 5.4 four-level nested two image PDFs (3 pages & 9 pages, zoom toolbar, delayed inner frame, no plain images)", async () => {
    await open();
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8l8AAAAASUVORK5CYII=";
    const makeImageReaderHtml = (pagesCount, idPrefix) => {
      const imgs = Array.from(
        { length: pagesCount },
        (_, idx) =>
          `<img class="page-img" data-page="${idx + 1}" src="${tinyPng}" style="width:240px;height:140px;display:block;margin-bottom:8px">`,
      ).join("");
      return (
        `<div class="zoom-bar" role="toolbar" style="height:28px"><button>-</button><span>100%</span><button>+</button></div>` +
        `<div id="${idPrefix}-scroll" class="file-content" style="height:120px;overflow-y:auto">${imgs}</div>`
      );
    };
    await p.route("**/mooc-ans/knowledge/cards?*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body:
          '<div class="ans-cc">' +
          '<div class="ans-attach-ct" id="card54-1"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
          '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-54-3p" src="/ananas/modules/pdf/index.html?doc=1" style="width:320px;height:170px"></iframe></div>' +
          '<div class="ans-attach-ct" id="card54-2"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
          '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-54-9p" src="/ananas/modules/pdf/index.html?doc=2" style="width:320px;height:170px"></iframe></div>' +
          "</div>",
      }),
    );
    await p.route("**/ananas/modules/pdf/index.html?doc=1", (r) =>
      r.fulfill({
        contentType: "text/html",
        // Outer Level 2 .imglook is ALSO scrollable (tests cross-frame innermost resolution!)
        body:
          '<div class="imglook" style="height:150px;overflow-y:auto">' +
          '<iframe id="inner3p" src="/screen/v2/file_3p" style="width:300px;height:165px;border:0;display:block"></iframe>' +
          "</div>",
      }),
    );
    await p.route("**/ananas/modules/pdf/index.html?doc=2", (r) =>
      r.fulfill({
        contentType: "text/html",
        // Level 3 inner reader for PDF #2 mounts dynamically later (delayed load!)
        body: '<div class="imglook" id="mount9p" style="height:150px;overflow-y:auto"></div>',
      }),
    );
    await p.route("**/screen/v2/file_3p", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: makeImageReaderHtml(3, "p3"),
      }),
    );
    await p.route("**/screen/v2/file_9p", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: makeImageReaderHtml(9, "p9"),
      }),
    );

    await ev(() => {
      document.querySelector("[data-chapter-id=b]")?.remove();
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML =
        '<iframe id="cardsFrame" src="/mooc-ans/knowledge/cards?knowledgeid=a&courseid=c1" style="width:360px;height:400px"></iframe>';
    });

    await p.waitForFunction(() => {
      const cards = document.getElementById("cardsFrame")?.contentDocument;
      const pdf1 = cards?.querySelector('iframe[jobid="pdf-54-3p"]')?.contentDocument;
      const inner1 = pdf1?.getElementById("inner3p")?.contentDocument;
      return !!inner1?.getElementById("p3-scroll");
    });

    // Attach completion trackers for PDF #1 (3 pages) on its inner Level 3 scroll container
    await ev(() => {
      const cards = document.getElementById("cardsFrame").contentDocument;
      const pdf1 = cards.querySelector('iframe[jobid="pdf-54-3p"]').contentDocument;
      const box1 = pdf1.getElementById("inner3p").contentDocument.getElementById("p3-scroll");
      box1.addEventListener("scroll", () => {
        if (box1.scrollTop + box1.clientHeight < box1.scrollHeight - 2) return;
        if (!window.done54_1) {
          window.done54_1 = true;
          record("54-3p-bottom");
          setTimeout(() => {
            record("54-3p-confirmed");
            cards
              .querySelector("#card54-1 .ans-job-icon")
              .setAttribute("aria-label", "任务点已完成");
          }, 120);
        }
      });
    });

    await click("diag");
    const diagText = await p.locator("#info").textContent();
    assert.match(diagText, /文档 2/);
    assert.match(diagText, /文档1\(待处理\): 帧=2\/深=3.*图=3/);
    assert.doesNotMatch(diagText, /非任务插图/);

    await start();
    // PDF #1 (3 pages) must finish cleanly without outer/inner container ambiguity
    await p.waitForFunction(() => trace.includes("54-3p-confirmed"), null, {
      timeout: 6500,
    });

    // PDF #2 waits for delayed Level 3 frame, auto-recovers at 3s, then Level 3 mounts with 9 pages!
    await wait("等待内嵌阅读器加载", 4500);
    await ev(() => {
      window.shift = 3500;
    });
    await wait("已自动重扫 1/4 次", 4500);
    await ev(() => {
      const cards = document.getElementById("cardsFrame").contentDocument;
      const pdf2 = cards.querySelector('iframe[jobid="pdf-54-9p"]').contentDocument;
      pdf2.getElementById("mount9p").innerHTML =
        '<iframe id="inner9p" src="/screen/v2/file_9p" style="width:300px;height:165px;border:0;display:block"></iframe>';
    });
    await p.waitForFunction(() => {
      const cards = document.getElementById("cardsFrame")?.contentDocument;
      const pdf2 = cards?.querySelector('iframe[jobid="pdf-54-9p"]')?.contentDocument;
      return !!pdf2?.getElementById("inner9p")?.contentDocument?.getElementById("p9-scroll");
    });
    await ev(() => {
      const cards = document.getElementById("cardsFrame").contentDocument;
      const pdf2 = cards.querySelector('iframe[jobid="pdf-54-9p"]').contentDocument;
      const box2 = pdf2.getElementById("inner9p").contentDocument.getElementById("p9-scroll");
      box2.addEventListener("scroll", () => {
        if (box2.scrollTop + box2.clientHeight < box2.scrollHeight - 2) return;
        if (!window.done54_2) {
          window.done54_2 = true;
          record("54-9p-bottom");
          setTimeout(() => {
            record("54-9p-confirmed");
            cards
              .querySelector("#card54-2 .ans-job-icon")
              .setAttribute("aria-label", "任务点已完成");
          }, 120);
        }
      });
    });

    await wait("完成 ·", 7500);
    assert.deepEqual(await ev(() => trace), [
      "54-3p-bottom",
      "54-3p-confirmed",
      "54-9p-bottom",
      "54-9p-confirmed",
    ]);
  });
  await test("Queue: R8 single PDF at bottom unconfirmed defers cleanly at 60s without high-frequency scan loop", async () => {
    await open();
    await ev(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      window.iframeQueries = 0;
      const origQsa = Document.prototype.querySelectorAll;
      Document.prototype.querySelectorAll = function (sel) {
        if (sel === "iframe") window.iframeQueries += 1;
        return origQsa.call(this, sel);
      };
      area.innerHTML =
        '<div class="ans-attach-ct" id="r8Doc"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r8-unconfirmed"></iframe></div>';
      const f = document.querySelector('iframe[jobid="pdf-r8-unconfirmed"]');
      f.contentDocument.body.innerHTML =
        '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:400px">R8 PDF</div></div>';
      const box = f.contentDocument.getElementById("viewerContainer");
      box.addEventListener("scroll", () => {
        if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2 && !window.r8HitBottom) {
          window.r8HitBottom = true;
          record("r8-bottom");
        }
      });
    });

    await start();
    await wait("已到文档底部，等待平台确认", 4500);
    assert.deepEqual(await ev(() => trace), ["r8-bottom"]);

    // Advance past 30s confirmation timeout -> enters 60s idle defer countdown
    await ev(() => {
      window.shift = 32000;
    });
    await wait("无人处理将暂跳本节", 4500);

    // Advance past 60s idle deadline -> must skip cleanly without busy-looping
    await ev(() => {
      window.shift = 95000;
    });
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), ["r8-bottom", "next", "v3", "donev3"]);
    assert.match(await p.locator("#summary").textContent(), /第 1 节暂跳/);
    const queries = await ev(() => window.iframeQueries);
    assert.ok(
      queries < 250,
      `expected bounded iframe query count without busy-loop, got ${queries}`,
    );
  });
  await test("Queue: R9 two PDFs first at bottom unconfirmed defers cleanly so second runnable PDF completes before skip", async () => {
    await open();
    await ev(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML =
        '<div class="ans-attach-ct" id="r9Doc1"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r9-1"></iframe></div>' +
        '<div class="ans-attach-ct" id="r9Doc2"><span class="ans-job-icon" aria-label="任务点未完成">任务</span>' +
        '<iframe class="ans-attach-online insertdoc-online-pdf" jobid="pdf-r9-2"></iframe></div>';

      // PDF #1: reaches bottom, platform NEVER confirms
      const f1 = document.querySelector('iframe[jobid="pdf-r9-1"]');
      f1.contentDocument.body.innerHTML =
        '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:400px">R9 PDF 1</div></div>';
      const box1 = f1.contentDocument.getElementById("viewerContainer");
      box1.addEventListener("scroll", () => {
        if (box1.scrollTop + box1.clientHeight >= box1.scrollHeight - 2 && !window.r9OneBottom) {
          window.r9OneBottom = true;
          record("r9-1-bottom");
        }
      });

      // PDF #2: runnable, reaches bottom and platform confirms!
      const f2 = document.querySelector('iframe[jobid="pdf-r9-2"]');
      f2.contentDocument.body.innerHTML =
        '<div id="viewerContainer" style="height:100px;overflow-y:auto"><div style="height:400px">R9 PDF 2</div></div>';
      const box2 = f2.contentDocument.getElementById("viewerContainer");
      box2.addEventListener("scroll", () => {
        if (box2.scrollTop + box2.clientHeight >= box2.scrollHeight - 2 && !window.r9TwoBottom) {
          window.r9TwoBottom = true;
          record("r9-2-bottom");
          setTimeout(() => {
            record("r9-2-done");
            document
              .querySelector("#r9Doc2 .ans-job-icon")
              .setAttribute("aria-label", "任务点已完成");
          }, 120);
        }
      });
    });

    await start();
    await wait("已到文档底部，等待平台确认", 4500);
    assert.deepEqual(await ev(() => trace), ["r9-1-bottom"]);

    // Advance past 30s confirmation timeout on PDF #1 -> must defer PDF #1 and complete PDF #2!
    await ev(() => {
      window.shift = 32000;
    });
    await p.waitForFunction(() => trace.includes("r9-2-done"), null, {
      timeout: 5500,
    });
    assert.deepEqual(await ev(() => trace), [
      "r9-1-bottom",
      "r9-2-bottom",
      "r9-2-done",
    ]);

    // After PDF #2 completes, returns to still-unconfirmed PDF #1 and skips cleanly at 60s idle
    await ev(() => {
      window.shift = 96000;
    });
    await wait("完成 ·", 6500);
    assert.deepEqual(await ev(() => trace), [
      "r9-1-bottom",
      "r9-2-bottom",
      "r9-2-done",
      "next",
      "v3",
      "donev3",
    ]);
    assert.match(await p.locator("#summary").textContent(), /第 1 节暂跳/);
  });

  // =========================================================================
  // KeyManager v1.0.1 Regression Suite (filterable via LESSONFLOW_FILTER=KeyManager)
  // =========================================================================
  function expectedSha256Fp(key) {
    const hex = createHash("sha256")
      .update(key.trim(), "utf8")
      .digest("hex")
      .slice(0, 12)
      .toUpperCase();
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  }

  await test("KeyManager: first-time no-key state, collapsed summary, password input & non-AI media flow", async () => {
    await open("delay=30");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML = job("v_no_key");
      bind(area.querySelector("video"));
    });
    await p.locator("summary").first().click();

    // Unconfigured initial state: zero network calls, password mode, no plaintext reveal in web
    assert.equal(await ev(() => calls.length), 0);
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "未配置");
    assert.equal(await p.locator("#kmActiveMode").textContent(), "未配置");
    assert.equal(await p.locator("#kmMasked").textContent(), "未配置");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "未设置");
    assert.equal(await p.locator("#key").getAttribute("type"), "password");
    assert.equal(await p.locator("#key").getAttribute("autocomplete"), "off");
    assert.equal(await p.locator("#nativeRevealBtn").isVisible(), false);
    assert.match(
      await p.locator("#kmNativeRevealHint").textContent(),
      /绝不降级到网页明文/,
    );
    assert.equal(await p.locator("#forgetKey").isVisible(), false);
    assert.equal(await p.locator("#replaceKeyBtn").isVisible(), false);

    // Collapsing #keyManager shows ONLY summary status & hides detail card
    await p.locator("#keyManagerSummary").click();
    assert.equal(await p.locator("#kmCard").isVisible(), false);
    assert.equal(await p.locator("#kmSummaryStatus").isVisible(), true);
    await p.locator("#keyManagerSummary").click();
    assert.equal(await p.locator("#kmCard").isVisible(), true);

    // Non-AI media flow completes normally with zero key configured and zero API calls
    await click("go");
    await wait("完成 ·", 6000);
    assert.deepEqual(await ev(() => trace), ["v_no_key", "donev_no_key"]);
    assert.equal(await ev(() => calls.length), 0);
  });

  await test("KeyManager: legacy {key,courses} upgrade, reload recovery, short-value masking & same-tail keys", async () => {
    await open("quiz&cpi=kmLegacy");
    const values = await installMemoryStore();
    const legacyKey = "sk-legacy-aaaa1111bbbb9f2a";
    const sameTailKey = "sk-otherx-zzzz9999yyyy9f2a";
    const legacySlot = 'deepseek:["https://mooc1.chaoxing.com","kmLegacy"]';
    values.set(legacySlot, {
      key: legacyKey,
      courses: ['["c1",""]'],
    });

    await reloadWithStore("c1");
    assert.equal(await p.locator("#mode").inputValue(), "course");
    assert.equal(await p.locator("#key").inputValue(), "", "must NEVER pre-fill saved key into web input");
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "已保存 · 尾号 9f2a");
    assert.equal(await p.locator("#kmMasked").textContent(), "sk-le••••9f2a");
    assert.equal(await p.locator("#kmSource").textContent(), "本机已保存 · 尚未核对");
    assert.equal(await p.locator("#kmCompareState").textContent(), "尚未核对");
    const fpLegacy = expectedSha256Fp(legacyKey);
    await p.locator("#kmFingerprint").filter({ hasText: fpLegacy }).waitFor({ timeout: 3000 });

    // Same tail (9f2a) but different full value -> local compare detects mismatch with 0 network calls
    await click("compareKeyBtn");
    await p.locator("#compareKeyInput").fill(sameTailKey);
    await click("runCompareKey");
    await wait("不一致");
    assert.equal(await p.locator("#compareKeyInput").inputValue(), "", "compare input must clear immediately");
    assert.equal(await ev(() => calls.length), 0);
    assert.match(await p.locator("#kmCompareState").textContent(), /与所提供的密钥不一致/);
    assert.equal(await p.locator("#kmMismatchBox").isVisible(), true);
    assert.equal(values.get(legacySlot).key, legacyKey, "mismatch must NEVER auto-overwrite");

    // Verify different SHA-256 fingerprint for same-tail key
    assert.notEqual(expectedSha256Fp(legacyKey), expectedSha256Fp(sameTailKey));

    // Short value (< 14 chars) MUST be completely masked with zero head/tail exposed
    const shortKey = "sk-1234567";
    await click("replaceFromMismatch");
    assert.equal(await p.locator("#replaceBox").isVisible(), true);
    await p.locator("#replaceKeyInput").fill(shortKey);
    await click("confirmReplaceKey");
    await wait("已更换已保存密钥");
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "已保存 · 已遮蔽");
    assert.equal(await p.locator("#kmMasked").textContent(), "••••••••（短值已完全遮蔽）");
    assert.doesNotMatch(
      await p.locator("#keyManager").textContent(),
      /1234|4567|sk-1/,
      "short key characters must NEVER appear anywhere in UI",
    );
    assert.equal(await p.locator("#mode").inputValue(), "manual", "replacing key must revoke old course auto-submit");
  });

  await test("KeyManager: cross-user cpi isolation & ambiguous identity blocks auto-load and save", async () => {
    const sharedStore = new Map();
    const openUser = async (query, domSetup = null) => {
      await p?.context().close();
      p = await (await browser.newContext()).newPage();
      p.setDefaultTimeout(4500);
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("dialog", (d) => d.accept());
      await p.route("**/*", (r) =>
        r.request().url().startsWith(origin)
          ? r.fulfill({ contentType: "text/html", body: html })
          : r.abort(),
      );
      await p.goto(origin + "?" + query);
      await p.exposeFunction("readSetting", (k, f) =>
        sharedStore.has(k) ? sharedStore.get(k) : f,
      );
      await p.exposeFunction("writeSetting", (k, v) => {
        if (v == null) sharedStore.delete(k);
        else sharedStore.set(k, v);
      });
      await ev(() =>
        Object.assign(GM, { getValue: readSetting, setValue: writeSetting }),
      );
      if (domSetup) await ev(domSetup);
      await inject();
      await p.locator("summary").first().click();
    };

    const keyA = "sk-userA-111122223333aaaa";
    const keyB = "sk-userB-444455556666bbbb";
    await openUser("quiz&cpi=userA");
    await p.locator("#key").fill(keyA);
    await p.locator("#keyNickname").fill("用户A主钥");
    await click("saveKey");
    await wait("密钥已保存");

    // Switch to userB -> must NOT load userA's key or nickname
    await openUser("quiz&cpi=userB");
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "未配置");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "未设置");
    await p.locator("#key").fill(keyB);
    await click("saveKey");
    await wait("密钥已保存");

    // Switch back to userA -> userA's key & nickname preserved intact
    await openUser("quiz&cpi=userA");
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "已保存 · 尾号 aaaa");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "用户A主钥");

    // Ambiguous identity (URL cpi=userA vs conflicting DOM input name=cpi value=userB) -> blocks auto-load & save
    await openUser("quiz&cpi=userA", () => {
      const inp = document.createElement("input");
      inp.type = "hidden";
      inp.name = "cpi";
      inp.value = "userB";
      document.body.append(inp);
    });
    assert.equal(await p.locator("#kmIdentityWarn").isVisible(), true);
    assert.equal(await p.locator("#kmMasked").textContent(), "未配置");
    assert.equal(await p.locator("#saveKey").isDisabled(), true);
    await p.locator("#key").fill("sk-should-block-11112222");
    await p.locator("#mode").selectOption("course");
    await wait("禁止开启自动提交");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(
      sharedStore.get('deepseek:["https://mooc1.chaoxing.com","userA"]').key,
      keyA,
      "ambiguous identity must NEVER overwrite userA's key",
    );

    // R1: duplicate conflicting URL params cpi=userA&cpi=userB -> blocks auto-load & save
    await openUser("quiz&cpi=userA&cpi=userB");
    assert.equal(await p.locator("#kmIdentityWarn").isVisible(), true);
    assert.equal(await p.locator("#kmMasked").textContent(), "未配置");
    assert.equal(await p.locator("#saveKey").isDisabled(), true);

    // R1: missing cpi -> does NOT auto-load, migrate, or delete pre-existing empty slot; disables persistent save/auth
    const emptySlot = 'deepseek:["https://mooc1.chaoxing.com",""]';
    sharedStore.set(emptySlot, { key: keyA, courses: ['["c1",""]'] });
    await openUser("quiz");
    assert.equal(await p.locator("#kmIdentityWarn").isVisible(), true);
    assert.equal(await p.locator("#kmMasked").textContent(), "未配置");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(await p.locator("#saveKey").isDisabled(), true);
    await p.locator("#key").fill("sk-temp-no-cpi-11112222");
    await p.locator("#mode").selectOption("course");
    await wait("缺少唯一学习通用户标识");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(sharedStore.get(emptySlot)?.key, keyA, "empty slot must NOT be migrated or deleted");
  });

  await test("KeyManager: temp key normalization, candidate invalid block, nickname preserves auth, save/delete failure & replace cancel", async () => {
    await open("quiz&cpi=kmTempUser");
    const kmSlot = 'deepseek:["https://mooc1.chaoxing.com","kmTempUser"]';
    const values = await installMemoryStore();
    let failWrites = false;
    await p.exposeFunction("setFailWrites", (flag) => {
      failWrites = flag;
    });
    await p.exposeFunction("checkedWrite", (k, v) => {
      if (failWrites && k.startsWith("deepseek:")) {
        throw new Error("DISK_FULL");
      }
      if (v == null) values.delete(k);
      else values.set(k, v);
    });
    await ev(() => {
      GM.setValue = checkedWrite;
    });

    await p.locator("summary").first().click();

    // 1. File import with surrounding whitespace -> temporary use (NOT written to persistent storage), nickname NOT auto-filled from filename
    const tempKey = "sk-temp-111122223333abcd";
    await p.locator("#keyFile").setInputFiles({
      name: "MyPersonalSecretFile.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(`  ${tempKey}\r\n`),
    });
    await wait("密钥已导入本页");
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "本次临时 · 尾号 abcd");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "未设置", "nickname must NEVER auto-populate from filename");
    assert.equal(await p.locator("#keyNickname").inputValue(), "");
    assert.equal(values.has(kmSlot), false, "temp key must NOT write to persistent storage");
    const fpTemp = expectedSha256Fp(tempKey);
    await p.locator("#kmFingerprint").filter({ hasText: fpTemp }).waitFor({ timeout: 3000 });

    // Save + remember course auth
    await p.locator("#mode").selectOption("course");
    await wait("已保存密钥和本课");
    assert.equal(await p.locator("#key").inputValue(), "");
    assert.equal(await p.locator("#kmSource").textContent(), "单行文件导入保存");

    // 2. Pure nickname change MUST NOT revoke course auto-submit authorization
    await p.locator("#keyNickname").fill("我的学习专用钥");
    await click("saveNickname");
    await wait("未撤销课程授权");
    assert.equal(await p.locator("#mode").inputValue(), "course");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "我的学习专用钥");
    // Reject key-like nickname
    await p.locator("#keyNickname").fill(tempKey);
    await click("saveNickname");
    await wait("昵称不能填写密钥本身");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "我的学习专用钥");

    // 3. Invalid candidate input in #key blocks fallback to saved key (prevents displaying B yet requesting A)
    await p.locator("#key").fill("bad");
    assert.equal(await p.locator("#kmCandidateWarn").isVisible(), true);
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "编辑中 · 格式无效");
    await click("test");
    await wait("格式无效");
    assert.equal(await ev(() => calls.length), 0, "invalid candidate must NOT fall back to saved key");
    await p.locator("#key").fill("");

    // 4. Replace cancel preserves old key, nickname, and course auth
    await click("replaceKeyBtn");
    await p.locator("#replaceKeyInput").fill("sk-candidate-999988887777");
    assert.equal(await p.locator("#kmMasked").textContent(), "sk-te••••abcd", "candidate in replaceBox must not change active display");
    await click("cancelReplaceKey");
    await wait("已取消更换");
    assert.equal(await p.locator("#replaceBox").isVisible(), false);
    assert.equal(await p.locator("#kmMasked").textContent(), "sk-te••••abcd");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "我的学习专用钥");
    assert.equal(await p.locator("#mode").inputValue(), "course");

    // 5. Write failure during replace preserves old saved key intact
    await ev(() => setFailWrites(true));
    await click("replaceKeyBtn");
    await p.locator("#replaceKeyInput").fill("sk-failed-write-11112222");
    await click("confirmReplaceKey");
    await wait("更换失败");
    assert.equal(values.get(kmSlot).key, tempKey);
    assert.equal(await p.locator("#kmMasked").textContent(), "sk-te••••abcd");

    // 6. Delete failure reports clearly and keeps storage truth
    await click("forgetKey");
    await wait("删除失败");
    assert.equal(values.get(kmSlot).key, tempKey);

    // 7. Restore writes -> delete succeeds and clears nickname/state
    await ev(() => setFailWrites(false));
    await click("forgetKey");
    await wait("已忘记密钥");
    assert.equal(values.has(kmSlot), false);
    assert.equal(await p.locator("#kmSummaryStatus").textContent(), "未配置");
    assert.equal(await p.locator("#kmNicknameDisplay").textContent(), "未设置");
    assert.equal(await p.locator("#kmVerifiedAt").textContent(), "尚未验证");
  });

  await test("KeyManager: SHA-256 fingerprint consistency & local exact compare (zero network, no auto-enable)", async () => {
    await open("quiz&cpi=kmCmpUser");
    const cmpSlot = 'deepseek:["https://mooc1.chaoxing.com","kmCmpUser"]';
    const values = await installMemoryStore();
    let netCalls = 0;
    await p.exposeFunction("bumpNet", () => {
      netCalls++;
    });
    await ev(() => {
      const orig = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        bumpNet();
        return orig(o);
      };
    });
    await p.locator("summary").first().click();

    const k1 = "sk-compare-exact-111122223333ccdd";
    await p.locator("#key").fill(` ${k1} `);
    await click("saveKey");
    await wait("密钥已保存");
    const fp1 = expectedSha256Fp(k1);
    await p.locator("#kmFingerprint").filter({ hasText: fp1 }).waitFor({ timeout: 3000 });

    // Exact match via local compare with leading/trailing spaces -> ZERO network calls, mode stays manual
    await click("compareKeyBtn");
    await p.locator("#compareKeyInput").fill(`\t${k1}\n`);
    await click("runCompareKey");
    await wait("与所提供的密钥一致");
    assert.equal(netCalls, 0, "local compare MUST make zero network requests");
    assert.equal(await p.locator("#compareKeyInput").inputValue(), "", "temp compare input cleared immediately");
    assert.equal(await p.locator("#mode").inputValue(), "manual", "local compare match must NOT auto-enable AI");
    assert.match(await p.locator("#kmCompareState").textContent(), /与所提供的密钥一致/);

    // Reload preserves matched state for same key version
    await reloadWithStore("c1");
    assert.match(await p.locator("#kmCompareState").textContent(), /与所提供的密钥一致/);
    assert.equal(values.get(cmpSlot).meta.compareStatus, "matched");
    assert.equal(netCalls, 0);
  });

  await test("KeyManager: GET /user/balance multi-currency precision, zero balance, error taxonomy, stale marking & late discard", async () => {
    await open("quiz&cpi=kmBalUser");
    await installMemoryStore();
    await ev(() => {
      window.balReqs = [];
      window.balMock = { status: 200, body: "" };
      window.balDelay = 10;
      const orig = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        if (o.url === "https://api.deepseek.com/user/balance") {
          window.balReqs.push({
            url: o.url,
            method: o.method,
            auth: o.headers?.Authorization,
            data: o.data,
          });
          let aborted = false;
          const m = { ...window.balMock };
          const d = window.balDelay;
          const tid = setTimeout(() => {
            if (aborted) return;
            if (m.networkError) return o.onerror?.({ status: 0, error: "NETWORK_ERROR" });
            if (m.timeout) return o.ontimeout?.({ status: 0, timedOut: true });
            o.onload?.({ status: m.status, responseText: m.body });
          }, d);
          return {
            abort() {
              aborted = true;
              clearTimeout(tid);
              o.onabort?.({ status: 0, aborted: true });
            },
          };
        }
        return orig(o);
      };
    });

    await p.locator("summary").first().click();
    const kBal = "sk-balance-test-111122223333eeff";
    await p.locator("#key").fill(kBal);
    await click("saveKey");
    await wait("密钥已保存");

    // 0 requests before explicit click
    assert.equal(await ev(() => window.balReqs.length), 0);

    // 1. Multi-currency precision response (CNY + USD)
    await ev(() => {
      window.balMock = {
        status: 200,
        body: JSON.stringify({
          is_available: true,
          balance_infos: [
            {
              currency: "CNY",
              total_balance: "123.4567",
              granted_balance: "23.4567",
              topped_up_balance: "100.0000",
            },
            {
              currency: "USD",
              total_balance: "8.9012",
              granted_balance: "0.9012",
              topped_up_balance: "8.0000",
            },
          ],
        }),
      };
    });
    await click("checkBalance");
    await wait("余额已刷新");
    const req0 = await ev(() => window.balReqs[0]);
    assert.equal(req0.method, "GET");
    assert.equal(req0.url, "https://api.deepseek.com/user/balance");
    assert.equal(req0.auth, "Bearer " + kBal);
    assert.equal(req0.data, undefined);
    const listText = await p.locator("#kmBalanceList").textContent();
    assert.match(listText, /CNY：总余额 123\.4567（充值 100\.0000 · 赠金 23\.4567）/);
    assert.match(listText, /USD：总余额 8\.9012（充值 8\.0000 · 赠金 0\.9012）/);
    assert.notEqual(await p.locator("#kmVerifiedAt").textContent(), "尚未验证");
    assert.equal(await p.locator("#count").textContent(), "0", "balance check must NOT count as quiz API call");
    assert.equal(await p.locator("#mode").inputValue(), "manual", "balance check must NOT auto-enable AI");

    // 2. Subsequent 401 -> marks previous balance STALE (never replaces with 0)
    await ev(() => {
      window.balMock = { status: 401, body: '{"error":"unauthorized"}' };
    });
    await click("checkBalance");
    await wait("认证失败");
    assert.match(await p.locator("#kmBalanceStatus").textContent(), /已过期/);
    assert.match(await p.locator("#kmBalanceList").textContent(), /123\.4567.*\[已过期\]/);

    // 3. Fresh temp key (no prior snapshot) -> 429, 503, network error, invalid JSON MUST show 未知 (NEVER 0)
    await p.locator("#key").fill("sk-fresh-err-1111222233330011");
    for (const [mockCfg, expectedRe] of [
      [{ status: 429, body: "" }, /429 限流/],
      [{ status: 503, body: "" }, /HTTP 503/],
      [{ networkError: true }, /网络异常/],
      [{ status: 200, body: '{"wrong":true}' }, /未知（不按 0 处理）/],
    ]) {
      await p.evaluate((cfg) => (window.balMock = cfg), mockCfg);
      await click("checkBalance");
      await p
        .locator("#kmBalanceStatus")
        .filter({ hasText: expectedRe })
        .waitFor({ timeout: 4500 });
      const bStatus = await p.locator("#kmBalanceStatus").textContent();
      assert.match(bStatus, expectedRe);
      assert.match(bStatus, /未知/);
      assert.equal(await p.locator("#kmBalanceList").isVisible(), false);
    }

    // 4. Zero balance (explicit 0.00 + is_available: false)
    await ev(() => {
      window.balMock = {
        status: 200,
        body: JSON.stringify({
          is_available: false,
          balance_infos: [
            {
              currency: "CNY",
              total_balance: "0.00",
              granted_balance: "0.00",
              topped_up_balance: "0.00",
            },
          ],
        }),
      };
    });
    await click("checkBalance");
    await wait("账户当前不可用");
    assert.match(await p.locator("#kmBalanceStatus").textContent(), /不可用（余额不足/);
    assert.match(await p.locator("#kmBalanceList").textContent(), /总余额 0\.00/);

    // 5. Anti-double-click & late response discard on key change / stop
    await ev(() => {
      window.balDelay = 300;
      window.balMock = {
        status: 200,
        body: JSON.stringify({
          is_available: true,
          balance_infos: [
            {
              currency: "CNY",
              total_balance: "999.99",
              granted_balance: "0.00",
              topped_up_balance: "999.99",
            },
          ],
        }),
      };
    });
    const beforeCount = await ev(() => window.balReqs.length);
    await click("checkBalance");
    assert.equal(await p.locator("#checkBalance").isDisabled(), true);
    // Switching key while balance request is in flight -> discards late 999.99 response!
    await p.locator("#key").fill("sk-switched-key-1111222233339999");
    await p.waitForTimeout(420);
    assert.equal(await ev(() => window.balReqs.length), beforeCount + 1);
    assert.doesNotMatch(await p.locator("#kmBalanceList").textContent(), /999\.99/);
    assert.match(await p.locator("#kmBalanceStatus").textContent(), /尚未查询/);
  });

  await test("KeyManager: cross-tab key replace cancels in-flight quiz, preserves submit lock & sanitizes all sensitive data", async () => {
    // 1. Cross-tab key replacement while Q1 is in flight -> discards late response, 0 fills, 0 submits, revokes auth
    await open("quiz&delay=60&cpi=kmTabUser");
    const store = await installMemoryStore();
    const key1 = "sk-crosstab-old-111122223333aaaa";
    const key2 = "sk-crosstab-new-444455556666bbbb";
    await p.locator("summary").first().click();
    await p.locator("#key").fill(key1);
    await p.locator("#mode").selectOption("course");
    await wait("已保存密钥和本课");

    const tab2 = await p.context().newPage();
    tab2.on("dialog", (d) => d.accept());
    await tab2.route("**/*", (r) =>
      r.request().url().startsWith(origin)
        ? r.fulfill({ contentType: "text/html", body: html })
        : r.abort(),
    );
    await tab2.exposeFunction("readSetting", (k, f) =>
      store.has(k) ? store.get(k) : f,
    );
    await tab2.exposeFunction("writeSetting", (k, v) => {
      if (v == null) store.delete(k);
      else store.set(k, v);
    });
    await tab2.goto(origin + "?quiz&cpi=kmTabUser");
    await tab2.evaluate(() =>
      Object.assign(GM, { getValue: readSetting, setValue: writeSetting }),
    );
    await tab2.addScriptTag({ content: script });
    await tab2.locator("#fold").click();
    await tab2.locator("summary").first().click();

    await ev(() => (window.delay = 350));
    await click("go");
    await p.waitForFunction(() => calls.length === 1);

    // Replace key in tab2 while tab1 Q1 request is in flight
    await tab2.locator("#replaceKeyBtn").click();
    await tab2.locator("#replaceKeyInput").fill(key2);
    await tab2.locator("#confirmReplaceKey").click();
    await wait("已保存密钥已在其他位置更换", 6000);
    await p.waitForTimeout(450);
    assert.equal(await ev(() => document.querySelectorAll("input:checked").length), 0);
    assert.deepEqual(await ev(() => trace), []);
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    await tab2.close();

    // 2. Submit lock (lessonflow.pending) MUST survive key replacement & deletion
    await ev(() => sessionStorage.setItem("lessonflow.pending", '["c1","a","practice"]'));
    await click("forgetKey");
    await wait("已忘记密钥");
    assert.equal(
      await ev(() => sessionStorage.getItem("lessonflow.pending")),
      '["c1","a","practice"]',
      "deleting key must NEVER clear pending submit lock",
    );

    // 3. End-to-end sensitive data sanitization (key, Bearer, fingerprint, nickname, balance NEVER leaked in logs/diag/export/storage)
    await open("quiz&cpi=kmSanUser");
    await installMemoryStore();
    const sensitiveKey = "sk-sensitive-998877665544aabb";
    const sensitiveNick = "私密昵称SecretTag";
    const sensitiveFp = expectedSha256Fp(sensitiveKey);
    await ev(() => {
      const orig = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        if (o.url === "https://api.deepseek.com/user/balance") {
          setTimeout(
            () =>
              o.onload?.({
                status: 200,
                responseText: JSON.stringify({
                  is_available: true,
                  balance_infos: [
                    {
                      currency: "CNY",
                      total_balance: "777.8888",
                      granted_balance: "77.0000",
                      topped_up_balance: "700.8888",
                    },
                  ],
                }),
              }),
            10,
          );
          return { abort() {} };
        }
        return orig(o);
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill(sensitiveKey);
    await p.locator("#keyNickname").fill(sensitiveNick);
    await click("saveKey");
    await wait("密钥已保存");
    await p.locator("#kmFingerprint").filter({ hasText: sensitiveFp }).waitFor({ timeout: 3000 });
    await click("checkBalance");
    await wait("余额已刷新");

    await click("diag");
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      click("export"),
    ]);
    const exportedText = readFileSync(await download.path(), "utf8");
    const logText = await p.locator("#log").textContent();
    const pageStorageText = await ev(() =>
      JSON.stringify([sessionStorage, localStorage]),
    );
    const forbidden = [
      sensitiveKey,
      sensitiveNick,
      sensitiveFp,
      "777.8888",
      "700.8888",
      "Bearer",
    ];
    for (const token of forbidden) {
      assert.equal(exportedText.includes(token), false, `Export leaked: ${token}`);
      assert.equal(logText.includes(token), false, `Log leaked: ${token}`);
      assert.equal(pageStorageText.includes(token), false, `Page storage leaked: ${token}`);
    }
  });

  await test("KeyManager: R2 pre-write conflict detection across nickname, compare, replace, delete & course grant preserves submit lock", async () => {
    const slotKey = 'deepseek:["https://mooc1.chaoxing.com","r2User"]';
    const keyOld = "sk-r2-old-111122223333aaaa";
    const keyNew = "sk-r2-new-444455556666bbbb";

    // 1. External delete -> stale tab saveNickname & runCompareKey must NOT resurrect deleted key
    await open("quiz&cpi=r2User");
    const db1 = await installMemoryStore();
    await p.locator("summary").first().click();
    await p.locator("#key").fill(keyOld);
    await p.locator("#mode").selectOption("course");
    await wait("已保存密钥和本课");
    await ev(() => sessionStorage.setItem("lessonflow.pending", '["c1","a","practice"]'));
    db1.delete(slotKey);

    await p.locator("#keyNickname").fill("stale-nick");
    await click("saveNickname");
    await wait("被删除");
    assert.equal(db1.has(slotKey), false, "saveNickname must NEVER resurrect deleted key");
    assert.equal(await p.locator("#kmMasked").textContent(), "未配置");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(
      await ev(() => sessionStorage.getItem("lessonflow.pending")),
      '["c1","a","practice"]',
      "conflict resync must preserve pending submit lock",
    );

    // 2. External replace (with cleared courses) -> stale tab saveNickname / compare / forget / replace must NOT overwrite new key or resurrect old grant
    await open("quiz&cpi=r2User");
    const db2 = await installMemoryStore();
    await p.locator("summary").first().click();
    await p.locator("#key").fill(keyOld);
    await p.locator("#mode").selectOption("course");
    await wait("已保存密钥和本课");

    db2.set(slotKey, { key: keyNew, courses: [] });
    await p.locator("#keyNickname").fill("old-tab-rename");
    await click("saveNickname");
    await wait("被更换");
    assert.equal(db2.get(slotKey).key, keyNew, "must preserve externally replaced key");
    assert.deepEqual(db2.get(slotKey).courses, [], "must NOT resurrect revoked course grants");
    assert.equal(await p.locator("#kmMasked").textContent(), "sk-r2••••bbbb");
    assert.equal(await p.locator("#mode").inputValue(), "manual");

    // Same for local compare against stale tab after external replace
    await open("quiz&cpi=r2User");
    const db3 = await installMemoryStore();
    db3.set(slotKey, { key: keyOld, courses: ['["c1",""]'] });
    await reloadWithStore("c1");
    db3.set(slotKey, { key: keyNew, courses: [] });
    await click("compareKeyBtn");
    await p.locator("#compareKeyInput").fill(keyOld);
    await click("runCompareKey");
    await wait("被更换");
    assert.equal(db3.get(slotKey).key, keyNew);
    assert.deepEqual(db3.get(slotKey).courses, []);

    // Same for forgetKey when another tab replaced keyOld -> keyNew
    await open("quiz&cpi=r2User");
    const db4 = await installMemoryStore();
    db4.set(slotKey, { key: keyOld, courses: ['["c1",""]'] });
    await reloadWithStore("c1");
    db4.set(slotKey, { key: keyNew, courses: [] });
    await click("forgetKey");
    await wait("更换为新密钥");
    assert.equal(db4.get(slotKey).key, keyNew, "stale forgetKey must NOT blindly delete newer key");

    // 3. External grant revocation (same key) -> pure nickname edit must preserve revoked grants (not resurrect old course)
    await open("quiz&cpi=r2User");
    const db5 = await installMemoryStore();
    db5.set(slotKey, { key: keyOld, courses: ['["c1",""]'] });
    await reloadWithStore("c1");
    db5.set(slotKey, { key: keyOld, courses: [] });
    await p.locator("#keyNickname").fill("safe-nick");
    await click("saveNickname");
    await wait("已保存密钥昵称");
    assert.equal(db5.get(slotKey).key, keyOld);
    assert.deepEqual(db5.get(slotKey).courses, [], "metadata write must use latest courses, never resurrect revoked grant");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
  });

  await test("KeyManager: R3 saved-mode balance re-reads storage pre/post request & keeps temp mode independent", async () => {
    const slotKey = 'deepseek:["https://mooc1.chaoxing.com","r3User"]';
    const kSaved = "sk-r3-saved-111122223333eeff";
    const kTemp = "sk-r3-temp-4444555566669988";

    await open("quiz&cpi=r3User");
    const store = await installMemoryStore();
    await ev(() => {
      window.balReqs = [];
      window.balDelay = 10;
      window.balBody = JSON.stringify({
        is_available: true,
        balance_infos: [
          {
            currency: "CNY",
            total_balance: "321.9876",
            granted_balance: "0.0000",
            topped_up_balance: "321.9876",
          },
        ],
      });
      const orig = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        if (o.url === "https://api.deepseek.com/user/balance") {
          window.balReqs.push({ auth: o.headers?.Authorization });
          const body = window.balBody;
          const d = window.balDelay;
          const tid = setTimeout(() => o.onload?.({ status: 200, responseText: body }), d);
          return { abort() { clearTimeout(tid); } };
        }
        return orig(o);
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill(kSaved);
    await click("saveKey");
    await wait("密钥已保存");

    // 1. Delete saved key WHILE balance request is in flight -> post-read discards late balance & blocks reuse
    await ev(() => (window.balDelay = 300));
    await click("checkBalance");
    store.delete(slotKey);
    await wait("丢弃迟到的余额响应", 5000);
    assert.equal(await p.locator("#kmBalanceList").textContent(), "");
    assert.equal(await p.locator("#checkBalance").isDisabled(), true);
    assert.equal(await ev(() => window.balReqs.length), 1);

    // 2. Delete saved key BEFORE clicking checkBalance -> pre-read cancels with 0 new requests
    await p.locator("#key").fill(kSaved);
    await click("saveKey");
    await wait("密钥已保存");
    store.delete(slotKey);
    await click("checkBalance");
    await wait("已取消余额查询");
    assert.equal(await ev(() => window.balReqs.length), 1, "pre-read must block request for deleted saved key");

    // 3. Temporary mode remains independent even without cpi / persistent storage
    await open("quiz");
    await ev(() => {
      window.tempBalReqs = 0;
      const orig = GM.xmlHttpRequest;
      GM.xmlHttpRequest = (o) => {
        if (o.url === "https://api.deepseek.com/user/balance") {
          window.tempBalReqs++;
          setTimeout(
            () =>
              o.onload?.({
                status: 200,
                responseText: JSON.stringify({
                  is_available: true,
                  balance_infos: [
                    {
                      currency: "USD",
                      total_balance: "9.50",
                      granted_balance: "0.50",
                      topped_up_balance: "9.00",
                    },
                  ],
                }),
              }),
            10,
          );
          return { abort() {} };
        }
        return orig(o);
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill(kTemp);
    await click("checkBalance");
    await wait("余额已刷新");
    assert.equal(await ev(() => window.tempBalReqs), 1);
    assert.match(await p.locator("#kmBalanceList").textContent(), /USD：总余额 9\.50/);
  });

  await test("KeyManager: R2 same-key save/replace preserves external grant revocation & multi-course additions, different-key clears, reload keeps submit lock", async () => {
    const slotKey = 'deepseek:["https://mooc1.chaoxing.com","r2SameUser"]';
    const sameKey = "sk-same-key-111122223333aaaa";
    const diffKey = "sk-diff-key-444455556666bbbb";

    // 1. Same-key save & replace after Tab B revokes c1 -> courses stays [], mode syncs to manual, submit lock preserved
    for (const op of ["save", "replace"]) {
      await open("quiz&cpi=r2SameUser");
      const db = await installMemoryStore();
      await p.locator("summary").first().click();
      await p.locator("#key").fill(sameKey);
      await p.locator("#mode").selectOption("course");
      await wait("已保存密钥和本课");
      await ev(() => sessionStorage.setItem("lessonflow.pending", '["c1","a","practice"]'));

      // Tab B loads grant and switches back to manual
      const tabB = await p.context().newPage();
      tabB.on("dialog", (d) => d.accept());
      await tabB.route("**/*", (r) =>
        r.request().url().startsWith(origin)
          ? r.fulfill({ contentType: "text/html", body: html })
          : r.abort(),
      );
      await tabB.exposeFunction("readSetting", (k, f) => (db.has(k) ? db.get(k) : f));
      await tabB.exposeFunction("writeSetting", (k, v) => {
        if (v == null) db.delete(k);
        else db.set(k, v);
      });
      await tabB.goto(origin + "?quiz&cpi=r2SameUser");
      await tabB.evaluate(() =>
        Object.assign(GM, { getValue: readSetting, setValue: writeSetting }),
      );
      await tabB.addScriptTag({ content: script });
      await tabB.locator("#fold").click();
      await tabB.locator("summary").first().click();
      assert.equal(await tabB.locator("#mode").inputValue(), "course");
      await tabB.locator("#mode").selectOption("manual");
      await tabB.locator("#note").filter({ hasText: "已取消本课长期自动提交" }).waitFor();
      assert.deepEqual(db.get(slotKey).courses, []);
      await tabB.close();

      if (op === "save") {
        await p.locator("#key").fill(sameKey);
        await click("saveKey");
        await wait("密钥已保存");
      } else {
        await click("replaceKeyBtn");
        await p.locator("#replaceKeyInput").fill(sameKey);
        await click("confirmReplaceKey");
        await wait("已更新密钥元信息");
      }
      assert.deepEqual(db.get(slotKey).courses, [], `same-key ${op} must NOT resurrect revoked grant`);
      assert.equal(await p.locator("#mode").inputValue(), "manual", `stale tab mode must sync to manual after ${op}`);
      assert.equal(
        await ev(() => sessionStorage.getItem("lessonflow.pending")),
        '["c1","a","practice"]',
        `same-key ${op} must preserve pending submit lock`,
      );
      assert.equal(await ev(() => calls.length), 0);
    }

    // 2. Another course c2 added externally -> same-key save in stale Tab A preserves BOTH c1 and c2; different-key replace clears all; reload reflects latest
    await open("quiz&cpi=r2SameUser");
    const db2 = await installMemoryStore();
    await p.locator("summary").first().click();
    await p.locator("#key").fill(sameKey);
    await p.locator("#mode").selectOption("course");
    await wait("已保存密钥和本课");
    const curRec = db2.get(slotKey);
    db2.set(slotKey, { ...curRec, courses: ['["c1",""]', '["c2",""]'] });

    await p.locator("#key").fill(sameKey);
    await click("saveKey");
    await wait("密钥已保存");
    assert.deepEqual(db2.get(slotKey).courses, ['["c1",""]', '["c2",""]'], "same-key save must preserve grants added for other courses");

    // Different-key replace clears all grants
    await click("replaceKeyBtn");
    await p.locator("#replaceKeyInput").fill(diffKey);
    await click("confirmReplaceKey");
    await wait("已更换已保存密钥");
    assert.deepEqual(db2.get(slotKey).courses, [], "different-key replace must clear old-key grants");
    await reloadWithStore("c1");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(await p.locator("#kmMasked").textContent(), "sk-di••••bbbb");
  });

  await test("KeyManager: R1 async identity switch during read or fingerprint aborts write, delete, grant, metadata & native reveal", async () => {
    const slotA = 'deepseek:["https://mooc1.chaoxing.com","asyncUserA"]';
    const keyA = "sk-async-id-111122223333aaaa";

    async function setupAsyncIdPage() {
      await p?.context().close();
      p = await (await browser.newContext()).newPage();
      p.setDefaultTimeout(4500);
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("dialog", (d) => d.accept());
      await p.route("**/*", (r) =>
        r.request().url().startsWith(origin)
          ? r.fulfill({ contentType: "text/html", body: html })
          : r.abort(),
      );
      await p.goto(origin + "?quiz&cpi=asyncUserA");
      await ev(() => {
        window.revealCalls = 0;
        Object.assign(GM, {
          runtime: "safari-extension",
          requestNativeReveal: async () => {
            window.revealCalls++;
            return { ok: true, requestId: "req-1", expiresAt: Date.now() + 60000 };
          },
        });
      });
      const db = await installMemoryStore();
      await inject();
      await p.locator("summary").first().click();
      await p.locator("#key").fill(keyA);
      await p.locator("#mode").selectOption("course");
      await wait("已保存密钥和本课");
      return db;
    }

    const injectSwitchOnRead = async () => {
      await ev(() => {
        const read = GM.getValue;
        GM.getValue = async (...args) => {
          const val = await read(...args);
          history.replaceState(null, "", "?quiz&cpi=asyncUserB");
          return val;
        };
      });
    };

    // 1. Metadata (saveNickname) aborted when identity switches during GM.getValue
    {
      const db = await setupAsyncIdPage();
      await p.locator("#keyNickname").fill("must-not-write");
      await injectSwitchOnRead();
      await click("saveNickname");
      await wait("身份");
      assert.notEqual(db.get(slotA)?.meta?.nickname, "must-not-write");
      assert.equal(await p.locator("#kmMasked").textContent(), "未配置");
    }

    // 2. Save/Replace aborted when identity switches during GM.getValue
    {
      const db = await setupAsyncIdPage();
      await click("replaceKeyBtn");
      await p.locator("#replaceKeyInput").fill("sk-new-blocked-999988887777");
      await injectSwitchOnRead();
      await click("confirmReplaceKey");
      await wait("身份");
      assert.equal(db.get(slotA)?.key, keyA, "replace must NOT overwrite userA slot after identity change");
    }

    // 3. Delete (forgetKey) aborted when identity switches during GM.getValue
    {
      const db = await setupAsyncIdPage();
      await injectSwitchOnRead();
      await click("forgetKey");
      await wait("身份");
      assert.equal(db.get(slotA)?.key, keyA, "forgetKey must NOT delete userA slot after identity change");
    }

    // 4. Grant change (mode -> manual) aborted when identity switches during GM.getValue
    {
      const db = await setupAsyncIdPage();
      await injectSwitchOnRead();
      await p.locator("#mode").selectOption("manual");
      await p.waitForTimeout(300);
      assert.deepEqual(db.get(slotA)?.courses, ['["c1",""]'], "grant_remove must NOT mutate userA slot after identity change");
    }

    // 5. Native reveal: stable control fires 1; switch during GM.getValue fires 0; switch during SHA-256 fires 0
    {
      await setupAsyncIdPage();
      await click("nativeRevealBtn");
      await wait("60 秒单次查看请求");
      assert.equal(await ev(() => window.revealCalls), 1);

      await setupAsyncIdPage();
      await injectSwitchOnRead();
      await click("nativeRevealBtn");
      await wait("已取消原生查看请求");
      assert.equal(await ev(() => window.revealCalls), 0);

      await setupAsyncIdPage();
      await ev(() => {
        const origDigest = crypto.subtle.digest.bind(crypto.subtle);
        crypto.subtle.digest = async (...args) => {
          const out = await origDigest(...args);
          history.replaceState(null, "", "?quiz&cpi=asyncUserB");
          return out;
        };
      });
      await click("nativeRevealBtn");
      await wait("已取消原生查看请求");
      assert.equal(await ev(() => window.revealCalls), 0);
    }
  });

  await test("MultiTabQuiz: 1. 7-tab unready work card never labels video and distinguishes 4 Q1 control failures", async () => {
    await open("quiz&cpi=mtq1");
    await p.route("**/ananas/modules/work/index.html*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><body><div id="workHost"></div></body></html>',
      }),
    );
    await p.route("**/mooc-ans/work/doHomeWorkNew*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><head><title>章节测验</title></head><body><div id="paperRoot"></div></body></html>',
      }),
    );
    await ev(
      () =>
        new Promise((resolve) => {
          area.innerHTML =
            '<ul class="prev_ul">' +
            ["学习目标", "PPT", "同课异构", "章节测试", "其他学习视频", "推荐书目", "课程思政"]
              .map(
                (label, idx) =>
                  `<li class="${idx === 3 ? "active" : ""}" data-tab-id="tab-${idx + 1}">${label}</li>`,
              )
              .join("") +
            '</ul><div id="stage">' +
            '<div class="ans-attach-ct"><div class="ans-job-icon" aria-label="任务点未完成">任务</div>' +
            '<iframe id="wf" src="/ananas/modules/work/index.html"></iframe></div></div>';
          document.getElementById("wf").onload = () => resolve();
        }),
    );
    // Before inner doHomeWorkNew loads: card must NOT be mislabeled as "视频 · 待核对"
    await click("diag");
    const queueBefore = await p.locator("#queue").textContent();
    const infoBefore = await p.locator("#info").textContent();
    assert.doesNotMatch(queueBefore, /视频 · 待核对/, "unready work card must never show 视频 · 待核对");
    assert.match(queueBefore, /测验 · 待核对/);
    assert.match(infoBefore, /页签 4\/7/);
    assert.match(infoBefore, /测验待就绪|有未识别的必做任务/);

    // Mount inner doHomeWorkNew with 5 single-choice questions and test all 4 distinct failure sub-conditions on Q1
    const mountPaper = async (q1Html) => {
      await p.evaluate(
        (q1) =>
          new Promise((resolve) => {
            const wdoc = document.getElementById("wf").contentDocument;
            const host = wdoc.getElementById("workHost");
            host.innerHTML =
              '<iframe id="innerWork" src="/mooc-ans/work/doHomeWorkNew?jobid=w21"></iframe>';
            const inner = wdoc.getElementById("innerWork");
            inner.onload = () => {
              const d = inner.contentDocument;
              const okQ = (n) =>
                `<div class="TiMu"><div class="Zy_TItle">【单选题】第${n}题关于π与∞的题干</div>` +
                `<ul><li><label><input type="radio" name="q${n}">选项A-${n}</label></li>` +
                `<li><label><input type="radio" name="q${n}">选项B-${n}</label></li></ul></div>`;
              d.getElementById("paperRoot").innerHTML =
                `<h2>章节测验</h2><form id="form1"><div class="mark_sum">共 5 题</div>` +
                q1 +
                okQ(2) +
                okQ(3) +
                okQ(4) +
                okQ(5) +
                `<button type="submit">提交</button></form>`;
              resolve();
            };
          }),
        q1Html,
      );
      await click("diag");
      return p.locator("#info").textContent();
    };

    // 1a. Fewer than 2 native controls (0 inputs, non-standard unrecognized markup)
    const infoLt2 = await mountPaper(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】敏感题干SECRET_LT2</div><div class="plain-opts"><span>甲</span><span>乙</span></div></div>`,
    );
    assert.match(infoLt2, /第 1 题.*原生选项控件不足 2 个/);
    assert.match(infoLt2, /题1\(single/);
    assert.match(infoLt2, /题2\(single/);
    assert.doesNotMatch(infoLt2, /SECRET_LT2|甲|乙|w21/);

    // 1b. Multiple unassociated inputs inside same <li>
    const infoLiMulti = await mountPaper(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】敏感题干SECRET_LIMULTI</div><ul><li><input type="radio" name="q1"><input type="radio" name="q1"><span class="after">合并项</span></li></ul></div>`,
    );
    assert.match(infoLiMulti, /第 1 题.*同一列表项包含多个未关联控件/);
    assert.doesNotMatch(infoLiMulti, /SECRET_LIMULTI/);

    // 1c. Disabled control
    const infoDisabled = await mountPaper(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】敏感题干SECRET_DIS</div><ul><li><label><input type="radio" name="q1" disabled>选项1</label></li><li><label><input type="radio" name="q1">选项2</label></li></ul></div>`,
    );
    assert.match(infoDisabled, /第 1 题.*已禁用/);
    assert.doesNotMatch(infoDisabled, /SECRET_DIS/);

    // 1d. Type mismatch (checkbox inside 【单选题】)
    const infoMismatch = await mountPaper(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】敏感题干SECRET_TYPE</div><ul><li><label><input type="checkbox" name="q1">选项1</label></li><li><label><input type="checkbox" name="q1">选项2</label></li></ul></div>`,
    );
    assert.match(infoMismatch, /第 1 题.*题型与控件类型不符/);
    assert.doesNotMatch(infoMismatch, /SECRET_TYPE/);
  });

  await test("MultiTabQuiz: 2. 5 single-choice Chaoxing custom rows & hidden radio + π/∞/sup/sub parse, select, readback and submit once", async () => {
    // Part A: Chaoxing .stem_answer .answerBg custom option rows + hidden answer input (must NOT mutate hidden input directly!)
    await open("quiz&cpi=mtq2a");
    await p.route("**/ananas/modules/work/index.html*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><body><iframe id="innerWork" src="/mooc-ans/work/doHomeWorkNew?jobid=w5custom"></iframe></body></html>',
      }),
    );
    await p.route("**/mooc-ans/work/doHomeWorkNew*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><title>章节测验</title></head><body>
          <h2>章节测验 · 信号的描述与分类</h2>
          <form id="form1"><div class="mark_sum">共 5 题</div><div id="qs"></div><button type="submit" id="subBtn">提交</button></form>
          <script>
            window.__hiddenDirectMutations = 0;
            const qs = document.getElementById('qs');
            const specs = [
              { stem: '周期信号的周期 T = 2π/ω，其基波频率为？', opts: ['f = ω/(2π)', 'f = 2πω', 'f = ∞', 'e<sup>-t</sup>'] },
              { stem: '冲激信号 δ(t) 在 t=0 处趋于 ∞，满足 x<sub>0</sub> 性质的是？', opts: ['性质甲', '性质乙', '性质丙', '性质丁'] },
              { stem: '连续时间信号 x(t) = e<sup>-2t</sup> 属于？', opts: ['能量信号', '功率信号', '非确定信号', '离散信号'] },
              { stem: '关于采样间隔 T<sub>s</sub> 与频率的关系？', opts: ['反比', '正比', '无关', '常数 ∞'] },
              { stem: '下列满足周期性 sin(πt) 的选项是？', opts: ['T=1', 'T=2', 'T=π', 'T=2π'] },
            ];
            specs.forEach((sp, idx) => {
              const qn = idx + 1;
              const div = document.createElement('div');
              div.className = 'TiMu';
              div.innerHTML = '<div class="Zy_TItle">【单选题】' + qn + '. ' + sp.stem + '</div>' +
                '<div class="stem_answer">' +
                sp.opts.map((opt, oi) =>
                  '<div class="clearfix answerBg singleQ" data-value="' + String.fromCharCode(65 + oi) + '">' +
                    '<span class="num_option fl" data="' + String.fromCharCode(65 + oi) + '">' + String.fromCharCode(65 + oi) + '</span>' +
                    '<div class="fl answer_p"><p>' + opt + '</p></div>' +
                  '</div>'
                ).join('') +
                '</div><input type="hidden" name="answer' + qn + '" value="">';
              const rows = Array.from(div.querySelectorAll('.answerBg'));
              const hidden = div.querySelector('input[type=hidden]');
              let trustedHiddenVal = '';
              const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
              Object.defineProperty(hidden, 'value', {
                get() { return desc.get.call(this); },
                set(v) {
                  if (v !== trustedHiddenVal) window.__hiddenDirectMutations++;
                  desc.set.call(this, v);
                }
              });
              rows.forEach((row) => {
                row.addEventListener('click', () => {
                  rows.forEach((r) => {
                    r.classList.remove('check_answer');
                    r.querySelector('.num_option').classList.remove('check_answer');
                  });
                  row.classList.add('check_answer');
                  row.querySelector('.num_option').classList.add('check_answer');
                  trustedHiddenVal = row.dataset.value;
                  hidden.value = trustedHiddenVal;
                });
              });
              qs.appendChild(div);
            });
            document.getElementById('subBtn').addEventListener('click', (e) => {
              e.preventDefault();
              window.top.record('submit-custom');
              setTimeout(() => {
                const icon = window.top.document.querySelector('.ans-job-icon');
                icon.setAttribute('aria-label', '任务点已完成');
              }, 120);
            });
          </script>
        </body></html>`,
      }),
    );
    await ev(
      () =>
        new Promise((resolve) => {
          window.record = record;
          document.querySelector("[data-chapter-id=b]").remove();
          area.innerHTML =
            '<div class="ans-attach-ct"><div class="ans-job-icon" aria-label="任务点未完成">任务</div>' +
            '<iframe id="wf" src="/ananas/modules/work/index.html"></iframe></div>';
          // Shuffled target options across 5 questions
          const expectedMap = { q1: ["o3"], q2: ["o1"], q3: ["o4"], q4: ["o2"], q5: ["o3"] };
          GM.xmlHttpRequest = (o) => {
            const q = JSON.parse(JSON.parse(o.data).messages[1].content);
            calls.push(q);
            const a = { id: q.id, selected: expectedMap[q.id], uncertain: false };
            setTimeout(
              () =>
                o.onload({
                  status: 200,
                  responseText: JSON.stringify({
                    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(a) } }],
                  }),
                }),
              10,
            );
            return { abort() {} };
          };
          const wf = document.getElementById("wf");
          wf.onload = () => {
            const inner = wf.contentDocument.getElementById("innerWork");
            if (inner?.contentDocument?.readyState === "complete") resolve();
            else inner.onload = () => resolve();
          };
        }),
    );
    await click("diag");
    const diagText = await p.locator("#info").textContent();
    assert.match(diagText, /可解析 5 题/);
    await start("auto");
    await wait("完成 ·", 7000);
    assert.deepEqual(await ev(() => trace), ["submit-custom"]);
    const verifyCustom = await ev(() => {
      const inner = document.getElementById("wf").contentDocument.getElementById("innerWork").contentDocument;
      const selected = Array.from(inner.querySelectorAll(".TiMu")).map((b) => {
        const rows = Array.from(b.querySelectorAll(".answerBg"));
        return rows.flatMap((r, j) => (r.classList.contains("check_answer") ? ["o" + (j + 1)] : []));
      });
      return {
        selected,
        hiddenMutations: inner.defaultView.__hiddenDirectMutations,
        q1Stem: calls[0].stem,
        q1Opt4: calls[0].options[3].text,
        q2Stem: calls[1].stem,
        q3Stem: calls[2].stem,
        q4Stem: calls[3].stem,
      };
    });
    assert.deepEqual(verifyCustom.selected, [["o3"], ["o1"], ["o4"], ["o2"], ["o3"]]);
    assert.equal(verifyCustom.hiddenMutations, 0, "must never mutate hidden inputs directly");
    assert.match(verifyCustom.q1Stem, /π/);
    assert.match(verifyCustom.q1Opt4, /e\^\{-t\}/);
    assert.match(verifyCustom.q2Stem, /∞/);
    assert.match(verifyCustom.q2Stem, /x_\{0\}/);
    assert.match(verifyCustom.q3Stem, /e\^\{-2t\}/);
    assert.match(verifyCustom.q4Stem, /T_\{s\}/);

    // Part B: Hidden native input[type=radio] paired with classic Chaoxing <label class="fl before">A</label><a class="fl after">选项正文</a>
    await open("quiz&cpi=mtq2b");
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="hiddenNative"><div class="chapter-practice" data-total="2">' +
        [1, 2]
          .map(
            (n) =>
              `<div class="TiMu"><h3 class="Zy_TItle">【单选题】隐藏单选第${n}题</h3><ul class="Zy_ulTop">` +
              `<li><label class="fl before"><input type="radio" name="hn${n}" style="display:none"><i>A</i></label><a class="fl after">正文甲${n}</a></li>` +
              `<li><label class="fl before"><input type="radio" name="hn${n}" style="display:none"><i>B</i></label><a class="fl after">正文乙${n}</a></li>` +
              `</ul></div>`,
          )
          .join("") +
        '<button type="submit">提交</button></div></div>';
      window.answer = { selected: ["o2"] };
    });
    await click("diag");
    assert.match(await p.locator("#info").textContent(), /可解析 2 题/);
    await start("fill");
    await wait("已回填");
    const hnCheck = await ev(() => ({
      optTexts: calls[0].options.map((o) => o.text),
      checked: Array.from(document.querySelectorAll(".TiMu")).map((b) =>
        Array.from(b.querySelectorAll("input[type=radio]")).map((c) => c.checked),
      ),
    }));
    assert.match(hnCheck.optTexts[0], /正文甲1/);
    assert.match(hnCheck.optTexts[1], /正文乙1/);
    assert.deepEqual(hnCheck.checked, [
      [false, true],
      [false, true],
    ]);
  });

  await test("MultiTabQuiz: 3. click no-op, rerender/reorder, existing conflict, and invalid response never mis-submit", async () => {
    const buildCustomPage = async (opts = {}) => {
      await open("quiz&cpi=mtq3");
      await p.evaluate((cfg) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="customGuard"><div class="chapter-practice" data-total="2">' +
          [1, 2]
            .map(
              (n) =>
                `<div class="TiMu"><div class="Zy_TItle">【单选题】防错第${n}题</div><div class="stem_answer">` +
                `<div class="clearfix answerBg singleQ" data-value="A"><span class="num_option fl" data="A">A</span><div class="fl answer_p"><p>项甲${n}</p></div></div>` +
                `<div class="clearfix answerBg singleQ" data-value="B"><span class="num_option fl" data="B">B</span><div class="fl answer_p"><p>项乙${n}</p></div></div>` +
                `</div></div>`,
            )
            .join("") +
          '<button type="submit" id="subG">提交</button></div></div>';
        document.getElementById("subG").onclick = (e) => {
          e.preventDefault();
          record("submit");
        };
        document.querySelectorAll(".TiMu").forEach((b, qi) => {
          const rows = Array.from(b.querySelectorAll(".answerBg"));
          if (cfg.preselectQ2 && qi === 1) {
            rows[0].classList.add("check_answer");
            rows[0].querySelector(".num_option").classList.add("check_answer");
          }
          rows.forEach((row) => {
            row.addEventListener("click", () => {
              if (cfg.noopClick) return;
              rows.forEach((r) => {
                r.classList.remove("check_answer");
                r.querySelector(".num_option").classList.remove("check_answer");
              });
              row.classList.add("check_answer");
              row.querySelector(".num_option").classList.add("check_answer");
            });
          });
        });
        window.answer = cfg.invalidResp
          ? { selected: ["o9"], uncertain: false }
          : { selected: ["o2"], uncertain: false };
        if (cfg.reorderDuringSolve) {
          const orig = GM.xmlHttpRequest;
          GM.xmlHttpRequest = (o) => {
            const box = document.querySelector(".TiMu .stem_answer");
            box.appendChild(box.firstElementChild);
            return orig(o);
          };
        }
      }, opts);
    };

    // 3a. Click no-op: click does not update DOM selected state -> readback fails, zero submit
    await buildCustomPage({ noopClick: true });
    await start("auto");
    await wait(/回读|发生变化/);
    assert.deepEqual(await ev(() => trace), []);

    // 3b. Option reorder mid-request -> fails before click, zero submit
    await buildCustomPage({ reorderDuringSolve: true });
    await start("auto");
    await wait("发生变化");
    assert.deepEqual(await ev(() => trace), []);

    // 3c. Existing conflicting answer on Q2 -> conflict error, preserves existing selection, zero submit
    await buildCustomPage({ preselectQ2: true });
    await start("auto");
    await wait("第 2 题存在冲突");
    assert.deepEqual(await ev(() => trace), []);
    assert.equal(
      await ev(() => document.querySelectorAll(".TiMu")[1].querySelectorAll(".answerBg")[0].classList.contains("check_answer")),
      true,
    );

    // 3d. Invalid AI response -> stops cleanly, zero submit
    await buildCustomPage({ invalidResp: true });
    await start("auto");
    await wait(/答案无效|未返回有效结果|未能解析/, 8000);
    assert.deepEqual(await ev(() => trace), []);
  });

  await test("MultiTabQuiz: 4. 7-tab sequential quizzes at Tab 4 with overlapping Tab 5 mount, duplicate wrapper IDs, and start-from-Tab1", async () => {
    const setup7Tab = async (initialTabIdx = 3, mode = "auto", optionalTabs = false) => {
      await open("quiz&cpi=mtq4");
      // Simulate the real tab 3 -> 4 transition with a parser blocked in <head>.
      let headLoads = 0;
      await p.route("**/slow-head.js", async (route) => {
        headLoads++;
        await new Promise((resolve) => setTimeout(resolve, 850));
        await route.fulfill({ contentType: "application/javascript", body: "void 0;" });
      });
      await p.route("**/ananas/modules/work/index.html*", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html><body><div id="wmount"></div></body></html>',
        }),
      );
      await p.route("**/mooc-ans/work/doHomeWorkNew*", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html><head><title>章节测验</title>${initialTabIdx === 0 ? '<script src="/slow-head.js"></script>' : ""}</head><body>
            <h2>章节测验</h2><form id="form1"><div class="mark_sum">共 5 题</div><div id="qs"></div><button type="submit" id="sub4">提交</button></form>
            <script>
              const qs = document.getElementById('qs');
              for (let i = 1; i <= 5; i++) {
                const d = document.createElement('div');
                d.className = 'TiMu';
                d.innerHTML = '<div class="Zy_TItle">【单选题】测验题' + i + '</div><div class="stem_answer">' +
                  ['A','B','C'].map((L) => '<div class="clearfix answerBg singleQ" data-value="' + L + '"><span class="num_option fl" data="' + L + '">' + L + '</span><div class="fl answer_p"><p>选项' + L + i + '</p></div></div>').join('') +
                  '</div>';
                const rows = Array.from(d.querySelectorAll('.answerBg'));
                rows.forEach((row) => row.addEventListener('click', () => {
                  rows.forEach((r) => { r.classList.remove('check_answer'); r.querySelector('.num_option').classList.remove('check_answer'); });
                  row.classList.add('check_answer'); row.querySelector('.num_option').classList.add('check_answer');
                }));
                qs.appendChild(d);
              }
              document.getElementById('sub4').addEventListener('click', (e) => {
                e.preventDefault();
                window.top.record('submit-tab4');
                window.top.__tab4Done = true;
                setTimeout(() => {
                  const icon = window.top.document.querySelector('#tab4Card .ans-job-icon');
                  if (icon) icon.setAttribute('aria-label', '任务点已完成');
                  window.top.__updateUnfinish?.();
                }, 100);
              });
            </script></body></html>`,
        }),
      );
      await p.route("**/ananas/modules/video/index.html", r => r.fulfill({
        contentType: "text/html", body: "<video controls></video>",
      }));
      await p.route("**/ananas/modules/innerbook/index.html", r => r.fulfill({
        contentType: "text/html", body: '<iframe class="ans-attach-online" src="https://resapi.chaoxing.com/innerurlNew"></iframe>',
      }));
      await p.route("https://resapi.chaoxing.com/**", r => r.fulfill({
        contentType: "text/html", body: "Optional book",
      }));
      await p.route("**/mooc-ans/knowledge/cards?*", (r) => {
        const u = new URL(r.request().url());
        const t = u.searchParams.get("tab") || "0";
        if (u.searchParams.has("num")) {
          const num = u.searchParams.get("num");
          const contents = num === "4"
            ? '<div class="ans-attach-ct videoContainer"><iframe class="ans-insertvideo-online" src="/ananas/modules/video/index.html"></iframe></div>'.repeat(4)
            : num === "5"
              ? '<div class="ans-attach-ct"><iframe class="ans-book" src="/ananas/modules/innerbook/index.html"></iframe></div>'
              : "课程思政正文";
          return r.fulfill({contentType:"text/html",body:'<div class="ans-cc">' + contents + '</div>'});
        }
        return r.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html><body><div class="ans-cc" data-tab="${t}">页签 ${Number(t) + 1} 纯文字参考资料</div></body></html>`,
        });
      });

      await p.evaluate(({startIdx, optionalTabs}) => {
        window.record = record;
        window.__tab2Done = false;
        window.__tab4Done = false;
        window.__tab5Done = [false, false];
        window.__tabSwitchHistory = [];
        document.querySelector("#coursetree").innerHTML =
          '<div id="cur21" class="posCatalog_select posCatalog_active"><span>2.1 课程绪论</span><input type=hidden class=jobUnfinishCount value=4></div>' +
          '<div id="cur22" class="posCatalog_select"><span class=posCatalog_name onclick="record(\'next-chapter\')">2.2 下一节</span></div>';
        const labels = ["学习目标", "PPT", "同课异构", "章节测试", "其他学习视频", "推荐书目", "课程思政"];
        area.innerHTML =
          '<ul class="prev_ul">' +
          labels
            .map(
              (l, idx) =>
                `<li class="${idx === startIdx ? "active" : ""}" data-tab-id="t21-${idx + 1}" data-idx="${idx}">${l}</li>`,
            )
            .join("") +
          '</ul><div id="stage"></div>';
        const updateUnfinish = () => {
          const rem =
            (window.__tab2Done ? 0 : 1) +
            (window.__tab4Done ? 0 : 1) +
            (window.__tab5Done[0] ? 0 : 1) +
            (window.__tab5Done[1] ? 0 : 1);
          document.querySelector(".jobUnfinishCount").value = String(rem);
        };
        window.__updateUnfinish = updateUnfinish;
        const stage = document.getElementById("stage");
        const renderTab = (idx) => {
          window.__tabSwitchHistory.push(idx + 1);
          document.querySelectorAll(".prev_ul li").forEach((li, i) => li.classList.toggle("active", i === idx));
          if (optionalTabs && idx >= 4) {
            window.__tab5Done = [true, true];
            stage.innerHTML = `<iframe src="/mooc-ans/knowledge/cards?num=${idx}&knowledgeid=21&courseid=c1"></iframe>`;
          } else if (idx === 1) {
            // Tab 2: scrollable PPT doc inside standard .panView / documentElement
            stage.innerHTML =
              `<div class="ans-attach-ct" id="tab2Card"><span class="ans-job-icon ans-job-document" aria-label="${window.__tab2Done ? "任务点已完成" : "任务点未完成"}">doc</span>` +
              `<iframe class="insertdoc-online-ppt" jobid="ppt21" style="width:320px;height:220px"></iframe></div>`;
            const f = stage.querySelector("iframe");
            const d = f.contentDocument;
            d.body.innerHTML = '<div class="imglook" style="height:200px;overflow-y:auto"><div style="height:900px">PPT Slide</div></div>';
            const box = d.querySelector(".imglook");
            box.addEventListener("scroll", () => {
              if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2 && !window.__tab2Done) {
                window.__tab2Done = true;
                record("doc-tab2");
                setTimeout(() => {
                  const ic = document.querySelector("#tab2Card .ans-job-icon");
                  if (ic) ic.setAttribute("aria-label", "任务点已完成");
                  updateUnfinish();
                }, 80);
              }
            });
          } else if (idx === 3) {
            // Tab 4: 5-question quiz with delayed inner doHomeWorkNew mount (350ms)
            stage.innerHTML =
              `<div class="ans-attach-ct" id="tab4Card"><div class="ans-job-icon" aria-label="${window.__tab4Done ? "任务点已完成" : "任务点未完成"}">任务</div>` +
              `<iframe id="wf4" src="/ananas/modules/work/index.html"></iframe></div>`;
            const wf = document.getElementById("wf4");
            wf.onload = () => {
              setTimeout(() => {
                if (!wf.isConnected) return;
                const m = wf.contentDocument.getElementById("wmount");
                if (m) m.innerHTML = '<iframe src="/mooc-ans/work/doHomeWorkNew?jobid=quiz21"></iframe>';
              }, 350);
            };
          } else if (idx === 4) {
            // Tab 5: Simulate Chaoxing overlapping transition + TWO video cards sharing duplicate wrapper id="ext-dup"
            // Phase 1 (0..320ms): two loading video cards with duplicate wrapper id="ext-dup" and no jobid yet
            stage.innerHTML =
              '<div class="ans-attach-ct videoContainer" id="ext-dup"><div class="ans-job-icon ans-job-video" aria-label="任务点未完成">任务</div><iframe class="ans-insertvideo-online"></iframe></div>' +
              '<div class="ans-attach-ct videoContainer" id="ext-dup"><div class="ans-job-icon ans-job-video" aria-label="任务点未完成">任务</div><iframe class="ans-insertvideo-online"></iframe></div>';
            setTimeout(() => {
              if (!document.querySelector(".prev_ul li[data-idx='4']").classList.contains("active")) return;
              stage.innerHTML = [0, 1]
                .map(
                  (vi) =>
                    `<div class="ans-attach-ct videoContainer" id="ext-dup" data-v="${vi}"><div class="ans-job-icon ans-job-video" aria-label="${window.__tab5Done[vi] ? "任务点已完成" : "任务点未完成"}">任务</div>` +
                    `<iframe class="ans-insertvideo-online" jobid="vid21-${vi + 1}"></iframe></div>`,
                )
                .join("");
              stage.querySelectorAll("iframe.ans-insertvideo-online").forEach((f, vi) => {
                const d = f.contentDocument;
                d.body.innerHTML = "<video class=vjs-tech width=200 height=100></video>";
                const v = d.querySelector("video");
                let paused = true, ended = false;
                Object.defineProperties(v, {
                  paused: { get: () => paused },
                  ended: { get: () => ended },
                  duration: { value: 10 },
                  readyState: { value: 4 },
                });
                v.pause = () => { paused = true; };
                v.play = async () => {
                  record("vid5-" + (vi + 1));
                  paused = false;
                  setTimeout(() => {
                    ended = true;
                    v.dispatchEvent(new Event("ended"));
                    window.__tab5Done[vi] = true;
                    const ic = stage.querySelector(`[data-v="${vi}"] .ans-job-icon`);
                    if (ic) ic.setAttribute("aria-label", "任务点已完成");
                    updateUnfinish();
                  }, 100);
                };
              });
            }, 320);
          } else {
            // Text-only tabs (1, 3, 6, 7)
            stage.innerHTML = `<iframe src="/mooc-ans/knowledge/cards?tab=${idx}"></iframe>`;
          }
          updateUnfinish();
        };
        document.querySelectorAll(".prev_ul li").forEach((li, idx) => {
          li.addEventListener("click", () => renderTab(idx));
        });
        window.answer = { selected: ["o2"], uncertain: false };
        renderTab(startIdx);
      }, {startIdx:initialTabIdx, optionalTabs});
      await p.waitForTimeout(450);
      return () => headLoads;
    };

    // 4a. Start directly from Tab 4: solves 5 Qs before videos and doc, submits once, advances chapter!
    await setup7Tab(3, "auto");
    await start("auto");
    await wait("等待新章节标识", 14000);
    const res4a = await ev(() => ({
      trace: [...trace],
      calls: calls.length,
      switches: [...window.__tabSwitchHistory],
    }));
    const log4a = await p.locator("#log").textContent();
    assert.deepEqual(res4a.trace, ["submit-tab4", "vid5-1", "vid5-2", "doc-tab2", "next-chapter"]);
    assert.equal(res4a.calls, 5, "all 5 questions solved once on the first visit to Tab 4");
    assert.doesNotMatch(log4a, /60 秒无人处理将暂跳本节/, "normal Tab 4->5 transition must NOT spam 60s defer");
    assert.doesNotMatch(log4a, /任务标识重复/, "duplicate wrapper id on loading cards must NOT false-trigger duplicate task ID");

    // 4b. Start from Tab 1 sequentially: finishes doc on Tab 2, submits quiz on Tab 4 before Tab 5 videos!
    const headLoads = await setup7Tab(0, "auto");
    await start("auto");
    await wait("等待新章节标识", 14000);
    const res4b = await ev(() => ({ trace: [...trace], calls: calls.length }));
    assert.deepEqual(res4b.trace, ["doc-tab2", "submit-tab4", "vid5-1", "vid5-2", "next-chapter"]);
    assert.equal(res4b.calls, 5);
    assert.ok(headLoads() === 1);
    assert.doesNotMatch(await p.locator("#log").textContent(), /无法使用标签页存储/);

    // Optional resources in tabs 5–7 follow the completed quiz.
    await setup7Tab(0, "auto", true);
    await start("auto");
    await wait("等待新章节标识", 14000);
    assert.deepEqual(await ev(() => [...trace]), ["doc-tab2", "submit-tab4", "next-chapter"]);
    assert.deepEqual(await ev(() => window.__tabSwitchHistory), [1,2,3,4,5,6,7]);
    const optionalLog = await p.locator("#log").textContent();
    for (const tab of [6,7])
      assert.ok(optionalLog.includes("本页无任务点，切换至页签 " + tab));

    // 4c. Manual mode stays on Tab 4: never requests API or submits
    await setup7Tab(3, "manual");
    await start("manual");
    await wait("请手动完成章节测验", 12000);
    assert.equal(await ev(() => calls.length), 0);
    assert.deepEqual(await ev(() => window.__tabSwitchHistory), [4]);
    assert.ok(!(await ev(() => trace.includes("submit-tab4"))));
  });

  await test("MultiTabQuiz: 5. genuine blocked frame on Tab 5 defers after 60s simulated clock and preserves pending Tab 4 quiz", async () => {
    await open("quiz&cpi=mtq5");
    await useDeferredOrder();
    await p.route("**/ananas/modules/work/index.html*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><body><iframe src="/mooc-ans/work/doHomeWorkNew?jobid=quizDefer"></iframe></body></html>',
      }),
    );
    await p.route("**/mooc-ans/work/doHomeWorkNew*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html><head><title>章节测验</title></head><body><h2>章节测验</h2><form id="form1"><div class="mark_sum">共 1 题</div><div class="TiMu"><div class="Zy_TItle">【单选题】暂跳保留测验</div><ul><li><label><input type="radio" name="qd">甲</label></li><li><label><input type="radio" name="qd">乙</label></li></ul></div><button type="submit">提交</button></form></body></html>',
      }),
    );
    await ev(() => {
      window.shift = 0;
      const clock = Date.now;
      Date.now = () => clock() + window.shift;
      area.innerHTML =
        '<ul class="prev_ul">' +
        '<li class="active" data-tab-id="td1">章节测试</li>' +
        '<li data-tab-id="td2">阻塞视频页</li>' +
        '</ul><div id="stage"></div>';
      const stage = document.getElementById("stage");
      const showTab = (idx) => {
        document.querySelectorAll(".prev_ul li").forEach((li, i) => li.classList.toggle("active", i === idx));
        if (idx === 0) {
          stage.innerHTML =
            '<div class="ans-attach-ct"><div class="ans-job-icon" aria-label="任务点未完成">任务</div><iframe src="/ananas/modules/work/index.html"></iframe></div>';
        } else {
          // Genuinely permanently blocked cross-origin/sandboxed required iframe
          stage.innerHTML = '<iframe sandbox="" srcdoc="blocked"></iframe>';
        }
      };
      document.querySelectorAll(".prev_ul li").forEach((li, idx) => li.addEventListener("click", () => showTab(idx)));
      showTab(0);
    });
    await p.waitForTimeout(350);
    await start("auto");
    // Should first wait cleanly in tab-load state without premature 60s defer spam
    await wait("等待目标页签 2 加载", 5000);
    assert.doesNotMatch(await p.locator("#log").textContent(), /60 秒无人处理将暂跳本节/);
    // Advance past 12s tab settle window -> enters 60s defer countdown
    await ev(() => { window.shift = 13000; });
    await wait("无人处理", 5000);
    // Advance past 60s total defer window -> defers chapter once, preserves Tab 1 quiz location in summary, never claims full course done
    await ev(() => { window.shift = 75000; });
    await wait("完成 ·", 7000);
    assert.deepEqual(await ev(() => trace), ["next", "v3", "donev3"]);
    const summary = await p.locator("#summary").textContent();
    assert.match(summary, /第 1 节暂跳/);
    assert.match(summary, /页签 1/);
    assert.doesNotMatch(await p.locator("#note").textContent(), /全课已完成/);
  });

  await test("MultiTabQuiz: 6. R1-R3 real .Zy_ulTop li[role=radio] without aria-checked, ARIA/hidden conflicts, delayed update, roleBadge & pre-confirm change", async () => {
    const buildSiteFixture = async (cfg) => {
      await open("quiz&cpi=mtq6");
      await p.evaluate((cfg) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="r13"><form class="chapter-practice" data-total="2"><button type="submit" id="sub13">提交</button></form></div>';
        const form = area.querySelector("form");
        window.sent13 = [];
        window.answer = { selected: ["o2"], uncertain: false };
        for (let i = 1; i <= 2; i++) {
          const b = document.createElement("div");
          b.className = "TiMu newTiMu";
          b.innerHTML =
            `<div class="Zy_TItle">【单选题】R13合成题${i}</div><ul class="Zy_ulTop"></ul>` +
            `<input type="hidden" name="answer${i}" value="${cfg.initHidden || ""}">` +
            `<input type="hidden" name="answertype${i}" value="0">`;
          const field = b.querySelector(`input[name="answer${i}"]`);
          for (const L of ["A", "B", "C"]) {
            const li = document.createElement("li");
            li.setAttribute("qid", String(i));
            li.setAttribute("qtype", "0");
            li.innerHTML = `<div><span class="num_option" data="${L}">${L}</span></div><a class="after">完整正文${i}${L}</a>`;
            const badge = li.querySelector("span");
            const roleEl = cfg.roleOnBadge ? badge : li;
            roleEl.setAttribute("role", "radio");
            roleEl.setAttribute("aria-label", L);
            if (cfg.withAria) roleEl.setAttribute("aria-checked", "false");
            li.onclick = () => {
              li.classList.add("check_answer");
              badge.classList.add("check_answer");
              const applySync = () => {
                if (!cfg.skipHidden) field.value = L;
                if (cfg.withAria && !cfg.keepAriaFalse)
                  roleEl.setAttribute("aria-checked", "true");
              };
              if (cfg.delayMs) setTimeout(applySync, cfg.delayMs);
              else applySync();
            };
            b.querySelector("ul").append(li);
          }
          form.insertBefore(b, form.querySelector("button"));
        }
        form.querySelector("button").onclick = (e) => {
          e.preventDefault();
          if (cfg.confirmDialogMutate) {
            const box = document.createElement("div");
            box.setAttribute("role", "dialog");
            box.innerHTML = '<p>确认提交？</p><button id="dlgOk">确定</button><button id="dlgCancel">取消</button>';
            document.body.append(box);
            // Mutate hidden field before confirmation click -> must abort confirm!
            form.querySelector('input[name="answer1"]').value = "A";
            box.querySelector("#dlgOk").onclick = () => {
              window.sent13.push("confirmed");
              box.remove();
            };
            return;
          }
          window.sent13.push(
            [...new FormData(form)]
              .filter(([k]) => /^answer\d+$/.test(k))
              .map(([, v]) => v),
          );
          setTimeout(() => area.querySelector("#r13").classList.add("ans-job-finished"), 80);
        };
      }, cfg);
    };

    // 6a. Real Chaoxing li[role=radio] without aria-checked + delayed 90ms hidden field sync -> succeeds & submits ["B","B"]
    await buildSiteFixture({ delayMs: 90 });
    await start("auto");
    await wait("完成 ·", 7000);
    assert.deepEqual(await ev(() => window.sent13), [["B", "B"]]);

    // 6b. role on badge (.num_option) still extracts full sibling .after text and submits
    await buildSiteFixture({ roleOnBadge: true, withAria: true });
    await start("auto");
    await wait("完成 ·", 7000);
    assert.deepEqual(await ev(() => window.sent13), [["B", "B"]]);
    assert.equal(
      await ev(() => calls.every((q) => q.options.every((o) => o.text.includes("完整正文")))),
      true,
    );

    // 6c. aria-checked stays false despite .check_answer -> blocked, zero submit
    await buildSiteFixture({ withAria: true, keepAriaFalse: true });
    await start("auto");
    await wait(/冲突|回读|不一致/, 5000);
    assert.deepEqual(await ev(() => window.sent13), []);

    // 6d. hidden answer field stays empty -> blocked, zero submit
    await buildSiteFixture({ skipHidden: true });
    await start("auto");
    await wait(/不一致|回读/, 5000);
    assert.deepEqual(await ev(() => window.sent13), []);

    // 6e. hidden answer field pre-filled with "A" while UI unselected -> conflict, zero submit, preserves "A"
    await buildSiteFixture({ initHidden: "A", skipHidden: true });
    await start("auto");
    await wait(/不一致|冲突/, 5000);
    assert.deepEqual(await ev(() => window.sent13), []);
    assert.equal(await ev(() => document.querySelector('input[name="answer1"]').value), "A");

    // 6f. hidden answer mutates during confirm dialog -> confirmation aborted, zero confirm
    await buildSiteFixture({ confirmDialogMutate: true });
    await start("auto");
    await wait(/不一致|已变化|核实/, 6000);
    assert.deepEqual(await ev(() => window.sent13), []);
  });

  await test("MultiTabQuiz: 7. R10 qid/name/id conflict, cross-question duplicate key, no-qid fallback & dynamic field swap", async () => {
    const setupR10 = async (variant) => {
      await open("quiz&cpi=r10_" + variant);
      await p.evaluate((variant) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="r10"><form class="chapter-practice" data-total="3"><button type="submit">提交</button></form></div>';
        const form = area.querySelector("form");
        window.sentR10 = [];
        window.answer = { selected: ["o2"], uncertain: false };
        for (let i = 1; i <= 3; i++) {
          const b = document.createElement("div");
          b.className = "TiMu newTiMu";
          const fieldAttr =
            variant === "wrongOne" && i === 2
              ? 'name="answer999"'
              : variant === "dupNoQid"
                ? 'name="answer_dup"'
                : variant === "idConflict" && i === 2
                  ? 'name="answer999" id="answer2"'
                  : 'name="answer' + i + '"';
          b.innerHTML =
            '<div class="Zy_TItle">【单选题】R10模拟题' +
            i +
            '</div><ul class="Zy_ulTop"></ul><input type="hidden" ' +
            fieldAttr +
            ' value=""><input type="hidden" name="answertype' +
            i +
            '" value="0">';
          const field = b.querySelector("input");
          if (i === 2) {
            if (variant === "disabled") field.disabled = true;
            if (variant === "foreign") field.setAttribute("form", "other");
            if (variant === "idOnly") {
              field.id = field.name;
              field.removeAttribute("name");
            }
          }
          for (const letter of ["A", "B"]) {
            const li = document.createElement("li");
            if (variant !== "noQidOk" && variant !== "dupNoQid") {
              li.setAttribute("qid", String(i));
            }
            li.setAttribute("role", "radio");
            li.innerHTML =
              '<div><span class="num_option" data="' +
              letter +
              '">' +
              letter +
              '</span></div><a class="after">正文' +
              i +
              letter +
              "</a>";
            const badge = li.querySelector("span");
            li.onclick = () => {
              b.querySelectorAll("li").forEach((x) => {
                x.classList.remove("check_answer");
                x.querySelector("span")?.classList.remove("check_answer");
              });
              li.classList.add("check_answer");
              badge.classList.add("check_answer");
              field.value = letter;
              if (variant === "lateDisabled" && i === 2) field.disabled = true;
              if (variant === "dynamicSwap" && i === 3) {
                setTimeout(() => {
                  const f2 = form.querySelector('input[name="answer2"]');
                  if (f2) f2.setAttribute("name", "answer999");
                }, 80);
              }
            };
            b.querySelector("ul").append(li);
          }
          form.insertBefore(b, form.querySelector("button"));
        }
        form.querySelector("button").onclick = (e) => {
          e.preventDefault();
          window.sentR10.push([...new FormData(form)].filter(([k]) => /^answer(?!type)/.test(k)));
        };
      }, variant);
    };

    // 7a. qid=2 with name=answer999 -> rejected with question number, zero requests & zero submit
    await setupR10("wrongOne");
    await start("auto");
    await wait("第 2 题答案隐藏字段 name（answer999）与题号 qid（2）不匹配");
    assert.deepEqual(await ev(() => window.sentR10), []);
    assert.equal(await ev(() => calls.length), 0);

    // 7b. No-qid cross-question duplicate form key -> rejected, zero submit
    await setupR10("dupNoQid");
    await start("auto");
    await wait("表单提交键 answer_dup 存在重复字段");
    assert.deepEqual(await ev(() => window.sentR10), []);

    // 7c. id=answer2 & name=answer999 conflict -> rejected, zero submit
    await setupR10("idConflict");
    await start("auto");
    await wait("第 2 题答案隐藏字段 name（answer999）与 id（answer2）冲突");
    assert.deepEqual(await ev(() => window.sentR10), []);

    for (const variant of ["disabled", "foreign", "idOnly", "lateDisabled"]) {
      await setupR10(variant);
      await start("auto");
      await wait(/无法随当前表单提交|发生变化/);
      assert.deepEqual(await ev(() => window.sentR10), []);
      if (variant !== "lateDisabled") assert.equal(await ev(() => calls.length), 0);
    }

    // 7d. No-qid valid unique hidden fields compatibility -> submits once with all 3 keys
    await setupR10("noQidOk");
    await start("auto");
    await wait("已点击提交");
    assert.deepEqual(await ev(() => window.sentR10), [
      [
        ["answer1", "B"],
        ["answer2", "B"],
        ["answer3", "B"],
      ],
    ]);

    // 7e. Dynamic field name swap after fill before submit -> blocked, zero submit
    await setupR10("dynamicSwap");
    await start("auto");
    await wait(/不匹配|发生变化/);
    assert.deepEqual(await ev(() => window.sentR10), []);
  });

  // Helper to synthesize valid 4x4 RGB PNG buffers with distinct pixel contents (no external assets)
  function makeTestPng(r, g, b) {
    const crc32 = (buf) => {
      let c = 0xffffffff;
      for (const byte of buf) {
        c ^= byte;
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const t = Buffer.from(type, "ascii");
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
      return Buffer.concat([len, t, data, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(4, 0);
    ihdr.writeUInt32BE(4, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    const rawRows = [];
    for (let y = 0; y < 4; y++) {
      rawRows.push(0); // filter none
      for (let x = 0; x < 4; x++) {
        rawRows.push((r + x * 7) & 255, (g + y * 11) & 255, b & 255);
      }
    }
    const idat = deflateSync(Buffer.from(rawRows));
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      chunk("IDAT", idat),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    return {
      bytes: png,
      dataUrl: "data:image/png;base64," + png.toString("base64"),
    };
  }

  await test("VisionQuiz: 1. 7-tab 5-question (Q4 5-image no-alt) OFF stops at Q4; ON sends 5 images in 1 request, solves 5 distinct answers, submits once & sanitizes", async () => {
    const imgs = [
      makeTestPng(220, 20, 20), // stem
      makeTestPng(20, 200, 20), // o1
      makeTestPng(20, 20, 220), // o2
      makeTestPng(220, 200, 20), // o3
      makeTestPng(180, 40, 200), // o4
    ];
    const setupVision7Tab = async ({
      query = "quiz&cpi=visUserA",
      courseId = "c1",
      memDb = new Map(),
      enableVision = false,
      startTab = 3,
    } = {}) => {
      await open(query);
      const cdn = "https://p.ananas.chaoxing.com";
      const urls = imgs.map((_, i) => cdn + "/star3/origin/" + String(i).padStart(32, "0") + ".png");
      await p.route(cdn + "/**", async route => {
        const req = route.request();
        const idx = urls.indexOf(req.url());
        const headers = { "Access-Control-Allow-Origin": "*" };
        if (idx < 0) return route.abort();
        return route.fulfill({contentType:"image/png",headers,body:imgs[idx].bytes});
      });
      await p.route("**/ananas/modules/work/index.html*", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html><body><div id="wmount"></div></body></html>',
        }),
      );
      await p.route("**/mooc-ans/work/doHomeWorkNew*", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html><head><title>章节测验</title></head><body>
            <h2>章节测验</h2><form id="form1"><div class="mark_sum">共 5 题</div><div id="qs"></div><button type="submit" id="subV">提交</button></form>
            <script>
              const IMGS = ${JSON.stringify(urls)};
              const qs = document.getElementById('qs');
              for (let i = 1; i <= 5; i++) {
                const isImgQ = i === 4;
                const d = document.createElement('div');
                d.className = 'TiMu newTiMu';
                d.innerHTML =
                  '<div class="Zy_TItle">【单选题】' +
                  (isImgQ ? '第4题看图作答<img alt="" width="24" height="24" src="' + IMGS[0] + '">' : '纯文字题目' + i + '（含π与∞）') +
                  '</div><ul class="Zy_ulTop w-top fl" aria-hidden="true">' +
                  ['A','B','C','D'].map((L, oi) =>
                    '<li role="radio" tabindex="0" aria-label="' + L + '" qid="' + i + '" qtype="0">' +
                    '<div><span class="num_option" data="' + L + '">' + L + '</span></div>' +
                    '<a class="fl after">' +
                    (isImgQ ? '<p><img alt="" width="24" height="24" src="' + IMGS[oi + 1] + '"></p>' : '文字选项' + i + L) +
                    '</a></li>'
                  ).join('') +
                  '</ul><input type="hidden" name="answer' + i + '" value=""><input type="hidden" name="answertype' + i + '" value="0">';
                const rows = Array.from(d.querySelectorAll('li'));
                const field = d.querySelector('input[name="answer' + i + '"]');
                rows.forEach((row) => row.addEventListener('click', () => {
                  rows.forEach((r) => { r.classList.remove('check_answer'); r.querySelector('.num_option').classList.remove('check_answer'); });
                  row.classList.add('check_answer');
                  row.querySelector('.num_option').classList.add('check_answer');
                  field.value = row.querySelector('.num_option').getAttribute('data');
                }));
                qs.appendChild(d);
              }
              document.getElementById('subV').addEventListener('click', (e) => {
                e.preventDefault();
                const vals = [...new FormData(document.getElementById('form1'))]
                  .filter(([k]) => /^answer\\d+$/.test(k))
                  .map(([, v]) => v);
                window.top.__visionSubmitted.push(vals);
                window.top.record('submit-tab4');
                window.top.__tab4Done = true;
                setTimeout(() => {
                  const icon = window.top.document.querySelector('#tab4Card .ans-job-icon');
                  if (icon) icon.setAttribute('aria-label', '任务点已完成');
                  window.top.__updateUnfinish?.();
                }, 90);
              });
            </script></body></html>`,
        }),
      );
      await p.route("**/mooc-ans/knowledge/cards?*", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html><body><div class="ans-cc">参考文字页签</div></body></html>',
        }),
      );
      await p.exposeFunction("__visGet", (k, fb) => (memDb.has(k) ? memDb.get(k) : fb));
      await p.exposeFunction("__visSet", (k, v) => {
        if (v == null) memDb.delete(k);
        else memDb.set(k, v);
      });
      await p.evaluate(
        ({ cid, startIdx }) => {
          document.getElementById("courseId").value = cid;
          window.record = record;
          window.__visionSubmitted = [];
          window.__rawBodies = [];
          window.__tab2Done = false;
          window.__tab4Done = false;
          window.__tab5Done = [false, false];
          GM.getValue = (k, fb) => window.__visGet(k, fb);
          GM.setValue = (k, v) => window.__visSet(k, v);
          const expected = { q1: ["o1"], q2: ["o3"], q3: ["o4"], q4: ["o2"], q5: ["o1"] };
          GM.xmlHttpRequest = (o) => {
            const parsed = JSON.parse(o.data);
            window.__rawBodies.push(parsed);
            const userContent = parsed.messages[1].content;
            let qid = "q1";
            if (typeof userContent === "string") {
              qid = JSON.parse(userContent).id;
            } else if (Array.isArray(userContent)) {
              const header = userContent.find((b) => b.type === "text")?.text || "";
              qid = header.match(/题号:\s*(q\d+)/)?.[1] || "q4";
            }
            const resp = {
              choices: [
                {
                  finish_reason: "stop",
                  message: {
                    content: JSON.stringify({
                      id: qid,
                      selected: expected[qid],
                      uncertain: false,
                      explanation: "mock-" + qid,
                    }),
                  },
                },
              ],
              usage: {
                prompt_tokens: Array.isArray(userContent) ? 620 : 120,
                completion_tokens: 30,
                total_tokens: Array.isArray(userContent) ? 650 : 150,
              },
            };
            setTimeout(() => o.onload({ status: 200, responseText: JSON.stringify(resp) }), 12);
            return { abort() {} };
          };
          document.querySelector("#coursetree").innerHTML =
            '<div id="cur21" class="posCatalog_select posCatalog_active"><span>2.1 课程绪论</span><input type=hidden class=jobUnfinishCount value=4></div>' +
            '<div id="cur22" class="posCatalog_select"><span class=posCatalog_name onclick="record(\'next-chapter\')">2.2 下一节</span></div>';
          const labels = ["学习目标", "PPT", "同课异构", "章节测试", "其他学习视频", "推荐书目", "课程思政"];
          area.innerHTML =
            '<ul class="prev_ul">' +
            labels.map((l, idx) => `<li class="${idx === startIdx ? "active" : ""}" data-tab-id="tv-${idx + 1}" data-idx="${idx}">${l}</li>`).join("") +
            '</ul><div id="stage"></div>';
          const updateUnfinish = () => {
            const rem =
              (window.__tab2Done ? 0 : 1) +
              (window.__tab4Done ? 0 : 1) +
              (window.__tab5Done[0] ? 0 : 1) +
              (window.__tab5Done[1] ? 0 : 1);
            document.querySelector(".jobUnfinishCount").value = String(rem);
          };
          window.__updateUnfinish = updateUnfinish;
          const stage = document.getElementById("stage");
          const renderTab = (idx) => {
            document.querySelectorAll(".prev_ul li").forEach((li, i) => li.classList.toggle("active", i === idx));
            if (idx === 1) {
              stage.innerHTML =
                `<div class="ans-attach-ct" id="tab2Card"><span class="ans-job-icon ans-job-document" aria-label="${window.__tab2Done ? "任务点已完成" : "任务点未完成"}">doc</span>` +
                `<iframe class="insertdoc-online-ppt" jobid="pptv" style="width:320px;height:220px"></iframe></div>`;
              const d = stage.querySelector("iframe").contentDocument;
              d.body.innerHTML = '<div class="imglook" style="height:200px;overflow-y:auto"><div style="height:900px">PPT</div></div>';
              const box = d.querySelector(".imglook");
              box.addEventListener("scroll", () => {
                if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2 && !window.__tab2Done) {
                  window.__tab2Done = true;
                  record("doc-tab2");
                  setTimeout(() => {
                    document.querySelector("#tab2Card .ans-job-icon")?.setAttribute("aria-label", "任务点已完成");
                    updateUnfinish();
                  }, 60);
                }
              });
            } else if (idx === 3) {
              stage.innerHTML =
                `<div class="ans-attach-ct" id="tab4Card"><div class="ans-job-icon" aria-label="${window.__tab4Done ? "任务点已完成" : "任务点未完成"}">任务</div>` +
                `<iframe id="wfv" src="/ananas/modules/work/index.html"></iframe></div>`;
              const wf = document.getElementById("wfv");
              wf.onload = () => {
                const m = wf.contentDocument.getElementById("wmount");
                if (m) m.innerHTML = '<iframe src="/mooc-ans/work/doHomeWorkNew?jobid=qv21"></iframe>';
              };
            } else if (idx === 4) {
              stage.innerHTML = [0, 1]
                .map(
                  (vi) =>
                    `<div class="ans-attach-ct videoContainer" data-v="${vi}"><div class="ans-job-icon ans-job-video" aria-label="${window.__tab5Done[vi] ? "任务点已完成" : "任务点未完成"}">任务</div>` +
                    `<iframe class="ans-insertvideo-online" jobid="vv-${vi + 1}"></iframe></div>`,
                )
                .join("");
              stage.querySelectorAll("iframe").forEach((f, vi) => {
                const d = f.contentDocument;
                d.body.innerHTML = "<video class=vjs-tech width=200 height=100></video>";
                const v = d.querySelector("video");
                let paused = true, ended = false;
                Object.defineProperties(v, {
                  paused: { get: () => paused },
                  ended: { get: () => ended },
                  duration: { value: 10 },
                  readyState: { value: 4 },
                });
                v.pause = () => { paused = true; };
                v.play = async () => {
                  record("vid5-" + (vi + 1));
                  paused = false;
                  setTimeout(() => {
                    ended = true;
                    v.dispatchEvent(new Event("ended"));
                    window.__tab5Done[vi] = true;
                    stage.querySelector(`[data-v="${vi}"] .ans-job-icon`)?.setAttribute("aria-label", "任务点已完成");
                    updateUnfinish();
                  }, 80);
                };
              });
            } else {
              stage.innerHTML = `<iframe src="/mooc-ans/knowledge/cards?tab=${idx}"></iframe>`;
            }
            updateUnfinish();
          };
          document.querySelectorAll(".prev_ul li").forEach((li, idx) => li.addEventListener("click", () => renderTab(idx)));
          renderTab(startIdx);
        },
        { cid: courseId, startIdx: startTab },
      );
      await p.waitForTimeout(350);
      if (enableVision) {
        await p.locator("summary").first().click();
        assert.equal(await p.locator("#visionEnabled").isChecked(), false, "vision toggle must default OFF");
        await p.locator("#visionEnabled").check();
        assert.equal(await p.locator("#visionEnabled").isChecked(), true);
        // Enabling vision must NEVER auto-enable AI or auto-submit
        assert.equal(await p.locator("#mode").inputValue(), "manual");
      }
    };

    // 1a. Default Vision OFF: stops accurately at Q4 with zero uploads & zero submit
    const sharedDb = new Map();
    await setupVision7Tab({ memDb: sharedDb, enableVision: false });
    await click("diag");
    const diagOff = await p.locator("#info").textContent();
    assert.match(diagOff, /第 4 题含图片/);
    assert.equal(await ev(() => window.__rawBodies.length), 0);
    await start("auto");
    await wait("第 4 题含图片", 14000);
    assert.equal(await ev(() => window.__rawBodies.length), 0, "Vision OFF must send 0 API calls when Q4 blocks extraction");
    assert.deepEqual(await ev(() => window.__visionSubmitted), []);

    // 1b. Vision ON: diag scans structure without uploading; 7-tab sequential Tab 4 -> Q4 sends 5 images in 1 request -> submits 5 distinct answers -> advances!
    await setupVision7Tab({ memDb: sharedDb, enableVision: true });
    await click("diag");
    const diagOn = await p.locator("#info").textContent();
    assert.match(diagOn, /可解析 5 题/);
    assert.match(diagOn, /含图片题 1 题 \/ 5 图/);
    assert.equal(await ev(() => window.__rawBodies.length), 0, "diag must never upload images");

    await p.locator("#key").fill("sk-vision-test-111122223333aaaa");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("等待新章节标识", 16000);

    const out = await ev(() => ({
      trace: [...trace],
      submitted: window.__visionSubmitted,
      bodies: window.__rawBodies,
    }));
    assert.deepEqual(out.trace, ["submit-tab4", "vid5-1", "vid5-2", "doc-tab2", "next-chapter"]);
    assert.deepEqual(out.submitted, [["A", "C", "D", "B", "A"]]);
    assert.equal(out.bodies.length, 5, "5 questions -> 5 total requests (Q4 5 images in 1 request)");
    // Verify Q1, Q2, Q3, Q5 stayed pure text string content
    for (const idx of [0, 1, 2, 4]) {
      assert.equal(typeof out.bodies[idx].messages[1].content, "string");
    }
    // Verify Q4 multimodal request payload order & exact image base64 bytes
    const q4Req = out.bodies[3];
    assert.equal(q4Req.model, "deepseek-flash");
    assert.ok(Array.isArray(q4Req.messages[1].content));
    const q4ImgBlocks = q4Req.messages[1].content.filter((b) => b.type === "image_url");
    assert.equal(q4ImgBlocks.length, 5, "Q4 must send all 5 images in ONE request");
    assert.deepEqual(
      q4ImgBlocks.map((b) => b.image_url.url),
      imgs.map((x) => x.dataUrl),
      "Q4 images must match exact stem + o1..o4 order and bytes",
    );
    // Verify stats & sanitization
    const statsText = await p.locator("#apiStats").textContent();
    assert.match(statsText, /图片题 1 题\/5 图/);
    assert.match(statsText, /图像请求 1 次/);
    assert.match(statsText, /Token 1250/); // 4*150 + 650 = 1250 (no double counting!)
    const [dl] = await Promise.all([p.waitForEvent("download"), click("export")]);
    const diagFile = readFileSync(await dl.path(), "utf8");
    assert.doesNotMatch(diagFile, /data:image\/|sk-vision-test|纯文字题目|第4题看图作答|Authorization/i);
    assert.doesNotMatch(await ev(() => JSON.stringify(sessionStorage)), /data:image\/|sk-vision-test/);

    // 1c. Per-user & per-course isolation: userB on c1 and userA on c2 do NOT inherit userA's c1 vision toggle!
    await setupVision7Tab({ query: "quiz&cpi=visUserB", courseId: "c1", memDb: sharedDb, enableVision: false });
    await p.locator("summary").first().click();
    assert.equal(await p.locator("#visionEnabled").isChecked(), false, "userB must NOT inherit userA vision setting");
    await setupVision7Tab({ query: "quiz&cpi=visUserA", courseId: "c2", memDb: sharedDb, enableVision: false });
    await p.locator("summary").first().click();
    assert.equal(await p.locator("#visionEnabled").isChecked(), false, "course c2 must NOT inherit course c1 vision setting");
  });

  await test("VisionQuiz: 2. mixed text+image+math, decorative img ignored, same-origin HTTP image fetch, model mismatch & HTTP 400/413 deterministic stop", async () => {
    const stemPng = makeTestPng(10, 120, 210);
    const optPng1 = makeTestPng(90, 210, 40);
    const optPng2 = makeTestPng(210, 80, 90);
    await open("quiz&cpi=vis2");
    await p.route("https://mooc1.chaoxing.com/mock-assets/stem.png*", (r) =>
      r.fulfill({ status: 200, contentType: "image/png", body: stemPng.bytes }),
    );
    await p.route("https://mooc1.chaoxing.com/mock-assets/opt1.png*", (r) =>
      r.fulfill({ status: 200, contentType: "image/png", body: optPng1.bytes }),
    );
    await p.route("https://mooc1.chaoxing.com/mock-assets/opt2.png*", (r) =>
      r.fulfill({ status: 200, contentType: "image/png", body: optPng2.bytes }),
    );
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="mixq"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】混合题含π与e<sup>-t</sup><img aria-hidden="true" src="/mock-assets/stem.png" width="8" height="8"><img alt="" src="/mock-assets/stem.png?token=SECRET_TOK" width="20" height="20">后缀∞</div>' +
        '<ul class="Zy_ulTop">' +
        '<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after">甲x<sub>0</sub><img alt="" src="/mock-assets/opt1.png" width="20" height="20"></a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after">乙<img alt="" src="/mock-assets/opt2.png" width="20" height="20"></a></li>' +
        '</ul><input type="hidden" name="answer1" value=""><input type="hidden" name="answertype1" value="0"></div>' +
        '<button type="submit">提交</button></form></div>';
      const field = document.querySelector('input[name="answer1"]');
      document.querySelectorAll(".Zy_ulTop li").forEach((li) =>
        li.addEventListener("click", () => {
          document.querySelectorAll(".Zy_ulTop li").forEach((x) => x.classList.remove("check_answer"));
          li.classList.add("check_answer");
          field.value = li.querySelector(".num_option").getAttribute("data");
        }),
      );
      window.__visBodies = [];
      window.__visStatus = 200;
      GM.xmlHttpRequest = (o) => {
        window.__visBodies.push(JSON.parse(o.data));
        const st = window.__visStatus;
        setTimeout(
          () =>
            o.onload({
              status: st,
              responseText:
                st === 200
                  ? JSON.stringify({
                      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o2"], uncertain: false }) } }],
                      usage: { prompt_tokens: 300, completion_tokens: 20, total_tokens: 320 },
                    })
                  : '{"error":"bad_request"}',
            }),
          10,
        );
        return { abort() {} };
      };
    });
    await p.waitForTimeout(150);
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.locator("#key").fill("sk-vision-mix-111122223333");
    await p.locator("#mode").selectOption("fill");

    // 2a. Text-only model deepseek-chat must fail before network (no silent image drop!)
    await p.locator("#model").fill("deepseek-chat");
    await click("go");
    await wait("不支持图片题识别");
    assert.equal(await ev(() => window.__visBodies.length), 0);

    // 2b. HTTP 413 deterministic error must NOT retry (only 1 request!)
    await p.locator("#model").fill("deepseek-flash");
    await ev(() => { window.__visStatus = 413; });
    await click("go");
    await wait("HTTP 413");
    assert.equal(await ev(() => window.__visBodies.length), 1);

    // 2c. Valid deepseek-flash: decorative aria-hidden img ignored (3 images total, not 4!), base64 inline (NO SECRET_TOK URL!), π/∞/sup/sub preserved!
    await ev(() => {
      window.__visBodies.length = 0;
      window.__visStatus = 200;
    });
    await click("go");
    await wait("已回填");
    const body = await ev(() => window.__visBodies[0]);
    const content = body.messages[1].content;
    const imgBlocks = content.filter((b) => b.type === "image_url");
    assert.equal(imgBlocks.length, 3, "decorative aria-hidden img must be ignored");
    assert.deepEqual(
      imgBlocks.map((b) => b.image_url.url),
      [stemPng.dataUrl, optPng1.dataUrl, optPng2.dataUrl],
    );
    const bodyStr = JSON.stringify(body);
    assert.doesNotMatch(bodyStr, /SECRET_TOK|mock-assets/, "must send inline base64, NEVER raw URL or query token");
    assert.match(bodyStr, /π/);
    assert.match(bodyStr, /e\^\{-t\}/);
    assert.match(bodyStr, /∞/);
    assert.match(bodyStr, /x_\{0\}/);
  });

  await test("VisionQuiz: 3. broken image, SVG format, cross-origin CORS taint, stray unowned image & empty question block safely with zero API calls", async () => {
    const okPng = makeTestPng(50, 150, 50);
    const runFailCase = async (htmlBlock, expectedRe) => {
      await open("quiz&cpi=vis3");
      await p.route("https://p.ananas.chaoxing.com/star3/origin/*", r =>
        r.request().resourceType() === "image"
          ? r.fulfill({contentType:"image/png",body:okPng.bytes})
          : r.abort("accessdenied"));
      await p.route("https://other-cdn.example.com/pic.png", (r) =>
        r.fulfill({ status: 200, contentType: "image/png", body: okPng.bytes }),
      );
      await p.route("https://mooc1.chaoxing.com/broken.png", (r) =>
        r.fulfill({ status: 404, contentType: "text/plain", body: "not found" }),
      );
      await p.evaluate((blk) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="vf"><form class="chapter-practice" data-total="1">' +
          blk +
          '<button type="submit">提交</button></form></div>';
        window.__vfCalls = 0;
        GM.xmlHttpRequest = () => {
          window.__vfCalls++;
          return { abort() {} };
        };
      }, htmlBlock);
      await p.locator("summary").first().click();
      await p.locator("#visionEnabled").check();
      await p.locator("#key").fill("sk-vision-fail-111122223333");
      await p.locator("#mode").selectOption("fill");
      await click("go");
      await wait(expectedRe, 8000);
      assert.equal(await ev(() => window.__vfCalls), 0);
    };

    // 3a. Broken / 404 image
    await runFailCase(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】坏图<img src="/broken.png" width="20" height="20"></div><ul><li><label><input type="radio" name="q">甲</label></li><li><label><input type="radio" name="q">乙</label></li></ul></div>`,
      /第 1 题题干图片未加载完整/,
    );
    // 3b. Unsupported SVG data URL image
    const svgData = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>').toString("base64");
    await runFailCase(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】SVG图<img src="${svgData}" width="20" height="20"></div><ul><li><label><input type="radio" name="q">甲</label></li><li><label><input type="radio" name="q">乙</label></li></ul></div>`,
      /第 1 题题干图片格式不受支持/,
    );
    // 3c. Cross-origin image without CORS headers -> canvas tainted -> refused cleanly
    await runFailCase(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】跨域图<img src="https://other-cdn.example.com/pic.png" width="20" height="20"></div><ul><li><label><input type="radio" name="q">甲</label></li><li><label><input type="radio" name="q">乙</label></li></ul></div>`,
      /跨域限制无法本地安全读取/,
    );
    // The recognized host still needs a valid CORS response.
    await runFailCase(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】图<img src="https://p.ananas.chaoxing.com/star3/origin/${"a".repeat(32)}.png"></div><ul><li><label><input type="radio" name="q">甲</label></li><li><label><input type="radio" name="q">乙</label></li></ul></div>`,
      /学习通图片跨域读取失败/,
    );
    // 3d. Stray unowned image outside title & option bodies
    await runFailCase(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】外露图</div><img src="${okPng.dataUrl}" width="20" height="20"><ul><li><label><input type="radio" name="q">甲</label></li><li><label><input type="radio" name="q">乙</label></li></ul></div>`,
      /无法确认归属的图片/,
    );
    // 3e. Empty question (no stem body and no image)
    await runFailCase(
      `<div class="TiMu"><div class="Zy_TItle">【单选题】</div><ul><li><label><input type="radio" name="q">甲</label></li><li><label><input type="radio" name="q">乙</label></li></ul></div>`,
      /题干缺失/,
    );
  });

  await test("VisionQuiz: 4. same-URL image swap, mid-flight vision disable abort, and manual pre-answer preservation", async () => {
    const png1 = makeTestPng(200, 30, 30);
    const png2 = makeTestPng(30, 30, 200);
    const pngOpt1 = makeTestPng(30, 180, 30);
    const pngOpt2 = makeTestPng(180, 180, 30);

    // 4a. Same-URL image swap during solve -> server serves png2 on re-read -> rejected before writeback/submit!
    {
      await open("quiz&cpi=vis4a");
      let serveCount = 0;
      await p.route("https://mooc1.chaoxing.com/same-url.png", (r) => {
        serveCount++;
        return r.fulfill({
          status: 200,
          contentType: "image/png",
          headers: { "Cache-Control": "no-store" },
          body: serveCount <= 2 ? png1.bytes : png2.bytes,
        });
      });
      await p.evaluate(({ o1, o2 }) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="swapq"><form class="chapter-practice" data-total="1">' +
          '<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】同地址换图<img id="swapImg" src="/same-url.png" width="20" height="20"></div>' +
          `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="20" height="20"></a></li>` +
          `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="20" height="20"></a></li></ul>` +
          '<input type="hidden" name="answer1" value=""></div><button type="submit" id="subSwap">提交</button></form></div>';
        window.__swapSubmitted = 0;
        document.getElementById("subSwap").onclick = (e) => {
          e.preventDefault();
          window.__swapSubmitted++;
        };
        GM.xmlHttpRequest = (o) => {
          setTimeout(() => {
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o2"], uncertain: false }) } }],
              }),
            });
          }, 40);
          return { abort() {} };
        };
      }, { o1: pngOpt1.dataUrl, o2: pngOpt2.dataUrl });
      await p.waitForTimeout(150);
      await p.locator("summary").first().click();
      await p.locator("#visionEnabled").check();
      await p.locator("#key").fill("sk-vision-swap-111122223333");
      await p.locator("#mode").selectOption("auto");
      await click("go");
      await wait("图片内容已变化");
      assert.equal(await ev(() => window.__swapSubmitted), 0);
    }

    // 4b. Disabling Vision mid-flight cancels in-flight request & discards late response
    {
      await open("quiz&cpi=vis4b");
      await p.evaluate(({ s1, o1, o2 }) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="abq"><form class="chapter-practice" data-total="1">' +
          `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】中途关闭<img src="${s1}" width="20" height="20"></div>` +
          `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="20" height="20"></a></li>` +
          `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="20" height="20"></a></li></ul>` +
          '<input type="hidden" name="answer1" value=""></div><button type="submit" id="subAb">提交</button></form></div>';
        window.__abSubmitted = 0;
        window.__abAborted = 0;
        document.getElementById("subAb").onclick = (e) => {
          e.preventDefault();
          window.__abSubmitted++;
        };
        GM.xmlHttpRequest = (o) => {
          const t = setTimeout(() => {
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o2"], uncertain: false }) } }],
              }),
            });
          }, 600);
          return {
            abort() {
              window.__abAborted++;
              clearTimeout(t);
            },
          };
        };
      }, { s1: png1.dataUrl, o1: pngOpt1.dataUrl, o2: pngOpt2.dataUrl });
      await p.locator("summary").first().click();
      await p.locator("#visionEnabled").check();
      await p.locator("#key").fill("sk-vision-abort-111122223333");
      await p.locator("#mode").selectOption("auto");
      await click("go");
      await wait("识别第 1 题");
      await p.locator("#visionEnabled").uncheck();
      await wait("已关闭图片题识别");
      await p.waitForTimeout(700);
      assert.ok((await ev(() => window.__abAborted)) >= 1);
      assert.equal(await ev(() => window.__abSubmitted), 0);
      assert.equal(await ev(() => document.querySelector('input[name="answer1"]').value), "");
    }

    // 4c. User already manually answered image Q2 -> preserved WITHOUT uploading Q2 images, Q1 text solved & full paper submitted once!
    {
      await open("quiz&cpi=vis4c");
      await p.evaluate(({ s1, o1, o2 }) => {
        document.querySelector("[data-chapter-id=b]").remove();
        area.innerHTML =
          '<div class="ans-job" id="preq"><form class="chapter-practice" data-total="2">' +
          '<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】文字第一题</div><ul class="Zy_ulTop">' +
          '<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after">正文甲</a></li>' +
          '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after">正文乙</a></li>' +
          '</ul><input type="hidden" name="answer1" value=""></div>' +
          `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】用户已手答图片题<img src="${s1}" width="20" height="20"></div><ul class="Zy_ulTop">` +
          `<li role="radio" qid="2" class="check_answer"><div><span class="num_option check_answer" data="A">A</span></div><a class="after"><img src="${o1}" width="20" height="20"></a></li>` +
          `<li role="radio" qid="2"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="20" height="20"></a></li>` +
          '</ul><input type="hidden" name="answer2" value="A"></div>' +
          '<button type="submit" id="subPre">提交</button></form></div>';
        document.querySelectorAll(".TiMu").forEach((b, qi) => {
          const rows = Array.from(b.querySelectorAll("li"));
          const field = b.querySelector(`input[name="answer${qi + 1}"]`);
          rows.forEach((row) =>
            row.addEventListener("click", () => {
              rows.forEach((r) => {
                r.classList.remove("check_answer");
                r.querySelector(".num_option").classList.remove("check_answer");
              });
              row.classList.add("check_answer");
              row.querySelector(".num_option").classList.add("check_answer");
              field.value = row.querySelector(".num_option").getAttribute("data");
            }),
          );
        });
        window.__preCalls = [];
        window.__preSent = [];
        document.getElementById("subPre").onclick = (e) => {
          e.preventDefault();
          window.__preSent.push(
            [...new FormData(area.querySelector("form"))]
              .filter(([k]) => /^answer\d+$/.test(k))
              .map(([, v]) => v),
          );
          setTimeout(() => area.querySelector("#preq").classList.add("ans-job-finished"), 80);
        };
        GM.xmlHttpRequest = (o) => {
          const body = JSON.parse(o.data);
          window.__preCalls.push(body);
          setTimeout(
            () =>
              o.onload({
                status: 200,
                responseText: JSON.stringify({
                  choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o2"], uncertain: false }) } }],
                }),
              }),
            10,
          );
          return { abort() {} };
        };
      }, { s1: png1.dataUrl, o1: pngOpt1.dataUrl, o2: pngOpt2.dataUrl });
      await p.locator("summary").first().click();
      await p.locator("#visionEnabled").check();
      await p.locator("#key").fill("sk-vision-pre-111122223333");
      await p.locator("#mode").selectOption("auto");
      await click("go");
      await wait("完成 ·", 7000);
      assert.equal(await ev(() => window.__preCalls.length), 1, "must NOT upload already manually answered Q2 images");
      assert.deepEqual(await ev(() => window.__preSent), [["B", "A"]]);
    }
  });

  await test("VisionQuiz: 5. same user+course reload persistence, mid-flight option reorder, unauthorized mode & error response", async () => {
    const pngS = makeTestPng(70, 70, 210);
    const png1 = makeTestPng(210, 70, 70);
    const png2 = makeTestPng(70, 210, 70);

    // 5a. Reload persistence for same user+course (vis5 / c1), does NOT auto-enable AI/submit
    const persistDb = new Map();
    const mountPersist = async () => {
      await open("quiz&cpi=vis5");
      await p.exposeFunction("__v5Get", (k, fb) => (persistDb.has(k) ? persistDb.get(k) : fb));
      await p.exposeFunction("__v5Set", (k, v) => {
        if (v == null) persistDb.delete(k);
        else persistDb.set(k, v);
      });
      await p.evaluate(({ s, o1, o2 }) => {
        document.querySelector("[data-chapter-id=b]").remove();
        GM.getValue = (k, fb) => window.__v5Get(k, fb);
        GM.setValue = (k, v) => window.__v5Set(k, v);
        area.innerHTML =
          '<div class="ans-job" id="v5q"><form class="chapter-practice" data-total="1">' +
          `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】持久化图片题<img src="${s}" width="16" height="16"></div>` +
          `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="16" height="16"></a></li>` +
          `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="16" height="16"></a></li></ul>` +
          '<input type="hidden" name="answer1" value=""></div><button type="submit" id="sub5">提交</button></form></div>';
        window.__v5Sent = 0;
        document.getElementById("sub5").onclick = (e) => {
          e.preventDefault();
          window.__v5Sent++;
        };
      }, { s: pngS.dataUrl, o1: png1.dataUrl, o2: png2.dataUrl });
    };
    await mountPersist();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    // Reload same user + course -> must restore visionEnabled=true and keep mode=manual!
    await open("quiz&cpi=vis5");
    await p.exposeFunction("__v5Get2", (k, fb) => (persistDb.has(k) ? persistDb.get(k) : fb));
    await p.exposeFunction("__v5Set2", (k, v) => {
      if (v == null) persistDb.delete(k);
      else persistDb.set(k, v);
    });
    // Inject with pre-wired GM.getValue on boot
    await p.close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) =>
      r.request().url().startsWith(origin)
        ? r.fulfill({ contentType: "text/html", body: html })
        : r.abort(),
    );
    await p.exposeFunction("__v5BootGet", (k, fb) => (persistDb.has(k) ? persistDb.get(k) : fb));
    await p.exposeFunction("__v5BootSet", (k, v) => {
      if (v == null) persistDb.delete(k);
      else persistDb.set(k, v);
    });
    await p.addInitScript(() => {
      window.__hookBootGM = true;
    });
    await p.goto(origin + "?quiz&cpi=vis5");
    await p.evaluate(({ s, o1, o2 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      GM.getValue = (k, fb) => window.__v5BootGet(k, fb);
      GM.setValue = (k, v) => window.__v5BootSet(k, v);
      area.innerHTML =
        '<div class="ans-job" id="v5q"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】重排图片题<img src="${s}" width="16" height="16"></div>` +
        `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="16" height="16"></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="16" height="16"></a></li></ul>` +
        '<input type="hidden" name="answer1" value=""></div><button type="submit" id="sub5">提交</button></form></div>';
      window.__v5Sent = 0;
      document.getElementById("sub5").onclick = (e) => {
        e.preventDefault();
        window.__v5Sent++;
      };
      GM.xmlHttpRequest = (o) => {
        // Reorder pure-image options mid-flight!
        const ul = document.querySelector(".Zy_ulTop");
        ul.appendChild(ul.firstElementChild);
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o2"], uncertain: false }) } }],
              }),
            }),
          20,
        );
        return { abort() {} };
      };
    }, { s: pngS.dataUrl, o1: png1.dataUrl, o2: png2.dataUrl });
    await inject();
    await p.locator("summary").first().click();
    assert.equal(await p.locator("#visionEnabled").isChecked(), true, "same user+course must restore visionEnabled across reload");
    assert.equal(await p.locator("#mode").inputValue(), "manual", "restoring visionEnabled must NOT auto-enable AI or auto-submit");

    // 5b. Mid-flight option reorder of pure-image options -> detected & blocked, zero submit
    await p.locator("#key").fill("sk-vision-reord-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("发生变化");
    assert.equal(await ev(() => window.__v5Sent), 0);

    // 5c. Manual / unauthorized mode never uploads images or submits
    await p.locator("#mode").selectOption("manual");
    await click("go");
    await wait("请手动完成章节测验");
    assert.equal(await ev(() => window.__v5Sent), 0);
  });

  await test("VisionQuiz: 6. mixed image-before-text ordering, zero-size broken/placeholder images, preview->apply & confirm-dialog same-URL swap", async () => {
    const png1 = makeTestPng(12, 160, 220);
    const png2 = makeTestPng(220, 120, 20);
    const png3 = makeTestPng(140, 220, 40);
    const pngSwap = makeTestPng(240, 30, 140);

    // 6a. Mixed image-before-text & text-image-text option order preserved without duplicate text
    await p.goto(origin + "?quiz&cpi=vis6a");
    await p.evaluate(({ a, b, c }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v6a"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】图文混排顺序<img src="${a}" width="16" height="16"></div>` +
        `<ul class="Zy_ulTop">` +
        `<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${b}" width="16" height="16"> <span>图后说明</span></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><span>前段</span> <img src="${c}" width="16" height="16"> <span>后段</span></a></li>` +
        `</ul><input type="hidden" name="answer1" value=""></div><button type="submit" id="sub6a">提交</button></form></div>`;
      window.__v6aBlocks = null;
      GM.xmlHttpRequest = (o) => {
        const body = JSON.parse(o.data);
        window.__v6aBlocks = body.messages[1].content;
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o1"], uncertain: false }) } }],
                usage: { prompt_tokens: 150, completion_tokens: 10, total_tokens: 160 },
              }),
            }),
          10,
        );
        return { abort() {} };
      };
    }, { a: png1.dataUrl, b: png2.dataUrl, c: png3.dataUrl });
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.locator("#key").fill("sk-vision-order-111122223333");
    await p.locator("#mode").selectOption("fill");
    await click("preview");
    await wait("预览完成");
    const blocks6a = await ev(() => window.__v6aBlocks);
    assert(Array.isArray(blocks6a), "expected multimodal content array");
    const idxO1Img = blocks6a.findIndex((x) => x.type === "image_url" && x.image_url?.url === png2.dataUrl);
    const idxO1Text = blocks6a.findIndex((x) => x.type === "text" && x.text === "图后说明");
    assert(idxO1Img > 0 && idxO1Text > idxO1Img, "image-before-text option must keep image before text");
    assert.equal(
      blocks6a.filter((x) => x.type === "text" && x.text.includes("图后说明")).length,
      1,
      "option text must not be duplicated",
    );
    const idxPre = blocks6a.findIndex((x) => x.type === "text" && x.text === "前段");
    const idxO2Img = blocks6a.findIndex((x) => x.type === "image_url" && x.image_url?.url === png3.dataUrl);
    const idxPost = blocks6a.findIndex((x) => x.type === "text" && x.text === "后段");
    assert(idxPre > 0 && idxO2Img > idxPre && idxPost > idxO2Img, "text-image-text option must keep exact order");
    assert.equal(
      blocks6a.filter((x) => x.type === "text" && x.text.includes("前段")).length,
      1,
      "mixed option text must not be duplicated",
    );

    // 6b. Zero-CSS-size broken image & lazy placeholder image must NOT be silently dropped
    await p.route("**/broken-nosize.png", (r) => r.fulfill({ status: 404, body: "" }));
    await p.goto(origin + "?quiz&cpi=vis6b");
    await p.evaluate(({ p1 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v6b"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】含无宽高断图的题干<img src="/broken-nosize.png"></div>' +
        '<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after">甲</a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after">乙</a></li></ul>' +
        '<input type="hidden" name="answer1" value=""></div><button type="submit">提交</button></form></div>';
      window.__v6bCalls = 0;
      GM.xmlHttpRequest = () => {
        window.__v6bCalls++;
        return { abort() {} };
      };
    }, { p1: png1.dataUrl });
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.locator("#key").fill("sk-vision-broken-111122223333");
    await p.locator("#mode").selectOption("fill");
    await click("go");
    await wait("图片未加载完整");
    assert.equal(await ev(() => window.__v6bCalls), 0, "broken zero-size image must never be dropped or sent");
    await p.unroute("**/broken-nosize.png");

    // 6c. Lazy placeholder image with unreplaced data-original must fail clearly with zero requests
    await p.goto(origin + "?quiz&cpi=vis6c");
    await p.evaluate(({ p1 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v6c"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】懒加载占位图<img src="${p1}" data-original="/real-q.png" width="16" height="16"></div>` +
        '<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after">甲</a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after">乙</a></li></ul>' +
        '<input type="hidden" name="answer1" value=""></div><button type="submit">提交</button></form></div>';
      window.__v6cCalls = 0;
      GM.xmlHttpRequest = () => {
        window.__v6cCalls++;
        return { abort() {} };
      };
    }, { p1: png1.dataUrl });
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.locator("#key").fill("sk-vision-lazy-111122223333");
    await p.locator("#mode").selectOption("fill");
    await click("go");
    await wait("占位图未加载完成");
    assert.equal(await ev(() => window.__v6cCalls), 0, "placeholder image must not be uploaded");

    // 6d. Preview -> same-URL swap before clicking applyReview must block fill
    let serveSwapPreview = false;
    await p.route("**/preview-swap.png", (r) =>
      r.fulfill({
        status: 200,
        contentType: "image/png",
        headers: { "cache-control": "no-store" },
        body: serveSwapPreview ? pngSwap.bytes : png1.bytes,
      }),
    );
    await p.goto(origin + "?quiz&cpi=vis6d");
    await p.evaluate(({ o1, o2 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v6d"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】预览后换图<img id="pvImg" src="/preview-swap.png" width="16" height="16"></div>' +
        `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="16" height="16"></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="16" height="16"></a></li></ul>` +
        '<input type="hidden" name="answer1" value=""></div><button type="submit">提交</button></form></div>';
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      GM.xmlHttpRequest = (o) => {
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o1"], uncertain: false }) } }],
              }),
            }),
          10,
        );
        return { abort() {} };
      };
    }, { o1: png2.dataUrl, o2: png3.dataUrl });
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.locator("#key").fill("sk-vision-pvswap-111122223333");
    await click("preview");
    await wait("预览完成");
    serveSwapPreview = true;
    await click("applyReview");
    await wait("同地址换图");
    assert.equal(await ev(() => document.querySelector('input[name="answer1"]').value), "", "applyReview must not fill after same-URL image swap");
    await p.unroute("**/preview-swap.png");

    // 6e. Confirm dialog same-URL swap before final confirm click must block final submit
    let serveSwapConfirm = false;
    await p.route("**/confirm-swap.png", (r) =>
      r.fulfill({
        status: 200,
        contentType: "image/png",
        headers: { "cache-control": "no-store" },
        body: serveSwapConfirm ? pngSwap.bytes : png1.bytes,
      }),
    );
    await p.goto(origin + "?quiz&cpi=vis6e");
    await p.evaluate(({ o1, o2 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v6e"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】确认弹窗前换图<img src="/confirm-swap.png" width="16" height="16"></div>' +
        `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="16" height="16"></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="16" height="16"></a></li></ul>` +
        '<input type="hidden" name="answer1" value=""></div><button type="submit" id="sub6e">提交</button></form></div>';
      window.__v6eConfirmed = 0;
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          document.querySelectorAll(".Zy_ulTop > li").forEach((x) => x.classList.remove("check_answer"));
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      document.getElementById("sub6e").onclick = (e) => {
        e.preventDefault();
        window.__triggerConfirmSwap?.();
        const box = document.createElement("div");
        box.setAttribute("role", "dialog");
        box.innerHTML = '<div>确认提交？</div><button id="ok6e">确定</button><button id="cancel6e">取消</button>';
        document.body.appendChild(box);
        document.getElementById("ok6e").onclick = () => {
          window.__v6eConfirmed++;
          box.remove();
        };
      };
      GM.xmlHttpRequest = (o) => {
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o1"], uncertain: false }) } }],
              }),
            }),
          10,
        );
        return { abort() {} };
      };
    }, { o1: png2.dataUrl, o2: png3.dataUrl });
    await p.exposeFunction("__triggerConfirmSwap", () => {
      serveSwapConfirm = true;
    });
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.locator("#key").fill("sk-vision-cfswap-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("同地址换图");
    assert.equal(await ev(() => window.__v6eConfirmed), 0, "confirm dialog must NOT click OK after same-URL image swap");
    await p.unroute("**/confirm-swap.png");
  });

  await test("VisionQuiz: 7. R11-R12 scope/class/revocation across preview/auto/retry/apply/confirm, memory scope, delayed read/write race & reload", async () => {
    const pngS = makeTestPng(90, 140, 220);
    const png1 = makeTestPng(220, 90, 90);
    const png2 = makeTestPng(90, 220, 90);

    // 7a. Retry-time revocation & applyReview revocation & confirm-dialog revocation + pure text preserved
    await open("quiz&cpi=vis7a&clazzid=class1");
    await p.evaluate(({ s, o1, o2 }) => {
      window.db7 = new Map();
      window.sent7 = 0;
      window.sub7 = 0;
      GM.getValue = async (k, fb) => (window.db7.has(k) ? window.db7.get(k) : fb);
      GM.setValue = async (k, v) => {
        window.db7.set(k, v);
      };
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v7a"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】重试撤销图<img src="${s}" width="16" height="16"></div>` +
        `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="16" height="16"></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="16" height="16"></a></li></ul>` +
        '<input type="hidden" name="answer1" value=""></div><button type="submit" id="sub7a">提交</button></form></div>';
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      document.getElementById("sub7a").onclick = (e) => {
        e.preventDefault();
        window.sub7++;
      };
      GM.xmlHttpRequest = (o) => {
        window.sent7++;
        // Revoke shared grant right before retry!
        const slot = [...window.db7.keys()].find((k) => k.startsWith("vision:"));
        if (slot) window.db7.set(slot, { version: 1, scopes: [] });
        setTimeout(() => o.onload({ status: 429, responseText: "{}" }), 10);
        return { abort() {} };
      };
    }, { s: pngS.dataUrl, o1: png1.dataUrl, o2: png2.dataUrl });
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.waitForTimeout(80);
    await p.locator("#key").fill("sk-vision-r11-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("图片题识别授权已撤销");
    assert.equal(await ev(() => window.sent7), 1, "revocation before retry must stop after 1st attempt");
    assert.equal(await ev(() => window.sub7), 0, "must not submit after revocation");

    // 7b. Preview -> revoke shared grant before applyReview -> applyReview blocked, zero fill
    await open("quiz&cpi=vis7b&clazzid=class1");
    await p.evaluate(({ s, o1, o2 }) => {
      window.db7b = new Map();
      GM.getValue = async (k, fb) => (window.db7b.has(k) ? window.db7b.get(k) : fb);
      GM.setValue = async (k, v) => {
        window.db7b.set(k, v);
      };
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v7b"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】预览后撤销<img src="${s}" width="16" height="16"></div>` +
        `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="16" height="16"></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="16" height="16"></a></li></ul>` +
        '<input type="hidden" name="answer1" value=""></div><button type="submit">提交</button></form></div>';
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      GM.xmlHttpRequest = (o) => {
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o1"], uncertain: false }) } }],
              }),
            }),
          10,
        );
        return { abort() {} };
      };
    }, { s: pngS.dataUrl, o1: png1.dataUrl, o2: png2.dataUrl });
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.waitForTimeout(80);
    await p.locator("#key").fill("sk-vision-r11b-111122223333");
    await click("preview");
    await wait("预览完成");
    await ev(() => {
      const slot = [...window.db7b.keys()].find((k) => k.startsWith("vision:"));
      if (slot) window.db7b.set(slot, { version: 1, scopes: [] });
    });
    await click("applyReview");
    await wait("图片题识别授权已撤销");
    assert.equal(await ev(() => document.querySelector('input[name="answer1"]').value), "", "revoked grant must block applyReview writeback");

    // 7c. Memory-only vision grant (no cpi) must NOT leak across course or class
    await open("quiz&clazzid=class1");
    await p.evaluate(({ s, o1, o2 }) => {
      window.sent7c = 0;
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="v7c"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">【单选题】内存授权范围<img src="${s}" width="16" height="16"></div>` +
        `<ul class="Zy_ulTop"><li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after"><img src="${o1}" width="16" height="16"></a></li>` +
        `<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after"><img src="${o2}" width="16" height="16"></a></li></ul>` +
        '<input type="hidden" name="answer1" value=""></div><button type="submit">提交</button></form></div>';
      GM.xmlHttpRequest = () => {
        window.sent7c++;
        return { abort() {} };
      };
    }, { s: pngS.dataUrl, o1: png1.dataUrl, o2: png2.dataUrl });
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.locator("#key").fill("sk-vision-mem-111122223333");
    await ev(() => {
      history.replaceState(null, "", location.href.replace("class1", "class2"));
    });
    await click("preview");
    await wait("含图片，请手动作答");
    assert.equal(await ev(() => window.sent7c), 0, "memory-only vision grant must not apply after class change");

    // 7d. R12 delayed-write race (enable -> delayed setValue -> disable -> release) preserves other course and stays OFF after reload
    const sharedDb7d = new Map([
      [
        'vision:["https://mooc1.chaoxing.com","vis7d"]',
        { version: 1, scopes: ['["c9","class9"]'] },
      ],
    ]);
    await p?.context().close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) =>
      r.request().url().startsWith(origin)
        ? r.fulfill({ contentType: "text/html", body: html })
        : r.abort(),
    );
    await p.exposeFunction("__v7dGet", (k, fb) =>
      sharedDb7d.has(k) ? sharedDb7d.get(k) : fb,
    );
    await p.exposeFunction("__v7dSet", (k, v) => {
      sharedDb7d.set(k, v);
    });
    await p.goto(origin + "?quiz&cpi=vis7d&clazzid=class1");
    await p.evaluate(() => {
      GM.getValue = (k, fb) => window.__v7dGet(k, fb);
      let firstSet = true;
      GM.setValue = async (k, v) => {
        if (firstSet && k.startsWith("vision:")) {
          firstSet = false;
          await new Promise((r) => (window.__releaseWrite = r));
        }
        return window.__v7dSet(k, v);
      };
    });
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.waitForTimeout(50);
    await p.locator("#visionEnabled").uncheck();
    await p.waitForTimeout(50);
    await ev(() => window.__releaseWrite?.());
    await p.waitForTimeout(150);
    assert.deepEqual(
      sharedDb7d.get('vision:["https://mooc1.chaoxing.com","vis7d"]')?.scopes,
      ['["c9","class9"]'],
      "delayed-write race must converge to OFF for c1/class1 while preserving c9/class9",
    );
    // Reload page -> c1/class1 must remain OFF
    await p.goto(origin + "?quiz&cpi=vis7d&clazzid=class1");
    await p.evaluate(() => {
      GM.getValue = (k, fb) => window.__v7dGet(k, fb);
      GM.setValue = (k, v) => window.__v7dSet(k, v);
    });
    await inject();
    await p.locator("summary").first().click();
    assert.equal(
      await p.locator("#visionEnabled").isChecked(),
      false,
      "c1/class1 must stay OFF after reload following delayed-write race",
    );
  });

  // Helper: build a spec-valid TrueType TTF with simple rectangular glyphs mapped to given CJK codepoints.
  // Accepted by both WebKit FontFace (renders visible dark strokes on Canvas) and our local TTF parser.
  function makeSyntheticSecretTtf(glyphSpecs) {
    // glyphSpecs: [{ code: 0x9A89, x0, y0, x1, y1 }, ...] sorted by code ascending
    const sorted = [...glyphSpecs].sort((a, b) => a.code - b.code);
    const numGlyphs = sorted.length + 1; // gid 0 = .notdef
    const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff, 0); return b; };
    const i16 = (v) => { const b = Buffer.alloc(2); b.writeInt16BE(v, 0); return b; };
    const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0, 0); return b; };

    const makeRectGlyf = (x0, y0, x1, y1) => {
      // Simple glyph: 1 contour, 4 on-curve vertices forming a rectangle
      const pts = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ];
      const header = Buffer.concat([i16(1), i16(x0), i16(y0), i16(x1), i16(y1)]);
      const endPts = u16(3);
      const instrLen = u16(0);
      const flags = Buffer.from([1, 1, 1, 1]); // all on-curve, 16-bit deltas
      const xBufs = [];
      const yBufs = [];
      let px = 0, py = 0;
      for (const [x, y] of pts) {
        xBufs.push(i16(x - px));
        yBufs.push(i16(y - py));
        px = x; py = y;
      }
      let g = Buffer.concat([header, endPts, instrLen, flags, ...xBufs, ...yBufs]);
      while (g.length % 4 !== 0) g = Buffer.concat([g, Buffer.from([0])]);
      return g;
    };

    const glyfChunks = [makeRectGlyf(100, 0, 900, 800)]; // gid 0 (.notdef)
    for (const spec of sorted) {
      glyfChunks.push(makeRectGlyf(spec.x0, spec.y0, spec.x1, spec.y1));
    }
    const locaArr = [];
    let curOff = 0;
    for (const ch of glyfChunks) {
      locaArr.push(u32(curOff));
      curOff += ch.length;
    }
    locaArr.push(u32(curOff));
    const glyfTab = Buffer.concat(glyfChunks);
    const locaTab = Buffer.concat(locaArr);

    // head (54 bytes, indexToLocFormat = 1 -> long 32-bit loca)
    const headTab = Buffer.alloc(54);
    headTab.writeUInt32BE(0x00010000, 0); // version
    headTab.writeUInt32BE(0x5f0f3cf5, 12); // magicNumber
    headTab.writeUInt16BE(1000, 18); // unitsPerEm
    headTab.writeInt16BE(0, 36); // xMin
    headTab.writeInt16BE(-200, 38); // yMin
    headTab.writeInt16BE(1000, 40); // xMax
    headTab.writeInt16BE(900, 42); // yMax
    headTab.writeUInt16BE(8, 46); // lowestRecPPEM
    headTab.writeInt16BE(2, 48); // fontDirectionHint
    headTab.writeInt16BE(1, 50); // indexToLocFormat = long

    // hhea (36 bytes)
    const hheaTab = Buffer.alloc(36);
    hheaTab.writeUInt32BE(0x00010000, 0);
    hheaTab.writeInt16BE(880, 4); // ascent
    hheaTab.writeInt16BE(-120, 6); // descent
    hheaTab.writeUInt16BE(1000, 10); // advanceWidthMax
    hheaTab.writeInt16BE(1, 18); // caretSlopeRise
    hheaTab.writeUInt16BE(numGlyphs, 34); // numberOfHMetrics

    // maxp (32 bytes, version 1.0)
    const maxpTab = Buffer.alloc(32);
    maxpTab.writeUInt32BE(0x00010000, 0);
    maxpTab.writeUInt16BE(numGlyphs, 4);
    maxpTab.writeUInt16BE(4, 6); // maxPoints
    maxpTab.writeUInt16BE(1, 8); // maxContours

    // hmtx (4 bytes * numGlyphs)
    const hmtxParts = [];
    for (let i = 0; i < numGlyphs; i++) hmtxParts.push(u16(1000), i16(50));
    const hmtxTab = Buffer.concat(hmtxParts);

    // OS/2 (78 bytes, version 1)
    const os2Tab = Buffer.alloc(78);
    os2Tab.writeUInt16BE(1, 0);
    os2Tab.writeInt16BE(1000, 2);
    os2Tab.writeUInt16BE(400, 4);
    os2Tab.writeUInt16BE(5, 6);
    os2Tab.writeUInt16BE(0x0040, 62); // REGULAR
    os2Tab.writeUInt16BE(sorted[0]?.code || 0x4e00, 64);
    os2Tab.writeUInt16BE(sorted[sorted.length - 1]?.code || 0x9fa5, 66);
    os2Tab.writeInt16BE(880, 68);
    os2Tab.writeInt16BE(-120, 70);
    os2Tab.writeUInt16BE(880, 74);
    os2Tab.writeUInt16BE(120, 76);

    // post (32 bytes, version 3.0)
    const postTab = Buffer.alloc(32);
    postTab.writeUInt32BE(0x00030000, 0);

    // name (minimal valid name table, UTF-16BE)
    const nameRaw = "font-cxsecret";
    const nameStr = Buffer.alloc(nameRaw.length * 2);
    for (let i = 0; i < nameRaw.length; i++) nameStr.writeUInt16BE(nameRaw.charCodeAt(i), i * 2);
    const nameTab = Buffer.concat([
      u16(0), u16(1), u16(18),
      u16(3), u16(1), u16(0x0409), u16(1), u16(nameStr.length), u16(0),
      nameStr,
    ]);

    // cmap format 4 (1 segment per code + sentinel 0xFFFF)
    const segCount = sorted.length + 1;
    const endCounts = [...sorted.map((s) => s.code), 0xffff];
    const startCounts = [...sorted.map((s) => s.code), 0xffff];
    const idDeltas = [...sorted.map((s, idx) => ((idx + 1) - s.code) & 0xffff), 1];
    const idRangeOffsets = new Array(segCount).fill(0);
    const fmt4Len = 14 + segCount * 8 + 2;
    const fmt4 = Buffer.concat([
      u16(4), u16(fmt4Len), u16(0),
      u16(segCount * 2), u16(2), u16(0), u16(Math.max(0, segCount * 2 - 2)),
      ...endCounts.map(u16),
      u16(0),
      ...startCounts.map(u16),
      ...idDeltas.map(u16),
      ...idRangeOffsets.map(u16),
    ]);
    const cmapTab = Buffer.concat([
      u16(0), u16(1),
      u16(3), u16(1), u32(12),
      fmt4,
    ]);

    const tableEntries = [
      ["OS/2", os2Tab],
      ["cmap", cmapTab],
      ["glyf", glyfTab],
      ["head", headTab],
      ["hhea", hheaTab],
      ["hmtx", hmtxTab],
      ["loca", locaTab],
      ["maxp", maxpTab],
      ["name", nameTab],
      ["post", postTab],
    ].sort((a, b) => a[0].localeCompare(b[0]));

    const numTables = tableEntries.length;
    const header = Buffer.concat([u32(0x00010000), u16(numTables), u16(128), u16(3), u16(numTables * 16 - 128)]);
    let offset = 12 + numTables * 16;
    const records = [];
    const bodies = [];
    for (const [tag, body] of tableEntries) {
      let padded = body;
      while (padded.length % 4 !== 0) padded = Buffer.concat([padded, Buffer.from([0])]);
      records.push(Buffer.concat([Buffer.from(tag, "ascii"), u32(0), u32(offset), u32(body.length)]));
      bodies.push(padded);
      offset += padded.length;
    }
    const ttf = Buffer.concat([header, ...records, ...bodies]);
    const glyphPathHash32 = (spec) => {
      // Matches Typr.U.glyphToPath for a 4-vertex on-curve rectangle:
      // i=0 (pr=3 onCurve): MoveTo(pts[3]), LineTo(pts[0]); i=1: L(pts[1]); i=2: L(pts[2]); i=3: L(pts[3]); Z
      const path = {
        cmds: ["M", "L", "L", "L", "L", "Z"],
        crds: [spec.x0, spec.y1, spec.x0, spec.y0, spec.x1, spec.y0, spec.x1, spec.y1, spec.x0, spec.y1],
      };
      const hex = createHash("md5").update(JSON.stringify(path)).digest("hex").slice(24);
      return parseInt(hex, 16) >>> 0;
    };
    return {
      ttf,
      base64: ttf.toString("base64"),
      hashMapEntries: sorted.map((s) => ({ code: s.code, hash32: glyphPathHash32(s) })),
    };
  }

  await test("FontDecrypt: 1. embedded 20902-char table integrity, TTF glyph-hash decryption (read-only DOM), font-change cache invalidation & sanitized diag", async () => {
    // 1a. Verify embedded CX_FONT_TABLE_B64 in LessonFlow.user.js decodes cleanly to all 20,902 CJK entries
    const tableMatch = script.match(/const CX_FONT_TABLE_B64 = `([\s\S]*?)`;/);
    assert(tableMatch, "CX_FONT_TABLE_B64 must be embedded in LessonFlow.user.js");
    const rawTableBytes = Buffer.from(tableMatch[1].replace(/\s+/g, ""), "base64");
    assert.equal(rawTableBytes.length, 20902 * 6, "CX_FONT_TABLE_B64 must contain exactly 20,902 6-byte entries");

    // 1b. Build synthetic secret TTFs mapping rare cipher chars -> plain chars ("能","量","信","号")
    // Append only the 4 synthetic test rectangles to an in-memory test copy of script so real dictionary stays untouched
    const specsA = [
      { code: 0x9a89, plain: 0x80fd, x0: 111, y0: 101, x1: 611, y1: 701 }, // 骉 -> 能
      { code: 0x7fb4, plain: 0x91cf, x0: 122, y0: 102, x1: 622, y1: 702 }, // 羴 -> 量
      { code: 0x9c7b, plain: 0x4fe1, x0: 133, y0: 103, x1: 633, y1: 703 }, // 鱻 -> 信
      { code: 0x9f98, plain: 0x53f7, x0: 144, y0: 104, x1: 644, y1: 704 }, // 龘 -> 号
    ];
    const ttfA = makeSyntheticSecretTtf(specsA);
    const plainByCode = new Map(specsA.map((s) => [s.code, s.plain]));
    const extraBuf = Buffer.alloc(ttfA.hashMapEntries.length * 6);
    ttfA.hashMapEntries.forEach((entry, idx) => {
      extraBuf.writeUInt32BE(entry.hash32, idx * 6);
      extraBuf.writeUInt16BE(plainByCode.get(entry.code), idx * 6 + 4);
    });
    const augmentedB64 = Buffer.concat([rawTableBytes, extraBuf]).toString("base64");
    const scriptWithSyntheticEntries = script.replace(tableMatch[0], `const CX_FONT_TABLE_B64 = \`${augmentedB64}\`;`);

    await p?.context().close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) =>
      r.request().url().startsWith(origin)
        ? r.fulfill({ contentType: "text/html", body: html })
        : r.abort(),
    );
    await p.goto(origin + "?quiz&cpi=fd1");
    await p.evaluate(({ fontB64 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      const style = document.createElement("style");
      style.id = "cxSecretStyle";
      style.textContent =
        `@font-face{font-family:'font-cxsecret';src:url('data:application/font-ttf;charset=utf-8;base64,${fontB64}') format('truetype');}` +
        `.font-cxsecret{font-family:'font-cxsecret'!important;}`;
      document.head.appendChild(style);
      area.innerHTML =
        '<div class="ans-job" id="fd1q"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【单选题】<span class="font-cxsecret">下面关于骉羴鱻龘的说法正确的是（）</span></div>' +
        '<ul class="Zy_ulTop">' +
        '<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after font-cxsecret">骉羴鱻龘的E=0</a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after font-cxsecret">骉羴鱻龘的E&lt;∞</a></li>' +
        '</ul><input type="hidden" name="answer1" value=""><input type="hidden" name="answertype1" value="0"></div>' +
        '<button type="submit" id="subFd1">提交</button></form></div>';
      window.__fd1Sent = [];
      window.__fd1Payloads = [];
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          document.querySelectorAll(".Zy_ulTop > li").forEach((x) => x.classList.remove("check_answer"));
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      document.getElementById("subFd1").onclick = (e) => {
        e.preventDefault();
        window.__fd1Sent.push(document.querySelector('input[name="answer1"]').value);
      };
      GM.xmlHttpRequest = (o) => {
        const body = JSON.parse(o.data);
        window.__fd1Payloads.push(body);
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o2"], uncertain: false }) } }],
              }),
            }),
          15,
        );
        return { abort() {} };
      };
    }, { fontB64: ttfA.base64 });
    await p.addScriptTag({ content: scriptWithSyntheticEntries });
    if ((await p.locator("#fold").textContent()) === "展开") await p.locator("#fold").click();

    // Diag reports sanitized count only (no stem/plain/cipher text leaked)
    await click("diag");
    const diagText = await p.locator("#info").textContent();
    assert(diagText.includes("加密字体解密：本地字典还原 12 字（0 未命中）"), "diag should report exact decrypted char count: " + diagText);
    assert(!diagText.includes("能量信号") && !diagText.includes("骉羴"), "diag must never leak plaintext or cipher text");

    // Auto solve sends pure decrypted plaintext (no image upload!) and preserves original DOM untouched
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-font-decrypt-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("已点击提交");
    const fd1Payloads = await ev(() => window.__fd1Payloads);
    assert.equal(fd1Payloads.length, 1);
    assert.equal(typeof fd1Payloads[0].messages[1].content, "string", "fully decrypted question must use pure text path");
    const sentQ = JSON.parse(fd1Payloads[0].messages[1].content);
    assert(sentQ.stem.includes("下面关于能量信号的说法正确的是"), "stem must be decrypted: " + sentQ.stem);
    assert(sentQ.options[0].text.includes("能量信号的E=0"), "opt A must be decrypted: " + sentQ.options[0].text);
    assert(sentQ.options[1].text.includes("能量信号的E<∞"), "opt B must be decrypted: " + sentQ.options[1].text);
    assert.deepEqual(await ev(() => window.__fd1Sent), ["B"]);
    // Read-only guarantee: original DOM still retains .font-cxsecret and untouched cipher text
    assert(await ev(() => document.querySelector(".Zy_TItle .font-cxsecret")?.textContent.includes("骉羴鱻龘")), "DOM must remain read-only");
  });

  await test("FontDecrypt: 2. unresolved secret font blocks when Vision OFF (0 calls), falls back to local Canvas PNG when Vision ON (no gibberish sent)", async () => {
    // Use real unmodified LessonFlow.user.js with a synthetic secret TTF whose glyphs are NOT in table.json
    const specsUnknown = [
      { code: 0x9a89, x0: 155, y0: 155, x1: 755, y1: 755 }, // 骉 (not in table)
      { code: 0x7fb4, x0: 165, y0: 165, x1: 765, y1: 765 }, // 羴 (not in table)
    ];
    const ttfUnknown = makeSyntheticSecretTtf(specsUnknown);

    await open("quiz&cpi=fd2&clazzid=class1");
    await p.evaluate(({ fontB64 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      const style = document.createElement("style");
      style.id = "cxSecretStyle";
      style.textContent =
        `@font-face{font-family:'font-cxsecret';src:url('data:application/font-ttf;charset=utf-8;base64,${fontB64}') format('truetype');}` +
        `.font-cxsecret{font-family:'font-cxsecret'!important;}`;
      document.head.appendChild(style);
      area.innerHTML =
        '<div class="ans-job" id="fd2q"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【单选题】<span class="font-cxsecret">关于骉羴的说法</span></div>' +
        '<ul class="Zy_ulTop">' +
        '<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after font-cxsecret">骉正确</a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after font-cxsecret">羴错误</a></li>' +
        '</ul><input type="hidden" name="answer1" value=""><input type="hidden" name="answertype1" value="0"></div>' +
        '<button type="submit" id="subFd2">提交</button></form></div>';
      window.__fd2Calls = [];
      window.__fd2Sent = [];
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          document.querySelectorAll(".Zy_ulTop > li").forEach((x) => x.classList.remove("check_answer"));
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      document.getElementById("subFd2").onclick = (e) => {
        e.preventDefault();
        window.__fd2Sent.push(document.querySelector('input[name="answer1"]').value);
      };
      GM.xmlHttpRequest = (o) => {
        window.__fd2Calls.push(JSON.parse(o.data));
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o1"], uncertain: false }) } }],
                usage: { prompt_tokens: 320, completion_tokens: 18, total_tokens: 338 },
              }),
            }),
          15,
        );
        return { abort() {} };
      };
    }, { fontB64: ttfUnknown.base64 });

    // 2a. Vision OFF -> must block with clear message and ZERO API calls / submissions
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-font-fallback-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("未能还原全部字符");
    assert.equal(await ev(() => window.__fd2Calls.length), 0, "must never send unresolved secret-font gibberish when Vision OFF");
    assert.deepEqual(await ev(() => window.__fd2Sent), []);

    // 2b. Vision ON with non-vision model deepseek-chat -> must refuse explicitly (no silent text fallback)
    await p.locator("#visionEnabled").check();
    await p.waitForTimeout(80);
    await p.locator("#model").fill("deepseek-chat");
    await click("go");
    await wait("不支持图片题识别");
    assert.equal(await ev(() => window.__fd2Calls.length), 0, "non-vision model must refuse canvas fallback");

    // 2c. Vision ON with deepseek-flash -> renders local Canvas PNGs (stem + 2 options = 3 PNGs), zero gibberish in prompt, submits once!
    await p.locator("#model").fill("deepseek-flash");
    await click("go");
    await wait("已点击提交");
    const calls2c = await ev(() => window.__fd2Calls);
    assert.equal(calls2c.length, 1, "all font-canvas fallback images for one question sent in ONE multimodal request");
    const contentBlocks = calls2c[0].messages[1].content;
    assert(Array.isArray(contentBlocks), "fallback must send multimodal content array");
    const imgBlocks = contentBlocks.filter((b) => b.type === "image_url");
    assert.equal(imgBlocks.length, 3, "expected 3 rendered PNGs (stem + option A + option B)");
    for (const ib of imgBlocks) {
      assert(ib.image_url.url.startsWith("data:image/png;base64,"), "each canvas fallback must be valid PNG data URL");
      assert(ib.image_url.url.length > 400, "rendered PNG must be non-trivial image");
    }
    const textJoined = contentBlocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    assert(!textJoined.includes("骉") && !textJoined.includes("羴"), "unresolved cipher chars must NEVER be sent in prompt text");
    assert.deepEqual(await ev(() => window.__fd2Sent), ["A"]);
  });

  await test("FontDecrypt: 3. false-positive empty .font-cxsecret without @font-face passes normally; mid-flight font/text change blocks fallback submit", async () => {
    // 3a. Page has .font-cxsecret class but NO @font-face (like Chaoxing medical English) -> normal plaintext
    await open("quiz&cpi=fd3a");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="fd3aq"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【单选题】<span class="font-cxsecret">没有加密字体的普通题干</span></div>' +
        '<ul class="Zy_ulTop">' +
        '<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after font-cxsecret">正常选项甲</a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after font-cxsecret">正常选项乙</a></li>' +
        '</ul><input type="hidden" name="answer1" value=""></div><button type="submit" id="subFd3a">提交</button></form></div>';
      window.__fd3aSent = [];
      document.querySelectorAll(".Zy_ulTop > li").forEach((li, idx) => {
        li.onclick = () => {
          li.classList.add("check_answer");
          document.querySelector('input[name="answer1"]').value = idx === 0 ? "A" : "B";
        };
      });
      document.getElementById("subFd3a").onclick = (e) => {
        e.preventDefault();
        window.__fd3aSent.push(document.querySelector('input[name="answer1"]').value);
      };
      window.answer = { selected: ["o2"], uncertain: false };
    });
    await start("auto");
    await wait("已点击提交");
    assert.deepEqual(await ev(() => window.__fd3aSent), ["B"]);

    // 3b. Mid-flight font replacement during Canvas vision fallback -> detected by verifyVisionImagesFresh, zero submit
    const ttf1 = makeSyntheticSecretTtf([{ code: 0x9a89, x0: 155, y0: 155, x1: 755, y1: 755 }]);
    const ttf2 = makeSyntheticSecretTtf([{ code: 0x9a89, x0: 210, y0: 210, x1: 810, y1: 810 }]);
    await open("quiz&cpi=fd3b&clazzid=class1");
    await p.evaluate(({ b1, b2 }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      const style = document.createElement("style");
      style.id = "cxSecretStyle";
      style.textContent =
        `@font-face{font-family:'font-cxsecret';src:url('data:application/font-ttf;base64,${b1}') format('truetype');}` +
        `.font-cxsecret{font-family:'font-cxsecret'!important;}`;
      document.head.appendChild(style);
      area.innerHTML =
        '<div class="ans-job" id="fd3bq"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【单选题】<span class="font-cxsecret">含骉的题干</span></div>' +
        '<ul class="Zy_ulTop">' +
        '<li role="radio" qid="1"><div><span class="num_option" data="A">A</span></div><a class="after">普通甲</a></li>' +
        '<li role="radio" qid="1"><div><span class="num_option" data="B">B</span></div><a class="after">普通乙</a></li>' +
        '</ul><input type="hidden" name="answer1" value=""></div><button type="submit" id="subFd3b">提交</button></form></div>';
      window.__fd3bSent = 0;
      document.getElementById("subFd3b").onclick = (e) => { e.preventDefault(); window.__fd3bSent++; };
      GM.xmlHttpRequest = (o) => {
        // Swap the secret font stylesheet mid-flight!
        style.textContent =
          `@font-face{font-family:'font-cxsecret';src:url('data:application/font-ttf;base64,${b2}') format('truetype');}` +
          `.font-cxsecret{font-family:'font-cxsecret'!important;}`;
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", selected: ["o1"], uncertain: false }) } }],
              }),
            }),
          20,
        );
        return { abort() {} };
      };
    }, { b1: ttf1.base64, b2: ttf2.base64 });
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.waitForTimeout(80);
    await p.locator("#key").fill("sk-font-swap-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait(/已变化|发生变化/);
    assert.equal(await ev(() => window.__fd3bSent), 0, "mid-flight secret font change must block submit");
  });

  await test("OptionalSkip: 1. unmarked optional videos/docs with hidden card trans-ques-text & top UEditor blank iframe skip straight to next tab / next chapter", async () => {
    const cardUrl = (num, kid = "a") =>
      `https://mooc1.chaoxing.com/mooc-ans/knowledge/cards?courseid=c1&knowledgeid=${kid}&num=${num}`;
    const videoUrl = "https://mooc1.chaoxing.com/ananas/modules/video/index.html?v=test";
    const cardHtml = (mode) => {
      const hiddenWidget =
        '<div class="trans-bottom" style="display:none"><div class="trans-question-box"><div class="trans-ques-text" contenteditable="true"></div></div></div>';
      if (mode === "optVideos") {
        return (
          `<!doctype html><body><div class="ans-cc">` +
          `<div class="ans-attach-ct videoContainer"><iframe class="ans-attach-online ans-insertvideo-online" src="${videoUrl}"></iframe></div>` +
          `<div class="ans-attach-ct videoContainer"><iframe class="ans-attach-online ans-insertvideo-online" src="${videoUrl}"></iframe></div>` +
          `</div>${hiddenWidget}</body>`
        );
      }
      if (mode === "optText") {
        return `<!doctype html><body><div class="ans-cc"><p>本页为纯说明文字与学习目标，无任务点。</p></div>${hiddenWidget}</body>`;
      }
      if (mode === "requiredJob") {
        return (
          `<!doctype html><body><div class="ans-cc">` +
          `<div class="ans-attach-ct videoContainer"><span class="ans-job-icon" aria-label="任务点未完成"></span>` +
          `<iframe class="ans-attach-online ans-insertvideo-online" jobid="j99" src="${videoUrl}"></iframe></div>` +
          `</div>${hiddenWidget}</body>`
        );
      }
      return `<!doctype html><body><div class="ans-cc"><p>第二章正文</p></div></body>`;
    };
    const videoFrameHtml = `<!doctype html><body><video></video></body>`;

    // 1a. Multi-tab chapter: Tab 1 (optional videos + hidden contenteditable + top UEditor blank iframe) -> Tab 2 (optional text) -> Next Chapter!
    await p?.context().close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (u.startsWith(origin)) return r.fulfill({ contentType: "text/html", body: html });
      if (u.startsWith("https://mooc1.chaoxing.com/mooc-ans/knowledge/cards")) {
        const sp = new URL(u).searchParams;
        const kid = sp.get("knowledgeid");
        const num = sp.get("num");
        if (kid === "b") return r.fulfill({ contentType: "text/html", body: cardHtml("chapterB") });
        return r.fulfill({ contentType: "text/html", body: cardHtml(num === "0" ? "optVideos" : "optText") });
      }
      if (u.startsWith(videoUrl)) return r.fulfill({ contentType: "text/html", body: videoFrameHtml });
      return r.abort();
    });
    await p.goto(origin + "?cpi=opt1");
    await p.evaluate(({ u0, u1, ub }) => {
      // Add realistic top-level UEditor about:blank iframe with body[contenteditable=true]
      const ue = document.createElement("iframe");
      ue.id = "ueditor_0";
      document.body.appendChild(ue);
      ue.contentDocument.open();
      ue.contentDocument.write('<!doctype html><body class="view mac" contenteditable="true"></body>');
      ue.contentDocument.close();

      // Set chapter a remaining=0
      const curNode = document.querySelector("[data-chapter-id=a]");
      const rem = document.createElement("input");
      rem.className = "jobUnfinishCount";
      rem.value = "0";
      curNode.appendChild(rem);

      // Build 2-tab header + cards iframe
      area.innerHTML =
        '<div id="prev_tab"><ul class="prev_ul">' +
        '<li id="tab0" class="active" title="其他学习视频">其他学习视频</li>' +
        '<li id="tab1" title="课程思政">课程思政</li>' +
        '</ul></div><iframe id="iframe" src="' + u0 + '"></iframe>';
      window.__optTransitions = [];
      const frame = document.getElementById("iframe");
      document.getElementById("tab0").onclick = () => {
        document.getElementById("tab0").className = "active";
        document.getElementById("tab1").className = "";
        frame.src = u0;
        window.__optTransitions.push("tab0");
      };
      document.getElementById("tab1").onclick = () => {
        document.getElementById("tab0").className = "";
        document.getElementById("tab1").className = "active";
        frame.src = u1;
        window.__optTransitions.push("tab1");
      };
      const chB = document.querySelector("[data-chapter-id=b]");
      chB.onclick = () => {
        curNode.classList.remove("posCatalog_active");
        chB.classList.add("posCatalog_active");
        frame.src = ub;
        window.__optTransitions.push("chapter-b");
      };
    }, { u0: cardUrl(0, "a"), u1: cardUrl(1, "a"), ub: cardUrl(0, "b") });
    await p.waitForTimeout(150);
    await inject();
    await click("go");
    await p.waitForFunction(() => window.__optTransitions.includes("chapter-b"), null, { timeout: 4500 });
    assert.deepEqual(
      await ev(() => window.__optTransitions),
      ["tab1", "chapter-b"],
      "unmarked optional video tab must skip straight to next tab and then next chapter",
    );

    // 1b. Single-tab chapter (no tabs) with unmarked optional videos + directory remaining=0 -> skips straight to next chapter
    await p.goto(origin + "?cpi=opt2");
    await p.evaluate(({ u0, ub }) => {
      const ue = document.createElement("iframe");
      ue.id = "ueditor_0";
      document.body.appendChild(ue);
      ue.contentDocument.open();
      ue.contentDocument.write('<!doctype html><body class="view mac" contenteditable="true"></body>');
      ue.contentDocument.close();

      const curNode = document.querySelector("[data-chapter-id=a]");
      const rem = document.createElement("input");
      rem.className = "jobUnfinishCount";
      rem.value = "0";
      curNode.appendChild(rem);

      area.innerHTML = '<iframe id="iframe" src="' + u0 + '"></iframe>';
      window.__optSingleNext = 0;
      const chB = document.querySelector("[data-chapter-id=b]");
      chB.onclick = () => {
        curNode.classList.remove("posCatalog_active");
        chB.classList.add("posCatalog_active");
        document.getElementById("iframe").src = ub;
        window.__optSingleNext++;
      };
    }, { u0: cardUrl(0, "a"), ub: cardUrl(0, "b") });
    await p.waitForTimeout(150);
    await inject();
    await click("go");
    await p.waitForFunction(() => window.__optSingleNext === 1, null, { timeout: 4500 });
    assert.equal(await ev(() => window.__optSingleNext), 1, "single-tab unmarked optional chapter must advance to next chapter");

    // 1c. Safety control: required job with .ans-job-icon + jobid must NEVER be treated as optional!
    await p.route("https://mooc1.chaoxing.com/mooc-ans/knowledge/cards*", (r) =>
      r.fulfill({ contentType: "text/html", body: cardHtml("requiredJob") }),
    );
    await p.goto(origin + "?cpi=opt3");
    await p.evaluate(({ u0 }) => {
      const curNode = document.querySelector("[data-chapter-id=a]");
      const rem = document.createElement("input");
      rem.className = "jobUnfinishCount";
      rem.value = "1";
      curNode.appendChild(rem);
      area.innerHTML =
        '<div id="prev_tab"><ul class="prev_ul">' +
        '<li id="tab0" class="active">必做视频</li><li id="tab1">其他</li>' +
        '</ul></div><iframe id="iframe" src="' + u0 + '"></iframe>';
      window.__optReqSkipped = 0;
      document.getElementById("tab1").onclick = () => { window.__optReqSkipped++; };
    }, { u0: cardUrl(0, "a") });
    await p.waitForTimeout(150);
    await inject();
    await click("diag");
    const diag3 = await p.locator("#info").textContent();
    assert(diag3.includes("任务 1"), "required job must still be detected as 1 task: " + diag3);
    assert(!diag3.includes("本页无任务点"), "required job must NOT be treated as optional");
  });

  await test("BlankQuiz: 1. mixed text+inline-formula-image fill-in-the-blank with UEditor sync, multi-blank text, declared-count mismatch & prefilled preservation", async () => {
    const f1 = makeTestPng(20, 40, 180);
    const f2 = makeTestPng(180, 40, 20);
    const f3 = makeTestPng(20, 160, 40);

    // 1a. Mixed text + 3 inline formula images fill-in-the-blank inside real /mooc-ans/work/doHomeWorkNew iframe (mirrors 2.2 Q3) with UEditor sync
    const workUrl = "https://mooc1.chaoxing.com/mooc-ans/work/doHomeWorkNew?courseId=c1&knowledgeid=a&jobid=work-blk1";
    const workHtml =
      `<!doctype html><head><title>章节测验</title></head><body><form id="form1" data-total="1">` +
      `<div class="TiMu newTiMu">` +
      `<div class="Zy_TItle"><span class="newZy_TItle">【填空题】</span><p>已知<img src="${f1.dataUrl}" width="32" height="21">,将<img src="${f2.dataUrl}" width="51" height="21">____(填左移或右移)可得<img src="${f3.dataUrl}" width="65" height="24">。</p></div>` +
      `<div class="blankItemDiv"><span class="tiankong">第1空：</span>` +
      `<iframe id="ueditor_0"></iframe>` +
      `<textarea name="answerEditor4015363411" id="answerEditor4015363411" style="display:none"></textarea>` +
      `</div>` +
      `<input type="hidden" name="tiankongsize401536341" value="1">` +
      `<input type="hidden" name="answertype401536341" value="2">` +
      `</div><button type="submit" id="subBlk1">提交</button></form>` +
      `<script>` +
      `const ueFrame = document.getElementById("ueditor_0");` +
      `ueFrame.contentDocument.body.contentEditable = "true"; ueFrame.contentDocument.body.innerHTML = '<p><br></p>';` +
      `const ta = document.getElementById("answerEditor4015363411");` +
      `window.UE = { instants: { ueditorInstant0: { key: "answerEditor4015363411", textarea: ta, setContent(h){ ueFrame.contentDocument.body.innerHTML = h; }, sync(){ ta.value = ueFrame.contentDocument.body.innerHTML; } } } };` +
      `document.getElementById("subBlk1").onclick = (e) => { e.preventDefault(); window.top.__blk1Submitted.push(ta.value); };` +
      `</script></body>`;
    await p?.context().close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (u.startsWith(origin)) return r.fulfill({ contentType: "text/html", body: html });
      if (u.startsWith(workUrl)) return r.fulfill({ contentType: "text/html", body: workHtml });
      return r.abort();
    });
    await p.goto(origin + "?quiz&cpi=blk1&clazzid=class1");
    await p.evaluate(({ wUrl }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        `<div class="ans-attach-ct"><span class="ans-job-icon" aria-label="任务点未完成"></span>` +
        `<iframe class="ans-attach-work" jobid="work-blk1" src="${wUrl}"></iframe></div>`;
      window.__blk1Payloads = [];
      window.__blk1Submitted = [];
      GM.xmlHttpRequest = (o) => {
        window.__blk1Payloads.push(JSON.parse(o.data));
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", blanks: ["右移"], uncertain: false, explanation: "由平移性质可得右移" }) } }],
                usage: { prompt_tokens: 260, completion_tokens: 20, total_tokens: 280 },
              }),
            }),
          15,
        );
        return { abort() {} };
      };
    }, { wUrl: workUrl });
    await p.waitForTimeout(150);
    await inject();

    // Vision OFF -> blocks image blank question safely with 0 requests
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-blank-test-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("含图片，请手动作答");
    assert.equal(await ev(() => window.__blk1Payloads.length), 0);

    // Vision ON -> sends 3 inline formula images in exact order with stem text, fills UEditor, syncs textarea, submits once!
    await p.locator("#visionEnabled").check();
    await p.waitForTimeout(80);
    await click("go");
    await wait("已点击提交");
    const payloads = await ev(() => window.__blk1Payloads);
    assert.equal(payloads.length, 1);
    const blocks = payloads[0].messages[1].content;
    assert(Array.isArray(blocks));
    assert.deepEqual(
      blocks.filter((x) => x.type === "image_url").map((x) => x.image_url.url),
      [f1.dataUrl, f2.dataUrl, f3.dataUrl],
      "inline formula images must be sent in exact DOM order",
    );
    assert.deepEqual(await ev(() => window.__blk1Submitted), ["<p>右移</p>"]);

    // 1b. Pure-text 2-blank question works WITHOUT Vision enabled, and declared-count mismatch blocks safely
    await open("quiz&cpi=blk2");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="blk2q"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【填空题】欧拉公式连接了____与____。</div>' +
        '<div class="blankItemDiv"><span class="tiankong">第1空：</span><input type="text" name="answerEditor21" value=""></div>' +
        '<div class="blankItemDiv"><span class="tiankong">第2空：</span><input type="text" name="answerEditor22" value=""></div>' +
        '<input type="hidden" name="tiankongsize2" value="2"></div><button type="submit" id="subBlk2">提交</button></form></div>';
      window.__blk2Submitted = [];
      document.getElementById("subBlk2").onclick = (e) => {
        e.preventDefault();
        window.__blk2Submitted.push([
          document.querySelector('input[name="answerEditor21"]').value,
          document.querySelector('input[name="answerEditor22"]').value,
        ]);
      };
      GM.xmlHttpRequest = (o) => {
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", blanks: ["指数函数", "三角函数"], uncertain: false, explanation: "欧拉公式" }) } }],
              }),
            }),
          15,
        );
        return { abort() {} };
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-blank-pure-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("已点击提交");
    assert.deepEqual(await ev(() => window.__blk2Submitted), [["指数函数", "三角函数"]]);

    // 1c. Declared tiankongsize mismatch (says 3, only 2 inputs) -> blocked with 0 submits
    await open("quiz&cpi=blk3");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="blk3q"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【填空题】空数不符测试</div>' +
        '<div class="blankItemDiv"><span class="tiankong">第1空：</span><input type="text" name="answerEditor31" value=""></div>' +
        '<div class="blankItemDiv"><span class="tiankong">第2空：</span><input type="text" name="answerEditor32" value=""></div>' +
        '<input type="hidden" name="tiankongsize3" value="3"></div><button type="submit" id="subBlk3">提交</button></form></div>';
      window.__blk3Sub = 0;
      document.getElementById("subBlk3").onclick = (e) => { e.preventDefault(); window.__blk3Sub++; };
    });
    await start("auto");
    await wait("与表单声明（3 空）不一致");
    assert.equal(await ev(() => window.__blk3Sub), 0);

    // 1d. Pre-filled blank question preserves user's answer with 0 API calls
    await open("quiz&cpi=blk4");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="blk4q"><form class="chapter-practice" data-total="1">' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">1【填空题】用户已填好的填空题</div>' +
        '<div class="blankItemDiv"><span class="tiankong">第1空：</span><input type="text" name="answerEditor41" value="手写答案"></div>' +
        '<input type="hidden" name="tiankongsize4" value="1"></div><button type="submit" id="subBlk4">提交</button></form></div>';
      window.__blk4Calls = 0;
      window.__blk4Sub = [];
      GM.xmlHttpRequest = () => { window.__blk4Calls++; return { abort() {} }; };
      document.getElementById("subBlk4").onclick = (e) => {
        e.preventDefault();
        window.__blk4Sub.push(document.querySelector('input[name="answerEditor41"]').value);
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-blank-pref-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("已点击提交");
    assert.equal(await ev(() => window.__blk4Calls), 0, "pre-filled blank must not call API");
    assert.deepEqual(await ev(() => window.__blk4Sub), ["手写答案"]);

    // 1e. Chaoxing CDN non-standard Content-Type: image/jpg + 24-hex ObjectId PNG + /star4/<id>/origin.jpg path
    const urlJpgStar4 = "https://p.ananas.chaoxing.com/star4/2696f013c1cf4503216e0266e12a77e1/origin.jpg";
    const urlPng24 = "https://p.ananas.chaoxing.com/star3/origin/571c66dae4b0578413da8b78.png";
    await p?.context().close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (u.startsWith(origin)) return r.fulfill({ contentType: "text/html", body: html });
      if (u === urlJpgStar4) {
        return r.fulfill({
          status: 200,
          headers: { "content-type": "image/jpg", "access-control-allow-origin": "*" },
          body: f1.bytes,
        });
      }
      if (u === urlPng24) {
        return r.fulfill({
          status: 200,
          headers: { "content-type": "image/png", "access-control-allow-origin": "*" },
          body: f2.bytes,
        });
      }
      return r.abort();
    });
    await p.goto(origin + "?quiz&cpi=blk5&clazzid=class1");
    await p.evaluate(({ uJpg, uPng }) => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="blk5q"><form class="chapter-practice" data-total="1">' +
        `<div class="TiMu newTiMu"><div class="Zy_TItle">1【填空题】波形<img src="${uJpg}" width="20" height="20">与公式<img src="${uPng}" width="20" height="20"></div>` +
        '<div class="blankItemDiv"><span class="tiankong">第1空：</span><input type="text" name="answerEditor51" value=""></div>' +
        '<input type="hidden" name="tiankongsize5" value="1"></div><button type="submit" id="subBlk5">提交</button></form></div>';
      window.__blk5SentImgs = [];
      window.__blk5Sub = [];
      document.getElementById("subBlk5").onclick = (e) => {
        e.preventDefault();
        window.__blk5Sub.push(document.querySelector('input[name="answerEditor51"]').value);
      };
      GM.xmlHttpRequest = (o) => {
        const body = JSON.parse(o.data);
        window.__blk5SentImgs = body.messages[1].content.filter((x) => x.type === "image_url").map((x) => x.image_url.url);
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", blanks: ["右移"], uncertain: false }) } }],
              }),
            }),
          15,
        );
        return { abort() {} };
      };
    }, { uJpg: urlJpgStar4, uPng: urlPng24 });
    await p.waitForTimeout(150);
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#visionEnabled").check();
    await p.waitForTimeout(80);
    await p.locator("#key").fill("sk-blank-cdn-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("已点击提交");
    assert.equal(await ev(() => window.__blk5SentImgs.length), 2, "both image/jpg 301->star4 and 24-hex PNG must be read via anonymous CORS");
    assert.deepEqual(await ev(() => window.__blk5Sub), ["右移"]);

    // 1f. Chaoxing 2.4 collapsed multi-blank UI (.InpDIV visible + .textDIV display:none UEditor iframe)
    const collapsedWorkHtml =
      "<!doctype html><html><head><meta charset=utf-8></head><body>" +
      '<div class="ans-job" id="blk6q"><form class="chapter-practice" data-total="1">' +
      '<div class="TiMu newTiMu"><div class="Zy_TItle"><span class="newZy_TItle">【填空题】</span><p>系统 r(t)=e(2t) 为____(填线性或非线性)系统、____(填时变或时不变)系统、____(填因果或非因果)系统。</p></div>' +
      [1, 2, 3]
        .map(
          (n) =>
            `<div class="blankItemDiv"><span class="font14 tiankong">第${n}空：</span>` +
            `<div class="blankItemInp"><div id="inpDiv60${n}" class="InpDIV" style="display:block;width:300px;height:32px"></div>` +
            `<div class="textDIV" style="display:none"><iframe id="ueditor_c${n}" src="about:blank"></iframe>` +
            `<textarea id="answerEditor60${n}" name="answerEditor60${n}" style="display:none"></textarea></div></div></div>`,
        )
        .join("") +
      '<input type="hidden" name="tiankongsize60" value="3"></div>' +
      '<button type="submit" id="subBlk6">提交</button></form></div>' +
      "<script>" +
      "window.UE = { instants: {} };" +
      "[1,2,3].forEach(function(n){" +
      "  var fr = document.getElementById('ueditor_c' + n);" +
      "  var ta = document.getElementById('answerEditor60' + n);" +
      "  var inp = document.getElementById('inpDiv60' + n);" +
      "  fr.contentDocument.body.contentEditable = 'true';" +
      "  fr.contentDocument.body.className = 'view';" +
      "  var listeners = {};" +
      "  var inst = {" +
      "    key: 'answerEditor60' + n," +
      "    textarea: ta," +
      "    addListener: function(ev, fn){ (listeners[ev] = listeners[ev] || []).push(fn); }," +
      "    fireEvent: function(ev){ (listeners[ev] || []).forEach(function(fn){ fn(); }); }," +
      "    getContent: function(){ return fr.contentDocument.body.innerHTML; }," +
      "    setContent: function(h){ fr.contentDocument.body.innerHTML = h; }," +
      "    sync: function(){ ta.value = fr.contentDocument.body.innerHTML; }" +
      "  };" +
      "  inst.addListener('contentChange', function(){ inp.innerHTML = inst.getContent(); });" +
      "  window.UE.instants['ueditorInstant' + (n - 1)] = inst;" +
      "});" +
      "window.__blk6Submitted = [];" +
      "document.getElementById('subBlk6').onclick = function(e){" +
      "  e.preventDefault();" +
      "  window.__blk6Submitted = [1,2,3].map(function(n){ return document.getElementById('answerEditor60' + n).value; });" +
      "};" +
      "</script></body></html>";
    await p?.context().close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (u.includes("/mooc-ans/work/doHomeWorkNew"))
        return r.fulfill({ contentType: "text/html", body: collapsedWorkHtml });
      if (u.startsWith(origin)) return r.fulfill({ contentType: "text/html", body: html });
      return r.abort();
    });
    await p.goto(origin + "?quiz&cpi=blk6&clazzid=class1");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML = '<iframe id="workFrame6" src="/mooc-ans/work/doHomeWorkNew?workId=blk6" style="width:760px;height:680px;border:0"></iframe>';
      GM.xmlHttpRequest = (o) => {
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ id: "q1", blanks: ["线性", "时变", "非因果"], uncertain: false }) } }],
              }),
            }),
          15,
        );
        return { abort() {} };
      };
    });
    await p.waitForTimeout(250);
    await inject();
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-blank-collapsed-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("go");
    await wait("已点击提交");
    const blk6Res = await ev(() => {
      const w = document.getElementById("workFrame6").contentWindow;
      return {
        submitted: w.__blk6Submitted,
        previews: [1, 2, 3].map((n) => w.document.getElementById("inpDiv60" + n).innerText.trim()),
      };
    });
    assert.deepEqual(blk6Res.submitted, ["<p>线性</p>", "<p>时变</p>", "<p>非因果</p>"]);
    assert.deepEqual(blk6Res.previews, ["线性", "时变", "非因果"], "collapsed .InpDIV preview must mirror UEditor content via contentChange");
  });

  await test("QuizSkip: 1. ignore off-page submit lock and skip failed/unsubmittable quizzes directly", async () => {
    // 1a. Stale submit lock from another chapter must NOT block current chapter tab switch, cancel button, or advance
    await open("delay=40");
    await ev(() => {
      sessionStorage.setItem(
        "lessonflow.pending",
        JSON.stringify(["c1", "other-chapter", "work-old"]),
      );
      area.innerHTML =
        '<div class="chapter-tabs">' +
        '<button role="tab" aria-selected="true" aria-controls="t1">无任务页</button>' +
        '<button role="tab" aria-selected="false" aria-controls="t2">视频页</button>' +
        '</div>' +
        '<div id="t1"><p>纯阅读提示</p></div>' +
        '<div id="t2" hidden>' + job("vOffLock") + "</div>";
      const btns = [...document.querySelectorAll('[role="tab"]')];
      btns.forEach((b) =>
        b.addEventListener("click", () => {
          btns.forEach((x) => {
            x.setAttribute("aria-selected", String(x === b));
            document.getElementById(x.getAttribute("aria-controls")).hidden = x !== b;
          });
        }),
      );
      bind(area.querySelector("video"));
    });
    await inject();
    assert.equal(await p.locator("#cancelled").isHidden(), true, "off-page lock must not show cancel-unlock button");
    await click("go");
    await wait("完成 ·", 10000);
    assert.deepEqual(await ev(() => trace), ["vOffLock", "donevOffLock", "next", "v3", "donev3"]);

    // 1b. After auto-submit, platform responds with "未达到及格线，请重做" -> clears lock & skips directly to next chapter
    await open("quiz&pending");
    await ev(() => {
      const btn = area.querySelector("button[type=submit]");
      btn.onclick = (e) => {
        e.preventDefault();
        record("submit-failed");
        setTimeout(() => {
          area
            .querySelector(".chapter-practice")
            .insertAdjacentHTML(
              "beforebegin",
              '<div class="work-fail-tip">章节测验未达到及格线，请重做</div>',
            );
        }, 120);
      };
    });
    await start("auto");
    await wait("完成 ·", 10000);
    assert.equal(await ev(() => sessionStorage.getItem("lessonflow.pending")), null, "failed quiz skip must clear its submit lock");
    assert.deepEqual(await ev(() => trace), ["submit-failed", "next", "v3", "donev3"]);

    // 1c. Quiz already showing "未达到及格线，请重做" skips immediately with 0 API calls
    await open("quiz");
    await ev(() => {
      area
        .querySelector(".chapter-practice")
        .insertAdjacentHTML(
          "beforebegin",
          '<div class="work-fail-tip">未达到及格线，请重做</div>',
        );
    });
    await start("auto");
    await wait("完成 ·", 10000);
    assert.equal(await ev(() => calls.length), 0, "already-failed quiz must skip without calling API");
    assert.deepEqual(await ev(() => trace), ["next", "v3", "donev3"]);

    // 1d. Unsubmittable quiz (disabled submit button in auto mode) skips directly with 0 API calls
    await open("quiz");
    await ev(() => {
      area.querySelector("button[type=submit]").disabled = true;
    });
    await start("auto");
    await wait("完成 ·", 10000);
    assert.equal(await ev(() => calls.length), 0, "unsubmittable quiz must skip without calling API");
    assert.deepEqual(await ev(() => trace), ["next", "v3", "donev3"]);

    // 1e. Real Chaoxing top #workpop "未达到及格线，请重做" modal after submit -> clicks #popok ("确定"), clears lock, jumps directly to next chapter
    await open("quiz&pending");
    await ev(() => {
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div id="workpop" style="display:none"><div class="popDiv wid440 Marking">' +
          '<div class="popHead" id="workpopFocus" role="alertdialog"><p>提示</p></div>' +
          '<p class="popWord" id="popcontent">未达到及格线，请重做</p>' +
          '<div class="popBottom">' +
          '<a href="javascript:;" id="popok" role="button" aria-label="确定">确定</a>' +
          '<a href="javascript:;" id="popno" role="button" aria-label="取消">取消</a>' +
          "</div></div></div>",
      );
      document.getElementById("popok").onclick = () => {
        record("popok");
        document.getElementById("workpop").style.display = "none";
      };
      area.querySelector("button[type=submit]").onclick = (e) => {
        e.preventDefault();
        record("submit-pop");
        setTimeout(() => {
          document.getElementById("workpop").style.display = "block";
        }, 120);
      };
    });
    await start("auto");
    await wait("完成 ·", 10000);
    assert.equal(await ev(() => sessionStorage.getItem("lessonflow.pending")), null, "workpop fail dialog must clear submit lock");
    assert.deepEqual(await ev(() => trace), ["submit-pop", "popok", "next", "v3", "donev3"]);
  });

  await test("GlobalDefaults: 1. editable global defaults, 4-pill quick toggles, cross-course persistence, user isolation & reset", async () => {
    const sharedStore = new Map();
    const openWithStore = async (query, beforeInject = null) => {
      await p?.context().close();
      p = await (await browser.newContext()).newPage();
      p.setDefaultTimeout(4500);
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("dialog", (d) => d.accept());
      await p.route("**/*", (r) =>
        r.request().url().startsWith(origin)
          ? r.fulfill({ contentType: "text/html", body: html })
          : r.abort(),
      );
      await p.goto(origin + "?" + query);
      await p.evaluate((entries) => {
        const map = new Map(entries);
        window.__gdMap = map;
        GM.getValue = async (k, d) => (map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : d);
        GM.setValue = async (k, v) => {
          map.set(k, JSON.parse(JSON.stringify(v)));
        };
        GM.deleteValue = async (k) => {
          map.delete(k);
        };
      }, [...sharedStore.entries()]);
      if (beforeInject) await beforeInject();
      await inject();
      await p.waitForTimeout(80);
    };
    const pullStore = async () => {
      const entries = await ev(() => [...window.__gdMap.entries()]);
      sharedStore.clear();
      for (const [k, v] of entries) sharedStore.set(k, v);
    };

    // 1a. Quick AI without key opens settings and stays OFF; after saving key, quick toggles light up and persist
    await openWithStore("quiz&cpi=gd1&clazzid=class1");
    assert.equal(await p.locator("#quickAi").getAttribute("data-on"), "false", "1a init quickAi");
    assert.equal(await p.locator("#quickVision").getAttribute("data-on"), "false", "1a init quickVision");
    assert.equal(await p.locator("#quickSpeed").getAttribute("data-on"), "false", "1a init quickSpeed");
    assert.equal(await p.locator("#quickAdvance").getAttribute("data-on"), "true", "1a init quickAdvance");
    await click("quickAi");
    await wait("请先在");
    assert.equal(await p.locator("#quickAi").getAttribute("data-on"), "false", "1a no-key quickAi");
    assert.equal(await p.locator("#settingsPanel").evaluate((el) => el.open), true, "1a settings opened");

    await p.locator("#key").fill("sk-global-default-111122223333");
    await click("saveKey");
    await wait("密钥已保存");
    await click("quickAi");
    await wait("全部课程默认 AI 自动答题");
    assert.equal(await p.locator("#quickAi").getAttribute("data-on"), "true", "1a quickAi on");
    assert.equal(await p.locator("#mode").inputValue(), "all", "1a mode all");

    await click("quickVision");
    await wait("全部课程默认图片题识别");
    assert.equal(await p.locator("#quickVision").getAttribute("data-on"), "true", "1a quickVision on");
    assert.equal(await p.locator("#visionEnabled").isChecked(), true, "1a visionEnabled");
    assert.equal(await p.locator("#visionGlobal").isChecked(), true, "1a visionGlobal");

    await p.locator("#targetRate").selectOption("1.5");
    await click("quickSpeed");
    assert.equal(await p.locator("#quickSpeed").getAttribute("data-on"), "true", "1a quickSpeed on");
    assert.match(await p.locator("#quickSpeed").textContent(), /1\.5×/);

    await p.locator("#limit").fill("180");
    await p.locator("#limit").dispatchEvent("change");
    await p.waitForTimeout(100);
    await pullStore();

    // 1b. Open a BRAND-NEW course (c2 / class9) as SAME user (gd1): all editable global defaults persist & work!
    await openWithStore("quiz&cpi=gd1&clazzid=class9", async () => {
      await ev(() => {
        document.querySelector("#courseId").value = "c2";
        document.querySelector("[data-chapter-id=b]").remove();
      });
    });
    assert.equal(await p.locator("#quickAi").getAttribute("data-on"), "true", "1b quickAi persisted");
    assert.equal(await p.locator("#mode").inputValue(), "all", "1b mode all");
    assert.equal(await p.locator("#quickVision").getAttribute("data-on"), "true", "1b quickVision persisted");
    assert.equal(await p.locator("#visionEnabled").isChecked(), true, "1b visionEnabled persisted");
    assert.equal(await p.locator("#visionGlobal").isChecked(), true, "1b visionGlobal persisted");
    assert.equal(await p.locator("#quickSpeed").getAttribute("data-on"), "true", "1b quickSpeed persisted");
    assert.equal(await p.locator("#autoSpeed").isChecked(), true, "1b autoSpeed persisted");
    assert.equal(await p.locator("#targetRate").inputValue(), "1.5", "1b targetRate persisted");
    assert.equal(await p.locator("#limit").inputValue(), "180", "1b limit persisted");
    await click("go");
    await wait("完成 ·", 10000);
    assert.ok(await ev(() => trace.includes("submit")), "global default auto-submit must work on brand-new course c2");

    // 1c. Different user (gd2) on c2 must NOT inherit gd1's AI auto-submit or vision grants
    await openWithStore("quiz&cpi=gd2&clazzid=class9", async () => {
      await ev(() => {
        document.querySelector("#courseId").value = "c2";
      });
    });
    assert.equal(await p.locator("#quickAi").getAttribute("data-on"), "false");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(await p.locator("#quickVision").getAttribute("data-on"), "false");
    assert.equal(await p.locator("#visionEnabled").isChecked(), false);

    // 1d. User can freely toggle off and resetDefaults restores defaults WITHOUT deleting saved key
    await openWithStore("quiz&cpi=gd1&clazzid=class9", async () => {
      await ev(() => {
        document.querySelector("#courseId").value = "c2";
      });
    });
    await p.locator("summary").first().click();
    await click("resetDefaults");
    await wait("已恢复默认设置");
    assert.equal(await p.locator("#quickAi").getAttribute("data-on"), "false");
    assert.equal(await p.locator("#quickVision").getAttribute("data-on"), "false");
    assert.equal(await p.locator("#quickSpeed").getAttribute("data-on"), "false");
    assert.equal(await p.locator("#mode").inputValue(), "manual");
    assert.equal(await p.locator("#limit").inputValue(), "30");
    assert.match(await p.locator("#kmMasked").textContent(), /sk-/, "resetDefaults must preserve saved API key");
  });

  await test("RetryPage: 1. retry button clears page lock/state, preserves key & prefs, force-overwrites all question types, retries failed quiz & fixes #cancelled outer-card check", async () => {
    // 1a. Stuck on page-scoped pending submit lock -> cancel confirm keeps lock -> accept confirm clears lock, re-answers & submits, preserves saved key & prefs
    await open("quiz&cpi=rp1&clazzid=class1");
    await ev(() => {
      const map = new Map();
      GM.getValue = async (k, d) =>
        map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : d;
      GM.setValue = async (k, v) => {
        map.set(k, JSON.parse(JSON.stringify(v)));
      };
      GM.deleteValue = async (k) => {
        map.delete(k);
      };
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-retry-persist-111122223333");
    await click("saveKey");
    await wait("密钥已保存");
    await click("quickAi");
    await wait("全部课程默认 AI 自动答题");
    await p.locator("#limit").fill("120");
    await p.locator("#limit").dispatchEvent("change");
    await p.waitForTimeout(80);
    await ev(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      sessionStorage.setItem(
        "lessonflow.pending",
        JSON.stringify(["c1", "a", "practice"]),
      );
      sessionStorage.setItem(
        "lessonflow.run",
        JSON.stringify({
          course: "c1",
          chapter: "a",
          runId: "old-run",
          phase: "submitted",
          updated: Date.now() - 40000,
        }),
      );
    });
    // First dismiss confirm: lock must remain untouched
    p.removeAllListeners("dialog");
    let dialogMsgs = [];
    p.on("dialog", async (d) => {
      dialogMsgs.push(d.message());
      await d.dismiss();
    });
    await click("retryPage");
    await p.waitForTimeout(120);
    assert.equal(dialogMsgs.length, 1, "1a pending lock must ask confirmation");
    assert.match(dialogMsgs[0], /待确认的提交记录/);
    assert.notEqual(
      await ev(() => sessionStorage.getItem("lessonflow.pending")),
      null,
      "1a dismissing confirm must keep submit lock",
    );

    // Now accept confirm: clears lock, re-answers and submits, preserves key & preferences
    p.removeAllListeners("dialog");
    p.on("dialog", (d) => d.accept());
    await click("retryPage");
    await wait("完成 ·", 10000);
    assert.ok(await ev(() => trace.includes("submit")), "1a retry must re-answer and submit");
    assert.equal(await p.locator("#mode").inputValue(), "all", "1a mode must remain preserved");
    assert.equal(await p.locator("#limit").inputValue(), "120", "1a limit must remain preserved");
    assert.match(await p.locator("#kmMasked").textContent(), /sk-/, "1a saved key must remain preserved");

    // 1b. Pre-filled page (single + multiple + blank + short) -> #retryPage (no lock, no confirm) -> force-overwrites ALL 4 answers
    await open("quiz&cpi=rp2&clazzid=class1");
    let confirmFired1b = false;
    p.removeAllListeners("dialog");
    p.on("dialog", async (d) => {
      confirmFired1b = true;
      await d.accept();
    });
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.innerHTML =
        '<div class="ans-job" id="rp2q"><form class="chapter-practice" data-total="4">' +
        '<div class="TiMu"><h3>1【单选题】单选覆盖</h3>' +
        '<label><input type="radio" name="r1" value="A" checked>旧A</label>' +
        '<label><input type="radio" name="r1" value="B">新B</label></div>' +
        '<div class="TiMu"><h3>2【多选题】多选覆盖</h3>' +
        '<label><input type="checkbox" name="m1" value="A" checked>旧A</label>' +
        '<label><input type="checkbox" name="m1" value="B" checked>留B</label>' +
        '<label><input type="checkbox" name="m1" value="C">新C</label></div>' +
        '<div class="TiMu newTiMu"><div class="Zy_TItle">3【填空题】填空覆盖</div>' +
        '<div class="blankItemDiv"><span class="tiankong">第1空：</span><input type="text" name="answerEditor91" value="旧填空"></div>' +
        '<input type="hidden" name="tiankongsize9" value="1"></div>' +
        '<div class="TiMu"><h3>4【简答题】简答覆盖</h3>' +
        '<div class="short-editor" contenteditable="true" id="shortEd"><p>旧简答</p></div></div>' +
        '<button type="submit" id="subRp2">提交</button></form></div>';
      window.__rp2Result = null;
      document.getElementById("subRp2").onclick = (e) => {
        e.preventDefault();
        window.__rp2Result = {
          single: [...document.querySelectorAll('input[name="r1"]')].map((x) => x.checked),
          multi: [...document.querySelectorAll('input[name="m1"]')].map((x) => x.checked),
          blank: document.querySelector('input[name="answerEditor91"]').value,
          short: document.getElementById("shortEd").innerText.trim(),
        };
        document.getElementById("rp2q").classList.add("ans-job-finished");
      };
      let call = 0;
      GM.xmlHttpRequest = (o) => {
        const body = JSON.parse(o.data);
        const prompt = typeof body.messages[1].content === "string" ? body.messages[1].content : "";
        let ans;
        if (prompt.includes("单选覆盖")) ans = { id: "q1", selected: ["o2"], uncertain: false };
        else if (prompt.includes("多选覆盖")) ans = { id: "q2", selected: ["o2", "o3"], uncertain: false };
        else if (prompt.includes("填空覆盖")) ans = { id: "q3", blanks: ["新填空"], uncertain: false };
        else ans = { id: "q4", answer: "新简答", uncertain: false };
        call++;
        setTimeout(
          () =>
            o.onload({
              status: 200,
              responseText: JSON.stringify({
                choices: [{ finish_reason: "stop", message: { content: JSON.stringify(ans) } }],
              }),
            }),
          10,
        );
        return { abort() {} };
      };
      window.__rp2Calls = () => call;
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-retry-overwrite-111122223333");
    await p.locator("#mode").selectOption("auto");
    confirmFired1b = false;
    await click("retryPage");
    await wait("完成 ·", 10000);
    assert.equal(confirmFired1b, false, "1b without pending lock must not prompt confirm");
    assert.equal(await ev(() => window.__rp2Calls()), 4, "1b all 4 questions must be re-queried");
    assert.deepEqual(await ev(() => window.__rp2Result), {
      single: [false, true],
      multi: [false, true, true],
      blank: "新填空",
      short: "新简答",
    });

    // 1c. Retry is strictly one-shot: normal #go on a pre-filled conflicting choice still refuses
    await open("quiz&cpi=rp3&clazzid=class1");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.querySelector('input[name="q1"]')?.click();
      window.answer = { selected: ["o2"], uncertain: false };
    });
    await start("auto");
    await wait("存在冲突", 6000);

    // 1d. #cancelled unlocks when 待完成 is on outer card (outside t.paper), and refuses if t.done is true
    await p?.context().close();
    p = await (await browser.newContext()).newPage();
    p.setDefaultTimeout(4500);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    await p.route("**/*", (r) =>
      r.request().url().startsWith(origin)
        ? r.fulfill({ contentType: "text/html", body: html })
        : r.abort(),
    );
    await p.goto(origin + "?quiz&cpi=rp4&clazzid=class1");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      const job = area.querySelector(".ans-job");
      const outer = document.createElement("div");
      outer.textContent = "待完成";
      job.prepend(outer);
      sessionStorage.setItem(
        "lessonflow.pending",
        JSON.stringify(["c1", "a", "practice"]),
      );
    });
    await inject();
    assert.equal(await p.locator("#cancelled").isVisible(), true, "1d #cancelled must be visible on pending lock");
    await click("cancelled");
    await wait("已解除本卷提交锁", 5000);
    assert.equal(await ev(() => sessionStorage.getItem("lessonflow.pending")), null, "1d outer-card 待完成 must unlock");

    // 1d-neg: if task is already done, #cancelled must refuse
    await p.evaluate(() => {
      area.querySelector(".ans-job").classList.add("ans-job-finished");
      sessionStorage.setItem("lessonflow.pending", JSON.stringify(["c1", "a", "practice"]));
    });
    await click("go");
    await wait("完成 ·", 5000).catch(() => {});
    await p.evaluate(() => {
      sessionStorage.setItem("lessonflow.pending", JSON.stringify(["c1", "a", "practice"]));
    });
    await p.reload();
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.querySelector(".ans-job").classList.add("ans-job-finished");
      sessionStorage.setItem("lessonflow.pending", JSON.stringify(["c1", "a", "practice"]));
    });
    await inject();
    assert.equal(await p.locator("#cancelled").isVisible(), true, "1d-neg #cancelled visible with pending lock");
    await click("cancelled");
    await wait("未确认原答卷待完成", 5000);
    assert.notEqual(await ev(() => sessionStorage.getItem("lessonflow.pending")), null, "1d done task must not unlock");

    // 1e. Clicking #retryPage on a quiz showing 未达到及格线，请重做 (with valid submit button) retries instead of skipping
    await open("quiz&cpi=rp5&clazzid=class1");
    await p.evaluate(() => {
      document.querySelector("[data-chapter-id=b]").remove();
      area.insertAdjacentHTML("afterbegin", '<div class="work-status">未达到及格线，请重做</div>');
      area.querySelector('input[name="q1"]')?.click();
    });
    await p.locator("summary").first().click();
    await p.locator("#key").fill("sk-retry-failed-111122223333");
    await p.locator("#mode").selectOption("auto");
    await click("retryPage");
    await wait("完成 ·", 10000);
    assert.ok(await ev(() => trace.includes("submit")), "1e retryPage must retry failed quiz instead of skipping");
  });
} finally {
  await browser.close();
}
