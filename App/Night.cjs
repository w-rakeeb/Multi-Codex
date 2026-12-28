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
// A profile slot can be reassigned. Its number alone is not an identity.
function sameLogin(a, b) {
  return !!a && !!b && a.id === b.id && a.ref === b.ref;
}
function recent(r, now) {
  return (
    r.valid &&
    r.short >= 0 &&
    Number.isFinite(r.updated) &&
    r.updated > 0 &&
    r.updated <= now + 5000 &&
    now - r.updated <= 180000
  );
}
function atLimit(r, threshold) {
  return r.short <= (r.floor5 ?? threshold) || (r.week >= 0 && r.week <= (r.floor7 ?? threshold));
}
function estimates(samples, now, floor, roster) {
  const latest = samples.at(-1),
    available = [],
    resets = [],
    details = [];
  for (const r of latest.rows) {
    if (r.excluded || r.disabled || (roster && !sameLogin(r, roster.get(r.id)))) continue;
    const key = "#" + (r.id + 1);
    const floor5 = r.floor5 ?? floor,
      floor7 = r.floor7 ?? floor;
    const item = { id: r.id, state: "stale" };
    details.push(item);
    if (!recent(r, now)) {
      continue;
    }
    const due = Math.max(
      r.short <= floor5 ? r.shortReset : 0,
      r.week >= 0 && r.week <= floor7 ? r.weekReset : 0,
    );
    if (!r.ready || atLimit(r, floor)) {
      if (due > now) resets.push({ due, key });
      Object.assign(item, { state: "waiting", due: due > now ? due : null });
      continue;
    }
    available.push(key);
    let old = r;
    for (let i = samples.length - 2; i >= 0; i--) {
      const x = samples[i].rows.find((x) => x.id === r.id);
      if (
        !x?.valid ||
        !sameLogin(x, r) ||
        !Number.isFinite(x.updated) ||
        x.updated < now - 3600000 ||
        x.updated > old.updated ||
        x.week >= 0 !== old.week >= 0 ||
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
      rate > 0 ? (r.short - floor5) / rate : Infinity,
      weekly > 0 ? (r.week - floor7) / weekly : Infinity,
    );
    item.state = "measuring";
    if (hours >= 1 / 12 && Number.isFinite(eta)) {
      Object.assign(item, {
        state: "estimate",
        shortRate: rate,
        weekRate: r.week >= 0 ? weekly : null,
        minutes: Math.ceil(eta * 60),
      });
    }
  }
  resets.sort((a, b) => a.due - b.due);
  return { available, next: resets[0], details };
}
function forecastText({ available, next, details }, now) {
  const lines = details.map((row) => {
    const key = "#" + (row.id + 1) + "   ";
    if (row.state === "stale") return key + "Usage unavailable";
    if (row.state === "waiting")
      return key + (row.due ? "Next possible reset " + date(row.due) : "Awaiting fresh usage");
    if (row.state === "measuring") return key + "Waiting for at least 5 min of measurable usage";
    return (
      key +
      row.shortRate.toFixed(1) +
      " pts/h (5h) · " +
      (row.weekRate === null ? "" : row.weekRate.toFixed(1) + " pts/h (weekly) · ") +
      "~" +
      row.minutes +
      " min to threshold at this pace"
    );
  });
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
    lines.join("\n")
  );
}
function forecast(samples, now, floor) {
  return samples.length ? forecastText(estimates(samples, now, floor), now) : "Refresh usage first.";
}
// Keep the desktop view independent of wording in the offline report.
function usageSummary(samples, events, start, end, roster) {
  const a = samples.filter((x) => x.t >= start && x.t <= end),
    ev = events.filter((x) => x.t >= start && x.t <= end);
  let down = 0,
    empty = 0,
    covered = 0;
  const totals = {},
    weeklyObserved = new Set();
  for (let i = 1; i < a.length; i++) {
    const prev = a[i - 1],
      dt = a[i].t - prev.t;
    if (dt <= 0 || dt > 900000) continue;
    covered += dt;
    if (prev.route === "Offline") down += dt;
    if (prev.empty) empty += dt;
    for (const r of a[i].rows) {
      const old = prev.rows.find((x) => x.id === r.id);
      if (!old?.valid || !r.valid || !sameLogin(old, r) || (roster && !sameLogin(r, roster.get(r.id))))
        continue;
      const v = (totals[r.id] ??= [0, 0]);
      v[0] += Math.max(0, old.short - r.short);
      if (old.week >= 0 && r.week >= 0) {
        weeklyObserved.add(r.id);
        v[1] += Math.max(0, old.week - r.week);
      }
    }
  }
  const minutes = (t) => Math.round(t / 60000);
  const count = (kind) => ev.filter((x) => x.kind === kind).length;
  return {
    start,
    end,
    observed: minutes(covered),
    offline: minutes(down),
    empty: minutes(empty),
    switches: count("switch"),
    failures: count("failure"),
    recoveries: count("recovery"),
    usage: Object.entries(totals).map(([id, v]) => ({
      id: +id,
      short: v[0],
      week: weeklyObserved.has(+id) ? v[1] : null,
    })),
  };
}
function summaryText(s) {
  return [
    date(s.start) + " – " + date(s.end),
    s.observed + " min observed · " + s.offline + " min offline · " + s.empty + " min without allowance",
    s.switches + " switches · " + s.failures + " failures · " + s.recoveries + " recoveries",
    "Observed usage in percentage points (5h / weekly)",
    ...s.usage.map((v) => "#" + (v.id + 1) + "   " + v.short + " / " + (v.week ?? "—")),
  ].join("\n");
}
function summary(samples, events, start, end) {
  return summaryText(usageSummary(samples, events, start, end));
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
  const empty = watch.length > 0 && watch.every((r) => recent(r, now) && atLimit(r, threshold));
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
  if (prev?.empty && !empty && watch.some((r) => r.ready && recent(r, now) && !atLimit(r, threshold)))
    log("recovery", "Allowance available again.");
  for (const r of rows) {
    const old = prev?.rows.find((x) => x.id === r.id);
    if (!old?.valid || !r.valid || !sameLogin(old, r)) continue;
    if (old.short < r.short || (old.week >= 0 && r.week > old.week))
      log("reset", "Workspace #" + (r.id + 1) + " allowance increased.");
    if (
      (old.short > (r.floor5 ?? threshold) && r.short <= (r.floor5 ?? threshold)) ||
      (old.week > (r.floor7 ?? threshold) && r.week >= 0 && r.week <= (r.floor7 ?? threshold))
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
function dashboard(history, currentRows) {
  const state = history ?? read(file, { samples: [], events: [] }),
    now = Date.now(),
    s = state.samples;
  const roster = new Map((currentRows ?? s.at(-1)?.rows ?? []).map((row) => [row.id, row]));
  const stats = usageSummary(s, state.events, now - 86400000, now, roster);
  const capacity = s.length ? estimates(s, now, s.at(-1).threshold ?? 5, roster) : null;
  return {
    stats,
    capacity: capacity?.details ?? [],
    forecast: capacity ? forecastText(capacity, now) : "Refresh usage first.",
    report: summaryText(stats),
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
