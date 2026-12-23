/* CE몽 v2 장식·소품·성장 단계 렌더러 (cemong.js 400줄 제한 유지를 위해 분리) */
(function (root) {
  'use strict';
  const TAU = Math.PI * 2;
  const { sin, cos, max, min } = Math;

  // ctx에 반복되는 채우기/선/타원 도우미를 묶는다.
  function helpers(ctx) {
    const fill = (fn, color) => { ctx.beginPath(); fn(ctx); ctx.fillStyle = color; ctx.fill(); };
    const line = (fn, color, w) => { ctx.beginPath(); fn(ctx); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); };
    const oval = (x, y, rx, ry, color, r = 0) => fill((c) => c.ellipse(x, y, rx, ry, r, 0, TAU), color);
    return { fill, line, oval };
  }

  // 성장 단계 1~4의 중앙 새싹·꽃봉오리·꽃·열매를 그린다. 256x256 안에서 잘리지 않게 y>=47을 유지한다.
  function drawGrowth(ctx, C, level, { leafL, leafR }) {
    if (level <= 0) return;
    const { fill, line, oval } = helpers(ctx);
    const midRot = (leafL + leafR) * 0.45;
    ctx.save();
    ctx.translate(128, 74);
    ctx.rotate(midRot);
    if (level === 1) {
      const bud = (c) => { c.moveTo(0, 2); c.bezierCurveTo(-15, -4, -14, -21, 0, -27); c.bezierCurveTo(14, -21, 15, -4, 0, 2); c.closePath(); };
      fill(bud, '#c0f39e');
      line((c) => { c.moveTo(0, -3); c.lineTo(0, -19); }, '#effce4', 2.4);
      line(bud, '#4f9151', 3);
    } else if (level === 2) {
      const bud = (c) => { c.moveTo(0, -2); c.bezierCurveTo(-12, -6, -11, -21, 0, -26); c.bezierCurveTo(11, -21, 12, -6, 0, -2); c.closePath(); };
      fill(bud, C.petalPink);
      oval(-2.8, -15, 3.2, 5.5, '#ffe3eb', -0.25);
      line(bud, C.petalLine, 2.8);
      fill((c) => { c.moveTo(-8, -3); c.quadraticCurveTo(0, 3, 8, -3); c.quadraticCurveTo(0, -10, -8, -3); }, C.leafLow);
      line((c) => { c.moveTo(-8, -3); c.quadraticCurveTo(0, 3, 8, -3); }, C.leafLine, 2.4);
    } else {
      const full = level >= 4;
      const dist = full ? 8.8 : 7.8;
      const pr = full ? 6.8 : 6.1;
      ctx.translate(0, -9);
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * TAU - Math.PI / 2;
        oval(cos(a) * dist, sin(a) * dist, pr + 1.5, pr + 1.5, C.petalLine);
      }
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * TAU - Math.PI / 2;
        const px = cos(a) * dist;
        const py = sin(a) * dist;
        oval(px, py, pr, pr, full ? C.petalPink : C.petal);
        oval(px * 0.72, py * 0.72, pr * 0.62, pr * 0.62, full ? C.petal : C.petalPink);
      }
      oval(0, 0, full ? 6.2 : 5.4, full ? 6.2 : 5.4, C.orangeLow);
      oval(0, 0, full ? 4.8 : 4.2, full ? 4.8 : 4.2, C.gold);
      oval(-1.5, -1.5, 1.5, 1.5, '#fffdf4');
      if (full) {
        // 활짝 핀 꽃 옆에 작은 열매 두 알을 얹어 42px에서도 단계가 바로 보인다.
        for (const [bx, by, br] of [[15, 11, 5.6], [23, 15, 4.1]]) {
          oval(bx, by, br + 1.6, br + 1.6, C.berryLine);
          oval(bx, by, br, br, C.berry);
          oval(bx - br * 0.3, by - br * 0.32, br * 0.32, br * 0.25, '#ffd9cc', -0.4);
        }
      }
    }
    ctx.restore();
  }

  // 집중 상태 머리띠의 이마 띠(몸통 클립 안쪽)를 그린다.
  function drawHeadbandStrip(ctx, C) {
    const { fill, line } = helpers(ctx);
    const band = (c) => {
      c.moveTo(52, 126); c.quadraticCurveTo(128, 113, 204, 126);
      c.lineTo(204, 137); c.quadraticCurveTo(128, 124, 52, 137); c.closePath();
    };
    fill(band, C.cream);
    line((c) => { c.moveTo(54, 131); c.quadraticCurveTo(128, 119, 202, 131); }, C.orange, 3.2);
    line(band, C.orangeLow, 2.4);
  }

  // 집중 상태 머리띠의 옆 매듭(몸통 선 바깥)을 그린다.
  function drawHeadbandKnot(ctx, C) {
    const { fill, line, oval } = helpers(ctx);
    const tail = (c) => { c.moveTo(192, 127); c.quadraticCurveTo(212, 118, 217, 126); c.quadraticCurveTo(209, 133, 194, 133); c.closePath(); };
    const tail2 = (c) => { c.moveTo(193, 131); c.quadraticCurveTo(211, 136, 213, 144); c.quadraticCurveTo(202, 143, 192, 136); c.closePath(); };
    fill(tail, C.cream); line(tail, C.orangeLow, 2.4);
    fill(tail2, C.orange); line(tail2, C.orangeLow, 2.2);
    oval(193, 130, 5.5, 5.2, C.orangeLow);
    oval(193, 130, 3.8, 3.5, C.cream);
  }

  // 작업·집중·안내 상태의 소품(노트북, 책, 깃발)을 그린다.
  function drawProp(ctx, C, name, o, t) {
    const { fill, line } = helpers(ctx);
    if (name === 'guide') {
      const [x, y] = o.armR;
      line((c) => { c.moveTo(x, y + 8); c.lineTo(x + 3, y - 52); }, C.orangeLow, 4.5);
      const w = 3 * sin(t * 2);
      fill((c) => {
        c.moveTo(x + 3, y - 53); c.quadraticCurveTo(x - 14, y - 58 + w, x - 31, y - 44);
        c.quadraticCurveTo(x - 14, y - 34 + w, x + 2, y - 28); c.closePath();
      }, C.orange);
    } else if (name === 'work') {
      fill((c) => c.roundRect(84, 182, 88, 38, 8), C.line);
      fill((c) => c.roundRect(87, 185, 82, 32, 6), C.cream);
      ctx.save(); ctx.translate(128, 207);
      fill((c) => { c.moveTo(0, 2); c.quadraticCurveTo(-13, 0, -11, -10); c.quadraticCurveTo(-1, -10, 0, 2); }, C.leafLow);
      fill((c) => { c.moveTo(0, 2); c.quadraticCurveTo(11, 0, 9, -8); c.quadraticCurveTo(1, -8, 0, 2); }, C.leaf);
      ctx.restore();
    } else if (name === 'focus') {
      fill((c) => c.roundRect(84, 186, 88, 32, 6), C.line);
      fill((c) => {
        c.moveTo(88, 189); c.quadraticCurveTo(108, 185, 128, 191); c.quadraticCurveTo(148, 185, 168, 189);
        c.lineTo(168, 214); c.quadraticCurveTo(148, 210, 128, 215); c.quadraticCurveTo(108, 210, 88, 214); c.closePath();
      }, C.cream);
      line((c) => { c.moveTo(128, 191); c.lineTo(128, 215); }, C.line, 2.2);
      for (const y of [197, 204]) {
        line((c) => { c.moveTo(95, y); c.lineTo(120, y + 1); c.moveTo(136, y + 1); c.lineTo(161, y); }, '#c7dbd4', 2);
      }
    }
  }

  // 상태별 바깥 장식(별, 음파, 말풍선, 색종이, 하트, 음표 등)을 그린다.
  function drawEffects(ctx, C, name, p, t) {
    const { fill, line, oval } = helpers(ctx);
    const star = (x, y, r, color, a = 1) => {
      ctx.globalAlpha = a;
      fill((c) => {
        c.moveTo(x, y - r); c.quadraticCurveTo(x, y, x + r, y); c.quadraticCurveTo(x, y, x, y + r);
        c.quadraticCurveTo(x, y, x - r, y); c.quadraticCurveTo(x, y, x, y - r);
      }, color);
      ctx.globalAlpha = 1;
    };
    const heart = (x, y, sz, a = 1) => {
      ctx.save(); ctx.globalAlpha = a; ctx.translate(x, y); ctx.scale(sz, sz);
      fill((c) => {
        c.moveTo(0, 6); c.bezierCurveTo(-11, -2, -10, -11, -4, -11); c.bezierCurveTo(-1, -11, 0, -8, 0, -6);
        c.bezierCurveTo(0, -8, 1, -11, 4, -11); c.bezierCurveTo(10, -11, 11, -2, 0, 6); c.closePath();
      }, C.heart);
      ctx.restore();
    };
    const note = (x, y, sz, color, a = 1) => {
      ctx.save(); ctx.globalAlpha = a; ctx.translate(x, y); ctx.scale(sz, sz);
      oval(-2, 4, 4.5, 3.2, color, -0.35);
      line((c) => { c.moveTo(2, 3); c.lineTo(2, -10); c.quadraticCurveTo(9, -8, 8, -2); }, color, 2.6);
      ctx.restore();
    };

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
      for (let i = 0; i < 10; i += 1) {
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
    if (name === 'pat') {
      const q1 = (p * 1.4 + 0.15) % 1; const q2 = (p * 1.4 + 0.62) % 1;
      heart(52 + 5 * sin(q1 * TAU), 102 - 26 * q1, 0.98 + 0.15 * sin(q1 * Math.PI), max(0.25, sin(q1 * Math.PI)));
      heart(204 - 5 * sin(q2 * TAU), 96 - 24 * q2, 0.78 + 0.12 * sin(q2 * Math.PI), max(0.25, sin(q2 * Math.PI)));
    }
    if (name === 'cheer') {
      // 꽃가루가 얼굴을 가리지 않게 캐릭터 바깥쪽 호 모양으로 흩날리게 배치한다.
      const colors = [C.gold, C.blush, C.sky, C.leaf, C.orange];
      const spots = [[30, 62], [44, 108], [62, 46], [194, 46], [212, 108], [226, 62]];
      spots.forEach(([sx, sy], i) => {
        const q = (p + i * 0.16) % 1;
        const x = sx + 6 * sin(q * TAU + i);
        const y = sy + 28 * q;
        ctx.save(); ctx.globalAlpha = 0.25 + 0.75 * sin(q * Math.PI); ctx.translate(x, y); ctx.rotate(q * TAU + i);
        fill((c) => c.roundRect(-4.2, -2.5, 8.4, 5, 2), colors[i % 5]); ctx.restore();
      });
      star(42, 82, 8.5, C.gold, 0.55 + 0.45 * sin(t * 3));
      star(214, 80, 7.5, C.blush, 0.55 - 0.45 * sin(t * 3));
    }
    if (name === 'hum') {
      const q1 = p; const q2 = (p + 0.5) % 1;
      note(196 + 14 * sin(q1 * TAU), 106 - 38 * q1, 1.05, C.sky, sin(q1 * Math.PI));
      note(54 + 10 * sin(q2 * TAU), 112 - 34 * q2, 0.88, C.orange, sin(q2 * Math.PI));
    }
  }

  root.CEmongExtras = { drawGrowth, drawHeadbandStrip, drawHeadbandKnot, drawProp, drawEffects };
})(typeof window !== 'undefined' ? window : globalThis);
