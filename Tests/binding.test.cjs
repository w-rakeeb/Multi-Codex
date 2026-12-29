"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const dir = path.resolve(__dirname, "../build");
fs.mkdirSync(dir, { recursive: true });
const root = fs.mkdtempSync(path.join(dir, "connection-"));
Object.assign(process.env, {
  USERPROFILE: root,
  HOME: root,
  APPDATA: root,
  RELAY_DATA: root,
});
const s = require("../App/Storage.cjs"),
  b = require("../App/Binding.cjs"),
  conn = require("../App/Connection.cjs");
const config = '\uFEFFmodel = "test"\r\n# keep comments\r\n[project]\r\ntrusted = true\r\n';
let registered = false;
function startup(mode) {
  if (mode === "check") return registered;
  registered = mode === "register";
  return true;
}
test.before(() => {
  s.write(path.join(root, ".codex", "auth.json"), { tokens: { access_token: "desktop-fixture" } });
  s.write(s.rosterFile, { version: 1, accounts: [{ ref: s.newRef(), enabled: true, sealed: "fixture" }] });
  s.atomic(b.config, config);
});
test("unknown bindings and foreign startup commands cannot be overwritten", () => {
  const state = b.create(60000);
  for (const input of [
    'model_provider = "custom"\n',
    'openai_base_url = "https://example.invalid"',
    "# Multi Codex route v1\n",
    'experimental_realtime_ws_base_url = "http://127.0.0.1:4545"',
  ])
    assert.throws(() => b.plan(input, state));
  assert.throws(() => b.plan(config, { ...state, program: path.join(root, "other.exe") }));
  assert.throws(() => b.plan(config, { ...state, port: 3 }));
  assert.throws(() => b.detach(b.block(state.port + 1) + config, state));
  const planned = b.plan(config, state);
  assert.equal(b.detach(planned.next, state), config);
  assert.equal(b.readConfig(), config);
});
test("a failed start or registry verification leaves the original config, no leaked listener and no binding", async () => {
  await assert.rejects(() =>
    conn.connect(false, {
      startup,
      launch: async () => {
        throw Error("fixture failure");
      },
    }),
  );
  assert(!fs.existsSync(s.bindingFile));
  assert(!registered);
  assert.equal(b.readConfig(), config);
  let state;
  await assert.rejects(() =>
    conn.connect(false, {
      startup: (mode) => {
        if (mode === "register") {
          state = s.read(s.bindingFile);
          throw Error("fixture startup error");
        }
        return false;
      },
    }),
  );
  assert(!fs.existsSync(s.bindingFile));
  assert(!(await conn.health(state)));
  assert.equal(b.readConfig(), config);
});
test("detached router survives its caller, repairs in place and restores the exact prior desktop bytes", async (t) => {
  t.after(async () => {
    const state = s.read(s.bindingFile, null);
    if (state) await conn.health(state, true);
  });
  await conn.connect(false, { startup });
  const state = s.read(s.bindingFile);
  assert.equal(await conn.route(), "Connected");
  assert(registered);
  const first = s.read(s.statusFile).pid;
  assert.notEqual(first, process.pid);
  await conn.connect(true, { startup });
  assert.equal(s.read(s.statusFile).pid, first);
  assert.equal(await conn.upgradeWhenIdle(startup), false);
  const snapshot = s.read(s.statusFile);
  assert.equal(snapshot.maxRequestBytes, 512 * 1024 * 1024);
  assert.equal(conn.needsUpgrade({ ...snapshot, maxRequestBytes: 1024 * 1024 * 1024 }), false);
  assert.equal(conn.needsUpgrade({ ...snapshot, activeRefs: undefined }), true);
  // A 5.1.1 router has activity tracking but still rejects large image turns.
  delete snapshot.maxRequestBytes;
  s.write(s.statusFile, { ...snapshot, active: 1 });
  assert.equal(await conn.upgradeWhenIdle(startup), false);
  s.write(s.statusFile, { ...snapshot, sockets: 1 });
  assert.equal(await conn.upgradeWhenIdle(startup), false);
  s.write(s.statusFile, snapshot);
  assert.equal(await conn.upgradeWhenIdle(startup), true);
  assert.equal(await conn.route(), "Connected");
  assert.notEqual(s.read(s.statusFile).pid, first);
  assert.deepEqual(s.read(s.statusFile).activeRefs, []);
  assert.equal(s.read(s.statusFile).maxRequestBytes, 512 * 1024 * 1024);
  assert.equal(await conn.upgradeWhenIdle(startup), false);
  assert.equal(await conn.health(state, true), true);
  assert.equal(await conn.route(), "Offline");
  await conn.connect(true, { startup });
  assert.equal(await conn.route(), "Connected");
  assert.notEqual(s.read(s.statusFile).pid, first);
  assert.equal(s.read(s.bindingFile).port, state.port);
  await conn.direct({ startup });
  assert.equal(await conn.route(), "Direct");
  assert(!registered);
  assert.equal(b.readConfig(), config);
  assert(!(await conn.health(state)));
});

test("foreign provider settings are preserved even if a local profile is available", () => {
  const state = b.create(49876);
  for (const key of ["model_provider", "openai_base_url", "experimental_realtime_ws_base_url"]) {
    const custom = "# third party provider\n" + key + ' = "custom"\n';
    assert.throws(() => b.plan(custom, state));
    assert.throws(() => b.detach(custom, state));
  }
});
