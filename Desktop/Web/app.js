"use strict";
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
const icon = (k) => (k ? `<svg class="ico" aria-hidden="true"><use href="#i-${k}"/></svg>` : "");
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
  pendingRoute = null,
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
const palette = ["#cac3b5", "#c1cac1", "#d2c3b9", "#b9c5ce", "#d4c9b2", "#cbc2cd"];
const when = (n) =>
  new Date(n).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
const date = (n) => new Date(n).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const label = (id) => prefs.Names?.[id] || d?.names?.[id] || "Workspace " + (id + 1);
const pct = (n) => (n < 0 ? "—" : Math.round(n) + "%");
const peak = (r) =>
  (r.short >= 0 && r.short <= (r.floor5 ?? d.threshold)) ||
  (r.week >= 0 && r.week <= (r.floor7 ?? d.threshold));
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
function meter(value, reset, style, floor) {
  const low = value >= 0 && value <= floor;
  const at = reset ? esc(new Date(reset).toLocaleString()) : "Reset unavailable";
  return (
    '<div class="meter" title="Reset · ' +
    at +
    '"><div class="amount"><div class="track ' +
    style +
    (low ? " hold" : "") +
    '"><i style="transform:scaleX(' +
    Math.max(0, Math.min(100, value)) / 100 +
    ')"></i></div><b class="' +
    (low ? "low" : "") +
    '">' +
    pct(value) +
    '</b></div><small data-time="' +
    reset +
    '">' +
    duration(reset) +
    "</small></div>"
  );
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
function rowActions(r) {
  const name = label(r.id);
  let action = "";
  if (d.route === "Connected" && !meta.watch) {
    if (r.id === d.pin) {
      action = btn(
        "automatic",
        "Unpin",
        "pin-off",
        "quick outline",
        "Unpin " + name + " and resume automatic switching",
      );
    } else if (ready(r)) {
      action = auto()
        ? btn("quick:" + r.id, "Pin", "pin", "quick", "Pin " + name + " and pause automatic switching")
        : btn("quick:" + r.id, "Switch", "arrow-right", "quick", "Switch to " + name + " and keep it pinned");
    }
  }
  return '<div class="rowActions">' + action + ib("details:" + r.id, "ellipsis", "Manage " + name) + "</div>";
}
function routingControl(current) {
  if (meta.watch || d.route !== "Connected") return btn("nav:connection", "Connection", "unplug", "outline");
  const hint = !auto()
    ? "Resume automatic switching"
    : current && ready(current)
      ? "Turn off automatic switching and pin " + label(current.id)
      : "Choose an available workspace to pin";
  return (
    '<div class="autoControl" title="' +
    esc(hint) +
    '">Automatic' +
    toggle("automatic", "Automatic switching", auto()) +
    "</div>"
  );
}
function tick() {
  const task = pendingRoute?.op || busy;
  if ($("#clock"))
    $("#clock").textContent = busy
      ? { switch: "Switching…", automatic: "Unpinning…" }[task] || "Refreshing…"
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
  $("#version").textContent = meta.version || "";
  $("#nav").innerHTML = Object.keys(nav).slice(0, 6).map(item).join("");
  $("#side").innerHTML =
    item("updates") +
    item("settings") +
    `<div class="sideStatus"><div class="align">${icon("moon-star")}<span id="nightText">${nightText()}</span></div><small>Codex Multi ${esc(meta.version)}${meta.watch ? " · Live view" : ""}</small></div>`;
  document.body.dataset.page = page;
  $("#title").textContent = nav[page][0];
}
function header() {
  const live = d && d.route === "Connected" && prefs.Live !== false && !meta.watch && !d.failed;
  $("#health").innerHTML = d
    ? '<span title="' +
      (live ? "Connected · Watching local usage changes" : "Router status") +
      '"><i class="dot ' +
      (d.route === "Connected" ? "good" : "low") +
      '"></i>' +
      (live ? "Live" : esc(d.route)) +
      "</span>"
    : "";
  if (
    $("#refresh button") &&
    $("#refresh button").disabled === !!busy &&
    $("#refresh").dataset.watch === String(meta.watch) &&
    !alertMsg &&
    $("#warning").hidden
  ) {
    tick();
    return;
  }
  $("#refresh").dataset.watch = String(meta.watch);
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
function workspaceRow(r) {
  const current = r.id === selected() && d.route === "Connected";
  return (
    '<tr data-id="' +
    r.id +
    '" class="' +
    (current ? "currentRow" : "") +
    '"><td>' +
    btn("details:" + r.id, person(r), "", "person") +
    "</td><td>" +
    meter(r.short, r.shortReset, "", r.floor5 ?? d.threshold) +
    "</td><td>" +
    meter(r.week, r.weekReset, "week", r.floor7 ?? d.threshold) +
    "</td><td>" +
    status(r) +
    "</td><td>" +
    rowActions(r) +
    "</td></tr>"
  );
}
function currentInfo(r, count) {
  if (!r) return "<h2>Waiting for a request</h2><p>" + count + " available workspaces</p>";
  const state = d.route !== "Connected" ? "Routing paused" : auto() ? "Last used" : "Pinned workspace";
  return (
    '<div class="mode">' +
    icon(auto() ? "activity" : "pin") +
    "<span>" +
    state +
    "</span></div>" +
    '<div class="currentName" title="' +
    esc(label(r.id)) +
    '">' +
    esc(label(r.id)) +
    "</div>" +
    '<div class="stats">' +
    ["short", "week"]
      .map(
        (key, i) =>
          '<div><span><i class="key ' +
          (i ? "week" : "") +
          '"></i>' +
          (i ? "Weekly" : "5-hour") +
          "</span><b>" +
          pct(r[key]) +
          "</b></div>",
      )
      .join("") +
    "</div>"
  );
}
function home() {
  if (!d.rows.length) return empty();
  const current = d.rows.find((x) => x.id === selected()),
    count = d.rows.filter(ready).length;
  const rows = d.rows.filter((x) => filter === "All" || (filter === "Available" ? ready(x) : !ready(x)));
  const last = Math.max(...d.rows.map((r) => r.updated));
  const filters = [
    ["All", d.rows.length],
    ["Available", count],
    ["Limited", d.rows.length - count],
  ]
    .map(([k, n]) =>
      btn("filter:" + k, k + ' <span class="count">' + n + "</span>", "", filter === k ? "on" : ""),
    )
    .join("");
  const ranges = [1, 6, 24]
    .map((n) =>
      btn("span:" + n, n + "h", "", span === n ? "on" : "", "Last " + n + (n === 1 ? " hour" : " hours")),
    )
    .join("");
  return (
    '<section class="spot"><div class="identity">' +
    currentInfo(current, count) +
    '</div><div class="graph"><div class="titleline"><strong>Allowance remaining</strong>' +
    grow +
    '<div class="tabs ranges">' +
    ranges +
    '</div></div><div class="chart" id="graph" tabindex="0" role="group" aria-label="Allowance history. Use left and right arrow keys for recorded values."></div></div></section>' +
    '<div class="titleline toolbar"><div class="tabs filters">' +
    filters +
    '</div><div class="tools">' +
    btn(
      "threshold",
      "Threshold " + (d.threshold < 0 ? "· Mixed" : d.threshold + "%"),
      "sliders-horizontal",
      "outline",
    ) +
    routingControl(current) +
    "</div></div>" +
    '<div class="tableFrame"><table class="table workspaces"><colgroup><col class="nameCol"><col><col><col class="stateCol"><col class="actionsCol"></colgroup><thead><tr><th>Workspace</th><th>5-hour remaining</th><th>Weekly remaining</th><th>Status</th><th aria-label="Actions"></th></tr></thead><tbody>' +
    rows.map(workspaceRow).join("") +
    "</tbody></table>" +
    (rows.length ? "" : '<div class="empty">No workspaces in this filter.</div>') +
    "</div>" +
    '<div class="tablefoot"><span>' +
    (last ? "Updated " + when(last) : "Waiting for usage") +
    "</span>" +
    grow +
    (meta.watch
      ? btn("nav:connection", "Live view · Manage connection", "eye", "link")
      : btn("signin", "Add workspace", "plus", "link")) +
    "</div>"
  );
}
function empty() {
  return `<section class="empty">${icon("layers")}<h2>${meta.watch ? "Waiting for a usage snapshot" : "Connect a workspace"}</h2><p>${meta.watch ? "Refresh the classic manager to populate your workspace list." : "Sign in with Codex or connect an existing manager folder."}</p><div class="actionRow">${meta.watch ? btn("nav:connection", "Connection") : btn("signin", "Sign in", "log-in", "primary") + btn("link", "Open manager folder", "folder-open", "outline")}</div></section>`;
}
// Percentages are observations, not interpolated usage. A gap ends the path.
const recent = [];
let graphMinute = -1;
function samples(id, start, now) {
  const points = [new Map(), new Map()];
  const active = d.rows.find((r) => r.id === id);
  if (!active) return [[], []];
  function add(row, t) {
    if (!row) return;
    for (let k = 0; k < 2; k++) {
      const at = Math.min(t, row[k + 3] || t),
        value = row[k + 1];
      if (at < start || at > now || !Number.isFinite(at)) continue;
      const point = Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
      if (point !== null || !points[k].has(at)) points[k].set(at, point);
    }
  }
  for (const [t, , rows] of d.series || [])
    if (t >= start)
      add(
        rows.find((r) => r[0] === id),
        t,
      );
  for (const p of recent) if (p.id === id && p.ref === active.ref && p.t >= start) add(p.values, p.t);
  const values = reading(active);
  add(values, now);
  return points.map((m) => Array.from(m).sort((a, b) => a[0] - b[0]));
}
function reading(r) {
  return [r.id, r.valid ? r.short : -1, r.valid ? r.week : -1, r.shortAt || r.updated, r.weekAt || r.updated];
}
function graph() {
  graphMinute = Math.floor(Date.now() / 60000);
  const el = $("#graph");
  if (!el || !d) return;
  const now = Date.now(),
    start = now - span * 3600000;
  const w = el.clientWidth,
    h = el.clientHeight,
    b = h - 24,
    end = w - 43;
  if (w < 100 || h < 55) return;
  const x = (t) => 6 + ((t - start) / (now - start)) * (end - 6),
    y = (v) => b - ((b - 8) * v) / 100;
  const pts = samples(selected(), start, now);
  let svg = "";
  for (const v of [0, 25, 50, 75, 100])
    svg +=
      '<path d="M6 ' +
      y(v) +
      " H" +
      end +
      '" stroke="var(--line)" stroke-dasharray="3 4"/><text x="' +
      (w - 1) +
      '" text-anchor="end" y="' +
      (y(v) + 4) +
      '">' +
      v +
      "%</text>";
  const labels = w < 420 ? 2 : 4;
  for (let i = 0; i <= labels; i++) {
    const t = start + ((now - start) * i) / labels;
    const time =
      i === labels ? "Now" : new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    svg +=
      '<text x="' +
      x(t) +
      '" y="' +
      (h - 1) +
      '" text-anchor="' +
      (!i ? "start" : i === labels ? "end" : "middle") +
      '">' +
      time +
      "</text>";
  }
  const gap = Math.min(900000, Math.max(90000, (prefs.RefreshSeconds || 300) * 2500));
  const times = new Set();
  for (const k of [1, 0]) {
    let path = "",
      prev = null,
      dot = "";
    const color = k ? "var(--second)" : "var(--series)";
    for (const [t, v] of pts[k]) {
      if (v === null) {
        prev = null;
        continue;
      }
      times.add(t);
      const a = x(t).toFixed(2),
        z = y(v).toFixed(2);
      const split = !prev || t - prev[0] > gap;
      path += split ? "M" + a + " " + z + "h0.1" : "H" + a + (prev[1] !== v ? "V" + z : "");
      prev = [t, v];
      dot =
        '<circle cx="' +
        a +
        '" cy="' +
        z +
        '" r="3.25" fill="' +
        color +
        '" stroke="var(--surface)" stroke-width="1.25"/>';
    }
    if (path)
      svg +=
        '<path d="' +
        path +
        '" fill="none" stroke="' +
        color +
        '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ' +
        (k ? 'stroke-dasharray="6 3"' : "") +
        "/>" +
        dot;
  }
  const ticks = Array.from(times).sort((a, b) => a - b);
  el.innerHTML =
    '<svg viewBox="0 0 ' +
    w +
    " " +
    h +
    '" aria-hidden="true">' +
    svg +
    '<path id="cursor" visibility="hidden" stroke="var(--mid)" stroke-dasharray="2 2"/></svg><div class="tooltip" hidden aria-live="polite"></div>';
  el.onpointermove = el.onpointerleave = el.onkeydown = el.onblur = null;
  if (!ticks.length) {
    el.insertAdjacentHTML("beforeend", '<span class="noHistory">No readings in this period</span>');
    return;
  }
  const tip = el.querySelector(".tooltip"),
    line = el.querySelector("#cursor");
  let pos = ticks.length;
  function show(i) {
    pos = Math.min(ticks.length - 1, Math.max(0, i));
    const t = ticks[pos],
      px = x(t);
    const value = (k) => {
      const sample = pts[k].findLast((p) => p[0] <= t);
      return !sample || sample[1] === null || t - sample[0] > gap
        ? "—"
        : pct(sample[1]) + (t !== sample[0] ? " at " + when(sample[0]) : "");
    };
    line.setAttribute("d", "M" + px + " 5V" + b);
    line.setAttribute("visibility", "visible");
    tip.innerHTML =
      "<b>" +
      date(t) +
      " · " +
      new Date(t).toLocaleTimeString() +
      "</b><div>5-hour <strong>" +
      value(0) +
      "</strong></div><div>Weekly <strong>" +
      value(1) +
      "</strong></div>";
    tip.hidden = false;
    tip.style.left =
      Math.max(
        0,
        Math.min(w - tip.offsetWidth, px + tip.offsetWidth + 12 > w ? px - tip.offsetWidth - 12 : px + 12),
      ) + "px";
  }
  const hide = () => {
    tip.hidden = true;
    line.setAttribute("visibility", "hidden");
  };
  el.onpointermove = (e) => {
    const px = e.clientX - el.getBoundingClientRect().left;
    let l = 0,
      r = ticks.length - 1;
    while (l < r) {
      const m = (l + r) >> 1;
      if (x(ticks[m]) < px) l = m + 1;
      else r = m;
    }
    if (l > 0 && Math.abs(x(ticks[l - 1]) - px) < Math.abs(x(ticks[l]) - px)) l--;
    if (Math.abs(x(ticks[l]) - px) > Math.max(8, ((end - 6) * gap) / (now - start))) return hide();
    show(l);
  };
  el.onpointerleave = el.onblur = hide;
  el.onkeydown = (e) => {
    if (e.key === "Escape") return hide();
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      show(
        e.key === "End" ? ticks.length - 1 : e.key === "Home" ? 0 : pos + (e.key === "ArrowLeft" ? -1 : 1),
      );
    }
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
            ? "The classic manager owns the router. Codex Multi only monitors this connection."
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
        (meta.watch
          ? ""
          : pref("Live", "Live updates", "Show local router and usage changes between full checks.")) +
          setting(
            "Full refresh interval",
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
// Keep button nodes, focus and pointer capture while readings update.
function reconcile(old, fresh) {
  if (old.isEqualNode(fresh)) return;
  if (
    old.nodeType !== fresh.nodeType ||
    old.nodeName !== fresh.nodeName ||
    (old.nodeType === 1 && old.dataset.op !== fresh.dataset.op)
  ) {
    old.replaceWith(fresh.cloneNode(true));
    return;
  }
  if (old.nodeType !== 1) {
    old.nodeValue = fresh.nodeValue;
    return;
  }
  if (old.id === "graph") return;
  for (const a of [...old.attributes]) if (!fresh.hasAttribute(a.name)) old.removeAttribute(a.name);
  for (const a of fresh.attributes)
    if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
  while (old.childNodes.length > fresh.childNodes.length) old.lastChild.remove();
  for (const [i, n] of fresh.childNodes.entries()) {
    if (!old.childNodes[i]) old.append(n.cloneNode(true));
    else reconcile(old.childNodes[i], n);
  }
}
function refreshView(first = false) {
  const focus = document.activeElement?.dataset?.op;
  if (!first && page === "home" && $("#graph") && d.rows.length) {
    const temp = $("#page").cloneNode(false);
    temp.innerHTML = home();
    reconcile($("#page"), temp);
    header();
    graph();
  } else draw(first);
  if (focus && !dialog.open && document.activeElement === document.body)
    document.querySelector('[data-op="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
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
      setting("Display name", "Only saved in Codex Multi.", btn("rename:" + id, "Rename", "", "outline")) +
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
    if (
      (busy === "refresh" || busy === "status") &&
      !pendingRoute &&
      (op === "switch" || op === "automatic")
    ) {
      pendingRoute = {
        op,
        v,
        pin: d.pin,
        ref: d.rows.find((r) => r.id === v)?.ref,
        manager: prefs.Manager,
        name: op === "switch" ? label(v) : "",
      };
      tick();
      return;
    }
    if (pendingRoute || ["switch", "automatic"].includes(busy))
      return toast("A workspace change is already in progress.");
    toast("A refresh is running. Try again in a moment.");
    return;
  }
  if (op === "switch") {
    const ref = d.rows.find((r) => r.id === v)?.ref;
    if (ref) v = String(v) + ":" + ref;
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
      if (v === "automatic") {
        if (!auto()) return change("automatic");
        const current = d.rows.find((x) => x.id === selected());
        if (current && ready(current)) return change("switch", current.id);
        toast("Pin an available workspace to switch to manual routing.");
        return;
      }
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
    case "quick":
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
        "<p>Codex Multi will use the same profile store and router. Switching, thresholds and priority changes will apply across projects. Keep the classic app closed.</p>" +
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
        "<p>Codex Multi will return to its own profile store. Your original files and router will remain in place.</p>" +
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
        { repair: "Repair connection?", reconnect: "Reconnect Codex Multi?", direct: "Use direct mode?" }[op],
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
        '<p>Use a webhook from a private Discord channel. Codex Multi encrypts it for this Windows user. Notifications include workspace numbers and events.</p><input type="password" class="wide" id="field" autocomplete="off" placeholder="Private webhook URL" aria-label="Webhook URL">' +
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
      if (page === "home" && d && Math.floor(Date.now() / 60000) !== graphMinute) graph();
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
      busy = m.action || true;
      header();
      break;
    case "done":
      busy = false;
      header();
      if (pendingRoute) {
        const { op, v, pin, manager, name, ref } = pendingRoute;
        pendingRoute = null;
        const validTarget =
          op === "automatic" ||
          (label(v) === name && d.rows.some((r) => r.id === v && r.ref === ref && ready(r)));
        if (manager === prefs.Manager && pin === d.pin && d.route === "Connected" && validTarget)
          change(op, v);
        else toast("Routing or availability changed. Check the workspace list and try again.");
      }
      break;
    case "toast":
      toast(m.text);
      break;
    case "failure":
      pendingRoute = null;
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
    case "live": {
      if (!d || busy || meta.watch || prefs.Live === false || d.failed) break;
      const next = m.data;
      if (!next?.live) break;
      if (d.rows.length !== next.rows.length || d.rows.some((r, i) => r.ref !== next.rows[i]?.ref)) {
        if (dialog.open) dialog.close();
        recent.length = 0;
        dirty = false;
        post("status");
        break;
      }
      const changed =
        JSON.stringify(d.rows) !== JSON.stringify(next.rows) ||
        d.pin !== next.pin ||
        d.routed !== next.routed ||
        d.route !== next.route ||
        d.threshold !== next.threshold;
      if (!changed) break;
      const t = Date.now();
      for (const r of next.rows)
        if (r.updated !== d.rows.find((x) => x.id === r.id)?.updated)
          recent.push({ id: r.id, ref: r.ref, t, values: reading(r) });
      if (recent.length > 12000) recent.splice(0, recent.length - 12000);
      d = { ...d, ...next };
      if (page === "home" || (page === "routing" && !dirty && !dragId) || page === "connection")
        refreshView();
      else header();
      break;
    }
    case "data": {
      const first = !d;
      if (
        d &&
        (d.rows.length !== m.data.rows.length || d.rows.some((r, i) => r.ref !== m.data.rows[i]?.ref))
      ) {
        if (dialog.open) dialog.close();
        dirty = false;
        recent.length = 0;
      }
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
        refreshView(first);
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
