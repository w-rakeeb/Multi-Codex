"use strict";
const snapshot = require("./Snapshot.cjs");
const order = require("./Order.cjs");
const { current, roster, locked, rulesFile } = require("./Storage.cjs");
const usage = require("./Usage.cjs");
const vault = require("./Vault.cjs");

function eligible(row, now, pinned) {
  if (
    row.disabled ||
    !row.valid ||
    !row.ready ||
    (!pinned && row.excluded) ||
    (row.cooldown && row.cooldown > now)
  )
    return false;
  return snapshot.canPin({ ...row, excluded: false }, now);
}
function choose(rows, { pin = null, last = -1, skip = new Set(), now = Date.now() } = {}) {
  const pool = rows.filter((r) => !skip.has(r.ref) && eligible(r, now, pin === r.id));
  if (pin != null && pin >= 0) return pool.find((r) => r.id === pin);
  // Ties in balanced mode stay on the last confirmed account. With explicit
  // ordering, positions beyond the legacy nine priority tiers remain distinct.
  const ordered = rows.some((r) => r.rank > 1);
  return pool.sort(
    (a, b) =>
      a.priority - b.priority ||
      (ordered ? a.position - b.position : Number(b.id === last) - Number(a.id === last)) ||
      a.id - b.id,
  )[0];
}
async function snapshotRows() {
  const info = await snapshot.limits();
  const rows = info.accounts.map(snapshot.row);
  await order.describe(rows, info);
  return { info, rows };
}
async function next({ skip = new Set(), refresh = usage.refresh, authorize = vault.validGrant } = {}) {
  let { info, rows } = await snapshotRows();
  const last = current();
  if (
    rows.some(
      (r) =>
        !r.disabled &&
        (!r.excluded || info.selection.pinnedIndex === r.id) &&
        (!snapshot.fresh(r, Date.now(), 45000) || r.checkingFailed),
    )
  ) {
    try {
      await refresh({ lazy: true });
    } catch {}
    ({ info, rows } = await snapshotRows());
  }
  // Keep automatic failover and reset recovery working when the window is closed.
  await locked(rulesFile + ".selection", async () => {
    const fresh = await snapshotRows();
    await order.reconcile(fresh.info, fresh.rows, Date.now(), last);
    const state = await snapshotRows();
    const floors = await require("./Threshold.cjs").read();
    await require("./ResetWatch.cjs").apply(state.info, state.rows, floors, "Connected", true);
  });
  const tried = new Set(skip);
  for (let n = 0; n < rows.length + 2; n++) {
    const state = await snapshotRows();
    const pick = choose(state.rows, { pin: state.info.selection.pinnedIndex, last, skip: tried });
    if (!pick) break;
    const account = roster().accounts[pick.id];
    if (!account || account.ref !== pick.ref) continue;
    let grant;
    try {
      grant = await authorize(pick.ref);
    } catch (e) {
      tried.add(pick.ref);
      if (e.status === 401) await usage.rejected(account, 401);
      continue;
    }
    const final = await snapshotRows();
    const verified = choose(final.rows, { pin: final.info.selection.pinnedIndex, last, skip: tried });
    if (verified?.ref === pick.ref) return { account, grant, index: pick.id };
  }
  throw Object.assign(Error("No eligible workspace. Check usage and sign-in in Multi Codex."), {
    status: 429,
  });
}
module.exports = { choose, next, snapshotRows };
