"use strict";
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
const icon = (k) => (k ? `<svg class="ico" aria-hidden="true"><use href="#i-${k}"/></svg>` : "");
// Both assets are local. The adjacent text supplies the accessible name.
const accountLogo =
  '<img class="portrait" src="codex.png" alt="" width="35" height="35" draggable="false" />';
const appLogo = '<img class="appLogo" src="app-icon.png" alt="" width="40" height="40" draggable="false" />';
const btn = (op, text, ico = "", cl = "", title = "", disabled = false, accessibleName = title) =>
  `<button data-op="${op}" class="${cl}" ${title ? 'title="' + esc(title) + '" aria-label="' + esc(accessibleName) + '"' : ""} ${disabled ? "disabled" : ""}>${icon(ico)}${text}</button>`;
const ib = (op, ico, title) => btn(op, "", ico, "icon", title);
const post = (op, val) => window.chrome.webview.postMessage({ op, val });

const nav = {
  home: ["Overview", "home"],
  activity: ["Activity", "activity"],
  reports: ["Reports", "usage"],
  settings: ["General", "settings"],
  appearance: ["Appearance", "palette"],
  routing: ["Routing", "route"],
  night: ["Overnight", "moon"],
  connection: ["Connection", "connect"],
  updates: ["Updates", "download"],
  about: ["About", "info"],
};
const dialog = $("#dialog"),
  pop = $("#pop");
let meta = {},
  prefs = {},
  d = null,
  page = "home",
  filter = "All",
  scope = "All",
  span = 6,
  busy = false,
  probing = false,
  night = false,
  toastTimer,
  update,
  checking = false,
  alertMsg = "",
  noNode = false,
  drag = null,
  menuOwner = null,
  detailId = null,
  lastMessage = "",
  pending = null;
const grow = '<span class="grow"></span>';
const clockFormatter = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const when = (n) => clockFormatter.format(n);
const date = (n) => dateFormatter.format(n);
const label = (id) =>
  prefs.Names?.[find(id)?.ref] || prefs.Names?.[id] || d?.names?.[id] || "Workspace " + (id + 1);
const pct = (n) => (!Number.isFinite(n) || n < 0 ? "—" : Math.round(Math.min(100, n)) + "%");
const floorFor = (r, k) => (k === "short" ? r.floor5 : r.floor7) ?? d.threshold;
const atFloor = (r, k) => Number.isFinite(r[k]) && r[k] >= 0 && r[k] <= floorFor(r, k);
const peak = (r) => atFloor(r, "short") || atFloor(r, "week");
const ready = (r) => r.ready && r.valid && !peak(r) && !r.excluded && !r.disabled;
const auto = () => d.pin < 0;

function timeRemaining(t, now = Date.now()) {
  if (!t) return "Reset unknown";
  let n = Math.ceil((t - now) / 1000);
  if (n <= 0) return "Awaiting reset";
  const day = Math.floor(n / 86400),
    h = Math.floor(n / 3600) % 24,
    m = Math.floor(n / 60) % 60;
  return day ? day + "d " + h + "h" : h ? h + "h " + m + "m" : m ? m + "m " + (n % 60) + "s" : n + "s";
}
function toast(msg) {
  const el = dialog.open ? $("#dialogStatus") : $("#notice");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  if (el.id !== "notice") $("#notice").classList.remove("show");
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}
function modal(title, content, leading = "") {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<div class="titleline">${leading}<h2 id="dialogTitle">${esc(title)}</h2>${grow}${ib("dismiss", "x", "Close dialog")}</div>${content}`;
  detailId = null;
  dialog.className = "";
  dialog.insertAdjacentHTML("beforeend", '<div id="dialogStatus" role="status"></div>');
  dialog.showModal();
}
const footer = (op, text, disabled = false) =>
  `<div class="actionRow">${btn("dismiss", "Cancel")}${btn(op, text, "", "primary", "", disabled)}</div>`;
const setting = (title, hint, control) =>
  `<div class="setting"><div><h3>${title}</h3>${hint ? `<p>${hint}</p>` : ""}</div>${control}</div>`;
const toggle = (id, text, v) =>
  `<button class="toggle" data-op="toggle:${id}" role="switch" aria-label="${esc(text)}" aria-checked="${!!v}"></button>`;
const pref = (id, text, hint = "") => setting(text, hint, toggle(id, text, prefs[id]));
const panel = (body) => '<div class="panel">' + body + "</div>";
const block = (title, body) => `<section class="block"><h2>${title}</h2>${body}</section>`;
const chip = (text, ico, cl = "") => `<span class="status ${cl}">${icon(ico)}${text}</span>`;
function empty() {
  return `<section class="empty">${appLogo}<h1>Connect a workspace</h1><p>Sign in with Codex. Windows protects the session on this PC.</p><div class="actionRow">${btn("signin", "Sign in", "log-in", "primary")}</div></section>`;
}

const group = () =>
  [...d.rows].sort((a, b) => (a.position || a.id + 1) - (b.position || b.id + 1) || a.id - b.id);
const inOrder = () => d.rows.some((r) => r.rank > 1);
const thresholdText = () => (d.threshold > 0 ? d.threshold + "%" : "Custom");
function switchLimit(r) {
  const floor = r.floor5 ?? d.threshold;
  const custom = r.customThreshold || floor !== d.threshold || (r.floor7 ?? floor) !== floor;
  const value = (r.floor7 ?? floor) === floor ? floor + "%" : "Mixed";
  return btn(
    "seatThreshold:" + r.id,
    "<span>" + value + "</span>" + icon("down"),
    "",
    "switchLimit" + (custom ? " custom" : ""),
    "Switch at " + value + " for " + label(r.id) + (custom ? " (custom)" : " (default)"),
    false,
  );
}
function limitEditor(r) {
  const account = r ? esc(label(r.id)) : "";
  const n = r ? (r.floor5 ?? d.threshold) : d.threshold;
  const title = r ? "Switch at · " + label(r.id) : "Default switch threshold";
  const hint = r
    ? "Auto moves on when either allowance for <b>" + account + "</b> reaches this level."
    : "Applies to both usage windows. Workspaces with a custom value keep their own threshold.";
  const reset = r ? btn("inherit:" + r.ref, "Use default (" + thresholdText() + ")", "", "link") : "";
  modal(
    title,
    "<p>" +
      hint +
      '</p><label class="limitField">Remaining allowance<span><input id="field" type="number" inputmode="numeric" required min="1" max="99" step="1" value="' +
      n +
      '">%</span></label>' +
      '<div class="actionRow limitActions">' +
      reset +
      grow +
      btn("dismiss", "Cancel") +
      btn(r ? "saveLimit:" + r.ref : "applyThreshold", "Save", "", "primary") +
      "</div>",
  );
  $("#field").select();
}
const find = (id) => d.rows.find((r) => r.id === id);
const last = () => find(d.routed);
const connected = () => d.route === "Connected";
const available = (r) => r.valid && r.ready && !r.disabled && !peak(r);
const current = () => {
  if (!auto()) return find(d.pin) || last() || group()[0];
  const pool = group().filter(ready);
  return (
    pool.find((r) => r.preferred) ||
    pool.find((r) => r.holding) ||
    pool.find((r) => r.recovered) ||
    (!inOrder() && pool.find((r) => r.id === d.routed)) ||
    pool[0] ||
    last() ||
    group()[0]
  );
};
// The desktop host formats the actual reset instant with Windows regional
// settings. The browser fallback keeps the standalone UI tests useful.
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const calendar = new Intl.DateTimeFormat(undefined, { dateStyle: "short" });
function resetStamp(t) {
  if (!Number.isSafeInteger(t) || t <= 0 || t > 253402300799999) return null;
  return d?.resetClock?.[t] ?? { time: when(t), day: weekday.format(t), date: calendar.format(t) };
}
function exactReset(stamp) {
  return stamp ? stamp.day + ", " + stamp.date + " · " + stamp.time : "Reset time unavailable";
}
function textTime(t, standalone = false) {
  const stamp = resetStamp(t);
  if (!stamp) return '<span class="resetUnavailable" data-time="0">Reset unknown</span>';
  const label = esc(exactReset(stamp));
  const now = Date.now();
  if (t <= now)
    return '<span class="resetUnavailable" title="' + label + '" data-time="' + t + '">Awaiting reset</span>';
  const remaining = timeRemaining(t, now);
  if (standalone) return '<span data-time="' + t + '">Resets in ' + remaining + "</span>";
  const iso = new Date(t).toISOString();
  const wide = stamp.time.length > 9 || stamp.day.length > 4 || /[\u2e80-\uffff]/.test(stamp.time);
  return (
    '<span class="resetLine' +
    (wide ? " wideStamp" : "") +
    '" data-time="' +
    t +
    '" title="' +
    label +
    '">' +
    '<span class="countdown"><span class="resetVerb">Resets </span><span class="resetIn">in </span><span class="timeLeft">' +
    remaining +
    "</span></span>" +
    '<time class="resetAt" datetime="' +
    iso +
    '" aria-label="Local reset, ' +
    label +
    '"><span class="resetDay">' +
    esc(stamp.day) +
    " </span><bdi>" +
    esc(stamp.time) +
    "</bdi></time></span>"
  );
}
function person(r, marker = "") {
  return (
    accountLogo +
    `<div class="identity"><strong title="${esc(label(r.id))}">${esc(label(r.id))}</strong><small><span class="plan">${esc(r.plan)}</span>${marker}</small></div>`
  );
}
const inUse = (r) => connected() && d.engine?.activeRefs?.includes(r.ref);
const currentLabel = (r) =>
  inUse(r) ? "In use" : Array.isArray(d.engine?.activeRefs) ? "Current · Idle" : "Current";
const featured = () => group().find(inUse) || current();
// The fill always represents the measured percentage. Only its surface moves.
function barCue(r, key) {
  if (!r.valid || !Number.isFinite(r[key]) || r[key] < 0) return "";
  if (atFloor(r, key)) return "limitFill";
  if (!connected() || d.failed || r.checkingFailed) return "";
  if (inUse(r)) return "activeFill";
  if (r[key] !== 100 || !auto() || !ready(r) || current()?.id === r.id) return "";
  return "reserveFill";
}
function tag(r) {
  if (inUse(r)) return ["In use", "good"];
  if (r.id === d.pin) return ["Pinned", "tone"];
  if (r.authRequired) return ["Sign in again", "warn"];
  if (r.cooldown > Date.now()) return ["Cooling down", "warn"];
  if (r.checkingFailed) return ["Check failed", "warn"];
  if (r.disabled) return ["Disabled", ""];
  if (!r.valid) return ["No reading", "warn"];
  if (r.excluded) return ["Auto off", ""];
  if (peak(r)) return [r.short === 0 || r.week === 0 ? "Limit reached" : "At threshold", "warn"];
  if (!r.ready) return ["Unavailable", "warn"];
  if (!auto() || !connected()) return ["", ""];
  if (r === current() || r.id === current()?.id)
    return r.id === d.routed ? [currentLabel(r), "good"] : ["Next request", "tone"];
  if (r.id === d.routed) return ["Previous", ""];
  if (r.recovered) return ["Recovered", "good"];
  if (r.holding) return ["In rotation", "tone"];
  if (inOrder() && r === current()) return ["First up", "tone"];
  return ["", ""];
}
function rate(r, key) {
  const n = Number.isFinite(r[key]) ? r[key] : -1,
    low = atFloor(r, key);
  return `<div class="rate ${key} ${low ? "low" : ""}"><span><i class="lineKey ${key === "week" ? "k1" : "k0"}"></i>${key === "week" ? "Weekly" : "5-hour"}</span><strong>${n < 0 ? "—" : Math.round(n) + "<em>%</em>"}</strong>${textTime(r[key + "Reset"])}</div>`;
}
function meter(r, k) {
  const v = Number.isFinite(r[k]) ? r[k] : -1,
    floor = floorFor(r, k),
    low = atFloor(r, k);
  return `<div class="meter ${k} ${low ? "low" : ""}"><div><span class="period">${k === "short" ? "5-hour" : "Weekly"}</span><div class="track" title="Switch at ${floor}% remaining" role="meter" aria-label="${k === "short" ? "Five-hour" : "Weekly"} remaining" ${v >= 0 ? 'aria-valuenow="' + Math.min(100, v) + '"' : 'aria-valuetext="Unknown"'}><i class="${barCue(r, k)}" style="transform:scaleX(${Math.max(0, Math.min(v, 100)) / 100})"></i>${floor > 0 && floor < 100 && v >= 0 ? `<span class="floor" aria-hidden="true" style="--floor:${Number(floor)}%"></span>` : ""}</div><b>${pct(v)}</b></div>${textTime(r[k + "Reset"])}</div>`;
}
function historyPlot(id, hours) {
  return `<div class="plot" role="group" tabindex="0" data-account="${id}" data-span="${hours}" aria-label="${esc(label(id))}, remaining allowance over ${hours} hours. Use arrow keys to inspect readings."><canvas aria-hidden="true"></canvas><span class="cursor" hidden></span><div class="tip" hidden></div><div class="noData" hidden>No readings in this period</div></div>`;
}
function plot(id, large = false) {
  const periods = [1, 6, 24],
    choice = large ? "zoomSpan:" : "span:";
  return `<div class="chart"><div class="titleline"><h2>${large ? "Remaining allowance" : "Allowance history"}</h2>${grow}<div class="tabs range">${periods.map((n) => btn(choice + n, n + "h", "", n === span ? "on" : "", "Last " + n + (n === 1 ? " hour" : " hours"))).join("")}</div>${large ? "" : ib("expand:" + id, "expand", "Expand allowance history")}</div>${historyPlot(id, span)}</div>`;
}
function hero(r) {
  let mode = inUse(r)
    ? "In use"
    : !connected()
      ? "Last known"
      : !auto()
        ? "Pinned"
        : !d.rows.some(ready)
          ? "Waiting for allowance"
          : r.id === d.routed
            ? currentLabel(r)
            : r.preferred
              ? "Next request"
              : r.recovered
                ? "Recovered"
                : inOrder()
                  ? "First eligible"
                  : "Available";
  return `<section class="hero">
  <div class="summary"><button class="feature" data-op="details:${r.id}" title="View details for ${esc(label(r.id))}">${accountLogo}<div><span>${mode}</span><h1>${esc(label(r.id))}</h1></div>${icon("right")}</button>
  <div class="figures">${rate(r, "short")}${rate(r, "week")}</div>${btn("expand:" + r.id, "", "usage", "icon chartAccess", "Inspect allowance history")}</div>
  ${plot(r.id)}</section>`;
}
function actions(r, large = false) {
  const name = label(r.id),
    ok = available(r) && connected(),
    pinned = d.pin === r.id;
  const title = !connected()
    ? "Connect the router to use " + name
    : !available(r)
      ? r.disabled
        ? name + " is disabled"
        : r.valid && peak(r)
          ? name + " is at or below a switching limit"
          : "Refresh to check allowance for " + name
      : r.excluded
        ? "Include " + name + " in Auto to use it now"
        : !auto()
          ? "Use " + name + " now and resume Auto"
          : "Use " + name + " now and keep Auto on";
  const pinTitle = pinned
    ? "Unpin " + name + " and resume Auto"
    : ok
      ? "Pin " + name + " and pause Auto"
      : title;
  const pin = btn(
    pinned ? "automatic" : "pin:" + r.id,
    large ? (pinned ? "Unpin" : "Pin") : "",
    pinned ? "pinned" : "pin",
    "pinBtn " + (large ? "outline" : "icon") + (pinned ? " pinned" : ""),
    pinTitle,
    !connected() || (!ok && !pinned),
    !ok && !pinned ? "Pin " + name + ". " + pinTitle : pinTitle,
  );
  const use =
    r.preferred && auto()
      ? btn("resume", "Clear", "return", "use priority", "Clear priority and resume saved order")
      : pinned
        ? btn("automatic", "Unpin", "", "use priority", "Resume automatic switching", !connected())
        : !auto()
          ? btn("useAuto:" + r.id, "Use in Auto", "", "use", title, !ok || r.excluded)
          : btn("use:" + r.id, "Use now", "", "use", title, !ok || r.excluded);
  return `<div class="rowActions">${!large || !pinned ? use : ""}${pin}</div>`;
}
function includeToggle(r) {
  const name = label(r.id);
  const seat = toggle("seat" + r.id, "Include " + name + " in Auto", !r.disabled && !r.excluded).replace(
    'class="toggle"',
    'title="' +
      esc(r.disabled ? "Workspace disabled" : r.excluded ? "Include in Auto" : "Skip in Auto") +
      '" class="toggle"' +
      (r.disabled ? " disabled" : ""),
  );
  return seat;
}
function row(r, i) {
  const name = label(r.id),
    [text, tone] = tag(r),
    isActive = connected() && (inUse(r) || (!d.rows.some(inUse) && r.id === current()?.id && ready(r)));
  const mark = text ? `<span class="tag ${tone}">${text}</span>` : "";
  const handle = `<button class="handle" data-op="move:${r.id}" aria-label="Move ${esc(name)}, position ${i + 1}" title="Drag to reorder, click for options, or use Alt + ↑ / ↓">${icon("sortable")}<span>${i + 1}</span></button>`;
  const seat = switchLimit(r) + includeToggle(r);
  return `<div class="account cols ${isActive ? "active" : ""} ${r.excluded || r.disabled ? "off" : ""}" role="listitem" data-id="${r.id}">
  ${handle}<button class="person" data-op="details:${r.id}" aria-label="Details for ${esc(name)}">${person(r, mark)}</button>
  <div class="pair">${meter(r, "short")}${meter(r, "week")}</div><div class="seat">${seat}</div>
  ${actions(r)}</div>`;
}
// Keep the secondary lists out of the live DOM at ordinary window sizes.
const tall = matchMedia("(min-height: 1100px)");
tall.addEventListener("change", () => {
  if (d && page === "home") draw();
});
function home() {
  if (!d.rows.length) return empty();
  const all = group(),
    visible = all.filter(
      (r) =>
        scope === "All" ||
        (scope === "Available" ? ready(r) : scope === "Excluded" ? r.excluded || r.disabled : !available(r)),
    );
  const rows = visible.map((r) => row(r, all.indexOf(r))).join("");
  const title = scope === "All" ? "Workspaces" : scope;
  const warn = !connected()
    ? `<div class="note">${icon("unplug")}${d.route === "Direct" ? "Direct mode is on." : "Router offline."}${grow}${btn("nav:connection", "Connection", "arrow-right", "link")}</div>`
    : "";
  const tools = `<div class="toolbar titleline">
 <button class="filter" data-op="scope" aria-label="Filter workspaces, ${title}"><strong>${title}</strong> <span>${visible.length}</span>${icon("down")}</button>
 ${grow}
 ${btn("ordering", "<span>" + (inOrder() ? "In order" : "Adaptive") + "</span>" + icon("down"), "sort", "quiet", "Change account order")}
 ${btn("threshold", "<span>Default </span>" + thresholdText(), "sliders-horizontal", "quiet", "Change switching threshold")}
 <span class="split"></span><button class="master" role="switch" data-op="toggle:automatic" aria-checked="${auto()}" aria-label="Automatic switching" title="${auto() ? "Turn off Auto and pin the current workspace" : "Unpin and resume Auto"}"><span>${auto() ? "Automatic" : "Pinned"}</span><b>Auto</b><i class="toggle"></i></button>${btn("signin", "<span>Add workspace</span>", "plus", "newWorkspace", "Add workspace")}</div>`;
  return (
    warn +
    hero(featured()) +
    combined() +
    `<section class="accounts">${tools}
 <div class="cols tableHead"><span>Order</span><span>Workspace</span><span>5-hour remaining</span><span>Weekly remaining</span><span class="switchHeading"><span>Switch at</span><span>Auto</span></span><span>Actions</span></div>
 <div class="roster" role="list" aria-label="Workspaces">${rows || '<div class="empty">No workspaces in this view.' + btn("scopeSet:All", "Show all", "", "link") + "</div>"}</div></section>${tall.matches ? `<div class="extras">${overviewExtras()}</div>` : ""}`
  );
}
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

  for (const a of [...old.attributes]) if (!fresh.hasAttribute(a.name)) old.removeAttribute(a.name);
  for (const a of fresh.attributes)
    if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
  if (fresh.classList.contains("plot")) return;
  if (fresh.classList.contains("roster")) {
    for (const [i, item] of [...fresh.children].entries()) {
      const key = item.dataset.id;
      if (!key || old.children[i]?.dataset.id === key) continue;
      const oldRow = [...old.children].find((n) => n.dataset.id === key);
      if (oldRow) old.insertBefore(oldRow, old.children[i] || null);
    }
  }
  while (old.childNodes.length > fresh.childNodes.length) old.lastChild.remove();
  for (const [i, n] of fresh.childNodes.entries()) {
    if (!old.childNodes[i]) old.append(n.cloneNode(true));
    else reconcile(old.childNodes[i], n);
  }
}

function patch(el, html) {
  if (!html && !el.hasChildNodes()) return;
  const target = el.cloneNode(false);
  target.innerHTML = html;
  reconcile(el, target);
}
const setText = (el, text) => {
  if (el.textContent !== text) el.textContent = text;
};
function tick() {
  const next = document.querySelector(".upcoming [data-time]");
  if (next && Number(next.dataset.time) <= Date.now() && !drag) patch($(".extras"), overviewExtras());
  const refresh = probing || ["checked", "refresh", "status"].includes(busy);
  const btn = $("#refresh");
  if (btn) {
    btn.disabled = !!refresh || !!pending;
    btn.classList.toggle("refreshing", !!refresh);
  }
  const now = Date.now();
  for (const el of document.querySelectorAll("[data-time]")) {
    const t = +el.dataset.time;
    const value = el.querySelector(".timeLeft");
    if (value && t > now) setText(value, timeRemaining(t, now));
    else if (el.classList.contains("resetUnavailable")) {
      if (t > now) el.outerHTML = textTime(t);
    } else if (value) el.outerHTML = textTime(t);
    else setText(el, t > now ? "Resets in " + timeRemaining(t, now) : "Awaiting reset");
  }
}
function actionFeedback() {
  const el = pending?.selector && document.querySelector(pending.selector);
  for (const target of document.querySelectorAll('[data-op][aria-busy="true"]'))
    if (target !== el) target.removeAttribute("aria-busy");
  if (el) el.setAttribute("aria-busy", "true");
}
function header() {
  document.documentElement.classList.toggle("mini", !!prefs.Mini);
  patch(
    $("#modeActions"),
    btn(
      "topmost",
      "",
      prefs.OnTop ? "pin-off" : "pin",
      "icon",
      prefs.OnTop ? "Turn off always on top" : "Always on top",
    ).replace("<button", '<button aria-pressed="' + !!prefs.OnTop + '"') +
      btn(
        "miniMode",
        "",
        prefs.Mini ? "expand" : "mini",
        "icon",
        prefs.Mini ? "Exit mini mode" : "Mini mode",
      ),
  );
  $("#miniTitle").textContent = d?.rows?.length
    ? d.route !== "Connected"
      ? d.route
      : auto()
        ? "Automatic"
        : "Pinned"
    : "Multi Codex";
  tick();
  actionFeedback();
  const settings = !["home", "activity", "reports"].includes(page);
  $("#prefs").classList.toggle("on", settings);
  if (settings) $("#prefs").setAttribute("aria-current", "page");
  else $("#prefs").removeAttribute("aria-current");
  patch(
    $("#nav"),
    ["home", "activity", "reports"]
      .map(
        (k) =>
          `<button data-op="nav:${k}" aria-label="${nav[k][0]}" title="${nav[k][0]}" ${k === page ? 'class="on" aria-current="page"' : ""}>${icon(nav[k][1])}<span>${nav[k][0]}</span></button>`,
      )
      .join(""),
  );
  $("#warning").hidden = !alertMsg;
  patch(
    $("#warning"),
    alertMsg
      ? icon("circle-alert") +
          `<span class="warningText">${esc(alertMsg)}</span>` +
          (noNode ? btn("node", "Get Node.js", "arrow-up-right", "link") : "") +
          grow +
          ib("ack", "x", "Dismiss warning")
      : "",
  );
  if (!d) return;
  const live = connected() && prefs.Live && !d.failed,
    pool = group().filter(ready);
  const stamp = Math.max(0, ...d.rows.map((x) => x.updated || 0)),
    preferred = d.rows.find((x) => x.preferred);
  const state = !connected() ? d.route : d.failed ? "Cached" : live ? "Live" : "Connected";
  const chosen = d.rows.length ? current() : null;
  const next = inOrder() && pool.find((r) => r !== chosen);
  const info = pending
    ? pending.message
    : !connected()
      ? "Routing inactive"
      : !auto()
        ? "Pinned to " + label(d.pin)
        : preferred
          ? "Priority · " + label(preferred.id)
          : !pool.length && d.rows.length
            ? "No eligible workspace"
            : next
              ? "Next eligible · " + label(next.id)
              : pool.length + " of " + d.rows.length + " available";
  const status = `<i class="dot ${connected() && !d.failed ? "good" : "warn"}"></i>${esc(state)}`;
  patch(
    $("#foot"),
    btn("nav:connection", status, "", "link", "Connection settings") +
      (stamp ? `<span class="stamp">Updated ${when(stamp)}</span>` : "") +
      grow +
      (night ? btn("nav:night", "Overnight", "moon", "link") : "") +
      btn(
        "nav:routing",
        esc(info),
        pending ? "clock" : auto() ? "route" : "pin",
        "link footInfo",
        info + " · Routing settings",
        false,
        "Routing settings",
      ),
  );
}
function draw(animate = false) {
  header();
  if (drag?.active) return;
  const focus = document.activeElement?.dataset?.op;
  const oldPlot = $("#page .plot"),
    oldAccount = oldPlot?.dataset.account,
    oldSpan = oldPlot?.dataset.span;
  const body = $("#page"),
    content =
      prefs.Mini && d
        ? miniScreen()
        : d || ["settings", "appearance", "updates", "about"].includes(page)
          ? screen()
          : '<div class="loading">' +
            (alertMsg ? "Check your connection and refresh." : "Reading workspaces…") +
            "</div>";
  if (animate) body.innerHTML = content;
  else patch(body, content);
  if (pending) actionFeedback();
  if (dialog.open && detailId !== null && find(detailId)) patch($("#detail"), detailBody(find(detailId)));
  if (focus && document.activeElement === document.body && !dialog.open && !animate)
    document.querySelector('[data-op="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
  if (!animate && motion() && oldAccount && $("#page .plot")) {
    const graph = $("#page .plot"),
      switched = graph.dataset.account !== oldAccount;
    if (switched || graph.dataset.span !== oldSpan)
      graph.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 185, easing: "ease-out" });
    if (switched)
      $(".summary")?.animate(
        [
          { opacity: 0.5, transform: "translateY(3px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 200, easing: "cubic-bezier(.18,.75,.25,1)" },
      );
  }
  if (animate && motion())
    body.animate(
      [
        { opacity: 0.25, transform: "translateY(4px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 190, easing: "cubic-bezier(.16,1,.3,1)" },
    );
  timeline.schedule();
}
const motion = () =>
  document.documentElement.dataset.motion === "on" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
function go(dest) {
  if (!nav[dest]) return;
  if (prefs.Mini) post("miniMode");
  page = dest;
  filter = "All";
  $("main").scrollTop = 0;
  draw(true);
}
function detailBody(r) {
  const fmt = (ts) => esc(exactReset(resetStamp(ts)));
  return `<div class="detailHead"><div class="figures">${rate(r, "short")}${rate(r, "week")}</div>${grow}${actions(r, true)}</div>
 ${plot(r.id, true)}
 <div class="resetTimes"><span>5-hour reset <strong>${fmt(r.shortReset)}</strong></span><span>Weekly reset <strong>${fmt(r.weekReset)}</strong></span></div>
 <div class="titleline accountOptions">${includeToggle(r)} Include in Auto ${grow}<span>Switch at</span>${switchLimit(r)}${btn("rename:" + r.id, "Rename", "", "outline")}</div>
 ${'<div class="profileSession">' + btn("reauth:" + r.id, "Sign in again", "log-in", "outline") + grow + btn("removeProfile:" + r.id, "Remove", "", "danger") + "</div>"}`;
}
function detail(id) {
  const r = find(id);
  if (!r) return;
  modal(label(id), `<div id="detail">${detailBody(r)}</div>`, accountLogo);
  dialog.className = "expanded";
  detailId = id;
  timeline.schedule();
}
function change(op, value, feedback = "") {
  if (pending) return toast("Finishing the previous change…");
  const target = (op === "use" || op === "useAuto" || op === "switch") && find(value);
  if (target?.ref) value = String(target.id) + ":" + target.ref;
  if (
    ["switch", "automatic", "order", "use", "useAuto", "resume", "threshold", "seatThreshold"].includes(op)
  ) {
    pending = {
      op,
      selector: {
        switch: '[data-op="pin:' + target?.id + '"]',
        use: '[data-op="use:' + target?.id + '"]',
        useAuto: '[data-op="useAuto:' + target?.id + '"]',
        resume: '[data-op="resume"]',
        threshold: '[data-op="threshold"]',
      }[op],
      message:
        feedback ||
        {
          switch: "Pinning " + label(target?.id) + "…",
          use: "Selecting " + label(target?.id) + "…",
          useAuto: "Resuming Auto on " + label(target?.id) + "…",
          automatic: "Resuming Auto…",
          order: "Saving order…",
          resume: "Clearing priority…",
          threshold: "Saving threshold…",
          seatThreshold: "Saving workspace threshold…",
        }[op],
    };
    header();
  }
  post(op, value);
}
function saveOrder(items, ordered = inOrder()) {
  if (!items.some((x) => !x.disabled && !x.excluded)) return toast("Keep at least one workspace in Auto.");
  const list = items
    .map((x, i) => ({
      id: x.id,
      ref: x.ref,
      position: i + 1,
      rank: ordered ? Math.min(9, i + 1) : 1,
      excluded: !!x.excluded,
      wasExcluded: !!find(x.id).excluded,
    }))
    .sort((a, b) => a.id - b.id);
  change("order", list);
}
function move(id, direction) {
  const items = group(),
    i = items.findIndex((x) => x.id === id);
  const j =
    typeof direction === "number"
      ? direction
      : { first: 0, up: i - 1, down: i + 1, last: items.length - 1 }[direction];
  if (i < 0 || j < 0 || j >= items.length || i === j) return;
  items.splice(j, 0, ...items.splice(i, 1));
  saveOrder(items, true);
}
function menu(anchor, items) {
  if (menuOwner === anchor) return closeMenu();
  closeMenu();
  menuOwner = anchor;
  pop.innerHTML = items;
  anchor.setAttribute("aria-expanded", "true");
  pop.showPopover();
  const box = anchor.getBoundingClientRect();
  const x = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, box.left));
  const y = box.bottom + pop.offsetHeight > innerHeight - 8 ? box.top - pop.offsetHeight - 5 : box.bottom + 5;
  pop.style.left = x + "px";
  pop.style.top = Math.max(6, Math.min(innerHeight - pop.offsetHeight - 6, y)) + "px";
  pop.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}
function closeMenu(restore = false) {
  if (!menuOwner) return;
  const last = menuOwner;
  menuOwner = null;
  pop.hidePopover();
  pop.replaceChildren();
  last.removeAttribute("aria-expanded");
  if (restore) last.focus({ preventScroll: true });
}
function openMenu(op, id, anchor) {
  function item(op, title, ico, chosen, hint = "") {
    const label = `<div><b>${title}</b>${hint ? "<small>" + hint + "</small>" : ""}</div>${chosen ? icon("check") : ""}`;
    return btn(op, label, ico, chosen ? "chosen" : "");
  }
  if (op === "scope")
    return menu(
      anchor,
      ["All", "Available", "Limited", "Excluded"]
        .map((v, i) =>
          item(
            "scopeSet:" + v,
            i ? v : "All workspaces",
            ["team", "circle-check", "clock", "circle-off"][i],
            scope === v,
          ),
        )
        .join(""),
    );
  if (op === "ordering")
    return menu(
      anchor,
      item("mode:ordered", "In order", "list", inOrder(), "Try the first available workspace.") +
        item("mode:adaptive", "Adaptive", "shuffle", !inOrder(), "Let the router choose among equals.") +
        "<hr>" +
        item("mode:business", "Business first", "team", false) +
        item("mode:original", "Restore sign-in order", "return", false) +
        (page === "home" ? "<hr>" + item("nav:routing", "Manage accounts", "settings", false) : ""),
    );
  const items = group(),
    i = items.findIndex((x) => x.id === id);
  menu(
    anchor,
    "<div class='caption'>Move " +
      esc(label(id)) +
      "</div>" +
      ["first", "up", "down", "last"]
        .map((to, k) =>
          btn(
            "shift:" + id + ":" + to,
            ["Move to top", "Move up", "Move down", "Move to bottom"][k],
            ["first", "arrow-up", "arrow-down", "last"][k],
            "",
            "",
            k < 2 ? i === 0 : i === items.length - 1,
          ),
        )
        .join(""),
  );
}
function savePrefs() {
  post("settings", prefs);
}
function invoke(s, anchor) {
  const [op, v, extra] = s.split(":"),
    id = Number(v);
  const field = $("#field")?.value?.trim();
  if (["applyThreshold", "saveLimit"].includes(op) && (!/^\d{1,2}$/.test(field) || Number(field) < 1)) {
    toast("Use a whole percentage from 1 to 99.");
    $("#field").reportValidity();
    return;
  }

  if (op === "saveColor" && !normalizeHex(field)) {
    toast("Enter six hexadecimal digits, for example #181B20.");
    $("#field").focus();
    return;
  }
  if (op === "saveName" && !field) {
    toast("Enter a workspace name.");
    $("#field").focus();
    return;
  }
  if (op === "hook" && !field) {
    toast("Enter your private webhook URL.");
    $("#field").focus();
    return;
  }
  if (["scope", "ordering", "move"].includes(op)) return openMenu(op, id, anchor);
  closeMenu(true);
  if (op === "zoomSpan" || op === "span") {
    span = id;
    draw();
    return;
  }
  if (dialog.open && !(op === "toggle" && v.startsWith("seat"))) dialog.close();
  switch (op) {
    case "dismiss":
      return;
    case "ack":
      alertMsg = "";
      header();
      return;
    case "dismissLogin":
      signResult = null;
      draw();
      return;
    case "checkConnection":
      connectionCheck = "Testing local connection…";
      draw();
      post("checkConnection");
      return;
    case "topmost":
    case "miniMode":
      post(op);
      return;
    case "exitConfirm":
      modal(
        "Exit Multi Codex?",
        "<p>The local router keeps running. Background usage checks and reports pause until you reopen the app.</p>" +
          footer("exitApp", "Exit"),
      );
      return;
    case "nav":
      return go(v);
    case "details":
    case "expand":
      return detail(id);
    case "filter":
      filter = v;
      draw();
      return;
    case "scopeSet":
      scope = v;
      draw();
      return;
    case "shift":
      return move(id, extra);
    case "mode": {
      const items = group();
      if (v === "business")
        items.sort((a, b) => Number(a.plan !== "Business") - Number(b.plan !== "Business"));
      if (v === "original") items.sort((a, b) => a.id - b.id);
      return saveOrder(items, v !== "adaptive");
    }
    case "editColor":
      return editColor();
    case "saveColor":
      prefs.BackgroundHex = normalizeHex(field);
      applyCanvas();
      savePrefs();
      draw();
      return;
    case "defaultColor":
      prefs.BackgroundHex = "";
      applyCanvas();
      savePrefs();
      draw();
      return;
    case "theme":
      if (!themes.includes(v)) return;
      if (prefs.Theme === v) return;
      prefs.BackgroundHex = "";
      prefs.Theme = v;
      applyCanvas();
      savePrefs();
      draw();
      return;
    case "toggle":
      if (v === "automatic") {
        if (!auto()) return change("automatic");
        const r = current();
        if (connected() && r && ready(r)) return change("switch", r.id);
        return toast("Pin an available workspace to pause Auto.");
      }
      if (v.startsWith("seat")) {
        const r = find(+v.slice(4));
        if (!r || r.disabled) return toast("This workspace is disabled.");

        return saveOrder(group().map((x) => (x === r ? { ...x, excluded: !r.excluded } : x)));
      }
      if (v === "startup") return post("startup", !meta.login);
      prefs[v] = !prefs[v];
      savePrefs();
      draw();
      return;
    case "pin":
      return change("switch", id);
    case "use":
    case "useAuto":
      return change(op, id);
    case "resume":
      return change("resume");
    case "threshold":
      return limitEditor();
    case "seatThreshold":
      if (find(id)) limitEditor(find(id));
      return;
    case "saveLimit":
    case "inherit":
      if (!d.rows.some((r) => r.ref === v)) return toast("Workspace changed. Refresh and retry.");
      change("seatThreshold", { ref: v, value: op === "inherit" ? null : Number(field) });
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
      post("rename", { id, ref: find(id)?.ref, name: field });
      return;
    case "automatic":
    case "signin":
      change(op);
      return;
    case "reauth":
      if (find(id)?.ref) change("signin", find(id).ref);
      return;
    case "cancelLogin":
      delete dialog.dataset.login;
      post("cancelLogin");
      return;
    case "removeProfile":
      if (!find(id)?.ref) return;
      modal(
        "Remove " + label(id) + "?",
        "<p>This removes its saved session from Multi Codex on this PC. Your Codex account and desktop login stay in place.</p>" +
          footer("forgetProfile:" + find(id).ref, "Remove workspace"),
      );
      return;
    case "forgetProfile":
      if (d.rows.some((r) => r.ref === v)) change("forgetProfile", v);
      return;
    case "repair":
    case "reconnect":
    case "direct":
      modal(
        { repair: "Repair connection?", reconnect: "Reconnect Multi Codex?", direct: "Use direct mode?" }[op],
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
        '<p>Use a webhook from a private Discord channel. Multi Codex encrypts it for this Windows user. Notifications include workspace numbers and events.</p><input type="password" class="wide" id="field" autocomplete="off" placeholder="Private webhook URL" aria-label="Webhook URL">' +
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
  if (b && !b.disabled) invoke(b.dataset.op, b);
});
document.addEventListener("change", (e) => {
  if (e.target.id === "interval") {
    prefs.RefreshSeconds = +e.target.value;
    savePrefs();
    draw();
  }
});
document.addEventListener("keydown", (e) => {
  // Suppress the browser's reload and zoom shortcuts even in a modal,
  // where they would otherwise discard the user's unfinished edit.
  if (e.key === "F5" || (e.ctrlKey && e.key.toLowerCase() === "r")) {
    e.preventDefault();
    if (!dialog.open && !busy && !probing && !pending) post("refresh");
    return;
  }
  if (e.ctrlKey && (e.key === "0" || e.code === "Numpad0")) {
    e.preventDefault();
    closeMenu();
    post("resetSize");
    return;
  }
  if (menuOwner) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu(true);
      return;
    }
    const bs = [...pop.querySelectorAll("button:not(:disabled)")];
    const i = bs.indexOf(document.activeElement);
    if (e.key === "Tab") {
      closeMenu(true);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      bs[
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? bs.length - 1
            : (i + (e.key === "ArrowUp" ? -1 : 1) + bs.length) % bs.length
      ]?.focus();
      return;
    }
  }
  if (e.key === "Enter" && dialog.open && e.target.id === "field") {
    e.preventDefault();
    dialog.querySelector(".primary")?.click();
    return;
  }
  if (dialog.open || e.target.matches("input,select")) return;
  if (e.key === "Escape" && page !== "home" && !e.defaultPrevented) {
    go("home");
    return;
  }
  if (e.key === "Escape" && drag) {
    cancelDrag();
    draw();
    return;
  }
  if (e.altKey && e.target.matches(".handle") && ["ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    move(+e.target.closest("[data-id]").dataset.id, e.key === "ArrowUp" ? "up" : "down");
    return;
  }
  if (e.ctrlKey && e.key === ",") {
    e.preventDefault();
    go("settings");
  }
});
window.addEventListener("resize", () => {
  closeMenu();
  if (drag) {
    cancelDrag();
    draw();
  }
});
$("main").addEventListener("scroll", () => closeMenu(), { passive: true });
dialog.addEventListener("close", () => {
  if (!dialog.open) {
    detailId = null;
    dialog.replaceChildren();
    timeline.schedule();
  }
});
document.addEventListener("pointerdown", (e) => {
  const handle = e.target.closest(".handle");
  if (menuOwner && !pop.contains(e.target) && !menuOwner.contains(e.target)) closeMenu();
  if (!handle || e.button !== 0 || pending) return;
  const row = handle.closest(".account"),
    rows = [...row.parentElement.children],
    index = rows.indexOf(row);
  handle.setPointerCapture(e.pointerId);
  drag = {
    handle,
    row,
    rows,
    index,
    target: index,
    origin: e.clientY,
    pointer: e.pointerId,
    scroll: $("main").scrollTop,
    active: false,
  };
});
function cancelDrag() {
  if (!drag) return;
  cancelAnimationFrame(drag.frame);
  const { rows, handle, pointer } = drag;
  drag = null;
  if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
  for (const el of rows) {
    el.style.transform = "";
    el.classList.remove("dragging");
  }
  document.body.classList.remove("moving");
}
function drawDrag() {
  if (!drag?.active) return;
  const { row, rows, index, origin, scroll, y } = drag,
    area = $("main"),
    bounds = area.getBoundingClientRect(),
    height = row.offsetHeight;
  const speed = Math.max(
    -16,
    Math.min(
      16,
      y < bounds.top + 32 ? y - bounds.top - 32 : y > bounds.bottom - 32 ? y - bounds.bottom + 32 : 0,
    ),
  );
  const before = area.scrollTop;
  if (speed) area.scrollTop += speed;
  const delta = Math.max(
    -index * height,
    Math.min((rows.length - index - 1) * height, y - origin + area.scrollTop - scroll),
  );
  const target = (drag.target = Math.max(0, Math.min(rows.length - 1, index + Math.round(delta / height))));
  rows.forEach((el, k) => {
    el.style.transform =
      "translateY(" +
      (index === k ? delta : k < index && k >= target ? height : k > index && k <= target ? -height : 0) +
      "px)";
  });
  drag.frame = before === area.scrollTop ? 0 : requestAnimationFrame(drawDrag);
}
document.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  drag.y = e.clientY;
  if (!drag.active) {
    if (Math.abs(e.clientY - drag.origin) < 4) return;
    drag.active = true;
    document.body.classList.add("moving");
    drag.row.classList.add("dragging");
  }
  if (!drag.frame) drag.frame = requestAnimationFrame(drawDrag);
});
document.addEventListener("pointerup", (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  if (!drag.active) {
    cancelDrag();
    return;
  }
  cancelAnimationFrame(drag.frame);
  drag.y = e.clientY;
  drawDrag();
  const { row, target, rows, index, handle } = drag;
  const id = +row.dataset.id,
    dest = +rows[target].dataset.id;
  function block(evt) {
    evt.stopImmediatePropagation();
    evt.preventDefault();
  }
  handle.addEventListener("click", block, { capture: true, once: true });
  setTimeout(() => handle.removeEventListener("click", block, true), 0);
  cancelDrag();
  if (index !== target) {
    const roster = row.parentElement;
    if (index < target) rows[target].after(row);
    else rows[target].before(row);
    // The engine still verifies the complete, original roster. A failed edit
    // redraws from the last confirmed snapshot, including the original order.
    move(
      id,
      group().findIndex((r) => r.id === dest),
    );
  } else draw();
});
document.addEventListener("pointercancel", () => {
  if (drag) {
    cancelDrag();
    draw();
  }
});
window.addEventListener("blur", () => {
  closeMenu();
  if (drag) {
    cancelDrag();
    draw();
  }
});
function data(packet, isLive) {
  const first = !d,
    changedRoster =
      d && (d.rows.length !== packet.rows.length || d.rows.some((r, i) => r.ref !== packet.rows[i]?.ref));
  if (changedRoster) {
    if (dialog.open) dialog.close();
    cancelDrag();
    closeMenu();
    if (!packet.series) {
      post("status");
      return;
    }
  }
  if (isLive) {
    if (first || pending || busy || !prefs.Live) return;
    if (d.failed && !packet.rows.some((r) => r.valid && r.updated > (find(r.id)?.updated || 0))) return;
    if (
      !d.failed &&
      d.routed === packet.routed &&
      d.route === packet.route &&
      d.pin === packet.pin &&
      d.threshold === packet.threshold &&
      JSON.stringify(d.resetClock) === JSON.stringify(packet.resetClock) &&
      JSON.stringify(d.rows) === JSON.stringify(packet.rows) &&
      JSON.stringify(d.names) === JSON.stringify(packet.names) &&
      JSON.stringify(d.smartStarts) === JSON.stringify(packet.smartStarts) &&
      JSON.stringify(d.engine) === JSON.stringify(packet.engine)
    )
      return;
  }
  timeline.ingest(packet);
  const { series, ...other } = packet;
  const orderChanged =
    d &&
    group()
      .map((r) => r.id)
      .join();
  d = { history: [], report: "", forecast: "", tasks: "", ...(d || {}), ...other };
  if (
    isLive &&
    !packet.failed &&
    (alertMsg === lastMessage || alertMsg === "Showing cached data. Refresh to verify usage.")
  )
    alertMsg = "";
  if (!isLive) {
    noNode = false;
    alertMsg = packet.failed ? packet.message || "Showing cached data. Refresh to verify usage." : "";
    if (!packet.failed && packet.message && packet.message !== lastMessage) toast(packet.message);
    lastMessage = packet.message;
  }
  if (isLive && !["home", "appearance", "routing", "connection"].includes(page) && !dialog.open)
    return header();
  const before =
    orderChanged &&
    (page === "home" || page === "routing") &&
    !drag &&
    motion() &&
    orderChanged !==
      group()
        .map((r) => r.id)
        .join()
      ? new Map(
          [...document.querySelectorAll(".roster>[data-id]")].map((x) => [
            x.dataset.id,
            x.getBoundingClientRect().y,
          ]),
        )
      : null;
  draw(first);
  if (before)
    for (const el of document.querySelectorAll(".roster>[data-id]")) {
      const dy = before.get(el.dataset.id) - el.getBoundingClientRect().y;
      if (dy)
        el.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }], {
          duration: 225,
          easing: "cubic-bezier(.2,.8,.2,1)",
        });
    }
}
function receive(m) {
  switch (m.type) {
    case "resetClock":
      if (d) {
        d.resetClock = m.resetClock;
        draw();
      }
      break;
    case "tick":
      night = m.night;
      tick();
      timeline.tick();
      break;
    case "prefs": {
      const changed = JSON.stringify(meta) !== JSON.stringify(m);
      meta = m;
      const wasMini = prefs.Mini;
      prefs = m.prefs;
      if (wasMini !== prefs.Mini) $("main").scrollTop = 0;
      applyCanvas();
      document.documentElement.dataset.motion = prefs.Motion && meta.motion ? "on" : "off";
      if (changed) draw();
      break;
    }
    case "connectionResult":
      connectionCheck =
        (m.state === "Connected"
          ? "Local router and desktop configuration verified."
          : m.state === "Direct"
            ? "Desktop routing is off."
            : "Could not verify the local connection.") +
        (m.startup ? " Startup enabled." : " Startup disabled.");
      draw();
      break;
    case "loginStep":
      if ($("#loginProgress")) $("#loginProgress").textContent = "Waiting for browser approval…";
      break;
    case "login":
      if (m.active) {
        signResult = null;
        modal(
          "Sign in with Codex",
          '<div class="receipt"><i class="spinner"></i><strong id="loginProgress">Opening your browser…</strong></div><p>Finish signing in, then return here. This window updates automatically.</p><div class="actionRow">' +
            btn("cancelLogin", "Cancel sign-in", "", "outline") +
            "</div>",
        );
        dialog.dataset.login = "1";
      } else {
        if (dialog.dataset.login) {
          delete dialog.dataset.login;
          if (dialog.open) dialog.close();
        }
        if (typeof m.success === "boolean") {
          const existing = d?.rows.find((r) => r.ref === m.savedRef);
          signResult = {
            ...m,
            title: m.success ? (existing ? "Workspace updated" : "Workspace added") : "Sign-in incomplete",
          };
          if (page !== "connection" && !prefs.Mini) go("connection");
          else draw();
          toast(m.success ? signResult.title + ". Updating usage…" : m.message);
        }
      }
      break;
    case "busy":
      busy = m.action || true;
      tick();
      break;
    case "probe":
      probing = m.active;
      tick();
      break;
    case "done":
      if (pending?.op === busy) pending = null;
      busy = false;
      header();
      break;
    case "toast":
      if (!busy && pending) {
        pending = null;
        draw();
      }
      toast(m.text);
      break;
    case "failure":
      pending = null;
      alertMsg = m.text;
      noNode = m.node;
      draw();
      break;
    case "update":
      update = m;
      checking = false;
      if (page === "updates") draw();
      break;
    case "data":
      data(m.data, false);
      break;
    case "live":
      if (m.data?.live) data(m.data, true);
      break;
  }
}
dialog.addEventListener("close", () => {
  if (dialog.dataset.login && !dialog.open) {
    delete dialog.dataset.login;
    post("cancelLogin");
  }
});
window.chrome.webview.addEventListener("message", (e) => receive(e.data));
post("ready");
