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
  RELAY_MANAGER: "",
});
const s = require("../App/Storage.cjs"),
  b = require("../App/Binding.cjs"),
  conn = require("../App/Connection.cjs");
const old = path.join(root, "manager"),
  stateFile = path.join(old, "Profiles/app-bind/runtime-rotation-app-bind.json");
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
    "# codex-multi-auth native provider begin\n",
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
test("migration accepts only the known native block and archives the old launcher without running it", () => {
  const port = 56001,
    url = b.base(port),
    startup = "@echo off\nREM " + stateFile + " local-fixture script-fixture";
  s.write(stateFile, {
    host: "127.0.0.1",
    nativeOpenai: true,
    port,
    baseUrl: url,
    startupPath: b.oldLauncher,
    configPath: b.config,
    statePath: stateFile,
    identityToken: "local-fixture",
    routerScriptPath: "script-fixture",
  });
  const original =
    [
      "# codex-multi-auth native provider begin",
      'model_provider = "openai"',
      'openai_base_url = "' + url + '"',
      'experimental_realtime_ws_base_url = "' + url + '" # codex-multi-auth realtime sideband',
      "# codex-multi-auth native provider end",
      "",
    ].join("\n") + "# user text\n";
  const state = b.create(56002);
  s.atomic(b.config, original);
  s.atomic(b.oldLauncher, "unrelated");
  assert.throws(() => b.plan(original, state, old));
  s.atomic(b.oldLauncher, startup);
  const { next, launcher } = b.plan(original, state, old);
  assert.equal(launcher, startup);
  s.atomic(b.config, original + "# change");
  assert.throws(() => b.commit(original, next, launcher));
  assert.equal(b.readConfig(), original + "# change");
  assert(fs.existsSync(b.oldLauncher));
  s.atomic(b.config, original);
  b.commit(original, next, launcher);
  assert(!fs.existsSync(b.oldLauncher));
  assert.equal(b.detach(b.readConfig(), state), "# user text\n");
  const backups = fs
    .readdirSync(b.restoreDir, { recursive: true })
    .filter((f) => f.endsWith("router-startup.backup"));
  assert(backups.length);
  assert.equal(fs.readFileSync(path.join(b.restoreDir, backups.at(-1)), "utf8"), startup);
});
