"use strict";
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
const icon = (k) => (k ? `<svg class="ico" aria-hidden="true"><use href="icons.svg#i-${k}"/></svg>` : "");
const btn = (op, text, ico = "", cl = "", title = "", disabled = false) =>
  `<button data-op="${op}" class="${cl}" ${title ? 'title="' + esc(title) + '" aria-label="' + esc(title) + '"' : ""} ${disabled ? "disabled" : ""}>${icon(ico)}${text}</button>`;
const ib = (op, ico, title) => btn(op, "", ico, "icon", title);
const post = (op, val) => window.chrome.webview.postMessage({ op, val });
const nav = {
  home: ["Workspaces", "layers"],
  routing: ["Routing", "route"],
  activity: ["Activity", "history"],
  reports: ["Reports", "chart-no-axes-combined"],
  night: ["Overnight", "moon"],
  connection: ["Connection", "unplug"],
  settings: ["Settings", "settings-2"],
  updates: ["Updates", "download"],
};
const dialog = $("#dialog");
let meta = {},
  prefs = {},
  d = null,
  page = "home",
  filter = "All",
  span = 6,
  timeLeft = null,
  busy = false,
  night = false,
  toastTimer,
  order,
  custom,
  dirty = false,
  update,
  checking = false,
  dragId,
  alertMsg = "",
  noNode = false;
const grow = '<span class="grow"></span>';
const palette = ["#92bdff", "#83e3bd", "#ecad88", "#e1a3d3", "#b7b1ff", "#e3ce82"];
const when = (n) =>
  new Date(n).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
const date = (n) => new Date(n).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const label = (id) => prefs.Names?.[id] || d?.names?.[id] || "Workspace " + (id + 1);
const pct = (n) => (n < 0 ? "—" : Math.round(n) + "%");
const peak = (r) =>
  d?.threshold > 0 && ((r.short >= 0 && r.short <= d.threshold) || (r.week >= 0 && r.week <= d.threshold));
const ready = (r) => r.ready && r.valid && !peak(r) && !r.excluded && !r.disabled;
const selected = () => (d.pin >= 0 ? d.pin : d.routed);
const auto = () => d.pin < 0;
const nightText = () => (!prefs.Overnight ? "Overnight off" : night ? "On until 8 AM" : "Starts at 10 PM");
function duration(t) {
  if (!t) return "No reset time";
  let n = Math.ceil((t - Date.now()) / 1000);
  if (n <= 0) return "Refresh due";
  const day = Math.floor(n / 86400),
    h = Math.floor(n / 3600) % 24,
    m = Math.floor(n / 60) % 60;
  return "Resets in " + (day ? day + "d " + h + "h" : h ? h + "h " + m + "m" : m + "m " + (n % 60) + "s");
}
function toast(msg) {
  const el = $("#notice");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4100);
}
function modal(title, content) {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<div class="titleline"><h2>${esc(title)}</h2>${grow}${ib("dismiss", "x", "Close dialog")}</div>${content}`;
  dialog.showModal();
}
const footer = (op, text, disabled = false) =>
  `<div class="actionRow">${btn("dismiss", "Cancel")}${btn(op, text, "", "primary", "", disabled)}</div>`;
const setting = (title, hint, control) =>
  `<div class="setting"><div><h3>${title}</h3>${hint ? `<p>${hint}</p>` : ""}</div>${control}</div>`;
const toggle = (id, text, v) =>
  `<button class="toggle" data-op="toggle:${id}" role="switch" aria-label="${text}" aria-checked="${!!v}"></button>`;
const pref = (id, text, hint = "") => setting(text, hint, toggle(id, text, prefs[id]));
const panel = (body) => '<div class="panel">' + body + "</div>";
const block = (title, body) => `<section class="block"><h2>${title}</h2>${body}</section>`;
const chip = (text, ico, cl = "") => `<span class="status ${cl}">${icon(ico)}${text}</span>`;
function person(r, big = false) {
  const name = label(r.id),
    initials =
      name
        .match(/[\p{L}\p{N}]+/gu)
        ?.map((x) => Array.from(x)[0])
        .slice(0, 2)
        .join("")
        .toUpperCase() || "W";
  return `<span class="avatar" style="--tint:${palette[r.id % palette.length]}">${esc(initials)}</span><div><span class="${big ? "bigName name" : "name"}" title="${esc(name)}">${esc(name)}</span><small>${esc(r.plan)}${big ? " · " + (auto() ? "Last used" : "Pinned") : ""}</small></div>`;
}
function meter(value, reset, style) {
  return `<div class="meter" title="${reset ? esc(new Date(reset).toLocaleString()) : "Reset unavailable"}"><div class="amount"><b>${pct(value)}</b><div class="track ${style} ${value <= d.threshold ? "hold" : ""}"><i style="transform:scaleX(${Math.min(100, Math.max(0, value)) / 100})"></i></div></div><small data-time="${reset}">${duration(reset)}</small></div>`;
}
function status(r) {
  if (r.disabled || r.excluded) return chip(r.excluded ? "Excluded" : "Disabled", "circle-off", "muted");
  if (!r.valid) return chip("Check usage", "circle-alert", "low");
  if (!r.short || r.week === 0) return chip("Limit reached", "clock-3", "low");
  if (peak(r)) return chip("At threshold", "circle-pause", "low");
  if (!ready(r)) return chip("Check login", "key-round", "low");
  if (r.id === selected() && d.route === "Connected")
    return chip(auto() ? "Last used" : "Pinned", auto() ? "activity" : "pin", "good");
  return chip("Available", "circle-check", "muted");
}
function tick() {
  if ($("#clock"))
    $("#clock").textContent = busy
      ? "Refreshing…"
      : timeLeft === null
        ? ""
        : timeLeft < 0
          ? "Manual"
          : timeLeft
            ? "Next in " + timeLeft + "s"
            : "Due now";
  for (const el of document.querySelectorAll("[data-time]"))
    el.textContent = duration(Number(el.dataset.time));
  if ($("#nightText")) $("#nightText").textContent = nightText();
}
function buildNav() {
  function item(key) {
    const [name, ico] = nav[key];
    return btn(
      "nav:" + key,
      "<span>" + name + "</span>",
      ico,
      "nav " + (page === key ? "current" : ""),
      name,
    );
  }
  $("#nav").innerHTML = Object.keys(nav).slice(0, 6).map(item).join("");
  $("#side").innerHTML =
    item("updates") +
    item("settings") +
    `<div class="sideStatus"><div class="align">${icon("moon-star")}<span id="nightText">${nightText()}</span></div><small>Relay ${esc(meta.version)}${meta.watch ? " · Live view" : ""}</small></div>`;
  $("#title").textContent = nav[page][0];
}
function header() {
  $("#health").innerHTML = d
    ? `<i class="dot ${d.route === "Connected" ? "good" : "low"}"></i>${esc(d.route)}`
    : "";
  $("#refresh").innerHTML =
    `<small id="clock"></small>` +
    btn(
      "refresh",
      "Refresh",
      "refresh-cw",
      "outline " + (busy ? "refreshing" : ""),
      meta.watch ? "Read the latest classic snapshot" : "Refresh all profiles",
      busy,
    );
  $("#warning").hidden = !alertMsg;
  $("#warning").innerHTML =
    esc(alertMsg) + (noNode ? " " + btn("node", "Get Node.js", "arrow-up-right", "link") : "");
  tick();
}
function home() {
  if (!d.rows.length) return empty();
  const current = d.rows.find((x) => x.id === selected()),
    count = d.rows.filter(ready).length;
  const rows = d.rows.filter((x) => filter === "All" || (filter === "Available" ? ready(x) : !ready(x)));
  const last = Math.max(...d.rows.map((r) => r.updated));
  return `<section class="spot">
 <div class="identity"><div class="trackLabel">${d.route !== "Connected" ? "Routing paused" : auto() ? "Automatic routing" : "Manual routing"}</div>
 ${
   current
     ? `<div class="person">${person(current, true)}</div>
 <div class="stats"><div><span><i class="key"></i>5-hour</span><br><b>${pct(current.short)}</b></div><div><span><i class="key week"></i>Weekly</span><br><b>${pct(current.week)}</b></div></div>`
     : `<h2>No recent requests</h2><p>${count} workspaces available</p>`
 }</div>
 <div class="graph"><div class="titleline"><strong>Allowance remaining</strong>${grow}<div class="tabs">${[1, 6, 24].map((n) => btn("span:" + n, n + "h", "", span === n ? "on" : "")).join("")}</div></div><div class="chart" id="graph"></div></div></section>
 <div class="titleline toolbar"><div class="tabs">${[
   ["All", d.rows.length],
   ["Available", count],
   ["Limited", d.rows.length - count],
 ]
   .map(([k, n]) =>
     btn("filter:" + k, k + ' <span class="count">' + n + "</span>", "", filter === k ? "on" : ""),
   )
   .join(
     "",
   )}</div><div class="tools">${btn("threshold", "Threshold " + (d.threshold < 0 ? "· Mixed" : d.threshold + "%"), "sliders-horizontal", "outline")}${btn(auto() ? "nav:routing" : "automatic", auto() ? "Routing" : "Use automatic", "shuffle", "outline")}</div></div>
 <table class="table"><colgroup><col style="width:25%"><col style="width:26%"><col style="width:26%"><col><col style="width:38px"></colgroup>
 <thead><tr><th>Workspace</th><th>5-hour remaining</th><th>Weekly remaining</th><th>Status</th><th aria-label="Actions"></th></tr></thead>
 <tbody>${rows.map((r) => `<tr class="${r.id === selected() && d.route === "Connected" ? "currentRow" : ""}"><td>${btn("details:" + r.id, person(r), "", "person")}</td><td>${meter(r.short, r.shortReset, "")}</td><td>${meter(r.week, r.weekReset, "week")}</td><td>${status(r)}</td><td>${ib("details:" + r.id, "ellipsis", "Manage " + label(r.id))}</td></tr>`).join("")}</tbody></table>
 ${rows.length ? "" : '<div class="empty">No workspaces in this filter.</div>'}
 <div class="tablefoot"><span>${last ? "Updated " + when(last) : "Waiting for usage"}</span>${grow}${meta.watch ? btn("nav:connection", "Live view · Manage connection", "eye", "link") : btn("signin", "Add workspace", "plus", "link")}</div>`;
}
function empty() {
  return `<section class="empty">${icon("layers")}<h2>${meta.watch ? "Waiting for a usage snapshot" : "Connect a workspace"}</h2><p>${meta.watch ? "Refresh the classic manager to populate your workspace list." : "Sign in with Codex or connect an existing manager folder."}</p><div class="actionRow">${meta.watch ? btn("nav:connection", "Connection") : btn("signin", "Sign in", "log-in", "primary") + btn("link", "Open manager folder", "folder-open", "outline")}</div></section>`;
}
function graph() {
  const el = $("#graph");
  if (!el || !d) return;
  const now = Date.now(),
    start = now - span * 3600000;
  const pts = d.series
    .filter((s) => s[0] >= start && s[0] <= now)
    .map((s) => [s[0], ...(s[2].find((r) => r[0] === selected()) || []).slice(1)]);
  const w = el.clientWidth,
    h = el.clientHeight,
    b = h - 23;
  if (!w) return;
  const x = (t) => 8 + ((t - start) / (now - start)) * (w - 55),
    y = (v) => b - ((b - 7) * v) / 100;
  let g = "";
  for (let v of [0, 25, 50, 75, 100]) {
    g += `<path d="M8 ${y(v)} H${w - 46}" stroke="var(--line)" stroke-dasharray="${v === 0 ? "0" : "3 4"}"/><text x="${w - 3}" text-anchor="end" y="${y(v) + 4}">${v}%</text>`;
  }
  for (let i = 0; i <= 4; i++) {
    const t = start + ((now - start) * i) / 4;
    g += `<text x="${x(t)}" y="${h - 1}" text-anchor="${i === 0 ? "start" : i === 4 ? "end" : "middle"}">${i === 4 ? "Now" : new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</text>`;
  }
  for (let k of [2, 1]) {
    let path = "",
      prev,
      last;
    const color = k === 1 ? "var(--accent)" : "var(--second)";
    for (let p of pts) {
      if (!(p[k] >= 0)) {
        prev = null;
        continue;
      }
      const px = x(p[0]).toFixed(1),
        py = y(p[k]).toFixed(1);
      path += !prev || p[0] - prev[0] > 900000 ? "M" + px + " " + py : "H" + px + "V" + py;
      prev = p;
      last = p;
    }
    if (last)
      g += `<path class="series" pathLength="1" d="${path}" stroke="${color}"/><circle cx="${x(last[0])}" cy="${y(last[k])}" r="3" fill="${color}"/>`;
  }
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Remaining allowance over ${span} hours">${g}<path id="cursor" visibility="hidden" stroke="var(--muted)"/></svg><div class="tooltip" hidden></div>`;
  el.onpointermove = el.onpointerleave = null;
  if (!pts.some((p) => p[1] >= 0 || p[2] >= 0)) {
    el.innerHTML = '<div class="empty">Usage history will appear after a refresh.</div>';
    return;
  }
  const tip = el.lastChild,
    line = el.querySelector("#cursor");
  el.onpointermove = (e) => {
    const px = e.clientX - el.getBoundingClientRect().left;
    const p = pts.reduce((a, b) => (Math.abs(x(a[0]) - px) < Math.abs(x(b[0]) - px) ? a : b));
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(w - 185, x(p[0]) - 75)) + "px";
    tip.style.top = "16px";
    tip.innerHTML = `${date(p[0])} · ${when(p[0])}<br>5-hour ${pct(p[1] ?? -1)} · Weekly ${pct(p[2] ?? -1)}`;
    line.setAttribute("d", `M${x(p[0])} 0V${b}`);
    line.setAttribute("visibility", "visible");
  };
  el.onpointerleave = () => {
    tip.hidden = true;
    line.setAttribute("visibility", "hidden");
  };
}
function resetOrder() {
  order = d.rows
    .map((x) => ({ id: x.id, excluded: x.excluded, rank: x.rank }))
    .sort((a, b) => a.rank - b.rank);
  custom = order.some((r) => r.rank !== 1);
  dirty = false;
}
function routing() {
  if (!d.rows.length) return empty();
  if (!order || !dirty) resetOrder();
  return `${meta.watch ? companion() : ""}
 ${panel(
   setting(
     "Routing mode",
     auto() ? "Automatic · Selects eligible workspaces." : "Manual · Pinned to " + esc(label(d.pin)),
     auto() ? chip("Automatic", "shuffle", "good") : btn("automatic", "Use automatic", "shuffle", "outline"),
   ) +
     setting(
       "Switching threshold",
       "Applies to both the five-hour and weekly allowance.",
       btn(
         "threshold",
         d.threshold < 0 ? "Mixed" : d.threshold + "% remaining",
         "sliders-horizontal",
         "outline",
       ),
     ) +
     pref(
       "PreferReset",
       "Prefer newly reset accounts",
       "Only after every included workspace reaches the threshold.",
     ),
 )}
 <div class="titleline toolbar"><h2>Workspace priority</h2>${grow}${btn("business", "Business first", "layers", "outline")}${btn("equal", "Equal priority", "rotate-ccw", "outline")}</div>
 <p>${custom ? "Higher rows have priority. Drag the handle or use the arrows." : "Included workspaces have equal priority. Move a row to set a custom order."} A manual pin takes precedence.</p>
 ${panel(
   order
     .map((r, i) => {
       let a = d.rows.find((x) => x.id === r.id);
       if (!a) return "";
       return `<div class="setting" data-pos="${i}"><span class="grip" draggable="true">${icon("grip-vertical")}</span><div class="person" style="flex:1">${person(a)}</div>${chip(a.disabled ? "Disabled" : r.excluded ? "Excluded" : "Included", "", "muted")}
 ${btn("up:" + i, "", "arrow-up", "icon", "Move up", !i)}${btn("down:" + i, "", "arrow-down", "icon", "Move down", i === order.length - 1)}${toggle("include" + i, "Include " + esc(label(r.id)), !r.excluded)}</div>`;
     })
     .join(""),
 )}
 <div class="actionRow">${btn("reset", "Discard", "", "", "", !dirty)}${btn("saveOrder", "Save order", "check", "primary", "", !dirty)}</div>`;
}
function companion() {
  return `<div class="note">${icon("eye")}<span>Live view reads the classic manager. Shared routing stays under its control.</span>${grow}${btn("nav:connection", "Connection", "arrow-right", "link")}</div>`;
}
const lines = (s) => `<div class="copy">${esc(s)}</div>`;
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
  const symbols = {
    status: "radio",
    failure: "circle-alert",
    reset: "rotate-ccw",
    recovery: "circle-check",
    switch: "shuffle",
    limit: "clock-3",
    report: "file-text",
  };
  return (
    `<div class="titleline toolbar"><div class="tabs">${["All", "Switches", "Resets", "Issues"].map((v) => btn("filter:" + v, v, "", filter === v ? "on" : "")).join("")}</div>${grow}<small>${log.length} events</small></div>` +
    (log.length
      ? log
          .map(
            (x) =>
              `<div class="log"><time>${date(x.t)} · ${when(x.t)}</time><span class="${x.kind === "failure" ? "low" : "muted"}">${icon(symbols[x.kind] || "activity")}</span><span>${esc(x.msg).replace(/#(\d+)/g, (m, n) => esc(label(+n - 1)))}</span></div>`,
          )
          .join("")
      : '<div class="empty">No events in this view.</div>')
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
    "<p>Rates use changes observed during the past hour. A reset or a long gap starts a new estimate. Values are percentage points, not token counts.</p>"
  );
}
function nightPage() {
  return (
    (meta.watch ? companion() : "") +
    panel(
      pref(
        "Overnight",
        "Overnight mode",
        "Keep this PC awake from 10 PM to 8 AM. Your display can turn off.",
      ) +
        setting(
          "Router recovery",
          meta.watch
            ? "The classic manager owns the router. Relay only monitors this connection."
            : "After two offline checks, restart a verified stopped router on its original port. Never interrupt a running router.",
          chip(
            meta.watch ? "Monitoring" : night && prefs.RefreshSeconds ? "Armed" : "Standby",
            "shield-check",
            "muted",
          ),
        ) +
        setting(
          "Next refresh",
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
    "<p>Keep Codex running for local scheduled tasks. Review interrupted work before restarting it. Relay does not replay tasks.</p>"
  );
}
function connection() {
  return (
    block(
      "Workspace source",
      panel(
        setting(
          meta.shared ? "Classic manager" : "Relay profiles",
          meta.shared ? esc(prefs.Manager) : "Separate storage in the Data folder beside Relay.",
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
                    : "Relay can now change the shared router and its workspace policies.",
                btn(
                  meta.watch ? "control" : "observe",
                  meta.watch ? "Take control" : "Use live view",
                  meta.watch ? "power" : "eye",
                  "outline",
                ),
              )
            : "") +
          setting(
            "Workspace sign-in",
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
            "Bind the local router to the desktop app.",
            btn("reconnect", "Reconnect", "unplug", "outline", "", d.route === "Connected"),
          ) +
          setting(
            "Repair connection",
            "Rebuild a broken desktop binding.",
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
        panel(pref("Motion", "Interface animations", "Respects reduced motion in Windows.")),
    ) +
    block(
      "Usage and alerts",
      panel(
        setting(
          "Refresh interval",
          meta.watch
            ? "How often Relay reads the latest classic snapshot."
            : "How often to check saved workspaces.",
          `<select id="interval" aria-label="Refresh interval">${[15, 30, 60, 120, 300, 600, 0].map((n) => `<option value="${n}" ${n === prefs.RefreshSeconds ? "selected" : ""}>${!n ? "Manual only" : n < 60 ? n + " seconds" : n === 60 ? "1 minute" : n / 60 + " minutes"}</option>`).join("")}</select>`,
        ) +
          pref("Alerts", "Desktop notifications", "Alert at 10% remaining or if the router goes offline.") +
          setting(
            "Discord notifications",
            meta.watch
              ? "Requires control of the router to send events."
              : "Send usage events to a private webhook. No workspace names or prompts.",
            btn("discord", meta.discord ? "Manage" : "Set up", "bell", "outline"),
          ),
      ),
    ) +
    block(
      "Windows",
      panel(
        pref(
          "Background",
          "Keep running when closed",
          "Right-click the tray icon and choose Exit Relay to quit.",
        ) +
          pref("Tray", "Minimize to the system tray") +
          setting(
            "Launch at sign-in",
            "Starts Relay under your Windows account.",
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
          "Relay " + esc(meta.version),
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
                update.error || "Latest stable release · " + esc(update.version),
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
function draw(animate = false) {
  const main = $("#page");
  if (page === "settings" || page === "updates" || d) {
    const f = { home, routing, activity, reports, night: nightPage, connection, settings, updates }[page];
    main.innerHTML = f();
  } else
    main.innerHTML =
      '<div class="empty">' +
      (alertMsg ? "Check the engine and refresh." : "Reading workspace data…") +
      "</div>";
  main.classList.remove("enter");
  if (animate) {
    void main.offsetWidth;
    main.classList.add("enter");
  }
  buildNav();
  header();
  graph();
}
function go(dest) {
  if (page === "routing" && dirty && dest !== page) {
    modal("Discard routing changes?", footer("discard:" + dest, "Discard"));
    return;
  }
  page = dest;
  filter = "All";
  $("main").scrollTop = 0;
  draw(true);
}
function detail(id) {
  const r = d.rows.find((a) => a.id === id);
  if (!r) return;
  const can = ready(r) && d.route === "Connected" && d.pin !== id;
  modal(
    "Workspace details",
    `<div class="row">${person(r)}${grow}${status(r)}</div>` +
      panel(
        ["short", "week"]
          .map((k, i) =>
            setting(
              i ? "Weekly" : "5-hour",
              r[k + "Reset"] ? esc(new Date(r[k + "Reset"]).toLocaleString()) : "No reset data",
              pct(r[k]),
            ),
          )
          .join(""),
      ) +
      setting("Display name", "Only saved in Relay.", btn("rename:" + id, "Rename", "", "outline")) +
      `<div class="actionRow">${d.pin === id ? btn("automatic", "Use automatic", "shuffle", "primary") : btn("pin:" + id, "Pin workspace", "pin", "primary", "", !can)}</div>`,
  );
}
function handoff() {
  modal(
    "Live view is read-only",
    "<p>Exit Workspace Switcher from its system tray menu, then take control from Connection. This keeps two apps from changing your router at once.</p>" +
      footer("nav:connection", "Open connection"),
  );
}
function change(op, v) {
  if (meta.watch || (meta.classic && !meta.shared)) {
    handoff();
    return;
  }
  if (busy) {
    toast("A refresh is running. Try again in a moment.");
    return;
  }
  post(op, v);
}
function move(i, j) {
  if (i < 0 || j < 0 || j >= order.length) return;
  order.splice(j, 0, ...order.splice(i, 1));
  custom = dirty = true;
  draw();
}
function savePrefs() {
  post("settings", prefs);
}
function invoke(s) {
  const [op, v] = s.split(":"),
    id = Number(v);
  const field = $("#field")?.value?.trim();
  if (op === "applyThreshold" && (!/^\d{1,2}$/.test(field) || Number(field) < 1)) {
    toast("Use a whole percentage from 1 to 99.");
    $("#field").reportValidity();
    return;
  }
  if (dialog.open) dialog.close();
  switch (op) {
    case "dismiss":
      return;
    case "discard":
      dirty = false;
      go(v);
      return;
    case "nav":
      go(v);
      return;
    case "details":
      detail(id);
      return;
    case "filter":
      filter = v;
      draw();
      return;
    case "span":
      span = id;
      draw();
      return;
    case "theme":
      prefs.Theme = v;
      document.documentElement.dataset.theme = v;
      savePrefs();
      draw();
      return;
    case "toggle":
      if (v.startsWith("include")) {
        const r = order[+v.slice(7)],
          a = d.rows.find((x) => x.id === r.id);
        if (r.id === d.pin || a.disabled) {
          toast("Pinned or disabled workspaces cannot be excluded.");
          return;
        }
        r.excluded = !r.excluded;
        dirty = true;
        draw();
        return;
      }
      if (v === "startup") {
        post("startup", !meta.login);
        return;
      }
      prefs[v] = !prefs[v];
      savePrefs();
      draw();
      return;
    case "up":
      move(id, id - 1);
      return;
    case "down":
      move(id, id + 1);
      return;
    case "reset":
      resetOrder();
      draw();
      return;
    case "business":
      order.sort(
        (a, b) => Number(d.rows[a.id].plan !== "Business") - Number(d.rows[b.id].plan !== "Business"),
      );
      custom = true;
      dirty = true;
      draw();
      return;
    case "equal":
      order.sort((a, b) => a.id - b.id);
      custom = false;
      dirty = true;
      draw();
      return;
    case "saveOrder":
      if (!order.some((x) => !x.excluded && !d.rows[x.id].disabled)) {
        toast("Include at least one enabled workspace.");
        return;
      }
      if (order.some((x) => x.id === d.routed && x.excluded && !d.rows[x.id].excluded)) {
        modal(
          "Exclude the last used workspace?",
          "<p>New requests will need another available workspace.</p>" +
            footer("commitOrder", "Save changes"),
        );
        return;
      }
      return invoke("commitOrder");
    case "commitOrder":
      change(
        "order",
        order.map((x, i) => ({ ...x, rank: custom ? Math.min(9, i + 1) : 1 })).sort((a, b) => a.id - b.id),
      );
      return;
    case "threshold":
      modal(
        "Switching threshold",
        `<p>Switch when either allowance falls to this percentage or below. Applies to every profile.</p><label class="setting">Remaining percentage<input id="field" type="number" required min="1" max="99" step="1" value="${d.threshold > 0 ? d.threshold : 5}"></label>` +
          footer("applyThreshold", "Save threshold"),
      );
      $("#field").select();
      return;
    case "applyThreshold":
      change("threshold", Number(field));
      return;
    case "rename":
      modal(
        "Rename workspace",
        `<input id="field" aria-label="Display name" value="${esc(label(id))}" class="wide" maxlength="32" required>` +
          footer("saveName:" + v, "Save name"),
      );
      $("#field").select();
      return;
    case "saveName":
      post("rename", { id, name: field });
      return;
    case "pin":
      if (meta.watch) return handoff();
      modal(
        "Pin " + label(id) + "?",
        "<p>Use only this workspace for new requests across projects. Automatic switching will turn off.</p>" +
          footer("confirmPin:" + id, "Pin workspace"),
      );
      return;
    case "confirmPin":
      change("switch", id);
      return;
    case "automatic":
    case "signin":
      change(op);
      return;
    case "control":
      if (meta.classic) return handoff();
      modal(
        "Take control of shared profiles?",
        "<p>Relay will use the same profile store and router. Switching, thresholds and priority changes will apply across projects. Keep the classic app closed.</p>" +
          footer("take", "Take control"),
      );
      return;
    case "take":
      post("control", true);
      return;
    case "observe":
      post("control", false);
      return;
    case "detach":
      modal(
        "Disconnect this folder?",
        "<p>Relay will return to its own profile store. Your original files and router will remain in place.</p>" +
          footer("detachNow", "Disconnect"),
      );
      return;
    case "detachNow":
      post("detach");
      return;
    case "repair":
    case "reconnect":
    case "direct":
      if (meta.watch) return handoff();
      modal(
        { repair: "Repair connection?", reconnect: "Reconnect Relay?", direct: "Use direct mode?" }[op],
        "<p>Finish active work first. This changes desktop routing and may interrupt requests. Quit and reopen Codex after the change.</p>" +
          footer("confirm:" + op, "Continue"),
      );
      return;
    case "confirm":
      change(v);
      return;
    case "updates":
      checking = true;
      draw();
      post("updates");
      return;
    case "discord":
      modal(
        "Discord notifications",
        '<p>Use a webhook from a private Discord channel. Relay encrypts it for this Windows user. Notifications include workspace numbers and events.</p><input type="password" class="wide" id="field" autocomplete="off" placeholder="Private webhook URL" aria-label="Webhook URL">' +
          (meta.discord ? btn("forget", "Remove webhook", "", "danger") : "") +
          footer("hook", "Enable alerts"),
      );
      return;
    case "forget":
      post("discord", "");
      return;
    case "hook":
      if (field) post("discord", field);
      return;
    default:
      post(op);
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-op]");
  if (b && !b.disabled) invoke(b.dataset.op);
});
document.addEventListener("change", (e) => {
  if (e.target.id === "interval") {
    prefs.RefreshSeconds = +e.target.value;
    savePrefs();
    draw();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && dialog.open && e.target.id === "field") {
    dialog.querySelector(".primary")?.click();
    return;
  }
  if (dialog.open || e.target.matches("input,select")) return;
  if (e.key === "F5" || (e.ctrlKey && e.key === "r")) {
    e.preventDefault();
    if (!busy) post("refresh");
  }
  if (e.ctrlKey && e.key === ",") {
    e.preventDefault();
    go("settings");
  }
});
document.addEventListener("dragstart", (e) => {
  let el = e.target.closest("[data-pos]");
  if (el) {
    dragId = +el.dataset.pos;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(dragId));
  } else e.preventDefault();
});
document.addEventListener("dragover", (e) => {
  let el = e.target.closest("[data-pos]");
  if (el && dragId != null) {
    e.preventDefault();
    el.classList.add("over");
  }
});
document.addEventListener("dragleave", (e) => e.target.closest("[data-pos]")?.classList.remove("over"));
document.addEventListener("drop", (e) => {
  e.preventDefault();
  let el = e.target.closest("[data-pos]");
  if (el && dragId != null) move(dragId, +el.dataset.pos);
  dragId = null;
});
document.addEventListener("dragend", () => {
  dragId = null;
  document.querySelectorAll(".over").forEach((x) => x.classList.remove("over"));
});
function receive(m) {
  switch (m.type) {
    case "tick":
      timeLeft = m.left;
      night = m.night;
      tick();
      break;
    case "prefs": {
      let changed = JSON.stringify(meta) !== JSON.stringify(m);
      meta = m;
      prefs = m.prefs;
      document.documentElement.dataset.theme = prefs.Theme;
      document.documentElement.dataset.motion = prefs.Motion && meta.motion ? "on" : "off";
      if (changed) draw();
      break;
    }
    case "busy":
      busy = true;
      header();
      break;
    case "done":
      busy = false;
      header();
      break;
    case "toast":
      toast(m.text);
      break;
    case "failure":
      alertMsg = m.text;
      noNode = m.node;
      header();
      if (!d) draw();
      break;
    case "update":
      update = m;
      checking = false;
      if (page === "updates") draw();
      break;
    case "data": {
      const first = !d;
      d = m.data;
      noNode = false;
      if (d.message === "Workspace order saved.") dirty = false;
      alertMsg = d.failed
        ? d.message || "Showing cached data. Refresh to verify usage."
        : d.rows.length &&
            Date.now() - Math.max(...d.rows.map((x) => x.updated)) >
              Math.max(180000, prefs.RefreshSeconds * 2000)
          ? "Usage may be stale. Check the manager connection."
          : "";
      if (!d.failed && d.message && d.message !== lastMessage) toast(d.message);
      lastMessage = d.message;
      if (first || (!["settings", "updates"].includes(page) && dragId == null)) {
        const focus = document.activeElement?.dataset?.op;
        draw(first);
        if (focus && !dialog.open)
          document.querySelector('[data-op="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
      } else header();
      break;
    }
  }
}
let lastMessage = "";
$("#controls").innerHTML =
  ib("min", "minus", "Minimize") + ib("max", "square", "Maximize or restore") + ib("close", "x", "Close");
window.addEventListener("resize", graph);
window.chrome.webview.addEventListener("message", (e) => receive(e.data));
post("ready");
