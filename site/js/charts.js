/* Hand-rolled SVG charts (no libraries): sparkline, price chart with moving averages and a
   crosshair tooltip, factor radar, and a diverging color scale for the heat map. */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function niceTicks(min, max, count = 5) {
    const span = max - min || Math.abs(max) || 1;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
    const ticks = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(10));
    return ticks;
  }

  function sma(values, window, seed = []) {
    const all = seed.concat(values);
    const out = [];
    let sum = 0;
    for (let i = 0; i < all.length; i++) {
      sum += all[i];
      if (i >= window) sum -= all[i - window];
      if (i >= seed.length) out.push(i >= window - 1 ? sum / window : null);
    }
    return out;
  }

  /** Tiny trend line; blue when up over the period, red when down. Returns an SVG string. */
  function sparkline(values, w = 110, h = 34) {
    const v = (values || []).filter((x) => x !== null);
    if (v.length < 2) return "";
    const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
    const pts = v.map((y, i) => `${(i / (v.length - 1)) * (w - 4) + 2},${h - 3 - ((y - min) / span) * (h - 6)}`).join(" ");
    const color = v[v.length - 1] >= v[0] ? "var(--div-pos)" : "var(--div-neg)";
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }

  function el(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmtDate = (d) => { const [y, m, day] = d.split("-"); return `${MONTHS[+m - 1]} ${+day}, ${y}`; };

  /**
   * Price chart. series: [{name, values, color, width}] aligned with dates. Draws one y-axis,
   * recessive gridlines, 2px lines, end labels for the price, and a crosshair tooltip.
   */
  function lineChart(container, dates, series, opts = {}) {
    container.innerHTML = "";
    container.classList.add("chart");
    const W = container.clientWidth || 700, H = Math.round(Math.min(opts.height || 300, Math.max(220, W * 0.75)));
    const m = { t: 10, r: 62, b: 26, l: 8 };
    const all = series.flatMap((s) => s.values.filter((v) => v !== null && v !== undefined));
    if (!all.length) { container.innerHTML = '<p class="muted">No price data.</p>'; return; }
    let min = Math.min(...all), max = Math.max(...all);
    const pad = (max - min) * 0.06 || 1; min -= pad; max += pad;
    const x = (i) => m.l + (i / Math.max(1, dates.length - 1)) * (W - m.l - m.r);
    const y = (v) => m.t + (1 - (v - min) / (max - min)) * (H - m.t - m.b);

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
      "aria-label": opts.label || "Price chart" }, container);
    const axis = el("g", { class: "axis" }, svg);
    for (const t of niceTicks(min, max, Math.max(4, Math.round(H / 60)))) {
      el("line", { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: "gridline" }, axis);
      const tx = el("text", { x: W - m.r + 8, y: y(t) + 4, class: "ylab" }, axis);
      tx.textContent = opts.yFormat ? opts.yFormat(t) : "$" + (t >= 1000 ? t.toLocaleString("en-US", { maximumFractionDigits: 0 }) : +t.toFixed(2));
    }
    // x ticks: ~6 evenly spaced dates
    const n = Math.min(6, dates.length, Math.max(2, Math.floor(W / 95)));
    const shortSpan = (new Date(dates[dates.length - 1]) - new Date(dates[0])) / 864e5 < 120;
    for (let k = 0; k < n; k++) {
      const i = Math.round((k / Math.max(1, n - 1)) * (dates.length - 1));
      const [yy, mm, dd] = dates[i].split("-");
      const tx = el("text", { x: x(i), y: H - 6, "text-anchor": k === 0 ? "start" : k === n - 1 ? "end" : "middle" }, axis);
      tx.textContent = shortSpan ? `${MONTHS[+mm - 1]} ${+dd}` : `${MONTHS[+mm - 1]} '${yy.slice(2)}`;
    }

    for (const s of series) {
      let d = "", pen = false;
      s.values.forEach((v, i) => {
        if (v === null || v === undefined) { pen = false; return; }
        d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
      });
      if (s.area) {
        const first = s.values.findIndex((v) => v !== null);
        el("path", { d: `${d}L${x(s.values.length - 1)},${H - m.b}L${x(first)},${H - m.b}Z`, fill: s.color, opacity: 0.08 }, svg);
      }
      el("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width || 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    }
    // end marker + label on the main series only (selective labeling)
    const main = series[0], li = main.values.length - 1;
    if (main.values[li] !== null) {
      el("circle", { cx: x(li), cy: y(main.values[li]), r: 4, fill: main.color, stroke: css("--surface"), "stroke-width": 2 }, svg);
    }

    // reference lines (e.g. stop-loss), dashed, secondary text color, named at the end
    for (const ref of opts.refs || []) {
      if (ref.value < min || ref.value > max) continue;
      el("line", { x1: m.l, x2: W - m.r, y1: y(ref.value), y2: y(ref.value), stroke: css("--text-2"), "stroke-width": 1.5, "stroke-dasharray": "6 4" }, svg);
      const t = el("text", { x: W - m.r - 4, y: y(ref.value) - 5, "text-anchor": "end", fill: css("--text-2"), "font-size": 11, class: "ylab" }, svg);
      t.textContent = ref.label;
    }

    // crosshair + tooltip
    const cross = el("line", { y1: m.t, y2: H - m.b, stroke: css("--text-2"), "stroke-width": 1, opacity: 0 }, svg);
    const dots = series.map((s) => el("circle", { r: 4, fill: s.color, stroke: css("--surface"), "stroke-width": 2, opacity: 0 }, svg));
    const tip = document.createElement("div");
    tip.className = "tooltip"; tip.style.display = "none";
    container.appendChild(tip);
    const hit = el("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "transparent" }, svg);
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (W / r.width);
      const i = Math.max(0, Math.min(dates.length - 1, Math.round(((px - m.l) / (W - m.l - m.r)) * (dates.length - 1))));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("opacity", 0.5);
      let rows = "";
      series.forEach((s, k) => {
        const v = s.values[i];
        if (v === null || v === undefined) { dots[k].setAttribute("opacity", 0); return; }
        dots[k].setAttribute("cx", x(i)); dots[k].setAttribute("cy", y(v)); dots[k].setAttribute("opacity", 1);
        rows += `<div><span class="sw" style="background:${s.color}"></span>${s.name}: <b class="tip-v">${(opts.tipFormat || opts.yFormat || F.money)(v)}</b></div>`;
      });
      tip.innerHTML = `<div class="t-head">${fmtDate(dates[i])}</div>${rows}`;
      tip.style.display = "block";
      const left = (x(i) / W) * r.width;
      tip.style.left = Math.min(left + 12, r.width - tip.offsetWidth - 4) + "px";
      tip.style.top = "8px";
    };
    const leave = () => { tip.style.display = "none"; cross.setAttribute("opacity", 0); dots.forEach((d) => d.setAttribute("opacity", 0)); };
    hit.addEventListener("mousemove", move);
    hit.addEventListener("touchmove", move, { passive: true });
    hit.addEventListener("mouseleave", leave);
  }

  /** Five-axis radar (snowflake-style) of 0-100 factor scores. Returns an SVG string. */
  function radar(factors, size = 240) {
    const keys = Object.keys(factors);
    const c = size / 2, R = size / 2 - 38;
    const ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / keys.length;
    const pt = (i, r) => [c + Math.cos(ang(i)) * r, c + Math.sin(ang(i)) * r];
    let s = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Factor grades radar">`;
    for (const ring of [0.25, 0.5, 0.75, 1]) {
      s += `<polygon points="${keys.map((_, i) => pt(i, R * ring).join(",")).join(" ")}" fill="none" stroke="var(--grid)" stroke-width="1"/>`;
    }
    keys.forEach((k, i) => {
      const [x2, y2] = pt(i, R);
      s += `<line x1="${c}" y1="${c}" x2="${x2}" y2="${y2}" stroke="var(--grid)" stroke-width="1"/>`;
      const [lx, ly] = pt(i, R + 20);
      const g = factors[k].grade || "–";
      s += `<text x="${lx}" y="${ly}" text-anchor="middle" font-size="11" fill="var(--text-2)">${k[0].toUpperCase() + k.slice(1)}</text>`;
      s += `<text x="${lx}" y="${ly + 13}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text)">${g}</text>`;
    });
    const poly = keys.map((k, i) => pt(i, R * Math.max(0.04, (factors[k].score ?? 0) / 100)).join(",")).join(" ");
    s += `<polygon points="${poly}" fill="var(--series-1)" fill-opacity="0.15" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>`;
    keys.forEach((k, i) => {
      if (factors[k].score === null || factors[k].score === undefined) return;
      const [px, py] = pt(i, R * Math.max(0.04, factors[k].score / 100));
      s += `<circle cx="${px}" cy="${py}" r="4" fill="var(--series-1)" stroke="var(--surface)" stroke-width="2"><title>${k}: ${factors[k].grade} (${factors[k].score.toFixed(0)}th percentile)</title></circle>`;
    });
    return s + "</svg>";
  }

  /** Diverging color for a % change: red (down) - gray - blue (up), clamped at ±limit. */
  function divergingColor(v, limit = 0.05) {
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const mid = hex(css("--div-mid") || "#efefef");
    const pole = hex(v >= 0 ? (css("--div-pos") || "#2370cd") : (css("--div-neg") || "#dc3c3d"));
    const t = Math.min(1, Math.abs(v || 0) / limit);
    let rgb = mid.map((m, i) => Math.round(m + (pole[i] - m) * t));
    // pick the label ink (white or near-black) with the better contrast; if even that is under 4.5:1, deepen the tile a little
    const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const L = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
    const onWhite = (c) => 1.05 / (L(c) + 0.05), onInk = (c) => (L(c) + 0.05) / 0.0597;   // #191919 has luminance ~0.0097
    const dark = onWhite(rgb) > onInk(rgb);
    for (let k = 0; dark && onWhite(rgb) < 4.5 && k < 20; k++) rgb = rgb.map((c) => Math.round(c * 0.96));
    for (let k = 0; !dark && onInk(rgb) < 4.5 && k < 20; k++) rgb = rgb.map((c) => Math.round(c + (255 - c) * 0.06));
    return { bg: `rgb(${rgb.join(",")})`, dark };
  }

  /** Several stocks on one radar. items: [{name, factors, color}]. Returns an SVG string. */
  function radarMulti(items, size = 300) {
    const keys = Object.keys(items[0].factors);
    const c = size / 2, R = size / 2 - 40;
    const ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / keys.length;
    const pt = (i, r) => [c + Math.cos(ang(i)) * r, c + Math.sin(ang(i)) * r];
    let s = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Factor grades compared">`;
    for (const ring of [0.25, 0.5, 0.75, 1]) {
      s += `<polygon points="${keys.map((_, i) => pt(i, R * ring).join(",")).join(" ")}" fill="none" stroke="var(--grid)" stroke-width="1"/>`;
    }
    keys.forEach((k, i) => {
      const [x2, y2] = pt(i, R), [lx, ly] = pt(i, R + 18);
      s += `<line x1="${c}" y1="${c}" x2="${x2}" y2="${y2}" stroke="var(--grid)" stroke-width="1"/>`;
      s += `<text x="${lx}" y="${ly + 4}" text-anchor="middle" font-size="11" fill="var(--text-2)">${k[0].toUpperCase() + k.slice(1)}</text>`;
    });
    for (const it of items) {
      const poly = keys.map((k, i) => pt(i, R * Math.max(0.04, (it.factors[k].score ?? 0) / 100)).join(",")).join(" ");
      s += `<polygon points="${poly}" fill="${it.color}" fill-opacity="0.08" stroke="${it.color}" stroke-width="2" stroke-linejoin="round"/>`;
      keys.forEach((k, i) => {
        if (it.factors[k].score == null) return;
        const [px, py] = pt(i, R * Math.max(0.04, it.factors[k].score / 100));
        s += `<circle cx="${px}" cy="${py}" r="4" fill="${it.color}" stroke="var(--surface)" stroke-width="2"><title>${it.name} ${k}: ${it.factors[k].grade}</title></circle>`;
      });
    }
    return s + "</svg>";
  }

  window.Charts = { sparkline, lineChart, radar, radarMulti, sma, divergingColor, niceTicks };
})();
