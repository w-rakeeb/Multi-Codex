"use strict";
// A single copy of the observed usage data. Preserve a carried window's
// original timestamp rather than fabricating a new measurement at every poll.
const timeline = (() => {
  const history = new Map();
  const views = new Map();
  const day = 86400000;
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
  const fine = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
  const dateLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  let pending,
    pruned = 0,
    minute = 0;
  function point(id, k, t, value) {
    if (!Number.isFinite(t) || t <= 0 || t > Date.now() + 5000) return;
    if (!history.has(id)) history.set(id, [new Map(), new Map()]);
    const map = history.get(id)[k];
    const v = value >= 0 && value <= 100 && Number.isFinite(value) ? value : null;
    if (v !== null || !map.has(t)) map.set(t, v);
  }
  function ingest(packet) {
    const now = Date.now();
    if (packet.series) {
      history.clear();
      for (const [t, , rows] of packet.series) {
        if (t < now - day) continue;
        for (const [id, s, w, st, wt] of rows) {
          point(id, 0, s < 0 ? t : st || t, s);
          point(id, 1, w < 0 ? t : wt || t, w);
        }
      }
    }
    for (const r of packet.rows) {
      for (const [i, key] of ["short", "week"].entries()) {
        const valid = r.valid && !packet.failed;
        point(r.id, i, valid ? r[key + "At"] || r.updated : now, valid ? r[key] : null);
      }
    }
    if (now - pruned > 60000) {
      for (const channels of history.values())
        for (const map of channels) for (const t of map.keys()) if (t < now - day) map.delete(t);
      pruned = now;
    }
    schedule();
  }
  function slice(id, start, end) {
    return (history.get(id) || [new Map(), new Map()]).map((map) =>
      Array.from(map)
        .filter((p) => p[0] >= start && p[0] <= end)
        .sort((a, b) => a[0] - b[0]),
    );
  }
  function search(list, time, get) {
    let lo = 0,
      hi = list.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (get(list[m]) <= time) lo = m + 1;
      else hi = m;
    }
    return lo - 1;
  }
  function show(view, n) {
    const { tip, cursor, times, channels, gap, width } = view;
    if (!times?.length) return;
    const i = Math.max(0, Math.min(n, times.length - 1)),
      time = times[i];
    view.hover = time;
    const x = view.x(time);
    cursor.hidden = false;
    cursor.style.transform = "translate3d(" + x + "px,0,0)";
    const detail = channels.map((line, i) => {
      const item = line[search(line, time, (p) => p[0])];
      const label =
        item && item[1] !== null && time - item[0] <= gap
          ? pct(item[1]) + (time !== item[0] ? " · " + clock.format(item[0]) : "")
          : "—";
      return (
        '<div><i class="lineKey k' + i + '"></i>' + (i ? "Weekly" : "5-hour") + "<b>" + label + "</b></div>"
      );
    });
    tip.innerHTML =
      "<time>" + dateLabel.format(time) + " · " + fine.format(time) + "</time>" + detail.join("");
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.transform =
      "translateX(" + Math.max(0, Math.min(width - w, x + w + 14 > width ? x - w - 14 : x + 14)) + "px)";
  }
  function hide(v) {
    v.hover = null;
    v.tip.hidden = v.cursor.hidden = true;
  }
  function draw(view) {
    const { el, canvas } = view,
      w = el.clientWidth,
      h = el.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext("2d"),
      style = getComputedStyle(el),
      color = (k) => style.getPropertyValue("--" + k).trim();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const right = w - 48,
      top = 10,
      left = 6,
      base = h - 26,
      now = Date.now(),
      period = Number(el.dataset.span) * 3600000,
      start = now - period;
    const x = (t) => left + ((t - start) / period) * (right - left),
      y = (v) => base - ((base - top) * v) / 100;
    const gap = Math.min(900000, Math.max(135000, (prefs.RefreshSeconds || 300) * 2500));
    const channels = slice(Number(el.dataset.account), start, now);
    const times = new Set();
    Object.assign(view, { channels, start, x, period, width: w, right, gap });
    g.font = '450 12px Geist,"Segoe UI",sans-serif';
    g.lineWidth = 1;
    g.textBaseline = "middle";
    g.fillStyle = color("muted");
    for (const v of h < 135 ? [0, 50, 100] : [0, 25, 50, 75, 100]) {
      const yy = Math.round(y(v)) + 0.5;
      g.strokeStyle = color("grid");
      g.setLineDash(v ? [3, 4] : []);
      g.beginPath();
      g.moveTo(left, yy);
      g.lineTo(right, yy);
      g.stroke();
      g.textAlign = "right";
      g.fillText(v + "%", w - 1, yy + 0.5);
    }
    g.setLineDash([]);
    const n = w < 410 ? 3 : w < 580 ? 4 : 6;
    for (let i = 0; i <= n; i++) {
      const t = start + (period * i) / n;
      g.textAlign = i === 0 ? "left" : i === n ? "right" : "center";
      g.fillText(i === n ? "Now" : clock.format(t), x(t), h - 6);
    }
    const tones = [color("short"), color("week")];
    for (const k of [1, 0]) {
      const tone = tones[k],
        segments = [];
      let part, prev;
      // Keep steps at exact timestamps. Consecutive equal samples share one
      // horizontal stroke, but all observation times stay available to the cursor.
      for (const p of channels[k]) {
        const [t, value] = p;
        if (value === null) {
          prev = null;
          continue;
        }
        times.add(t);
        if (!prev || t - prev[0] > gap) {
          part = [p];
          segments.push(part);
        } else if (part.length > 1 && part.at(-1)[1] === value && part.at(-2)[1] === value)
          part[part.length - 1] = p;
        else part.push(p);
        prev = p;
      }
      let final;
      for (const segment of segments) {
        const first = segment[0],
          last = segment.at(-1);
        final = last;
        const stroke = new Path2D();
        stroke.moveTo(x(first[0]), y(first[1]));
        let lastY = y(first[1]);
        for (let i = 1; i < segment.length; i++) {
          const nx = x(segment[i][0]),
            ny = y(segment[i][1]);
          stroke.lineTo(nx, lastY);
          if (lastY !== ny) stroke.lineTo(nx, ny);
          lastY = ny;
        }
        if (k === 0 && segment.length > 1) {
          const area = new Path2D(stroke);
          area.lineTo(x(last[0]), base);
          area.lineTo(x(first[0]), base);
          area.closePath();
          g.save();
          g.clip(area);
          g.fillStyle = tone;
          g.globalAlpha = 0.052;
          g.fillRect(left, top, right, base - top);
          g.globalAlpha = 0.115;
          g.lineWidth = 0.85;
          g.strokeStyle = tone;
          g.beginPath();
          for (let j = -base; j < right; j += 6) {
            g.moveTo(j, base);
            g.lineTo(j + base - top, top);
          }
          g.stroke();
          g.restore();
        }
        g.save();
        g.strokeStyle = tone;
        g.lineWidth = k ? 1.65 : 2;
        g.lineJoin = "round";
        g.lineCap = "round";
        g.setLineDash(k ? [4, 4] : []);
        if (segment.length === 1) {
          g.fillStyle = tone;
          g.beginPath();
          g.arc(x(first[0]), y(first[1]), 1.6, 0, Math.PI * 2);
          g.fill();
        } else g.stroke(stroke);
        g.restore();
      }
      if (final) {
        const px = x(final[0]),
          py = y(final[1]);
        g.fillStyle = color("bg");
        g.beginPath();
        g.arc(px, py, 5.5, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = tone;
        g.beginPath();
        g.arc(px, py, 3.45, 0, Math.PI * 2);
        g.fill();
      }
    }
    view.times = [...times].sort((a, b) => a - b);
    view.none.hidden = !!times.size;
    if (view.hover && times.has(view.hover))
      show(
        view,
        search(view.times, view.hover, (x) => x),
      );
    else hide(view);
  }
  const resize = new ResizeObserver(() => schedule());
  function attach(el) {
    const view = {
      el,
      canvas: el.querySelector("canvas"),
      tip: el.querySelector(".tip"),
      cursor: el.querySelector(".cursor"),
      none: el.querySelector(".noData"),
    };
    views.set(el, view);
    resize.observe(el);
    el.onpointermove = (e) => {
      if (!view.times?.length) return;
      const px = e.clientX - el.getBoundingClientRect().left;
      const requested = view.start + (view.period * (px - 6)) / (view.right - 6);
      const lower = search(view.times, requested, (x) => x);
      let index = Math.max(0, lower);
      if (
        index + 1 < view.times.length &&
        Math.abs(requested - view.times[index + 1]) < Math.abs(requested - view.times[index])
      )
        index++;
      if (Math.abs(view.x(view.times[index]) - px) > Math.max(9, (view.gap / view.period) * (view.right - 6)))
        return hide(view);
      if (view.hover !== view.times[index]) show(view, index);
    };
    el.onkeydown = (e) => {
      if (!view.times?.length) return;
      if (e.key === "Escape" && view.hover) {
        e.preventDefault();
        return hide(view);
      }
      if (!["Home", "End", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const pos = view.hover ? search(view.times, view.hover, (x) => x) : view.times.length;
      show(
        view,
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? view.times.length - 1
            : pos + (e.key === "ArrowLeft" ? -1 : 1),
      );
    };
    el.onpointerleave = el.onblur = () => hide(view);
    return view;
  }
  function schedule() {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      for (const [el, v] of views)
        if (!el.isConnected) {
          resize.unobserve(el);
          views.delete(el);
        }
      for (const el of document.querySelectorAll(".plot")) draw(views.get(el) || attach(el));
    });
  }
  function tick() {
    const n = Math.floor(Date.now() / 60000);
    if (minute !== n) {
      minute = n;
      schedule();
    }
  }
  // A monitor change can alter physical pixel density without changing
  // the plot's CSS dimensions. Redraw the canvas at the new scale.
  function watchScale() {
    matchMedia("(resolution: " + devicePixelRatio + "dppx)").addEventListener(
      "change",
      () => {
        watchScale();
        schedule();
      },
      { once: true },
    );
  }
  watchScale();
  document.fonts.ready.then(schedule);
  return { ingest, tick, schedule, slice };
})();
