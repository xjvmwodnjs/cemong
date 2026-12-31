/* 자세 그림을 살아 있는 인형처럼 움직이는 엔진. 그림을 얇은 가로 띠로 나눠 띠마다 폭과 위치를 바꾸므로 말랑하게 눌리고, 기울고, 잎이 따로 흔들린다.
   몸의 반응(눌림·기울기·머리 장식)은 용수철로 계산해 어떤 동작 사이에서도 뚝 끊기지 않는다. 동작은 motion.js, 소품은 effects.js에 있다. */
(function (root) {
  'use strict';
  const { min, max, abs, floor, ceil, round, exp } = Math;
  const CELL = 512; const K = 0.43; const GROUND = 228; const PROP = 128;
  const FLOWER = [null, ['bud', 22], ['budpink', 25], ['flower', 27], ['bloom', 34]];
  const COVERED = new Set(['sleep1', 'sleep2', 'wake']); // 잠옷 모자를 쓴 자세에는 꽃을 얹지 않는다
  const base = (() => { const own = root.document && root.document.currentScript; return own ? own.src.replace(/[^/]*$/, '') : ''; })();
  const clampStage = (n) => max(0, min(4, floor(Number(n) || 0)));
  const limit = (v, lo, hi) => min(hi, max(lo, v));

  /* 그림을 화면 크기에 맞게 한 번만 줄여 들고 있는다. 원본은 바로 놓아 메모리를 아낀다.
     캔버스에 담아 두면 안 된다. 캔버스는 그래픽 장치에 있어서 절전 복귀나 드라이버 재시작 뒤에 빈 그림이 되고, 캐릭터가 통째로 사라진다. ImageBitmap은 메모리에 남는다. */
  function createShelf(onReady) {
    const items = new Map(); let size = 0;
    function get(key, want) {
      const old = items.get(key);
      if (old) return old.image;
      const item = { image: null }; items.set(key, item);
      const image = new root.Image(); const mine = size;
      image.src = `${base}${key}.webp`;
      const px = want || size;
      image.decode().then(() => root.createImageBitmap(image, { resizeWidth: px, resizeHeight: px, resizeQuality: 'high' })).then((bitmap) => {
        if (items.get(key) !== item || mine !== size) { bitmap.close(); return; }
        item.image = bitmap; onReady(key);
      }).catch(() => { item.failed = true; onReady(key); });
      return null;
    }
    return {
      get, failed: (key) => Boolean(items.get(key) && items.get(key).failed),
      resize(next) { if (next !== size) { size = next; items.clear(); } }, clear: () => items.clear(), count: () => items.size
    };
  }

  /* 띠 그리기. at: 자리표, m: {x, y, sx, sy, lean, sway, perk, belly, hang} (256칸 단위), u: 1칸의 픽셀 수.
     돌려주는 place(x, y)는 그림 속 한 점이 화면 어디에 왔는지 알려 준다(꽃을 얹을 때 쓴다). */
  function paint(ctx, image, at, m, u) {
    const [cx, foot, top, , neckY, fix] = at; const unit = K * u * (fix || 1); const g = image.width / CELL;
    const full = foot - top; const neck = foot - neckY; const tuft = max(1, neckY - top);
    const tall = (h) => (h <= neck ? h * m.sy : neck * m.sy + (h - neck) * m.sy * m.perk) * unit;
    const footY = m.hang ? (GROUND - 34 - full * K) * u + tall(full) : (GROUND - m.y) * u;
    const inverse = (d) => { const h = (footY - d) / unit; const line = neck * m.sy; return h <= line ? h / m.sy : neck + (h - line) / (m.sy * m.perk); };
    const shift = (h) => { const v = h / full; return (m.x + m.lean * (m.hang ? v - 1 : v) + (h > neck ? m.sway * ((h - neck) / tuft) ** 2 : 0)) * u; };
    const wide = (h) => unit * m.sx * (1 + m.belly * exp(-((((h / full) - 0.24) / 0.24) ** 2)));
    const from = max(0, floor(footY - tall(full + 5))); const to = min(ctx.canvas.height, ceil(footY + 5 * unit)); const step = max(2, round(u * 1.6));
    for (let d = from; d < to; d += step) {
      const b = min(step, to - d); const y0 = (foot - inverse(d)) * g; const y1 = (foot - inverse(d + b)) * g;
      const s0 = max(0, y0); const s1 = min(image.height, y1); if (s1 <= s0) continue;
      const h = inverse(d + b / 2); const w = wide(h);
      ctx.drawImage(image, 0, s0, image.width, s1 - s0, 128 * u + shift(h) - cx * w, d, CELL * w, b);
    }
    return (x, y) => { const h = foot - y; return [128 * u + shift(h) + (x - cx) * wide(h), footY - tall(h)]; };
  }

  function drawShadow(ctx, m, u, span) {
    const lift = m.hang ? 40 : max(0, m.y); const rx = max(18, span * m.sx * (1 + m.belly) - lift * 0.8); const alpha = 0.26 * max(0.2, 1 - lift / 70);
    ctx.save(); ctx.translate((128 + m.x) * u, (GROUND + 1) * u); ctx.scale(rx * u, 7.5 * u);
    const tone = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    tone.addColorStop(0, `rgba(38,52,60,${alpha})`); tone.addColorStop(0.55, `rgba(38,52,60,${alpha * 0.5})`); tone.addColorStop(1, 'rgba(38,52,60,0)');
    ctx.fillStyle = tone; ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }

  class Mascot {
    constructor(canvas, { state = 'idle', shadow = true, stage = 0, character = 'sprout', dress = '', onChange = () => {}, random } = {}) {
      this.motion = root.CEmong; this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.shadow = shadow; this.stage = clampStage(stage); this.dress = dress; this.onChange = onChange;
      this.shelf = createShelf(() => { if (this.paused) this.renderStill(); }); this.random = random;
      this.character = root.CEmongPoses[character] ? character : 'sprout';
      this.now = root.performance.now(); this.start = this.now; this.last = 0; this.raf = 0; this.paused = false; this.destroyed = false;
      this.body = { q: 0, qv: 0, lean: 0, leanv: 0, sway: 0, swayv: 0, perk: 1, perkv: 0 }; this.lastY = 0; this.lastX = 0;
      this.look = null; this.eye = { x: 0, y: 0 }; this.pressed = false; this.pull = 0; this.petX = null;
      this.pose = ''; this.from = null; this.next = null; this.shot = -1; this.habit = this.motion.createHabits(random);
      this.restored = () => { if (this.paused && !this.destroyed) this.renderStill(); }; // 멈춰 있을 때는 다음 장면이 없으니 직접 다시 그린다
      if (canvas.addEventListener) canvas.addEventListener('contextrestored', this.restored);
      this.tick = this.tick.bind(this); this.setState(state, true); this.raf = root.requestAnimationFrame(this.tick);
    }
    get act() { return this.motion.ACTS[this.state]; }
    sheet() { return root.CEmongPoses[this.character]; }
    // 준비된 그림을 준다. 없는 자세나 못 읽은 그림은 기본 자세로 대신한다.
    image(pose) {
      const name = this.sheet()[pose] ? pose : 'idle'; const key = `${this.character}/${name}`; const image = this.shelf.get(key);
      return image || (this.shelf.failed(key) && name !== 'idle' ? this.image('idle') : null);
    }
    fit() { this.unit = min(this.canvas.width, this.canvas.height) / 256; this.shelf.resize(max(32, min(CELL, ceil(CELL * K * this.unit * 1.1)))); }

    setState(state, quiet) {
      if (!this.motion.states[state]) throw new Error(`Unknown CEmong state: ${state}`);
      this.state = state; this.start = this.now = root.performance.now(); this.shot = -1; this.habit = this.motion.createHabits(this.random); this.fit();
      this.motion.posesOf(state).forEach((pose) => this.image(pose));
      if (!quiet) this.onChange(state, this.motion.states[state]);
      if (this.paused) this.renderStill();
    }
    setStage(stage) { const next = clampStage(stage); if (next === this.stage) return; this.stage = next; if (this.paused) this.renderStill(); else this.kick(2.6); }
    setDress(name) { this.dress = name || ''; if (this.paused) this.renderStill(); }
    setCharacter(id) {
      if (!root.CEmongPoses[id] || id === this.character) return;
      this.character = id; this.shelf.clear(); this.pose = ''; this.from = null; this.next = null; this.shot = -1;
      this.motion.posesOf(this.state).forEach((pose) => this.image(pose)); this.kick(3);
      if (this.paused) this.renderStill();
    }
    setLook(point) { this.look = point ? { x: limit(point.x, -1, 1), y: limit(point.y, -1, 1) } : null; }
    // 손길: 꾹 누르기, 위로 당기기(0~1), 끌려가며 흔들리기, 쓰다듬는 손 위치(-1~1)
    press(on) { if (this.pressed && !on) this.body.qv += 3.4; this.pressed = Boolean(on); }
    tug(amount) { if (this.pull > 0.3 && !amount) this.body.qv -= 2.2; this.pull = limit(Number(amount) || 0, 0, 1); }
    nudge(vx, vy = 0) { this.body.leanv += limit(vx, -60, 60) * 2.2; this.body.swayv -= limit(vx, -60, 60) * 1.6; this.body.qv += limit(vy, -40, 40) * 0.02; }
    petAt(x) { this.petX = x === null ? null : limit(x, -1, 1); }
    kick(power) { this.body.qv += power; }

    // 자세 바꾸기. pop은 납작해지는 동안 기다렸다가 가장 눌린 순간에 그림을 바꾼다.
    turn(pose, how) {
      if (pose === this.pose || (this.next && this.next.pose === pose)) return;
      if (!this.image(pose)) return; // 아직 못 읽었으면 지금 자세로 기다린다
      if (!this.pose || how === 'cut') this.swap(pose);
      else if (how === 'fade') { this.from = { pose: this.pose, at: this.now }; this.swap(pose); }
      else if (how === 'pop') { this.next = { pose, at: this.now + 75 }; this.body.qv -= 3.6; }
      else { this.swap(pose); this.body.q = min(this.body.q, -0.05); this.body.qv += 1.3; }
    }
    swap(pose) { this.pose = pose; this.next = null; }

    // 용수철 한 걸음. 머리 장식은 몸이 움직인 반대쪽으로 늦게 따라와서 저절로 살랑거린다.
    step(dt, f) {
      const b = this.body; const yv = (f.y - this.lastY) / dt; const xv = (f.dx - this.lastX) / dt; this.lastY = f.y; this.lastX = f.dx;
      const eye = this.look || { x: 0, y: 0 }; const ease = 1 - exp(-dt * 7); this.eye.x += (eye.x - this.eye.x) * ease; this.eye.y += (eye.y - this.eye.y) * ease;
      const squash = this.pressed ? -0.2 : this.pull * 0.2;
      const lean = f.lean + (this.petX === null ? this.eye.x * 3.2 : this.petX * 7);
      const n = max(1, ceil(dt / 0.008)); const h = dt / n;
      for (let i = 0; i < n; i += 1) {
        b.qv += ((squash - b.q) * 460 - b.qv * 17) * h; b.q += b.qv * h;
        b.leanv += ((lean - b.lean) * 170 - b.leanv * 19) * h; b.lean += b.leanv * h;
        const sway = f.sway - limit(b.leanv * 0.11 + xv * 0.06, -9, 9); b.swayv += ((sway - b.sway) * 150 - b.swayv * 8) * h; b.sway += b.swayv * h;
        const perk = 1 - limit(yv * 0.0011, -0.24, 0.2) - b.qv * 0.02; b.perkv += ((perk - b.perk) * 260 - b.perkv * 13) * h; b.perk += b.perkv * h;
      }
      b.q = limit(b.q, -0.42, 0.34); b.perk = limit(b.perk, 0.6, 1.5); b.sway = limit(b.sway, -16, 16); b.lean = limit(b.lean, -26, 26);
    }
    calm() { const b = this.body; return !this.next && !this.from && abs(b.qv) < 0.12 && abs(b.leanv) < 6 && abs(b.swayv) < 8; }

    render(time) {
      const dt = limit((time - this.now) / 1000, 0.001, 0.05); this.now = time; const t = time - this.start; const act = this.act;
      const f = this.motion.frame(this.state, t);
      if (this.state === 'idle') { const h = this.habit(t, this.look); f.pose = h.pose; if (h.kick) this.body.swayv += h.kick * 95; }
      if (f.pose !== this.pose) {
        const first = f.shot !== this.shot && this.shot < 0; const quick = /blink$/.test(f.pose) || /blink$/.test(this.pose);
        const how = quick ? 'cut' : this.state === 'idle' ? 'soft' : first ? act.swap || 'pop' : act.between || (act.swap === 'cut' ? 'cut' : 'soft');
        this.turn(f.pose, how); if (this.pose === f.pose || this.next) this.shot = f.shot;
      }
      if (this.next && time >= this.next.at) { this.swap(this.next.pose); this.body.q = -0.17; this.body.qv = 2.7; }
      this.step(dt, f); this.compose(f, t);
    }
    // 절전·움직임 줄이기에서는 상태를 대표하는 자세 한 장만 그린다.
    renderStill() {
      this.fit(); this.next = null; this.from = null; const pose = this.act.still;
      if (this.image(pose)) this.pose = pose;
      Object.assign(this.body, { q: 0, qv: 0, lean: 0, leanv: 0, sway: 0, swayv: 0, perk: 1, perkv: 0 });
      this.compose({ ...this.motion.frame('idle', 0), pose }, 700);
    }
    compose(f, t) {
      const { ctx, canvas, body: b } = this; if (!this.unit) this.fit(); const u = this.unit;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
      const image = this.pose && this.image(this.pose); if (!image) return;
      const spread = 1 - b.q * 0.62;
      const m = { x: f.dx, y: max(0, f.y), sx: f.sx * spread, sy: f.sy * (1 + b.q), lean: b.lean, sway: b.sway, perk: b.perk, belly: max(0, -b.q) * 0.42, hang: Boolean(this.act.hang) && !this.paused };
      if (this.shadow) drawShadow(ctx, m, u, 62);
      ctx.imageSmoothingEnabled = true; const sheet = this.sheet();
      if (this.from) {
        const k = (this.now - this.from.at) / 420; const old = k < 1 && this.image(this.from.pose);
        if (old) { ctx.globalAlpha = min(1, 2 - 2 * k); paint(ctx, old, sheet[this.from.pose], m, u); ctx.globalAlpha = min(1, 2 * k); } else this.from = null;
      }
      const at = sheet[this.pose] || sheet.idle; const place = paint(ctx, image, at, m, u); ctx.globalAlpha = 1;
      const prop = (name) => this.shelf.get(`props/${name}`, PROP);
      this.decorate(at, place, m, prop);
      ctx.setTransform(u, 0, 0, u, 0, 0); root.CEmongEffects.draw(ctx, this.act.fx, t, prop); ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    // 머리 위 장식: 자란 꽃과 계절 모자. 밑동에 붙어 장식과 같이 흔들린다.
    decorate(at, place, m, prop) {
      if (COVERED.has(this.pose)) return;
      const { ctx, unit: u } = this; const seat = root.CEmongCast && root.CEmongCast.seatOf(this.character, this.pose); const [nx, ny, tilt] = seat || [at[3], at[4], 0]; const [x, y] = place(nx, ny); const turn = limit((m.lean * 0.5 + m.sway) * 0.02, -0.5, 0.5);
      const stick = (name, size, dx, dy, lean = 0) => {
        const image = prop(name); if (!image) return; const span = (size / 0.62) * u;
        ctx.save(); ctx.translate(x, y); ctx.rotate(tilt); ctx.translate(dx * u, dy * u); ctx.rotate(turn + lean); ctx.scale(1, m.sy); ctx.drawImage(image, -span / 2, -span / 2, span, span); ctx.restore();
      };
      const tall = this.character === 'sprout' ? 13 : 4; // 새싹은 두 잎 사이 줄기 위에, 다른 친구는 정수리에 얹는다
      const hat = this.dress ? (root.CEmongCast ? root.CEmongCast.placeOf(this.dress, this.character) : [50, 30, 8, 0.32]) : null;
      const aside = hat && hat[1] < 20; // 모자를 한가운데 쓰면 꽃은 귀 옆에 꽂는다
      if (this.stage) stick(FLOWER[this.stage][0], FLOWER[this.stage][1], aside ? -36 : 0, aside ? 13 : -tall, aside ? -0.4 : 0);
      if (hat) stick(this.dress, ...hat);
    }

    tick(time) {
      this.raf = 0; if (this.paused || this.destroyed) return;
      const gap = !this.calm() || this.act.fast ? 15 : 1000 / (this.act.fps || (this.state === 'idle' ? 30 : 45));
      if (time - this.last >= gap - 2) { this.last = time; this.render(time); }
      this.raf = root.requestAnimationFrame(this.tick);
    }
    setPaused(value) {
      const next = Boolean(value); if (this.paused === next) return; this.paused = next;
      if (next) { if (this.raf) root.cancelAnimationFrame(this.raf); this.raf = 0; } else if (!this.destroyed) { this.now = root.performance.now(); this.start = this.now; this.shot = -1; this.raf = root.requestAnimationFrame(this.tick); }
    }
    resized() { this.fit(); if (this.paused) this.renderStill(); }
    destroy() { this.destroyed = true; if (this.canvas.removeEventListener) this.canvas.removeEventListener('contextrestored', this.restored); if (this.raf) root.cancelAnimationFrame(this.raf); this.raf = 0; this.shelf.clear(); }
  }
  root.CEmong.Mascot = Mascot;
  root.CEmong.K = K;
})(typeof window !== 'undefined' ? window : globalThis);
