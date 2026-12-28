"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const { profiles } = require("./Paths.cjs");
const store = path.join(profiles, "openai-codex-accounts.json");
// Use the same per-credential, per-workspace lookup as the manager's limits command.
// Never pass the store, cache keys, or tokens to the renderer.
async function seatRef(a) {
  const { quotaWorkspaceKey, quotaWorkspaceId } =
    await import("./node_modules/codex-multi-auth/dist/lib/quota-readiness.js");
  const workspace = quotaWorkspaceId(a);
  return (workspace && quotaWorkspaceKey(a, workspace))?.slice(0, 24);
}
async function limits() {
  const lib = "./node_modules/codex-multi-auth/dist/lib/";
  const [{ loadQuotaCache }, { findQuotaCacheEntryForAccount, quotaWorkspaceKey, quotaWorkspaceId }] =
    await Promise.all([import(lib + "quota-cache.js"), import(lib + "quota-readiness.js")]);
  const cache = await loadQuotaCache();
  const db = JSON.parse(fs.readFileSync(store, "utf8"));
  const accounts = db.accounts.map((a, index) => {
    const workspace = quotaWorkspaceId(a);
    const ref = workspace && quotaWorkspaceKey(a, workspace);
    return {
      index,
      enabled: a.enabled !== false,
      ref: ref?.slice(0, 24),
      quota: findQuotaCacheEntryForAccount(cache, a, db.accounts),
    };
  });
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
    ready:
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
