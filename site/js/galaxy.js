/* The Galaxy: every stock on the list as a glowing sphere in 3D.
   Left to right = risk score, bottom to top = quant score, back to front = revenue growth, size = company size,
   color = group. Drag (or arrow keys) to turn it, scroll / pinch (or + and -) to zoom, hover or tap a sphere for
   its numbers, click to open it. three.js is loaded only when a galaxy is shown. Without WebGL, a flat chart
   of risk against quant takes its place. The full list is always in a table below for screen readers. */
(function () {
  const GROUPS = [
    ["AI & tech", ["AI chips & hardware", "AI cloud & data centers", "Big tech & software"]],
    ["Oil & gas", ["Oil & gas producers", "Oilfield services", "Midstream & LNG"]],
    ["Power & nuclear", ["Power, grid & industrials", "Nuclear & power producers"]],
    ["Healthcare", ["Healthcare"]],
    ["Consumer & financials", ["Consumer, fintech & financials"]],
  ];
  const groupOf = (category) => { const i = GROUPS.findIndex(([, cats]) => cats.includes(category)); return i < 0 ? GROUPS.length - 1 : i; };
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
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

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
    const colors = [1, 2, 3, 4, 5].map((i) => new THREE.Color(css(`--cat-${i}`) || "#888"));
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
      glow.scale.setScalar(p.size * 5); glow.position.copy(m.position); world.add(glow);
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
    const place = () => {
      view.pitch = clamp(view.pitch, -1.2, 1.2); view.dist = clamp(view.dist, 9, 40);
      camera.position.set(view.dist * Math.cos(view.pitch) * Math.sin(view.yaw), view.dist * Math.sin(view.pitch), view.dist * Math.cos(view.pitch) * Math.cos(view.yaw));
      camera.lookAt(0, 0, 0);
    };
    let auto = !reducedMotion(), dirty = true;
    const touch = () => { auto = false; dirty = true; };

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
      if (auto) { view.yaw += opts.mini ? 0.0025 : 0.0015; place(); dirty = true; }
      if (dirty) { world.updateMatrixWorld(); renderer.render(scene, camera); placeLabels(); dirty = false; }
      raf = requestAnimationFrame(loop);
    }
    loop();

    return {
      setHidden(hidden) { for (const n of nodes) { const v = !hidden.has(n.p.group); n.m.visible = n.glow.visible = v; if (n.ring) n.ring.visible = v; } dirty = true; },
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

  /** Flat fallback when WebGL is missing: risk across, quant up, colored by group. */
  function flat(stocks, style) {
    const { pts } = layout(stocks);
    const W = 640, H = 400, P = 40;
    const sx = (x) => P + ((x + 5) / 10) * (W - 2 * P), sy = (y) => H - P - ((y + 4) / 8) * (H - 2 * P);
    return `<svg viewBox="0 0 ${W} ${H}" class="gx-flat" role="img" aria-label="Risk score against quant score for each stock. The table below lists every value.">
      <rect x="${P}" y="${P}" width="${W - 2 * P}" height="${H - 2 * P}" fill="none" stroke="var(--border)"/>
      <text x="${W / 2}" y="${H - 8}" text-anchor="middle" fill="var(--text-2)" font-size="13">More risk →</text>
      <text x="14" y="${H / 2}" fill="var(--text-2)" font-size="13" transform="rotate(-90 14 ${H / 2})" text-anchor="middle">Higher rated →</text>
      ${pts.map((p) => `<a href="#/stock/${encodeURIComponent(p.r.ticker)}"><circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="${(4 + p.size * 16).toFixed(1)}"
        fill="var(--cat-${p.group + 1})" fill-opacity="${!window.Prefs || Prefs.riskFits(p.r.risk_level, style) ? 0.85 : 0.18}" stroke="var(--surface)" stroke-width="1.5"><title>${window.F.esc(p.r.ticker)}: risk ${p.r.risk_score}, quant ${p.r.quant.toFixed(2)}</title></circle></a>`).join("")}
    </svg>`;
  }

  const API = { GROUPS, groupOf, layout, mount, flat, webglOK, loadThree, GROWTH_MIN, GROWTH_MAX };
  if (typeof window !== "undefined") window.Galaxy = API;
  if (typeof module !== "undefined") module.exports = API;
})();
