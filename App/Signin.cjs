"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { profiles } = require("./Paths.cjs");
const { isRef, read } = require("./Storage.cjs");
const { parseGrant, saveLogin } = require("./Vault.cjs");
const { readUsage } = require("./Usage.cjs");

// Use the official app-server for the browser, PKCE, callback and token exchange.
// Never point a sign-in attempt at the user's desktop home. Only the parent
// application sees the pending URL, over its private, one-line stdout pipe.
async function login({
  client,
  target = "",
  signal,
  publish,
  launch = spawn,
  verify = readUsage,
  commit = saveLogin,
}) {
  if (!client || (target && !isRef(target))) throw Error("Invalid sign-in request.");
  fs.mkdirSync(profiles, { recursive: true });
  const dir = fs.mkdtempSync(path.join(profiles, ".login-"));
  let child,
    lines,
    id,
    finished = false;
  try {
    fs.writeFileSync(
      path.join(dir, "config.toml"),
      'cli_auth_credentials_store = "file"\n[analytics]\nenabled = false\n',
    );
    const env = { ...process.env, CODEX_HOME: dir };
    for (const k of Object.keys(env))
      if (/^(OPENAI_|CHATGPT_|CODEX_(?!HOME$)|RUST_LOG|RUST_BACKTRACE)/i.test(k)) delete env[k];
    child = launch(client, ["app-server", "--listen", "stdio://"], {
      cwd: dir,
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const send = (v) => child.stdin.write(JSON.stringify(v) + "\n");
    child.stdin.on("error", () => {});
    lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    function cancel() {
      if (id && !finished) send({ id: 3, method: "account/login/cancel", params: { loginId: id } });
      lines.close();
      child.stdin.end();
    }
    child.on("error", () => lines.close());
    signal.addEventListener("abort", cancel, { once: true });
    signal.throwIfAborted();
    send({
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "multi_codex", title: "Multi Codex", version: "5.0.0" },
        capabilities: { experimentalApi: false },
      },
    });
    try {
      for await (const line of lines) {
        const event = JSON.parse(line);
        if (event.error) throw Error("Could not sign in.");
        if (event.id === 1) {
          send({ method: "initialized", params: {} });
          send({ id: 2, method: "account/login/start", params: { type: "chatgpt" } });
        } else if (event.id === 2 && !id) {
          const { loginId, authUrl } = event.result;
          const url = new URL(authUrl);
          if (
            !loginId ||
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            url.port ||
            !["auth.openai.com", "auth.chatgpt.com", "chatgpt.com"].includes(url.hostname)
          )
            throw Error("Unexpected sign-in response.");
          id = loginId;
          publish(url.href);
        } else if (id && event.method === "account/login/completed" && event.params?.loginId === id) {
          if (!event.params.success) throw Error("Sign-in cancelled.");
          finished = true;
          break;
        }
      }
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    signal.throwIfAborted();
    if (!finished) throw Error("Sign-in ended.");
    const grant = parseGrant(read(path.join(dir, "auth.json")).tokens);
    await verify(grant);
    signal.throwIfAborted();
    return await commit(grant, target);
  } finally {
    lines?.close();
    if (child?.pid && child.exitCode == null && child.signalCode == null) {
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 1600);
      try {
        await once(child, "exit");
      } catch {
      } finally {
        clearTimeout(timer);
      }
    }
    // This directory was created above, never taken from a config file or the renderer.
    if (path.dirname(dir) === profiles && /^\.login-[a-zA-Z0-9]{6}$/.test(path.basename(dir)))
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
if (require.main === module) {
  const controller = new AbortController();
  process.stdin.resume();
  process.stdin.once("end", () => controller.abort());
  login({
    client: process.env.MULTI_CODEX_CLIENT,
    target: process.argv[2],
    signal: controller.signal,
    publish: (url) => process.stdout.write(url + "\n"),
  })
    .then((ref) => process.stdout.write(ref + "\n"))
    .catch((e) => {
      process.exitCode = e.message?.startsWith("That sign-in") ? 3 : 1;
    })
    .finally(() => process.stdin.destroy());
}
module.exports = { login };
