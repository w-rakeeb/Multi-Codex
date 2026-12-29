"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn, spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { root } = require("./Paths.cjs");
const { read, write, locked, bindingFile, statusFile, roster } = require("./Storage.cjs");
const b = require("./Binding.cjs");
const { proof, maxBody } = require("./Router.cjs");
const { desktopBearer, matches } = require("./Transport.cjs");

async function health(state, stop = false) {
  if (!b.validBinding(state)) return false;
  return new Promise((resolve) => {
    const nonce = randomBytes(16).toString("hex");
    const request = http.request(
      {
        host: "127.0.0.1",
        port: state.port,
        agent: false,
        method: stop ? "POST" : "GET",
        path: stop ? "/_multi/stop" : "/_multi/health/" + nonce,
        headers: stop ? { "x-multi-proof": proof(state.secret, "stop") } : {},
        signal: AbortSignal.timeout(1600),
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
          if (data.length > 1024) request.destroy();
        });
        res.on("error", () => resolve(false));
        res.on("end", () => {
          try {
            if (stop) return resolve(res.statusCode === 200 && data === "ok");
            const result = JSON.parse(data);
            resolve(
              res.statusCode === 200 &&
                result.state === "running" &&
                matches(result.proof, proof(state.secret, nonce)),
            );
          } catch {
            resolve(false);
          }
        });
      },
    );
    request.on("error", () => resolve(false));
    request.end();
  });
}
async function route() {
  const text = b.readConfig();

  if (!text.includes(b.stamp)) return "Direct";
  const state = read(bindingFile, null);
  return b.bound(text, state) && (await health(state)) ? "Connected" : "Offline";
}
async function free(port = 0) {
  const socket = net.createServer();
  socket.listen({ host: "127.0.0.1", port, exclusive: true });
  await once(socket, "listening");
  const actual = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return actual;
}
function startup(mode) {
  const child = spawnSync(b.executable, ["--router-" + mode], {
    windowsHide: true,
    timeout: 12000,
    stdio: "ignore",
  });
  if (child.status === 0) return true;
  if (mode === "check" && child.status === 2) return false;
  throw Error("Could not verify router startup. Check the installation path.");
}
async function launch(state) {
  if (!b.validBinding(state)) throw Error("Unexpected router settings.");
  await free(state.port);
  const child = spawn(process.execPath, [path.join(__dirname, "Router.cjs")], {
    env: { ...process.env, RELAY_DATA: root },
    cwd: root,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  await once(child, "spawn");
  child.unref();
  for (let attempt = 0; attempt < 60; attempt++) {
    await delay(100);
    if (await health(state)) return;
    if (child.exitCode !== null) break;
  }
  throw Error("Could not start the Multi Codex router.");
}
async function connect(repair = false, hooks = {}) {
  const register = hooks.startup || startup;
  const boot = hooks.launch || launch;

  return locked(
    bindingFile,
    async () => {
      if (!desktopBearer()) throw Error("Sign in to the Codex desktop app first.");
      if (!roster().accounts.some((a) => a.enabled !== false && a.sealed))
        throw Error("Sign in to a workspace first.");
      const orig = b.readConfig(),
        prior = read(bindingFile, null);
      const state = prior || b.create(await free());
      if (!b.validBinding(state)) throw Error("Check the router installation path.");

      const { next } = b.plan(orig, state);
      const running = await health(state),
        registered = register("check");
      if (running && registered && !state.retired && orig === next)
        return "Router verified. No restart needed.";
      let started = false,
        added = false;
      try {
        if (!prior || state.retired) write(bindingFile, { ...state, retired: false });
        if (!running) {
          await boot(state);
          started = true;
        }
        if (!(await health(state))) throw Error("Router health check failed.");
        if (!registered) {
          register("register");
          added = true;
        }
        if (!register("check")) throw Error("Router startup verification failed.");
        b.commit(orig, next);
      } catch (e) {
        if (prior?.retired) write(bindingFile, prior);
        if (added) register("unregister");
        if (started) await health(state, true);
        if (!prior && !b.bound(b.readConfig(), state)) fs.rmSync(bindingFile, { force: true });
        throw e;
      }

      if (orig === next) return "Router restored on the existing port.";
      return "Multi Codex is connected. Quit and reopen Codex to use the new router.";
    },
    25000,
  );
}
async function direct(hooks = {}) {
  const register = hooks.startup || startup;
  return locked(bindingFile, async () => {
    const orig = b.readConfig(),
      state = read(bindingFile, null);
    if (!b.bound(orig, state)) {
      if (orig.includes(b.stamp)) throw Error("Another configuration owns this connection.");
      return "Already in direct mode.";
    }
    const next = b.detach(orig, state);
    const registered = register("check");
    if (registered) register("unregister");
    try {
      b.commit(orig, next);
    } catch (e) {
      if (registered) register("register");
      throw e;
    }
    write(bindingFile, { ...state, retired: true });
    if (await health(state)) await health(state, true);
    return "Direct mode restored. Reopen Codex to finish disconnecting.";
  });
}
// Update older engines only after both HTTP requests and WebSockets drain.
// Accept newer capabilities to avoid a downgrade loop.
function needsUpgrade(state) {
  return !Array.isArray(state.activeRefs) || !(state.maxRequestBytes >= maxBody);
}
async function upgradeWhenIdle(register = startup) {
  const candidate = () => {
    const state = read(statusFile, {});
    return state.state === "running" && state.active === 0 && state.sockets === 0 && needsUpgrade(state);
  };
  if (!candidate()) return false;
  return locked(bindingFile, async () => {
    const state = read(bindingFile, null);
    if (!candidate() || state?.retired || !b.bound(b.readConfig(), state) || !register("check")) return false;
    if (!(await health(state)) || !(await health(state, true))) return false;
    for (let i = 0; i < 40; i++) {
      if (read(statusFile, {}).state === "stopped") break;
      await delay(50);
    }
    await launch(state);
    return true;
  });
}
async function restartStopped() {
  return locked(bindingFile, async () => {
    const state = read(bindingFile, null);
    if (state?.retired || !b.bound(b.readConfig(), state) || (await health(state)) || !startup("check"))
      return false;
    await launch(state);
    return true;
  });
}
module.exports = { connect, route, health, direct, restartStopped, upgradeWhenIdle, needsUpgrade, launch };
if (require.main === module)
  restartStopped().catch(() => {
    process.exitCode = 1;
  });
