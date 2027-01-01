"use strict";
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { root, profiles } = require("./Paths.cjs");
const { read, write, locked, roster, statusFile } = require("./Storage.cjs");
const { choose, snapshotRows } = require("./Select.cjs");
const { canPin } = require("./Snapshot.cjs");
const { validGrant } = require("./Vault.cjs");
const { readUsage, save } = require("./Usage.cjs");
const { route } = require("./Connection.cjs");
const { target, outgoing } = require("./Transport.cjs");

const ledgerFile = path.join(profiles, "smart-start.json");
const preferencesFile = path.join(root, "GUI", "preferences.json");
const windowMs = 5 * 60 * 60 * 1000;
const sampleGap = 9000;
const model = "gpt-6.2-sol";

function hasFullWindow(reading) {
  const w = reading?.primary;
  return w?.windowMinutes === 300 && w.usedPercent === 0 && reading.ordinaryUsageAllowed !== false;
}

function looksIdle(reading) {
  if (!hasFullWindow(reading)) return false;
  const w = reading.primary;
  return w.resetAtMs <= w.usageObservedAt || Math.abs(w.resetAtMs - w.usageObservedAt - windowMs) <= 3500;
}

function idleWindow(first, second) {
  if (!looksIdle(first) || !looksIdle(second)) return false;
  const a = first.primary,
    b = second.primary;
  if (b.usageObservedAt - a.usageObservedAt < 6000) return false;
  if (a.resetAtMs <= a.usageObservedAt && b.resetAtMs <= b.usageObservedAt) return true;
  // At zero usage the service may return "now + 5h" on every fetch.
  // Only a moving deadline identifies this placeholder. A fixed deadline
  // can be a started window even while usedPercent still rounds to zero.
  return (
    a.resetAtMs > a.usageObservedAt &&
    b.resetAtMs > b.usageObservedAt &&
    Math.abs(b.resetAtMs - a.resetAtMs - (b.usageObservedAt - a.usageObservedAt)) <= 3500
  );
}

function confirmedTimer(first, second, submittedAt) {
  const a = first?.primary,
    b = second?.primary;
  return (
    a?.windowMinutes === 300 &&
    b?.windowMinutes === 300 &&
    a.usageObservedAt >= submittedAt &&
    b.usageObservedAt - a.usageObservedAt >= 6000 &&
    Math.abs(a.resetAtMs - (submittedAt + windowMs)) < 60000 &&
    b.resetAtMs > b.usageObservedAt &&
    Math.abs(b.resetAtMs - a.resetAtMs) <= 2000
  );
}

function enabled() {
  return read(preferencesFile, {}).SmartStart === true;
}

function reserveRows({ info, rows }, router, now) {
  if (
    info.selection.pinnedIndex != null ||
    router.state !== "running" ||
    router.active !== 0 ||
    !Array.isArray(router.activeRefs) ||
    router.activeRefs.length
  )
    return [];
  const current = rows.find((row) => row.ref === router.lastRef);
  const next = choose(rows, { last: current?.id ?? -1, now });
  if (!next) return [];
  return rows
    .filter(
      (r) =>
        r.ref !== current?.ref &&
        r.ref !== next.ref &&
        canPin(r, now) &&
        r.week > r.floor7 &&
        looksIdle(info.accounts[r.id]?.quota),
    )
    .sort((a, b) => a.position - b.position);
}

function weeklyEligible(reading, floor, now) {
  const weekly = reading.secondary;
  return weekly && 100 - weekly.usedPercent > floor && (!weekly.resetAtMs || weekly.resetAtMs > now);
}

function readingPermitsAttempt(entry, now) {
  if (!entry) return true;
  if (entry.result === "started") return entry.resetAt <= now;
  // An interrupted or ambiguous submission is never automatically retried
  // in this window. Wait to observe ordinary use in a subsequent check.
  return entry.result === "observed" && entry.resetAt <= now;
}

async function startTimer(grant) {
  const response = await fetch(target("POST", "/responses"), {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    headers: outgoing({ "content-type": "application/json", accept: "text/event-stream" }, grant),
    body: JSON.stringify({
      model,
      instructions: "Reply with the single word OK.",
      store: false,
      stream: true,
      input: [{ role: "user", content: [{ type: "input_text", text: "Reply OK." }] }],
      reasoning: { effort: "low" },
      tools: [],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return false;
  }
  // Only the completion event is needed. No chat context or response text is saved.
  return (await response.text()).includes('"type":"response.completed"');
}

async function run({
  snapshot = snapshotRows,
  connected = route,
  authorize = validGrant,
  readWindow = readUsage,
  submit = startTimer,
  wait = delay,
  now = Date.now,
} = {}) {
  if (!enabled()) return;
  return locked(ledgerFile, async () => {
    const router = read(statusFile, {});
    const initial = await snapshot();
    const seats = roster().accounts;
    const attempts = read(ledgerFile, {});
    let changed = false;
    for (const account of seats) {
      const item = attempts[account.identity];
      const window = initial.info.accounts.find((seat) => seat.ref === account.ref)?.quota?.primary;
      if (
        item &&
        ["pending", "unconfirmed"].includes(item.result) &&
        window?.windowMinutes === 300 &&
        window.usageObservedAt > item.at &&
        window.usedPercent > 0 &&
        window.resetAtMs > now()
      ) {
        attempts[account.identity] = { ...item, result: "observed", resetAt: window.resetAtMs };
        changed = true;
      }
    }
    if (changed) write(ledgerFile, attempts);
    const eligible = reserveRows(initial, router, now()).map((r) => seats.find((a) => a.ref === r.ref));
    if (!eligible.length || (await connected()) !== "Connected") return;

    for (const account of eligible) {
      if (!enabled()) return;
      if (!account?.identity || !readingPermitsAttempt(attempts[account.identity], now())) continue;
      let grant, baseline, fresh;
      try {
        grant = await authorize(account.ref);
        baseline = await readWindow(grant);
        if (!looksIdle(baseline)) continue;
        await wait(sampleGap);
        fresh = await readWindow(grant);
      } catch {
        continue;
      }
      if (!idleWindow(baseline, fresh)) continue;

      if ((await connected()) !== "Connected") return;
      const current = await snapshot();
      const latest = read(statusFile, {});
      const candidate = reserveRows(current, latest, now()).find((r) => r.ref === account.ref);
      if (
        !enabled() ||
        !candidate ||
        !weeklyEligible(fresh, candidate.floor7, now()) ||
        latest.pid !== router.pid
      )
        return;
      const seat = roster().accounts.find((a) => a.ref === account.ref);
      if (seat?.identity !== account.identity || seat.enabled === false || !seat.sealed) return;
      // Persist the attempt before sending so a crash or an app relaunch
      // cannot spend usage twice. This file never stores tokens or prompts.
      const at = now();
      attempts[seat.identity] = { at, result: "pending" };
      write(ledgerFile, attempts);
      let result = "unconfirmed",
        resetAt = 0;
      try {
        if (await submit(grant)) {
          await wait(3000);
          const first = await readWindow(grant);
          await wait(sampleGap);
          const second = await readWindow(grant);
          await save(seat, second, second.updatedAt);
          if (confirmedTimer(first, second, at)) {
            result = "started";
            resetAt = second.primary.resetAtMs;
          }
        }
      } catch {
        // A timeout can follow an accepted generation. Keep the attempt recorded.
      } finally {
        attempts[seat.identity] = { at, result, resetAt };
        write(ledgerFile, attempts);
      }
      return;
    }
  });
}

function results() {
  const items = read(ledgerFile, {});
  return Object.fromEntries(
    roster().accounts.flatMap((account) => {
      const item = items[account.identity];
      return item ? [[account.ref, item]] : [];
    }),
  );
}

if (require.main === module) {
  run().catch(() => {
    process.exitCode = 1;
  });
}

module.exports = { run, results, idleWindow, confirmedTimer };
