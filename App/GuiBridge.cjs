"use strict";
const fs = require("fs"),
  path = require("path"),
  { spawnSync } = require("child_process");
const { root, profiles } = require("./Paths.cjs"),
  desktop = path.join(process.env.USERPROFILE, ".codex");
const { observer, shared, reports } = require("./Paths.cjs");
const threshold = require("./Threshold.cjs");
function lastUsed() {
  try {
    const s = JSON.parse(
      fs.readFileSync(path.join(profiles, "app-bind", "runtime-rotation-app-bind-status.json"), "utf8"),
    );
    return Number.isInteger(s.lastAccountIndex) ? s.lastAccountIndex : -1;
  } catch {
    return -1;
  }
}
const conn = require("./Connection.cjs");
const manager = path.join(__dirname, "node_modules", "codex-multi-auth", "scripts", "codex-multi-auth.js");
function run(...args) {
  const env = {
    ...process.env,
    CODEX_HOME: args[0] === "rotation" ? desktop : path.join(profiles, "Codex"),
    CODEX_MULTI_AUTH_APP_BIND_CODEX_HOME: desktop,
    CODEX_MULTI_AUTH_DIR: profiles,
    CODEX_MULTI_AUTH_CONFIG_PATH: path.join(profiles, "config.json"),
    CODEX_MULTI_AUTH_ENFORCE_CLI_FILE_AUTH_STORE: "0",
    CODEX_MULTI_AUTH_RUNTIME_ROTATION_PROXY: "0",
  };
  const r = spawnSync(process.execPath, [manager, ...args], {
    env,
    cwd: root,
    encoding: "utf8",
    timeout: 95000,
    windowsHide: true,
  });
  if (r.status !== 0) throw Error("Manager command failed. Check your connection and refresh.");
  return r.stdout;
}
function limits() {
  return JSON.parse(run("limits", "--json"));
}
async function route() {
  const f = path.join(desktop, "config.toml");
  if (!fs.existsSync(f) || !fs.readFileSync(f, "utf8").includes("# codex-multi-auth native provider begin"))
    return "Direct";
  return (await conn.connected()) ? "Connected" : "Offline";
}
function row(a) {
  const q = a.quota || {},
    pct = (w) => (Number.isFinite(w?.usedPercent) ? Math.max(0, Math.min(100, 100 - w.usedPercent)) : -1);
  return {
    id: a.index,
    plan: q.planType === "team" ? "Business" : q.planType === "plus" ? "Plus" : q.planType || "Unknown",
    short: pct(q.primary),
    week: pct(q.secondary),
    shortReset: q.primary?.resetAtMs || 0,
    weekReset: q.secondary?.resetAtMs || 0,
    updated: q.updatedAt || 0,
    ready: !!a.enabled && q.status === 200 && pct(q.primary) > 0 && (!q.secondary || pct(q.secondary) > 0),
  };
}
async function main() {
  const [op, num] = process.argv.slice(2);
  let message = "";
  const order = require("./Order.cjs"),
    night = require("./Night.cjs");
  if (observer) return monitor(op);
  if (op === "dashboard") return night.dashboard();
  if (!fs.existsSync(path.join(profiles, "openai-codex-accounts.json")) && ["status", "refresh"].includes(op))
    return { route: await route(), threshold: 5, pin: -1, routed: -1, rows: [] };
  if (op === "added") {
    await threshold.seed();
    run("check", "accounts");
  } else if (op === "order") {
    await order.configure(num, limits());
    message = "Workspace order saved.";
  } else if (op === "refresh") {
    try {
      run("check", "accounts");
    } catch {
      message = "Refresh failed. Showing cached usage until the next check.";
    }
  } else if (op === "threshold") {
    await threshold.set(Number(num));
    message = "Switching threshold saved for both usage windows.";
  } else if (op === "automatic") {
    if ((await route()) !== "Connected") throw Error("Reconnect before enabling automatic switching.");
    if (!limits().accounts.some((a) => a.enabled)) throw Error("No enabled workspaces available.");
    if ((await threshold.read()) === 0) await threshold.set(5);
    run("unpin");
  } else if (op === "switch") {
    if (!/^\d+$/.test(num) || (await route()) !== "Connected") throw Error("Reconnect before switching.");
    run("check", "accounts");
    const info = limits(),
      all = info.accounts.map(row);
    await order.describe(all, info);
    const target = all.find((x) => x.id === Number(num));
    if (
      !target?.valid ||
      !target?.ready ||
      target.excluded ||
      target.disabled ||
      Date.now() - target.updated > 180000 ||
      (await route()) !== "Connected"
    )
      throw Error("No fresh allowance available. Selection unchanged.");
    const floor = await threshold.read();
    if (floor > 0 && (target.short <= floor || (target.week >= 0 && target.week <= floor)))
      throw Error("Workspace has reached the switching threshold.");
    run("switch", String(target.id + 1));
    if (limits().selection.pinnedIndex !== target.id)
      throw Error("Selection could not be verified. Refresh to check.");
    message = "Workspace selected for new Codex requests.";
  } else if (op === "direct") {
    conn.validatePaths();
    if ((await route()) !== "Direct") run("rotation", "unbind-app");
    if ((await route()) !== "Direct") throw Error("Could not verify Direct mode.");
    message = "Direct mode restored. Quit and reopen ChatGPT.";
  } else if (op === "repair" || op === "reconnect") {
    const info = limits();
    if (
      !info.accounts.some(
        (a) => a.enabled && (info.selection.pinnedIndex === null || a.index === info.selection.pinnedIndex),
      )
    )
      throw Error("No enabled workspace selected.");
    message = await conn.connect(op === "repair");
  } else if (op !== "status" && op !== "sync") throw Error("Unknown action.");
  const data = limits();
  if (op === "automatic" && data.selection.pinnedIndex !== null)
    throw Error("Automatic switching could not be verified.");
  const link = await route(),
    floor = await threshold.read(),
    rows = data.accounts.map(row);
  await order.describe(rows, data);
  const failed = op === "refresh" && !!message;
  if (failed)
    for (const r of rows) {
      r.valid = false;
      r.ready = false;
    }
  if (op !== "status" && !failed) {
    const watch = await require("./ResetWatch.cjs").apply(data, rows, floor, link, op === "refresh");
    if (!message && watch.waiting)
      message =
        "All workspaces are at their limits. Waiting for fresh allowance before choosing a workspace.";
    else if (!message && watch.preferred >= 0)
      message =
        "Workspace #" +
        (watch.preferred + 1) +
        " recovered after all workspaces reached their limits. Automatic switching is still on.";
  }
  const result = {
    failed,
    route: link,
    threshold: floor,
    routed: lastUsed(),
    pin: data.selection.pinnedIndex ?? -1,
    rows,
    message,
  };
  if (op === "refresh" || op === "added") {
    try {
      result.events = await night.observe(
        result,
        JSON.parse(
          fs.readFileSync(path.join(root, "GUI", "preferences.json"), "utf8").replace(/^\uFEFF/, ""),
        ),
        conn.restartStopped,
      );
    } catch {
      result.message = "Usage updated. Overnight monitoring failed. Check the Reports folder.";
    }
  }
  return result;
}
main()
  .then(enrich)
  .then((x) => console.log(JSON.stringify(x)))
  .catch((e) =>
    console.log(
      JSON.stringify({
        error: /^[A-Z][a-z A-Z.,'-]+$/.test(e.message)
          ? e.message
          : "Manager unavailable. Check your installation and retry.",
      }),
    ),
  );

function json(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}
// In companion mode the CLI isn't run, even for a status read.
async function monitor(op) {
  if (!["status", "refresh", "dashboard"].includes(op))
    throw Error("Exit the classic switcher before taking control.");
  const latest = json(path.join(reports, "observations.json"), {}).samples?.at(-1);
  const pin = json(path.join(profiles, "openai-codex-accounts.json"), {}).pinnedAccountIndex;
  return {
    route: await route(),
    routed: lastUsed(),
    pin: pin ?? -1,
    threshold: latest?.threshold ?? 5,
    rows: latest?.rows ?? [],
    failed: !!latest?.failed,
  };
}
function enrich(result) {
  const history = json(path.join(reports, "observations.json"), {});
  const dash = require("./Night.cjs").dashboard();
  const names = shared ? json(path.join(shared, "Names.json"), []) : [];
  const events = (history.events || []).slice(-300).map(({ t, kind, msg }) => ({ t, kind, msg }));
  const series = (history.samples || [])
    .slice(-4500)
    .map((s) => [s.t, s.routed, s.rows.map((r) => [r.id, r.valid ? r.short : -1, r.valid ? r.week : -1])]);
  return {
    ...result,
    observer,
    shared: !!shared,
    names,
    series,
    history: events,
    report: dash.report,
    forecast: dash.forecast,
    tasks: dash.tasks,
  };
}
