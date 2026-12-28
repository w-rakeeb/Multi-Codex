"use strict";
const { roster, write, read, locked, quotaFile } = require("./Storage.cjs");
const vault = require("./Vault.cjs");
const usageURL = "https://chatgpt.com/backend-api/wham/usage";
const plan = (v) => (typeof v === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(v) ? v : "unknown");
function windowValue(raw, now) {
  if (!raw || typeof raw !== "object") return null;
  const used = raw.used_percent ?? raw.usedPercent;
  const reset = raw.reset_at ?? raw.resets_at;
  const at = Number.isFinite(reset)
    ? reset < 1e12
      ? reset * 1000
      : reset
    : Number.isFinite(raw.reset_after_seconds)
      ? now + raw.reset_after_seconds * 1000
      : 0;
  if (!Number.isFinite(used) || used < 0 || used > 100 || !Number.isSafeInteger(at) || at < 0) return null;
  return {
    usedPercent: used,
    resetAtMs: at,
    usageObservedAt: now,
    windowMinutes: raw.limit_window_seconds / 60 || raw.window_minutes || raw.window_duration_mins || 0,
  };
}
function normalize(body, now = Date.now()) {
  const limit = body.rate_limit ?? body.rate_limits ?? body.rateLimits;
  if (!limit || (limit.limit_id && limit.limit_id !== "codex")) return;
  const one = limit.primary_window ?? limit.primary,
    two = limit.secondary_window ?? limit.secondary;
  const primary = windowValue(one, now),
    secondary = windowValue(two, now);
  if (!primary || (two && !secondary)) return;
  return {
    primary,
    secondary,
    updatedAt: now,
    status: 200,
    ordinaryUsageAllowed: limit.allowed !== false && !limit.limit_reached,
    planType: plan(body.plan_type ?? limit.plan_type ?? body.planType),
  };
}
function headerUsage(headers, now = Date.now()) {
  function windowFrom(prefix) {
    const num = (key) => {
      const n = headers["x-codex-" + prefix + "-" + key];
      return n == null || n === "" ? undefined : Number(n);
    };
    return {
      used_percent: num("used-percent"),
      reset_at: num("reset-at") ?? num("resets-at"),
      reset_after_seconds: num("reset-after-seconds"),
      window_minutes: num("window-minutes"),
    };
  }
  if (headers["x-codex-limit-id"] && headers["x-codex-limit-id"] !== "codex") return;
  const secondary = windowFrom("secondary");
  return normalize(
    {
      plan_type: headers["x-codex-plan-type"],
      rate_limits: {
        primary: windowFrom("primary"),
        secondary: secondary.used_percent === undefined ? null : secondary,
      },
    },
    now,
  );
}
async function save(account, next, stamp, { live = false } = {}) {
  const ref = account.ref;
  return locked(quotaFile, () => {
    const current = roster().accounts.find((a) => a.ref === ref);
    if (!current || (account.identity && current.identity !== account.identity)) return false;
    if (next.failed && account.sealed && current.sealed !== account.sealed) return false;
    const cache = read(quotaFile, { version: 1, byRef: {} });
    const old = cache.byRef[ref];
    if (old && (old.observed || old.updatedAt) > stamp) return false;
    if (next.failed) {
      next = { ...old, ...next };
    } else {
      if (live && !next.secondary && old?.secondary) next.secondary = old.secondary;
      if (next.planType === "unknown" && old?.planType) next.planType = old.planType;
      if (old?.cooldown > Date.now()) next.cooldown = old.cooldown;
      // A delayed probe must not rewind a live reading within one usage window.
      for (const name of ["primary", "secondary"]) {
        const prev = old?.[name],
          value = next[name];
        if (
          prev?.resetAtMs &&
          value &&
          prev.resetAtMs === value.resetAtMs &&
          prev.resetAtMs > Date.now() &&
          value.usedPercent < prev.usedPercent
        )
          next[name] = { ...value, usedPercent: prev.usedPercent };
      }
    }
    cache.byRef[ref] = { ...next, observed: stamp };
    write(quotaFile, cache);
    return true;
  });
}
async function readUsage(grant, request = fetch) {
  const response = await request(usageURL, {
    signal: AbortSignal.timeout(11000),
    redirect: "error",
    headers: {
      Authorization: "Bearer " + grant.access,
      "ChatGPT-Account-Id": grant.workspace,
      "User-Agent": "Multi-Codex/5.0",
      Accept: "application/json",
    },
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw Object.assign(Error("Usage check failed."), { status: response.status });
  }
  const value = normalize(await response.json());
  if (!value) throw Error("Unrecognized usage reading.");
  return value;
}
async function probe(a, { request = fetch, authorize = vault.validGrant } = {}) {
  const started = Date.now();
  try {
    let grant = await authorize(a.ref);
    let reading;
    try {
      reading = await readUsage(grant, request);
    } catch (e) {
      if (e.status !== 401) throw e;
      grant = await authorize(a.ref, { rejected: grant.access });
      reading = await readUsage(grant, request);
    }
    await save(a, reading, started);
    return true;
  } catch (e) {
    await save(a, { failed: true, status: Number(e.status) || 503 }, started);
    return false;
  }
}
let running;
async function refresh({ lazy = false } = {}) {
  if (running) return running;
  running = locked(
    quotaFile + ".probe",
    async () => {
      const now = Date.now();
      const cache = read(quotaFile, { byRef: {} });
      const pending = roster().accounts.filter((a) => {
        if (!a.sealed || a.enabled === false) return false;
        const q = cache.byRef[a.ref];
        if (!q) return true;
        if (lazy && q.failed && q.status === 401 && now - q.observed < 120000) return false;
        const expired = [q.primary, q.secondary].some((w) => w?.resetAtMs && w.resetAtMs <= now);
        return (
          !lazy || (expired ? now - q.observed >= 1500 : now - (q.observed || 0) > (q.failed ? 8000 : 45000))
        );
      });
      if (!pending.length) return true;
      vault.unlock(pending);
      let good = 0;
      async function next() {
        while (pending.length) if (await probe(pending.shift())) good++;
      }
      await Promise.all(Array.from({ length: Math.min(6, pending.length) }, next));
      return good > 0;
    },
    35000,
  ).finally(() => {
    running = null;
  });
  return running;
}
async function rejected(account, status, retry, stamp = Date.now()) {
  if (![401, 403, 429].includes(status)) return;
  const seconds = Math.min(3600, Math.max(5, Number(retry) || 30));
  await save(account, { status, failed: true, cooldown: stamp + seconds * 1000 }, stamp);
}
module.exports = { normalize, headerUsage, save, readUsage, probe, refresh, rejected };
if (require.main === module)
  refresh().then(
    (ok) => {
      if (!ok) process.exitCode = 1;
    },
    () => {
      process.exitCode = 1;
    },
  );
