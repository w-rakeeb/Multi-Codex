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
const { limits, row, fresh, canPin, series: makeSeries } = require("./Snapshot.cjs");
async function route() {
  const f = path.join(desktop, "config.toml");
  if (!fs.existsSync(f) || !fs.readFileSync(f, "utf8").includes("# codex-multi-auth native provider begin"))
    return "Direct";
  return (await conn.connected()) ? "Connected" : "Offline";
}
async function main() {
  const [op, num] = process.argv.slice(2);
  let message = "";
  const order = require("./Order.cjs"),
    night = require("./Night.cjs");
  if (observer) return monitor(op);
  if (op === "dashboard") return night.dashboard();
  if (
    !fs.existsSync(path.join(profiles, "openai-codex-accounts.json")) &&
    ["status", "refresh", "live"].includes(op)
  )
    return { route: await route(), threshold: 5, pin: -1, routed: -1, rows: [] };
  if (op === "added") {
    await threshold.seed();
    run("check", "accounts");
  } else if (op === "order") {
    await order.configure(num, await limits());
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
    if (!(await limits()).accounts.some((a) => a.enabled)) throw Error("No enabled workspaces available.");
    if ((await threshold.read()) === 0) await threshold.set(5);
    run("unpin");
  } else if (op === "switch") {
    const [index, reference] = String(num).split(":");
    if (!/^\d+$/.test(index) || (await route()) !== "Connected") throw Error("Reconnect before switching.");
    const targetAt = async () => {
      const info = await limits(),
        a = info.accounts[Number(index)];
      if (!a || (a.ref && a.ref !== reference) || (reference && reference !== a.ref))
        throw Error("Workspace changed. Refresh before switching.");
      const target = row(a);
      await order.describe([target], info);
      return target;
    };
    let target = await targetAt();
    if (!fresh(target) || !target.valid) {
      run("check", "accounts");
      target = await targetAt();
    }
    if (!canPin(target) || (await route()) !== "Connected")
      throw Error("No fresh allowance above the threshold. Selection unchanged.");
    run("switch", String(target.id + 1));
    const verified = await limits();
    if (verified.selection.pinnedIndex !== target.id || verified.accounts[target.id]?.ref !== target.ref)
      throw Error("Selection could not be verified. Refresh to check.");
    message = "Workspace selected for new Codex requests.";
  } else if (op === "direct") {
    conn.validatePaths();
    if ((await route()) !== "Direct") run("rotation", "unbind-app");
    if ((await route()) !== "Direct") throw Error("Could not verify Direct mode.");
    message = "Direct mode restored. Quit and reopen ChatGPT.";
  } else if (op === "repair" || op === "reconnect") {
    const info = await limits();
    if (
      !info.accounts.some(
        (a) => a.enabled && (info.selection.pinnedIndex === null || a.index === info.selection.pinnedIndex),
      )
    )
      throw Error("No enabled workspace selected.");
    message = await conn.connect(op === "repair");
  } else if (op !== "status" && op !== "sync" && op !== "live") throw Error("Unknown action.");
  const data = await limits();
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
  if (op !== "status" && op !== "live" && !failed) {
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
  if (process.argv[2] === "live" && !observer)
    return { ...result, live: true, names: shared ? json(path.join(shared, "Names.json"), []) : [] };
  const history = json(path.join(reports, "observations.json"), {samples:[],events:[]});
  const dash = require("./Night.cjs").dashboard(history);
  const names = shared ? json(path.join(shared, "Names.json"), []) : [];
  const events = (history.events || []).slice(-300).map(({ t, kind, msg }) => ({ t, kind, msg }));
  const series = makeSeries(history.samples || [], result.rows || []);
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
