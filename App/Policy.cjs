"use strict";
const { read, write, locked, rulesFile, isRef } = require("./Storage.cjs");

function load() {
  const db = read(rulesFile, { version: 1, accounts: {} });
  if (
    db.version !== 1 ||
    (db.defaultFloor != null &&
      (!Number.isInteger(db.defaultFloor) || db.defaultFloor < 1 || db.defaultFloor > 99)) ||
    !db.accounts ||
    Array.isArray(db.accounts) ||
    Object.entries(db.accounts).some(
      ([ref, x]) =>
        !isRef(ref) ||
        (x?.customThreshold != null && typeof x.customThreshold !== "boolean") ||
        x.accountKey !== ref ||
        !Array.isArray(x.tags) ||
        x.tags.some((t) => typeof t !== "string") ||
        !Number.isInteger(x.priority) ||
        ![x.minRemainingPercent5h, x.minRemainingPercent7d].every(
          (n) => n == null || (Number.isInteger(n) && n >= 1 && n <= 99),
        ),
    )
  )
    throw Error("Routing settings are invalid. Check your backup.");
  return db;
}
function rule(ref, floor = 5) {
  if (!isRef(ref)) throw Error("Invalid workspace reference.");
  return {
    accountKey: ref,
    priority: 1,
    paused: false,
    tags: [],
    minRemainingPercent5h: floor,
    minRemainingPercent7d: floor,
  };
}
function edit(db, ref, fn) {
  if (!isRef(ref)) throw Error("Invalid workspace reference.");
  const entry = (db.accounts[ref] ??= rule(ref));
  fn(entry);
  entry.tags = [...new Set(entry.tags)];
}
function update(fn) {
  return locked(rulesFile, () => {
    const db = load();
    if (fn(db).dirty) write(rulesFile, db);
  });
}
module.exports = { load, update, edit, rule };
