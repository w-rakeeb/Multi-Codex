"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  net = require("node:net");
const { spawnSync } = require("node:child_process");
const { root, profiles, shared } = require("./Paths.cjs");
const desktop = path.join(process.env.USERPROFILE, ".codex");
const manager = path.join(__dirname, "node_modules", "codex-multi-auth", "scripts", "codex-multi-auth.js");
const startup = path.join(
  process.env.APPDATA,
  "Microsoft",
  "Windows",
  "Start Menu",
  "Programs",
  "Startup",
  "Codex Multi Auth Runtime Router.cmd",
);
const config = path.join(desktop, "config.toml");
const statePath = path.join(profiles, "app-bind", "runtime-rotation-app-bind.json");
const statusPath = path.join(profiles, "app-bind", "runtime-rotation-app-bind-status.json");
const read = (f) => fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "");
const same = (a, b) => a && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
function command(...args) {
  const env = {
    ...process.env,
    CODEX_HOME: desktop,
    CODEX_MULTI_AUTH_APP_BIND_CODEX_HOME: desktop,
    CODEX_MULTI_AUTH_DIR: profiles,
    CODEX_MULTI_AUTH_CONFIG_PATH: path.join(profiles, "config.json"),
    CODEX_MULTI_AUTH_ENFORCE_CLI_FILE_AUTH_STORE: "0",
    CODEX_MULTI_AUTH_RUNTIME_ROTATION_PROXY: "0",
  };
  const result = spawnSync(process.execPath, [manager, "rotation", ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 90000,
    windowsHide: true,
  });
  if (result.status !== 0) throw Error("Manager could not complete " + args[0] + ".");
}
function validatePaths() {
  for (const file of [statePath, path.join(path.dirname(statePath), "codex-config-backup.json")]) {
    if (!fs.existsSync(file)) continue;
    const s = JSON.parse(read(file));
    if (!same(s.configPath, config) || (s.startupPath && !same(s.startupPath, startup)))
      throw Error("Unexpected desktop path. No changes made.");
  }
  if (
    fs.existsSync(config) &&
    read(config).includes("# codex-multi-auth native provider begin") &&
    !fs.existsSync(statePath)
  )
    throw Error("Another router owns this desktop.");
  if (fs.existsSync(startup) && !read(startup).toLowerCase().includes(statePath.toLowerCase()))
    throw Error("Another router owns the startup file.");
}
function writeStartup() {
  const raw = read(startup);
  if (!raw.includes(statePath) || !raw.startsWith("@echo off")) throw Error("Unrecognized startup file.");
  const header = [
    "@echo off",
    "setlocal",
    'set "CODEX_HOME=%USERPROFILE%\\.codex"',
    'set "CODEX_MULTI_AUTH_DIR=' + profiles + '"',
    'set "CODEX_MULTI_AUTH_RUNTIME_ROTATION_PROXY=0"',
  ].join("\r\n");
  fs.writeFileSync(startup, raw.replace("@echo off", header));
}
async function connected() {
  try {
    const s = JSON.parse(read(statePath)),
      t = JSON.parse(read(statusPath));
    if (
      !s.nativeOpenai ||
      !s.identityToken ||
      s.identityToken !== t.identityToken ||
      s.baseUrl !== t.baseUrl ||
      t.state !== "running" ||
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(t.baseUrl)
    )
      return false;
    if (
      !read(config).includes('openai_base_url = "' + t.baseUrl + '"') ||
      !read(startup).includes("CODEX_MULTI_AUTH_DIR=" + profiles + '"')
    )
      return false;
    process.kill(t.pid, 0);
    return await new Promise((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port: Number(new URL(t.baseUrl).port) });
      const finish = (v) => {
        socket.destroy();
        resolve(v);
      };
      socket.setTimeout(2000, () => finish(false));
      socket.once("error", () => finish(false));
      socket.once("connect", () => finish(true));
    });
  } catch {
    return false;
  }
}
async function connect(repair = false) {
  validatePaths();
  if (!repair && (await connected())) return "Already connected. No changes or restart needed.";
  if (
    repair &&
    (fs.existsSync(statePath) ||
      (fs.existsSync(config) && read(config).includes("# codex-multi-auth native provider begin")))
  )
    command("unbind-app");
  try {
    command("bind-app", "--native");
    writeStartup();
    if (!(await connected())) throw Error("Router check failed.");
  } catch (err) {
    try {
      validatePaths();
      command("unbind-app");
      if (read(config).includes("# codex-multi-auth native provider begin")) throw Error();
    } catch {
      throw Error("Could not verify recovery. Run Restore Direct.cmd before reopening ChatGPT.");
    }
    throw Error(err.message + " Direct mode restored. Quit and reopen ChatGPT.");
  }
  return (
    (repair ? "Repaired" : "Reconnected") + ". Quit ChatGPT completely and reopen it to load the connection."
  );
}
module.exports = { connect, connected, validatePaths };

async function restartStopped() {
  validatePaths();
  const s = JSON.parse(read(statePath)),
    t = JSON.parse(read(statusPath));
  const script = path.join(
    shared &&
      same(
        s.routerScriptPath,
        path.join(shared, "App", "node_modules", "codex-multi-auth", "scripts", "codex-app-router.js"),
      )
      ? path.join(shared, "App")
      : __dirname,
    "node_modules",
    "codex-multi-auth",
    "scripts",
    "codex-app-router.js",
  );
  const log = path.join(profiles, "app-bind", "runtime-rotation-app-router.log");
  if (
    !s.nativeOpenai ||
    !s.identityToken ||
    s.identityToken !== t.identityToken ||
    s.baseUrl !== t.baseUrl ||
    s.host !== "127.0.0.1" ||
    !Number.isInteger(s.port) ||
    s.baseUrl !== "http://127.0.0.1:" + s.port ||
    !same(s.routerScriptPath, script) ||
    !(
      same(s.nodePath, process.execPath) ||
      (shared && same(s.nodePath, path.join(process.env.ProgramFiles, "nodejs", "node.exe")))
    ) ||
    !same(s.statusPath, statusPath) ||
    !same(s.logPath, log) ||
    !read(config).includes('openai_base_url = "' + s.baseUrl + '"') ||
    !read(startup).includes(statePath) ||
    !Number.isInteger(t.pid) ||
    t.pid <= 0
  )
    return false;
  try {
    process.kill(t.pid, 0);
    return false;
  } catch (e) {
    if (e.code !== "ESRCH") return false;
  }
  const free = await new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(s.port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
  if (!free) return false;
  const child = require("child_process").spawn(
    process.execPath,
    [
      script,
      "--port",
      String(s.port),
      "--status",
      statusPath,
      "--identity-token",
      s.identityToken,
      "--state",
      statePath,
      "--log",
      log,
      "--max-log-bytes",
      "1048576",
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        CODEX_HOME: desktop,
        CODEX_MULTI_AUTH_DIR: profiles,
        CODEX_MULTI_AUTH_RUNTIME_ROTATION_PROXY: "0",
      },
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    },
  );
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", resolve);
  });
  child.unref();
  return true;
}
module.exports.restartStopped = restartStopped;
