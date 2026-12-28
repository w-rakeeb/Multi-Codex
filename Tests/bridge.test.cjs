"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  net = require("node:net");
const { once } = require("node:events");
// No real app, identity or network service. Exercise the local bridge, including
// a local policy save, against disposable data under the build directory.
const out = path.resolve(__dirname, "../build");
fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(out, "bridge-")),
  profiles = path.join(dir, "Profiles"),
  desktop = path.join(dir, ".codex");
const startup = path.join(dir, "Microsoft/Windows/Start Menu/Programs/Startup");
for (const p of [
  desktop,
  path.join(profiles, "Codex"),
  path.join(profiles, "app-bind"),
  startup,
  path.join(dir, "GUI"),
  path.join(dir, "Reports"),
])
  fs.mkdirSync(p, { recursive: true });
Object.assign(process.env, {
  HOME: dir,
  USERPROFILE: dir,
  APPDATA: dir,
  LOCALAPPDATA: dir,
  RELAY_DATA: dir,
  RELAY_MANAGER: "",
  RELAY_VIEW: "0",
  CODEX_HOME: path.join(profiles, "Codex"),
});
globalThis.fetch = async () => {
  throw Error("Unexpected network request.");
};
const bridge = require("../App/GuiBridge.cjs"),
  threshold = require("../App/Threshold.cjs");
const json = (file, v) => fs.writeFileSync(path.join(profiles, file), JSON.stringify(v));
const now = Date.now();
let router;
const accounts = Array.from({ length: 3 }, (_, i) => ({
  enabled: true,
  ref: String(i + 1).padStart(24, "0"),
  accountId: "test-" + i,
  recordId: "profile-" + i,
  email: "user" + i + "@example.invalid",
  addedAt: now,
  lastUsed: now,
  accessToken: "dummy-access-" + i,
  refreshToken: "dummy-refresh-for-offline-tests-" + i,
  expiresAt: now + 3600000,
}));
const cache = { version: 1, byRef: {}, byEmail: {}, byAccountId: {} },
  keys = [];
test.before(async () => {
  const bind = require("../App/Binding.cjs");
  const state = bind.create(0);
  router = await require("../App/Router.cjs").startRouter({ port: 0, secret: state.secret });
  state.port = router.port;
  json("connection.json", state);
  json("router-status.json", { lastRef: accounts[0].ref });
  fs.writeFileSync(bind.config, bind.block(state.port));
  json("workspaces.json", {
    version: 1,
    accounts,
    activeIndex: 0,
    activeIndexByFamily: { codex: 0 },
  });
  fs.writeFileSync(path.join(dir, "GUI", "preferences.json"), JSON.stringify({ PreferReset: true }));
  for (const a of accounts) {
    const key = a.ref;
    keys.push(key);
    const p = { usedPercent: 20, resetAtMs: now + 3600000, windowMinutes: 300 };
    cache.byRef[key] = {
      status: 200,
      updatedAt: now,
      model: "test",
      primary: { ...p },
      secondary: { ...p, windowMinutes: 10080 },
    };
  }
  json("allowances.json", cache);
  await threshold.seed();
});
test.after(() => router?.stop(true));
function order(rows, exclude = []) {
  return JSON.stringify(
    rows.map((r, i) => ({
      id: r.id,
      ref: r.ref,
      position: i + 1,
      rank: i + 1,
      wasExcluded: r.excluded,
      excluded: exclude.includes(i),
    })),
  );
}
async function run(op, val = "") {
  const result = await bridge.answer(op, val, true);
  assert.ok(!result.error, op + " / " + result.error);
  return result;
}
test("Use now, live failover, exclusion, pin and resume use the Multi Codex engine", async (t) => {
  const snap = await run("status");
  assert.equal(snap.route, "Connected");
  assert.equal(snap.pin, -1);
  const key = (id) => id + ":" + snap.rows[id].ref;
  assert.ok((await bridge.answer("use", "1:wrong", true)).error);
  let state = await run("order", order(snap.rows, [2]));
  assert.ok((await bridge.answer("use", key(2), true)).error);
  state = await run("use", key(1));
  assert.equal(state.pin, -1);
  assert.equal(state.routed, 0);
  assert.ok(state.rows[1].preferred);
  cache.byRef[keys[1]].secondary.usedPercent = 95;
  json("allowances.json", cache);
  state = await run("live");
  assert.equal(state.rows[1].preferred, false);
  assert.equal(state.rows[1].priority, 2);
  let start = performance.now();
  state = await run("switch", key(2));
  t.diagnostic("Pin " + Math.round(performance.now() - start) + " ms");
  assert.equal(state.pin, 2);
  assert.ok(state.rows[2].manualAccess);
  assert.ok((await bridge.answer("use", key(0), true)).error);
  start = performance.now();
  state = await run("automatic");
  t.diagnostic("Unpin " + Math.round(performance.now() - start) + " ms");
  assert.equal(state.pin, -1);
  assert.ok(!state.rows[2].manualAccess && state.rows[2].excluded);
  state = await run("switch", key(2));
  state = await run("useAuto", key(0));
  assert.equal(state.pin, -1);
  assert.ok(state.rows[0].preferred && state.rows[2].excluded && !state.rows[2].manualAccess);
  state = await run("resume");
  assert.ok(!state.rows.some((r) => r.preferred));
  state = await run("switch", key(0));
  state = await run("order", order(state.rows, [0, 2]));
  assert.equal(state.pin, 0);
  assert.ok(state.rows[0].manualAccess);
  state = await run("automatic");
  assert.equal(state.pin, -1);
  assert.ok(state.rows[0].excluded && !state.rows[0].manualAccess);
  assert.equal(fs.existsSync(path.join(desktop, "auth.json")), false);
  assert.ok(!JSON.stringify(state).includes("dummy-access"));
  assert.ok(!JSON.stringify(state).includes("example.invalid"));
});
