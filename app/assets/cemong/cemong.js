/* CE몽 v2 — 말랑한 찹쌀떡 새싹. 원본(app/assets/character)과 같은 API(CEmong.states / draw / Mascot)라서 바꿔 끼울 수 있다.
   외부 파일, 글꼴, 네트워크가 필요 없다. 좌표는 256x256 기준이고 땅은 y=222 이다. */
(function (root) {
  'use strict';
  const states = {
    idle: { label: '대기', duration: 10800, message: '헤헤, 뭐 도와줄까?' },
    greet: { label: '인사', duration: 2400, message: '왔어?! 오늘도 같이 해보자!' },
    listen: { label: '듣는 중', duration: 2400, message: '응응, 듣고 있어!' },
    think: { label: '생각 중', duration: 3200, message: '으음... 잠깐만 생각해 볼게!' },
    work: { label: '작업 중', duration: 2400, message: '나 열심히 하는 중이야!' },
    guide: { label: '화면 안내', duration: 2400, message: '여기야! 이쪽을 봐봐.' },
    success: { label: '완료', duration: 2200, message: '짜잔! 다 해냈다!' },
    error: { label: '막힘', duration: 3000, message: '앗, 여기서 막혔어. 다시 해볼까?' },
    sleep: { label: '휴식', duration: 4200, message: '쿨쿨... 잠깐 쉬는 중' },
    hungry: { label: '아~', duration: 1200, message: '냠! 여기 놓으면 내가 읽어볼게' },
    munch: { label: '냠냠', duration: 1200, message: '냠냠... 잘 먹었어!' },
    held: { label: '대롱대롱', duration: 1600, message: '어어, 어디 가?' },
    pat: { label: '쓰담쓰담', duration: 2600, message: '헤헤, 기분 좋다!' },
    cheer: { label: '축하', duration: 3000, message: '우와, 진짜 잘했어!' },
    focus: { label: '집중 중', duration: 6000, message: '조용히 집중하는 중!' },
    yawn: { label: '하품', duration: 3400, message: '하아암... 잠깐 기지개 켤까?' },
    stretch: { label: '기지개', duration: 3200, message: '으쌰~ 쭈욱!' },
    hum: { label: '콧노래', duration: 4200, message: '흥흥~ 오늘도 좋은 하루' }
  };
  const stageLabels = ['새싹', '튼튼 새싹', '꽃봉오리', '꽃', '활짝 핀 꽃'];
  const C = {
    body: '#c0f0de', bodyLow: '#a3e3cd', line: '#5fae96', leaf: '#a4dd8c', leafLow: '#7fc877', leafLine: '#5c9f5e',
    ink: '#33433f', blush: '#ffafb8', mouth: '#c8606c', tongue: '#ff9fa8', cream: '#fffaf0', orange: '#ffb867',
    orangeLow: '#e2914a', gold: '#ffd166', sky: '#8ecdf0', heart: '#ff8da1', petal: '#fff4f7', petalPink: '#ffbfd0',
    petalLine: '#cf7489', berry: '#ff7b61', berryLine: '#bd4c3b'
  };
  const TAU = Math.PI * 2;
  const TRANS_MS = 180;
  const { sin, cos, abs, max, min, pow } = Math;
  const bump = (p, a, b) => (p > a && p < b ? sin(((p - a) / (b - a)) * Math.PI) : 0);
  const lerp = (a, b, k) => a + (b - a) * k;
  const clampStage = (n) => max(0, min(4, Math.floor(Number(n) || 0)));

  // 상태마다 자세 값만 정하고, 그리는 일은 아래에서 한 번에 한다.
  function pose(state, p, t, idleMotion) {
    const o = { y: 0, sx: 1, sy: 1, rot: 0, leafL: 0, leafR: 0, eyes: 'open', mouth: 'cat', lookX: 0, lookY: 0, armL: [47, 187], armR: [209, 187], feet: 0, blush: 1, eyeSize: 1, puff: 0, yawnAmt: 0 };
    const breathe = sin(t);
    o.sy = 1 + 0.014 * breathe; o.sx = 1 - 0.01 * breathe; o.leafL = 0.05 * breathe; o.leafR = -0.05 * breathe;
    if (state === 'idle') {
      const b = sin(t * 3);
      o.sy = 1 + 0.018 * b; o.sx = 1 - 0.013 * b;
      o.leafL = 0.06 * sin(t * 3 - 0.6) - 0.3 * bump(p, 0.62, 0.66) - 0.22 * bump(p, 0.67, 0.71);
      o.leafR = -0.06 * sin(t * 3 - 0.6);
      if (idleMotion) {
        o.lookX = idleMotion.lookX || 0; o.lookY = idleMotion.lookY || 0;
        if (idleMotion.blink) o.eyes = 'closed';
      } else {
        o.lookX = -1 * bump(p, 0.2, 0.42) + bump(p, 0.42, 0.6);
        if ([0.1, 0.43, 0.8, 0.835].some((at) => p > at && p < at + 0.014)) o.eyes = 'closed';
      }
      o.rot = 0.035 * o.lookX;
    } else if (state === 'greet') {
      const hop = pow(abs(sin(t)), 1.4);
      o.y = -9 * hop; o.sy = 0.97 + 0.07 * hop; o.sx = 1.03 - 0.06 * hop; o.rot = 0.05 * sin(t);
      o.armR = [217 + 6 * sin(t * 3), 139 - 3 * cos(t * 3)]; o.mouth = 'smile'; o.leafL = 0.2 * sin(t * 2); o.leafR = 0.2 * sin(t * 2);
      if (p > 0.5) o.eyes = 'happy';
    } else if (state === 'listen') {
      o.rot = 0.07 + 0.02 * sin(t); o.leafR = 0.18 + 0.09 * sin(t * 2); o.leafL = 0.12; o.mouth = 'o'; o.eyeSize = 1.12; o.lookX = 0.5; o.armR = [212, 146];
      if (p > 0.9 && p < 0.95) o.eyes = 'closed';
    } else if (state === 'think') {
      o.rot = -0.055 + 0.025 * sin(t); o.lookX = 0.7; o.lookY = -1; o.mouth = 'flat'; o.armR = [158, 183 + 1.5 * sin(t * 2)]; o.leafL = 0.12 * sin(t); o.leafR = 0.12 * sin(t);
    } else if (state === 'work') {
      o.y = 1.2 * sin(t * 4); o.lookY = 0.9; o.lookX = 0.5 * sin(t); o.mouth = 'flat'; o.armL = [89, 197 + 3.5 * sin(t * 6)]; o.armR = [167, 197 - 3.5 * sin(t * 6)]; o.leafL = 0.07 * sin(t * 4); o.leafR = -0.07 * sin(t * 4);
      if (p > 0.9 && p < 0.95) o.eyes = 'closed';
    } else if (state === 'guide') {
      o.rot = 0.045 + 0.015 * sin(t); o.lookX = 1; o.mouth = 'smile'; o.armR = [219 + 2 * sin(t * 2), 154]; o.leafR = 0.16;
    } else if (state === 'success') {
      const j = max(0, sin(t)); const land = bump(p, 0.5, 0.68);
      o.y = -28 * pow(j, 0.9); o.sy = 1 + 0.09 * j - 0.13 * land; o.sx = 1 - 0.07 * j + 0.11 * land; o.eyes = 'happy'; o.mouth = 'big'; o.feet = j;
      const up = 134 + 34 * (1 - max(j, 0.25)); o.armL = [37, up]; o.armR = [219, up]; o.leafL = -0.25 * j + 0.3 * land; o.leafR = 0.25 * j - 0.3 * land;
    } else if (state === 'error') {
      o.rot = 0.02 * sin(t * 3); o.sy = 0.965 + 0.01 * sin(t); o.sx = 1.02; o.eyes = 'teary'; o.mouth = 'wobble'; o.leafL = -0.75; o.leafR = 0.75; o.armL = [97, 188]; o.armR = [159, 188]; o.lookY = 0.3;
    } else if (state === 'sleep') {
      o.sy = 0.8 + 0.035 * sin(t); o.sx = 1.13 - 0.02 * sin(t); o.eyes = 'sleep'; o.mouth = 'tiny'; o.leafL = -0.62 + 0.05 * sin(t); o.leafR = 0.62 - 0.05 * sin(t); o.armL = [50, 205]; o.armR = [206, 205];
    } else if (state === 'hungry') {
      o.sy = 1.05 + 0.03 * sin(t * 2); o.sx = 0.97; o.mouth = 'feed'; o.eyes = 'sparkle'; o.lookY = -0.7; o.armL = [40, 150 + 5 * sin(t * 2)]; o.armR = [216, 150 + 5 * sin(t * 2)]; o.leafL = 0.15 * sin(t * 2); o.leafR = -0.15 * sin(t * 2);
    } else if (state === 'munch') {
      const m = sin(t * 3); o.sy = 1 - 0.03 * abs(m); o.sx = 1 + 0.035 * abs(m); o.eyes = 'happy'; o.mouth = 'munch'; o.puff = m; o.armL = [99, 184 + 2 * m]; o.armR = [157, 184 - 2 * m]; o.leafL = 0.1 * m; o.leafR = 0.1 * m;
    } else if (state === 'held') {
      o.y = -8; o.sy = 1.1; o.sx = 0.92; o.rot = 0.09 * sin(t); o.eyes = 'open'; o.eyeSize = 1.1; o.mouth = 'o'; o.armL = [40, 143]; o.armR = [216, 143]; o.feet = 1; o.leafL = 0.3 + 0.1 * sin(t); o.leafR = -0.3 + 0.1 * sin(t);
    } else if (state === 'pat') {
      const press = bump(p, 0.06, 0.44) + bump(p, 0.48, 0.84);
      const pop = bump(p, 0.36, 0.52) + bump(p, 0.78, 0.98);
      o.sy = 1 - 0.075 * press + 0.045 * pop; o.sx = 1 + 0.065 * press - 0.035 * pop; o.rot = 0.045 * sin(t * 2);
      o.eyes = 'happy'; o.mouth = press > 0.35 ? 'smile' : 'cat'; o.blush = 1.45;
      o.armL = [92, 190 + 3 * press]; o.armR = [164, 190 + 3 * press];
      o.leafL = -0.22 * press + 0.12 * sin(t * 2); o.leafR = 0.22 * press + 0.12 * sin(t * 2);
    } else if (state === 'cheer') {
      const hop = max(bump(p, 0.06, 0.44), bump(p, 0.5, 0.88));
      const land = bump(p, 0.42, 0.52) + bump(p, 0.86, 0.98);
      o.y = -20 * hop; o.sy = 1 + 0.07 * hop - 0.09 * land; o.sx = 1 - 0.05 * hop + 0.07 * land; o.rot = 0.06 * sin(t * 2);
      o.eyes = 'happy'; o.mouth = 'big'; o.blush = 1.2; o.feet = hop;
      const up = 136 + 24 * (1 - hop); o.armL = [38, up]; o.armR = [218, up];
      o.leafL = -0.18 * hop + 0.16 * sin(t * 2); o.leafR = 0.18 * hop - 0.16 * sin(t * 2);
    } else if (state === 'focus') {
      // 일할 때 거슬리지 않게 숨쉬기와 시선만 아주 작게 움직인다.
      o.sy = 1 + 0.008 * breathe; o.sx = 1 - 0.006 * breathe; o.rot = 0.012 * sin(t * 0.5);
      o.lookX = -0.35 + 0.7 * (0.5 - 0.5 * cos(t)); o.lookY = 0.85; o.mouth = 'flat';
      o.armL = [92, 196]; o.armR = [164, 196]; o.leafL = 0.03 * breathe; o.leafR = -0.03 * breathe;
      if (p > 0.86 && p < 0.885) o.eyes = 'closed';
    } else if (state === 'yawn') {
      const peak = pow(bump(p, 0.14, 0.78), 0.8);
      const settle = bump(p, 0.78, 0.96);
      o.sy = 1 + 0.055 * peak - 0.03 * settle; o.sx = 1 - 0.035 * peak + 0.025 * settle; o.rot = -0.04 * peak;
      o.eyes = peak > 0.18 ? 'yawn' : 'closed'; o.mouth = 'yawn'; o.yawnAmt = peak;
      o.armL = [92, 191 - 6 * peak]; o.armR = [164, 191 - 6 * peak]; o.leafL = -0.24 * peak; o.leafR = 0.24 * peak;
    } else if (state === 'stretch') {
      const gather = bump(p, 0, 0.16); const st = bump(p, 0.14, 0.82); const relax = bump(p, 0.8, 0.98);
      o.y = -5 * st; o.sy = 1 - 0.05 * gather + 0.13 * st - 0.04 * relax; o.sx = 1 + 0.045 * gather - 0.09 * st + 0.035 * relax;
      o.rot = 0.055 * sin(t * 3) * st; o.eyes = st > 0.2 ? 'happy' : 'open'; o.mouth = st > 0.25 ? 'o' : 'cat';
      o.armL = [44 - 6 * st, 186 - 62 * st]; o.armR = [212 + 6 * st, 186 - 62 * st]; o.leafL = 0.24 * st; o.leafR = -0.24 * st;
    } else if (state === 'hum') {
      const sw = sin(t * 2); const bob = abs(cos(t * 2));
      o.rot = 0.085 * sw; o.y = -4.5 * bob; o.sy = 1 + 0.024 * bob; o.sx = 1 - 0.018 * bob;
      o.eyes = 'happy'; o.mouth = 'cat'; o.blush = 1.15;
      o.armL = [48 + 4 * sw, 178 - 10 * max(0, sw)]; o.armR = [208 + 4 * sw, 178 - 10 * max(0, -sw)];
      o.leafL = 0.18 * sw; o.leafR = 0.18 * sw;
    }
    return o;
  }

  // 상태 전환 시 자세가 뚝 끊기지 않도록 숫자 값을 보간한다.
  function blendPose(a, b, raw) {
    if (!a || raw >= 1) return b;
    const u = max(0, min(1, raw));
    const k = u * u * (3 - 2 * u);
    return {
      y: lerp(a.y, b.y, k), sx: lerp(a.sx, b.sx, k), sy: lerp(a.sy, b.sy, k), rot: lerp(a.rot, b.rot, k),
      leafL: lerp(a.leafL, b.leafL, k), leafR: lerp(a.leafR, b.leafR, k),
      lookX: lerp(a.lookX, b.lookX, k), lookY: lerp(a.lookY, b.lookY, k),
      armL: [lerp(a.armL[0], b.armL[0], k), lerp(a.armL[1], b.armL[1], k)],
      armR: [lerp(a.armR[0], b.armR[0], k), lerp(a.armR[1], b.armR[1], k)],
      feet: lerp(a.feet, b.feet, k), blush: lerp(a.blush, b.blush, k), eyeSize: lerp(a.eyeSize, b.eyeSize, k),
      puff: lerp(a.puff || 0, b.puff || 0, k), yawnAmt: lerp(a.yawnAmt || 0, b.yawnAmt || 0, k),
      eyes: k < 0.38 ? a.eyes : b.eyes, mouth: k < 0.38 ? a.mouth : b.mouth
    };
  }

  function draw(canvas, state = 'idle', elapsed = 0, opts = {}) {
    const { shadow = true, look = null, sinceChange = Infinity, stage = 0, fromPose = null, blend = 1, idleMotion = null } = opts;
    const ctx = canvas.getContext('2d');
    const extras = root.CEmongExtras || null;
    const name = states[state] ? state : 'idle';
    const d = states[name].duration;
    const p = (((elapsed % d) + d) % d) / d;
    const t = p * TAU;
    let o = pose(name, p, t, idleMotion);
    if (look && ['idle', 'greet', 'listen'].includes(name)) { o.lookX = look.x; o.lookY = look.y; o.rot += 0.03 * look.x; }
    if (fromPose && blend < 1) o = blendPose(fromPose, o, blend);
    if (sinceChange < 380 && name !== 'focus' && name !== 'sleep') {
      const k = 1 - sinceChange / 380; const w = sin(sinceChange / 40) * 0.07 * k; o.sy *= 1 + w; o.sx *= 1 - w * 0.8;
    }

    const fill = (fn, color) => { ctx.beginPath(); fn(ctx); ctx.fillStyle = color; ctx.fill(); };
    const line = (fn, color, w) => { ctx.beginPath(); fn(ctx); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); };
    const oval = (x, y, rx, ry, color, r = 0) => fill((c) => c.ellipse(x, y, rx, ry, r, 0, TAU), color);
    const st = clampStage(stage);

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = min(canvas.width, canvas.height) / 256;
    ctx.translate(canvas.width / 2, canvas.height / 2); ctx.scale(s, s); ctx.translate(-128, -128);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (shadow) { const lift = max(0, -o.y); oval(128, 225, max(30, 62 * o.sx - lift * 0.7), 6, 'rgba(60,100,88,0.14)'); }

    ctx.save();
    ctx.translate(128, 220 + o.y); ctx.rotate(o.rot); ctx.scale(o.sx, o.sy); ctx.translate(-128, -220);

    for (const [x, dir] of [[103, 1], [153, -1]]) {
      const fy = 215 + 5 * o.feet;
      oval(x, fy, 16, 10, C.line, dir * 0.12 * o.feet); oval(x, fy, 13, 7, C.bodyLow, dir * 0.12 * o.feet);
    }
    drawSprout(o, st);
    const inFront = ([x]) => x > 74 && x < 182;
    if (name === 'guide' && extras) extras.drawProp(ctx, C, 'guide', o, t);
    for (const [x, hand] of [[70, o.armL], [186, o.armR]]) if (!inFront(hand)) stub(x, 172, ...hand);
    const bodyPath = (c) => {
      c.moveTo(128, 88); c.bezierCurveTo(176, 88, 207, 124, 207, 168); c.bezierCurveTo(207, 203, 178, 218, 128, 218);
      c.bezierCurveTo(78, 218, 49, 203, 49, 168); c.bezierCurveTo(49, 124, 80, 88, 128, 88); c.closePath();
    };
    fill(bodyPath, C.body);
    ctx.save(); ctx.beginPath(); bodyPath(ctx); ctx.clip();
    fill((c) => { c.rect(40, 80, 180, 145); c.ellipse(120, 138, 98, 74, -0.1, 0, TAU, true); }, C.bodyLow);
    oval(86, 114, 13, 5.5, 'rgba(255,255,255,.55)', -0.62);
    if (name === 'focus' && extras) extras.drawHeadbandStrip(ctx, C);
    ctx.restore();
    line(bodyPath, C.line, 3.4);
    if (name === 'focus' && extras) extras.drawHeadbandKnot(ctx, C);

    if (name !== 'work' && name !== 'focus') badge(128, 199);
    drawFace(o);
    if ((name === 'work' || name === 'focus') && extras) extras.drawProp(ctx, C, name, o, t);
    for (const hand of [o.armL, o.armR]) if (inFront(hand)) paw(...hand);
    ctx.restore();
    if (extras) extras.drawEffects(ctx, C, name, p, t);
    ctx.restore();
    return o;

    function drawSprout({ leafL, leafR }, level) {
      line((c) => { c.moveTo(128, 94); c.quadraticCurveTo(126, 80, 128, 72); }, C.leafLine, 8);
      line((c) => { c.moveTo(128, 94); c.quadraticCurveTo(126, 80, 128, 72); }, C.leafLow, 3.5);
      const leaf = (dir, extra, size) => {
        ctx.save(); ctx.translate(128, 75); ctx.rotate(dir * 0.98 + extra); ctx.scale(dir * size, size);
        const shape = (c) => { c.moveTo(0, 3); c.bezierCurveTo(-23, -8, -24, -40, -3, -52); c.bezierCurveTo(20, -44, 23, -12, 0, 3); c.closePath(); };
        fill(shape, C.leaf);
        ctx.save(); ctx.beginPath(); shape(ctx); ctx.clip(); oval(15, -14, 15, 34, C.leafLow, 0.2); ctx.restore();
        line((c) => { c.moveTo(0, -7); c.quadraticCurveTo(-3, -22, -2, -35); }, '#e2f7d4', 2.6);
        line(shape, C.leafLine, 3.2);
        ctx.restore();
      };
      const spread = [0, 0.08, 0.16, 0.2, 0.24][level];
      const szL = [1, 1.07, 1.04, 1.04, 1.08][level];
      const szR = [0.86, 0.94, 0.92, 0.92, 0.96][level];
      leaf(-1, leafL - spread, szL); leaf(1, leafR + spread, szR);
      if (level > 0 && extras) extras.drawGrowth(ctx, C, level, { leafL, leafR });
    }

    function stub(x, y, hx, hy) {
      line((c) => { c.moveTo(x, y); c.lineTo(hx, hy); }, C.line, 25);
      line((c) => { c.moveTo(x, y); c.lineTo(hx, hy); }, C.body, 18.4);
    }
    function paw(x, y) { oval(x, y, 13, 11.4, C.line); oval(x, y, 9.8, 8.2, C.body); oval(x - 2.5, y - 2.5, 3, 2, 'rgba(255,255,255,.6)'); }

    function badge(x, y) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(-0.04);
      fill((c) => c.roundRect(-17, -11, 34, 22, 7), C.orangeLow);
      fill((c) => c.roundRect(-14.6, -8.8, 29.2, 17.6, 5), C.orange);
      line((c) => { c.arc(-5, 0, 4.2, -0.8, 0.8, true); }, '#fffdf6', 2.7);
      line((c) => { c.moveTo(8, -4.2); c.lineTo(3.4, -4.2); c.lineTo(3.4, 4.2); c.lineTo(8, 4.2); c.moveTo(3.4, 0); c.lineTo(7.2, 0); }, '#fffdf6', 2.7);
      ctx.restore();
    }

    function drawFace(f) {
      const ex = f.lookX * 4; const ey = f.lookY * 3.4;
      const puff = f.puff || 0; const bl = f.blush || 1;
      ctx.globalAlpha = min(1, 0.82 * bl);
      oval(80 + ex * 0.5, 166 + ey * 0.4, (13 + 3 * max(0, puff)) * min(1.25, bl), (8 + 2 * max(0, puff)) * min(1.25, bl), C.blush);
      oval(176 + ex * 0.5, 166 + ey * 0.4, (13 + 3 * max(0, -puff)) * min(1.25, bl), (8 + 2 * max(0, -puff)) * min(1.25, bl), C.blush);
      ctx.globalAlpha = 1;
      for (const [x0, side] of [[99, -1], [157, 1]]) {
        const x = x0 + ex; const y = 150 + ey; const z = f.eyeSize;
        if (f.eyes === 'happy') line((c) => { c.moveTo(x - 9, y + 3); c.quadraticCurveTo(x, y - 11, x + 9, y + 3); }, C.ink, 4.2);
        else if (f.eyes === 'closed') line((c) => { c.moveTo(x - 8, y + 1); c.lineTo(x + 8, y + 1); }, C.ink, 4);
        else if (f.eyes === 'sleep') line((c) => { c.moveTo(x - 9, y); c.quadraticCurveTo(x, y + 8, x + 9, y); }, C.ink, 4);
        else if (f.eyes === 'yawn') {
          line((c) => { c.moveTo(x - 8, y + 1); c.quadraticCurveTo(x, y - 6, x + 8, y + 1); }, C.ink, 4);
          oval(x + side * 12, y + 5.5, 4.4, 3.3, '#5da6cf', side * 0.4);
          oval(x + side * 12, y + 5.5, 3.2, 2.3, '#bfe8ff', side * 0.4);
          oval(x + side * 11.2, y + 4.7, 1.1, 0.9, '#fff');
        } else {
          const big = f.eyes === 'teary' || f.eyes === 'sparkle' ? 1.22 : 1;
          oval(x, y, 9 * z * big, 11.2 * z * big, C.ink);
          oval(x - 2.6, y - 3.8, 3.6 * big, 4.1 * big, '#fff');
          oval(x + 3, y + 3.8, 1.7 * big, 1.9 * big, 'rgba(255,255,255,.85)');
          if (f.eyes === 'teary') oval(x, y + 9.5 + 0.8 * sin(t * 4), 7.5, 3.6, '#bfe6fa');
        }
      }
      if (f.eyes === 'teary') for (const [a, b, h] of [[90, 105, -1], [151, 166, 1]]) line((c) => { c.moveTo(a, 132 - 3 * h); c.lineTo(b, 132 + 3 * h); }, C.ink, 3);
      drawMouth(f.mouth, 128 + ex, 164 + ey, puff, f.yawnAmt || 0);
    }

    function drawMouth(kind, x, y, puff, yawnAmt) {
      if (kind === 'cat') line((c) => { c.moveTo(x - 9, y - 1); c.quadraticCurveTo(x - 5, y + 6, x, y - 0.5); c.quadraticCurveTo(x + 5, y + 6, x + 9, y - 1); }, C.ink, 3);
      else if (kind === 'smile' || kind === 'big' || kind === 'feed') {
        const [w, h] = { smile: [10, 13], big: [13, 18], feed: [17, 24 + 3 * sin(t * 2)] }[kind];
        const shape = (c) => { c.moveTo(x - w, y - 3); c.quadraticCurveTo(x, y - (kind === 'feed' ? 13 : 0), x + w, y - 3); c.bezierCurveTo(x + w, y + h * 0.75, x + w * 0.5, y + h, x, y + h); c.bezierCurveTo(x - w * 0.5, y + h, x - w, y + h * 0.75, x - w, y - 3); c.closePath(); };
        fill(shape, C.mouth);
        ctx.save(); ctx.beginPath(); shape(ctx); ctx.clip(); oval(x, y + h, w * 0.75, h * 0.42, C.tongue); ctx.restore();
        line(shape, C.ink, 2.8);
      } else if (kind === 'yawn') {
        const rx = 4.5 + 8.5 * yawnAmt; const ry = 3.5 + 11.5 * yawnAmt;
        const shape = (c) => c.ellipse(x, y + 4 * yawnAmt, rx, ry, 0, 0, TAU);
        fill(shape, C.mouth);
        ctx.save(); ctx.beginPath(); shape(ctx); ctx.clip(); oval(x, y + 4 * yawnAmt + ry * 0.7, rx * 0.75, ry * 0.45, C.tongue); ctx.restore();
        line(shape, C.ink, 2.8);
      } else if (kind === 'o') { oval(x, y + 2, 5, 5.8, C.ink); oval(x, y + 3.6, 3, 3, C.mouth); }
      else if (kind === 'tiny') oval(x, y + 1, 3.6, 3 + 0.8 * sin(t), C.ink);
      else if (kind === 'flat') line((c) => { c.moveTo(x - 5, y + 1); c.quadraticCurveTo(x, y - 2, x + 5, y + 1); }, C.ink, 3);
      else if (kind === 'wobble') line((c) => { c.moveTo(x - 10, y + 4); c.quadraticCurveTo(x - 6, y - 2, x - 2, y + 3); c.quadraticCurveTo(x + 3, y + 7, x + 10, y + 1); }, C.ink, 3);
      else if (kind === 'munch') { const m = puff * 3; line((c) => { c.moveTo(x - 7 + m, y + 1); c.quadraticCurveTo(x + m, y + 6, x + 7 + m, y + 1); }, C.ink, 3); }
    }
  }

  class Mascot {
    constructor(canvas, { state = 'idle', shadow = true, stage = 0, onChange = () => {} } = {}) {
      this.canvas = canvas; this.state = states[state] ? state : 'idle'; this.shadow = shadow;
      this.stage = clampStage(stage); this.onChange = onChange;
      this.start = performance.now(); this.paused = false; this.destroyed = false;
      this.look = null; this.target = null; this.last = 0; this.raf = 0;
      this.prevPose = null; this.transStart = -Infinity; this.lastPose = null;
      this.idle = { nextBlink: this.start + 2200, blinkEnd: 0, dbl: false, nextGlance: this.start + 3800, glanceEnd: 0, gx: 0, gy: 0, lx: 0, ly: 0 };
      this.tick = this.tick.bind(this); this.raf = requestAnimationFrame(this.tick);
    }
    // 대기 중 눈 깜빡임과 두리번 간격을 매번 다르게 잡는다.
    stepIdle(time) {
      const m = this.idle;
      if (time >= m.nextBlink) {
        m.blinkEnd = time + 135;
        if (!m.dbl && Math.random() < 0.2) { m.dbl = true; m.nextBlink = time + 260; }
        else { m.dbl = false; m.nextBlink = time + 2300 + Math.random() * 4100; }
      }
      if (time >= m.nextGlance) {
        m.gx = Math.random() * 1.7 - 0.85; m.gy = Math.random() * 0.5 - 0.28;
        const hold = 1200 + Math.random() * 1500;
        m.glanceEnd = time + hold; m.nextGlance = m.glanceEnd + 2400 + Math.random() * 5200;
      }
      const tx = time < m.glanceEnd ? m.gx : 0; const ty = time < m.glanceEnd ? m.gy : 0;
      m.lx += (tx - m.lx) * 0.14; m.ly += (ty - m.ly) * 0.14;
      return { blink: time < m.blinkEnd, lookX: m.lx, lookY: m.ly };
    }
    render(time) {
      const elapsed = time - this.start;
      const blend = this.paused || !this.prevPose ? 1 : min(1, (time - this.transStart) / TRANS_MS);
      const idleMotion = this.state === 'idle' && !this.paused ? this.stepIdle(time) : null;
      this.lastPose = draw(this.canvas, this.state, elapsed, {
        shadow: this.shadow, look: this.look, sinceChange: this.paused ? Infinity : elapsed,
        stage: this.stage, fromPose: blend < 1 ? this.prevPose : null, blend, idleMotion
      });
      if (blend >= 1) this.prevPose = null;
    }
    tick(time) {
      this.raf = 0;
      if (this.paused || this.destroyed) return;
      if (time - this.last >= 32) {
        this.last = time;
        if (this.target || this.look) {
          const from = this.look || { x: 0, y: 0 }; const to = this.target || { x: 0, y: 0 };
          this.look = { x: from.x + (to.x - from.x) * 0.18, y: from.y + (to.y - from.y) * 0.18 };
          if (!this.target && abs(this.look.x) + abs(this.look.y) < 0.02) this.look = null;
        }
        this.render(time);
      }
      if (!this.paused && !this.destroyed) this.raf = requestAnimationFrame(this.tick);
    }
    setState(state) {
      if (!states[state]) throw new Error(`Unknown CEmong state: ${state}`);
      const now = performance.now();
      this.prevPose = this.lastPose ? { ...this.lastPose, armL: [...this.lastPose.armL], armR: [...this.lastPose.armR] } : null;
      this.transStart = now;
      this.state = state; this.start = now; this.onChange(state, states[state]);
      if (this.paused) this.render(now);
    }
    setStage(stage) {
      const next = clampStage(stage);
      if (this.stage === next) return;
      this.stage = next;
      if (this.paused) this.render(this.start);
    }
    setLook(point) { this.target = point ? { x: max(-1, min(1, point.x)), y: max(-1, min(1, point.y)) } : null; }
    setPaused(value) {
      const next = Boolean(value);
      if (this.paused === next) return;
      this.paused = next;
      if (next) {
        if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
        this.prevPose = null;
        this.render(this.start);
      } else if (!this.destroyed) {
        this.start = performance.now(); this.last = 0;
        if (!this.raf) this.raf = requestAnimationFrame(this.tick);
      }
    }
    destroy() { this.destroyed = true; if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; } }
  }
  root.CEmong = { states, stageLabels, draw, pose, blendPose, Mascot, version: 2 };
})(typeof window !== 'undefined' ? window : globalThis);
