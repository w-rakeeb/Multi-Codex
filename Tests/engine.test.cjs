"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process");
const scratch = path.join(__dirname, "..", "build");
fs.mkdirSync(scratch, { recursive: true });
const dir = fs.mkdtempSync(path.join(scratch, "test-"));
const profiles = path.join(dir, "Profiles");
for (const pathName of ["Profiles", "GUI", "Reports", "Desktop"]) fs.mkdirSync(path.join(dir, pathName));
process.env.RELAY_DATA = dir;
process.env.RELAY_MANAGER = "";
process.env.RELAY_VIEW = "0";
process.env.USERPROFILE = path.join(dir, "Desktop");
process.env.CODEX_HOME = path.join(profiles, "Codex");
process.env.CODEX_MULTI_AUTH_DIR = profiles;
const write = (file, value) => fs.writeFileSync(path.join(dir, file), JSON.stringify(value));
const command = (op, extra = {}) => {
  const r = spawnSync(process.execPath, [path.resolve(__dirname, "../App/GuiBridge.cjs"), op], {
    encoding: "utf8",
    timeout: 20000,
    env: { ...process.env, ...extra },
  });
  assert.equal(r.status, 0);
  return JSON.parse(r.stdout);
};
const accounts = Array.from({ length: 3 }, (_, index) => ({
  accountId: "example-" + index,
  index,
  enabled: true,
  quota: { status: 200 },
}));
const data = { accounts, selection: { pinnedIndex: null } };
const watch = require("../App/ResetWatch.cjs"),
  threshold = require("../App/Threshold.cjs"),
  order = require("../App/Order.cjs"),
  night = require("../App/Night.cjs");
const now = Date.now();
const rows = (left, weekly = 70) =>
  left.map((short, id) => ({
    short,
    id,
    ready: short > 0,
    valid: true,
    week: id === 1 ? weekly : 85,
    updated: now,
    shortReset: now - 200,
    weekReset: now - 100,
  }));
test("empty profile store and offline start", () => {
  const d = command("status");
  assert.equal(d.pin, -1);
  assert.equal(d.rows.length, 0);
  write("GUI/preferences.json", { PreferReset: true });
  write("Profiles/openai-codex-accounts.json", { accounts });
});
test("independent threshold, priority and exclusion policies", async () => {
  await threshold.seed();
  assert.equal(await threshold.read(), 5);
  await threshold.set(8);
  await threshold.seed();
  assert.equal(await threshold.read(), 8);
  for (const bad of [0, 100, 1.1, -1]) await assert.rejects(() => threshold.set(bad));
  await threshold.set(5);
  const priorities = accounts.map(({ index: id }) => ({ id, rank: 3 - id, excluded: id === 0 }));
  await order.configure(JSON.stringify(priorities), data);
  const a = rows([10, 20, 30]);
  await order.describe(a, data);
  assert.equal(a[0].excluded, true);
  assert.equal(a[1].rank, 2);
  await assert.rejects(() =>
    order.configure(JSON.stringify(priorities.map((x) => ({ ...x, excluded: true }))), data),
  );
  await assert.rejects(() =>
    order.configure(JSON.stringify(priorities), { ...data, selection: { pinnedIndex: 0 } }),
  );
  await order.configure(JSON.stringify(priorities.map((x) => ({ ...x, excluded: false }))), data);
});
test("only prefer a confirmed reset after the pool was exhausted", async () => {
  const run = (left) => watch.apply(data, rows(left), 5, "Connected", true);
  await run([52, 0, 0]);
  assert.equal((await run([50, 100, 0])).preferred, -1);
  accounts[2].quota.status = 429;
  assert.equal((await run([5, 0, 0])).waiting, true);
  assert.equal((await watch.apply(data, rows([5, 100, 0], 4), 5, "Connected", true)).waiting, true);
  assert.equal((await run([4, 99, 0])).preferred, 1);
  assert.equal((await run([100, 50, 0])).preferred, 1);
  assert.equal((await run([100, 5, 0])).preferred, -1);
  const p = await import("../App/node_modules/codex-multi-auth/dist/lib/account-policy.js");
  assert.equal(p.resolveAccountPolicy(await p.loadAccountPolicyStore(), accounts[1], 1).priority, 2);
});
test("real quota scheduler boundary for both windows", async () => {
  const { PreemptiveQuotaScheduler } =
    await import("../App/node_modules/codex-multi-auth/dist/lib/preemptive-quota-scheduler.js");
  for (const slot of ["primary", "secondary"])
    for (const left of [0, 4, 5, 6]) {
      const s = new PreemptiveQuotaScheduler({
        enabled: true,
        remainingPercentThresholdPrimary: 0,
        remainingPercentThresholdSecondary: 0,
      });
      const w = (k) => ({
        usedPercent: k === slot ? 100 - left : 10,
        resetAtMs: now + 3600000,
        windowMinutes: k === "primary" ? 300 : 10080,
      });
      s.updateOrdinaryQuota("example", {
        status: 200,
        primary: w("primary"),
        secondary: w("secondary"),
        updatedAt: now,
      });
      assert.equal(s.getDeferral("example", now, { primary: 5, secondary: 5 }).defer, left <= 5);
    }
});
test("overnight cooldown, report and live view isolation", async () => {
  let calls = 0;
  const start = +new Date(2026, 4, 1, 7, 42);
  for (const [i, route] of [
    [0, "Connected"],
    [1, "Offline"],
    [2, "Offline"],
    [3, "Offline"],
    [5, "Connected"],
    [20, "Connected"],
  ]) {
    const t = start + i * 60000;
    await night.observe(
      {
        route,
        threshold: 5,
        routed: i < 5 ? 0 : 1,
        rows: rows([45, 30, 20]).map((r) => ({ ...r, updated: t })),
      },
      { Overnight: true },
      async () => {
        calls++;
        return true;
      },
      t,
    );
  }
  assert.equal(calls, 1);
  assert(fs.existsSync(path.join(dir, "Reports", "Morning-2026-05-01.txt")));
  const config = { RELAY_MANAGER: dir, RELAY_VIEW: "1" };
  const copy = () =>
    [
      "Profiles/openai-codex-accounts.json",
      "Profiles/account-policies.json",
      "Reports/observations.json",
    ].map((k) => fs.readFileSync(path.join(dir, k), "utf8"));
  const prev = copy();
  assert.equal(command("refresh", config).rows.length, 3);
  for (const cmd of ["switch", "order", "automatic", "repair", "direct", "threshold"])
    assert(command(cmd, config).error);
  assert.deepEqual(copy(), prev);
});

test("cached pin checks cover stale data, reset boundaries and seat-specific thresholds", () => {
  const { row, fresh, canPin } = require("../App/Snapshot.cjs");
  const window = { usedPercent: 44, resetAtMs: now + 5000 };
  const base = {
    index: 0,
    enabled: true,
    quota: { status: 200, updatedAt: now, primary: window, secondary: window },
  };
  const r = { ...row(base), valid: true, disabled: false, excluded: false, floor5: 5, floor7: 12 };
  assert.equal(canPin(r, now), true);
  for (const patch of [
    { short: 5 },
    { week: 12 },
    { ready: false },
    { valid: false },
    { disabled: true },
    { excluded: true },
    { shortReset: now },
    { weekReset: now - 1 },
    { shortAt: now - 121000 },
    { weekAt: now + 30000 },
  ]) {
    assert.equal(canPin({ ...r, ...patch }, now), false);
  }
  assert.equal(fresh({ ...r, weekAt: now - 31000 }, now), false);
  assert.equal(row({ ...base, quota: { ...base.quota, ordinaryUsageAllowed: false } }).ready, false);
  const one = row({ ...base, quota: { ...base.quota, secondary: null } });
  assert.equal(one.week, -1);
  assert(fresh(one, now));
});
test("live snapshots are read-only and separate logins with a shared organization", async () => {
  const { quotaWorkspaceKey } =
    await import("../App/node_modules/codex-multi-auth/dist/lib/quota-readiness.js");
  const users = ["first", "second"].map((recordId) => ({
    recordId,
    enabled: true,
    accountId: "shared-org",
    email: "example@example.com",
  }));
  const byWorkspace = Object.fromEntries(
    users.map((a, i) => [
      quotaWorkspaceKey(a, "shared-org"),
      {
        updatedAt: now,
        status: 200,
        model: "test",
        primary: { usedPercent: 20 + i * 60, windowMinutes: 300, resetAtMs: now + 3600000 },
        secondary: { usedPercent: 5, windowMinutes: 10080, resetAtMs: now + 86400000 },
      },
    ]),
  );
  const store = { version: 3, accounts: users, pinnedAccountIndex: 1 };
  write("Profiles/openai-codex-accounts.json", store);
  write("Profiles/quota-cache.json", { version: 1, byAccountId: {}, byWorkspace, byEmail: {} });
  const before = fs.readFileSync(path.join(profiles, "openai-codex-accounts.json"), "utf8");
  const d = command("live");
  assert.equal(d.live, true);
  assert.equal(d.pin, 1);
  assert.deepEqual(
    d.rows.map((r) => r.short),
    [80, 20],
  );
  assert.notEqual(d.rows[0].ref, d.rows[1].ref);
  assert(!JSON.stringify(d).includes("example@example.com"));
  assert(!d.series && !d.history);
  assert.equal(fs.readFileSync(path.join(profiles, "openai-codex-accounts.json"), "utf8"), before);
});
test("chart covers a full day at 15-second refresh, hides gaps and old occupants", () => {
  const { series } = require("../App/Snapshot.cjs");
  const r = {
    id: 1,
    ref: "active",
    valid: true,
    short: 0,
    week: 73,
    shortAt: now - 2000,
    weekAt: now - 3000,
  };
  const values = Array.from({ length: 5762 }, (_, i) => ({
    t: now - (5761 - i) * 15000,
    routed: 1,
    rows: [r],
  }));
  values.at(-3).rows = [{ ...r, ref: "different" }];
  values.at(-2).failed = true;
  const result = series(values, [r], now);
  assert.equal(result.length, 5761);
  assert.deepEqual(result.at(-1)[2][0], [1, 0, 73, now - 2000, now - 3000]);
  assert.equal(result.at(-2)[2][0][1], -1);
  assert.equal(result.at(-3)[2][0][2], -1);
});
