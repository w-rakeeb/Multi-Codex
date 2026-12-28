"use strict";
const { roster } = require("./Storage.cjs");
const p = require("./Policy.cjs");
const seats = () => roster().accounts;
async function read() {
  const store = p.load();
  const values = seats().flatMap((a, i) => {
    const r = store.accounts[a.ref];
    return [r?.minRemainingPercent5h ?? 5, r?.minRemainingPercent7d ?? 5];
  });
  return values.length && values.every((v) => v === values[0]) ? values[0] : -1;
}
async function set(value) {
  if (!Number.isInteger(value) || value < 1 || value > 99)
    throw Error("Choose a percentage from one to ninety nine.");
  await p.update((store) => {
    const accounts = seats();
    if (!accounts.length) throw Error("No workspaces found.");
    accounts.forEach((a, i) => {
      p.edit(store, a.ref, (r) => {
        r.minRemainingPercent5h = value;
        r.minRemainingPercent7d = value;
      });
    });
    return { dirty: true };
  });
  if ((await read()) !== value) throw Error("Could not verify the switching threshold.");
}

async function seed() {
  const accounts = seats();
  await p.update((store) => {
    const values = accounts.map((a, i) => store.accounts[a.ref]);
    const explicit = values
      .flatMap((x) => [x?.minRemainingPercent5h, x?.minRemainingPercent7d])
      .filter((x) => x != null);
    const fallback = explicit.length && explicit.every((x) => x === explicit[0]) ? explicit[0] : 5;
    let dirty = false;
    accounts.forEach((a, i) => {
      if (values[i]?.minRemainingPercent5h != null || values[i]?.minRemainingPercent7d != null) return;
      p.edit(store, a.ref, (x) => {
        x.minRemainingPercent5h = fallback;
        x.minRemainingPercent7d = fallback;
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
module.exports = { read, set, seed };
