"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { profiles } = require("./Paths.cjs");
const policy = () => import("./node_modules/codex-multi-auth/dist/lib/account-policy.js");
const db = () => JSON.parse(fs.readFileSync(path.join(profiles, "openai-codex-accounts.json"), "utf8"));
const exclude = "switcher-excluded",
  rank = "switcher-rank-",
  slot = "switcher-slot-";
const manual = "switcher-manual",
  hold = "switcher-draining";
const recovery = "workspace-switcher-recovered",
  override = "switcher-use-now",
  until = "switcher-until-";
const num = (p, tag) => Number(p?.tags.find((t) => t.startsWith(tag))?.slice(tag.length) ?? 0);
const managed = (x) => x.tags.includes(recovery) || x.tags.includes(override) || x.tags.includes(hold);
const base = (x) => num(x, rank) || 1;
const active = (v) => Number.isInteger(v) && v >= 0;
const clean = (x) => {
  if (x.priority === 0 && managed(x)) x.priority = base(x);
  x.tags = x.tags.filter((t) => t !== override && t !== hold && t !== recovery && !t.startsWith(until));
};
function sameSeat(expected, actual) {
  return expected === actual || (!expected && !actual);
}
async function validateRoster(info) {
  const { accounts, pinnedAccountIndex } = db();
  if (
    accounts.length !== info.accounts.length ||
    (pinnedAccountIndex ?? null) !== (info.selection.pinnedIndex ?? null)
  )
    throw Error("Workspace selection changed. Refresh and retry.");
  const { seatRef } = require("./Snapshot.cjs");
  const refs = await Promise.all(accounts.map(seatRef));
  if (
    info.accounts.some(
      (a, i) => !sameSeat(a.ref, refs[i]) || (a.enabled === false) !== (accounts[i].enabled === false),
    )
  )
    throw Error("Workspace list changed. Refresh and retry.");
  return accounts;
}
async function describe(rows, data) {
  const p = await policy(),
    store = await p.loadAccountPolicyStore(),
    { accounts } = db();
  for (const r of rows) {
    const a = data.accounts.find((x) => x.index === r.id),
      q = a?.quota;
    const x = p.resolveAccountPolicy(store, accounts[r.id], r.id);
    const ours = x?.tags.includes(exclude);
    r.disabled = !a?.enabled || !!x?.drained || (!!x?.paused && !ours) || !!x?.emergencyOnly;
    r.valid =
      (q?.status === 200 || (q?.status === 429 && (r.short === 0 || r.week === 0))) &&
      r.short >= 0 &&
      (!q.secondary || r.week >= 0);
    r.excluded = !!ours;
    r.manualAccess = !!x?.tags.includes(manual);
    r.floor5 = x?.minRemainingPercent5h ?? 0;
    r.floor7 = x?.minRemainingPercent7d ?? 0;
    r.rank = num(x, rank) || 1;
    r.position = num(x, slot) || num(x, rank) || r.id + 1;
    r.holding = !!x?.tags.includes(hold) && x.priority === 0;
    r.preferred = !!x?.tags.includes(override) && x.priority === 0;
    r.recovered = !!x?.tags.includes(recovery) && x.priority === 0;
    r.external = !!x && !managed(x) && !num(x, rank) && x.priority !== 1;
    r.priority = x?.priority ?? 1;
  }
}
async function configure(serialized, data) {
  const list = JSON.parse(serialized),
    p = await policy();
  if (
    !Array.isArray(list) ||
    list.length !== data.accounts.length ||
    list.some(
      (r, i) =>
        !r ||
        r.id !== i ||
        !sameSeat(r.ref, data.accounts[i]?.ref) ||
        !Number.isInteger(r.rank) ||
        r.rank < 1 ||
        r.rank > 9 ||
        typeof r.excluded !== "boolean",
    )
  )
    throw Error("Invalid routing order. Refresh and retry.");
  if (
    list.some((r) => r.position != null) &&
    (list.some((r) => !Number.isInteger(r.position) || r.position < 1 || r.position > list.length) ||
      new Set(list.map((r) => r.position)).size !== list.length ||
      (!list.every((r) => r.rank === 1) && !list.every((r) => r.rank === Math.min(9, r.position))))
  )
    throw Error("Invalid routing positions.");
  if (!list.some((r) => !r.excluded && data.accounts[r.id].enabled))
    throw Error("Keep at least one account in Auto.");
  const accounts = await validateRoster(data);
  await p.updateAccountPolicyStore((store) => {
    const current = list.map((r) => p.resolveAccountPolicy(store, accounts[r.id], r.id));
    if (
      !list.some(
        (r, i) =>
          !r.excluded &&
          data.accounts[i].enabled &&
          !current[i]?.drained &&
          !current[i]?.emergencyOnly &&
          (!current[i]?.paused || current[i]?.tags.includes(exclude)),
      )
    )
      throw Error("Keep at least one enabled account in Auto.");
    for (const r of list) {
      const a = accounts[r.id],
        key = p.getAccountPolicyKey(a, r.id);
      p.migrateAccountPolicyToSeatKey(store, a, r.id);
      p.upsertAccountPolicy(store, key, (x) => {
        if (!managed(x) && x.priority !== base(x))
          throw Error("External priority detected. Review the router policy first.");
        const mine = x.tags.includes(exclude);
        if (typeof r.wasExcluded === "boolean" && r.wasExcluded !== mine)
          throw Error("Auto membership changed. Refresh and retry.");
        if (r.excluded && x.paused && !mine) throw Error("This account is paused outside Multi Codex.");
        if (r.excluded || x.tags.includes(hold)) clean(x);
        x.tags = x.tags.filter((t) => !t.startsWith(rank) && !t.startsWith(slot) && t !== exclude);
        if (mine) x.paused = false;
        if (r.excluded) {
          const pinned = r.id === data.selection.pinnedIndex;
          x.paused = !pinned;
          if (pinned && !x.tags.includes(manual)) x.tags.push(manual);
          x.tags.push(exclude);
        }
        if (!r.excluded) x.tags = x.tags.filter((t) => t !== manual);
        x.tags.push(rank + r.rank);
        if (r.position) x.tags.push(slot + r.position);
        if (!managed(x)) x.priority = r.rank;
      });
    }
    return { dirty: true };
  });
}
// Give one eligible seat the first tier, without invoking the manual switch command.
// The router still enforces all ordinary quota gates. The saved order stays in tags.
async function prefer(data, target, { resumePin = false, drain = false } = {}) {
  if (target && !resumePin && active(data.selection.pinnedIndex))
    throw Error("Resume Auto before using an account now.");
  if (target && !require("./Snapshot.cjs").canPin(target))
    throw Error("This account is outside Auto or has no fresh allowance.");
  const accounts = await validateRoster(data),
    p = await policy();
  if (target && !sameSeat(target.ref, data.accounts[target.id]?.ref))
    throw Error("Workspace changed. Refresh and retry.");
  const key = target && p.getAccountPolicyKey(accounts[target.id], target.id);
  await p.updateAccountPolicyStore((store) => {
    let dirty = false;
    if (target) {
      for (let i = 0; i < accounts.length; i++) {
        const x = p.resolveAccountPolicy(store, accounts[i], i);
        if (x && x.priority === 0 && !managed(x))
          throw Error("External priority detected. Review the router policy first.");
      }
    }
    for (const x of Object.values(store.accounts)) {
      if (!x.tags.includes(override) && !x.tags.includes(hold) && !(target && x.tags.includes(recovery)))
        continue;
      p.upsertAccountPolicy(store, x.accountKey, clean);
      dirty = true;
    }
    if (target) {
      p.migrateAccountPolicyToSeatKey(store, accounts[target.id], target.id);
      p.upsertAccountPolicy(store, key, (x) => {
        if (
          x.priority !== base(x) ||
          x.paused ||
          x.drained ||
          x.emergencyOnly ||
          x.tags.includes(exclude) ||
          target.short <= (x.minRemainingPercent5h ?? 0) ||
          (target.week >= 0 && target.week <= (x.minRemainingPercent7d ?? 0))
        )
          throw Error("Policy or allowance changed. Refresh and retry.");
        x.tags.push(drain ? hold : override);
        const resets = [target.shortReset, target.weekReset].filter((t) => t > Date.now());
        if (!drain && resets.length) x.tags.push(until + Math.min(...resets));
        x.priority = 0;
      });
      dirty = true;
    }
    return { dirty };
  });
}
// An excluded seat can still be pinned explicitly. When Auto resumes, restore
// only the pause that belongs to this app and leave external pauses alone.
async function manualAccess(data, r, enable) {
  const accounts = await validateRoster(data),
    p = await policy();
  if (!sameSeat(r.ref, data.accounts[r.id]?.ref)) throw Error("Workspace changed. Refresh and retry.");
  const key = p.getAccountPolicyKey(accounts[r.id], r.id);
  await p.updateAccountPolicyStore((store) => {
    const current = store.accounts[key];
    if (!current?.tags.includes(exclude) || current.drained) return { dirty: false };
    if (!enable && !current.tags.includes(manual)) return { dirty: false };
    p.upsertAccountPolicy(store, key, (x) => {
      x.paused = !enable;
      x.tags = x.tags.filter((t) => t !== manual);
      if (enable) x.tags.push(manual);
    });
    return { dirty: true };
  });
}
async function reconcile(data, rows, now = Date.now(), routed = -1) {
  let changed = false;
  for (const r of rows)
    if (r.manualAccess && r.id !== data.selection.pinnedIndex) {
      await manualAccess(data, r, false);
      changed = true;
    }
  const pinned = active(data.selection.pinnedIndex);
  const current = rows.find((r) => r.preferred || r.holding);
  if (current) {
    const p = await policy(),
      store = await p.loadAccountPolicyStore(),
      { accounts } = db();
    const x = p.resolveAccountPolicy(store, accounts[current.id], current.id);
    const deadline = num(x, until);
    const spent =
      current.valid &&
      (!current.ready ||
        current.short <= current.floor5 ||
        (current.week >= 0 && current.week <= current.floor7));
    if (!pinned && !current.disabled && !current.excluded && !spent && !(deadline && now >= deadline))
      return changed;
    await prefer(data, null);
    return true;
  }
  // A request that fell through to a later account should finish its allowance
  // even if an earlier account resets. Never invent a handoff from a timer.
  if (
    !pinned &&
    routed >= 0 &&
    rows.some((r) => r.rank > 1) &&
    !rows.some((r) => r.recovered || r.external)
  ) {
    const canPin = require("./Snapshot.cjs").canPin;
    const candidate = rows.find((r) => r.id === routed);
    if (candidate && canPin(candidate, now)) {
      const earlier = rows.filter((r) => !r.excluded && !r.disabled && r.rank < candidate.rank);
      if (
        earlier.length &&
        earlier.every((r) => r.valid && (r.short <= r.floor5 || (r.week >= 0 && r.week <= r.floor7)))
      ) {
        await prefer(data, candidate, { drain: true });
        return true;
      }
    }
  }
  return changed;
}
module.exports = { manualAccess, configure, describe, prefer, reconcile, validateRoster };
