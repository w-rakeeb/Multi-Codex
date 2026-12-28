"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const { root, observer, shared, reports } = require("./Paths.cjs");
const storage = require("./Storage.cjs");
const { current: lastUsed, roster, rosterFile } = storage;
const threshold = require("./Threshold.cjs");
const conn = require("./Connection.cjs");
const { route } = conn;
const { limits, row, fresh, canPin, series: makeSeries } = require("./Snapshot.cjs");
const { refresh } = require("./Usage.cjs");
async function main(op, num) {
  // Network probes run independently of this serialized local command stream.
  const checked = op === "checked";
  if (checked) op = "refresh";
  let message = "";
  const order = require("./Order.cjs"),
    night = require("./Night.cjs");
  if (observer) return monitor(op);
  async function restoreAuto() {
    if ((await threshold.read()) === 0) await threshold.set(5);
    const prior = await limits();
    const pinned = prior.accounts[prior.selection.pinnedIndex];
    const visible = prior.accounts.map(row);
    await order.describe(visible, prior);
    if (!visible.some((r) => !r.disabled && !r.excluded)) throw Error("Include a workspace in Auto first.");
    const previous = visible.find((r) => r.id === pinned?.index && r.excluded);
    if (previous) await order.manualAccess(prior, previous, false);
    try {
      await require("./Pin.cjs").select(prior, null);
    } catch (e) {
      if (previous && (await limits()).selection.pinnedIndex === previous.id)
        await order.manualAccess(prior, previous, true);
      throw e;
    }
  }
  const using = op === "use" || op === "useAuto";
  if (op === "dashboard") return night.dashboard();
  if (!fs.existsSync(rosterFile) && ["status", "refresh", "live"].includes(op))
    return { route: await route(), threshold: 5, pin: -1, routed: -1, rows: [] };
  if (op === "import") {
    const accurate = await require("./Import.cjs").importProfiles(num);
    message = accurate
      ? "Order and sign-ins imported. Choose Reconnect when ready."
      : "Sign-ins imported. Review your order and threshold before connecting.";
  } else if (op === "forgetProfile") {
    const current = roster();
    const index = current.accounts.findIndex((a) => a.ref === num);
    if (index < 0 || !storage.isRef(num)) throw Error("Workspace changed. Refresh before removing.");
    if (current.pinnedAccountIndex === index) throw Error("Unpin this workspace before removing it.");
    const { rows } = await require("./Select.cjs").snapshotRows();
    if ((await route()) !== "Direct" && !rows.some((r) => r.id !== index && !r.disabled && !r.excluded))
      throw Error("Choose direct mode or include another workspace in Auto first.");
    await storage.updateRoster((db) => {
      if (db.accounts[index]?.ref !== num || db.pinnedAccountIndex !== current.pinnedAccountIndex)
        throw Error("Workspace selection changed. Refresh before removing.");
      db.accounts.splice(index, 1);
      if (db.pinnedAccountIndex > index) db.pinnedAccountIndex--;
    });
    await require("./Policy.cjs").update((db) => {
      delete db.accounts[num];
      const rules = Object.values(db.accounts).sort((a, b) => position(a) - position(b));
      function position(r) {
        return Number(r.tags.find((t) => t.startsWith("switcher-slot-"))?.slice(14)) || 999;
      }
      const ordered = rows.some((r) => r.rank > 1);
      rules.forEach((r, i) => {
        r.tags = r.tags.filter((t) => !t.startsWith("switcher-slot-") && !t.startsWith("switcher-rank-"));
        const rank = ordered ? Math.min(9, i + 1) : 1;
        r.tags.push("switcher-slot-" + (i + 1), "switcher-rank-" + rank);
        if (r.priority) r.priority = rank;
      });
      return { dirty: true };
    });
    await storage.locked(storage.quotaFile, () => {
      const cache = storage.read(storage.quotaFile, { byRef: {} });
      delete cache.byRef[num];
      storage.write(storage.quotaFile, cache);
    });
    message = "Workspace removed from Multi Codex.";
  } else if (op === "added") {
    await threshold.seed();
    await refresh();
  } else if (op === "order") {
    await order.configure(num, await limits());
    message = "Workspace order saved.";
  } else if (op === "refresh") {
    if (checked) {
      if (num !== "ok") message = "Refresh failed. The last readings are shown.";
    } else
      try {
        if (!(await refresh())) throw Error("Refresh failed.");
      } catch {
        message = "Refresh failed. Showing cached usage until the next check.";
      }
  } else if (op === "threshold") {
    await threshold.set(Number(num));
    message = "Default saved. Custom workspace thresholds are unchanged.";
  } else if (op === "seatThreshold") {
    const { ref, value } = JSON.parse(num);
    await threshold.setFor(ref, value);
    message = value === null ? "Workspace now uses the default." : "Workspace threshold saved.";
  } else if (op === "automatic") {
    if ((await route()) !== "Connected") throw Error("Reconnect before enabling automatic switching.");
    if (!(await limits()).accounts.some((a) => a.enabled)) throw Error("No enabled workspaces available.");
    await restoreAuto();
  } else if (op === "resume") {
    await order.prefer(await limits(), null);
    message = "Resumed automatic order.";
  } else if (op === "switch" || using) {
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
    if (using && target.excluded) throw Error("Include the workspace in Auto first.");
    if (!fresh(target) || !target.valid) {
      await refresh();
      target = await targetAt();
    }
    if (!canPin({ ...target, excluded: using && target.excluded }) || (await route()) !== "Connected")
      throw Error("No fresh allowance above the threshold. Selection unchanged.");
    const info = await limits();
    if (using) {
      const resumePin = op === "useAuto";
      await order.prefer(info, target, { resumePin });
      if (resumePin && info.selection.pinnedIndex != null) {
        try {
          await restoreAuto();
        } catch (e) {
          await order.prefer(await limits(), null);
          throw e;
        }
      }
      message = "Auto is on. Priority lasts until the next limit or reset.";
    } else {
      if (target.excluded) await order.manualAccess(info, target, true);
      try {
        await require("./Pin.cjs").select(info, target);
        const verified = await limits();
        if (verified.selection.pinnedIndex !== target.id || verified.accounts[target.id]?.ref !== target.ref)
          throw Error("Selection could not be verified. Refresh to check.");
      } finally {
        if (target.excluded) {
          const latest = await limits();
          if (latest.selection.pinnedIndex !== target.id) await order.manualAccess(latest, target, false);
        }
      }
      message = "Workspace pinned. Auto is paused.";
    }
  } else if (op === "direct") {
    message = await conn.direct();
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
  if (!failed && link === "Connected" && !["forgetProfile", "import"].includes(op)) {
    if (
      await order.reconcile(
        data,
        rows,
        Date.now(),
        ["live", "status", "refresh"].includes(op) ? lastUsed() : -1,
      )
    )
      await order.describe(rows, data);
    if (
      using &&
      (data.selection.pinnedIndex != null ||
        !rows.some((r) => r.id === Number(num.split(":")[0]) && r.preferred))
    )
      throw Error("Could not confirm the requested Auto selection. Refresh to check.");
  }
  if (op !== "status" && op !== "live" && !failed) {
    const watch = await require("./ResetWatch.cjs").apply(data, rows, floor, link, op === "refresh");
    if (rows.some((r) => r.recovered) || watch.preferred >= 0) await order.describe(rows, data);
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
    observedAt: Date.now(),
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
async function answer(op, num, stream = false) {
  try {
    // The renderer's edit stream and router make policy transitions under
    // the same lock, preventing a delayed automatic choice undoing Use now.
    const serialized =
      !observer &&
      fs.existsSync(rosterFile) &&
      [
        "threshold",
        "seatThreshold",
        "order",
        "use",
        "useAuto",
        "resume",
        "switch",
        "automatic",
        "forgetProfile",
        "checked",
        "live",
        "status",
        "sync",
      ].includes(op);
    const snapshot = serialized
      ? await storage.locked(storage.rulesFile + ".selection", () => main(op, num), 25000)
      : await main(op, num);
    return enrich(snapshot, op, stream);
  } catch (e) {
    return {
      error: /^[A-Z][a-zA-Z .,!?-]+$/.test(e.message)
        ? e.message
        : "Manager unavailable. Check your installation and retry.",
    };
  }
}
async function serve() {
  // A local, private pipe. A single reader serializes policy edits. Never replay an
  // interrupted write automatically. EOF also ends the worker when the UI exits.
  const lines = require("node:readline").createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    let result;
    try {
      const { op, val } = JSON.parse(line.replace(/^\uFEFF/, ""));
      if (typeof op !== "string" || typeof val !== "string") throw Error();
      result = await answer(op, val, true);
    } catch {
      result = { error: "Invalid command." };
    }
    process.stdout.write(JSON.stringify(result) + "\n");
  }
}
if (require.main === module) {
  const [op, num] = process.argv.slice(2);
  if (op === "--worker")
    serve().catch(() => {
      process.exitCode = 1;
    });
  else answer(op, num).then((result) => console.log(JSON.stringify(result)));
}
module.exports = { answer };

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
  const pin = json(path.join(shared, "Profiles", "openai-codex-accounts.json"), {}).pinnedAccountIndex;
  return {
    route: await route(),
    routed: latest?.routed ?? -1,
    pin: pin ?? -1,
    threshold: latest?.threshold ?? 5,
    rows: latest?.rows ?? [],
    failed: !!latest?.failed,
  };
}
function enrich(result, op, stream) {
  const names = shared
    ? json(path.join(shared, "Names.json"), [])
    : roster().accounts.map((a) => a.name || "");
  const { requests = 0, sockets = 0 } = observer ? {} : storage.read(storage.statusFile, {});
  const base = { ...result, observer, shared: !!shared, names, engine: { requests, sockets } };
  if (op === "live" && !observer) return { ...base, live: true };
  if (stream && !["status", "refresh", "checked", "added", "import", "forgetProfile"].includes(op))
    return { ...base, partial: true };
  const history = json(path.join(reports, "observations.json"), { samples: [], events: [] });
  const dash = require("./Night.cjs").dashboard(history, result.rows);
  const events = (history.events || []).slice(-300).map(({ t, kind, msg }) => ({ t, kind, msg }));
  const initial = !stream || ["status", "added", "import", "forgetProfile"].includes(op);
  const series = initial ? makeSeries(history.samples || [], result.rows || []) : undefined;
  return {
    ...base,
    series,
    history: events,
    stats: dash.stats,
    capacity: dash.capacity,
    report: dash.report,
    forecast: dash.forecast,
    tasks: dash.tasks,
  };
}
