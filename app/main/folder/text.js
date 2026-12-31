'use strict';
// 글 파일을 읽고 그대로 되쓰기. 글자 묶음(UTF-8, 옛 한글)과 줄 끝을 바꾸지 않아야, 한 줄을 고쳤는데 파일 전체가 바뀌는 일이 없다.
const MOST = 2 * 1024 * 1024;

let table = null; // 옛 한글(CP949)로 쓰는 표. Node에는 읽는 것만 있어 거꾸로 만들어 쓴다
function toOldKorean(text) {
  if (!table) {
    table = new Map(); const read = new TextDecoder('euc-kr');
    for (let a = 0x81; a <= 0xfe; a += 1) for (let b = 0x41; b <= 0xfe; b += 1) { const c = read.decode(Uint8Array.of(a, b)); if (c.length === 1 && c !== '\ufffd' && !table.has(c)) table.set(c, [a, b]); }
  }
  const out = [];
  for (const c of text) { if (c.charCodeAt(0) < 0x80) { out.push(c.charCodeAt(0)); continue; } const two = table.get(c); if (!two) return null; out.push(...two); }
  return Buffer.from(out);
}
function decode(buf) {
  if (buf.length > MOST) return { ok: false, error: '파일이 너무 커서(2MB 넘음) 고치지 않아. 명령으로 필요한 줄만 뽑아 볼 것.' };
  const marks = [['utf-8', [0xef, 0xbb, 0xbf]], ['utf-16le', [0xff, 0xfe]]];
  let [kind, skip] = ['', 0];
  for (const [name, mark] of marks) if (mark.every((b, i) => buf[i] === b)) [kind, skip] = [name, mark.length];
  if (!kind && buf.includes(0)) return { ok: false, binary: true, error: '글 파일이 아니라 내용을 볼 수 없어.' };
  let raw;
  if (kind) raw = new TextDecoder(kind, { ignoreBOM: true }).decode(buf.subarray(skip));
  else {
    kind = 'utf-8';
    try { raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); } catch {
      kind = 'cp949';
      try { raw = new TextDecoder('euc-kr', { fatal: true }).decode(buf); } catch { return { ok: false, binary: true, error: '글자를 알아볼 수 없는 파일이야.' }; }
    }
  }
  const crlf = (raw.match(/\r\n/g) || []).length; const lf = (raw.match(/\n/g) || []).length - crlf;
  if (crlf && lf) return { ok: true, text: raw, kind, bom: skip > 0, eol: '' }; // 섞여 있으면 있는 그대로 둔다
  return { ok: true, text: raw.replaceAll('\r\n', '\n'), kind, bom: skip > 0, eol: crlf ? '\r\n' : '\n' };
}
function encode(text, { kind = 'utf-8', bom = false, eol = '\n' } = {}) {
  const body = eol === '\r\n' ? text.replace(/\r?\n/g, '\r\n') : text;
  if (kind === 'cp949') { const old = toOldKorean(body); return old ? { ok: true, buf: old } : { ok: false, error: '이 파일은 옛 한글(CP949)로 적혀 있어서 그 글자를 넣을 수 없어. 다른 글자로 바꿀 것.' }; }
  if (kind === 'utf-16le') return { ok: true, buf: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(body, 'utf16le')]) };
  return { ok: true, buf: bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, 'utf8')]) : Buffer.from(body, 'utf8') };
}
// 명령이 낸 글. 프로그램마다 글자 묶음이 달라, 깨진 글자가 적은 쪽으로 읽는다.
function outputText(buf) {
  const [now, old] = ['utf-8', 'euc-kr'].map((kind) => new TextDecoder(kind).decode(buf));
  const broken = (t) => t.split('\ufffd').length;
  const text = broken(now) <= broken(old) ? now : old; // 긴 결과의 가운데를 잘라 한 글자가 깨져도 묶음은 바르게 고른다
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '').replace(/\r\n/g, '\n').replace(/^.*\r(?!\n)/gm, '');
}

// 카드에 보여 줄 바뀐 줄. 앞뒤로 같은 곳을 빼고, 남은 곳은 가장 긴 같은 줄을 맞춰 -와 +로 적는다.
function diff(before, after, { around = 2, most = 200 } = {}) {
  const a = before === null ? [] : before.split('\n'); const b = after === null ? [] : after.split('\n');
  let head = 0; while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0; while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
  const rows = [];
  if (x.length * y.length <= 400000) {
    const w = y.length + 1; const len = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { rows.push([' ', x[i]]); i += 1; j += 1; } else if (j >= y.length || (i < x.length && len[(i + 1) * w + j] >= len[i * w + j + 1])) { rows.push(['-', x[i]]); i += 1; } else { rows.push(['+', y[j]]); j += 1; }
    }
  } else rows.push(...x.map((t) => ['-', t]), ...y.map((t) => ['+', t]));
  const all = [...a.slice(Math.max(0, head - around), head).map((t) => [' ', t]), ...rows, ...a.slice(a.length - tail, a.length - tail + around).map((t) => [' ', t])];
  // 바뀐 곳에서 먼 같은 줄은 접는다.
  const near = all.map((_, i) => all.slice(Math.max(0, i - around), i + around + 1).some(([m]) => m !== ' '));
  const lines = []; let hidden = false;
  all.forEach(([m, t], i) => { if (near[i]) { if (hidden) lines.push('  ...'); hidden = false; lines.push(`${m} ${t}`); } else hidden = true; });
  return { lines: lines.slice(0, most), more: Math.max(0, lines.length - most), added: rows.filter(([m]) => m === '+').length, removed: rows.filter(([m]) => m === '-').length };
}
// 긴 줄은 바뀐 곳이 보이게 자른다. 앞이 똑같은 긴 줄의 끝만 바뀌면, 앞만 보여서는 무엇이 바뀌었는지 알 수 없다. cut: 바뀐 곳이 다 안 보이는 줄 수
function fit(lines, most = 1000) {
  const out = []; let cut = 0;
  const one = (line, other) => {
    if (line.length <= most) return line;
    const [mark, a, b] = [line.slice(0, 2), line.slice(2), (other || '').slice(2)];
    let from = 0; while (from < a.length && from < b.length && a[from] === b[from]) from += 1;
    let end = a.length; while (end > from && a.length - end < b.length - from && a[end - 1] === b[b.length - 1 - (a.length - end)]) end -= 1;
    if (line[0] === ' ') [from, end] = [0, 0];
    const start = from > 60 ? from - 40 : 0; const stop = Math.min(a.length, start + most);
    if (end > stop) cut += 1;
    return `${mark}${start ? `(앞 ${start}자 같음)...` : ''}${a.slice(start, stop)}${stop < a.length ? `...(${a.length - stop}자 더)` : ''}`;
  };
  for (let i = 0; i < lines.length;) {
    let j = i; while (lines[j]?.[0] === '-') j += 1;
    let k = j; while (lines[k]?.[0] === '+') k += 1;
    if (k === i) { out.push(one(lines[i])); i += 1; continue; }
    const [gone, came] = [lines.slice(i, j), lines.slice(j, k)];
    out.push(...gone.map((l, n) => one(l, came[n])), ...came.map((l, n) => one(l, gone[n]))); i = k;
  }
  return { lines: out, cut };
}
module.exports = { decode, encode, outputText, diff, fit, MOST };
