/* ═══════════════════════════════════════════════════════════
   cursor.js — cursor animado (kanji) com física de partículas.
   Adaptado da versão original: o rastro de "motion blur" agora
   lê a cor de fundo do tema ativo, então funciona no claro e no
   escuro. Desativado automaticamente em telas de toque (CSS).
═══════════════════════════════════════════════════════════ */
(function () {
  const canvas = document.getElementById("kanji-canvas");
  if (!canvas) return;
  // pula em dispositivos sem mouse fino
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;

  function resize() {
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);
  const W = () => window.innerWidth, H = () => window.innerHeight;

  const KANJIS = ["水", "野", "由", "結"];
  const COLORS = { "水": "#3ab5f5", "野": "#f5a0c0", "由": "#5de890", "結": "#e83040" };

  /* cor de fundo do rastro conforme o tema */
  function bgFade() {
    return document.documentElement.getAttribute("data-theme") === "light"
      ? "rgba(185,190,193,0.16)" : "rgba(10,10,10,0.15)";
  }

  /* ── física de cadeia (Verlet) ── */
  const ITERS = 12;
  function makeChain(ax, ay, nodeCount, linkLen) {
    const nodes = [];
    for (let i = 0; i <= nodeCount; i++)
      nodes.push({ x: ax, y: ay + i * linkLen, px: ax, py: ay + i * linkLen });
    return { nodes, nodeCount, linkLen };
  }
  function stepChain(ch, ax, ay, vx, vy) {
    const { nodes, nodeCount, linkLen } = ch;
    const gravity = 0.30, damp = 0.88, drag = 0.055;
    nodes[0].x = ax; nodes[0].y = ay; nodes[0].px = ax; nodes[0].py = ay;
    for (let i = 1; i <= nodeCount; i++) {
      const n = nodes[i];
      const dvx = (n.x - n.px) * damp, dvy = (n.y - n.py) * damp;
      const pull = drag * (1 - i / nodeCount);
      n.px = n.x; n.py = n.y;
      n.x += dvx + vx * pull;
      n.y += dvy + vy * pull + gravity;
    }
    for (let it = 0; it < ITERS; it++) {
      for (let i = 0; i < nodeCount; i++) {
        const a = nodes[i], b = nodes[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
        const diff = (dist - linkLen) / dist * 0.5;
        if (i > 0) { a.x += dx * diff; a.y += dy * diff; }
        b.x -= dx * diff; b.y -= dy * diff;
      }
    }
  }
  function drawChainLinks(nodes, nodeCount, scl, alpha) {
    for (let i = 0; i < nodeCount; i++) {
      const a = nodes[i], b = nodes[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const cx = (a.x + b.x) * 0.5, cy = (a.y + b.y) * 0.5;
      const segAngle = Math.atan2(dy, dx);
      const segLen = Math.sqrt(dx * dx + dy * dy);
      const rx = Math.max(segLen * 0.52 * scl, 2.5), ry = rx * 0.32;
      const t = i / nodeCount;
      ctx.save();
      ctx.globalAlpha = alpha * (0.65 + t * 0.35);
      ctx.strokeStyle = "hsl(" + (138 + t * 18) + ",70%," + (40 + alpha * 20) + "%)";
      ctx.lineWidth = 2 * scl;
      ctx.translate(cx, cy); ctx.rotate(segAngle);
      ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }
  function drawRibbonChain(nodes, nodeCount, halfW, hue, alpha) {
    for (let i = 0; i < nodeCount; i++) {
      const a = nodes[i], b = nodes[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const f = i / nodeCount, w = halfW * (1 - f * 0.18);
      const isLast = i === nodeCount - 1;
      const ax1 = a.x + nx * w, ay1 = a.y + ny * w;
      const ax2 = a.x - nx * w, ay2 = a.y - ny * w;
      const bx1 = b.x + nx * w, by1 = b.y + ny * w;
      const bx2 = b.x - nx * w, by2 = b.y - ny * w;
      ctx.save();
      ctx.globalAlpha = alpha * (0.82 - f * 0.28);
      ctx.fillStyle = "hsl(" + hue + ",88%," + (36 + alpha * 16) + "%)";
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 0.8; ctx.lineJoin = "miter";
      ctx.beginPath();
      if (!isLast) {
        ctx.moveTo(ax1, ay1); ctx.lineTo(bx1, by1); ctx.lineTo(bx2, by2); ctx.lineTo(ax2, ay2);
      } else {
        const midX = (bx1 + bx2) * 0.5, midY = (by1 + by2) * 0.5;
        const notchX = midX - dx / len * w * 1.35, notchY = midY - dy / len * w * 1.35;
        ctx.moveTo(ax1, ay1); ctx.lineTo(bx1, by1); ctx.lineTo(notchX, notchY);
        ctx.lineTo(bx2, by2); ctx.lineTo(ax2, ay2);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function rndInt(a, b) { return Math.floor(a + Math.random() * (b - a + 1)); }

  function buildGroup(mx, my, kanji) {
    const g = { chains: [], alpha: 1, idle: 0 };
    if (kanji === "由") {
      g.chains.push({ ch: makeChain(mx, my, 8, 13), type: "link", scl: 1, ox: 0, oy: 0, role: "main" });
      const n = rndInt(1, 4), offsets = [[-8, -4], [8, -4], [-14, 0], [14, 0]];
      for (let e = 0; e < n; e++) {
        const [ox, oy] = offsets[e];
        g.chains.push({ ch: makeChain(mx + ox, my + oy, rndInt(2, 5), rnd(10, 14)), type: "link", scl: rnd(0.55, 0.85), ox, oy, role: "extra" });
      }
    } else if (kanji === "結") {
      g.chains.push({ ch: makeChain(mx, my, 7, 11), type: "ribbon", hw: 6, hue: 350, ox: 0, oy: 0, role: "main" });
      const n = rndInt(2, 4), offsets = [[-11, -2], [11, -2], [-20, 1], [20, 1]], hues = [343, 358, 346, 354];
      for (let e = 0; e < n; e++) {
        const [ox, oy] = offsets[e];
        g.chains.push({ ch: makeChain(mx + ox, my + oy, rndInt(3, 6), rnd(9, 13)), type: "ribbon", hw: rnd(2.5, 5), hue: hues[e % hues.length], ox, oy, role: "extra" });
      }
    }
    return g;
  }

  /* ── partículas de rastro ── */
  class Spark {
    constructor(x, y) {
      const a = Math.random() * Math.PI * 2, spd = 0.6 + Math.random() * 1.8;
      this.x = x; this.y = y; this.vx = Math.cos(a) * spd; this.vy = Math.sin(a) * spd - 0.5;
      this.life = 1; this.decay = 0.03 + Math.random() * 0.04; this.size = 1 + Math.random() * 2;
    }
    update() { this.x += this.vx; this.y += this.vy; this.vy += 0.06; this.life -= this.decay; }
    draw() {
      if (this.life <= 0) return;
      ctx.save(); ctx.globalAlpha = this.life * 0.9;
      ctx.fillStyle = "hsl(" + (128 + Math.random() * 28) + ",90%,62%)";
      ctx.beginPath(); ctx.arc(this.x, this.y, this.size * this.life, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    dead() { return this.life <= 0; }
  }
  function fireworkColor() {
    const r = Math.random();
    if (r < 0.60) return { type: "solid", color: "hsl(" + (355 + Math.random() * 10) + ",92%," + (42 + Math.random() * 12) + "%)" };
    if (r < 0.80) return { type: "solid", color: "hsl(" + (15 + Math.random() * 8) + ",90%," + (50 + Math.random() * 10) + "%)" };
    if (r < 0.97) return { type: "solid", color: "hsl(" + (30 + Math.random() * 10) + ",95%," + (55 + Math.random() * 8) + "%)" };
    return { type: "gradient" };
  }
  class Thread {
    constructor(x, y, vx, vy) {
      const spd = Math.sqrt(vx * vx + vy * vy) || 1;
      const bx = -vx / spd, by = -vy / spd, spread = (Math.random() - .5) * 1.6;
      this.dx = bx + spread * by; this.dy = by - spread * bx;
      const burst = 1.2 + Math.random() * 2.2; this.dx *= burst; this.dy *= burst;
      this.x = x; this.y = y; this.len = 10 + Math.random() * 16;
      this.life = 1; this.decay = 0.025 + Math.random() * 0.025;
      this.variant = fireworkColor(); this.gravity = 0.04 + Math.random() * 0.04;
    }
    update() { this.x += this.dx; this.y += this.dy; this.dy += this.gravity; this.dx *= 0.97; this.life -= this.decay; }
    draw() {
      if (this.life <= 0) return;
      const ex = this.x + this.dx * this.len * this.life, ey = this.y + this.dy * this.len * this.life;
      ctx.save(); ctx.globalAlpha = this.life * 0.85; ctx.lineWidth = this.life * 1.8; ctx.lineCap = "round";
      if (this.variant.type === "gradient") {
        const grad = ctx.createLinearGradient(this.x, this.y, ex, ey);
        grad.addColorStop(0, "hsla(25,95%,58%,1)");
        grad.addColorStop(0.5, "hsla(45,100%,62%,1)");
        grad.addColorStop(0.85, "hsla(55,100%,78%,1)");
        grad.addColorStop(1, "hsla(0,0%,98%,0.6)");
        ctx.strokeStyle = grad;
      } else ctx.strokeStyle = this.variant.color;
      ctx.beginPath(); ctx.moveTo(this.x, this.y); ctx.lineTo(ex, ey); ctx.stroke(); ctx.restore();
    }
    dead() { return this.life <= 0; }
  }
  function trailMizu(x, y, life, age) {
    const dc = 10 + Math.floor(Math.random() * 4);
    for (let i = 0; i < dc; i++) {
      const angle = (Math.PI * 2 * i / dc) + age * 0.4 + Math.random() * 0.3;
      const r = (1 - life) * (20 + Math.random() * 22);
      const px = x + Math.cos(angle) * r, py = y + Math.sin(angle) * r + (1 - life) * 14;
      const s = life * (1.5 + Math.random() * 3.5), el = 0.4 + Math.random() * 0.4;
      ctx.save(); ctx.globalAlpha = life * (0.55 + Math.random() * 0.35);
      ctx.fillStyle = "hsl(" + (195 + Math.random() * 25) + ",85%," + (52 + life * 18) + "%)";
      ctx.translate(px, py); ctx.rotate(angle + Math.PI * .5);
      ctx.beginPath(); ctx.ellipse(0, 0, s * el, s, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    ctx.save(); ctx.globalAlpha = life * 0.18; ctx.strokeStyle = "#7dd8ff"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, (1 - life) * 28, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    ctx.save(); ctx.globalAlpha = life * life * 0.55; ctx.fillStyle = "#dff6ff";
    ctx.beginPath(); ctx.arc(x - 1, y - 1, life * 2.5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  function drawSakuraPetal(size, hue, alpha, rotation) {
    const w = size * 0.55, h = size, notch = size * 0.18;
    ctx.save(); ctx.rotate(rotation); ctx.globalAlpha = alpha;
    const L = 72 + Math.random() * 10;
    ctx.fillStyle = "hsl(" + hue + ",75%," + L + "%)";
    ctx.strokeStyle = "hsl(" + hue + ",65%," + (L - 18) + "%)"; ctx.lineWidth = 0.5;
    ctx.beginPath(); ctx.moveTo(0, -h);
    ctx.bezierCurveTo(w * 0.3, -h + notch, w, -h * 0.3, w * 0.4, h * 0.25);
    ctx.bezierCurveTo(w * 0.25, h * 0.65, 0, h * 0.85, 0, h * 0.8);
    ctx.bezierCurveTo(0, h * 0.85, -w * 0.25, h * 0.65, -w * 0.4, h * 0.25);
    ctx.bezierCurveTo(-w, -h * 0.3, -w * 0.3, -h + notch, 0, -h);
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  function trailNo(x, y, life, age) {
    const petalCount = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < petalCount; i++) {
      const spread = (1 - life) * 32;
      const angle = (Math.PI * 2 * i / petalCount) + age * 0.25 + life * 0.5;
      const px = x + Math.cos(angle) * spread * (0.6 + Math.random() * 0.7);
      const py = y + Math.sin(angle) * spread * (0.6 + Math.random() * 0.7);
      const s = life * (3.5 + Math.random() * 4), hue = 330 + Math.random() * 22;
      ctx.save(); ctx.translate(px, py);
      drawSakuraPetal(s, hue, life * (0.65 + Math.random() * 0.25), angle + age * 0.8 + Math.random() * 0.4);
      ctx.restore();
    }
  }
  class Particle {
    constructor(x, y, kanji, age) { this.x = x; this.y = y; this.kanji = kanji; this.age = age; this.life = 1; this.decay = 0.024 + Math.random() * 0.014; }
    update() { this.life -= this.decay; this.age += 0.05; }
    draw() {
      if (this.life <= 0) return;
      if (this.kanji === "水") trailMizu(this.x, this.y, this.life, this.age);
      else if (this.kanji === "野") trailNo(this.x, this.y, this.life, this.age);
    }
    dead() { return this.life <= 0; }
  }

  /* ── estado ── */
  let particles = [], sparks = [], threads = [], activeGroup = null;
  let kanjiIdx = 0;
  let mouse = { x: -999, y: -999 }, lastX = -999, lastY = -999, mouseVX = 0, mouseVY = 0;
  let frame = 0, kanjiScale = 1, clickBurst = 0;
  const IDLE_FADE = 160;

  /* ── configurações (persistidas; controladas pela barra lateral) ── */
  const CURSOR_DEFAULTS = { enabled: true, mode: "cycle" };
  function readSettings() {
    try { return Object.assign({}, CURSOR_DEFAULTS, JSON.parse(localStorage.getItem("ms_cursor")) || {}); }
    catch (_) { return { ...CURSOR_DEFAULTS }; }
  }
  let settings = readSettings();
  let running = false, rafId = null;

  function applyMode() {
    if (settings.mode !== "cycle") {
      const i = KANJIS.indexOf(settings.mode);
      if (i >= 0) kanjiIdx = i;
    }
    const k = KANJIS[kanjiIdx];
    activeGroup = (k === "由" || k === "結")
      ? buildGroup(mouse.x > 0 ? mouse.x : W() / 2, mouse.y > 0 ? mouse.y : H() / 2, k)
      : null;
    updateIndicator();
  }

  document.addEventListener("mousemove", e => {
    if (mouse.x > -900) { mouseVX = e.clientX - mouse.x; mouseVY = e.clientY - mouse.y; }
    mouse.x = e.clientX; mouse.y = e.clientY;
  });
  document.addEventListener("mouseleave", () => { mouse.x = -999; mouse.y = -999; });

  document.addEventListener("click", e => {
    if (!settings.enabled) return;
    if (e.target.closest('a,button,input,textarea,select,label,[role="button"]')) return;
    kanjiScale = 1.6; clickBurst = 14;
    if (settings.mode === "cycle") kanjiIdx = (kanjiIdx + 1) % KANJIS.length; // fixo: não troca
    const k = KANJIS[kanjiIdx];
    activeGroup = (k === "由" || k === "結") && mouse.x > 0 ? buildGroup(mouse.x, mouse.y, k) : null;
    updateIndicator();
  });

  function updateIndicator() {
    const el = document.getElementById("ki-char"); if (!el) return;
    const k = KANJIS[kanjiIdx];
    el.textContent = k; el.style.color = COLORS[k];
    el.style.transform = "scale(1.5)";
    setTimeout(() => { el.style.transform = "scale(1)"; }, 250);
  }

  function spawnTrail() {
    if (mouse.x < 0 || mouse.x > W()) return;
    const k = KANJIS[kanjiIdx];
    const dx = mouse.x - lastX, dy = mouse.y - lastY, dist = Math.sqrt(dx * dx + dy * dy);
    if (k === "由" || k === "結") {
      if (!activeGroup && mouse.x > 0) activeGroup = buildGroup(mouse.x, mouse.y, k);
      if (activeGroup) { activeGroup.alpha = 1; activeGroup.idle = 0; }
      if (dist > 4) {
        if (k === "由") { const sc = Math.min(7, Math.floor(dist / 5) + 2); for (let i = 0; i < sc; i++) sparks.push(new Spark(mouse.x + (Math.random() - .5) * 12, mouse.y + (Math.random() - .5) * 12)); }
        else { const tc = Math.min(5, Math.floor(dist / 6) + 1); for (let i = 0; i < tc; i++) threads.push(new Thread(mouse.x + (Math.random() - .5) * 8, mouse.y + (Math.random() - .5) * 8, mouseVX, mouseVY)); }
        lastX = mouse.x; lastY = mouse.y;
      }
    } else if (dist > 3) {
      const count = Math.min(5, Math.floor(dist / 5) + 1);
      for (let i = 0; i < count; i++) particles.push(new Particle(mouse.x + (Math.random() - .5) * 4, mouse.y + (Math.random() - .5) * 4, k, frame * 0.05));
      lastX = mouse.x; lastY = mouse.y;
    }
  }
  function spawnClickBurst() {
    if (clickBurst <= 0 || mouse.x < 0) return;
    const k = KANJIS[kanjiIdx];
    if (k === "由") for (let i = 0; i < 4; i++) sparks.push(new Spark(mouse.x + (Math.random() - .5) * 30, mouse.y + (Math.random() - .5) * 30));
    else if (k === "結") for (let i = 0; i < 3; i++) threads.push(new Thread(mouse.x + (Math.random() - .5) * 20, mouse.y + (Math.random() - .5) * 20, mouseVX || 1, mouseVY));
    else for (let i = 0; i < 3; i++) particles.push(new Particle(mouse.x + (Math.random() - .5) * 22, mouse.y + (Math.random() - .5) * 22, k, frame * 0.05));
    clickBurst--;
  }
  function drawCursor() {
    if (mouse.x < 0 || mouse.x > W()) return;
    const k = KANJIS[kanjiIdx], color = COLORS[k];
    kanjiScale += (1 - kanjiScale) * 0.14;
    const size = 30 * Math.min(kanjiScale, 1.8), pulse = Math.sin(frame * 0.07) * 3;
    ctx.save(); ctx.globalAlpha = 0.1; ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(mouse.x, mouse.y, size * 0.85, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    ctx.save(); ctx.font = size + "px serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.globalAlpha = 0.95; ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 5 + pulse;
    ctx.fillText(k, mouse.x, mouse.y); ctx.restore();
  }

  function loop() {
    frame++;
    ctx.clearRect(0, 0, W(), H());
    ctx.fillStyle = bgFade(); ctx.fillRect(0, 0, W(), H());

    const k = KANJIS[kanjiIdx], inChain = (k === "由" || k === "結");
    if (activeGroup) {
      const g = activeGroup;
      const moving = Math.abs(mouseVX) > 0.5 || Math.abs(mouseVY) > 0.5;
      if (inChain) {
        if (!moving) { g.idle++; if (g.idle > IDLE_FADE) g.alpha = Math.max(0, g.alpha - 0.006); }
        else { g.idle = 0; g.alpha = Math.min(1, g.alpha + 0.08); }
      } else { g.alpha = Math.max(0, g.alpha - 0.04); if (g.alpha <= 0) activeGroup = null; }

      if (activeGroup && g.alpha > 0.01 && mouse.x > 0) {
        g.chains.forEach(entry => stepChain(entry.ch, mouse.x + (entry.ox || 0), mouse.y + (entry.oy || 0), mouseVX, mouseVY));
        if (k === "由") {
          const main = g.chains.find(c => c.role === "main");
          g.chains.filter(c => c.role === "extra").forEach(extra => {
            if (!main) return;
            const ax = mouse.x + (extra.ox || 0), ay = mouse.y + (extra.oy || 0);
            ctx.save(); ctx.globalAlpha = g.alpha * 0.5; ctx.strokeStyle = "#5de890"; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.moveTo(mouse.x, mouse.y); ctx.lineTo(ax, ay); ctx.stroke();
            ctx.globalAlpha = g.alpha * 0.8; ctx.fillStyle = "#8fffc0";
            ctx.beginPath(); ctx.arc(ax, ay, 2.5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
          });
        }
        if (k === "結") {
          g.chains.filter(c => c.role === "extra").forEach(extra => {
            const ax = mouse.x + (extra.ox || 0), ay = mouse.y + (extra.oy || 0);
            ctx.save(); ctx.globalAlpha = g.alpha * 0.4; ctx.strokeStyle = "#ff8080"; ctx.lineWidth = 0.8;
            ctx.beginPath(); ctx.moveTo(mouse.x, mouse.y); ctx.lineTo(ax, ay); ctx.stroke(); ctx.restore();
          });
        }
        g.chains.forEach(entry => {
          if (entry.type === "link") drawChainLinks(entry.ch.nodes, entry.ch.nodeCount, entry.scl || 1, g.alpha);
          else drawRibbonChain(entry.ch.nodes, entry.ch.nodeCount, entry.hw, entry.hue, g.alpha);
        });
      }
    }

    mouseVX *= 0.78; mouseVY *= 0.78;
    spawnTrail(); spawnClickBurst();
    particles.forEach(p => { p.update(); p.draw(); }); particles = particles.filter(p => !p.dead());
    sparks.forEach(s => { s.update(); s.draw(); }); sparks = sparks.filter(s => !s.dead());
    threads.forEach(t => { t.update(); t.draw(); }); threads = threads.filter(t => !t.dead());
    drawCursor();
    if (running) rafId = requestAnimationFrame(loop);
  }

  function start() { if (running) return; running = true; rafId = requestAnimationFrame(loop); }
  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    ctx.clearRect(0, 0, W(), H());
  }

  function applySettings() {
    settings = readSettings();
    if (settings.enabled) {
      document.documentElement.classList.remove("cursor-off");
      applyMode();
      start();
    } else {
      document.documentElement.classList.add("cursor-off");
      stop();
    }
  }
  window.addEventListener("cursorsettings", applySettings);

  applySettings();
})();
