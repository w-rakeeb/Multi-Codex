"use strict";
function companion() {
  return `<div class="note">${icon("eye")}<span>Viewing saved readings. Import profiles to manage them in Multi Codex.</span>${grow}${btn("nav:connection", "Connection", "arrow-right", "link")}</div>`;
}
const lines = (s) => `<div class="copy">${esc(s)}</div>`;
const symbols = {
  status: "radio",
  failure: "circle-alert",
  reset: "rotate-ccw",
  recovery: "circle-check",
  switch: "shuffle",
  limit: "clock-3",
  report: "file-text",
};
const dayLabel = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const displayDay = (t) => new Date(t).toDateString();
function activityDay(t) {
  const today = new Date();
  if (displayDay(t) === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (displayDay(t) === today.toDateString()) return "Yesterday";
  return dayLabel.format(t);
}
function eventCopy(x) {
  const name = (id) => esc(label(Number(id) - 1));
  const route = x.kind === "switch" && x.msg.match(/^Workspace #(\d+) → #(\d+)$/);
  if (route) return `<b>${name(route[1])}</b> ${icon("arrow-right")} <b>${name(route[2])}</b>`;
  const match = x.msg.match(/^Workspace #(\d+) (allowance increased|reached the threshold)\.$/);
  if (match)
    return `<b>${name(match[1])}</b> ${match[2] === "allowance increased" ? "has more allowance available." : "reached the switch threshold."}`;
  return esc(x.msg.replace(/#(\d+)/g, (m, n) => label(+n - 1)));
}
function eventRow(x, grouped = false) {
  const labels = {
    switch: "Switched",
    status: "Status",
    failure: "Issue",
    reset: "Reset",
    recovery: "Recovered",
    limit: "Threshold",
    report: "Report",
    restart: "Restart",
  };
  const hue = ["failure", "limit"].includes(x.kind)
    ? "low"
    : ["reset", "recovery"].includes(x.kind)
      ? "good"
      : "muted";
  return `<div class="log"><time datetime="${new Date(x.t).toISOString()}" title="${date(x.t)} · ${when(x.t)}">${grouped ? "" : date(x.t) + " · "}${when(x.t)}</time><span class="${hue}">${icon(symbols[x.kind] || "activity")}${grouped ? "<small>" + (labels[x.kind] || "Event") + "</small>" : ""}</span><span>${eventCopy(x)}</span></div>`;
}
function activity() {
  const groups = {
    All: null,
    Switches: ["switch"],
    Issues: ["failure", "limit"],
    Resets: ["reset", "recovery"],
  };
  const log = d.history.filter((e) => !groups[filter] || groups[filter].includes(e.kind)).reverse();
  let lastDay;
  const events = log
    .map((item) => {
      const key = displayDay(item.t);
      const header = lastDay === key ? "" : `<h2 class="dayHeading">${activityDay(item.t)}</h2>`;
      lastDay = key;
      return header + eventRow(item, true);
    })
    .join("");
  const tab = (v) =>
    `<button data-op="filter:${v}" aria-pressed="${v === filter}" class="${filter === v ? "on" : ""}">${v}</button>`;
  return (
    `<div class="titleline toolbar"><div class="tabs" role="group" aria-label="Filter activity">${Object.keys(groups).map(tab).join("")}</div>${grow}<small>${countText(log.length, "event")}</small></div>` +
    (events ||
      `<div class="empty">${icon("history")}<h2>${filter === "All" ? "No activity yet" : "No " + filter.toLowerCase() + " recorded"}</h2><p>${filter === "All" ? "Switches, resets and connection changes will appear here." : "Try another activity filter."}</p>${filter === "All" ? "" : btn("filter:All", "Show all events", "", "link")}</div>`)
  );
}
function overviewExtras() {
  const now = Date.now();
  const times = group()
    .flatMap((r) => ["short", "week"].map((k) => ({ r, k, t: r[k + "Reset"] })))
    .filter(({ r, k, t }) => r.valid && !r.disabled && resetStamp(t) && t > now && r[k] >= 0)
    .sort((a, b) => a.t - b.t)
    .slice(0, 5);
  const upcoming = times
    .map(({ r, k, t }) => {
      const weekly = k === "week",
        stamp = resetStamp(t);
      return `<button class="upcoming" data-op="details:${r.id}" title="${esc(label(r.id))} · ${esc(exactReset(stamp))}">
      <time datetime="${new Date(t).toISOString()}">${esc(stamp.time)}<small>${esc(stamp.day)}</small></time>
      <span class="resetName">${accountLogo}<b>${esc(label(r.id))}</b></span>
      <span class="windowKey"><i class="lineKey ${weekly ? "k1" : "k0"}"></i>${weekly ? "Weekly" : "5-hour"}</span>
      <span class="balance">${pct(r[k])} left</span>
      ${textTime(t, true)}${icon("right")}</button>`;
    })
    .join("");
  const recent = d.history
    .filter((x) => ["switch", "reset", "recovery", "failure", "limit"].includes(x.kind))
    .slice(-5)
    .reverse();
  return (
    (upcoming
      ? `<section class="agenda"><div class="titleline"><h2>Upcoming resets</h2>${grow}<small>Local time</small></div>${upcoming}</section>`
      : "") +
    (recent.length
      ? `<section class="recent"><div class="titleline"><h2>Recent activity</h2>${grow}${btn("nav:activity", "View all", "arrow-right", "link")}</div>${recent.map((item) => eventRow(item)).join("")}</section>`
      : "")
  );
}
const points = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const countText = (n, singular, plural = singular + "s") => n + " " + (n === 1 ? singular : plural);
const elapsed = (minutes) =>
  minutes < 60
    ? minutes + " min"
    : Math.floor(minutes / 60) + "h" + (minutes % 60 ? " " + (minutes % 60) + "m" : "");

function capacityNote(item) {
  if (!item) return "—";
  if (item.state === "waiting") {
    const stamp = resetStamp(item.due);
    return stamp && item.due > Date.now()
      ? `<span class="resetEstimate" title="${esc(exactReset(stamp))}">Reset ${esc(stamp.day)} ${esc(stamp.time)}</span>`
      : "Awaiting reset";
  }
  if (item.state === "stale") return "No recent reading";
  if (item.state !== "estimate") return "Measuring usage";
  const rates = [points.format(item.shortRate) + " pts/h (5-hour)"];
  if (item.weekRate != null) rates.push(points.format(item.weekRate) + " pts/h (weekly)");
  return `<span class="eta" title="${esc(rates.join(" · "))}">About ${elapsed(item.minutes)}</span>`;
}
function usageTable() {
  const usage = new Map(d.stats.usage.map((row) => [row.id, row]));
  const outlook = new Map((d.capacity || []).map((row) => [row.id, row]));
  const max = Math.max(100, ...d.stats.usage.flatMap((u) => [u.short, u.week]));
  const units = (n, key) =>
    !Number.isFinite(n)
      ? '<span class="muted" aria-label="No reading">—</span>'
      : `<div class="units ${key}"><b>${points.format(n)}</b><div aria-hidden="true"><i style="width:${(n / max) * 100}%"></i></div></div>`;
  return `<table class="totals"><caption>Observed usage in percentage points</caption>
    <thead><tr><th>Workspace</th><th>5-hour<span> points</span></th><th>Weekly<span> points</span></th><th>Time to threshold</th></tr></thead>
    <tbody>${group()
      .map((r) => {
        const used = usage.get(r.id);
        const eta = r.excluded || r.disabled ? "Auto off" : capacityNote(outlook.get(r.id));
        return `<tr><th scope="row"><button class="person" data-op="details:${r.id}" aria-label="Details for ${esc(label(r.id))}">${person(r)}</button><small class="compactEstimate">${eta}</small></th>
        <td>${units(used?.short, "short")}</td><td>${units(used?.week, "week")}</td><td>${eta}</td></tr>`;
      })
      .join("")}</tbody></table>`;
}
function reports() {
  const stat = d.stats;
  const metric = (title, value) => `<div><dt>${title}</dt><dd>${value}</dd></div>`;
  const history = stat
    ? `<dl class="dayStats">
    ${metric("Observed", elapsed(stat.observed))}
    ${metric("Offline", elapsed(stat.offline))}
    ${metric("No allowance", elapsed(stat.empty))}
    ${metric("Switches", stat.switches)}
    ${metric("Failures", stat.failures)}
    ${metric("Recoveries", stat.recoveries)}
    </dl>` + (d.rows.length ? usageTable() : "")
    : lines(d.report || "Waiting for the first usage check.");
  return `<div class="titleline reportIntro"><h2>Last 24 hours</h2>${grow}${btn("reports", "Morning reports", "folder-open", "outline", "Open morning reports folder")}</div>
    ${history}
    <p class="reportNote">Each point is 1% of an allowance. Totals can exceed 100 after a reset. A dash means there were too few readings.</p>
    <p class="reportNote">Time to threshold estimates when either limit will reach your switch setting, using up to one hour of recent activity. A reset or a gap longer than 15 minutes starts a new estimate.</p>
    <div class="reportLink">${icon("moon")}<span>Morning reports cover 10 PM to 8 AM local time.</span>${btn("nav:night", "Overnight settings", "right", "link")}</div>`;
}
function nightPage() {
  return (
    (meta.watch ? companion() : "") +
    "<h2>Overnight</h2>" +
    panel(
      pref(
        "Overnight",
        "Overnight mode",
        "Keep this PC awake from 10 PM to 8 AM. Your display can turn off.",
      ) +
        setting(
          "Router recovery",
          meta.watch
            ? "Import these sign-ins and reconnect to enable router recovery."
            : "After two offline checks, restart the router on its original port only if it has stopped.",
          chip(
            meta.watch ? "Monitoring" : night && prefs.RefreshSeconds ? "Armed" : "Standby",
            "shield-check",
            "muted",
          ),
        ) +
        setting(
          "Refresh interval",
          prefs.RefreshSeconds
            ? "Usage checks keep running in the tray."
            : "Switch to automatic refresh for unattended monitoring.",
          btn(
            "nav:settings",
            prefs.RefreshSeconds ? prefs.RefreshSeconds + " sec" : "Manual only",
            "timer",
            "outline",
          ),
        ),
    ) +
    block("Scheduled tasks", panel(lines(d.tasks))) +
    block(
      "Morning summary",
      panel(
        setting(
          "Overnight report",
          "Usage, observed switches, failures and estimated downtime.",
          btn("nav:reports", "View reports", "arrow-right", "outline"),
        ),
      ),
    ) +
    "<p>Keep Codex running for local scheduled tasks. Review interrupted work before restarting it. Multi Codex does not replay tasks.</p>"
  );
}
function connection() {
  const ready = d.route === "Connected";
  const requests = d.engine?.requests || 0;
  const state = d.route === "Legacy" ? "Previous router" : d.route;
  const info = ready
    ? requests || d.engine?.sockets
      ? requests.toLocaleString() +
        (requests === 1 ? " request" : " requests") +
        " since startup · " +
        (d.engine?.sockets || 0) +
        (d.engine?.sockets === 1 ? " open connection" : " open connections")
      : "Listening on this PC. Reopen Codex if it was running when you connected."
    : d.route === "Legacy"
      ? "Reconnect to move routing here. Current requests stay with the previous router."
      : "Connect to route new requests through your saved workspaces.";
  if (meta.shared)
    return (
      block(
        "Import",
        panel(
          setting(
            "Previous profiles",
            esc(prefs.Manager),
            btn("detach", "Disconnect folder", "", "outline"),
          ) +
            setting(
              "Copy into Multi Codex",
              meta.classic
                ? "Close the previous switcher first."
                : "Import authorized sign-ins into protected storage on this PC.",
              btn("import", "Import profiles", "log-in", "primary", "", meta.classic),
            ),
        ),
      ) +
      "<p>Your previous profiles will stay in place. Once imported, review your switching order and choose Reconnect.</p>"
    );
  return (
    block(
      "Workspaces",
      panel(
        setting(
          "Saved sign-ins",
          "Protected for this Windows user. Select a workspace to renew or remove it.",
          btn("signin", "Add workspace", "plus", "outline"),
        ) +
          (!d.rows.length
            ? setting(
                "Previous installation",
                "Choose the folder that contains Profiles and Reports.",
                btn("link", "Import profiles", "folder-open", "outline"),
              )
            : ""),
      ),
    ) +
    block(
      "Multi Codex router",
      panel(
        setting("Desktop connection", info, chip(esc(state), "radio", ready ? "good" : "low")) +
          setting(
            "Reconnect",
            "Start the local router at Windows sign-in, even when this window is closed.",
            btn("reconnect", "Reconnect", "unplug", "outline", "", ready || !d.rows.length),
          ) +
          setting(
            "Repair connection",
            "Check the local listener and restore its startup entry.",
            btn("repair", "Repair", "rotate-ccw", "outline", "", !d.rows.length || d.route === "Legacy"),
          ) +
          setting(
            "Direct mode",
            "Remove the desktop binding and router startup entry.",
            btn(
              "direct",
              "Use direct mode",
              "power",
              "outline",
              "",
              d.route === "Direct" || d.route === "Legacy",
            ),
          ),
      ),
    )
  );
}
function settings() {
  return (
    block(
      "General",
      panel(
        setting(
          "Appearance",
          "Theme, motion and window size.",
          btn(
            "nav:appearance",
            band(prefs.Theme) + esc(prefs.Theme) + icon("right"),
            "",
            "outline pickTheme",
            "Customize appearance",
          ),
        ),
      ),
    ) +
    block(
      "Refresh and notifications",
      panel(
        (meta.watch
          ? ""
          : pref("Live", "Live updates", "Show local router and usage changes between full checks.")) +
          setting(
            "Refresh interval",
            meta.watch
              ? "How often to read the previous installation’s saved readings."
              : "Check all saved workspaces for updated limits and resets.",
            `<select id="interval" aria-label="Refresh interval">${[15, 30, 60, 120, 300, 600, 0].map((n) => `<option value="${n}" ${n === prefs.RefreshSeconds ? "selected" : ""}>${!n ? "Manual checks" : n < 60 ? n + " seconds" : n === 60 ? "1 minute" : n / 60 + " minutes"}</option>`).join("")}</select>`,
          ) +
          pref("Alerts", "Desktop notifications", "Alert at 10% remaining or if the router goes offline.") +
          setting(
            "Discord notifications",
            meta.watch
              ? "Requires control of the router to send events."
              : "Send usage events to a private webhook. Alerts omit workspace names and prompts.",
            btn("discord", meta.discord ? "Manage" : "Set up", "bell", "outline"),
          ),
      ),
    ) +
    block(
      "Windows",
      panel(
        pref(
          "Background",
          "Keep running after closing the window",
          "Right-click the tray icon and choose Exit Multi Codex to quit.",
        ) +
          pref("Tray", "Minimize to the system tray") +
          setting(
            "Launch at sign-in",
            "Starts Multi Codex under your Windows account.",
            toggle("startup", "Launch at sign-in", meta.login),
          ) +
          pref("StartMinimized", "Start minimized at sign-in"),
      ),
    )
  );
}
function updates() {
  return (
    block(
      "App updates",
      panel(
        `<div class="setting"><div class="productIdentity">${appLogo}<div><h3>Multi Codex ${esc(meta.version)}</h3><p>Windows · x64</p></div></div>
          ${btn("updates", checking ? "Checking…" : "Check for updates", "refresh-cw", "outline", "", checking)}</div>` +
          (update
            ? setting(
                update.error
                  ? "Check unavailable"
                  : update.newer
                    ? "Version " + esc(update.version) + " available"
                    : "You’re up to date",
                esc(update.error) || "Latest stable release · " + esc(update.version),
                btn("release", update.newer ? "Download" : "Releases", "arrow-up-right", "outline"),
              )
            : "") +
          setting(
            "GitHub repository",
            "Release notes, source code and issue tracking.",
            btn("repo", "View on GitHub", "arrow-up-right", "outline"),
          ),
      ),
    ) +
    (update?.notes ? block("Release notes", panel(lines(update.notes))) : "") +
    "<p>Checks use the public GitHub Releases API. No workspace data is sent. Downloads open in your browser. Keep your Data folder when upgrading.</p>"
  );
}
function routing() {
  const prefNow = d.rows.find((r) => r.preferred);
  const order = group()
    .map((r, i) => {
      const [message, tone] = tag(r);
      const name = label(r.id);
      const up = btn("shift:" + r.id + ":up", "", "arrow-up", "icon", "Move " + name + " up", i === 0);
      const down = btn(
        "shift:" + r.id + ":down",
        "",
        "arrow-down",
        "icon",
        "Move " + name + " down",
        i === d.rows.length - 1,
      );
      return (
        '<div class="sequence" data-id="' +
        r.id +
        '"><span class="position">' +
        (i + 1) +
        "</span>" +
        '<button class="person" data-op="details:' +
        r.id +
        '">' +
        person(r) +
        "</button>" +
        '<span class="membership ' +
        tone +
        '">' +
        esc(message || "Available") +
        "</span>" +
        up +
        down +
        '<div class="seat">' +
        switchLimit(r) +
        includeToggle(r) +
        "</div></div>"
      );
    })
    .join("");
  return (
    block(
      "Routing",
      panel(
        setting(
          "Automatic switching",
          auto()
            ? "Keep using the current workspace until it reaches a limit or becomes unavailable."
            : "Pinned to " + esc(label(d.pin)) + ". Resume Auto to allow failover.",
          toggle("automatic", "Automatic switching", auto()),
        ) +
          setting(
            "Default threshold",
            "Choose a percentage beside any workspace below to override this value.",
            btn("threshold", thresholdText(), "sliders-horizontal", "outline"),
          ) +
          pref(
            "PreferReset",
            "Prefer newly reset accounts",
            "Use the first workspace to recover after all included workspaces have reached their limits.",
          ) +
          (prefNow
            ? setting(
                "Temporary priority",
                esc(label(prefNow.id)) + " is first until its next limit or reset.",
                btn("resume", "Clear priority", "return", "outline"),
              )
            : ""),
      ),
    ) +
    '<div class="titleline seqTools"><h2>Account order</h2>' +
    grow +
    btn("ordering", (inOrder() ? "In order" : "Adaptive") + icon("down"), "sort", "outline") +
    "</div>" +
    '<p class="seqIntro">' +
    (inOrder()
      ? "Auto follows this order. A reset elsewhere won’t interrupt the current workspace."
      : "Auto chooses among equally ranked workspaces. Move a row to set a fixed order.") +
    "</p>" +
    (order
      ? '<div class="sequence seqHead"><span>Order</span><span>Workspace</span><span>Status</span><span>Move</span><span class="switchHeading"><span>Switch at</span><span>Auto</span></span></div><div class="roster">' +
        order +
        "</div>"
      : panel(
          setting(
            "No accounts",
            "Add a workspace to start using Auto.",
            btn("signin", "Add workspace", "plus", "outline"),
          ),
        )) +
    '<p class="seqHint">On Overview, choose <b>Use now</b> to keep Auto on. <b>Pin</b> pauses Auto until you unpin. You can still pin a workspace you’ve turned off here.</p>'
  );
}
function screen() {
  if (page === "home") return home();
  if (page === "reports" || page === "activity") {
    return (
      '<div class="records"><h1>' +
      nav[page][0] +
      "</h1>" +
      (page === "activity" ? activity() : reports()) +
      "</div>"
    );
  }
  const sections = ["settings", "appearance", "routing", "night", "connection", "updates"];
  return (
    '<div class="preferences"><nav class="sections" aria-label="Settings"><h1>Settings</h1>' +
    sections
      .map(
        (k) =>
          `<button data-op="nav:${k}" aria-label="${nav[k][0]}" title="${nav[k][0]}" ${k === page ? 'aria-current="page" class="on"' : ""}>${icon(nav[k][1])}<span>${nav[k][0]}</span></button>`,
      )
      .join("") +
    '</nav><div class="settingsBody">' +
    { settings, appearance, routing, night: nightPage, connection, updates }[page]() +
    "</div></div>"
  );
}
