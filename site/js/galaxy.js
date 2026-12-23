/* The Galaxy: every stock on the list on one map, three ways.
   - Map (the default): a flat chart of risk (left to right) against quant rating (bottom to top), split into four
     corners at a risk score of 6 and a quant of 3.5. Bubble size = company size, color = group.
   - 3D: the same map tilted into 3D, with revenue growth as depth. three.js is loaded only when it's asked for.
   - Heat map: a tile per stock, grouped by sector, sized by company size and colored by today's move or rating.
   The full list is always in a table below for screen readers. */
(function () {
  const GROUPS = [
    ["AI & tech", ["AI chips & hardware", "AI cloud & data centers", "Big tech & software", "Media & telecom"]],
    ["Oil & gas", ["Oil & gas producers", "Oilfield services", "Midstream & LNG"]],
    ["Power & nuclear", ["Power, grid & industrials", "Nuclear & power producers", "Utilities"]],
    ["Healthcare", ["Healthcare"]],
    ["Consumer & financials", ["Consumer, fintech & financials", "Financials & payments", "Consumer staples"]],
    ["Real estate & materials", ["Real estate (REITs)", "Metals & materials"]],   // added last so saved sector choices keep their numbers
  ];
  const OTHER = 4;   // a category the sheet invents goes with Consumer & financials
  const groupOf = (category) => { const i = GROUPS.findIndex(([, cats]) => cats.includes(category)); return i < 0 ? OTHER : i; };
  const GROWTH_MIN = -0.25, GROWTH_MAX = 1.0;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /** Position, size and group for each stock; stocks missing risk or quant are left out (and counted). */
  function layout(stocks) {
    const caps = stocks.map((r) => r.market_cap).filter((v) => v > 0).map(Math.log10);
    const lo = Math.min(...caps), hi = Math.max(...caps);
    // fit risk and quant to the range the list actually covers (rounded outward), so the spheres spread out
    const rs = stocks.map((r) => r.risk_score).filter((v) => typeof v === "number"), qs = stocks.map((r) => r.quant).filter((v) => typeof v === "number");
    const range = {
      r: [Math.max(1, Math.floor(Math.min(...rs))), Math.min(10, Math.ceil(Math.max(...rs)))],
      q: [Math.max(1, Math.floor(Math.min(...qs) * 2) / 2), Math.min(5, Math.ceil(Math.max(...qs) * 2) / 2)],
    };
    const span = (v, [a, b], half) => ((clamp(v, a, b) - a) / (b - a || 1)) * 2 * half - half;
    const pts = [], skipped = [];
    for (const r of stocks) {
      if (typeof r.risk_score !== "number" || typeof r.quant !== "number") { skipped.push(r.ticker); continue; }
      const g = typeof r.revenue_growth === "number" ? r.revenue_growth : null;
      const gz = g === null ? 0 : clamp(g, GROWTH_MIN, GROWTH_MAX);
      pts.push({
        r, group: groupOf(r.category),
        x: span(r.risk_score, range.r, 5),                              // -5 .. 5
        y: span(r.quant, range.q, 4),                                   // -4 .. 4
        z: ((gz - GROWTH_MIN) / (GROWTH_MAX - GROWTH_MIN)) * 8 - 4,    // -4 .. 4 (towards the viewer = faster growth)
        size: r.market_cap > 0 ? 0.1 + 0.24 * ((Math.log10(r.market_cap) - lo) / (hi - lo || 1)) : 0.12,
        clipped: g !== null && (g > GROWTH_MAX || g < GROWTH_MIN), noGrowth: g === null,
      });
    }
    return { pts, skipped, range };
  }

  let threeLoading = null;
  function loadThree() {
    if (window.THREE) return Promise.resolve(window.THREE);
    if (!threeLoading) threeLoading = new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = "vendor/three/three.galaxy.min.js"; s.async = true;
      s.onload = () => (window.THREE ? ok(window.THREE) : fail(new Error("3D library didn't load")));
      s.onerror = () => fail(new Error("3D library didn't load"));
      document.head.appendChild(s);
    });
    return threeLoading;
  }
  function webglOK() {
    try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
  }
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches || (typeof document !== "undefined" && "calm" in document.documentElement.dataset);

  /** A soft round glow, drawn once and shared by every sphere. */
  function glowTexture(THREE) {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, "rgba(255,255,255,.9)"); grd.addColorStop(0.25, "rgba(255,255,255,.35)"); grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  function ringTexture(THREE) {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"); g.strokeStyle = "#fff"; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  /**
   * Draw a galaxy into `el`. opts: { mini, style (risk style key), watch (Set of tickers), hidden (Set of group indexes),
   * onPick(point|null) }. Returns a handle with dispose(), setHidden(set) and resetView(), or null when WebGL is missing.
   */
  async function mount(el, stocks, opts = {}) {
    if (!webglOK()) return null;
    const THREE = await loadThree();
    if (!el.isConnected) return null;
    const { pts, range } = layout(stocks);
    const bg = (css("--bg") || "#ffffff").replace("#", "");
    const lum = bg.length === 6 ? [0, 2, 4].map((i) => parseInt(bg.slice(i, i + 2), 16) / 255).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0) : 1;
    const looksDark = lum < 0.3;   // dark page: brighter glow, additive light
    const calm = reducedMotion();
    const colors = GROUPS.map((_, k) => k + 1).map((i) => new THREE.Color(css(`--cat-${i}`) || "#888"));
    const lineColor = new THREE.Color(css("--text-2") || "#888");
    const accent = new THREE.Color(css("--accent") || "#4a9af0");

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    el.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    const world = new THREE.Group(); scene.add(world);
    scene.add(new THREE.AmbientLight(0xffffff, looksDark ? 0.7 : 1.1));
    const key = new THREE.DirectionalLight(0xffffff, looksDark ? 1.6 : 1.4); key.position.set(6, 10, 8); scene.add(key);
    const rim = new THREE.PointLight(accent.getHex(), looksDark ? 30 : 8, 40); rim.position.set(-8, -4, -6); scene.add(rim);

    // the box the stocks live in: edges, and a floor grid
    const box = [];
    const E = [[-5, -4, -4], [5, -4, -4], [5, 4, -4], [-5, 4, -4], [-5, -4, 4], [5, -4, 4], [5, 4, 4], [-5, 4, 4]];
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) box.push(...E[a], ...E[b]);
    for (let i = -4; i <= 4; i += 2) { box.push(-5, -4, i, 5, -4, i); }
    for (let i = -5; i <= 5; i += 2.5) { box.push(i, -4, -4, i, -4, 4); }
    const boxGeo = new THREE.BufferGeometry(); boxGeo.setAttribute("position", new THREE.Float32BufferAttribute(box, 3));
    world.add(new THREE.LineSegments(boxGeo, new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: looksDark ? 0.22 : 0.3 })));

    // a faint starfield behind, for depth (dark looks only)
    if (looksDark && !opts.mini) {
      const sp = [];
      for (let i = 0; i < 500; i++) {
        const r = 40 + Math.random() * 40, t = Math.random() * Math.PI * 2, u = Math.acos(2 * Math.random() - 1);
        sp.push(r * Math.sin(u) * Math.cos(t), r * Math.sin(u) * Math.sin(t), r * Math.cos(u));
      }
      const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
      scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.12, transparent: true, opacity: 0.5 })));
    }

    const glowTex = glowTexture(THREE), ringTex = ringTexture(THREE);
    const sphereGeo = new THREE.IcosahedronGeometry(1, 3);
    const nodes = pts.map((p) => {
      const fits = !window.Prefs || Prefs.riskFits(p.r.risk_level, opts.style);
      const mat = new THREE.MeshStandardMaterial({ color: colors[p.group], emissive: colors[p.group], emissiveIntensity: looksDark ? 0.45 : 0.15,
        roughness: 0.35, metalness: 0.1, transparent: true, opacity: fits ? 1 : 0.16 });
      const m = new THREE.Mesh(sphereGeo, mat);
      m.position.set(p.x, p.y, p.z); m.scale.setScalar(p.size); m.userData.p = p;
      world.add(m);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: colors[p.group], transparent: true, depthWrite: false,
        blending: looksDark ? THREE.AdditiveBlending : undefined, opacity: fits ? (looksDark ? 0.55 : 0.28) : 0.05 }));
      glow.scale.setScalar(p.size * 5); glow.position.copy(m.position); glow.visible = !calm; world.add(glow);
      let ring = null;
      if (opts.watch && opts.watch.has(p.r.ticker)) {
        ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, color: accent, transparent: true, depthWrite: false }));
        ring.scale.setScalar(p.size * 3.2); ring.position.copy(m.position); world.add(ring);
      }
      return { m, glow, ring, p, fits };
    });

    // ---------- view: turn and zoom ----------
    const view = { yaw: -0.55, pitch: 0.3, dist: opts.mini ? 17 : 17.5 };
    const home = { ...view };
    // "Tilt into 3D": start face-on, where it looks like the flat map, then swing round to the 3D view
    let tilt = opts.intro && !reducedMotion() ? { t0: 0, from: { yaw: 0, pitch: 0 } } : null;
    if (tilt) { view.yaw = 0; view.pitch = 0; }
    const place = () => {
      view.pitch = clamp(view.pitch, -1.2, 1.2); view.dist = clamp(view.dist, 9, 40);
      camera.position.set(view.dist * Math.cos(view.pitch) * Math.sin(view.yaw), view.dist * Math.sin(view.pitch), view.dist * Math.cos(view.pitch) * Math.cos(view.yaw));
      camera.lookAt(0, 0, 0);
    };
    let auto = !reducedMotion(), dirty = true;
    const touch = () => { auto = false; tilt = null; dirty = true; };

    const size = () => {
      const w = el.clientWidth || 300, h = el.clientHeight || 300;
      renderer.setSize(w, h, false); canvas.style.width = w + "px"; canvas.style.height = h + "px";
      camera.aspect = w / h; camera.updateProjectionMatrix();
      // narrow screens (phones held upright) need the camera further back so the whole box fits across
      const fit = (opts.mini ? 17 : 17.5) * Math.max(1, Math.pow(1.35 / camera.aspect, 0.62));
      if (Math.abs(home.dist - fit) > 0.01) { const keep = view.dist === home.dist; home.dist = fit; if (keep) { view.dist = fit; place(); } }
      dirty = true;
    };
    const ro = new ResizeObserver(size); ro.observe(el); size();

    // ---------- axis labels: HTML, placed at projected 3D points each frame ----------
    const labels = opts.mini ? [] : [
      [[0, -4.9, 4.6], "More risk →", "ax"], [[-5, -4.6, 4.4], `Risk ${range.r[0]}`, "tick"], [[5, -4.6, 4.4], `Risk ${range.r[1]}`, "tick"],
      [[-5.6, 0, -4], "Higher rated ↑", "ax"], [[-5.6, -4, -4], `Quant ${range.q[0]}`, "tick"], [[-5.6, 4, -4], `Quant ${range.q[1]}`, "tick"],
      [[5.6, -4.6, 0], "Faster growth (toward you)", "ax"], [[5.6, -4.3, 4], "Growth 100%+", "tick"], [[5.6, -4.3, -4], "Growth −25%", "tick"],
    ].map(([pos, text, cls]) => {
      const d = document.createElement("span"); d.className = "gx-label " + cls; d.textContent = text; d.setAttribute("aria-hidden", "true");
      el.appendChild(d); return { v: new THREE.Vector3(...pos), d };
    });
    const tmp = new THREE.Vector3();
    const placeLabels = () => {
      const w = el.clientWidth, h = el.clientHeight;
      for (const l of labels) {
        tmp.copy(l.v).applyMatrix4(world.matrixWorld).project(camera);
        const half = l.d.offsetWidth / 2 + 4;   // keep every label inside the frame
        const x = clamp((tmp.x * 0.5 + 0.5) * w, half, w - half), y = clamp((-tmp.y * 0.5 + 0.5) * h, 10, h - 10);
        l.d.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        l.d.style.opacity = tmp.z < 1 ? "" : "0";
      }
    };

    // ---------- hover, tap and click ----------
    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
    let hover = null, picked = null;
    const hit = (e) => {
      const b = canvas.getBoundingClientRect();
      ptr.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
      ray.setFromCamera(ptr, camera);
      const hits = ray.intersectObjects(nodes.filter((n) => n.m.visible).map((n) => n.m), false);
      return hits.length ? hits[0].object.userData.p : null;
    };
    const highlight = (p) => {
      for (const n of nodes) { const on = n.p === p; n.m.scale.setScalar(n.p.size * (on ? 1.35 : 1)); }
      dirty = true;
    };

    const ptrs = new Map(); let drag = null, pinch = null, moved = 0;
    const down = (e) => {
      if (opts.mini) return;
      canvas.setPointerCapture?.(e.pointerId);
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      if (ptrs.size === 1) drag = { x: e.clientX, y: e.clientY };
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: view.dist }; drag = null; }
    };
    const move = (e) => {
      if (opts.mini) return;
      if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && ptrs.size === 2) {
        const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
        view.dist = pinch.dist * (pinch.d / (d || 1)); place(); touch(); return;
      }
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y; moved += Math.abs(dx) + Math.abs(dy);
        drag = { x: e.clientX, y: e.clientY };
        view.yaw -= dx * 0.008; view.pitch += dy * 0.008; place(); touch();
        return;
      }
      if (e.pointerType === "mouse") {
        const p = hit(e);
        if (p !== hover) { hover = p; highlight(p || picked); if (!p) opts.onHover?.(null); }
        if (p) opts.onHover?.(p, e);
        canvas.style.cursor = p ? "pointer" : "grab";
      }
    };
    const up = (e) => {
      if (opts.mini) { opts.onPick?.(null, e); return; }
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (drag && moved < 6) {
        const p = hit(e);
        picked = p; highlight(p); opts.onPick?.(p, e);
      }
      drag = null;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", (e) => { ptrs.delete(e.pointerId); drag = null; pinch = null; });
    canvas.addEventListener("pointerleave", () => { if (hover) { hover = null; highlight(picked); opts.onHover?.(null); } });
    const wheel = (e) => { if (opts.mini) return; e.preventDefault(); view.dist *= Math.exp(e.deltaY * 0.0012); place(); touch(); };
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.style.touchAction = opts.mini ? "auto" : "none";
    canvas.style.cursor = opts.mini ? "pointer" : "grab";

    const keyHandler = (e) => {
      const k = e.key;
      if (k === "ArrowLeft") view.yaw -= 0.12; else if (k === "ArrowRight") view.yaw += 0.12;
      else if (k === "ArrowUp") view.pitch += 0.1; else if (k === "ArrowDown") view.pitch -= 0.1;
      else if (k === "+" || k === "=") view.dist *= 0.88; else if (k === "-" || k === "_") view.dist *= 1.14;
      else if (k === "0") Object.assign(view, home);
      else return;
      e.preventDefault(); place(); touch();
    };
    if (!opts.mini && opts.keyTarget) opts.keyTarget.addEventListener("keydown", keyHandler);

    // ---------- render loop ----------
    let raf = 0, alive = true, visible = true;
    const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) loop(); }); io.observe(el);
    place();
    function loop() {
      cancelAnimationFrame(raf);
      if (!alive || !visible) return;
      if (tilt) {
        const now = performance.now(); tilt.t0 = tilt.t0 || now;
        const k = Math.min(1, (now - tilt.t0) / 1400), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        view.yaw = tilt.from.yaw + (home.yaw - tilt.from.yaw) * e; view.pitch = tilt.from.pitch + (home.pitch - tilt.from.pitch) * e;
        place(); dirty = true; if (k >= 1) tilt = null;
      } else if (auto) { view.yaw += opts.mini ? 0.0025 : 0.0015; place(); dirty = true; }
      if (dirty) { world.updateMatrixWorld(); renderer.render(scene, camera); placeLabels(); dirty = false; }
      raf = requestAnimationFrame(loop);
    }
    loop();

    return {
      setHidden(hidden) { for (const n of nodes) { const v = !hidden.has(n.p.group); n.m.visible = v; n.glow.visible = v && !calm; if (n.ring) n.ring.visible = v; } dirty = true; },
      resetView() { Object.assign(view, home); place(); touch(); },
      focus(p) { picked = p; highlight(p); },
      project(p) {   // where a stock sits on screen, for pinning its tooltip
        tmp.set(p.x, p.y, p.z).applyMatrix4(world.matrixWorld).project(camera);
        return { x: (tmp.x * 0.5 + 0.5) * el.clientWidth, y: (-tmp.y * 0.5 + 0.5) * el.clientHeight };
      },
      dispose() {
        alive = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
        if (opts.keyTarget) opts.keyTarget.removeEventListener("keydown", keyHandler);
        scene.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
        glowTex.dispose(); ringTex.dispose(); renderer.dispose(); canvas.remove(); labels.forEach((l) => l.d.remove());
      },
    };
  }

  // ---------- shared for the flat views ----------
  const QUAD = { risk: 6, quant: 3.5 };   // the corners split at the High-risk line and "Above average" quant
  const CORNERS = [["Strong, low or medium risk", 0, 0], ["Strong, high risk", 1, 0], ["Weaker, low or medium risk", 0, 1], ["Weaker, high risk", 1, 1]];
  const corner = (r) => (r.quant >= QUAD.quant ? 0 : 2) + (r.risk_score > QUAD.risk ? 1 : 0);
  const fits = (r, style) => typeof window === "undefined" || !window.Prefs || Prefs.riskFits(r.risk_level, style);
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const NS = "http://www.w3.org/2000/svg";

  /** Pixel geometry of the flat map for a given size: scale functions and the corner lines. */
  function mapGeometry(stocks, W, H, mini) {
    const { pts, range } = layout(stocks);
    const m = mini ? { l: 8, r: 8, t: 8, b: 8 } : { l: W < 520 ? 40 : 52, r: 14, t: W < 520 ? 40 : 28, b: 44 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const fx = (risk) => m.l + ((clamp(risk, range.r[0], range.r[1]) - range.r[0]) / (range.r[1] - range.r[0] || 1)) * pw;
    const fy = (q) => m.t + ph - ((clamp(q, range.q[0], range.q[1]) - range.q[0]) / (range.q[1] - range.q[0] || 1)) * ph;
    const rad = (p) => (mini ? 2.5 : W < 520 ? 3 : 5) + ((p.size - 0.1) / 0.24) * (mini ? 7 : W < 520 ? 7.5 : 15);
    return { pts, range, m, pw, ph, fx, fy, rad, qx: fx(QUAD.risk), qy: fy(QUAD.quant) };
  }

  /** The small static map for Home: bubbles and the four corners, no labels. */
  function miniMap(stocks, style, W = 320, H = 200) {
    const g = mapGeometry(stocks, W, H, true);
    return `<svg viewBox="0 0 ${W} ${H}" class="gx-minimap" aria-hidden="true" focusable="false">
      <rect x="${g.m.l}" y="${g.m.t}" width="${(g.qx - g.m.l).toFixed(1)}" height="${(g.qy - g.m.t).toFixed(1)}" rx="6" class="gx-best"/>
      <line x1="${g.qx}" y1="${g.m.t}" x2="${g.qx}" y2="${H - g.m.b}" class="gx-split"/><line x1="${g.m.l}" y1="${g.qy}" x2="${W - g.m.r}" y2="${g.qy}" class="gx-split"/>
      <g class="gx-bubbles">${g.pts.map((p) => `<circle cx="${g.fx(p.r.risk_score).toFixed(1)}" cy="${g.fy(p.r.quant).toFixed(1)}" r="${g.rad(p).toFixed(1)}"
        fill="var(--cat-${p.group + 1})" fill-opacity="${fits(p.r, style) ? 0.85 : 0.18}"/>`).join("")}</g></svg>`;
  }

  /**
   * The interactive flat map in `el`. opts: { style, watch, hidden, keyTarget, onHover(p, at), onPick(p, at, pointerType) }.
   * Returns { setHidden, project, dispose }. Redraws itself to fit when the box changes size.
   */
  function flatMap(el, stocks, opts = {}) {
    let hidden = opts.hidden || new Set(), g = null, order = [], cur = -1;
    const wrap = document.createElement("div"); wrap.className = "gx-mapwrap"; el.appendChild(wrap);
    const draw = () => {
      const W = Math.max(280, el.clientWidth || 600), H = W < 520 ? Math.round(W * 1.15) : Math.round(clamp(W * 0.52, 380, 600));
      g = mapGeometry(stocks, W, H, false);
      const counts = [0, 0, 0, 0]; g.pts.forEach((p) => counts[corner(p.r)]++);
      const xt = []; for (let v = Math.ceil(g.range.r[0]); v <= g.range.r[1]; v++) xt.push(v);
      const yt = []; for (let v = g.range.q[0]; v <= g.range.q[1] + 1e-9; v += 0.5) yt.push(+v.toFixed(1));
      const x0 = g.m.l, x1 = W - g.m.r, y0 = g.m.t, y1 = H - g.m.b;
      // corner names: the top two sit above the chart so they never cover a stock; on phones the count goes on a second line
      const narrow = W < 520;
      const cornerAt = ([name, cx, cy], i) => {
        const x = cx ? x1 - 4 : x0 + 4, anchor = cx ? "end" : "start", cls = `gx-corner${i === 0 ? " best" : ""}`;
        if (!narrow) return `<text x="${x}" y="${cy ? y1 - 10 : y0 - 10}" text-anchor="${anchor}" class="${cls}">${name} (${counts[i]})</text>`;
        const y = cy ? y1 - 24 : y0 - 24;
        return `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${name}<tspan x="${x}" dy="14">${counts[i]} stocks</tspan></text>`;
      };
      // name the best few and the watchlist, skipping any label that would collide
      const want = [...g.pts].filter((p) => fits(p.r, opts.style)).sort((a, b) => b.r.quant - a.r.quant).slice(0, 6);
      for (const p of g.pts) if (opts.watch && opts.watch.has(p.r.ticker) && !want.includes(p)) want.push(p);
      const boxes = [], tags = [];
      for (const p of want.slice(0, 12)) {
        const x = g.fx(p.r.risk_score), y = g.fy(p.r.quant) - g.rad(p) - 4, w = p.r.ticker.length * 7.5 + 4;
        const b = { x: x - w / 2, y: y - 12, w, h: 14 };
        if (b.x < x0 || b.x + w > x1 || b.y < y0 + 2 || boxes.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y)) continue;
        boxes.push(b); tags.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" class="gx-tag" data-g="${p.group}">${esc(p.r.ticker)}</text>`);
      }
      wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="gx-map" role="img"
        aria-label="Map of ${g.pts.length} stocks: risk score from left to right, quant rating from bottom to top. The table below lists every value.">
        <defs><filter id="gx-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
        <rect x="${x0}" y="${y0}" width="${(g.qx - x0).toFixed(1)}" height="${(g.qy - y0).toFixed(1)}" rx="8" class="gx-best"/>
        ${xt.map((v) => `<line x1="${g.fx(v)}" y1="${y0}" x2="${g.fx(v)}" y2="${y1}" class="gx-grid"/><text x="${g.fx(v)}" y="${y1 + 16}" text-anchor="middle" class="gx-tick">${v}</text>`).join("")}
        ${yt.map((v) => `<line x1="${x0}" y1="${g.fy(v)}" x2="${x1}" y2="${g.fy(v)}" class="gx-grid"/><text x="${x0 - 6}" y="${g.fy(v) + 4}" text-anchor="end" class="gx-tick">${v}</text>`).join("")}
        <line x1="${g.qx}" y1="${y0}" x2="${g.qx}" y2="${y1}" class="gx-split"/><line x1="${x0}" y1="${g.qy}" x2="${x1}" y2="${g.qy}" class="gx-split"/>
        <text x="${(x0 + x1) / 2}" y="${H - 6}" text-anchor="middle" class="gx-axis">Risk score: more risk →</text>
        <text transform="translate(12 ${(y0 + y1) / 2}) rotate(-90)" text-anchor="middle" class="gx-axis">Quant rating: higher →</text>
        <g class="gx-bubbles">${g.pts.map((p, i) => {
          const ring = opts.watch && opts.watch.has(p.r.ticker) ? `<circle r="${(g.rad(p) + 3.5).toFixed(1)}" class="gx-ring"/>` : "";
          return `<g class="gx-dot" data-i="${i}" data-g="${p.group}" transform="translate(${g.fx(p.r.risk_score).toFixed(1)} ${g.fy(p.r.quant).toFixed(1)})"
            ${fits(p.r, opts.style) ? "" : 'data-faded=""'}>${ring}<circle r="${g.rad(p).toFixed(1)}" fill="var(--cat-${p.group + 1})" class="gx-b"/>
            <circle r="${Math.max(g.rad(p) + 2, 11).toFixed(1)}" class="gx-hit"/></g>`;
        }).join("")}</g>
        <g class="gx-tags">${tags.join("")}</g>
        <g class="gx-corners">${CORNERS.map(cornerAt).join("")}</g>
      </svg>`;
      apply();
    };
    const apply = () => {
      wrap.querySelectorAll(".gx-dot, .gx-tag").forEach((d) => { d.style.display = hidden.has(+d.dataset.g) ? "none" : ""; });
      order = g.pts.map((p, i) => i).filter((i) => !hidden.has(g.pts[i].group)).sort((a, b) => g.pts[a].x - g.pts[b].x || g.pts[b].y - g.pts[a].y);
    };
    const project = (p) => ({ x: g.fx(p.r.risk_score) * (wrap.firstElementChild.clientWidth / +wrap.firstElementChild.getAttribute("width") || 1),
      y: g.fy(p.r.quant) * (wrap.firstElementChild.clientHeight / +wrap.firstElementChild.getAttribute("height") || 1) });
    const dotOf = (e) => e.target.closest && e.target.closest(".gx-dot");
    const select = (i) => {
      wrap.querySelectorAll(".gx-dot.on").forEach((d) => d.classList.remove("on"));
      if (i < 0) return;
      const d = wrap.querySelector(`.gx-dot[data-i="${i}"]`); d && d.classList.add("on");
      d && d.parentNode.appendChild(d);   // bring it to the front
    };
    wrap.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const d = dotOf(e);
      if (!d) { select(-1); opts.onHover?.(null); return; }
      const p = g.pts[+d.dataset.i]; select(+d.dataset.i); opts.onHover?.(p, project(p));
    });
    wrap.addEventListener("pointerleave", () => { select(-1); opts.onHover?.(null); });
    wrap.addEventListener("click", (e) => {
      const d = dotOf(e), p = d ? g.pts[+d.dataset.i] : null;
      select(d ? +d.dataset.i : -1); opts.onPick?.(p, p ? project(p) : null, e.pointerType || (e.detail ? "mouse" : "touch"));
    });
    const keys = (e) => {
      if (!order.length) return;
      const k = e.key;
      if (k === "ArrowRight" || k === "ArrowDown") cur = (order.indexOf(cur) + 1) % order.length, cur = order[cur];
      else if (k === "ArrowLeft" || k === "ArrowUp") { const at = order.indexOf(cur); cur = order[(at <= 0 ? order.length : at) - 1]; }
      else if (k === "Enter" && cur >= 0) { opts.onPick?.(g.pts[cur], project(g.pts[cur]), "mouse"); return; }
      else if (k === "Escape") { cur = -1; select(-1); opts.onHover?.(null); return; }
      else return;
      e.preventDefault(); select(cur); opts.onHover?.(g.pts[cur], project(g.pts[cur]));
    };
    if (opts.keyTarget) opts.keyTarget.addEventListener("keydown", keys);
    let lastW = 0;
    const ro = new ResizeObserver(() => { const w = el.clientWidth; if (Math.abs(w - lastW) > 4) { lastW = w; draw(); } });
    ro.observe(el); lastW = el.clientWidth; draw();
    return {
      setHidden(h) { hidden = h; apply(); },
      project,
      dispose() { ro.disconnect(); if (opts.keyTarget) opts.keyTarget.removeEventListener("keydown", keys); wrap.remove(); },
    };
  }

  /** Squarified treemap: lay `items` (each with a positive .value, biggest first) into the rectangle. */
  function squarify(items, rect) {
    const out = [];
    let { x, y, w, h } = rect;
    const total = items.reduce((a, i) => a + i.value, 0);
    if (!total || w <= 0 || h <= 0) return out;
    const scale = (w * h) / total;
    let rest = items.map((item) => ({ item, a: item.value * scale }));
    while (rest.length) {
      const short = Math.min(w, h);
      const worst = (row) => {
        const sum = row.reduce((a, r) => a + r.a, 0), mx = Math.max(...row.map((r) => r.a)), mn = Math.min(...row.map((r) => r.a));
        return Math.max((short * short * mx) / (sum * sum), (sum * sum) / (short * short * mn));
      };
      let n = 1;
      while (n < rest.length && worst(rest.slice(0, n + 1)) <= worst(rest.slice(0, n))) n++;
      const row = rest.slice(0, n), sum = row.reduce((a, r) => a + r.a, 0);
      if (w >= h) { const cw = sum / h; let yy = y; for (const r of row) { const rh = r.a / cw; out.push({ item: r.item, x, y: yy, w: cw, h: rh }); yy += rh; } x += cw; w -= cw; }
      else { const rh = sum / w; let xx = x; for (const r of row) { const rw = r.a / rh; out.push({ item: r.item, x: xx, y, w: rw, h: rh }); xx += rw; } y += rh; h -= rh; }
      rest = rest.slice(n);
    }
    return out;
  }

  /** Tile color for a value from -1 to 1 between the page's diverging colors, and the readable text color on it. */
  function heatColor(t, neg, mid, pos) {
    const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const a = hex(mid), b = hex(t < 0 ? neg : pos), k = Math.min(1, Math.abs(t));
    const rgb = a.map((v, i) => Math.round(v + (b[i] - v) * k));
    const lum = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const onDark = (1.05) / (lum + 0.05), onLight = (lum + 0.05) / 0.0545;   // white text vs near-black text
    return { fill: `rgb(${rgb.join(",")})`, text: onDark >= onLight ? "#fff" : "#0B0820" };
  }
  const heatValue = (r, by) => (by === "quant" ? (F_ok(r.quant) ? (r.quant - 3) / 1.5 : 0) : F_ok(r.change_1d) ? r.change_1d / 0.03 : 0);
  /** Shorten a label to about `px` wide (at ~`cw` px a character), ending with an ellipsis. */
  const fitText = (t, px, cw) => (t.length * cw <= px ? t : t.slice(0, Math.max(1, Math.floor(px / cw) - 1)).trimEnd() + "…");
  const F_ok = (v) => typeof v === "number" && isFinite(v);

  /**
   * The heat map in `el`: groups of tiles, tile area by company size (square-rooted so small companies still show),
   * color by today's move or by rating. opts: { by: "today"|"quant", style, hidden, onHover(p, at), onPick(p, at, pointerType) }.
   */
  function heatMap(el, stocks, opts = {}) {
    let hidden = opts.hidden || new Set(), by = opts.by || "today", tiles = [];
    const wrap = document.createElement("div"); wrap.className = "gx-mapwrap"; el.appendChild(wrap);
    const { pts } = layout(stocks);
    const draw = () => {
      const W = Math.max(280, el.clientWidth || 600), H = W < 520 ? Math.round(W * 1.8) : Math.round(clamp(W * 0.55, 380, 620));
      const neg = css("--div-neg") || "#E0435F", mid = css("--div-mid") || "#2A2346", pos = css("--div-pos") || "#14A396";
      const groups = GROUPS.map(([name], gi) => ({ name, gi, list: pts.filter((p) => p.group === gi && !hidden.has(gi)) }))
        .filter((x) => x.list.length).map((x) => ({ ...x, value: x.list.reduce((a, p) => a + Math.sqrt(Math.max(p.r.market_cap || 1e9, 1e8)), 0) }))
        .sort((a, b) => b.value - a.value);
      tiles = [];
      const parts = [];
      for (const gr of squarify(groups, { x: 0, y: 0, w: W, h: H })) {
        const head = gr.h > 60 && gr.w > 70 ? 22 : 0;
        parts.push(`<g class="hm-group"><rect x="${gr.x + 1}" y="${gr.y + 1}" width="${Math.max(0, gr.w - 2)}" height="${Math.max(0, gr.h - 2)}" rx="6" class="hm-frame"/>
          ${head ? `<text x="${gr.x + 8}" y="${gr.y + 16}" class="hm-head"><tspan fill="var(--cat-${gr.item.gi + 1})">●</tspan> ${esc(fitText(gr.item.name, gr.w - 28, 7))}</text>` : ""}`);
        const items = gr.item.list.map((p) => ({ p, value: Math.sqrt(Math.max(p.r.market_cap || 1e9, 1e8)) })).sort((a, b) => b.value - a.value);
        for (const t of squarify(items, { x: gr.x + 3, y: gr.y + 3 + head, w: gr.w - 6, h: gr.h - 6 - head })) {
          const p = t.item.p, c = heatColor(heatValue(p.r, by), neg, mid, pos), i = tiles.length;
          tiles.push({ p, x: t.x, y: t.y, w: t.w, h: t.h });
          const fs = clamp(Math.min(t.w / 4.2, t.h / 2.6), 10, 22);
          const showT = t.w >= 34 && t.h >= 22, showV = showT && fs >= 13 && t.h >= fs * 2.6 && t.w >= 46;
          const val = by === "quant" ? (F_ok(p.r.quant) ? p.r.quant.toFixed(2) : "—") : F_ok(p.r.change_1d) ? ((p.r.change_1d * 100).toFixed(1) === "0.0" || (p.r.change_1d * 100).toFixed(1) === "-0.0" ? "0.0%" : (p.r.change_1d >= 0 ? "+" : "−") + Math.abs(p.r.change_1d * 100).toFixed(1) + "%") : "—";
          parts.push(`<g class="hm-tile" data-i="${i}" ${fits(p.r, opts.style) ? "" : 'data-faded=""'}><rect x="${(t.x + 1).toFixed(1)}" y="${(t.y + 1).toFixed(1)}" width="${Math.max(0, t.w - 2).toFixed(1)}" height="${Math.max(0, t.h - 2).toFixed(1)}" rx="3" fill="${c.fill}"/>
            ${showT ? `<text x="${(t.x + t.w / 2).toFixed(1)}" y="${(t.y + t.h / 2 + (showV ? -fs * 0.15 : fs * 0.35)).toFixed(1)}" text-anchor="middle" fill="${c.text}" font-size="${fs.toFixed(1)}" font-weight="700">${esc(p.r.ticker)}</text>` : ""}
            ${showV ? `<text x="${(t.x + t.w / 2).toFixed(1)}" y="${(t.y + t.h / 2 + fs * 0.95).toFixed(1)}" text-anchor="middle" fill="${c.text}" font-size="${(fs * 0.68).toFixed(1)}" class="num">${val}</text>` : ""}</g>`);
        }
        parts.push("</g>");
      }
      wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="gx-heat" role="img"
        aria-label="Heat map of the stocks by group, colored by ${by === "quant" ? "quant rating" : "the last day's price move"}. The table below lists every value.">${parts.join("")}</svg>`;
    };
    const tileOf = (e) => e.target.closest && e.target.closest(".hm-tile");
    const at = (t) => { const svg = wrap.firstElementChild, k = svg.clientWidth / +svg.getAttribute("width") || 1; return { x: (t.x + t.w / 2) * k, y: (t.y + t.h / 2) * k }; };
    const mark = (d) => { wrap.querySelectorAll(".hm-tile.on").forEach((x) => x.classList.remove("on")); if (d) { d.classList.add("on"); d.parentNode.appendChild(d); } };
    wrap.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const d = tileOf(e); mark(d);
      if (!d) { opts.onHover?.(null); return; }
      const t = tiles[+d.dataset.i]; opts.onHover?.(t.p, at(t));
    });
    wrap.addEventListener("pointerleave", () => { mark(null); opts.onHover?.(null); });
    wrap.addEventListener("click", (e) => { const d = tileOf(e), t = d ? tiles[+d.dataset.i] : null; mark(d); opts.onPick?.(t ? t.p : null, t ? at(t) : null, e.pointerType || (e.detail ? "mouse" : "touch")); });
    let lastW = 0;
    const ro = new ResizeObserver(() => { const w = el.clientWidth; if (Math.abs(w - lastW) > 4) { lastW = w; draw(); } });
    ro.observe(el); lastW = el.clientWidth; draw();
    return {
      setHidden(h) { hidden = h; draw(); },
      setColor(b) { by = b; draw(); },
      dispose() { ro.disconnect(); wrap.remove(); },
    };
  }

  const API = { GROUPS, QUAD, CORNERS, corner, groupOf, layout, mount, flatMap, miniMap, heatMap, squarify, heatColor, webglOK, loadThree, GROWTH_MIN, GROWTH_MAX };
  if (typeof window !== "undefined") window.Galaxy = API;
  if (typeof module !== "undefined") module.exports = API;
})();
