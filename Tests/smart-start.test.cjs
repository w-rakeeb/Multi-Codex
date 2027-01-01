"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const root = path.join(__dirname, "../build");
fs.mkdirSync(root, { recursive: true });
process.env.RELAY_DATA = fs.mkdtempSync(path.join(root, "smart-start-"));
const { profiles } = require("../App/Paths.cjs");
const { rosterFile, statusFile, rulesFile, quotaFile, read, write } = require("../App/Storage.cjs");
const { run, results, idleWindow, confirmedTimer } = require("../App/SmartStart.cjs");
const { choose, snapshotRows } = require("../App/Select.cjs");

const duration = 18000000;
const epoch = 1800000000000;
const seats = [0, 1, 2].map((n) => ({
  ref: String(n).repeat(24),
  identity: "identity-" + n,
  sealed: "test",
}));
const prefs = path.join(process.env.RELAY_DATA, "GUI/preferences.json");
const attempts = path.join(profiles, "smart-start.json");
function usage(at, resetAtMs, usedPercent = 0, weeklyUsed = 0) {
  return {
    primary: { usedPercent, usageObservedAt: at, windowMinutes: 300, resetAtMs },
    secondary: {
      usedPercent: weeklyUsed,
      usageObservedAt: at,
      windowMinutes: 10080,
      resetAtMs: at + 10080 * 60000,
    },
    updatedAt: at,
    status: 200,
  };
}
function fixtures({ enabled = true, pin = null, active = 0, weeklyUsed = 0, excluded = false } = {}) {
  write(prefs, { SmartStart: enabled });
  write(rosterFile, { version: 1, accounts: seats, pinnedAccountIndex: pin });
  write(statusFile, { state: "running", pid: 25, active, activeRefs: [], lastRef: seats[0].ref });
  write(rulesFile, {
    version: 1,
    accounts: Object.fromEntries(
      seats.map((a, i) => [
        a.ref,
        {
          accountKey: a.ref,
          priority: i + 1,
          tags: [
            "switcher-rank-" + (i + 1),
            "switcher-slot-" + (i + 1),
            ...(excluded && i > 0 ? ["switcher-excluded"] : []),
          ],
        },
      ]),
    ),
  });
  write(quotaFile, {
    byRef: Object.fromEntries(
      seats.map((a, i) => [a.ref, usage(epoch, epoch + duration, i ? 0 : 35, i ? weeklyUsed : 0)]),
    ),
  });
  fs.rmSync(attempts, { force: true });
}
function simulated({ reject = false, afterDelay = () => {} } = {}) {
  let time = epoch,
    resetAt = 0;
  const submissions = [];
  const deps = {
    now: () => time,
    wait: async (ms) => {
      time += ms;
      afterDelay();
    },
    authorize: async (ref) => ({ ref }),
    readWindow: async () => usage(time, resetAt || time + duration),
    connected: async () => "Connected",
    submit: async ({ ref }) => {
      submissions.push(ref);
      if (reject) throw Error("Unknown response outcome");
      resetAt = time + duration;
      return true;
    },
  };
  return { deps, submissions };
}

test("rolling placeholders distinguish an idle full window from a real countdown at 100%", () => {
  const later = epoch + 9000;
  assert(idleWindow(usage(epoch, epoch + duration), usage(later, later + duration)));
  assert(idleWindow(usage(epoch, 0), usage(later, 0)));
  assert(!idleWindow(usage(epoch, epoch + duration), usage(later, epoch + duration)));
  assert(!idleWindow(usage(epoch, epoch + duration), usage(later, later + duration, 1)));
  assert(confirmedTimer(usage(epoch, epoch + duration), usage(later, epoch + duration), epoch));
  assert(!confirmedTimer(usage(epoch, epoch + duration), usage(later, later + duration), epoch));
});

test("one reserve starts and the existing selection, ordering and other reserves are preserved", async () => {
  fixtures();
  const { deps, submissions } = simulated();
  const routing = fs.readFileSync(rulesFile, "utf8");
  const status = fs.readFileSync(statusFile, "utf8");
  const before = choose((await snapshotRows()).rows, { now: epoch }).ref;
  await run(deps);
  assert.deepEqual(submissions, [seats[1].ref]);
  assert.equal(results()[seats[1].ref].result, "started");
  assert.equal(results()[seats[2].ref], undefined);
  assert.equal(choose((await snapshotRows()).rows, { now: epoch + 18000 }).ref, before);
  assert.equal(fs.readFileSync(rulesFile, "utf8"), routing);
  assert.equal(fs.readFileSync(statusFile, "utf8"), status);
});

test("opt-out, pin, active request, weekly threshold and exclusions prevent spending", async () => {
  for (const options of [
    { enabled: false },
    { pin: 0 },
    { active: 1 },
    { weeklyUsed: 98 },
    { excluded: true },
  ]) {
    fixtures(options);
    const { deps, submissions } = simulated();
    await run(deps);
    assert.deepEqual(submissions, [], JSON.stringify(options));
  }
});

test("pin or toggle changes during the baseline checks cancel the request", async () => {
  for (const change of [
    () => write(prefs, { SmartStart: false }),
    () => write(rosterFile, { ...read(rosterFile), pinnedAccountIndex: 0 }),
  ]) {
    fixtures();
    const { deps, submissions } = simulated({ afterDelay: change });
    await run(deps);
    assert.deepEqual(submissions, []);
  }
});

test("a timed-out generation is recorded and cannot run twice", async () => {
  fixtures();
  const { deps, submissions } = simulated({ reject: true });
  await run(deps);
  assert.equal(results()[seats[1].ref].result, "unconfirmed");
  await run(deps);
  assert.deepEqual(submissions, [seats[1].ref, seats[2].ref]);
});
