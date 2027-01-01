'use strict';
// 반도체 일에서 오가는 파일: 시험 결과(STDF), 배치 도면(GDSII), 글로 된 도면(DXF). 모양은 공개된 규격이고, 숫자는 요약해서 글로 만든다.
const { decodeBytes } = require('./mime');
const num = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(6))) : '');
const MOST_TESTS = 400;

const isStdf = (b) => b.length > 6 && b[2] === 0 && b[3] === 10 && ((b[0] === 2 && b[1] === 0) || (b[0] === 0 && b[1] === 2)) && b[5] >= 3 && b[5] <= 4;
// 시험 한 줄 한 줄은 수백만 개라, 항목마다 몇 번 재서 몇 번 벗어났고 값이 어디쯤인지로 줄인다. 시험한 사람 이름(OPER_NAM)은 읽지 않는다
function stdf(b) {
  const little = b[1] === 0; let p = 0; let end = 0; let at = 0;
  const has = (n) => at + n <= end;
  const u1 = () => (has(1) ? b[at++] : 0);
  const u2 = () => { if (!has(2)) { at = end; return 0; } const v = little ? b.readUInt16LE(at) : b.readUInt16BE(at); at += 2; return v; };
  const u4 = () => { if (!has(4)) { at = end; return 0; } const v = little ? b.readUInt32LE(at) : b.readUInt32BE(at); at += 4; return v; };
  const r4 = () => { if (!has(4)) { at = end; return NaN; } const v = little ? b.readFloatLE(at) : b.readFloatBE(at); at += 4; return v; };
  const cn = () => { const n = u1(); if (!n || !has(n)) return ''; const v = decodeBytes(b.subarray(at, at + n)).trim(); at += n; return v; };
  const tests = new Map(); const bins = { 1040: new Map(), 1050: new Map() }; const wafers = []; const soft = new Map(); let parts = 0; let bad = 0; let head = null; let total = null;
  const test = (id) => { let t = tests.get(id); if (!t) tests.set(id, t = { id, name: '', unit: '', lo: NaN, hi: NaN, n: 0, fail: 0, min: Infinity, max: -Infinity, sum: 0 }); return t; };
  for (; p + 4 <= b.length; p = end) {
    const size = little ? b.readUInt16LE(p) : b.readUInt16BE(p); const kind = b[p + 2] * 1000 + b[p + 3]; at = p + 4; end = Math.min(b.length, at + size);
    if (kind === 1010) { at += 15; head = { lot: cn(), part: cn(), node: cn(), tester: cn(), job: cn(), rev: cn(), sub: cn() }; }
    else if (kind === 15010) {
      const t = test(u4()); u1(); u1(); const flag = u1(); u1(); const v = r4(); const name = cn(); cn(); t.name ||= name;
      if (!(flag & 0x40) && flag & 0x80) t.fail += 1;
      if (!(flag & 0x12) && Number.isFinite(v)) { t.n += 1; t.sum += v; if (v < t.min) t.min = v; if (v > t.max) t.max = v; }
      if (has(12)) { const opt = u1(); at += 3; const lo = r4(); const hi = r4(); t.unit ||= cn(); if (!(opt & 0x50) && !Number.isFinite(t.lo)) t.lo = lo; if (!(opt & 0xa0) && !Number.isFinite(t.hi)) t.hi = hi; }
    } else if (kind === 15020) { const t = test(u4()); u1(); u1(); const flag = u1(); t.func = true; t.n += 1; if (flag & 0x80 && !(flag & 0x40)) t.fail += 1; }
    else if (kind === 10030) { u1(); u1(); u1(); const t = tests.get(u4()); at += 12; const name = cn(); if (t && name) t.name ||= name; }
    else if (kind === 5020) { u1(); u1(); const flag = u1(); u2(); u2(); const s = u2(); parts += 1; if (flag & 0x08) bad += 1; soft.set(s, (soft.get(s) || 0) + 1); }
    else if (kind === 1040 || kind === 1050) { const h = u1(); u1(); const id = u2(); const count = u4(); const pass = String.fromCharCode(u1()); const name = cn(); const was = bins[kind].get(id); if (h === 255 || !was) bins[kind].set(id, { id, count, pass, name }); else if (!was.all) was.count += count; if (h === 255) bins[kind].get(id).all = true; }
    else if (kind === 2020) { u1(); u1(); u4(); const n = u4(); u4(); u4(); const good = u4(); u4(); wafers.push({ id: cn(), n, good }); }
    else if (kind === 1030) { const h = u1(); u1(); const n = u4(); u4(); u4(); const good = u4(); if (h === 255) total = { n, good }; }
  }
  const all = [...tests.values()].sort((x, y) => y.fail - x.fail || x.id - y.id); const made = total?.n || parts; const good = total && total.good !== 0xffffffff ? total.good : parts - bad;
  const binText = (title, map) => (map.size ? `[${title}]\n${[...map.values()].sort((x, y) => y.count - x.count).map((v) => `${v.id}${v.name ? ` ${v.name}` : ''}: ${v.count}개${v.pass === 'P' ? ' (합격)' : ''}`).join('\n')}` : '');
  return [`[시험 결과(STDF) 요약]\n${[['로트', head?.lot], ['하위 로트', head?.sub], ['제품', head?.part], ['시험 프로그램', [head?.job, head?.rev].filter(Boolean).join(' ')], ['장비', head?.tester], ['시험한 수', made && `${made}개, 합격 ${good}개(${num(good / made * 100)}%)`]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')}`,
    wafers.length ? `[웨이퍼]\n${wafers.map((w) => `${w.id || '(이름 없음)'}: ${w.n}개${w.good !== 0xffffffff && w.n ? ` 중 합격 ${w.good}개(${num(w.good / w.n * 100)}%)` : ''}`).join('\n')}` : '',
    binText('하드 빈', bins[1040]), binText('소프트 빈', bins[1050].size ? bins[1050] : new Map([...soft].map(([id, count]) => [id, { id, count, name: '' }]))),
    all.length ? `[시험 항목] 벗어난 것이 많은 차례${all.length > MOST_TESTS ? `. ${all.length}개 가운데 ${MOST_TESTS}개` : ''}\n번호\t이름\t단위\t하한\t상한\t잰 횟수\t벗어남\t최소\t평균\t최대\n${all.slice(0, MOST_TESTS).map((t) => [t.id, t.name || (t.func ? '(기능 시험)' : ''), t.unit, num(t.lo), num(t.hi), t.n, t.fail, num(t.min), t.func ? '' : num(t.sum / t.n), num(t.max)].join('\t')).join('\n')}` : ''].filter(Boolean).join('\n\n');
}

const isGds = (b) => b.length > 10 && b.readUInt16BE(0) === 6 && b[2] === 0 && b[3] === 2;
// 그림 자체는 글로 옮길 수 없다. 어떤 셀이 있고, 어느 층을 쓰고, 무슨 글자가 적혀 있는지만 읽는다
function gds(b) {
  let lib = ''; let cell = null; let layer = -1; let more = 0; const cells = []; const layers = new Map(); const words = new Set();
  const word = (from, to) => b.toString('latin1', from, to).replace(/\0+$/, '').trim();
  for (let p = 0; p + 4 <= b.length;) {
    const size = b.readUInt16BE(p); if (size < 4) break;
    const kind = b[p + 2]; const end = Math.min(b.length, p + size); p += 4;
    if (kind === 0x02) lib = word(p, end);
    else if (kind === 0x06) { cell = { name: word(p, end), shapes: 0, uses: new Map() }; if (cells.length < 5000) cells.push(cell); else more += 1; }
    else if (kind === 0x0d && end - p >= 2) layer = b.readInt16BE(p);
    else if ((kind === 0x0e || kind === 0x16) && end - p >= 2) { const key = `${layer}/${b.readInt16BE(p)}`; layers.set(key, (layers.get(key) || 0) + 1); if (cell) cell.shapes += 1; }
    else if (kind === 0x12 && cell) { const name = word(p, end); cell.uses.set(name, (cell.uses.get(name) || 0) + 1); }
    else if (kind === 0x19 && words.size < 5000) words.add(word(p, end));
    p = end;
  }
  const used = new Set(cells.flatMap((c) => [...c.uses.keys()])); const top = cells.filter((c) => !used.has(c.name)).map((c) => c.name);
  return [`[배치 도면(GDSII) 요약] 그림은 읽지 못하고 이름과 글자만 읽었음\n라이브러리: ${lib}\n맨 위 셀: ${top.slice(0, 50).join(', ')}\n셀 ${cells.length + more}개, 층 ${layers.size}개`,
    `[층(번호/종류): 도형 수]\n${[...layers].sort((x, y) => parseInt(x[0], 10) - parseInt(y[0], 10)).slice(0, 1000).map(([k, n]) => `${k}: ${n}`).join('\n')}`,
    `[셀]\n${cells.slice(0, 1000).map((c) => `${c.name}: 도형 ${c.shapes}개${c.uses.size ? `, 안에 쓴 셀 ${[...c.uses].slice(0, 20).map(([n, k]) => (k > 1 ? `${n}×${k}` : n)).join(', ')}` : ''}`).join('\n')}`,
    words.size ? `[도면에 적힌 글자]\n${[...words].join('\n')}` : ''].filter(Boolean).join('\n\n');
}

const isDxf = (text) => /^\s*(?:999\r?\n[^\n]*\n\s*)*0\r?\n\s*SECTION\r?\n\s*2\r?\n/.test(text.slice(0, 2000));
function dxf(text) {
  const rows = text.split(/\r?\n/); const layers = new Map(); const words = []; const seen = new Set(); let kind = ''; let inside = false; let part = '';
  const put = (v) => { const t = v.replace(/\\P/g, '\n').replace(/\\[A-Za-z][^;\\{}]*;|[{}]|\\[LlOoKk]/g, '').replace(/%%c/gi, 'Ø').replace(/%%d/gi, '°').replace(/%%p/gi, '±').trim(); if (t && !seen.has(t)) { seen.add(t); words.push(t); } };
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const code = Number(rows[i].trim()); const v = rows[i + 1];
    if (code === 0) { if (part) { put(part); part = ''; } kind = v.trim(); if (kind === 'ENDSEC') inside = false; } else if (code === 2 && kind === 'SECTION') inside = /ENTITIES|BLOCKS/.test(v);
    else if (inside && code === 8) layers.set(v.trim(), (layers.get(v.trim()) || 0) + 1);
    else if (inside && /^(?:TEXT|MTEXT|ATTRIB|ATTDEF|DIMENSION|MULTILEADER)$/.test(kind) && (code === 1 || code === 3)) { part += v; if (code === 1 && kind !== 'MTEXT') { put(part); part = ''; } }
  }
  return [`[도면(DXF) 요약] 그림은 읽지 못하고 적힌 글자만 읽었음`, layers.size ? `[층: 도형 수]\n${[...layers].slice(0, 500).map(([k, n]) => `${k}: ${n}`).join('\n')}` : '', words.length ? `[도면에 적힌 글자]\n${words.join('\n')}` : ''].filter(Boolean).join('\n\n');
}
module.exports = { isStdf, stdf, isGds, gds, isDxf, dxf };
