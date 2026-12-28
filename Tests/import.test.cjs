"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const build = path.resolve(__dirname, "../build");
fs.mkdirSync(build, { recursive: true });
const root = fs.mkdtempSync(path.join(build, "import-"));
Object.assign(process.env, {
  USERPROFILE: root,
  HOME: root,
  APPDATA: root,
  RELAY_DATA: root,
  RELAY_MANAGER: "",
});
const legacy = path.join(root, "classic"),
  s = require("../App/Storage.cjs");
const { convert, importProfiles } = require("../App/Import.cjs");
const { answer } = require("../App/GuiBridge.cjs");
const dbFile = path.join(legacy, "Profiles/openai-codex-accounts.json");
const names = path.join(legacy, "Names.json"),
  history = path.join(root, "Reports/observations.json");
const refs = [s.newRef(), s.newRef(), s.newRef()];
function createGrant(index) {
  const claims = {
    iss: "https://auth.openai.com",
    client_id: "fixture",
    exp: Math.floor(Date.now() / 1000) + 7200,
    "https://api.openai.com/auth": { chatgpt_account_id: "shared", chatgpt_user_id: "login-" + index },
  };
  return {
    accountId: "shared",
    addedAt: Date.now() - 4000,
    accessToken: "test." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".fixture",
    refreshToken: "fixture-value-" + index,
  };
}
const original = { accounts: [0, 1, 2].map(createGrant), pinnedAccountIndex: 0 };
const rows = [0, 1, 2].map((id) => ({
  id,
  ref: refs[id],
  rank: [3, 1, 2][id],
  position: [3, 1, 2][id],
  floor5: 7,
  floor7: 7,
  excluded: id === 2,
}));
test.before(() => {
  s.write(dbFile, original);
  s.write(names, ["First", "Second", "Third"]);
  s.write(path.join(root, "GUI/preferences.json"), { Manager: legacy, Names: { 1: "Renamed" } });
  s.write(history, { events: [], samples: [{ rows, routed: 1, t: Date.now(), threshold: 7 }] });
});
const fake = (ref) => "sealed-" + ref;
test("one-time import preserves duplicate organization seats, pin, order, exclusions, names, usage reference and thresholds", () => {
  const before = fs.readFileSync(dbFile);
  const { store, rules, status, accurate } = convert(legacy, fake);
  assert(accurate);
  assert.equal(store.pinnedAccountIndex, 0);
  assert.deepEqual(
    store.accounts.map((a) => a.name),
    ["First", "Renamed", "Third"],
  );
  assert.deepEqual(
    store.accounts.map((a) => a.ref),
    refs,
  );
  assert.equal(new Set(store.accounts.map((a) => a.identity)).size, 3);
  assert.equal(status.lastRef, refs[1]);
  assert(rules.accounts[refs[2]].paused);
  assert.equal(rules.accounts[refs[0]].priority, 3);
  assert.equal(rules.accounts[refs[1]].minRemainingPercent7d, 7);
  assert(!JSON.stringify(store).includes("fixture-value"));
  assert.deepEqual(fs.readFileSync(dbFile), before);
});
test("stale snapshots never transfer a different workspace's pin history or priority", () => {
  const db = structuredClone(original);
  db.accounts[0].addedAt = Date.now() + 1000;
  s.write(dbFile, db);
  const { store, accurate, status } = convert(legacy, fake);
  assert(!accurate);
  assert(!store.accounts.some((a) => refs.includes(a.ref)));
  assert.equal(status.lastRef, null);
  s.write(dbFile, original);
});
test("one bad sign-in aborts import before any local account is written", async () => {
  const invalid = structuredClone(original);
  invalid.accounts[1].accountId = "different";
  s.write(dbFile, invalid);
  await assert.rejects(() => importProfiles(legacy));
  assert(!fs.existsSync(s.rosterFile));
  assert(!fs.existsSync(s.rulesFile));
  s.write(dbFile, original);
});
test("removal uses a stable reference and leaves the remaining login, pin, order and source intact", async () => {
  const { store, rules } = convert(legacy, fake);
  s.write(s.rosterFile, store);
  s.write(s.rulesFile, rules);
  await assert.rejects(() => importProfiles(legacy));
  assert((await answer("forgetProfile", refs[0])).error);
  assert((await answer("forgetProfile", "0")).error);
  const result = await answer("forgetProfile", refs[1]);
  assert(!result.error, result.error);
  assert.deepEqual(
    result.rows.map((r) => r.ref),
    [refs[0], refs[2]],
  );
  assert.deepEqual(result.names, ["First", "Third"]);
  assert.equal(result.pin, 0);
  assert(result.rows[1].excluded);
  assert.deepEqual(
    result.rows.map((r) => r.position),
    [2, 1],
  );
  assert(!JSON.stringify(result).includes("sealed-"));
  assert.deepEqual(s.read(dbFile), original);
});
