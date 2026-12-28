"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { profiles, observer } = require("./Paths.cjs");

const rosterFile = path.join(profiles, "workspaces.json");
const quotaFile = path.join(profiles, "allowances.json");
const rulesFile = path.join(profiles, "routing.json");
const statusFile = path.join(profiles, "router-status.json");
const bindingFile = path.join(profiles, "connection.json");
const isRef = (s) => typeof s === "string" && /^[0-9a-f]{24}$/.test(s);
const newRef = () => randomBytes(12).toString("hex");
function read(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    if (error.code === "ENOENT" && arguments.length > 1) return fallback;
    throw error;
  }
}
function atomic(file, text) {
  if (observer) throw Error("This folder is read only.");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + "." + newRef() + ".part";
  try {
    fs.writeFileSync(temp, text, { flag: "wx", mode: 0o600, flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
const write = (file, obj) => atomic(file, JSON.stringify(obj));
// Short, cross-process transactions shared by the host worker, probe and router.
// Reap an interrupted writer only after the owner process has actually exited.
async function locked(file, fn, timeout = 12000) {
  if (observer) throw Error("This folder is read only.");
  const lock = file + ".lock";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const start = Date.now();
  const ticket = process.pid + ":" + newRef();
  for (;;) {
    try {
      fs.writeFileSync(lock, ticket, { flag: "wx", mode: 0o600 });
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (Date.now() - start > timeout) throw Error("Another change is still running. Please retry.");
      try {
        const stamp = fs.statSync(lock).mtimeMs;
        if (Date.now() - stamp > 2000) {
          const old = fs.readFileSync(lock, "utf8");
          const pid = Number(old.split(":")[0]);
          let gone = old === "";
          if (Number.isSafeInteger(pid) && pid > 0) {
            try {
              process.kill(pid, 0);
            } catch (err) {
              gone = err.code === "ESRCH";
            }
          }
          if (gone && fs.readFileSync(lock, "utf8") === old && fs.statSync(lock).mtimeMs === stamp)
            fs.unlinkSync(lock);
        }
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      await delay(15 + Math.floor(Math.random() * 20));
    }
  }
  try {
    return await fn();
  } finally {
    if (fs.readFileSync(lock, "utf8") === ticket) fs.unlinkSync(lock);
  }
}
function roster() {
  const state = read(rosterFile, { version: 1, accounts: [], pinnedAccountIndex: null });
  const { accounts, pinnedAccountIndex: pin } = state;
  if (
    state.version !== 1 ||
    !Array.isArray(accounts) ||
    accounts.some((a) => !isRef(a?.ref)) ||
    new Set(accounts.map((a) => a.ref)).size !== accounts.length ||
    (pin != null && (!Number.isInteger(pin) || !accounts[pin]))
  )
    throw Error("Workspace data is inconsistent. Restore your backup before continuing.");
  return state;
}
function updateRoster(fn) {
  return locked(rosterFile, () => {
    const db = roster();
    const result = fn(db);
    if (result?.then) throw Error("Workspace edit must complete locally.");
    write(rosterFile, db);
    return result;
  });
}
function current() {
  const status = read(statusFile, {});
  if (!status.lastRef) return -1;
  return roster().accounts.findIndex((a) => a.ref === status.lastRef);
}
module.exports = {
  read,
  write,
  atomic,
  locked,
  roster,
  updateRoster,
  newRef,
  isRef,
  current,
  rosterFile,
  rulesFile,
  quotaFile,
  statusFile,
  bindingFile,
};
