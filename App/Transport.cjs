"use strict";
const { timingSafeEqual } = require("node:crypto");
const path = require("node:path");
const { read } = require("./Storage.cjs");
const { normalize, headerUsage, save } = require("./Usage.cjs");
const desktop = path.join(process.env.USERPROFILE, ".codex");
const destination = "https://chatgpt.com/backend-api/codex";
const rules = {
  GET: /^\/(?:models|usage\/me|responses\/[A-Za-z0-9_-]+|realtime\/calls\/[A-Za-z0-9_-]+)$/,
  POST: /^\/(?:responses(?:\/(?:compact|input_tokens|[A-Za-z0-9_-]+\/cancel))?|compact|memories\/(?:summarize|create)|realtime\/calls(?:\/[A-Za-z0-9_-]+\/(?:accept|reject|hangup))?|images\/generations|search|sessions?)$/,
  WS: /^\/(?:responses|realtime(?:\/calls\/[A-Za-z0-9_-]+)?)$/,
};
function target(method, raw, upstream = destination) {
  if (
    typeof raw !== "string" ||
    raw.length > 8192 ||
    !raw.startsWith("/") ||
    /[\\#\x00-\x1f]/.test(raw) ||
    !Object.hasOwn(rules, method)
  )
    return;
  const [p] = raw.split("?");
  const route = p.replace(/^\/v1\//, "/");
  if (!rules[method].test(route)) return;
  const url = new URL(upstream + route + raw.slice(p.length));
  for (const key of url.searchParams.keys())
    if (/^(?:access_token|api_key|token|authorization)$/i.test(key)) return;
  return url;
}
function matches(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function desktopBearer() {
  const raw = read(path.join(desktop, "auth.json"), {});
  return raw.tokens?.access_token || "";
}
function authorized(req, port, bearer = desktopBearer) {
  if (
    req.socket.remoteAddress !== "127.0.0.1" ||
    req.headers.host !== "127.0.0.1:" + port ||
    req.headers.origin ||
    req.headers["sec-fetch-site"] ||
    req.headers["proxy-authorization"]
  )
    return false;
  try {
    const value = bearer();
    return !!value && matches(req.headers.authorization, "Bearer " + value);
  } catch {
    return false;
  }
}
// Never relay the desktop credential, cookies, connection headers, workspace,
// proxy headers, or an arbitrary Host supplied by the local client.
function outgoing(headers, grant) {
  const selected = {
    authorization: "Bearer " + grant.access,
    "chatgpt-account-id": grant.workspace,
    "accept-encoding": "identity",
    "user-agent": "Multi-Codex/5.0",
  };
  for (const [k, v] of Object.entries(headers)) {
    if (
      /^(accept|content-type|content-encoding|user-agent|originator|version|openai-beta|session_id|conversation_id|thread_id|traceparent|tracestate|x-request-id|x-client-request-id|x-codex-[a-z0-9-]+|x-openai-[a-z0-9-]+|x-oai-[a-z0-9-]+|x-turn-id|x-client-version|x-stainless-[a-z0-9-]+)$/i.test(
        k,
      ) &&
      !/(auth|cookie|token|api-key|account-id|organization|project-id|host|forwarded)/i.test(k)
    )
      selected[k] = v;
  }
  return selected;
}
function incoming(headers) {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([k, v]) =>
        v != null &&
        /^(?:content-(?:type|length|encoding|disposition)|cache-control|date|retry-after|location|openai-processing-ms|openai-version|x-request-id|x-codex-[a-z0-9-]+|x-ratelimit-[a-z0-9-]+|x-oai-[a-z0-9-]+|x-turn-id|x-model-[a-z0-9-]+)$/.test(
          k,
        ) &&
        (k !== "location" || /^\/(?:v1\/)?realtime\/calls\/[a-zA-Z0-9_-]+$/.test(v)),
    ),
  );
}
function observe(account, value, onUsage = save) {
  if (!value) return;
  return onUsage(account, value, value.updatedAt, { live: true });
}
function messageUsage(data) {
  if (!data || Buffer.byteLength(data) > 256 * 1024) return;
  try {
    const msg = JSON.parse(data);
    if (msg.type === "codex.rate_limits" || msg.type === "rate_limits.updated") return normalize(msg);
  } catch {}
}
function observeSSE(account, onUsage = save) {
  let tail = "",
    skipping = false;
  return (data) => {
    const lines = (tail + data.toString()).split("\n");
    tail = lines.pop();
    for (const line of lines) {
      if (!skipping && line.startsWith("data:")) {
        const usage = messageUsage(line.slice(5));
        if (usage) void observe(account, usage, onUsage)?.catch(() => {});
      }
      skipping = false;
    }
    if (tail.length > 256 * 1024) {
      tail = "";
      skipping = true;
    }
  };
}
module.exports = {
  desktop,
  destination,
  target,
  desktopBearer,
  matches,
  authorized,
  outgoing,
  incoming,
  messageUsage,
  observeSSE,
  observe,
  headerUsage,
};
