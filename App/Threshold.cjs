"use strict";
const fs = require("fs"),
  path = require("path");
const profiles = require("./Paths.cjs").profiles;
process.env.CODEX_MULTI_AUTH_DIR = profiles;
const policy = () => import("./node_modules/codex-multi-auth/dist/lib/account-policy.js");
const seats = () =>
  JSON.parse(fs.readFileSync(path.join(profiles, "openai-codex-accounts.json"), "utf8")).accounts;
async function read() {
  const p = await policy(),
    store = await p.loadAccountPolicyStore();
  const values = seats().flatMap((a, i) => {
    const r = p.resolveAccountPolicy(store, a, i);
    return [r?.minRemainingPercent5h ?? 0, r?.minRemainingPercent7d ?? 0];
  });
  return values.length && values.every((v) => v === values[0]) ? values[0] : -1;
}
async function set(value) {
  if (!Number.isInteger(value) || value < 1 || value > 99)
    throw Error("Choose a percentage from one to ninety nine.");
  const p = await policy();
  if (path.dirname(p.getAccountPolicyPath()) !== profiles) throw Error("Unexpected policy directory.");
  await p.updateAccountPolicyStore((store) => {
    const accounts = seats();
    if (!accounts.length) throw Error("No workspaces found.");
    accounts.forEach((a, i) => {
      p.migrateAccountPolicyToSeatKey(store, a, i);
      p.upsertAccountPolicy(store, p.getAccountPolicyKey(a, i), (r) => {
        r.minRemainingPercent5h = value;
        r.minRemainingPercent7d = value;
      });
    });
    return { dirty: true };
  });
  if ((await read()) !== value) throw Error("Could not verify the switching threshold.");
}

async function seed() {
  const p = await policy(),
    accounts = seats();
  await p.updateAccountPolicyStore((store) => {
    const values = accounts.map((a, i) => p.resolveAccountPolicy(store, a, i));
    const explicit = values
      .flatMap((x) => [x?.minRemainingPercent5h, x?.minRemainingPercent7d])
      .filter((x) => x != null);
    const fallback = explicit.length && explicit.every((x) => x === explicit[0]) ? explicit[0] : 5;
    let dirty = false;
    accounts.forEach((a, i) => {
      if (values[i]?.minRemainingPercent5h != null || values[i]?.minRemainingPercent7d != null) return;
      p.migrateAccountPolicyToSeatKey(store, a, i);
      p.upsertAccountPolicy(store, p.getAccountPolicyKey(a, i), (x) => {
        x.minRemainingPercent5h = fallback;
        x.minRemainingPercent7d = fallback;
      });
      dirty = true;
    });
    return { dirty };
  });
}
module.exports = { read, set, seed };
