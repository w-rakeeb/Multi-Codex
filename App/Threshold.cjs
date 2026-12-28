"use strict";
const { roster } = require("./Storage.cjs");
const p = require("./Policy.cjs");
const seats = () => roster().accounts;
function verify(value) {
  if (!Number.isInteger(value) || value < 1 || value > 99)
    throw Error("Choose a whole percentage from one to ninety nine.");
}
function fallback(store) {
  if (store.defaultFloor != null) return store.defaultFloor;
  const values = Object.values(store.accounts)
    .flatMap((a) => [a.minRemainingPercent5h, a.minRemainingPercent7d])
    .filter((n) => n != null);
  return values.length && values.every((n) => n === values[0]) ? values[0] : 5;
}
function initialize(store) {
  if (store.defaultFloor != null) return;
  store.defaultFloor = fallback(store);
  for (const r of Object.values(store.accounts)) {
    r.customThreshold = [r.minRemainingPercent5h, r.minRemainingPercent7d].some(
      (n) => n != null && n !== store.defaultFloor,
    );
  }
}
async function read() {
  return fallback(p.load());
}
function assign(rule, n, custom) {
  rule.minRemainingPercent5h = n;
  rule.minRemainingPercent7d = n;
  rule.customThreshold = custom;
}
async function set(value) {
  verify(value);
  await p.update((store) => {
    initialize(store);
    store.defaultFloor = value;
    for (const a of seats())
      p.edit(store, a.ref, (r) => {
        if (!r.customThreshold) assign(r, value, false);
      });
    return { dirty: true };
  });
  if ((await read()) !== value) throw Error("Could not verify the switching threshold.");
}
// Bind overrides to the stable login reference. Index and display order can change.
async function setFor(ref, value) {
  if (value !== null) verify(value);
  if (!require("./Storage.cjs").isRef(ref)) throw Error("Invalid workspace reference.");
  await p.update((store) => {
    if (!seats().some((a) => a.ref === ref)) throw Error("Workspace changed. Refresh and retry.");
    initialize(store);
    p.edit(store, ref, (rule) => assign(rule, value ?? store.defaultFloor, value !== null));
    return { dirty: true };
  });
}
async function seed() {
  const accounts = seats();
  await p.update((store) => {
    const values = accounts.map((a, i) => store.accounts[a.ref]);
    let dirty = store.defaultFloor == null;
    initialize(store);
    const defaultFloor = store.defaultFloor;
    accounts.forEach((a, i) => {
      if (values[i]?.minRemainingPercent5h != null || values[i]?.minRemainingPercent7d != null) return;
      p.edit(store, a.ref, (x) => {
        assign(x, defaultFloor, false);
        const rank = values.some((r) => r?.tags.some((t) => /^switcher-rank-[2-9]$/.test(t)))
          ? Math.min(i + 1, 9)
          : 1;
        x.priority = rank;
        x.tags.push("switcher-rank-" + rank, "switcher-slot-" + (i + 1));
      });
      dirty = true;
    });
    return { dirty };
  });
}
module.exports = { read, set, setFor, seed };
