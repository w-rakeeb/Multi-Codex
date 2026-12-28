"use strict";
// One-way, read-only input. The old manager is never loaded or executed.
const path = require("node:path");
const fs = require("node:fs");
const { root, profiles } = require("./Paths.cjs");
const { read, write, locked, newRef, isRef, rosterFile, rulesFile, statusFile } = require("./Storage.cjs");
const { parseGrant, record, session, fingerprint } = require("./Vault.cjs");
const policy = require("./Policy.cjs");
const migration = path.join(profiles, "imported.json");
const validFloor = (n) => Number.isInteger(n) && n > 0 && n < 100;
const validName = (v) => typeof v === "string" && v.trim() && v.length <= 48 && !/[\x00-\x1F]/.test(v);
function layout(folder) {
  const seats = path.join(folder, "Profiles", "openai-codex-accounts.json");
  const previous = path.join(root, "Reports", "observations.json");
  const prefs = read(path.join(root, "GUI", "preferences.json"), {});
  const names = read(path.join(folder, "Names.json"), []);
  const fromSelf = path.resolve(folder).toLowerCase() === root.toLowerCase();
  const trustedHistory =
    fromSelf || (prefs.Manager && path.resolve(prefs.Manager).toLowerCase() === folder.toLowerCase());
  const report = read(
    trustedHistory && fs.existsSync(previous) ? previous : path.join(folder, "Reports", "observations.json"),
    {},
  );
  const sample = report.samples?.at(-1);
  return { seats, prefs, names, sample, trustedHistory };
}
function convert(folder, protect) {
  if (!path.isAbsolute(folder) || folder.startsWith("\\\\")) throw Error("Choose a local workspace folder.");
  const { seats, prefs, names, sample, trustedHistory } = layout(folder);
  const db = read(seats);
  if (!Array.isArray(db.accounts) || !db.accounts.length || db.accounts.length > 200)
    throw Error("No supported sign-ins found.");
  const credentials = db.accounts.map((a) =>
    parseGrant({ access_token: a.accessToken, refresh_token: a.refreshToken, account_id: a.accountId }),
  );
  const identities = new Set(credentials.map(fingerprint));
  if (identities.size !== credentials.length)
    throw Error("Duplicate sign-ins found. Review the saved workspaces first.");
  const pin = db.pinnedAccountIndex ?? null;
  if (pin != null && (!Number.isInteger(pin) || !credentials[pin]))
    throw Error("The saved pin is unavailable.");
  const rows = sample?.rows;
  const accurate =
    trustedHistory &&
    Array.isArray(rows) &&
    rows.length === credentials.length &&
    rows.every(
      (r, i) =>
        i === r.id &&
        isRef(r.ref) &&
        (db.accounts[i].addedAt || 0) <= sample.t &&
        Number.isInteger(r.position) &&
        r.position > 0 &&
        r.position <= rows.length &&
        Number.isInteger(r.rank) &&
        r.rank >= 1 &&
        r.rank <= 9,
    ) &&
    new Set(rows.map((r) => r.ref)).size === rows.length &&
    new Set(rows.map((r) => r.position)).size === rows.length;
  const rules = {
    version: 1,
    defaultFloor: validFloor(sample?.threshold) ? sample.threshold : 5,
    accounts: {},
  };
  const accounts = credentials.map((g, i) => {
    const old = db.accounts[i],
      row = accurate ? rows[i] : {};
    const ref = row.ref || newRef();
    const a = record(g, ref, protect);
    a.enabled = old.enabled !== false && !row.disabled;
    const name = prefs.Names?.[i] || names[i];
    if (validName(name)) a.name = name.trim();
    const p = policy.rule(ref, validFloor(sample?.threshold) ? sample.threshold : 5);
    if (validFloor(row.floor5)) p.minRemainingPercent5h = row.floor5;
    if (validFloor(row.floor7)) p.minRemainingPercent7d = row.floor7;
    p.customThreshold =
      p.minRemainingPercent5h !== rules.defaultFloor || p.minRemainingPercent7d !== rules.defaultFloor;
    const rank = row.rank || 1;
    p.priority = rank;
    p.tags.push("switcher-rank-" + rank, "switcher-slot-" + (row.position || i + 1));
    if (row.excluded) {
      p.tags.push("switcher-excluded");
      if (pin === i) p.tags.push("switcher-manual");
      else p.paused = true;
    } else if (row.preferred || row.holding || row.recovered) {
      const reset = Math.min(...[row.shortReset, row.weekReset].filter((t) => t > 0));
      if (!row.preferred || reset > Date.now()) {
        p.priority = 0;
        p.tags.push(
          row.preferred
            ? "switcher-use-now"
            : row.holding
              ? "switcher-draining"
              : "workspace-switcher-recovered",
        );
        if (row.preferred && isFinite(reset)) p.tags.push("switcher-until-" + reset);
      }
    }
    rules.accounts[ref] = p;
    return a;
  });
  const last = accurate && accounts[sample.routed] ? sample.routed : -1;
  return {
    store: { version: 1, accounts, pinnedAccountIndex: pin },
    rules,
    accurate,
    status: { state: "idle", lastRef: accounts[last]?.ref || null, lastAccountIndex: last },
  };
}
async function importProfiles(folder) {
  return locked(
    rosterFile,
    () => {
      if (fs.existsSync(rosterFile))
        throw Error("Local workspaces already exist. Import would replace them.");
      const { store, rules, accurate, status } = convert(folder);
      for (const account of store.accounts) session(account);
      // The manifest is written last. Until then no probe or router can access
      // the new seats. There is no persistent reference once migration finishes.
      write(rulesFile, rules);
      write(migration, { folder, importedAt: Date.now() });
      write(statusFile, status);
      write(rosterFile, store);
      return accurate;
    },
    45000,
  );
}
module.exports = { convert, importProfiles };
