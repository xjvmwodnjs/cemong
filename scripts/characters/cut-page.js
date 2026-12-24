/* 단색 배경 그림판을 칸마다 잘라 투명한 WebP로 만든다. cut.js가 숨은 창에서 실행한다. */
'use strict';
const fs = require('fs');
const path = require('path');

const CELL = 512;

// 가장자리 픽셀의 가운뎃값으로 배경색을 정한다.
function backdrop(px, size) {
  const pick = [[], [], []];
  for (let i = 0; i < size; i += 3) {
    for (const at of [i, (size - 1) * size + i, i * size, i * size + size - 1]) for (let c = 0; c < 3; c += 1) pick[c].push(px[at * 4 + c]);
  }
  return pick.map((list) => list.sort((a, b) => a - b)[list.length >> 1]);
}

const gap = (px, at, b) => Math.hypot(px[at] - b[0], px[at + 1] - b[1], px[at + 2] - b[2]);

// 몸 안쪽에 갇힌 곳은 배경이 아니다(남색 화면의 가장자리처럼 우연히 배경과 비슷한 색). 진짜 배경이 비치는 틈만 남기고 채운다.
function fillInside(solid, dist, size, clear) {
  const seen = new Uint8Array(size * size);
  for (let first = 0; first < seen.length; first += 1) {
    if (solid[first] || seen[first]) continue;
    const list = [first]; seen[first] = 1; let edge = false; let open = 0;
    for (let k = 0; k < list.length; k += 1) {
      const i = list[k]; const x = i % size; const y = (i / size) | 0;
      if (x === 0 || y === 0 || x === size - 1 || y === size - 1) edge = true;
      if (dist[i] < clear) open += 1;
      for (const n of [x > 0 ? i - 1 : -1, x < size - 1 ? i + 1 : -1, y > 0 ? i - size : -1, y < size - 1 ? i + size : -1]) if (n >= 0 && !solid[n] && !seen[n]) { seen[n] = 1; list.push(n); }
    }
    if (!edge && open < 40) for (const i of list) solid[i] = 1;
  }
}

/* 배경과의 거리로 안쪽(확실한 캐릭터)을 먼저 정하고, 경계의 몇 픽셀은 가까운 안쪽 색을 기준으로
   얼마나 섞였는지 되짚어 투명도와 본래 색을 함께 구한다. 그래야 배경색이 테두리에 남지 않는다. */
function cutOut(image, size, { near = 26, far = 74, band = 4 } = {}) {
  const px = image.data; const b = backdrop(px, size); const total = size * size;
  const dist = new Float32Array(total);
  for (let i = 0; i < total; i += 1) dist[i] = gap(px, i * 4, b);
  const solid = new Uint8Array(total);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      if (dist[i] < far) continue;
      let ok = 1;
      for (let dy = -2; dy <= 2 && ok; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size || dist[ny * size + nx] < near) { ok = 0; break; }
      }
      solid[i] = ok;
    }
  }
  fillInside(solid, dist, size, near * 0.5);
  const out = new Uint8ClampedArray(px.length);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x; const o = i * 4;
      if (solid[i]) { out[o] = px[o]; out[o + 1] = px[o + 1]; out[o + 2] = px[o + 2]; out[o + 3] = 255; continue; }
      if (dist[i] < near * 0.5) continue;
      let r = 0; let g = 0; let bl = 0; let w = 0;
      for (let dy = -band; dy <= band; dy += 1) for (let dx = -band; dx <= band; dx += 1) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size || !solid[ny * size + nx]) continue;
        const k = 1 / (1 + dx * dx + dy * dy); const at = (ny * size + nx) * 4;
        r += px[at] * k; g += px[at + 1] * k; bl += px[at + 2] * k; w += k;
      }
      if (!w) continue; // 캐릭터에서 떨어진 얼룩은 버린다.
      const f = [r / w, g / w, bl / w]; const v = [f[0] - b[0], f[1] - b[1], f[2] - b[2]];
      const len = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] || 1;
      const a = Math.max(0, Math.min(1, ((px[o] - b[0]) * v[0] + (px[o + 1] - b[1]) * v[1] + (px[o + 2] - b[2]) * v[2]) / len));
      if (a < 0.04) continue;
      for (let c = 0; c < 3; c += 1) { const own = (px[o + c] - (1 - a) * b[c]) / a; out[o + c] = own * a + f[c] * (1 - a); }
      out[o + 3] = Math.round(a * 255);
    }
  }
  return new ImageData(out, size, size);
}

/* 그림에서 자리표를 읽는다. cx: 무게 중심, foot: 발바닥, top: 맨 위, neck: 머리 위 장식(잎·털·안테나)과 몸이 만나는 곳.
   엔진은 이 자리표로 자세마다 발과 중심을 맞추고, 장식만 따로 흔들며, 꽃을 얹는다. */
function measure(data, size) {
  const rows = []; let mass = 0; let sum = 0;
  for (let y = 0; y < size; y += 1) {
    let l = -1; let r = -1; let n = 0;
    for (let x = 0; x < size; x += 1) if (data.data[(y * size + x) * 4 + 3] > 128) { if (l < 0) l = x; r = x; n += 1; sum += x; }
    rows.push({ l, r, n }); mass += n;
  }
  const top = rows.findIndex((row) => row.n > 2); let foot = size - 1;
  while (foot > 0 && rows[foot].n <= 2) foot -= 1;
  const widest = Math.max(...rows.map((row) => row.n)); const solid = (x, y) => data.data[(y * size + x) * 4 + 3] > 128;
  // 몸통에서 위로 올라가며 가운데 덩어리의 폭을 잰다. 갑자기 가늘어지거나 끊기는 곳이 머리 장식의 밑동이다.
  let x = Math.round(sum / mass); let neck = top;
  for (let y = Math.round(top + (foot - top) * 0.6); y > top; y -= 1) {
    if (!solid(x, y)) { neck = y + 1; break; }
    let l = x; let r = x; while (l > 0 && solid(l - 1, y)) l -= 1; while (r < size - 1 && solid(r + 1, y)) r += 1;
    if (r - l < widest * 0.2) { neck = y + 1; break; }
    x = Math.round((l + r) / 2);
  }
  return { cx: Math.round(sum / mass), foot, top, neckX: x, neckY: neck,
    left: Math.min(...rows.filter((row) => row.n).map((row) => row.l)), right: Math.max(...rows.map((row) => row.r)) };
}

const toCanvas = (bitmap, x, y, size) => {
  const canvas = new OffscreenCanvas(size, size); const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bitmap, x, y, bitmap.cell, bitmap.cell, 0, 0, size, size);
  return { canvas, ctx };
};

// 그림판 한 장(가로세로 grid칸)을 잘라 이름마다 저장한다.
async function slice(file, names, outDir, { grid = 2, size = CELL, quality = 0.92 } = {}) {
  const bitmap = await createImageBitmap(new Blob([fs.readFileSync(file)]));
  bitmap.cell = bitmap.width / grid; const result = {};
  fs.mkdirSync(outDir, { recursive: true });
  for (let i = 0; i < names.length; i += 1) {
    if (!names[i]) continue; // 쓰지 않는 칸
    const { canvas, ctx } = toCanvas(bitmap, (i % grid) * bitmap.cell, Math.floor(i / grid) * bitmap.cell, CELL);
    const cut = cutOut(ctx.getImageData(0, 0, CELL, CELL), CELL);
    ctx.putImageData(cut, 0, 0);
    let done = canvas;
    if (size !== CELL) { done = new OffscreenCanvas(size, size); const small = done.getContext('2d'); small.imageSmoothingQuality = 'high'; small.drawImage(canvas, 0, 0, size, size); }
    const blob = await done.convertToBlob({ type: 'image/webp', quality });
    fs.writeFileSync(path.join(outDir, names[i] + '.webp'), Buffer.from(await blob.arrayBuffer()));
    result[names[i]] = measure(cut, CELL);
  }
  return result;
}

module.exports = { slice };
