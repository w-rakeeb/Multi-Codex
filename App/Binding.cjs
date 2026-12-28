"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { read, atomic } = require("./Storage.cjs");
const { profiles } = require("./Paths.cjs");
const { desktop } = require("./Transport.cjs");
const config = path.join(desktop, "config.toml");
const executable = path.join(__dirname, "..", "Multi Codex.exe");
const restoreDir = path.join(profiles, "Recovery");
const stamp = "# Multi Codex route v1";
const end = "# End Multi Codex route";
const oldStart = "# codex-multi-auth native provider begin";
const oldEnd = "# codex-multi-auth native provider end";
const oldLauncher = path.join(
  process.env.APPDATA,
  "Microsoft",
  "Windows",
  "Start Menu",
  "Programs",
  "Startup",
  "Codex Multi Auth Runtime Router.cmd",
);
function same(a, b) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  );
}
function create(port) {
  return { version: 1, port, secret: randomBytes(32).toString("hex"), program: executable };
}
function validBinding(b) {
  return (
    !!b &&
    b.version === 1 &&
    Number.isInteger(b.port) &&
    b.port > 1023 &&
    b.port < 65536 &&
    typeof b.secret === "string" &&
    /^[a-f0-9]{64}$/.test(b.secret) &&
    same(b.program, executable)
  );
}
const base = (port) => "http://127.0.0.1:" + port;
function block(port, eol = "\n") {
  return [
    stamp,
    'model_provider = "openai"',
    'openai_base_url = "' + base(port) + '"',
    'experimental_realtime_ws_base_url = "' + base(port) + '"',
    end,
    "",
  ].join(eol);
}
function readConfig() {
  try {
    return fs.readFileSync(config, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return "";
    throw e;
  }
}
function bound(text, b) {
  return (
    validBinding(b) &&
    text
      .replace(/^\uFEFF/, "")
      .replaceAll("\r\n", "\n")
      .startsWith(block(b.port))
  );
}
function split(text) {
  return {
    bom: text.startsWith("\uFEFF") ? "\uFEFF" : "",
    eol: text.includes("\r\n") ? "\r\n" : "\n",
    body: text.replace(/^\uFEFF/, ""),
  };
}
function detach(text, b) {
  if (!bound(text, b)) throw Error("The router settings changed outside Multi Codex. No changes made.");
  const { bom, eol, body } = split(text);
  if (!body.startsWith(block(b.port, eol))) throw Error("Check the desktop configuration first.");
  return bom + body.slice(block(b.port, eol).length);
}
// One-time input adapter. Never execute a script or a path from imported data.
// Only retire the exact native-provider block, after verifying its owner.
function legacy(text, dir) {
  const { bom, eol, body } = split(text);
  if (!body.startsWith(oldStart) || !dir) throw Error("A different app controls desktop routing.");
  const file = path.join(dir, "Profiles", "app-bind", "runtime-rotation-app-bind.json");
  const state = read(file);
  const expected = [
    oldStart,
    'model_provider = "openai"',
    'openai_base_url = "' + base(state.port) + '"',
    'experimental_realtime_ws_base_url = "' + base(state.port) + '" # codex-multi-auth realtime sideband',
    oldEnd,
    "",
  ].join(eol);
  if (
    !state.nativeOpenai ||
    state.host !== "127.0.0.1" ||
    !Number.isInteger(state.port) ||
    state.port < 1024 ||
    state.port > 65535 ||
    state.baseUrl !== base(state.port) ||
    !same(state.configPath, config) ||
    !same(state.startupPath, oldLauncher) ||
    !same(state.statePath, file) ||
    !body.startsWith(expected)
  )
    throw Error("Unrecognized desktop settings. No changes made.");
  let launcher;
  if (fs.existsSync(oldLauncher)) {
    launcher = fs.readFileSync(oldLauncher, "utf8");
    if (
      !launcher.startsWith("@echo off") ||
      !launcher.includes(state.statePath) ||
      !state.identityToken ||
      !launcher.includes(state.identityToken) ||
      !launcher.includes(state.routerScriptPath)
    )
      throw Error("Another app owns router startup. No changes made.");
  }
  return { direct: bom + body.slice(expected.length), launcher };
}
function plan(original, binding, source) {
  if (!validBinding(binding)) throw Error("Unknown router installation.");
  let direct = original,
    launcher;
  if (bound(original, binding)) return { next: original };
  if (original.includes(oldStart)) ({ direct, launcher } = legacy(original, source));
  if (
    direct.includes(stamp) ||
    direct.includes(end) ||
    direct.includes(oldStart) ||
    /^(?:\s*)["']?(?:openai_base_url|model_provider|experimental_realtime_ws_base_url)["']?\s*=/im.test(
      direct,
    )
  )
    throw Error("Custom provider settings found. Use direct mode there before connecting.");
  const { bom, eol, body } = split(direct);
  return { next: bom + block(binding.port, eol) + body, launcher };
}
function commit(original, next, launcher) {
  if (next === original && !launcher) return;
  const folder = path.join(restoreDir, String(Date.now()) + "-" + randomBytes(4).toString("hex"));
  fs.mkdirSync(folder, { recursive: true });
  atomic(path.join(folder, "config.toml.backup"), original);
  if (launcher) atomic(path.join(folder, "router-startup.backup"), launcher);
  if (readConfig() !== original || (launcher && fs.readFileSync(oldLauncher, "utf8") !== launcher))
    throw Error("Desktop configuration changed. Please retry.");
  if (fs.existsSync(config) && fs.lstatSync(config).isSymbolicLink())
    throw Error("Linked desktop configuration is read only.");
  try {
    atomic(config, next);
    if (readConfig() !== next) throw Error("Could not verify routing configuration.");
    if (launcher) {
      if (fs.readFileSync(oldLauncher, "utf8") !== launcher || fs.lstatSync(oldLauncher).isSymbolicLink())
        throw Error("Startup changed. Please retry.");
      fs.unlinkSync(oldLauncher);
    }
  } catch (e) {
    if (readConfig() === next) atomic(config, original);
    throw e;
  }
}
module.exports = {
  validBinding,
  create,
  executable,
  readConfig,
  block,
  bound,
  plan,
  detach,
  commit,
  config,
  stamp,
  oldStart,
  oldLauncher,
  restoreDir,
  base,
};
