"use strict";
function companion() {
  return `<div class="note">${icon("eye")}<span>Live view reads the classic manager. Shared routing stays under its control.</span>${grow}${btn("nav:connection", "Connection", "arrow-right", "link")}</div>`;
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
function eventRow(x) {
  return `<div class="log"><time>${date(x.t)} · ${when(x.t)}</time><span class="${x.kind === "failure" ? "low" : "muted"}">${icon(symbols[x.kind] || "activity")}</span><span>${esc(x.msg).replace(/#(\d+)/g, (m, n) => esc(label(+n - 1)))}</span></div>`;
}
function activity() {
  const log = d.history
    .filter(
      (x) =>
        filter === "All" ||
        (filter === "Switches" && x.kind === "switch") ||
        (filter === "Issues" && ["failure", "limit"].includes(x.kind)) ||
        (filter === "Resets" && ["reset", "recovery"].includes(x.kind)),
    )
    .reverse();
  return (
    `<div class="titleline toolbar"><div class="tabs">${["All", "Switches", "Resets", "Issues"].map((v) => btn("filter:" + v, v, "", filter === v ? "on" : "")).join("")}</div>${grow}<small>${log.length} ${log.length === 1 ? "event" : "events"}</small></div>` +
    (log.length ? log.map(eventRow).join("") : '<div class="empty">No events in this view.</div>')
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
      <span class="resetName">${portrait(r.id)}<b>${esc(label(r.id))}</b></span>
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
      ? `<section class="recent"><div class="titleline"><h2>Recent activity</h2>${grow}${btn("nav:activity", "View all", "arrow-right", "link")}</div>${recent.map(eventRow).join("")}</section>`
      : "")
  );
}
function reports() {
  const report = d.report.split("\n");
  const rows = report
    .slice(4)
    .map((line) => line.match(/^#(\d+)\s+([\d.]+) \/ ([\d.]+)/))
    .filter(Boolean);
  const max = Math.max(100, ...rows.flatMap((a) => [+a[2], +a[3]]));
  const units = (val, k) =>
    '<div class="unit"><b>' +
    Number(val).toFixed(0) +
    '</b><i class="' +
    k +
    '" style="width:' +
    Math.round((100 * Number(val)) / max) +
    '%"></i></div>';
  const usage = rows
    .map((a) => {
      const r = d.rows.find((x) => x.id === +a[1] - 1);
      return (
        '<tr><td><div class="person">' +
        (r ? person(r) : esc(label(+a[1] - 1))) +
        "</div></td><td>" +
        units(a[2], "short") +
        "</td><td>" +
        units(a[3], "week") +
        "</td></tr>"
      );
    })
    .join("");
  const table =
    '<table class="table usage"><thead><tr><th>Workspace</th><th>5-hour points used</th><th>Weekly points used</th></tr></thead><tbody>' +
    usage +
    "</tbody></table>";
  const summary = report
    .slice(1, 3)
    .join(" · ")
    .split(" · ")
    .map(
      (k) =>
        "<div><b>" + esc(k.split(" ")[0]) + "</b><small>" + esc(k.slice(k.indexOf(" "))) + "</small></div>",
    )
    .join("");
  return (
    block(
      "Last 24 hours",
      summary
        ? '<div class="metrics">' + summary + "</div>" + (usage ? table : "")
        : panel(lines("Monitoring has started. Check back after the next refresh.")),
    ) +
    block("Capacity forecast", panel(lines(d.forecast).replace(/#(\d+)/g, (m, n) => esc(label(+n - 1))))) +
    block(
      "Morning reports",
      panel(
        setting(
          "10 PM to 8 AM",
          "Saved after the first refresh following 8 AM. Times follow your Windows clock.",
          btn("reports", "Open folder", "folder-open", "outline"),
        ),
      ),
    ) +
    "<p>Rates use changes observed during the past hour. A reset or a long gap starts a new estimate. Usage is measured in percentage points.</p>"
  );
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
            ? "The classic manager owns the router. Codex Multi only monitors this connection."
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
    "<p>Keep Codex running for local scheduled tasks. Review interrupted work before restarting it. Codex Multi does not replay tasks.</p>"
  );
}
function connection() {
  return (
    block(
      "Workspace source",
      panel(
        setting(
          meta.shared ? "Classic manager" : "Codex Multi profiles",
          meta.shared ? esc(prefs.Manager) : "Separate storage in the Data folder beside Codex Multi.",
          meta.shared
            ? btn("detach", "Disconnect folder", "", "outline")
            : btn("link", "Open folder", "folder-open", "outline"),
        ) +
          (meta.shared
            ? setting(
                "Control shared routing",
                meta.classic
                  ? "Exit the classic manager from its tray menu before taking control."
                  : meta.watch
                    ? "Shared routing is read-only. Taking control enables account changes."
                    : "Codex Multi can now change the shared router and its workspace policies.",
                btn(
                  meta.watch ? "control" : "observe",
                  meta.watch ? "Take control" : "Switch to read-only",
                  meta.watch ? "power" : "eye",
                  "outline",
                ),
              )
            : "") +
          setting(
            "Add a workspace",
            "Use the browser to authorize a Codex workspace.",
            btn("signin", "Add workspace", "plus", "outline"),
          ),
      ),
    ) +
    block(
      "Local router",
      panel(
        setting(
          "Desktop connection",
          "Connection changes may interrupt requests and require restarting Codex.",
          chip(esc(d.route), "radio", d.route === "Connected" ? "good" : "low"),
        ) +
          setting(
            "Reconnect",
            "Connect the desktop app to the local router.",
            btn("reconnect", "Reconnect", "unplug", "outline", "", d.route === "Connected"),
          ) +
          setting(
            "Repair connection",
            "Restore the link between Codex and the router.",
            btn("repair", "Repair", "rotate-ccw", "outline"),
          ) +
          setting(
            "Direct mode",
            "Disconnect routing and use the desktop login.",
            btn("direct", "Use direct mode", "power", "outline", "", d.route === "Direct"),
          ),
      ),
    )
  );
}
function settings() {
  return (
    block(
      "Appearance",
      `<div class="swatches">${["Graphite", "Midnight", "Forest", "Paper"].map((v) => btn("theme:" + v, `<div class="sample" data-theme="${v}"><i></i><div><b></b><b></b><b></b></div></div>${v}`, "", prefs.Theme === v ? "on" : "")).join("")}</div>` +
        panel(
          pref("Motion", "Interface animations", "Follows your Windows motion preference.") +
            setting(
              "Window size",
              "Reopens on the last display at the size you chose. Press Ctrl + 0 to reset and center it.",
              btn("resetSize", "Reset size", "monitor", "outline"),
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
              ? "How often Codex Multi reads the latest classic snapshot."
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
          "Right-click the tray icon and choose Exit Codex Multi to quit.",
        ) +
          pref("Tray", "Minimize to the system tray") +
          setting(
            "Launch at sign-in",
            "Starts Codex Multi under your Windows account.",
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
        setting(
          "Codex Multi " + esc(meta.version),
          "Windows · x64",
          btn("updates", checking ? "Checking…" : "Check for updates", "refresh-cw", "outline", "", checking),
        ) +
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
            "Switch at",
            "Move to the next eligible account when either allowance reaches this level.",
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
      ? '<div class="sequence seqHead"><span>Order</span><span>Workspace</span><span>Status</span><span>Move</span><span>Auto</span></div><div class="roster">' +
        order +
        "</div>"
      : panel(
          setting(
            "No accounts",
            "Add a workspace to start using Auto.",
            btn("signin", "Add workspace", "plus", "outline"),
          ),
        )) +
    '<p class="seqHint">On Overview, choose <b>Use now</b> to keep Auto on. <b>Pin</b> pauses Auto until you unpin. You can still pin a workspace you’ve turned off here.</p>' +
    (d.rows.length > 9 ? "<p>Workspaces after position nine share the ninth priority level.</p>" : "")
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
  const sections = ["settings", "routing", "night", "connection", "updates"];
  return (
    '<div class="preferences"><nav class="sections" aria-label="Settings"><h1>Settings</h1>' +
    sections
      .map((k) =>
        btn("nav:" + k, "<span>" + nav[k][0] + "</span>", nav[k][1], k === page ? "on" : "", nav[k][0]),
      )
      .join("") +
    '</nav><div class="settingsBody">' +
    { settings, routing, night: nightPage, connection, updates }[page]() +
    "</div></div>"
  );
}
