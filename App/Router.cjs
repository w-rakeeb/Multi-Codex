"use strict";
const http = require("node:http");
const https = require("node:https");
const { pipeline } = require("node:stream");
const { once } = require("node:events");
const { createHmac } = require("node:crypto");
const {
  target,
  outgoing,
  incoming,
  authorized,
  matches,
  observeSSE,
  headerUsage,
  observe,
} = require("./Transport.cjs");
const { read, write, bindingFile, statusFile } = require("./Storage.cjs");
const { sockets } = require("./Sockets.cjs");
const usage = require("./Usage.cjs");
const { next } = require("./Select.cjs");
const { validBinding } = require("./Binding.cjs");

// Full histories include base64 image data. Retain one copy in memory for
// explicit pre-execution retries only. Do not spill private input to disk.
const MiB = 1024 * 1024;
const maxBody = 512 * MiB;
const maxBuffered = 768 * MiB;
const localMessages = {
  413: "This request exceeds Multi Codex’s 512 MiB limit, including chat history. Try fewer images or a fresh chat.",
  429: "No eligible workspace. Check usage in Multi Codex.",
  503: "Multi Codex is busy. Wait for other uploads to finish and try again.",
};
function fail(res, status) {
  if (res.headersSent || res.destroyed) return res.destroy();
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(
    JSON.stringify({
      error: {
        type: status === 429 ? "rate_limit_error" : "request_error",
        message: localMessages[status] || "Multi Codex could not serve this request.",
      },
    }),
  );
}
function proof(secret, nonce) {
  return createHmac("sha256", secret).update(nonce).digest("hex");
}
function forward(url, headers, method, { parts, size }, client) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    if (size) headers["content-length"] = size;
    const request = transport.request(url, { method, headers, timeout: 180000 }, (response) => {
      // A service may reject the headers before reading a large body.
      request.off("drain", pump);
      if (!request.writableEnded) {
        request.shouldKeepAlive = false;
        request.end();
      }
      resolve(response);
    });
    const abort = () => request.destroy(Error("Cancelled"));
    client.once("close", abort);
    request.on("timeout", abort);
    request.on("error", reject);
    request.once("close", () => client.off("close", abort));
    if (client.destroyed) {
      request.destroy();
      return reject(Error("Cancelled"));
    }
    let index = 0;
    function pump() {
      while (index < parts.length) {
        if (!request.write(parts[index++])) {
          request.once("drain", pump);
          return;
        }
      }
      request.end();
    }
    pump();
  });
}
async function startRouter({
  port,
  secret,
  upstream,
  bearer,
  choose = next,
  rejectAccount = usage.rejected,
  onUsage = usage.save,
  publish = () => {},
  previous = {},
}) {
  if (!secret || (upstream && !/^http:\/\/127\.0\.0\.1:\d+$/.test(upstream)))
    throw Error("Invalid router target.");
  let buffered = 0;
  let stopping = false,
    busy = 0,
    socketCount = 0;
  const status = {
    state: "starting",
    pid: process.pid,
    started: Date.now(),
    lastRef: previous.lastRef || null,
    lastAccountIndex: previous.lastAccountIndex ?? -1,
    requests: 0,
    rotations: 0,
    checks: 0,
    sockets: 0,
    active: 0,
    activeRefs: [],
    maxRequestBytes: maxBody,
  };
  function report() {
    status.active = busy;
    status.sockets = socketCount;
    try {
      publish({ ...status });
    } catch {}
  }
  const running = new Map();
  function mark({ account, index }) {
    if (status.lastRef && account.ref !== status.lastRef) status.rotations++;
    status.requests++;
    status.lastRef = account.ref;
    status.lastAccountIndex = index;
    status.usedAt = Date.now();
    const token = Symbol();
    running.set(token, account.ref);
    status.activeRefs = [...running.values()];
    report();
    return () => {
      if (running.delete(token)) {
        status.activeRefs = [...running.values()];
        report();
      }
    };
  }
  const isAllowed = (req) => authorized(req, port, bearer);
  const server = http.createServer({ maxHeaderSize: 65536, headersTimeout: 12000, requestTimeout: 120000 });
  server.on("clientError", (_, socket) => socket.destroy());
  server.on("connect", (_, socket) => socket.destroy());
  server.on("request", (req, res) => {
    res.on("error", () => res.destroy());
    if (
      req.socket.remoteAddress !== "127.0.0.1" ||
      req.headers.host !== "127.0.0.1:" + port ||
      req.headers.origin ||
      req.headers["sec-fetch-site"]
    )
      return fail(res, 403);
    if (req.method === "GET" && /^\/_multi\/health\/[a-f0-9]{32}$/.test(req.url)) {
      const nonce = req.url.split("/").pop();
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ proof: proof(secret, nonce), state: status.state, pid: process.pid }));
    }
    if (
      req.method === "POST" &&
      req.url === "/_multi/stop" &&
      matches(req.headers["x-multi-proof"], proof(secret, "stop"))
    ) {
      if (busy || socketCount) return fail(res, 409);
      res.end("ok");
      stop();
      return;
    }
    if (stopping) return fail(res, 503);
    if (!isAllowed(req)) return fail(res, 401);
    const url = target(req.method, req.url, upstream);
    if (!url) return fail(res, 404);
    busy++;
    report();
    res.once("close", () => {
      busy--;
      report();
    });
    proxy(req, res, url).catch((err) => fail(res, err.status === 429 ? 429 : 502));
  });
  async function proxy(req, res, url) {
    const body = { parts: [], size: 0 };
    function refuse(code) {
      res.setHeader("connection", "close");
      req.resume();
      fail(res, code);
    }
    if (Number(req.headers["content-length"]) > maxBody) return refuse(413);
    try {
      for await (const data of req.iterator({ destroyOnReturn: false })) {
        if (req.method === "GET") return refuse(400);
        if (body.size + data.length > maxBody) return refuse(413);
        if (buffered + data.length > maxBuffered) return refuse(503);
        buffered += data.length;
        body.size += data.length;
        body.parts.push(data);
      }
      await dispatch(req, res, url, body);
    } finally {
      // Once a response starts, even a long SSE stream needs no replay buffer.
      buffered -= body.size;
      body.parts.length = 0;
    }
  }
  async function dispatch(req, res, url, body) {
    const skip = new Set();
    for (;;) {
      if (res.destroyed) return;
      const session = await choose({ skip });
      const { account, grant } = session;
      if (skip.has(account.ref)) return fail(res, 429);
      const response = await forward(url, outgoing(req.headers, grant), req.method, body, res);
      const code = response.statusCode;
      if (code >= 300 && code < 400 && code !== 304) {
        response.resume();
        return fail(res, 502);
      }
      if ([401, 403, 429].includes(code)) {
        await rejectAccount(account, code, response.headers["retry-after"]);
        // Retry only an explicit pre-execution rejection. Never duplicate a
        // stream, an ambiguous disconnect, or an accepted POST.
        if (code !== 403 && (req.method === "GET" || /\/responses(?:\/compact)?$/.test(url.pathname))) {
          response.resume();
          skip.add(account.ref);
          continue;
        }
      }
      if (code >= 200 && code < 300) {
        const q = headerUsage(response.headers);
        if (q) void observe(account, q, onUsage)?.catch(() => {});
        if (req.method === "POST") {
          const complete = mark(session);
          if (res.destroyed) complete();
          else res.once("close", complete);
        } else {
          status.checks++;
          report();
        }
        if (response.headers["content-type"]?.includes("text/event-stream"))
          response.on("data", observeSSE(account, onUsage));
      }
      res.writeHead(code, incoming(response.headers));
      pipeline(response, res, () => {});
      return;
    }
  }
  const hub = sockets(server, {
    upstream,
    isAllowed,
    choose,
    mark,
    rejectAccount,
    onUsage,
    accepting: () => !stopping,
    change: (n) => {
      socketCount += n;
      report();
    },
  });
  function stop(force = false) {
    if (stopping) return;
    stopping = true;
    status.state = "stopping";
    report();
    server.close(() => {
      status.state = "stopped";
      report();
    });
    if (force) {
      for (const peer of hub.clients) peer.terminate();
      server.closeAllConnections();
    }
  }
  server.listen({ host: "127.0.0.1", port, exclusive: true });
  await once(server, "listening");
  port = server.address().port;
  status.port = port;
  status.state = "running";
  report();
  return { server, status, stop, port };
}
async function run() {
  const binding = read(bindingFile);
  if (!validBinding(binding)) throw Error("Invalid router binding.");
  const prev = read(statusFile, {});
  const router = await startRouter({
    port: binding.port,
    secret: binding.secret,
    previous: prev,
    publish: (v) => write(statusFile, v),
  });
  // Direct mode removes startup immediately. Keep an existing stream alive
  // until it drains, then retire this listener without interrupting the client.
  const retire = setInterval(() => {
    try {
      if (read(bindingFile, {}).retired && !router.status.active && !router.status.sockets) router.stop();
    } catch {}
  }, 5000);
  retire.unref();
  router.server.once("close", () => clearInterval(retire));
  process.on("SIGTERM", () => router.stop());
  process.on("SIGINT", () => router.stop());
}
if (require.main === module)
  run().catch(() => {
    process.exitCode = 1;
  });
module.exports = { startRouter, proof, maxBody };
