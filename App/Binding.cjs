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
function plan(original, binding) {
  if (!validBinding(binding)) throw Error("Unknown router installation.");
  const direct = original;
  if (bound(original, binding)) return { next: original };

  if (
    direct.includes(stamp) ||
    direct.includes(end) ||
    /^(?:\s*)["']?(?:openai_base_url|model_provider|experimental_realtime_ws_base_url)["']?\s*=/im.test(
      direct,
    )
  )
    throw Error("Custom provider settings found. Use direct mode there before connecting.");
  const { bom, eol, body } = split(direct);
  return { next: bom + block(binding.port, eol) + body };
}
function commit(original, next) {
  if (next === original) return;
  const folder = path.join(restoreDir, String(Date.now()) + "-" + randomBytes(4).toString("hex"));
  fs.mkdirSync(folder, { recursive: true });
  atomic(path.join(folder, "config.toml.backup"), original);

  if (readConfig() !== original) throw Error("Desktop configuration changed. Please retry.");
  if (fs.existsSync(config) && fs.lstatSync(config).isSymbolicLink())
    throw Error("Linked desktop configuration is read only.");
  try {
    atomic(config, next);
    if (readConfig() !== next) throw Error("Could not verify routing configuration.");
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

  restoreDir,
  base,
};
