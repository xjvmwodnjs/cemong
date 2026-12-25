/* 모자 그림을 계산해서 그린다. 말랑한 장난감 재질의 3D 모양(거리 함수)을 빛에 비춘 것이라 다른 소품과 어울린다. 만드는 법은 docs/CHARACTER.md 8절.
   모자 하나 = 점 p를 주면 [표면까지의 거리, 색]을 돌려주는 함수. 좌표는 가운데가 0이고 위로 +y, 앞으로 +z, 그림은 -1.15~1.15를 담는다. */
(function () {
  'use strict';
  const { hypot, min, max, abs, sqrt, sin, cos, PI, atan2, round, pow } = Math;
  const clamp = (v, lo = 0, hi = 1) => min(hi, max(lo, v));
  // 모양
  const ball = (p, c, r) => hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r;
  const egg = (p, c, r) => { const x = (p[0] - c[0]) / r[0]; const y = (p[1] - c[1]) / r[1]; const z = (p[2] - c[2]) / r[2]; const k0 = hypot(x, y, z); const k1 = hypot(x / r[0], y / r[1], z / r[2]); return k1 < 1e-6 ? -min(...r) : k0 * (k0 - 1) / k1; };
  const ring = (p, y, big, small) => hypot(hypot(p[0], p[2]) - big, p[1] - y) - small;
  const disk = (p, y, r, h, soft) => { const a = hypot(p[0], p[2]) - r + soft; const b = abs(p[1] - y) - h + soft; return min(max(a, b), 0) + hypot(max(a, 0), max(b, 0)) - soft; };
  const box = (p, c, s, soft) => { const x = abs(p[0] - c[0]) - s[0] + soft; const y = abs(p[1] - c[1]) - s[1] + soft; const z = abs(p[2] - c[2]) - s[2] + soft; return min(max(x, y, z), 0) + hypot(max(x, 0), max(y, 0), max(z, 0)) - soft; };
  const stick = (p, a, b, r) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const q = [p[0] - a[0], p[1] - a[1], p[2] - a[2]]; const h = clamp((q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)); return hypot(q[0] - d[0] * h, q[1] - d[1] * h, q[2] - d[2] * h) - r; };
  // 밑이 넓고 위가 좁은 둥근 기둥. y0에서 반지름 r0, y1에서 r1
  const cone = (p, y0, y1, r0, r1, soft) => { const t = clamp((p[1] - y0) / (y1 - y0)); const r = r0 + (r1 - r0) * t; const slope = (y1 - y0) / hypot(y1 - y0, r0 - r1); const a = (hypot(p[0], p[2]) - r) * slope + soft; const b = max(y0 - p[1], p[1] - y1) + soft; return min(max(a, b), 0) + hypot(max(a, 0), max(b, 0)) - soft; };
  const turnZ = (p, a, c = [0, 0]) => { const x = p[0] - c[0]; const y = p[1] - c[1]; return [x * cos(a) + y * sin(a) + c[0], -x * sin(a) + y * cos(a) + c[1], p[2]]; };
  const turnY = (p, a) => [p[0] * cos(a) + p[2] * sin(a), p[1], -p[0] * sin(a) + p[2] * cos(a)];
  const soft = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k); return b + (a - b) * h - k * h * (1 - h); };
  const both = (...parts) => parts.reduce((x, y) => (y[0] < x[0] ? y : x));

  const C = { red: [240, 98, 104], coral: [255, 150, 92], cream: [255, 243, 226], pink: [250, 152, 184], rose: [238, 120, 158], gold: [255, 205, 92], amber: [246, 178, 62], mint: [150, 214, 184], leaf: [126, 196, 112],
    sky: [136, 184, 244], navy: [70, 88, 150], violet: [142, 124, 220], straw: [248, 214, 140], band: [236, 112, 112], ink: [82, 88, 116], white: [250, 250, 246] };

  const HATS = {
    bow(p) {
      const side = (s) => { const q = turnZ([p[0] * s, p[1], p[2]], 0.18, [0.1, 0]); const puff = egg(q, [0.56, 0.06, 0], [0.5, 0.42, 0.26]); const dent = egg(q, [0.6, 0.06, 0.3], [0.26, 0.17, 0.16]); return -soft(-puff, dent, 0.1); };
      const tail = (s) => egg(turnZ([p[0] * s, p[1], p[2]], -0.62, [0.12, -0.1]), [0.14, -0.5, -0.06], [0.17, 0.44, 0.12]);
      return both([soft(side(1), side(-1), 0.04), C.pink], [soft(tail(1), tail(-1), 0.05), C.rose], [egg(p, [0, 0.03, 0.14], [0.2, 0.23, 0.2]), C.rose]);
    },
    beret(p) {
      const q = turnZ(p, 0.2);
      const top = egg(q, [0.1, 0.12, 0], [0.98, 0.42, 0.86]);
      return both([soft(top, ring(q, -0.26, 0.6, 0.15), 0.22), C.red], [stick(q, [0.06, 0.48, 0], [0.12, 0.72, 0], 0.075), C.red]);
    },
    straw(p) {
      const brim = disk([p[0], p[1] + 0.06 * hypot(p[0], p[2]) ** 2, p[2]], -0.34, 1.08, 0.085, 0.08);
      const weave = 0.012 * sin(p[1] * 46) * clamp((p[1] + 0.2) * 4); const crown = cone(p, -0.36, 0.46, 0.66, 0.52, 0.2) + weave;
      return both([soft(brim, crown, 0.06), C.straw], [disk(p, -0.13, 0.685, 0.13, 0.05), C.band]);
    },
    helmet(p) {
      const dome = max(egg(p, [0, -0.28, 0], [0.86, 0.94, 0.86]), -0.3 - p[1]); const ridge = max(egg(p, [0, -0.24, 0], [0.17, 0.99, 0.95]), -0.3 - p[1]);
      const brim = disk([p[0], p[1], p[2] - 0.1], -0.32, 0.98, 0.075, 0.07);
      return both([soft(soft(dome, ridge, 0.1), brim, 0.08), C.gold], [box(p, [0, 0.02, 0.86], [0.2, 0.15, 0.1], 0.06), C.white], [max(box(p, [0, 0.02, 0.97], [0.035, 0.1, 0.03], 0.02), -9), C.leaf], [box(p, [0, 0.02, 0.97], [0.1, 0.035, 0.03], 0.02), C.leaf]);
    },
    beanie(p) {
      const turn = atan2(p[2], p[0]); const rib = 0.022 * cos(turn * 26);
      const cap = egg(p, [0, -0.26, 0], [0.8, 0.88, 0.8]); const cuff = disk(p, -0.4, 0.9, 0.2, 0.17) - rib;
      const fluff = 0.03 * sin(p[0] * 19) * sin(p[1] * 19) * sin(p[2] * 19 + 1);
      return both([max(cap, -0.42 - p[1]), C.sky], [cuff, C.white], [ball(p, [0, 0.74, 0], 0.27) - fluff, C.white]);
    },
    crown(p) {
      const turn = atan2(p[2], p[0]) + PI / 2; const n = 5; const a = turn / (2 * PI / n); const near = abs(a - round(a)) * 2; // 0 뾰족한 끝, 1 골짜기
      const high = 0.62 - 0.62 * pow(near, 0.9); const r = 0.72 + 0.12 * (p[1] + 0.4); const wall = hypot((hypot(p[0], p[2]) - r), 0) - 0.085;
      const body = max(wall, p[1] - high * 0.9 + 0.02, -0.5 - p[1]) * 0.72 - 0.025;
      let gems = [9, C.red]; const tip = [9, C.gold];
      for (let i = 0; i < n; i += 1) { const w = (i / n) * 2 * PI - PI / 2; const x = cos(w); const z = sin(w); tip[0] = min(tip[0], ball(p, [x * 0.83, 0.58, z * 0.83], 0.115)); const g = ball(p, [x * 0.81, -0.2, z * 0.81], 0.115); if (g < gems[0]) gems = [g, [C.red, C.sky, C.mint, C.pink, C.violet][i]]; }
      return both([soft(body, ring(p, -0.5, 0.73, 0.1), 0.06), C.gold], [tip[0], C.amber], gems);
    },
    wizard(p) {
      const bend = 0.16 * clamp((p[1] - 0.1) * 1.2) ** 2 * 3; const q = [p[0] - bend, p[1], p[2]];
      const body = cone(q, -0.5, 1.0, 0.66, 0.07, 0.06); const brim = disk([p[0], p[1] + 0.05 * hypot(p[0], p[2]) ** 2, p[2]], -0.5, 1.06, 0.09, 0.085);
      const star = (c, s) => { const x = p[0] - c[0]; const y = p[1] - c[1]; const w = atan2(x, y); const k = 2 * PI / 5; const m = abs(((w % k) + k * 1.5) % k - k / 2); const r = hypot(x, y); return max((r * cos(m - 0.0) - s * (0.52 + 0.5 * m)) * 0.8, abs(p[2] - c[2]) - 0.13) - 0.02; };
      return both([soft(body, brim, 0.1), C.violet], [disk(p, -0.36, 0.665, 0.1, 0.04), C.gold], [star([-0.1, 0.1, 0.48], 0.17), C.gold], [star([0.2, 0.47, 0.32], 0.105), C.gold]);
    },
    grad(p) {
      const q = turnY(p, PI / 4); const board = box(q, [0, 0.2, 0], [0.82, 0.07, 0.82], 0.055); const cap = cone(p, -0.5, 0.16, 0.62, 0.58, 0.08);
      const at = [0.86, 0.24, 0.42]; const cord = min(stick(p, [0, 0.29, 0], at, 0.032), stick(p, at, [at[0], -0.2, at[2]], 0.032));
      return both([soft(board, cap, 0.05), C.ink], [cord, C.gold], [cone([p[0] - at[0], p[1], p[2] - at[2]], -0.52, -0.16, 0.12, 0.06, 0.04), C.gold], [egg(p, [0, 0.29, 0], [0.1, 0.06, 0.1]), C.gold]);
    }
  };

  // 화면의 한 점에서 뒤로 나아가며 표면을 찾고, 왼쪽 위의 큰 빛으로 비춘다.
  const TILT = 0.2; const LIGHT = (() => { const v = [-0.45, 0.8, 0.62]; const n = hypot(...v); return v.map((x) => x / n); })();
  function shade(hat, x, y) {
    const eye = (z) => [x, y * cos(TILT) - z * -sin(TILT), z * cos(TILT) - y * sin(TILT)]; let z = 2;
    for (let i = 0; i < 110; i += 1) {
      const p = eye(z); const [d, color] = hat(p);
      if (d < 0.002) {
        const e = 0.004; const n = [0, 1, 2].map((k) => { const a = [...p]; const b = [...p]; a[k] += e; b[k] -= e; return hat(a)[0] - hat(b)[0]; }); const len = hypot(...n) || 1; n.forEach((v, k) => { n[k] = v / len; });
        const view = [0, sin(TILT), cos(TILT)]; const nl = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]; const nv = clamp(n[0] * view[0] + n[1] * view[1] + n[2] * view[2]);
        let hidden = 0; for (const s of [0.06, 0.13, 0.22]) hidden += max(0, s - hat([p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s])[0]) / s;
        const open = 1 - clamp(hidden / 3) * 0.55; const lit = clamp(0.5 + 0.5 * nl) ** 1.15 * open;
        const half = [LIGHT[0] + view[0], LIGHT[1] + view[1], LIGHT[2] + view[2]]; const hl = hypot(...half); const shine = clamp((n[0] * half[0] + n[1] * half[1] + n[2] * half[2]) / hl) ** 26 * 0.2 * open; const rim = (1 - nv) ** 3 * 0.16;
        return color.map((v) => { const c = v / 255; const dark = c ** 1.55 * 0.74; return clamp(dark + (c * 1.05 - dark) * clamp(lit * 1.12) + shine + rim * (1 - c * 0.4)); });
      }
      z -= d * 0.72; if (z < -2) return null;
    }
    return null;
  }

  // 가로세로 4배로 그린 뒤 줄여 가장자리를 부드럽게 한다.
  window.hat = function hat(name, size = 128) {
    const fine = 4; const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size; const ctx = canvas.getContext('2d'); const out = ctx.createImageData(size, size); const span = 1.62; // 소품은 칸의 62%를 채운다
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const sum = [0, 0, 0, 0];
      for (let j = 0; j < fine; j += 1) for (let i = 0; i < fine; i += 1) {
        const c = shade(HATS[name], ((x + (i + 0.5) / fine) / size * 2 - 1) * span, -((y + (j + 0.5) / fine) / size * 2 - 1) * span); if (c) { sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2]; sum[3] += 1; }
      }
      const at = (y * size + x) * 4; if (sum[3]) { for (let k = 0; k < 3; k += 1) out.data[at + k] = sum[k] / sum[3] * 255; out.data[at + 3] = sum[3] / fine ** 2 * 255; }
    }
    ctx.putImageData(out, 0, 0); return canvas.toDataURL('image/webp', 0.92);
  };
  window.hatNames = Object.keys(HATS);
})();
