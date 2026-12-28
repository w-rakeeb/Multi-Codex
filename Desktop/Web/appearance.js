"use strict";
const themes = ["Graphite", "Midnight", "Presence", "Forest", "Tide", "Aubergine", "Paper"];
const band = (name) =>
  `<span class="paletteBand" data-theme="${name}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>`;
let previewPage = "History",
  previewing = null;

function previewContents() {
  if (!d?.rows.length)
    return `<div class="previewEmpty">${icon("layers")}<strong>Codex Multi</strong><span>Workspace colors</span><div><i class="lineKey"></i>5-hour <i class="lineKey k1"></i>Weekly</div></div>`;
  if (previewPage === "Workspaces") {
    const rows = group()
      .map(
        (r) =>
          `<div class="previewRow">${portrait(r.id)}<strong title="${esc(label(r.id))}">${esc(label(r.id))}</strong><span class="primaryInk${r.short >= 0 && r.short <= (r.floor5 ?? d.threshold) ? " previewLow" : ""}">${pct(r.short)}</span><span class="weekInk${r.week >= 0 && r.week <= (r.floor7 ?? d.threshold) ? " previewLow" : ""}">${pct(r.week)}</span></div>`,
      )
      .join("");
    return `<div class="previewList" role="region" tabindex="0" aria-label="Workspace allowance preview"><div class="previewRow legend"><span>Workspace</span><span>5-hour</span><span>Weekly</span></div>${rows}</div>`;
  }
  const r = current();
  return `<div class="previewAccount">${portrait(r.id)}<strong>${esc(label(r.id))}</strong>${grow}<small>Last 6 hours</small></div>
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
