"use strict";
const fs = require("fs"),
  path = require("path");
const { root, reports: dir } = require("./Paths.cjs"),
  file = path.join(dir, "observations.json");
const read = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    if (e.code === "ENOENT") return d;
    throw e;
  }
};
const save = (f, t) => {
  fs.writeFileSync(f + ".tmp", t);
  fs.renameSync(f + ".tmp", f);
};
const date = (t) => new Date(t).toLocaleString("en-GB", { hour12: false });
function failedRuns(since) {
  let db;
  try {
    db = new (require("node:sqlite").DatabaseSync)(
      path.join(process.env.USERPROFILE, ".codex", "sqlite", "codex.db"),
      { readOnly: true },
    );
    return db
      .prepare(
        "SELECT count(*) AS n FROM automation_runs WHERE updated_at>? AND UPPER(status) IN ('FAILED','ERROR','TIMED_OUT')",
      )
      .get(since).n;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}
function schedule() {
  let db;
  try {
    db = new (require("node:sqlite").DatabaseSync)(
      path.join(process.env.USERPROFILE, ".codex", "sqlite", "codex.db"),
      { readOnly: true },
    );
    const jobs = db
      .prepare("SELECT count(*) AS n, min(next_run_at) AS due FROM automations WHERE status='ACTIVE'")
      .get();
    const runs = db
      .prepare("SELECT status,count(*) AS n FROM automation_runs WHERE updated_at>=? GROUP BY status")
      .all(Date.now() - 86400000);
    return (
      jobs.n +
      " active schedules" +
      (jobs.due ? " · Next " + date(jobs.due) : "") +
      "\nLast 24h · " +
      (runs.map((x) => x.status + " " + x.n).join(" · ") || "No run records") +
      "\nCheck Scheduled for task results. Failed jobs are never replayed blindly."
    );
  } catch {
    return "Schedule data unavailable. Check Scheduled in the desktop app.";
  } finally {
    db?.close();
  }
}
function forecast(samples, now, floor) {
  const latest = samples.at(-1),
    available = [],
    resets = [],
    details = [];
  for (const r of latest.rows) {
    if (r.excluded || r.disabled) continue;
    const key = "#" + (r.id + 1);
    if (now - r.updated > 180000 || r.short < 0 || !r.valid) {
      details.push(key + "   Usage unavailable");
      continue;
    }
    const due = Math.max(
      r.short <= floor ? r.shortReset : 0,
      r.week >= 0 && r.week <= floor ? r.weekReset : 0,
    );
    if (!r.ready || r.short <= floor || (r.week >= 0 && r.week <= floor)) {
      if (due > now) resets.push({ due, key });
      details.push(key + "   " + (due > now ? "Next possible reset " + date(due) : "Awaiting fresh usage"));
      continue;
    }
    available.push(key);
    let old = r;
    for (let i = samples.length - 2; i >= 0; i--) {
      const x = samples[i].rows.find((x) => x.id === r.id);
      if (
        !x?.valid ||
        x.updated < now - 3600000 ||
        old.updated - x.updated > 900000 ||
        x.short < old.short ||
        x.week < old.week
      )
        break;
      old = x;
    }
    const hours = (r.updated - old.updated) / 3600000;
    const rate = (old.short - r.short) / hours,
      weekly = (old.week - r.week) / hours;
    const eta = Math.min(
      rate > 0 ? (r.short - floor) / rate : Infinity,
      weekly > 0 ? (r.week - floor) / weekly : Infinity,
    );
    details.push(
      key +
        "   " +
        (hours >= 1 / 12 && Number.isFinite(eta)
          ? rate.toFixed(1) +
            " pts/h (5h) · " +
            weekly.toFixed(1) +
            " pts/h (weekly) · ~" +
            Math.ceil(eta * 60) +
            " min to threshold at this pace"
          : "Waiting for at least 5 min of measurable usage"),
    );
  }
  resets.sort((a, b) => a.due - b.due);
  const next = resets[0];
  return (
    (available.length ? "Available now · " + available.join(", ") : "No confirmed capacity") +
    (next
      ? "\nNext reset · " +
        next.key +
        " in ~" +
        Math.ceil((next.due - now) / 60000) +
        " min" +
        (!available.length ? " (estimated wait)" : "")
      : "") +
    "\n\n" +
    details.join("\n")
  );
}
function summary(samples, events, start, end) {
  const a = samples.filter((x) => x.t >= start && x.t <= end),
    ev = events.filter((x) => x.t >= start && x.t <= end);
  let down = 0,
    empty = 0,
    covered = 0;
  const totals = {};
  for (let i = 1; i < a.length; i++) {
    const prev = a[i - 1],
      dt = a[i].t - prev.t;
    if (dt > 900000) continue;
    covered += dt;
    if (prev.route === "Offline") down += dt;
    if (prev.empty) empty += dt;
    for (const r of a[i].rows) {
      const old = prev.rows.find((x) => x.id === r.id);
      if (!old?.valid || !r.valid || (old.ref && r.ref && old.ref !== r.ref)) continue;
      const v = (totals[r.id] ??= [0, 0]);
      v[0] += Math.max(0, old.short - r.short);
      if (old.week >= 0 && r.week >= 0) v[1] += Math.max(0, old.week - r.week);
    }
  }
  const minutes = (t) => Math.round(t / 60000);
  return [
    date(start) + " – " + date(end),
    minutes(covered) +
      " min observed · " +
      minutes(down) +
      " min offline · " +
      minutes(empty) +
      " min without allowance",
    ev.filter((x) => x.kind === "switch").length +
      " switches · " +
      ev.filter((x) => x.kind === "failure").length +
      " failures · " +
      ev.filter((x) => x.kind === "recovery").length +
      " recoveries",
    "Observed usage in percentage points (5h / weekly)",
    ...Object.entries(totals).map(([i, v]) => "#" + (+i + 1) + "   " + v.join(" / ")),
  ].join("\n");
}
async function observe(snapshot, prefs, restart, now = Date.now()) {
  fs.mkdirSync(dir, { recursive: true });
  const state = read(file, { samples: [], events: [] }),
    s = state.samples,
    prev = s.at(-1);
  const events = state.events,
    out = [];
  function log(kind, msg) {
    events.push({ t: now, kind, msg });
    out.push(msg);
  }
  const night = prefs.Overnight && (new Date(now).getHours() >= 22 || new Date(now).getHours() < 8);
  const { route, routed, rows, threshold } = snapshot;
  if (night) {
    const count = failedRuns(state.lastScan ?? now - 60000);
    if (count !== null) {
      state.lastScan = now;
      if (count > 0)
        log("failure", count + " scheduled run(s) reported failure. Check Scheduled before retrying.");
    }
  }
  if (snapshot.failed && !prev?.failed)
    log("failure", "Usage refresh failed. Retrying at the next interval.");
  if (!snapshot.failed && prev?.failed) log("recovery", "Usage refresh recovered.");
  const watch = rows.filter((r) => !r.excluded && !r.disabled);
  const empty =
    watch.length > 0 &&
    watch.every(
      (r) =>
        r.valid && now - r.updated < 180000 && (r.short <= threshold || (r.week >= 0 && r.week <= threshold)),
    );
  if (!prev || prev.route !== route)
    log(
      route === "Offline" ? "failure" : prev?.route === "Offline" ? "recovery" : "status",
      "Router · " + route,
    );
  if (
    route === "Connected" &&
    prev?.route === "Connected" &&
    prev.routed !== routed &&
    routed >= 0 &&
    prev.routed >= 0
  )
    log("switch", "Workspace #" + (prev.routed + 1) + " → #" + (routed + 1));
  if (empty && !prev?.empty) log("failure", "All monitored workspaces reached their threshold.");
  if (
    prev?.empty &&
    !empty &&
    watch.some(
      (r) =>
        r.ready &&
        r.valid &&
        r.short > threshold &&
        (r.week < 0 || r.week > threshold) &&
        now - r.updated < 180000,
    )
  )
    log("recovery", "Allowance available again.");
  for (const r of rows) {
    const old = prev?.rows.find((x) => x.id === r.id);
    if (!old?.valid || !r.valid) continue;
    if (old.short < r.short || (old.week >= 0 && r.week > old.week))
      log("reset", "Workspace #" + (r.id + 1) + " allowance increased.");
    if (
      (old.short > threshold && r.short <= threshold) ||
      (old.week > threshold && r.week >= 0 && r.week <= threshold)
    )
      log("limit", "Workspace #" + (r.id + 1) + " reached the threshold.");
  }
  if (night && route === "Offline" && prev?.route === "Offline" && now - (state.attempt || 0) > 600000) {
    state.attempt = now;
    try {
      if (await restart()) log("restart", "Started the stopped local router. Verification pending.");
      else log("failure", "Router needs manual review. Automatic restart skipped.");
    } catch {
      log("failure", "Router restart failed. Check Repair.");
    }
  }
  s.push({ t: now, route, routed, rows, empty, threshold, failed: !!snapshot.failed });
  state.samples = s.filter((x) => x.t > now - 36 * 3600000);
  state.events = events.slice(-1000);
  const day = new Date(now);
  day.setHours(8, 0, 0, 0);
  if (+day > now) day.setDate(day.getDate() - 1);
  const end = +day,
    start = end - 10 * 3600000;
  if (state.morning !== end && s.some((x) => x.t >= start && x.t < end)) {
    const report = summary(s, events, start, end);
    save(
      path.join(dir, "Morning-" + date(end).slice(0, 10).split("/").reverse().join("-") + ".txt"),
      report +
        "\n\n" +
        events
          .filter((x) => x.t >= start && x.t < end)
          .map((x) => date(x.t) + "  " + x.msg)
          .join("\n"),
    );
    state.morning = end;
    log("report", "Morning report ready. " + report.split("\n").slice(1, 3).join(" · "));
  }
  save(file, JSON.stringify(state));
  return out;
}
function dashboard(history) {
  const state = history ?? read(file, { samples: [], events: [] }),
    now = Date.now(),
    s = state.samples;
  return {
    forecast: s.length ? forecast(s, now, s.at(-1).threshold ?? 5) : "Refresh usage first.",
    report: summary(s, state.events, now - 86400000, now),
    history:
      state.events
        .slice(-150)
        .reverse()
        .map((x) => date(x.t) + "   " + x.msg)
        .join("\n") || "No events yet.",
    tasks: schedule(),
  };
}
module.exports = { observe, dashboard, forecast, summary };
