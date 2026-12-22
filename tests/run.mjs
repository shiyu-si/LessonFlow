import { webkit } from "playwright";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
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
  await test("Queue: CrossTab A(quiz) B(2 videos) C(audio+2 PDFs) learn first then A once then advance", async () => {
    await crossTabABC({ startTab: 0 });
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
            "【填空题】请填写答案";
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
} finally {
  await browser.close();
}
