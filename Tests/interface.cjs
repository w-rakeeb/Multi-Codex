"use strict";
// Run with playwright-core and a local Chromium browser. The WebView bridge below is a fixture.
const { chromium } = require("playwright-core"),
  fs = require("fs"),
  http = require("http"),
  path = require("path"),
  assert = require("assert");
const dir = path.resolve(__dirname, "../Desktop/Web");
const server = http.createServer((req, res) => {
  const file = path.basename(req.url.split("?")[0]) || "index.html";
  let f = path.join(dir, file);
  if (!fs.existsSync(f)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader(
    "Content-Type",
    {
      ".js": "text/javascript",
      ".css": "text/css",
      ".woff2": "font/woff2",
      ".svg": "image/svg+xml",
      ".png": "image/png",
    }[path.extname(f)] || "text/html",
  );
  res.end(fs.readFileSync(f));
});
const now = Date.now(),
  hour = 3600000;
const data = {
  route: "Connected",
  threshold: 5,
  routed: 0,
  pin: -1,
  names: ["Northstar", "Studio Lab", "Personal", "Atlas Team", "Fieldwork"],
  rows: [
    [64, 81],
    [93, 72],
    [42, 68],
    [5, 19],
    [0, 48],
  ].map(([short, week], id) => ({
    id,
    short,
    week,
    plan: id === 2 ? "Plus" : "Business",
    rank: 1,
    ready: short > 0,
    valid: true,
    excluded: false,
    disabled: false,
    shortReset: now + hour * [2.42, 4.7, 3.34, 0.41, 1.13][id],
    weekReset: now + hour * (63 + id * 19),
    updated: now - 6000,
  })),
  report: "Last 24 hours",
  tasks: "No scheduled tasks",
  forecast: "Available now",
  history: [{ kind: "reset", t: now - 500000, msg: "Workspace #2 allowance increased." }],
  series: Array.from({ length: 360 }, (_, i) => [
    now - (359 - i) * 60000,
    0,
    [
      [
        0,
        i < 210
          ? Math.max(0, Math.floor(46 - i * 0.21 - 3 * Math.sin(i / 22)))
          : Math.floor(100 - (i - 210) * 0.23 - 2 * Math.sin((i - 210) / 10)),
        Math.round(97 - i * 0.045),
      ],
    ],
  ]),
};
data.rows.forEach((r, i) =>
  Object.assign(r, {
    position: i + 1,
    ref: "a".repeat(23) + i,
    shortAt: r.updated,
    weekAt: r.updated,
    floor5: 5,
    floor7: 5,
  }),
);
data.names = ["Northstar", "Studio Lab", "Personal", "Atlas Team", "Fieldwork"];
data.series = data.series.map(([t, r, pts], i) => [
  t,
  r,
  data.rows.map((a, j) => [
    j,
    j
      ? Math.min(100, a.short + Math.round((359 - i) * 0.14))
      : i < 100
        ? Math.max(0, Math.floor(48 - i * 0.44))
        : Math.round(100 - (i - 100) * 0.14 - 2 * Math.sin((i - 100) / 10)),
    Math.min(100, Math.round(a.week + (359 - i) * 0.047)),
  ]),
]);
data.series.at(-1)[2][0] = [0, 64, 81];
data.report =
  "Last 24 hours\n144 checks · 5 switches · 2 recoveries\n0 errors · 0 minutes offline\nTotals\n#1 23 / 18\n#2 15 / 6\n#3 49 / 20";
data.forecast = "Workspace #1 · 3h 26m of usage at this pace\nWorkspace #2 · Insufficient recent changes";
data.history.push({ kind: "switch", t: now - 230000, msg: "Switched to workspace #1." });

data.stats = {
  start: now - 86400000,
  end: now,
  observed: 685,
  offline: 3,
  empty: 12,
  switches: 5,
  failures: 1,
  recoveries: 2,
  usage: data.rows.map((r, i) => ({
    id: r.id,
    short: [36, 85, 26, 95, 100][i],
    week: [14, 10, 33, 8, 12][i],
  })),
};
data.capacity = data.rows.map((r, i) =>
  i === 0
    ? { id: r.id, state: "estimate", minutes: 164, shortRate: 21.5, weekRate: 1.2 }
    : i < 3
      ? { id: r.id, state: "measuring" }
      : { id: r.id, state: "waiting", due: r.shortReset },
);
data.history = [
  { kind: "recovery", t: now - 86400000, msg: "Router · Connected" },
  { kind: "limit", t: now - 8260000, msg: "Workspace #4 reached the threshold." },
  { kind: "switch", t: now - 8020000, msg: "Workspace #4 → #3" },
  { kind: "reset", t: now - 754000, msg: "Workspace #1 allowance increased." },
  { kind: "switch", t: now - 230000, msg: "Workspace #3 → #1" },
];

const meta = {
  type: "prefs",
  prefs: {
    Theme: "Presence",
    ShowTaskbar: true,
    ShowTray: true,
    Diagnostics: true,
    Names: {},
    Live: true,
    RefreshSeconds: 15,
    Motion: true,
    Overnight: true,
    Tray: true,
    Background: true,
    PreferReset: true,
    StartMinimized: true,
  },
  motion: true,
  version: "5.1.3",
  discord: false,
};
(async () => {
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const browser = await chromium.launch({
    ...(process.env.BROWSER_EXE ? { executablePath: process.env.BROWSER_EXE } : { channel: "msedge" }),
    headless: true,
  });
  try {
    let p = await browser.newPage({
      viewport: { width: 1220, height: 814 },
      deviceScaleFactor: +process.env.DPI || 1,
    });
    p.setDefaultTimeout(7000);
    const errors = [];
    p.on("pageerror", (e) => (errors.push(e.message), console.error(e.stack)));
    await p.addInitScript(
      ({ data, meta }) => {
        window.sent = [];
        window.fixture = data;
        window.metafixture = meta;
        window.chrome.webview = {
          addEventListener: (t, f) => (window.receiveQA = (x) => f({ data: x })),
          postMessage: (m) => {
            window.sent.push(m);
            if (m.op === "ready") {
              receiveQA(structuredClone(meta));
              receiveQA({ type: "data", data: structuredClone(data) });
              receiveQA({ type: "tick", left: 12, night: false });
            }
            if (
              [
                "order",
                "switch",
                "use",
                "useAuto",
                "resume",
                "automatic",
                "threshold",
                "seatThreshold",
              ].includes(m.op)
            ) {
              receiveQA({ type: "busy", action: m.op });
              const id = Number(String(m.val).split(":")[0]);
              if (m.op === "order")
                m.val.forEach((it, i) => {
                  Object.assign(data.rows[i], it);
                  if (it.excluded) data.rows[i].preferred = false;
                });
              if (m.op === "switch") data.pin = id;
              if (m.op === "automatic" || m.op === "useAuto") data.pin = -1;
              if (m.op === "threshold") data.threshold = m.val;
              if (m.op === "seatThreshold") {
                const row = data.rows.find((r) => r.ref === m.val.ref);
                row.customThreshold = m.val.value !== null;
                row.floor5 = row.floor7 = m.val.value ?? data.threshold;
              }
              if (["switch", "use", "useAuto", "resume"].includes(m.op))
                data.rows.forEach(
                  (r, i) => (r.preferred = (m.op === "useAuto" || m.op === "use") && i === id),
                );
              const copy = structuredClone(data);
              delete copy.series;
              receiveQA({ type: "data", data: { ...copy, partial: true } });
              receiveQA({ type: "done" });
            }
            if (m.op === "settings") {
              meta.prefs = m.val;
              receiveQA(structuredClone(meta));
            }
            if (m.op === "updates") receiveQA({ type: "update", version: "5.1.3", notes: "Release tested" });
          },
        };
      },
      { data, meta },
    );
    await p.goto("http://127.0.0.1:" + server.address().port);

    const click = (x) =>
      p
        .locator('[data-op="' + x + '"]')
        .first()
        .click();

    const order = () => p.locator(".account").evaluateAll((rows) => rows.map((row) => +row.dataset.id));
    const action = async (op) => p.evaluate((op) => window.sent.filter((m) => m.op === op).at(-1), op);
    const drag = async (from, to) => {
      const handle = await p.locator(".handle").nth(from).boundingBox();
      const dest = await p.locator(".handle").nth(to).boundingBox();
      const x = handle.x + 10;
      await p.mouse.move(x, handle.y + 14);
      await p.mouse.down();
      await p.mouse.move(x, dest.y + 14, { steps: 8 });
      await p.mouse.up();
      await p.waitForTimeout(300);
    };
    await p.waitForSelector(".account");
    assert.equal(await p.title(), "Multi Codex");
    async function checkLogo(scope, count, file = "codex.png") {
      const images = p.locator(scope + (file === "codex.png" ? " img.portrait" : " img.appLogo"));
      assert.equal(await images.count(), count, scope);
      const valid = await images.evaluateAll(async (nodes, name) => {
        await Promise.all(nodes.map((node) => node.decode()));
        return nodes.every(
          (node) =>
            node.getAttribute("src") === name &&
            node.naturalWidth === node.naturalHeight &&
            node.naturalWidth >= 64 &&
            node.alt === "" &&
            !node.draggable &&
            getComputedStyle(node).pointerEvents === "none",
        );
      }, file);
      assert(valid, scope + " loads the embedded " + file);
    }
    await checkLogo(".feature", 1);
    await checkLogo(".account", data.rows.length);
    // The picture shares the workspace button's hit target.
    const target = p.locator('.account[data-id="1"] .portrait');
    await target.evaluate(async (img) => {
      await document.fonts.ready;
      await Promise.all(
        img
          .closest("#page")
          .getAnimations()
          .map((a) => a.finished),
      );
    });
    const avatar = await target.boundingBox();
    assert(
      avatar && avatar.width > 0 && Math.abs(avatar.width - avatar.height) < 0.01,
      JSON.stringify(avatar),
    );
    assert(await target.evaluate((img) => img.offsetWidth === img.offsetHeight));
    await p.mouse.click(avatar.x + avatar.width / 2, avatar.y + avatar.height / 2);
    await p.locator("#detail").waitFor();
    assert.equal(await p.locator("#dialogTitle").innerText(), data.names[1]);
    await click("dismiss");
    assert.equal(await p.locator(".account .resetAt").count(), 10);
    const firstMeter = p.locator('.account[data-id="0"] .short');
    await p.evaluate(() => {
      const t = fixture.rows[0].shortReset;
      receiveQA({
        type: "resetClock",
        resetClock: { [t]: { time: "22.17", day: "Thu", date: "31.12.2026" } },
      });
      receiveQA({ type: "tick", left: 11, night: false });
    });
    assert.equal(await firstMeter.locator(".resetAt bdi").innerText(), "22.17");
    assert.equal(await firstMeter.locator(".resetLine").getAttribute("title"), "Thu, 31.12.2026 · 22.17");
    assert.equal(
      await firstMeter.locator("time").getAttribute("datetime"),
      new Date(data.rows[0].shortReset).toISOString(),
    );
    assert.match(await firstMeter.locator(".timeLeft").innerText(), /\d+h \d+m/);
    await p.evaluate(() => receiveQA({ type: "resetClock", resetClock: {} }));
    await p.evaluate(() => window.receiveQA({ type: "probe", active: true }));
    await drag(0, 3);

    assert.deepStrictEqual(await order(), [1, 2, 3, 0, 4]);
    assert.equal(await p.locator("#pop").isVisible(), false);
    assert.deepStrictEqual(
      (await action("order")).val.map((r) => r.rank),
      [4, 1, 2, 3, 5],
    );
    await p.locator(".handle").nth(3).focus();
    await p.keyboard.press("Alt+ArrowUp");
    await p.waitForTimeout(260);
    assert.deepStrictEqual(await order(), [1, 2, 0, 3, 4]);
    await p.keyboard.press("Alt+ArrowUp");
    await p.waitForTimeout(260);
    assert.deepStrictEqual(await order(), [1, 0, 2, 3, 4]);
    await click("move:0");
    await p.keyboard.press("Home");
    await p.keyboard.press("Enter");
    await p.waitForTimeout(260);
    assert.deepStrictEqual(await order(), [0, 1, 2, 3, 4]);
    await click("use:2");
    assert.equal((await action("use")).val, "2:" + "a".repeat(23) + "2");
    assert.equal(await p.locator(".master").getAttribute("aria-checked"), "true");
    assert.equal(await p.locator(".feature h1").innerText(), "Personal");
    await p.evaluate(() => {
      fixture.routed = 2;
      receiveQA({ type: "live", data: { live: true, ...structuredClone(fixture) } });
    });
    assert.equal(await p.locator(".feature > div > span").innerText(), "Current");
    await click("resume");
    await p.evaluate(() => window.receiveQA({ type: "probe", active: false }));
    await click("toggle:seat1");
    assert(await p.locator('[data-op="use:1"]').isDisabled());
    assert(await p.locator('[data-op="pin:1"]').isEnabled());
    await click("pin:1");
    assert.equal(await p.locator(".master").getAttribute("aria-checked"), "false");
    await click("useAuto:2");
    assert.equal((await action("useAuto")).val, "2:" + "a".repeat(23) + "2");
    await click("resume");
    await click("pin:1");
    await click("toggle:automatic");
    assert.equal(await p.locator(".master").getAttribute("aria-checked"), "true");
    assert.equal(await p.locator('[data-op="toggle:seat1"]').getAttribute("aria-checked"), "false");
    await click("threshold");
    await p.fill("#field", "0");
    await p.keyboard.press("Enter");
    assert(await p.locator("#dialog").isVisible());
    await p.fill("#field", "8");
    await p.keyboard.press("Enter");
    assert.equal((await action("threshold")).val, 8);
    const ref0 = "a".repeat(23) + "0";
    await click("seatThreshold:0");
    await p.fill("#field", "50");
    await p.keyboard.press("Enter");
    assert.deepEqual((await action("seatThreshold")).val, { ref: ref0, value: 50 });
    assert.equal(await p.locator('[data-op="seatThreshold:0"]').first().innerText(), "50%");
    await click("seatThreshold:0");
    await click("inherit:" + ref0);
    assert.deepEqual((await action("seatThreshold")).val, { ref: ref0, value: null });
    await click("scope");
    await click("scopeSet:Excluded");
    assert.deepStrictEqual(await order(), [1]);
    await click("scope");
    await click("scopeSet:All");
    await p.evaluate(() => {
      window.origPlot = document.querySelector(".plot canvas");
      window.origRow = document.querySelector(".account");
    });
    const samples = await p.evaluate(async () => {
      const timings = [];
      const snap = structuredClone(fixture);
      delete snap.series;
      delete snap.history;
      for (let i = 0; i < 50; i++) {
        snap.rows[2].short = 60 + (i % 30);
        snap.rows[2].shortAt = Date.now();
        const t = performance.now();
        receiveQA({ type: "live", data: { ...structuredClone(snap), live: true } });
        timings.push(performance.now() - t);
        if (i % 5 === 0) await new Promise(requestAnimationFrame);
      }
      return {
        times: timings.sort((a, b) => a - b),
        canvas: origPlot === document.querySelector(".plot canvas"),
        row: origRow === document.querySelector(".account"),
      };
    });
    assert(samples.canvas && samples.row);
    console.log("Live JS work, ms median/p95", samples.times[25], samples.times[47]);
    await click("span:1");
    await p.locator(".plot").focus();
    await p.waitForTimeout(200);
    await p.keyboard.press("End");
    assert(await p.locator(".tip").isVisible());
    await p.keyboard.press("Escape");
    assert(!(await p.locator(".tip").isVisible()));
    await click("nav:settings");
    await p.selectOption("#interval", "30");
    assert.equal((await action("settings")).val.RefreshSeconds, 30);
    await click("nav:appearance");
    assert.equal(await p.locator(".themeOption").count(), 2);
    const canvas = p.locator("html");
    await click("editColor");
    await p.fill("#field", "xyz");
    await click("saveColor");
    assert(await p.locator("#dialog").isVisible());
    await p.fill("#field", "181b20");
    await click("saveColor");
    assert.equal((await action("settings")).val.BackgroundHex, "#181B20");
    assert.equal(
      await canvas.evaluate((el) => getComputedStyle(el).getPropertyValue("--bg").trim()),
      "#181B20",
    );
    await click("editColor");
    await click("defaultColor");
    assert.equal((await action("settings")).val.BackgroundHex, "");
    assert.equal(await canvas.getAttribute("data-theme"), "Presence");
    for (const name of ["Paper", "Presence"]) {
      await click("theme:" + name);
      assert.equal(await canvas.getAttribute("data-theme"), name);
      assert.equal((await action("settings")).val.Theme, name);
      assert.equal(await p.locator('.themeOption[aria-pressed="true"]').count(), 1);
    }
    await click("toggle:Motion");
    await click("nav:home");
    assert.equal(await p.locator("html").getAttribute("data-motion"), "off");
    const withinFrame = async () => {
      const overflow = await p.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        const nodes = [
          ...document.querySelectorAll(
            "#bar, #nav button, .themeOption, .sampleWindow, .themes, .combined, .miniItem, .about, .routePanel, #tools, .toolbar, .chart, #foot, #warning, .cols .rowActions, .sequence, .preferences, .setting, .meter, .detailHead, .titleline, .upcoming, dialog, #pop",
          ),
        ];
        const out = nodes
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width && (r.left < -1 || r.right > innerWidth + 1);
          })
          .map((n) => n.dataset.op || n.id || n.className);
        if (document.querySelector("main").scrollWidth > innerWidth + 1) out.push("main");
        return out;
      });
      assert.deepStrictEqual(overflow, [], JSON.stringify({ size: p.viewportSize(), overflow }));
    };
    await p.evaluate(() => {
      const m = structuredClone(metafixture);
      m.prefs.Mini = true;
      receiveQA(m);
      const next = structuredClone(fixture);
      next.engine = { activeRefs: [next.rows[0].ref] };
      receiveQA({ type: "data", data: next });
    });
    for (const width of [302, 360, 415, 660]) {
      await p.setViewportSize({ width, height: 480 });
      await withinFrame();
      assert.equal(await p.locator(".miniItem").count(), 5);
      assert.match(await p.locator(".miniItem.used").first().innerText(), /In use/);
      assert.match(await p.locator(".combined .short").innerText(), /204% left/);
      assert.match(await p.locator(".combined .week").innerText(), /288% left/);
    }
    await p.evaluate(() => {
      const next = structuredClone(fixture);
      next.engine = { activeRefs: [] };
      next.routed = 0;
      next.rows[1].valid = false;
      receiveQA({ type: "data", data: next });
    });
    assert.match(await p.locator(".miniItem.used").first().innerText(), /Current · Idle/);
    assert.match(await p.locator(".combined .short").innerText(), /4\/5 reporting/);
    // Both views should tell the same story, including mixed thresholds.
    const showUsage = async (Mini, Theme, Motion = true) => {
      await p.evaluate(
        ({ Mini, Theme, Motion }) => {
          const m = structuredClone(metafixture);
          Object.assign(m.prefs, { Mini, Theme, Motion });
          receiveQA(m);
          const next = structuredClone(fixture);
          Object.assign(next, {
            pin: -1,
            routed: 0,
            threshold: 5,
            engine: { activeRefs: [next.rows[0].ref] },
          });
          next.rows.forEach((r, i) =>
            Object.assign(r, {
              short: [64, 100, 42, 5, 0][i],
              week: [81, 72, 25, 19, 48][i],
              floor5: 5,
              floor7: i === 2 ? 25 : 5,
              excluded: false,
              disabled: false,
              valid: true,
              ready: i !== 4,
              preferred: false,
              holding: false,
              position: i + 1,
            }),
          );
          receiveQA({ type: "data", data: next });
        },
        { Mini, Theme, Motion },
      );
    };
    const animation = (selector) =>
      p
        .locator(selector)
        .first()
        .evaluate((el) => getComputedStyle(el, "::after").animationName);
    await p.emulateMedia({ reducedMotion: "no-preference" });
    for (const theme of ["Presence", "Paper"]) {
      for (const mini of [false, true]) {
        await p.setViewportSize(mini ? { width: 402, height: 630 } : { width: 1210, height: 840 });
        await showUsage(mini, theme);
        const row = (i) => (mini ? ".miniItem" : ".account") + '[data-id="' + i + '"]';
        const label = (i) => row(i) + (mini ? " .miniName small" : " .tag");
        const meter = (i, key) => row(i) + (mini ? " .miniMeter." : " .meter.") + key;
        const fill = (i, key) => meter(i, key) + (mini ? " .totalTrack b" : " .track i");
        const low = await p.evaluate(() => {
          const probe = document.createElement("span");
          probe.style.color = "var(--low)";
          document.body.append(probe);
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        });
        for (const [i, key, text] of [
          [2, "week", "At threshold"],
          [3, "short", "At threshold"],
          [4, "short", "Limit reached"],
        ]) {
          assert.equal(await p.locator(label(i)).innerText(), text);
          assert.equal(await p.locator(label(i)).evaluate((el) => getComputedStyle(el).color), low);
          assert.equal(
            await p
              .locator(meter(i, key) + " > div:first-child > b")
              .evaluate((el) => getComputedStyle(el).color),
            low,
          );
          assert.equal(
            await p.locator(fill(i, key)).evaluate((el) => getComputedStyle(el).backgroundColor),
            low,
          );
          assert.equal(await animation(fill(i, key)), "none");
          assert.equal(await p.locator(row(i) + " .low").count(), 1);
        }
        assert.equal(await animation(fill(0, "short")), "usageSweep");
        assert.equal(await animation(fill(0, "week")), "usageSweep");
        assert.equal(await animation(fill(1, "short")), "reservePulse");
        assert.equal(await animation(fill(1, "week")), "none");
        assert.equal(await animation(".combined .short .activeFill"), "usageSweep");
        assert.equal(await animation(".combined .short .reserveFill"), "reservePulse");
        assert.equal(await p.locator(".combined .limitFill").count(), 3);
        await p.emulateMedia({ reducedMotion: "reduce" });
        assert.equal(await animation(fill(0, "short")), "none");
        assert.equal(await animation(fill(1, "short")), "none");
        await p.emulateMedia({ reducedMotion: "no-preference" });
        // A finished request loses its sweep. Excluded rows and the idle selection never pulse.
        await p.evaluate(() => {
          const next = structuredClone(fixture);
          Object.assign(next, { pin: -1, routed: 0, engine: { activeRefs: [] } });
          next.rows.forEach((r, i) =>
            Object.assign(r, {
              short: 100,
              week: 100,
              valid: true,
              preferred: false,
              holding: false,
              ready: true,
              excluded: i !== 0,
            }),
          );
          receiveQA({ type: "data", data: next });
        });
        assert.equal(await p.locator(label(0)).innerText(), "Current · Idle");
        assert.equal(await p.locator(".activeFill,.reserveFill").count(), 0);
        await showUsage(mini, theme, false);
        assert.equal(await animation(fill(0, "week")), "none");
        assert.equal(await animation(fill(1, "short")), "none");
      }
    }
    await p.evaluate(() => {
      receiveQA(structuredClone(metafixture));
      receiveQA({ type: "data", data: structuredClone(fixture) });
    });
    for (const [width, height] of [
      [360, 239],
      [360, 262],
      [375, 667],
      [405, 820],
      [480, 820],
      [521, 760],
      [635, 789],
      [636, 790],
      [740, 790],
      [741, 596],
      [780, 525],
      [1024, 768],
      [1220, 814],
      [1600, 930],
      [2544, 1376],
      [1064, 1856],
    ]) {
      await p.setViewportSize({ width, height });
      await withinFrame();
      if (height === 239)
        assert(
          await p.evaluate(
            () =>
              document.querySelector(".account").getBoundingClientRect().bottom <=
              document.querySelector("#foot").getBoundingClientRect().top,
          ),
        );
      if (width === 480 || width === 740 || width === 1220)
        assert(
          await p.evaluate(
            () =>
              document.querySelector("main").clientHeight >= document.querySelector("main").scrollHeight - 1,
          ),
        );
      if (width === 360 || width === 780) {
        assert(await p.locator(".chartAccess").isVisible());
        await p.locator(".chartAccess").click();
        assert(await p.locator("#detail .plot").isVisible());
        await withinFrame();
        await p.keyboard.press("Escape");
      }
    }
    await p.locator(".upcoming").first().waitFor();
    await checkLogo(".upcoming", 5);
    assert.equal(await p.locator(".upcoming").first().getAttribute("data-op"), "details:3");
    await p.evaluate(() => {
      const t = fixture.rows[3].shortReset;
      receiveQA({
        type: "resetClock",
        resetClock: { [t]: { time: "07.19", day: "Mon", date: "28.12.2026" } },
      });
    });
    assert.match(await p.locator(".upcoming time").first().innerText(), /07\.19/);
    await p.locator(".upcoming").first().click();
    assert.match(await p.locator("#detail").innerText(), /Mon, 28\.12\.2026 · 07\.19/);
    assert.equal(await p.locator("#dialogTitle").innerText(), "Atlas Team");
    await click("dismiss");
    await p.keyboard.press("Control+0");
    assert(await action("resetSize"));
    // Windows owns the caption and all resize targets. The client should never duplicate them.
    assert.equal(await p.locator('[data-op="min"],[data-op="max"],[data-op="close"]').count(), 0);
    assert.equal(await p.evaluate(() => getComputedStyle(document.body, "::after").content), "none");
    await p.setViewportSize({ width: 360, height: 538 });
    await click("ordering");
    await withinFrame();
    await p.keyboard.press("Escape");
    await click("nav:settings");
    await withinFrame();
    await click("nav:appearance");
    await withinFrame();
    await click("resetSize");
    await p.keyboard.press("Escape");
    assert(await p.locator(".master").isVisible());
    await click("nav:settings");
    await click("nav:routing");
    const smart = p.getByRole("switch", { name: "Smart 5-hour start" });
    assert.equal(await smart.getAttribute("aria-checked"), "false");
    await smart.click();
    assert.equal((await action("settings")).val.SmartStart, true);
    assert.equal(await smart.getAttribute("aria-checked"), "true");
    await smart.click();
    assert.equal((await action("settings")).val.SmartStart, false);
    await checkLogo(".sequence", data.rows.length);
    await click("shift:2:up");
    assert.deepStrictEqual(
      await p.locator(".sequence[data-id]").evaluateAll((els) => els.map((x) => +x.dataset.id)),
      [0, 2, 1, 3, 4],
    );
    await click("toggle:seat1");
    assert.equal(await p.locator('[data-op="toggle:seat1"]').getAttribute("aria-checked"), "true");
    await withinFrame();
    for (const k of ["night", "about", "connection", "updates"]) {
      await click("nav:" + k);
      if (k === "connection") {
        await p.getByText("Multi Codex router", { exact: true }).waitFor();
        assert(await p.locator('[data-op="refresh"]').isVisible());
        await click("signin");
        assert(await action("signin"));
        await p.evaluate(() => receiveQA({ type: "login", active: true }));
        await click("cancelLogin");
        assert(await action("cancelLogin"));
        await p.evaluate(() => receiveQA({ type: "login", active: false }));
        await click("direct");
        await p.getByText("Use direct mode?", { exact: true }).waitFor();
        await click("dismiss");
        assert.equal(await action("direct"), undefined);
        await click("checkConnection");
        assert(await action("checkConnection"));
        await p.evaluate(() => receiveQA({ type: "connectionResult", state: "Connected", startup: true }));
        assert.match(await p.locator(".probeResult").innerText(), /verified/);
        await p.evaluate(() =>
          receiveQA({ type: "login", active: false, success: true, savedRef: "a".repeat(23) + "0" }),
        );
        assert.match(await p.locator(".receipt").innerText(), /Workspace updated/);
        await click("dismissLogin");
      }
      await withinFrame();
    }
    await checkLogo(".productIdentity", 1, "app-icon.png");
    assert.equal(await p.locator(".productIdentity h3").innerText(), "Multi Codex " + meta.version);
    await click("updates");
    await p.getByText("You’re up to date").waitFor();
    await click("nav:reports");
    await withinFrame();
    await checkLogo(".totals", data.rows.length);
    assert.equal(await p.locator(".totals tbody tr").count(), 5);
    assert.equal(await p.locator(".dayStats dd").first().innerText(), "11h 25m");
    assert.match(await p.locator(".totals").innerText(), /2h 44m/);
    await click("details:1");
    await checkLogo("#dialog", 1);
    assert.equal(await p.locator("#dialogTitle").innerText(), "Studio Lab");
    await click("dismiss");
    await click("nav:activity");
    await click("filter:Switches");
    assert.equal(await p.locator(".log").count(), 2);
    assert(
      await p
        .locator(".records .log > span:last-child")
        .first()
        .evaluate((el) => el.clientWidth > 160 && el.clientHeight < 90),
    );
    assert.match(await p.locator(".log").first().innerText(), /Personal/);
    await click("filter:All");
    await withinFrame();
    await click("nav:home");
    await click("details:2");
    await click("reauth:2");
    assert.equal((await action("signin")).val, data.rows[2].ref);
    await click("details:2");
    await click("removeProfile:2");
    await click("dismiss");
    assert.equal(await action("forgetProfile"), undefined);
    await click("details:2");
    await click("rename:2");
    await p.fill("#field", " ");
    await p.keyboard.press("Enter");
    assert(await p.locator("#dialog").isVisible());
    assert.equal(await action("rename"), undefined);
    await p.keyboard.press("F5");
    assert(await p.locator("#field").isVisible());
    await p.keyboard.press("Escape");
    await p.evaluate(() => {
      const cached = structuredClone(fixture);
      cached.pin = 0;
      cached.names[0] = "A very long workspace for layout";
      cached.route = "Disconnected";
      cached.failed = true;
      cached.message = "Refresh failed. The last readings are shown.";
      receiveQA({ type: "tick", left: 600, night: true });
      receiveQA({ type: "data", data: cached });
    });
    await withinFrame();
    assert(await p.locator("#warning").isVisible());
    await p.evaluate(() => {
      const fresh = structuredClone(fixture);
      fresh.rows[0].updated = Date.now() + 1;
      receiveQA({ type: "live", data: { ...fresh, live: true, failed: false } });
    });
    assert(await p.locator("#warning").isHidden());
    assert((await p.locator("#foot").innerText()).includes("Live"));
    await withinFrame();
    await p.evaluate(() => {
      const copy = structuredClone(fixture);
      copy.rows[0].shortReset = 0;
      copy.rows[0].weekReset = Date.now() - 1000;
      receiveQA({ type: "data", data: copy });
      receiveQA({ type: "tick", left: 1, night: false });
    });
    assert.equal(await firstMeter.locator(".resetUnavailable").innerText(), "Reset unknown");
    assert.equal(
      await p.locator('.account[data-id="0"] .week .resetUnavailable').innerText(),
      "Awaiting reset",
    );
    assert.equal(await p.locator('.account[data-id="0"] time').count(), 0);
    await p.evaluate(() => {
      receiveQA({ type: "data", data: { ...structuredClone(fixture), rows: [], series: [], history: [] } });
    });
    assert(await p.locator(".empty").isVisible());
    assert.deepStrictEqual(errors, []);
    console.log("PASS");
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  server.close();
  process.exitCode = 1;
});
