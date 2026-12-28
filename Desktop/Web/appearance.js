"use strict";
const themes = ["Graphite", "Midnight", "Presence", "Forest", "Tide", "Aubergine", "Paper"];
const band = (name) =>
  `<span class="paletteBand" data-theme="${name}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>`;
let previewPage = "History",
  previewing = null;

function previewContents() {
  if (!d?.rows.length)
    return `<div class="previewEmpty">${appLogo}<strong>Multi Codex</strong><span>Workspace colors</span><div><i class="lineKey"></i>5-hour <i class="lineKey k1"></i>Weekly</div></div>`;
  if (previewPage === "Workspaces") {
    const rows = group()
      .map(
        (r) =>
          `<div class="previewRow">${accountLogo}<strong title="${esc(label(r.id))}">${esc(label(r.id))}</strong><span class="primaryInk${r.short >= 0 && r.short <= (r.floor5 ?? d.threshold) ? " previewLow" : ""}">${pct(r.short)}</span><span class="weekInk${r.week >= 0 && r.week <= (r.floor7 ?? d.threshold) ? " previewLow" : ""}">${pct(r.week)}</span></div>`,
      )
      .join("");
    return `<div class="previewList" role="region" tabindex="0" aria-label="Workspace allowance preview"><div class="previewRow legend"><span>Workspace</span><span>5-hour</span><span>Weekly</span></div>${rows}</div>`;
  }
  const r = current();
  return `<div class="previewAccount">${accountLogo}<strong>${esc(label(r.id))}</strong>${grow}<small>Last 6 hours</small></div>
   <div class="previewValues"><span><i class="lineKey"></i>5-hour <b>${pct(r.short)}</b></span><span><i class="lineKey k1"></i>Weekly <b>${pct(r.week)}</b></span></div>
   ${historyPlot(r.id, 6)}`;
}
function appearance() {
  const name = previewing || prefs.Theme;
  const choices = themes
    .map(
      (key) =>
        `<button class="themeOption" data-op="theme:${key}" aria-pressed="${key === prefs.Theme}" aria-label="${key}" title="${key === "Presence" ? "Codex Presence · Neutral dark" : key}">${band(key)}<span>${key}</span>${icon("check")}</button>`,
    )
    .join("");
  const chooser = `<section class="themeEditor" aria-label="Color theme">
 <div class="themeList" role="group" aria-label="Choose a color theme">${choices}</div>
 <div class="previewShell">
 <div class="previewBar"><span id="themeName">${name}</span>${grow}${d?.rows.length ? '<div class="tabs previewSwitch" role="group" aria-label="Preview content">' + ["History", "Workspaces"].map((k) => `<button data-op="sample:${k}" aria-pressed="${k === previewPage}" class="${k === previewPage ? "on" : ""}">${k}</button>`).join("") + "</div>" : ""}</div>
 <div class="themePreview" data-theme="${name}">${previewContents()}</div>
 </div></section>`;
  return (
    block("Appearance", '<p class="themeHelp">Hover to preview a theme. Click to apply it.</p>' + chooser) +
    panel(
      setting(
        "Background color",
        "Use a hex color for the window and title bar. Charts and controls keep the theme palette.",
        btn(
          "editColor",
          '<span class="swatch" aria-hidden="true"></span>' + (prefs.BackgroundHex || "Custom hex"),
          "",
          "outline colorButton",
          "Change background color",
        ),
      ) +
        pref("Motion", "Interface animations", "Respects the Windows animation setting.") +
        setting(
          "Window size",
          "Restore the default size and center on this display.",
          btn("resetSize", "Reset size", "monitor", "outline"),
        ),
    )
  );
}
// Preview only the sample surface. Hovering or moving keyboard focus must
// never write preferences, recolor the outer window or change routing.
function previewColor(key) {
  const sample = $(".themePreview");
  if (!sample || !themes.includes(key)) return;
  previewing = key === prefs.Theme ? null : key;
  if (sample.dataset.theme === key) return;
  sample.dataset.theme = key;
  $("#themeName").textContent = key;
  timeline.schedule();
}
document.addEventListener("pointerover", (e) => {
  const item = e.target.closest(".themeOption");
  if (item && e.pointerType !== "touch") previewColor(item.dataset.op.slice(6));
});
document.addEventListener("pointerout", (e) => {
  if (e.target.closest(".themeOption") && !e.relatedTarget?.closest?.(".themeOption"))
    previewColor(prefs.Theme);
});
document.addEventListener("focusin", (e) => {
  if (e.target.matches(".themeOption")) previewColor(e.target.dataset.op.slice(6));
});
document.addEventListener("focusout", (e) => {
  if (e.target.matches(".themeOption")) previewColor(prefs.Theme);
});
document.addEventListener("keydown", (e) => {
  if (!e.target.matches(".themeOption") || e.altKey || e.ctrlKey || e.metaKey) return;
  const list = [...document.querySelectorAll(".themeOption")],
    i = list.indexOf(e.target);
  const cols = list[0].offsetTop === list[1].offsetTop ? 2 : 1;
  let n = {
    Home: 0,
    End: list.length - 1,
    ArrowUp: i - cols,
    ArrowDown: i + cols,
    ArrowRight: i + 1,
    ArrowLeft: i - 1,
  }[e.key];
  if (n === undefined) return;
  e.preventDefault();
  list[(n + list.length) % list.length].focus();
});

function normalizeHex(raw) {
  const h = (raw || "").trim().replace(/^#/, "").toUpperCase();
  return /^[\dA-F]{6}$/.test(h) ? "#" + h : "";
}
function applyCanvas() {
  const html = document.documentElement,
    hex = normalizeHex(prefs.BackgroundHex);
  html.dataset.theme = prefs.Theme;
  for (const key of ["--bg", "--baseText", "--canvasText", "--canvasSub", "--canvasLine"])
    html.style.removeProperty(key);
  delete html.dataset.custom;
  if (!hex) return;
  const rgb = hex
    .slice(1)
    .match(/../g)
    .map((t) => parseInt(t, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  const lum = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  html.style.setProperty("--bg", hex);
  if ((prefs.Theme === "Paper" && lum > 0.6) || (prefs.Theme !== "Paper" && lum < 0.055)) return;
  html.style.setProperty("--baseText", getComputedStyle(html).getPropertyValue("--ink"));
  html.dataset.custom = lum > 0.18 ? "light" : "dark";
  html.style.setProperty("--canvasText", lum > 0.18 ? "#090A0B" : "#FCFCFC");
  html.style.setProperty(
    "--canvasSub",
    lum > 0.45 ? "#343538" : lum > 0.18 ? "#070808" : lum > 0.09 ? "#FCFCFC" : "#C5C7CD",
  );
  html.style.setProperty("--canvasLine", lum > 0.18 ? "#00000030" : "#ffffff24");
}
function editColor() {
  const current =
    prefs.BackgroundHex ||
    getComputedStyle(document.documentElement).getPropertyValue("--bg").trim().toUpperCase();
  modal(
    "Background color",
    '<p>Enter six hex digits. Only the background and Windows title bar will change.</p><label class="limitField">Hex code<span><i class="swatch" id="colorSample"></i><input id="field" type="text" autocomplete="off" spellcheck="false" maxlength="7" value="' +
      esc(current) +
      '"></span></label><div class="actionRow limitActions">' +
      btn("defaultColor", "Use theme color", "", "link") +
      grow +
      btn("dismiss", "Cancel") +
      btn("saveColor", "Apply", "", "primary") +
      "</div>",
  );
  const input = $("#field");
  const preview = () => {
    const color = normalizeHex(input.value);
    $("#colorSample").style.backgroundColor = color || "transparent";
    input.setAttribute("aria-invalid", String(!color));
  };
  input.addEventListener("input", preview);
  preview();
  input.select();
}
