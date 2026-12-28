"use strict";
const themes = ["Presence", "Paper"];
function appearance() {
  const currentPreview = (key) => {
    const r = d?.rows?.length ? featured() : null;
    return r?.valid && r[key] >= 0 ? pct(r[key]) : "—";
  };
  const widthPreview = (key) => {
    const r = d?.rows?.length ? featured() : null;
    return r?.valid && r[key] >= 0 ? Math.min(100, r[key]) : 0;
  };
  const options = themes
    .map((key) => {
      const isOn = prefs.Theme === key;
      return `<button class="themeOption" data-op="theme:${key}" aria-label="${key}" aria-pressed="${isOn}">
    <span class="sampleWindow" data-theme="${key}"><span class="sampleTop">${icon("home")}Overview${grow}${icon("settings")}</span><span class="sampleBody" style="--preview-short:${widthPreview("short")}%;--preview-week:${widthPreview("week")}%"><span><strong>5-hour</strong><b>${currentPreview("short")}</b></span><span><strong>Weekly</strong><b>${currentPreview("week")}</b></span></span></span>
    <span class="themeCaption"><strong>${key}</strong><small>${key === "Paper" ? "Light" : "Dark"}</small>${grow}<i>${isOn ? icon("check") : ""}</i></span></button>`;
    })
    .join("");
  const custom = prefs.BackgroundHex || "";
  return (
    block("Appearance", '<div class="themes">' + options + "</div>") +
    panel(
      setting(
        "Background color",
        "Customize the window and title bar without changing chart colors.",
        btn(
          "editColor",
          '<span class="swatch"></span><span>' + (custom || "Custom hex") + "</span>" + icon("edit"),
          "",
          "outline colorButton",
          "Change background color",
        ),
      ) +
        pref("Motion", "Interface animations", "Follows the Windows animation setting.") +
        setting(
          "Window size",
          "Restore the default size and center on this display.",
          btn("resetSize", "Reset size", "monitor", "outline"),
        ),
    )
  );
}
document.addEventListener("keydown", (e) => {
  if (
    !e.target.matches(".themeOption") ||
    !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)
  )
    return;
  e.preventDefault();
  const list = [...document.querySelectorAll(".themeOption")];
  list[e.key === "Home" ? 0 : e.key === "End" ? 1 : 1 - list.indexOf(e.target)].focus();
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
