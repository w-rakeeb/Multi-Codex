"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  { spawn } = require("node:child_process"),
  { once } = require("node:events"),
  { createInterface } = require("node:readline");
const tmp = path.resolve(__dirname, "../build");
fs.mkdirSync(tmp, { recursive: true });
const dir = fs.mkdtempSync(path.join(tmp, "auto-")),
  home = path.join(dir, "Desktop");
const profiles = path.join(dir, "Profiles");
for (const p of [home, profiles, path.join(dir, "GUI"), path.join(dir, "Reports")]) fs.mkdirSync(p);
Object.assign(process.env, {
  RELAY_DATA: dir,
  RELAY_MANAGER: "",
  RELAY_VIEW: "0",
  USERPROFILE: home,
  CODEX_HOME: path.join(profiles, "Codex"),
});
const write = (f, v) => fs.writeFileSync(path.join(profiles, f), JSON.stringify(v));
const order = require("../App/Order.cjs"),
  snap = require("../App/Snapshot.cjs"),
  floors = require("../App/Threshold.cjs");
const users = Array.from({ length: 5 }, (_, i) => ({
  ref: String(i + 1).padStart(24, "0"),
  accountId: "demo-" + i,
  recordId: "stable-" + i,
  enabled: true,
}));
const now = Date.now();
const db = { version: 1, accounts: users, pinnedAccountIndex: null };
const q = { version: 1, byRef: {}, byEmail: {}, byAccountId: {} };
const storage = "workspaces.json";
const quota = "allowances.json";
let keys = [];
async function get() {
  const info = await snap.limits(),
    rows = info.accounts.map(snap.row);
  await order.describe(rows, info);
  return { info, rows };
}
function config(rows, seq, skip = []) {
  return JSON.stringify(
    rows.map((r) => ({
      id: r.id,
      ref: r.ref,
      position: seq.indexOf(r.id) + 1,
      rank: seq.indexOf(r.id) + 1,
      wasExcluded: r.excluded,
      excluded: skip.includes(r.id),
    })),
  );
}
async function winner() {
  const { rows, info } = await get();
  return require("../App/Select.cjs").choose(rows, { pin: info.selection.pinnedIndex })?.id;
}
test.before(async () => {
  write(storage, db);
  keys = users.map((a) => a.ref);
  for (const [i, key] of keys.entries()) {
    const window = { usedPercent: 30 + i, resetAtMs: now + 3000000, windowMinutes: 300 };
    q.byRef[key] = {
      updatedAt: now,
      status: 200,
      model: "test",
      primary: { ...window },
      secondary: { ...window, windowMinutes: 10080 },
    };
  }
  write(quota, q);
  await floors.seed();
});
test("order, temporary selection, threshold, weekly failover and membership use the saved policy", async () => {
  let { info, rows } = await get();
  const seq = [4, 1, 3, 0, 2];
  await order.configure(config(rows, seq, [3]), info);
  assert.equal(await winner(), 4);
  await order.prefer(info, rows[2]);
  assert.equal(await winner(), 2);
  assert.equal((await get()).info.selection.pinnedIndex, null);
  assert.equal((await get()).rows[2].preferred, true);
  let updated = await get();
  assert.equal(await order.reconcile(updated.info, updated.rows), false);
  q.byRef[keys[2]].primary.usedPercent = 95;
  write(quota, q);
  assert.equal(await winner(), 4);
  updated = await get();
  assert.equal(await order.reconcile(updated.info, updated.rows), true);
  assert.equal((await get()).rows[2].preferred, false);
  q.byRef[keys[4]].secondary.usedPercent = 95;
  q.byRef[keys[1]].primary.usedPercent = 100;
  write(quota, q);
  assert.equal(await winner(), 0);
  updated = await get();
  assert.deepEqual(
    updated.rows.map((x) => x.position),
    [4, 2, 5, 3, 1],
  );
  await assert.rejects(() => order.prefer(updated.info, updated.rows[3]));
  await assert.rejects(() => order.prefer(updated.info, updated.rows[4]));
  await order.configure(config(updated.rows, seq), updated.info);
  assert.equal(await winner(), 3);
  for (const k of keys) {
    q.byRef[k].primary.usedPercent = 20;
    q.byRef[k].secondary.usedPercent = 20;
  }
  write(quota, q);
});
test("changing the preference twice, cancelling it, a new order and an exclusion restore the right tier", async () => {
  let { info, rows } = await get();
  await order.prefer(info, rows[1]);
  await order.prefer(info, rows[3]);
  assert.equal(await winner(), 3);
  await order.configure(config(rows, [0, 1, 2, 3, 4]), info);
  assert.equal(await winner(), 3);
  await order.prefer(info, null);
  assert.equal(await winner(), 0);
  await order.prefer(info, rows[4]);
  await order.configure(config(rows, [0, 1, 2, 3, 4], [4]), info);
  assert.equal(await winner(), 0);
  const state = await get();
  assert.equal(state.rows[4].preferred, false);
  assert.equal(state.rows[4].priority, 5);
});
test("excluded seats stay out of Auto even after an explicit manual pin", async () => {
  let { info, rows } = await get();
  const out = rows[4];
  assert(out.excluded);
  await order.manualAccess(info, out, true);
  db.pinnedAccountIndex = 4;
  write(storage, db);
  assert.equal(await winner(), 4);
  const pinned = await get();
  await assert.rejects(() => order.prefer(pinned.info, pinned.rows[1]));
  await order.manualAccess(pinned.info, out, false);
  db.pinnedAccountIndex = null;
  write(storage, db);
  assert.equal(await winner(), 0);
  const refreshed = await get();
  assert(refreshed.rows[4].excluded && !refreshed.rows[4].manualAccess);
});
test("stale identities, duplicate positions and excluding every account leave policies unchanged", async () => {
  let { info, rows } = await get();
  const original = fs.readFileSync(path.join(profiles, "routing.json"), "utf8");
  const req = JSON.parse(config(rows, [0, 1, 2, 3, 4]));
  for (const bad of [
    req.map((r) => ({ ...r, excluded: true })),
    req.map((r) => ({ ...r, position: 1 })),
    req.map((r) => ({ ...r, ref: "other" })),
  ])
    await assert.rejects(() => order.configure(JSON.stringify(bad), info));
  write(storage, { ...db, accounts: [...users].reverse() });
  await assert.rejects(() => order.prefer(info, rows[1]));
  write(storage, db);
  assert.equal(fs.readFileSync(path.join(profiles, "routing.json"), "utf8"), original);
});
test("a healthy fallback survives an earlier reset until it reaches the floor", async () => {
  let { info, rows } = await get();
  await order.configure(config(rows, [0, 1, 2, 3, 4]), info);
  q.byRef[keys[0]].primary.usedPercent = 95;
  write(quota, q);
  let state = await get();
  assert.equal(await order.reconcile(state.info, state.rows, Date.now(), 1), true);
  assert.equal((await get()).rows[1].holding, true);
  q.byRef[keys[0]].primary.usedPercent = 0;
  write(quota, q);
  state = await get();
  await order.reconcile(state.info, state.rows, Date.now(), 1);
  assert.equal(await winner(), 1);
  q.byRef[keys[1]].primary.usedPercent = 95;
  write(quota, q);
  state = await get();
  await order.reconcile(state.info, state.rows, Date.now(), 1);
  assert.equal(await winner(), 0);
  assert.equal((await get()).rows[1].priority, 2);
  q.byRef[keys[1]].primary.usedPercent = 20;
  write(quota, q);
});
test("a temporary choice expires at its reset without a new usage reading", async () => {
  const state = await get();
  await order.prefer(state.info, state.rows[2]);
  const fresh = await get();
  assert.equal(await order.reconcile(fresh.info, fresh.rows, state.rows[2].shortReset + 100), true);
  assert.equal((await get()).rows[2].priority, 3);
});
test("long-running worker returns incremental, parseable responses and exits on EOF", async () => {
  const child = spawn(process.execPath, [path.join(__dirname, "../App/GuiBridge.cjs"), "--worker"], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const out = createInterface({ input: child.stdout });
  const ask = async (op, val = "") => {
    const reply = once(out, "line");
    child.stdin.write(JSON.stringify({ op, val }) + "\n");
    return JSON.parse((await reply)[0]);
  };
  try {
    const initial = await ask("status");
    assert.ok(initial.series);
    assert.equal(initial.rows.length, 5);
    assert.ok((await ask("use", "0:" + initial.rows[0].ref)).error);
    const result = await ask("order", config(initial.rows, [0, 4, 3, 1, 2]));
    assert(result.partial && !result.series);
    const live = await ask("live");
    assert(live.live && !live.series);
    assert.equal(live.rows[4].position, 2);
    assert.ok((await ask("unknown")).error);
    assert.ok((await ask("live")).live);
  } finally {
    const closed = once(child, "exit");
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  }
});
