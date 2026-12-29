"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http");
const { createHash } = require("node:crypto");
const { once } = require("node:events"),
  { setTimeout: wait } = require("node:timers/promises");
const WS = require("../App/node_modules/ws");
const base = path.join(__dirname, "../build");
fs.mkdirSync(base, { recursive: true });
const dir = fs.mkdtempSync(path.join(base, "router-"));
Object.assign(process.env, { HOME: dir, USERPROFILE: dir, APPDATA: dir, RELAY_DATA: dir });
const s = require("../App/Storage.cjs"),
  rules = require("../App/Policy.cjs"),
  usage = require("../App/Usage.cjs");
const choose = require("../App/Select.cjs"),
  { startRouter } = require("../App/Router.cjs");
const binding = require("../App/Binding.cjs"),
  conn = require("../App/Connection.cjs");
const { target, outgoing, messageUsage } = require("../App/Transport.cjs");
const now = Date.now(),
  list = [0, 1, 2].map((i) => ({ ref: s.newRef(), sealed: "fixture", enabled: true }));
const headers = { authorization: "Bearer test-desktop" };
const pathOf = (i) => "Bearer test-access-" + i;
const signal = () => AbortSignal.timeout(8000);
function cache(left = 90, week = 75, time = Date.now()) {
  const w = (r, n) => ({
    usedPercent: 100 - r,
    resetAtMs: now + n * 60000,
    windowMinutes: n,
    usageObservedAt: time,
  });
  return { status: 200, updatedAt: time, primary: w(left, 300), secondary: w(week, 10080), planType: "team" };
}
function prepare(values, pin = null, exclude = []) {
  s.write(s.rosterFile, { version: 1, accounts: list, pinnedAccountIndex: pin });
  s.write(s.rulesFile, {
    version: 1,
    accounts: Object.fromEntries(
      list.map(({ ref }, i) => {
        const rule = rules.rule(ref);
        rule.priority = i + 1;
        rule.tags = ["switcher-rank-" + (i + 1), "switcher-slot-" + (i + 1)];
        if (exclude.includes(i)) {
          rule.paused = true;
          rule.tags.push("switcher-excluded");
        }
        return [ref, rule];
      }),
    ),
  });
  s.write(s.quotaFile, { byRef: Object.fromEntries(list.map(({ ref }, i) => [ref, values[i]])) });
}
const authorize = async (ref) => {
  const i = list.findIndex((x) => x.ref === ref);
  return { access: "test-access-" + i, workspace: "test-account-" + i };
};
const handler = (options) => choose.next({ ...options, refresh: async () => {}, authorize });
let router,
  url,
  upstream,
  hub,
  calls = [],
  mode = "echo",
  sockets = [];
async function send(raw = "/responses", opts = {}) {
  return fetch(url + raw, {
    method: "POST",
    headers,
    body: '{"input":"synthetic"}',
    signal: signal(),
    ...opts,
  });
}
test.before(async () => {
  s.write(path.join(dir, "GUI/preferences.json"), { PreferReset: true });
  s.write(path.join(dir, ".codex/auth.json"), { tokens: { access_token: "test-desktop" } });
  upstream = http.createServer(async (req, res) => {
    if (mode === "rejectSize") {
      req.resume();
      calls.push({ account: req.headers.authorization });
      res.writeHead(413, { "content-type": "application/json" });
      return res.end('{"error":{"message":"upstream size policy"}}');
    }
    if (mode === "largeRetry") {
      const hash = createHash("sha256");
      for await (const c of req) hash.update(c);
      calls.push({
        account: req.headers.authorization,
        length: Number(req.headers["content-length"]),
        hash: hash.digest("hex"),
      });
      return res.writeHead(calls.length === 1 ? 429 : 200).end("{}");
    }
    let body = "";
    for await (const c of req) body += c;
    const account = req.headers.authorization;
    calls.push({ account, headers: req.headers, body, url: req.url });
    if (mode === "limit" && account === pathOf(0))
      return res.writeHead(429, { "retry-after": "15" }).end("{}");
    if (mode === "timeout") return res.destroy();
    if (mode === "redirect") return res.writeHead(302, { location: "http://127.0.0.1:1" }).end();
    if (mode === "stream") {
      res.writeHead(200, { "content-type": "text/event-stream", "set-cookie": "private" });
      res.write(
        "data: " +
          JSON.stringify({
            type: "codex.rate_limits",
            rate_limits: { primary: { used_percent: 95, reset_at: (now + 600000) / 1000 } },
          }).slice(0, 16),
      );
      await wait(8);
      res.end(
        JSON.stringify({
          type: "codex.rate_limits",
          rate_limits: { primary: { used_percent: 95, reset_at: (now + 600000) / 1000 } },
        }).slice(16) + "\n\ndata: [DONE]\n\n",
      );
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "x-request-id": "abc" });
    res.end(JSON.stringify({ id: req.headers["chatgpt-account-id"] }));
  });
  hub = new WS.WebSocketServer({ server: upstream });
  hub.on("connection", (ws, req) => {
    const key = req.headers.authorization;
    sockets.push(key);
    ws.on("error", () => {});
    ws.on("message", (data, binary) => {
      if (binary) return ws.send(data);
      if (mode === "largeWs") {
        calls.push({ size: data.length, hash: createHash("sha256").update(data).digest("hex") });
        ws.send('{"type":"response.created"}');
        return ws.send('{"type":"response.completed"}');
      }
      const msg = JSON.parse(data);
      calls.push({ account: key, body: msg });
      if (msg.testHold) return ws.send(JSON.stringify({ type: "response.created" }));
      if (msg.quota != null)
        ws.send(
          JSON.stringify({
            type: "codex.rate_limits",
            rate_limits: {
              primary: { used_percent: msg.quota, reset_at: (now + 100000) / 1000 },
            },
          }),
        );
      ws.send(JSON.stringify({ type: "response.completed", account: key }));
    });
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const state = binding.create(0);
  router = await startRouter({
    port: 0,
    secret: state.secret,
    upstream: "http://127.0.0.1:" + upstream.address().port,
    choose: handler,
    publish: (v) => s.write(s.statusFile, v),
  });
  state.port = router.port;
  s.write(s.bindingFile, state);
  fs.writeFileSync(binding.config, binding.block(state.port));
  url = binding.base(router.port);
});
test.after(() => {
  router?.stop(true);
  for (const sock of hub.clients) sock.terminate();
  hub.close();
  upstream.closeAllConnections();
  upstream.close();
});
test.beforeEach(() => {
  calls = [];
  mode = "echo";
  sockets = [];
  prepare([cache(), cache(), cache()]);
});
test("loopback health is verified, invalid capabilities and external targets are refused", async () => {
  assert.equal(await conn.route(), "Connected");
  assert.equal(await conn.health({ ...s.read(s.bindingFile), secret: "0".repeat(64) }), false);
  for (const opts of [
    { headers: {} },
    { headers: { authorization: "Bearer mystery" } },
    { headers: { ...headers, origin: "https://unknown.invalid" } },
  ])
    assert([401, 403].includes((await send("/responses", opts)).status));
  assert.equal((await send("/other")).status, 404);
  for (const bad of [
    "//host/responses",
    "/responses/../models",
    "/%2e%2e/models",
    "/responses?token=value",
    "http://host/responses",
    "/responses#x",
  ])
    assert(!target("POST", bad));
  assert.equal(calls.length, 0);
});
test("only the selected workspace reaches the fixed upstream and metadata calls don't change selection", async () => {
  const before = router.status.requests;
  let response = await send("/models?client_version=test", { method: "GET", body: undefined });
  assert.equal(response.status, 200);
  assert.equal(router.status.requests, before);
  response = await send("/v1/responses", {
    headers: {
      ...headers,
      cookie: "local",
      "x-codex-test": "ok",
      "chatgpt-account-id": "wrong",
      "x-api-key": "private",
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: "test-account-0" });
  const req = calls.at(-1);
  assert.equal(req.headers.cookie, undefined);
  assert.equal(req.headers["x-api-key"], undefined);
  assert.equal(req.headers["x-codex-test"], "ok");
  assert.equal(req.url, "/responses");
  assert.equal(req.account, pathOf(0));
  assert.equal(req.body, '{"input":"synthetic"}');
  assert.equal(response.headers.get("x-request-id"), "abc");
  assert.equal(router.status.requests, before + 1);
});
test("real HTTP traffic switches at exactly five percent in either window and never breaks a pin", async () => {
  for (const first of [cache(5), cache(20, 5), cache(0)]) {
    prepare([first, cache(60), cache(80)]);
    assert.equal((await (await send()).json()).id, "test-account-1");
    prepare([first, cache(60), cache(80)], 0);
    const count = calls.length;
    assert.equal((await send()).status, 429);
    assert.equal(calls.length, count);
  }
  prepare([cache(6), cache(20), cache(20)], null, [0, 1]);
  assert.equal((await (await send()).json()).id, "test-account-2");
});
test("a split SSE reading changes the next request, leaving the original stream intact", async () => {
  mode = "stream";
  const response = await send();
  assert.match(await response.text(), /\[DONE\]/);
  assert.equal(response.headers.get("set-cookie"), null);
  mode = "echo";
  assert.equal((await (await send()).json()).id, "test-account-1");
  assert.deepEqual(
    calls.map((c) => c.account),
    [pathOf(0), pathOf(1)],
  );
});
test("explicit rate rejection retries once on another eligible account, never replays an ambiguous failure", async () => {
  mode = "limit";
  assert.equal((await (await send()).json()).id, "test-account-1");
  assert.deepEqual(
    calls.map((c) => c.account),
    [pathOf(0), pathOf(1)],
  );
  assert.equal(s.read(s.quotaFile).byRef[list[0].ref].status, 429);
  mode = "timeout";
  assert.equal((await send()).status, 502);
  assert.equal(calls.length, 3);
  mode = "redirect";
  assert.equal((await send()).status, 502);
  assert.equal(calls.length, 4);
});
test("exhaustion waits for confirmed reset and keeps the recovered account when an earlier one resets", async () => {
  const depleted = cache(4);
  depleted.primary.resetAtMs = Date.now() + 200;
  prepare([depleted, depleted, depleted]);
  assert.equal((await send()).status, 429);
  assert.equal(calls.length, 0);
  await wait(225);
  assert.equal((await send()).status, 429);
  const refresh = s.read(s.quotaFile);
  refresh.byRef[list[1].ref] = cache(70);
  s.write(s.quotaFile, refresh);
  assert.equal((await (await send()).json()).id, "test-account-1");
  refresh.byRef[list[0].ref] = cache(95);
  s.write(s.quotaFile, refresh);
  assert.equal((await (await send()).json()).id, "test-account-1");
});
test(
  "a WebSocket moves at a quota event and requests full context before forwarding a cross-seat continuation",
  { timeout: 12000 },
  async () => {
    const ws = new WS(url.replace("http:", "ws:") + "/responses", { headers });
    ws.on("error", () => {});
    await once(ws, "open");
    const frames = [];
    ws.on("message", (v) => frames.push(JSON.parse(v)));
    async function read(type) {
      for (let n = 0; n < 170; n++) {
        const msg = frames.shift();
        if (msg?.type === type) return msg;
        await wait(20);
      }
      throw Error("Missing frame " + type);
    }
    try {
      ws.send(JSON.stringify({ type: "response.create", quota: 95 }));
      assert.equal((await read("response.completed")).account, pathOf(0));
      ws.send(JSON.stringify({ type: "response.create", previous_response_id: "prior" }));
      assert.equal((await read("error")).error.code, "previous_response_not_found");
      assert.equal(calls.length, 1);
      ws.send(JSON.stringify({ type: "response.create", input: ["full"] }));
      assert.equal((await read("response.completed")).account, pathOf(1));
      assert.deepEqual(sockets, [pathOf(0), pathOf(1)]);
      assert.deepEqual(calls[1].body.input, ["full"]);
      assert.equal(await conn.health(s.read(s.bindingFile), true), false);
    } finally {
      ws.close();
      await once(ws, "close");
    }
  },
);

test("per-workspace thresholds apply at equality in either window and can return to the default", async () => {
  const api = require("../App/GuiBridge.cjs"),
    threshold = require("../App/Threshold.cjs");
  const ref = list[0].ref;
  const apply = (value) => api.answer("seatThreshold", JSON.stringify({ ref, value }));
  for (const value of [0, -1, 1.5, 100, "50", undefined]) assert.ok((await apply(value)).error);
  await assert.rejects(() => threshold.setFor(s.newRef(), 50));
  for (const usage of [cache(50, 76), cache(76, 50), cache(51, 51)]) {
    prepare([usage, cache(70), cache(80)]);
    await apply(50);
    await threshold.set(10);
    const stored = rules.load().accounts;
    assert.equal(stored[ref].minRemainingPercent5h, 50);
    assert.equal(stored[ref].minRemainingPercent7d, 50);
    assert.equal(stored[list[1].ref].minRemainingPercent5h, 10);
    assert.ok((await send()).ok);
    assert.equal(calls.at(-1).account, pathOf(usage.primary.usedPercent === 49 ? 0 : 1));
    await apply(null);
    assert.equal(rules.load().accounts[ref].minRemainingPercent5h, 10);
    assert.equal(rules.load().accounts[ref].customThreshold, false);
  }
});
test("explicit matching threshold survives a default change and roster reorder", async () => {
  const t = require("../App/Threshold.cjs");
  await t.set(5);
  await t.setFor(list[1].ref, 5);
  s.write(s.rosterFile, { version: 1, accounts: [list[1], list[2], list[0]], pinnedAccountIndex: null });
  await t.set(28);
  assert.equal(rules.load().accounts[list[1].ref].minRemainingPercent7d, 5);
  assert.equal(rules.load().accounts[list[0].ref].minRemainingPercent7d, 28);
});

test("reset recovery waits for all individual limits and discards an old wait on threshold edits", () => {
  const { decide } = require("../App/ResetWatch.cjs");
  const row = {
    valid: true,
    ready: true,
    updated: now,
    short: 48,
    week: 80,
    shortReset: now - 1000,
    key: "a",
    floor5: 50,
    floor7: 50,
  };
  const other = { ...row, key: "b", short: 5, floor5: 5, floor7: 5 };
  const { wait } = decide(null, [row, other], 5, now);
  assert.ok(wait);
  assert.equal(decide(wait, [{ ...row, short: 99 }, other], 5, now).pick, "a");
  assert.equal(decide(wait, [{ ...row, floor5: 45 }, other], 5, now).pick, undefined);
  assert.equal(decide(null, [row, { ...other, short: 6 }], 5, now).wait, undefined);
});

test("WebSocket activity ends on completion and disconnect, including parallel turns", async () => {
  const peers = [];
  try {
    for (let i = 0; i < 2; i++) {
      const peer = new WS(url.replace("http:", "ws:") + "/responses", { headers });
      peers.push(peer);
      await once(peer, "open");
      peer.send(JSON.stringify({ type: "response.create", testHold: true }));
      await once(peer, "message");
      assert.equal(s.read(s.statusFile).activeRefs.length, i + 1);
    }
    assert.deepEqual(s.read(s.statusFile).activeRefs, [list[0].ref, list[0].ref]);
    // Drain both completion messages before waiting for the next response.created.
    const completed = peers.map((peer) => once(peer, "message"));
    for (const peer of hub.clients) peer.send(JSON.stringify({ type: "response.completed" }));
    for (const [msg] of await Promise.all(completed)) assert.equal(JSON.parse(msg).type, "response.completed");
    for (let i = 0; i < 60 && s.read(s.statusFile).activeRefs.length; i++) await wait(10);
    assert.deepEqual(s.read(s.statusFile).activeRefs, []);
    peers[0].send(JSON.stringify({ type: "response.create", testHold: true }));
    await once(peers[0], "message");
    assert.equal(s.read(s.statusFile).activeRefs.length, 1);
  } finally {
    for (const peer of peers) peer.terminate();
  }
  for (let i = 0; i < 60 && s.read(s.statusFile).activeRefs.length; i++) await wait(10);
  assert.deepEqual(s.read(s.statusFile).activeRefs, []);
});

function imageParts() {
  const chunk = Buffer.alloc(1024 * 1024, "A");
  return [
    Buffer.from(
      '{"type":"response.create","input":[{"type":"input_image","image_url":"data:image/png;base64,',
    ),
    ...Array(97).fill(chunk),
    Buffer.from('"}]}'),
  ];
}
test("chunked image histories over 96 MiB survive a pre-execution retry byte for byte", async () => {
  mode = "largeRetry";
  const parts = imageParts();
  const digest = createHash("sha256");
  for (const part of parts) digest.update(part);
  const hash = digest.digest("hex"),
    length = parts.reduce((n, p) => n + p.length, 0);
  const response = await send("/responses", {
    body: require("node:stream").Readable.from(parts),
    duplex: "half",
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200);
  await response.text();
  assert.deepEqual(
    calls,
    [0, 1].map((i) => ({ account: pathOf(i), length, hash })),
  );
});
test("image turns larger than the old WebSocket frame and queue limits are delivered intact", async () => {
  mode = "largeWs";
  const client = new WS(url.replace("http", "ws") + "/responses", { headers, perMessageDeflate: false });
  try {
    await once(client, "open");
    const body = Buffer.concat(imageParts());
    const hash = createHash("sha256").update(body).digest("hex");
    const completed = new Promise((resolve, reject) => {
      client.on("message", (data) => {
        if (JSON.parse(data).type === "response.completed") resolve();
      });
      client.on("close", () => reject(Error("Unexpected close")));
      client.on("error", reject);
    });
    client.send(body, { binary: false });
    await completed;
    assert.deepEqual(calls, [{ size: body.length, hash }]);
  } finally {
    client.terminate();
  }
});
test("a local 413 explains the combined limit before a too-large body is sent", async () => {
  const request = http.request(url + "/responses", {
    method: "POST",
    headers: { ...headers, "content-length": 512 * 1024 * 1024 + 1 },
    signal: signal(),
  });
  const reply = once(request, "response");
  request.flushHeaders();
  const [res] = await reply;
  let text = "";
  for await (const chunk of res) text += chunk;
  assert.equal(res.statusCode, 413);
  assert.match(JSON.parse(text).error.message, /512 MiB/);
  assert.equal(calls.length, 0);
  request.destroy();
});
test("an early upstream 413 is passed through without retrying or replacing the message", async () => {
  mode = "rejectSize";
  const res = await send("/responses", { body: Buffer.alloc(4 * 1024 * 1024) });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error.message, "upstream size policy");
  assert.equal(calls.length, 1);
});
