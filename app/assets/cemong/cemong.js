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
    // v2에서 추가: 자료 먹기와 들려 다니기
    hungry: { label: '아~', duration: 1200, message: '냠! 여기 놓으면 내가 읽어볼게' },
    munch: { label: '냠냠', duration: 1200, message: '냠냠... 잘 먹었어!' },
    held: { label: '대롱대롱', duration: 1600, message: '어어, 어디 가?' }
  };
  const C = {
    body: '#c0f0de', bodyLow: '#a3e3cd', line: '#5fae96', leaf: '#a4dd8c', leafLow: '#7fc877', leafLine: '#5c9f5e',
    ink: '#33433f', blush: '#ffafb8', mouth: '#c8606c', tongue: '#ff9fa8', cream: '#fffaf0', orange: '#ffb867', orangeLow: '#e2914a', gold: '#ffd166', sky: '#8ecdf0'
  };
  const TAU = Math.PI * 2;
  const { sin, cos, abs, max, min, pow } = Math;
  const bump = (p, a, b) => (p > a && p < b ? sin(((p - a) / (b - a)) * Math.PI) : 0); // a~b 사이에서 0→1→0

  // 상태마다 자세 값만 정하고, 그리는 일은 아래에서 한 번에 한다. 새 상태를 만들 때는 여기만 늘리면 된다.
  function pose(state, p, t) {
    const o = { y: 0, sx: 1, sy: 1, rot: 0, leafL: 0, leafR: 0, eyes: 'open', mouth: 'cat', lookX: 0, lookY: 0, armL: [47, 187], armR: [209, 187], feet: 0, blush: 1, eyeSize: 1 };
    const breathe = sin(t);
    o.sy = 1 + 0.014 * breathe; o.sx = 1 - 0.01 * breathe; o.leafL = 0.05 * breathe; o.leafR = -0.05 * breathe;
    if (state === 'idle') {
      const b = sin(t * 3); // 10.8초 동안 숨 세 번, 두리번, 새싹 쫑긋
      o.sy = 1 + 0.018 * b; o.sx = 1 - 0.013 * b;
      o.leafL = 0.06 * sin(t * 3 - 0.6) - 0.3 * bump(p, 0.62, 0.66) - 0.22 * bump(p, 0.67, 0.71);
      o.leafR = -0.06 * sin(t * 3 - 0.6);
      o.lookX = -1 * bump(p, 0.2, 0.42) + bump(p, 0.42, 0.6);
      o.rot = 0.035 * o.lookX;
      if ([0.1, 0.43, 0.8, 0.835].some((at) => p > at && p < at + 0.014)) o.eyes = 'closed';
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
      o.y = -30 * pow(j, 0.9); o.sy = 1 + 0.09 * j - 0.13 * land; o.sx = 1 - 0.07 * j + 0.11 * land; o.eyes = 'happy'; o.mouth = 'big'; o.feet = j;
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
    }
    return o;
  }

  function draw(canvas, state = 'idle', elapsed = 0, { shadow = true, look = null, sinceChange = Infinity } = {}) {
    const ctx = canvas.getContext('2d');
    const name = states[state] ? state : 'idle';
    const d = states[name].duration;
    const p = (((elapsed % d) + d) % d) / d;
    const t = p * TAU;
    const o = pose(name, p, t);
    if (look && ['idle', 'greet', 'listen'].includes(name)) { o.lookX = look.x; o.lookY = look.y; o.rot += 0.03 * look.x; }
    // 상태가 바뀌는 순간 통 하고 튀는 느낌
    if (sinceChange < 420) { const k = 1 - sinceChange / 420; const w = sin(sinceChange / 38) * 0.09 * k; o.sy *= 1 + w; o.sx *= 1 - w * 0.8; }

    const fill = (fn, color) => { ctx.beginPath(); fn(ctx); ctx.fillStyle = color; ctx.fill(); };
    const line = (fn, color, w) => { ctx.beginPath(); fn(ctx); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); };
    const oval = (x, y, rx, ry, color, r = 0) => fill((c) => c.ellipse(x, y, rx, ry, r, 0, TAU), color);

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = min(canvas.width, canvas.height) / 256;
    ctx.translate(canvas.width / 2, canvas.height / 2); ctx.scale(s, s); ctx.translate(-128, -128);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (shadow) { const lift = max(0, -o.y); oval(128, 225, max(30, 62 * o.sx - lift * 0.7), 6, 'rgba(60,100,88,0.14)'); }

    ctx.save();
    ctx.translate(128, 220 + o.y); ctx.rotate(o.rot); ctx.scale(o.sx, o.sy); ctx.translate(-128, -220);

    // 발
    for (const [x, dir] of [[103, 1], [153, -1]]) {
      const fy = 215 + 5 * o.feet;
      oval(x, fy, 16, 10, C.line, dir * 0.12 * o.feet); oval(x, fy, 13, 7, C.bodyLow, dir * 0.12 * o.feet);
    }
    drawSprout(o);
    // 바깥으로 뻗은 팔은 몸 뒤에, 가슴 앞에 모은 손은 몸 앞에 그린다. 그래야 이음새가 안 보인다.
    const inFront = ([x]) => x > 74 && x < 182;
    if (name === 'guide') flag(o.armR);
    for (const [x, hand] of [[70, o.armL], [186, o.armR]]) if (!inFront(hand)) stub(x, 172, ...hand);
    // 몸: 아래가 통통한 찹쌀떡
    const bodyPath = (c) => {
      c.moveTo(128, 88); c.bezierCurveTo(176, 88, 207, 124, 207, 168); c.bezierCurveTo(207, 203, 178, 218, 128, 218);
      c.bezierCurveTo(78, 218, 49, 203, 49, 168); c.bezierCurveTo(49, 124, 80, 88, 128, 88); c.closePath();
    };
    fill(bodyPath, C.body);
    ctx.save(); ctx.beginPath(); bodyPath(ctx); ctx.clip();
    fill((c) => { c.rect(40, 80, 180, 145); c.ellipse(120, 138, 98, 74, -0.1, 0, TAU, true); }, C.bodyLow); // 아래쪽에 한 톤 그늘
    oval(86, 114, 13, 5.5, 'rgba(255,255,255,.55)', -0.62);
    ctx.restore();
    line(bodyPath, C.line, 3.4);

    if (name !== 'work') badge(128, 199);
    drawFace(o);
    if (name === 'work') laptop();
    for (const hand of [o.armL, o.armR]) if (inFront(hand)) paw(...hand);
    ctx.restore();
    drawExtras();
    ctx.restore();

    function drawSprout({ leafL, leafR }) {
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
      leaf(-1, leafL, 1); leaf(1, leafR, 0.86); // 한쪽이 조금 작아야 새싹 같다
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
      line((c) => { c.arc(-5, 0, 4.2, -0.8, 0.8, true); }, '#fffdf6', 2.7); // C
      line((c) => { c.moveTo(8, -4.2); c.lineTo(3.4, -4.2); c.lineTo(3.4, 4.2); c.lineTo(8, 4.2); c.moveTo(3.4, 0); c.lineTo(7.2, 0); }, '#fffdf6', 2.7); // E
      ctx.restore();
    }

    function drawFace(f) {
      const ex = f.lookX * 4; const ey = f.lookY * 3.4;
      const puff = f.puff || 0;
      ctx.globalAlpha = 0.85;
      oval(80 + ex * 0.5, 166 + ey * 0.4, 13 + 3 * max(0, puff), 8 + 2 * max(0, puff), C.blush); oval(176 + ex * 0.5, 166 + ey * 0.4, 13 + 3 * max(0, -puff), 8 + 2 * max(0, -puff), C.blush);
      ctx.globalAlpha = 1;
      for (const x0 of [99, 157]) {
        const x = x0 + ex; const y = 150 + ey; const z = f.eyeSize;
        if (f.eyes === 'happy') line((c) => { c.moveTo(x - 9, y + 3); c.quadraticCurveTo(x, y - 11, x + 9, y + 3); }, C.ink, 4.2);
        else if (f.eyes === 'closed') line((c) => { c.moveTo(x - 8, y + 1); c.lineTo(x + 8, y + 1); }, C.ink, 4);
        else if (f.eyes === 'sleep') line((c) => { c.moveTo(x - 9, y); c.quadraticCurveTo(x, y + 8, x + 9, y); }, C.ink, 4);
        else {
          const big = f.eyes === 'teary' || f.eyes === 'sparkle' ? 1.22 : 1;
          oval(x, y, 9 * z * big, 11.2 * z * big, C.ink);
          oval(x - 2.6, y - 3.8, 3.6 * big, 4.1 * big, '#fff');
          oval(x + 3, y + 3.8, 1.7 * big, 1.9 * big, 'rgba(255,255,255,.85)');
          if (f.eyes === 'teary') oval(x, y + 9.5 + 0.8 * sin(t * 4), 7.5, 3.6, '#bfe6fa');
        }
      }
      if (f.eyes === 'teary') for (const [a, b, h] of [[90, 105, -1], [151, 166, 1]]) line((c) => { c.moveTo(a, 132 - 3 * h); c.lineTo(b, 132 + 3 * h); }, C.ink, 3);
      drawMouth(f.mouth, 128 + ex, 164 + ey, puff);
    }

    function drawMouth(kind, x, y, puff) {
      if (kind === 'cat') line((c) => { c.moveTo(x - 9, y - 1); c.quadraticCurveTo(x - 5, y + 6, x, y - 0.5); c.quadraticCurveTo(x + 5, y + 6, x + 9, y - 1); }, C.ink, 3);
      else if (kind === 'smile' || kind === 'big' || kind === 'feed') {
        const [w, h] = { smile: [10, 13], big: [13, 18], feed: [17, 24 + 3 * sin(t * 2)] }[kind];
        const shape = (c) => { c.moveTo(x - w, y - 3); c.quadraticCurveTo(x, y - (kind === 'feed' ? 13 : 0), x + w, y - 3); c.bezierCurveTo(x + w, y + h * 0.75, x + w * 0.5, y + h, x, y + h); c.bezierCurveTo(x - w * 0.5, y + h, x - w, y + h * 0.75, x - w, y - 3); c.closePath(); };
        fill(shape, C.mouth);
        ctx.save(); ctx.beginPath(); shape(ctx); ctx.clip(); oval(x, y + h, w * 0.75, h * 0.42, C.tongue); ctx.restore();
        line(shape, C.ink, 2.8);
      } else if (kind === 'o') { oval(x, y + 2, 5, 5.8, C.ink); oval(x, y + 3.6, 3, 3, C.mouth); }
      else if (kind === 'tiny') oval(x, y + 1, 3.6, 3 + 0.8 * sin(t), C.ink);
      else if (kind === 'flat') line((c) => { c.moveTo(x - 5, y + 1); c.quadraticCurveTo(x, y - 2, x + 5, y + 1); }, C.ink, 3);
      else if (kind === 'wobble') line((c) => { c.moveTo(x - 10, y + 4); c.quadraticCurveTo(x - 6, y - 2, x - 2, y + 3); c.quadraticCurveTo(x + 3, y + 7, x + 10, y + 1); }, C.ink, 3);
      else if (kind === 'munch') { const m = puff * 3; line((c) => { c.moveTo(x - 7 + m, y + 1); c.quadraticCurveTo(x + m, y + 6, x + 7 + m, y + 1); }, C.ink, 3); }
    }

    function laptop() {
      fill((c) => c.roundRect(84, 182, 88, 38, 8), C.line);
      fill((c) => c.roundRect(87, 185, 82, 32, 6), C.cream);
      ctx.save(); ctx.translate(128, 207); // 노트북에도 새싹 로고
      fill((c) => { c.moveTo(0, 2); c.quadraticCurveTo(-13, 0, -11, -10); c.quadraticCurveTo(-1, -10, 0, 2); }, C.leafLow);
      fill((c) => { c.moveTo(0, 2); c.quadraticCurveTo(11, 0, 9, -8); c.quadraticCurveTo(1, -8, 0, 2); }, C.leaf);
      ctx.restore();
    }

    function flag([x, y]) {
      line((c) => { c.moveTo(x, y + 8); c.lineTo(x + 3, y - 52); }, C.orangeLow, 4.5);
      const w = 3 * sin(t * 2);
      fill((c) => { c.moveTo(x + 3, y - 53); c.quadraticCurveTo(x - 14, y - 58 + w, x - 31, y - 44); c.quadraticCurveTo(x - 14, y - 34 + w, x + 2, y - 28); c.closePath(); }, C.orange);
    }

    function star(x, y, r, color, a = 1) {
      ctx.globalAlpha = a;
      fill((c) => { c.moveTo(x, y - r); c.quadraticCurveTo(x, y, x + r, y); c.quadraticCurveTo(x, y, x, y + r); c.quadraticCurveTo(x, y, x - r, y); c.quadraticCurveTo(x, y, x, y - r); }, color);
      ctx.globalAlpha = 1;
    }

    function drawExtras() {
      if (name === 'greet') { star(38, 104 + 3 * sin(t), 9, C.gold, 0.6 + 0.4 * sin(t * 2)); star(56, 76, 5.5, C.blush, 0.6 - 0.4 * sin(t * 2)); }
      if (name === 'listen') for (let i = 0; i < 3; i += 1) { ctx.globalAlpha = 0.25 + 0.75 * max(0, sin(t * 2 - i * 0.9)); line((c) => c.arc(206, 112, 10 + i * 9, -0.75, 0.55), C.sky, 3.6); ctx.globalAlpha = 1; }
      if (name === 'think') {
        oval(192, 88, 4, 4, '#fff'); oval(202, 74, 6, 6, '#fff'); fill((c) => c.roundRect(186, 26, 62, 36, 18), '#fff');
        line((c) => c.roundRect(186, 26, 62, 36, 18), '#d5ebe2', 2);
        for (let i = 0; i < 3; i += 1) oval(203 + i * 14, 44 - 4 * max(0, sin(t * 2 - i * 0.8)), 3.8, 3.8, C.line);
      }
      if (name === 'work') { ctx.globalAlpha = max(0, sin(t)); line((c) => { c.moveTo(212, 104); c.lineTo(222, 96); c.moveTo(217, 118); c.lineTo(230, 116); }, C.orange, 4); ctx.globalAlpha = 1; }
      if (name === 'success') {
        const colors = [C.gold, C.blush, C.sky, C.leaf, C.orange];
        for (let i = 0; i < 10; i += 1) { // 색종이
          const a = (i / 10) * TAU + 0.3; const r = 62 + 46 * min(1, p * 2); const fall = 34 * p * p;
          ctx.save(); ctx.globalAlpha = max(0, 1 - max(0, p - 0.55) * 2.6); ctx.translate(128 + cos(a) * r, 118 + sin(a) * r * 0.82 + fall); ctx.rotate(a + t * 2);
          fill((c) => c.roundRect(-4, -2.6, 8, 5.2, 2), colors[i % 5]); ctx.restore();
        }
      }
      if (name === 'error') { const y = 116 + 8 * ((p * 2) % 1); ctx.globalAlpha = 1 - ((p * 2) % 1) * 0.6; fill((c) => { c.moveTo(205, y - 10); c.bezierCurveTo(214, y + 2, 212, y + 10, 205, y + 10); c.bezierCurveTo(198, y + 10, 196, y + 2, 205, y - 10); }, C.sky); ctx.globalAlpha = 1; }
      if (name === 'sleep') {
        const r = 7 + 5 * (0.5 + 0.5 * sin(t)); ctx.globalAlpha = 0.75; oval(142 + r, 178, r, r, '#cfeefa'); oval(142 + r * 0.7, 178 - r * 0.4, r * 0.25, r * 0.25, '#fff'); ctx.globalAlpha = 1;
        for (let i = 0; i < 2; i += 1) { const q = (p + i * 0.5) % 1; const z = 5 + 5 * q; const x = 190 + 26 * q; const y = 112 - 46 * q; ctx.globalAlpha = sin(q * Math.PI); line((c) => { c.moveTo(x - z, y - z); c.lineTo(x + z, y - z); c.lineTo(x - z, y + z); c.lineTo(x + z, y + z); }, '#8db9d6', 3.4); ctx.globalAlpha = 1; }
      }
      if (name === 'hungry') { star(46, 92, 8, C.gold, 0.5 + 0.5 * sin(t * 2)); star(212, 86, 10, C.gold, 0.5 - 0.5 * sin(t * 2)); }
      if (name === 'munch') for (let i = 0; i < 3; i += 1) { const q = (p * 3 + i / 3) % 1; ctx.globalAlpha = 1 - q; oval(128 + (i - 1) * 26 * (0.6 + q), 176 + 26 * q, 2.6, 2.6, C.orange); ctx.globalAlpha = 1; }
    }
  }

  class Mascot {
    constructor(canvas, { state = 'idle', shadow = true, onChange = () => {} } = {}) {
      this.canvas = canvas; this.state = states[state] ? state : 'idle'; this.shadow = shadow; this.onChange = onChange;
      this.start = performance.now(); this.paused = false; this.look = null; this.target = null; this.last = 0;
      this.tick = this.tick.bind(this); this.raf = requestAnimationFrame(this.tick);
    }
    render(time) { draw(this.canvas, this.state, time - this.start, { shadow: this.shadow, look: this.look, sinceChange: this.paused ? Infinity : time - this.start }); }
    tick(time) {
      // 초당 30장이면 충분히 부드럽고, 하루 종일 떠 있어도 부담이 적다.
      if (!this.paused && time - this.last >= 32) {
        this.last = time;
        if (this.target || this.look) {
          const from = this.look || { x: 0, y: 0 }; const to = this.target || { x: 0, y: 0 };
          this.look = { x: from.x + (to.x - from.x) * 0.18, y: from.y + (to.y - from.y) * 0.18 };
          if (!this.target && abs(this.look.x) + abs(this.look.y) < 0.02) this.look = null;
        }
        this.render(time);
      }
      this.raf = requestAnimationFrame(this.tick);
    }
    setState(state) {
      if (!states[state]) throw new Error(`Unknown CEmong state: ${state}`);
      this.state = state; this.start = performance.now(); this.onChange(state, states[state]);
      if (this.paused) this.render(this.start);
    }
    // 바라볼 방향(-1~1). null이면 혼자 두리번거린다.
    setLook(point) { this.target = point ? { x: max(-1, min(1, point.x)), y: max(-1, min(1, point.y)) } : null; }
    setPaused(value) { this.paused = Boolean(value); if (!value) this.start = performance.now(); else this.render(this.start); }
    destroy() { cancelAnimationFrame(this.raf); }
  }
  root.CEmong = { states, draw, Mascot, version: 2 };
})(typeof window !== 'undefined' ? window : globalThis);
