"use strict";
const WS = require("ws");
const { target, outgoing, messageUsage, observe, incoming, headerUsage } = require("./Transport.cjs");
// Each frame is reassembled and parsed in memory. Allow large image turns
// without increasing the response or realtime audio queue limits.
const maxPayload = 256 * 1024 * 1024;
const responseLimit = 64 * 1024 * 1024;
const queued = 96 * 1024 * 1024;
function reject(socket, status) {
  const reason = {
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    429: "Too Many Requests",
    503: "Unavailable",
  };
  if (!socket.destroyed)
    socket.end(
      "HTTP/1.1 " +
        status +
        " " +
        (reason[status] || "Error") +
        "\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
    );
}
function connect(url, session, headers, observeUsage) {
  const dest = new URL(url);
  dest.protocol = dest.protocol === "https:" ? "wss:" : "ws:";
  return new Promise((resolve, reject) => {
    const socket = new WS(dest, {
      headers: outgoing(headers, session.grant),
      handshakeTimeout: 15000,
      followRedirects: false,
      perMessageDeflate: false,
      maxPayload: responseLimit,
      autoPong: true,
    });
    let mirror = {};
    socket.once("upgrade", (response) => {
      mirror = incoming(response.headers);
      const q = headerUsage(response.headers);
      if (q) void observe(session.account, q, observeUsage)?.catch(() => {});
    });
    socket.once("unexpected-response", (_, response) => {
      response.resume();
      socket.terminate();
      reject(
        Object.assign(Error("Upstream did not accept connection."), {
          status: response.statusCode,
          retry: response.headers["retry-after"],
        }),
      );
    });
    socket.on("error", reject);
    socket.once("open", () => resolve({ socket, mirror }));
  });
}
function frame(data) {
  if (data.length > maxPayload) return {};
  try {
    // Large histories can be many megabytes. Hold only protocol fields until
    // delivery and never store prompts, output or continuation identifiers.
    const msg = JSON.parse(data);
    return {
      type: msg.type,
      previous: !!msg.previous_response_id,
      status: Number(msg.status || msg.status_code),
      code: msg.error?.code,
      generate: msg.generate !== false,
    };
  } catch {
    return {};
  }
}
function sockets(server, { upstream, isAllowed, choose, mark, rejectAccount, onUsage, change, accepting }) {
  const hub = new WS.WebSocketServer({ noServer: true, maxPayload, perMessageDeflate: false });
  const responseHeaders = new WeakMap();
  hub.on("headers", (headers, req) => {
    for (const [k, v] of Object.entries(responseHeaders.get(req) || {})) {
      if (/^x-(?:codex|request-id|oai|turn)/.test(k) && typeof v === "string" && !/[\r\n]/.test(v))
        headers.push(k + ": " + v);
    }
  });
  server.on("upgrade", async (req, raw, head) => {
    raw.on("error", () => raw.destroy());
    const url = target("WS", req.url, upstream);
    if (!accepting()) return reject(raw, 503);
    if (!isAllowed(req)) return reject(raw, 401);
    if (!url || req.method !== "GET" || !req.headers["sec-websocket-key"]) return reject(raw, 404);
    const realtime = /\/realtime/.test(url.pathname);
    let current, peer;
    async function start(skip = new Set(), selected) {
      for (;;) {
        const session = selected || (await choose({ skip }));
        selected = undefined;
        try {
          const opened = await connect(url, session, req.headers, onUsage);
          return { ...opened, session };
        } catch (e) {
          if (![401, 429].includes(e.status) || skip.has(session.account.ref)) throw e;
          // No data was sent during the handshake. It is safe to try another eligible seat.
          skip.add(session.account.ref);
          await rejectAccount(session.account, e.status, e.retry);
        }
      }
    }
    try {
      current = await start();
      if (raw.destroyed || !accepting()) {
        current.socket.terminate();
        return;
      }
      responseHeaders.set(req, current.mirror);
      hub.handleUpgrade(req, raw, head, (client) => {
        peer = client;
      });
      if (!peer) {
        current.socket.terminate();
        return;
      }
    } catch (error) {
      current?.socket.terminate();
      return reject(raw, error.status === 429 ? 429 : 503);
    }
    change(1);
    let active = 0,
      pending = 0,
      ended = false,
      serial = Promise.resolve();
    const accepted = [],
      running = [];
    let updates = Promise.resolve(),
      needsContext = false;
    const requestQueue = realtime ? queued : maxPayload + 1024 * 1024;
    const send = (to, data, binary) => {
      const limit = to === peer ? queued : requestQueue;
      if (to.readyState !== WS.OPEN || to.bufferedAmount + data.length > limit) throw Error("Backpressure");
      to.send(data, { binary }, (err) => {
        if (err) close();
      });
    };
    function close() {
      if (ended) return;
      ended = true;
      for (const finish of running.splice(0)) finish?.();
      for (const s of [peer, current.socket]) {
        if (s.readyState === WS.OPEN) s.close(1000);
        else if (s.readyState === WS.CONNECTING) s.terminate();
      }
      change(-1);
    }
    function listen(link) {
      const { socket, session } = link;
      socket.on("message", (data, binary) => {
        if (ended || current !== link) return;
        try {
          if (!realtime && !binary) {
            const msg = frame(data);
            if (msg.type === "response.created" && accepted.length) {
              const generated = accepted.shift();
              running.push(generated ? mark(session) : null);
            }
            if (
              [
                "response.completed",
                "response.failed",
                "response.cancelled",
                "response.incomplete",
                "error",
              ].includes(msg.type)
            ) {
              if (accepted.length === active && accepted.length) {
                const generated = accepted.shift();
                if (generated && msg.type === "response.completed") mark(session)();
              }
              running.shift()?.();
              active = Math.max(0, active - 1);
            }
            const usage =
              msg.type === "codex.rate_limits" || msg.type === "rate_limits.updated"
                ? messageUsage(data)
                : null;
            if (usage) updates = updates.then(() => observe(session.account, usage, onUsage)).catch(() => {});
            const status =
              msg.status || (["usage_limit_reached", "rate_limit_exceeded"].includes(msg.code) ? 429 : 0);
            if (msg.type === "error" && [401, 403, 429].includes(status))
              updates = updates.then(() => rejectAccount(session.account, status)).catch(() => {});
          }
          send(peer, data, binary);
        } catch {
          close();
        }
      });
      socket.on("error", () => {
        if (current === link) close();
      });
      socket.on("close", () => {
        if (current === link) close();
      });
    }
    listen(current);
    if (realtime) mark(current.session);
    peer.once("close", close);
    peer.on("error", close);
    async function forward(data, binary) {
      if (ended) return;
      const msg = !realtime && !binary ? frame(data) : {};
      if (msg.type === "response.create") {
        await updates;
        const pick = await choose();
        if (ended) return;
        if (
          pick.account.ref !== current.session.account.ref ||
          pick.grant.access !== current.session.grant.access
        ) {
          if (active) {
            // An overlapping lane cannot evict an answer in progress.
            send(
              peer,
              JSON.stringify({
                type: "error",
                status: 409,
                error: {
                  type: "invalid_request_error",
                  code: "response_in_progress",
                  message: "Finish the active response before changing workspaces.",
                },
              }),
              false,
            );
            return;
          }
          const old = current;
          const fresh = await start(new Set(), pick);
          if (ended) {
            fresh.socket.terminate();
            return;
          }
          current = fresh;
          listen(current);
          old.socket.close();
          needsContext = true;
        }
        if (needsContext && msg.previous) {
          // A cached response ID is scoped to its upstream socket. Ask the
          // official client for full input instead of replaying a partial prompt.
          send(
            peer,
            JSON.stringify({
              type: "error",
              status: 400,
              error: {
                type: "invalid_request_error",
                code: "previous_response_not_found",
                param: "previous_response_id",
                message: "The previous response is unavailable on this connection. Send full context.",
              },
            }),
            false,
          );
          return;
        }
        needsContext = false;
        active++;
        accepted.push(msg.generate);
      }
      send(current.socket, data, binary);
    }
    peer.on("message", (data, binary) => {
      pending += data.length;
      if (pending > requestQueue) return close();
      serial = serial
        .then(() => forward(data, binary))
        .catch((e) => {
          if (e.status === 429 && peer.readyState === WS.OPEN) {
            peer.send(
              JSON.stringify({
                type: "error",
                status: 429,
                error: {
                  type: "rate_limit_error",
                  code: "usage_limit_reached",
                  message: "No eligible workspace. Check Multi Codex.",
                },
              }),
            );
          } else close();
        })
        .finally(() => {
          pending -= data.length;
        });
    });
  });
  return hub;
}
module.exports = { sockets };
