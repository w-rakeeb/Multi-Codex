"use strict";
const fs = require("fs"),
  path = require("path");
const profiles = require("./Paths.cjs").profiles;
const load = () => import("./node_modules/codex-multi-auth/dist/lib/account-policy.js");
const seats = () =>
  JSON.parse(fs.readFileSync(path.join(profiles, "openai-codex-accounts.json"), "utf8")).accounts;
const exclude = "switcher-excluded",
  tag = "switcher-rank-",
  recover = "workspace-switcher-recovered";
async function describe(rows, data) {
  const p = await load(),
    store = await p.loadAccountPolicyStore(),
    accounts = seats();
  for (const r of rows) {
    const a = data.accounts.find((x) => x.index === r.id),
      q = a?.quota;
    const pol = p.resolveAccountPolicy(store, accounts[r.id], r.id);
    r.disabled = !a?.enabled || !!pol?.drained || (!!pol?.paused && !pol.tags.includes(exclude));
    r.valid =
      (q?.status === 200 || (q?.status === 429 && (r.short === 0 || r.week === 0))) &&
      r.short >= 0 &&
      (!q.secondary || r.week >= 0);
    r.excluded = !!pol?.tags.includes(exclude);
    r.floor5 = pol?.minRemainingPercent5h ?? 0;
    r.floor7 = pol?.minRemainingPercent7d ?? 0;
    r.rank = Number(pol?.tags.find((t) => t.startsWith(tag))?.slice(tag.length) ?? 1);
  }
}
async function configure(serialized, data) {
  const list = JSON.parse(serialized),
    p = await load(),
    accounts = seats();
  if (
    !Array.isArray(list) ||
    list.length !== accounts.length ||
    list.some(
      (r, i) =>
        r.id !== i ||
        !Number.isInteger(r.rank) ||
        r.rank < 1 ||
        r.rank > 9 ||
        typeof r.excluded !== "boolean",
    )
  )
    throw Error("Invalid routing order.");
  if (
    !list.some((r) => !r.excluded && data.accounts[r.id].enabled) ||
    list.some((r) => r.excluded && r.id === data.selection.pinnedIndex)
  )
    throw Error("Keep an enabled workspace and the pinned workspace included.");
  await p.updateAccountPolicyStore((store) => {
    if (
      !list.some((r) => {
        const x = p.resolveAccountPolicy(store, accounts[r.id], r.id);
        return (
          !r.excluded &&
          data.accounts[r.id].enabled &&
          !x?.drained &&
          (!x?.paused || x.tags.includes(exclude))
        );
      })
    )
      throw Error("Keep a usable workspace in the list.");
    for (const r of list) {
      const key = p.getAccountPolicyKey(accounts[r.id], r.id);
      p.migrateAccountPolicyToSeatKey(store, accounts[r.id], r.id);
      p.upsertAccountPolicy(store, key, (x) => {
        const mine = x.tags.includes(exclude),
          managed = x.tags.some((t) => t.startsWith(tag));
        if (!managed && x.priority !== 1 && !x.tags.includes(recover))
          throw Error("External routing priority detected.");
        x.tags = x.tags.filter((t) => !t.startsWith(tag) && t !== exclude);
        if (mine) x.paused = false;
        if (r.excluded && !x.paused) {
          x.paused = true;
          x.tags.push(exclude);
        }
        x.tags.push(tag + r.rank);
        if (!x.tags.includes(recover)) x.priority = r.rank;
      });
    }
    return { dirty: true };
  });
}
module.exports = { describe, configure };
