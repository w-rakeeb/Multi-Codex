"use strict";
const fs = require("fs"),
  path = require("path");
const { root } = require("./Paths.cjs");
const storage = require("./Storage.cjs");
const p = require("./Policy.cjs");
const stateFile = path.join(root, "GUI", "reset-watch.json");
const marker = "workspace-switcher-recovered";
function read(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return {};
  }
}
function bounds(floor) {
  const blocked = (r) => r.short <= (r.floor5 ?? floor) || (r.week >= 0 && r.week <= (r.floor7 ?? floor));
  return { blocked, usable: (r) => r.ready && !blocked(r) };
}
function decide(previous, rows, floor, now) {
  const fresh = (r) => r.valid && r.updated <= now + 5000 && now - r.updated < 120000;
  const { usable, blocked } = bounds(floor);
  const available = rows.filter((r) => fresh(r) && usable(r));
  if (!rows.length || !rows.every(fresh)) return { wait: available.length ? null : previous };
  if (rows.every(blocked)) {
    const wait = {
      floor,
      rows: rows.map((r) => ({
        key: r.key,
        shortLimit: r.floor5 ?? floor,
        weekLimit: r.floor7 ?? floor,
        at: Math.max(
          r.short <= (r.floor5 ?? floor) ? r.shortReset : 0,
          r.week >= 0 && r.week <= (r.floor7 ?? floor) ? r.weekReset : 0,
        ),
      })),
    };
    return { wait };
  }
  if (
    previous?.floor !== floor ||
    previous.rows?.length !== rows.length ||
    !rows.every((r) =>
      previous.rows.some(
        (p) =>
          p.key === r.key &&
          (p.shortLimit ?? floor) === (r.floor5 ?? floor) &&
          (p.weekLimit ?? floor) === (r.floor7 ?? floor),
      ),
    )
  )
    return {};
  const candidates = available
    .map((r) => ({ ...r, at: previous.rows.find((p) => p.key === r.key).at }))
    .filter((r) => r.at > 0 && r.updated >= r.at - 5000)
    .sort((a, b) => a.at - b.at || b.short - a.short);
  return { pick: candidates[0]?.key };
}
async function apply(data, rows, floor, route, refresh) {
  const enabled =
    read(path.join(root, "GUI", "preferences.json")).PreferReset === true &&
    route === "Connected" &&
    data.selection.pinnedIndex === null &&
    !rows.some((r) => r.preferred) &&
    floor > 0;
  const { accounts } = storage.roster();
  if (accounts.length !== rows.length) return {};
  const live = rows.flatMap((r, i) => {
    const a = data.accounts[i];
    if (!a.enabled || r.excluded || r.disabled) return [];
    const q = a.quota;
    return [
      {
        ...r,
        key: accounts[r.id].ref,
        valid:
          !q?.failed &&
          (q?.status === 200 || (q?.status === 429 && (r.short === 0 || r.week === 0))) &&
          r.short >= 0 &&
          (!q.secondary || r.week >= 0),
      },
    ];
  });
  const before = read(stateFile);
  const decision = enabled && refresh ? decide(before, live, floor, Date.now()) : {};
  const current = p.load();
  const owned = Object.values(current.accounts).filter((a) => a.tags.includes(marker));
  const keep =
    enabled &&
    owned.find((a) => live.some((r) => r.key === a.accountKey && (!r.valid || bounds(floor).usable(r))));
  const key = keep?.accountKey ?? decision.pick;
  if (owned.length !== (key ? 1 : 0) || owned[0]?.accountKey !== key) {
    await p.update((store) => {
      let dirty = false;
      for (const a of Object.values(store.accounts)) {
        if (a.tags.includes(marker) && a.accountKey !== key) {
          p.edit(store, a.accountKey, (x) => {
            x.tags = x.tags.filter((t) => t !== marker);
            if (x.priority === 0)
              x.priority = Number(x.tags.find((t) => t.startsWith("switcher-rank-"))?.slice(14) ?? 1);
          });
          dirty = true;
        }
      }
      if (
        key &&
        decision.pick === key &&
        (store.accounts[key]?.priority === 1 ||
          store.accounts[key]?.tags.some((t) => t.startsWith("switcher-rank-")))
      ) {
        p.edit(store, key, (x) => {
          x.priority = 0;
          x.tags.push(marker);
        });
        dirty = true;
      }
      return { dirty };
    });
  }
  if (decision.wait) {
    storage.write(stateFile, decision.wait);
  } else if (!enabled || refresh) fs.rmSync(stateFile, { force: true });
  return { waiting: !!decision.wait, preferred: live.find((r) => r.key === key)?.id ?? -1 };
}
module.exports = { apply, decide };
