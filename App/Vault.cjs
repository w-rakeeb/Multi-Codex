"use strict";
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { roster, rosterFile, quotaFile, write, read, locked, newRef, isRef } = require("./Storage.cjs");
const application = path.join(__dirname, "..", "Multi Codex.exe");

// Only the private stdio pipe carries a grant. Neither command lines nor the UI
// protocol contain credentials. Windows DPAPI binds each blob to user + seat.
function transform(mode, entries) {
  if (!entries.length) return [];
  const child = spawnSync(application, ["--vault-" + mode], {
    input: JSON.stringify(entries),
    encoding: "utf8",
    windowsHide: true,
    timeout: 10000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (child.status !== 0) throw Error("Windows could not unlock the workspace. Sign in again.");
  const data = JSON.parse(child.stdout);
  if (data.length !== entries.length) throw Error("Invalid vault response.");
  return data;
}
function seal(ref, grant) {
  return transform("seal", [{ ref, value: Buffer.from(JSON.stringify(grant)).toString("base64") }])[0];
}
const memo = new Map();
function unlock(accounts) {
  const missing = accounts.filter((a) => a.sealed && memo.get(a.ref)?.sealed !== a.sealed);
  if (!missing.length) return;
  const opened = transform(
    "open",
    missing.map((a) => ({ ref: a.ref, value: a.sealed })),
  );
  for (const [i, a] of missing.entries()) {
    memo.delete(a.ref);
    if (!opened[i]) continue;
    const grant = JSON.parse(Buffer.from(opened[i], "base64").toString("utf8"));
    if (a.identity === fingerprint(grant)) memo.set(a.ref, { sealed: a.sealed, grant });
  }
}
function session(account) {
  unlock([account]);
  const value = memo.get(account.ref);
  if (!value || !account.sealed || value.sealed !== account.sealed)
    throw Object.assign(Error("Sign in again to use this workspace."), { status: 401 });
  return value.grant;
}
const fingerprint = (g) =>
  createHash("sha256")
    .update(JSON.stringify([g.workspace, g.user]))
    .digest("hex");
// Claims here are identity hints for local deduplication, never a substitute for
// an authenticated OpenAI request. The grant must match its declared workspace.
function parseGrant(tokens) {
  const access = tokens?.access_token,
    refresh = tokens?.refresh_token;
  if (
    typeof access !== "string" ||
    typeof refresh !== "string" ||
    !refresh ||
    access.split(".").length !== 3 ||
    /[\r\n]/.test(access)
  )
    throw Error("Invalid sign-in.");
  const claim = JSON.parse(Buffer.from(access.split(".")[1], "base64url").toString("utf8"));
  const auth = claim["https://api.openai.com/auth"];
  const workspace = auth?.chatgpt_account_id,
    user = auth?.chatgpt_user_id || auth?.user_id || claim.sub;
  if (
    !/^[A-Za-z0-9_.:-]{1,180}$/.test(workspace || "") ||
    !user ||
    (tokens.account_id && tokens.account_id !== workspace) ||
    !/^https:\/\/auth\.openai\.com\/?$/.test(claim.iss) ||
    !/^[a-zA-Z0-9_.-]{5,128}$/.test(claim.client_id || "") ||
    !Number.isFinite(claim.exp)
  )
    throw Error("Check the workspace and sign in with Codex again.");
  return { access, refresh, workspace, user, client: claim.client_id, expires: claim.exp * 1000 };
}
function record(grant, ref = newRef(), protect = seal) {
  return { ref, identity: fingerprint(grant), enabled: true, sealed: protect(ref, grant) };
}
async function saveLogin(grant, target = "", protect = seal) {
  const saved = await locked(rosterFile, () => {
    const db = roster();
    const id = fingerprint(grant);
    const old = db.accounts.find((a) => a.identity === id);
    if (target && (!isRef(target) || !old || old.ref !== target))
      throw Error("That sign-in belongs to a different workspace. No changes saved.");
    const result = record(grant, old?.ref, protect);
    if (old) Object.assign(old, result);
    else db.accounts.push(result);
    write(rosterFile, db);
    return result.ref;
  });
  await locked(quotaFile, () => {
    const cache = read(quotaFile, { byRef: {} });
    if (cache.byRef[saved]) {
      delete cache.byRef[saved];
      write(quotaFile, cache);
    }
  });
  return saved;
}
// Serialise token rotation across independent probes and the router. A second
// caller reuses the first refresh. A late answer cannot undo removal or re-login.
async function validGrant(ref, { rejected, request = fetch, open = session, protect = seal } = {}) {
  const find = () => {
    const seat = roster().accounts.find((a) => a.ref === ref && a.enabled !== false && a.sealed);
    if (!seat) throw Object.assign(Error("Workspace is signed out."), { status: 401 });
    return seat;
  };
  const due = (grant) => grant.expires <= Date.now() + 120000 || (rejected && grant.access === rejected);
  const first = open(find());
  if (!due(first)) return first;
  return locked(
    rosterFile + "." + ref,
    async () => {
      const seat = find(),
        grant = open(seat);
      if (!due(grant)) return grant;
      const response = await request("https://auth.openai.com/oauth/token", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          grant_type: "refresh_token",
          client_id: grant.client,
          refresh_token: grant.refresh,
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw Object.assign(Error("Session renewal failed."), {
          status: [400, 401, 403].includes(response.status) ? 401 : 503,
        });
      }
      const tokens = await response.json();
      const next = parseGrant({
        ...tokens,
        account_id: grant.workspace,
        refresh_token: tokens.refresh_token || grant.refresh,
      });
      if (fingerprint(next) !== seat.identity || next.expires <= Date.now())
        throw Error("Sign-in changed during renewal.");
      const sealed = protect(ref, next);
      return locked(rosterFile, () => {
        const db = roster(),
          current = db.accounts.find((a) => a.ref === ref);
        if (current?.sealed !== seat.sealed) return open(find());
        current.sealed = sealed;
        write(rosterFile, db);
        memo.set(ref, { sealed, grant: next });
        return next;
      });
    },
    25000,
  );
}
module.exports = { parseGrant, record, saveLogin, unlock, validGrant, session, fingerprint };
