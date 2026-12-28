"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs");
const { EventEmitter } = require("node:events"),
  { PassThrough, Writable } = require("node:stream");
const { setTimeout: wait } = require("node:timers/promises");
const base = path.join(__dirname, "../build");
fs.mkdirSync(base, { recursive: true });
const dir = fs.mkdtempSync(path.join(base, "sessions-"));
Object.assign(process.env, { USERPROFILE: dir, HOME: dir, APPDATA: dir, RELAY_DATA: dir, RELAY_MANAGER: "" });
const s = require("../App/Storage.cjs");
const v = require("../App/Vault.cjs"),
  { login } = require("../App/Signin.cjs"),
  u = require("../App/Usage.cjs");
const profiles = path.dirname(s.rosterFile);
const file = path.join(dir, ".codex/auth.json");
const expires = () => Math.floor(Date.now() / 1000);
function tokens(user = "a", exp = expires() + 3600) {
  const claims = {
    iss: "https://auth.openai.com",
    client_id: "fixture",
    exp,
    "https://api.openai.com/auth": { chatgpt_user_id: user, chatgpt_account_id: "shared" },
  };
  return {
    access_token: "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".signature",
    refresh_token: "synthetic-refresh",
    account_id: "shared",
  };
}
const secret = new Map();
function protect(ref, grant) {
  const key = s.newRef();
  secret.set(key, { ref, grant });
  return key;
}
function open(a) {
  const id = secret.get(a.sealed);
  assert.equal(id.ref, a.ref);
  return id.grant;
}
function fixture({ evil = false, cancel = false, success = true, user = "a", onCommand = () => {} } = {}) {
  return function launch(client, args, { cwd, env }) {
    assert.equal(client, "client");
    assert.equal(path.dirname(cwd), profiles);
    assert.equal(env.CODEX_HOME, cwd);
    assert.notEqual(cwd, path.dirname(file));
    assert.equal(env.OPENAI_API_KEY, undefined);
    const p = new EventEmitter();
    p.pid = 23;
    p.stdout = new PassThrough();
    const emit = (event) => setImmediate(() => p.stdout.write(JSON.stringify(event) + "\n"));
    p.stdin = new Writable({
      write(chunk, _, cb) {
        const message = JSON.parse(chunk.toString());
        onCommand(message.method);
        if (message.method === "initialize") emit({ id: 1, result: {} });
        if (message.method === "account/login/start") {
          assert.equal(message.params.type, "chatgpt");
          emit({
            id: 2,
            result: {
              loginId: "one",
              authUrl: evil ? "https://elsewhere.invalid/" : "https://auth.openai.com/authorize",
            },
          });
          if (!cancel) {
            fs.writeFileSync(path.join(cwd, "auth.json"), JSON.stringify({ tokens: tokens(user) }));
            emit({ method: "account/login/completed", params: { loginId: "other", success: false } });
            emit({ method: "account/login/completed", params: { loginId: "one", success } });
          }
        }
        cb();
      },
    });
    p.stdin.on("finish", () =>
      setImmediate(() => {
        p.exitCode = 0;
        p.stdout.end();
        p.emit("exit", 0);
      }),
    );
    return p;
  };
}
const config = (opts = {}) => ({
  client: "client",
  signal: AbortSignal.timeout(3500),
  publish: () => {},
  launch: fixture(opts),
  verify: async () => {},
  commit: (grant, target) => v.saveLogin(grant, target, protect),
});
test.before(() => {
  s.write(file, { desktop: "untouched" });
  process.env.OPENAI_API_KEY = "fixture-not-for-child";
});
test.afterEach(() => {
  assert.deepEqual(s.read(file), { desktop: "untouched" });
  assert(!fs.readdirSync(profiles).some((f) => f.startsWith(".login-")));
});
test("official login protocol ignores unrelated notifications, deduplicates renewal and separates users in the same business", async () => {
  const one = await login(config());
  await s.updateRoster((db) => (db.pinnedAccountIndex = 0));
  const two = await login(config({ user: "b" }));
  const again = await login({ ...config(), target: one });
  assert.notEqual(one, two);
  assert.equal(again, one);
  assert.equal(s.roster().accounts.length, 2);
  assert.equal(s.roster().pinnedAccountIndex, 0);
  const text = fs.readFileSync(s.rosterFile, "utf8");
  assert(!text.includes("synthetic-refresh"));
  assert(!text.includes("header."));
  await assert.rejects(() => login({ ...config(), target: two }), /different workspace/);
  assert.equal(fs.readFileSync(s.rosterFile, "utf8"), text);
});
test("untrusted browser origin, mismatched workspace, denial and cancellation save nothing", async () => {
  const before = s.roster();
  assert.throws(() => v.parseGrant({ ...tokens(), account_id: "other" }));
  await assert.rejects(() => login(config({ evil: true })), /Unexpected/);
  await assert.rejects(() => login(config({ success: false })), /cancelled/);
  const events = [],
    controller = new AbortController();
  await assert.rejects(() =>
    login({
      ...config({ cancel: true, onCommand: (v) => events.push(v) }),
      signal: controller.signal,
      publish: () => controller.abort(),
    }),
  );
  assert(events.includes("account/login/cancel"));
  assert.deepEqual(s.roster(), before);
});
test("a race between refresh workers performs one renewal and persists a rotating refresh token", async () => {
  const ref = await v.saveLogin(v.parseGrant(tokens("a", expires() - 2)), "", protect);
  let requests = 0;
  const request = async (url, opts) => {
    requests++;
    assert.equal(url, "https://auth.openai.com/oauth/token");
    assert.equal(opts.redirect, "error");
    assert.equal(JSON.parse(opts.body).refresh_token, "synthetic-refresh");
    await wait(30);
    return Response.json({ ...tokens(), refresh_token: "next-grant" });
  };
  const values = await Promise.all(
    Array.from({ length: 4 }, () => v.validGrant(ref, { open, protect, request })),
  );
  assert.equal(requests, 1);
  assert(values.every((g) => g.refresh === "next-grant"));
  assert.equal(open(s.roster().accounts[0]).refresh, "next-grant");
});
test("an expired grant cannot replace a different user, revive a removed seat or roll back a newer sign-in", async () => {
  const ref = await v.saveLogin(v.parseGrant(tokens("a", expires() - 5)), "", protect);
  const before = s.roster();
  await assert.rejects(() =>
    v.validGrant(ref, { open, protect, request: async () => Response.json(tokens("b")) }),
  );
  assert.deepEqual(s.roster(), before);
  await assert.rejects(
    () => v.validGrant(ref, { open, protect, request: async () => new Response("", { status: 400 }) }),
    (e) => e.status === 401,
  );
  await assert.rejects(() =>
    v.validGrant(ref, {
      open,
      protect,
      request: async () => {
        await s.updateRoster((db) => {
          db.accounts.shift();
          db.pinnedAccountIndex = null;
        });
        return Response.json(tokens());
      },
    }),
  );
  assert(!s.roster().accounts.some((a) => a.ref === ref));
});
test("per-profile usage verification handles a single renewal and never forwards tokens on redirect", async () => {
  const a = s.roster().accounts[0];
  let calls = 0;
  const request = async (url, opts) => {
    assert.equal(url, "https://chatgpt.com/backend-api/wham/usage");
    assert.equal(opts.redirect, "error");
    if (++calls === 1) return new Response("", { status: 401 });
    const w = { used_percent: 40, reset_at: expires() + 500, limit_window_seconds: 18000 };
    return Response.json({
      plan_type: "plus",
      rate_limit: { primary_window: w, secondary_window: { ...w, limit_window_seconds: 604800 } },
    });
  };
  const authorize = async (ref, opts) => {
    if (calls) assert(opts.rejected);
    return open(a);
  };
  assert.equal(await u.probe(a, { request, authorize }), true);
  assert.equal(calls, 2);
  const cache = s.read(s.quotaFile).byRef[a.ref];
  assert.equal(cache.primary.windowMinutes, 300);
  assert.equal(cache.secondary.windowMinutes, 10080);
  assert.equal(cache.planType, "plus");
  assert.equal(u.normalize({ rate_limit: { primary_window: { used_percent: -1 } } }), undefined);
  assert.equal(u.normalize({ rate_limits: { limit_id: "other", primary: { used_percent: 99 } } }), undefined);
});
test("late probes cannot overwrite stream measurements, cleared identities or a failed refresh", async () => {
  const a = s.roster().accounts[0],
    now = Date.now() + 2000;
  const q = u.headerUsage(
    { "x-codex-primary-used-percent": "96", "x-codex-primary-reset-at": String(expires() + 90) },
    now,
  );
  await u.save(a, q, now, { live: true });
  assert.equal(await u.save(a, { status: 200 }, now - 400), false);
  assert.equal(s.read(s.quotaFile).byRef[a.ref].primary.usedPercent, 96);
  assert(s.read(s.quotaFile).byRef[a.ref].secondary);
  assert.equal(await u.save(a, { failed: true, status: 503 }, now + 20), true);
  assert.equal((await require("../App/Select.cjs").snapshotRows()).rows[0].valid, false);
  await s.updateRoster((db) => {
    db.accounts = [];
  });
  assert.equal(await u.save(a, q, now + 200), false);
});
