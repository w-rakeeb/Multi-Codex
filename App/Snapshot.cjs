"use strict";
const { roster, read, quotaFile } = require("./Storage.cjs");
// Stable random references distinguish multiple sign-ins to the same workspace.
const seatRef = (a) => a.ref;
async function limits() {
  const db = roster(),
    cache = read(quotaFile, { byRef: {} });
  const accounts = db.accounts.map((a, index) => ({
    index,
    ref: a.ref,
    enabled: a.enabled !== false,
    quota: cache.byRef[a.ref],
  }));
  return { selection: { pinnedIndex: db.pinnedAccountIndex ?? null }, accounts };
}
function row(a) {
  const q = a.quota || {};
  const remaining = (w) =>
    Number.isFinite(w?.usedPercent) && w.usedPercent >= 0 ? Math.max(0, 100 - w.usedPercent) : -1;
  const short = remaining(q.primary),
    week = remaining(q.secondary);
  return {
    id: a.index,
    ref: a.ref,
    plan: q.planType === "team" ? "Business" : q.planType === "plus" ? "Plus" : q.planType || "Unknown",
    short,
    week,
    shortReset: q.primary?.resetAtMs || 0,
    weekReset: q.secondary?.resetAtMs || 0,
    updated: q.updatedAt || 0,
    shortAt: q.primary?.usageObservedAt || q.updatedAt || 0,
    weekAt: q.secondary?.usageObservedAt || q.updatedAt || 0,
    authRequired: q.status === 401 || q.status === 403,
    checkingFailed: !!q.failed,
    cooldown: q.cooldown || 0,
    ready:
      !q.failed &&
      !(q.cooldown > Date.now()) &&
      !!a.enabled &&
      q.status === 200 &&
      q.ordinaryUsageAllowed !== false &&
      short > 0 &&
      (!q.secondary || week > 0),
  };
}
function fresh(r, now = Date.now(), ttl = 30000) {
  if (!r) return false;
  return ["short", "week"].every((k) => {
    if (k === "week" && r.week < 0 && !r.weekReset) return true;
    const t = r[k + "At"] || r.updated,
      reset = r[k + "Reset"];
    return r[k] >= 0 && t > 0 && now >= t - 5000 && now - t <= ttl && (!reset || reset > now);
  });
}
function canPin(r, now = Date.now()) {
  return (
    r?.ready &&
    r.valid &&
    !r.disabled &&
    !r.excluded &&
    fresh(r, now, 120000) &&
    r.short > r.floor5 &&
    (r.week < 0 || r.week > r.floor7)
  );
}
function series(samples, rows, now = Date.now()) {
  const seats = new Map(rows.map((r) => [r.id, r.ref]));
  return samples
    .filter((s) => s.t >= now - 86400000 && s.t <= now)
    .map((s) => [
      s.t,
      s.routed,
      s.rows.map((r) => {
        const valid = !s.failed && r.valid && (!r.ref || !seats.get(r.id) || r.ref === seats.get(r.id));
        return [
          r.id,
          valid ? r.short : -1,
          valid ? r.week : -1,
          r.shortAt || r.updated || s.t,
          r.weekAt || r.updated || s.t,
        ];
      }),
    ]);
}
module.exports = { seatRef, limits, row, fresh, canPin, series };
