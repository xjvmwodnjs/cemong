/* 둘레에 뜨는 소품(하트·별·음표·Z·물방울...). 위치는 전부 시간의 함수라서 멈춘 화면에서도 같은 그림이 나온다. 좌표는 256칸 기준이다. */
(function (root) {
  'use strict';
  const { sin, cos, PI, max, min } = Math;
  const TAU = PI * 2;
  const NEEDS = { sparkle: ['sparkle', 'star'], cloud: ['cloud'], confetti: ['star', 'heart', 'sparkle', 'petal', 'leaf'], sweat: ['drop'], zzz: ['zzz'], hearts: ['heart'], notes: ['note'],
    stars: ['star'], bang: ['bang'], crumbs: [], steam: [], snow: ['snow'], petals: ['petal'] };

  // put(이름, x, y, 크기, 기울기, 투명도)
  const DRAW = {
    sparkle(put, t) {
      const a = 0.5 + 0.5 * sin(t / 260); const b = 0.5 + 0.5 * sin(t / 260 + 2.4);
      put('sparkle', 40, 88, 20 + 6 * a, 0.2 * a, 0.25 + 0.75 * a); put('star', 216, 76, 15 + 5 * b, -0.2 + 0.4 * b, 0.25 + 0.75 * b);
    },
    cloud(put, t) { const grow = min(1, t / 260); put('cloud', 206, 44 + 2.5 * sin(t / 520), 50 * grow, 0.04 * sin(t / 700), grow); },
    confetti(put, t) {
      const names = NEEDS.confetti; const q = (t % 3000) / 1900; if (q >= 1) return;
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * TAU + 0.26; const far = 58 + 50 * (1 - (1 - q) ** 3) + (i % 3) * 9;
        put(names[i % 5], 128 + cos(a) * far, 116 + sin(a) * far * 0.86 + 46 * q * q, 13 + (i % 3) * 3, a + q * 3 * (i % 2 ? 1 : -1), min(1, q * 8) * min(1, (1 - q) * 2.6));
      }
    },
    sweat(put, t) { const q = (t % 1500) / 1500; put('drop', 204, 82 + 20 * q, 17, 0.15, min(1, q * 5) * (1 - q * q)); },
    zzz(put, t) { for (let i = 0; i < 2; i += 1) { const q = ((t / 3600) + i * 0.5) % 1; put('zzz', 184 + 32 * q + 4 * sin(q * 9), 138 - 78 * q, 13 + 15 * q, 0.14 * sin(q * 8), sin(q * PI)); } },
    hearts(put, t) { [[48, 104, 0.1, 22], [208, 98, 0.6, 17], [186, 60, 0.35, 13]].forEach(([x, y, shift, size]) => { const q = ((t / 1500) + shift) % 1; put('heart', x + 5 * sin(q * TAU), y - 34 * q, size * (0.7 + 0.4 * sin(q * PI)), 0.16 * sin(q * TAU), sin(q * PI)); }); },
    notes(put, t) { [[200, 104, 0, 22], [52, 110, 0.5, 18]].forEach(([x, y, shift, size]) => { const q = ((t / 2400) + shift) % 1; put('note', x + 11 * sin(q * TAU), y - 50 * q, size, 0.22 * sin(q * TAU * 1.5), sin(q * PI)); }); },
    stars(put, t) { if (t > 2500) return; for (let i = 0; i < 4; i += 1) { const a = t / 330 + i * TAU / 4; put('star', 128 + 62 * cos(a), 58 + 13 * sin(a), 14 + 4 * sin(a), a * 0.5, 0.65 + 0.35 * sin(a)); } },
    bang(put, t) { const q = (t % 1700) / 1700; put('bang', 50, 70 - 5 * max(0, sin(q * 12)), 32 * min(1, q * 9), -0.16, q < 0.8 ? 1 : (1 - q) * 5); },
    snow(put, t) { for (let i = 0; i < 6; i += 1) { const q = ((t / 5200) + i * 0.171) % 1; put('snow', 22 + i * 43 + 9 * sin(q * 7 + i), 14 + 214 * q, 10 + (i % 3) * 4, q * 4 + i, 0.9 * sin(q * PI)); } },
    petals(put, t) { for (let i = 0; i < 5; i += 1) { const q = ((t / 4800) + i * 0.21) % 1; put('petal', 30 + i * 46 + 16 * sin(q * 6 + i), 16 + 208 * q, 12 + (i % 2) * 4, 2 * sin(q * 7 + i), 0.95 * sin(q * PI)); } }
  };

  // 부스러기와 김은 작고 많아서 그림 대신 부드러운 점으로 그린다.
  function puffs(ctx, fx, t) {
    if (fx === 'crumbs' && t < 1700) for (let i = 0; i < 4; i += 1) {
      const q = ((t / 460) + i * 0.27) % 1; ctx.globalAlpha = 1 - q; ctx.fillStyle = '#fff6e2';
      ctx.beginPath(); ctx.arc(128 + (i - 1.5) * 20 * (0.5 + q), 168 + 34 * q * q - 8 * q, 2.6, 0, TAU); ctx.fill();
    }
    if (fx === 'steam') for (let i = 0; i < 3; i += 1) {
      const q = ((t / 2200) + i / 3) % 1; ctx.globalAlpha = 0.5 * sin(q * PI); ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.ellipse(128 + (i - 1) * 9 + 5 * sin(q * 6 + i), 168 - 38 * q, 4 + 5 * q, 6 + 6 * q, 0, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ctx는 256칸 좌표로 맞춰져 있어야 한다. prop(이름)은 준비된 그림이나 null을 돌려준다.
  function draw(ctx, fx, t, prop) {
    if (!fx) return;
    const put = (name, x, y, size, turn, alpha) => {
      const image = prop(name); if (!image || alpha <= 0.02 || size <= 0.5) return;
      ctx.save(); ctx.globalAlpha = min(1, alpha); ctx.translate(x, y); if (turn) ctx.rotate(turn);
      const span = size / 0.62; ctx.drawImage(image, -span / 2, -span / 2, span, span); ctx.restore(); // 소품은 칸의 62%를 채운다
    };
    if (DRAW[fx]) DRAW[fx](put, t);
    puffs(ctx, fx, t);
  }
  root.CEmongEffects = { draw, NEEDS };
  if (typeof module === 'object' && module.exports) module.exports = root.CEmongEffects;
})(typeof window !== 'undefined' ? window : globalThis);
