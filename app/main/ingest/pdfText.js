'use strict';
// PDF의 쪽에서 글자를 꺼낸다. 글꼴이 글자를 알려 주지 않거나 그림뿐인 쪽은 번호만 돌려주고, 그 쪽은 그림으로 읽는다(eyes.js).
const { openPdf, createReader } = require('./pdf');
const MOST_TEXT = 4e6;
const NAMES = { space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', minus: '−', period: '.', slash: '/', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`', braceleft: '{', bar: '|', braceright: '}', asciitilde: '~', bullet: '•', endash: '–', emdash: '—', quoteleft: '‘', quoteright: '’', quotedblleft: '“', quotedblright: '”', ellipsis: '…', degree: '°', plusminus: '±', multiply: '×', divide: '÷', mu: 'µ', Omega: 'Ω', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', copyright: '©', registered: '®', trademark: '™', periodcentered: '·', section: '§', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', sigma: 'σ', theta: 'θ', lambda: 'λ', lessequal: '≤', greaterequal: '≥', arrowright: '→', arrowleft: '←' };
const glyph = (name) => NAMES[name] ?? (/^[A-Za-z]$/.test(name) ? name : /^uni([0-9A-F]{4})/.test(name) ? String.fromCharCode(parseInt(name.slice(3, 7), 16)) : /^u([0-9A-F]{4,5})$/.test(name) ? String.fromCodePoint(parseInt(name.slice(1), 16)) : undefined);
const cp1252 = new TextDecoder('windows-1252'); const cp949 = new TextDecoder('euc-kr');
const num = (b) => b.reduce((n, c) => n * 256 + c, 0);
const wide = (b) => { let t = ''; for (let i = 0; i + 1 < b.length; i += 2) t += String.fromCharCode(b.readUInt16BE(i)); return t; };

// 글꼴이 들고 있는 번호 → 글자 표
function readMap(b) {
  const r = createReader(b); const map = new Map(); const widths = new Set(); let stack = [];
  for (let v; (v = r.next()) !== undefined;) {
    if (!v?.op) { stack.push(v); continue; }
    if (v.op === 'endcodespacerange') for (const s of stack) { if (s?.s) widths.add(s.s.length); } else if (v.op === 'endbfchar') { const list = stack.filter((x) => x?.s); for (let i = 0; i + 1 < list.length; i += 2) map.set(num(list[i].s), wide(list[i + 1].s)); } else if (v.op === 'endbfrange') {
      for (let i = stack.findIndex((x) => x?.s); i >= 0 && i + 2 < stack.length; i += 3) {
        const [from, to, at] = [num(stack[i].s), num(stack[i + 1].s), stack[i + 2]];
        for (let c = from; c <= to && c - from < 65536; c += 1) { if (Array.isArray(at)) { if (at[c - from]?.s) map.set(c, wide(at[c - from].s)); } else { const t = wide(at.s); map.set(c, t.slice(0, -1) + String.fromCharCode(t.charCodeAt(t.length - 1) + c - from)); } }
      }
    }
    stack = [];
  }
  return { map, width: widths.size === 1 ? [...widths][0] : 0 };
}

function createFont(pdf, dict) {
  const { get, bytes } = pdf; const f = get(dict) || {}; const type0 = f.Subtype === '/Type0'; const told = f.ToUnicode && bytes(get(f.ToUnicode)); const uni = told ? readMap(told) : null; const encoding = get(f.Encoding);
  const wides = new Map(); let base = type0 ? 1000 : 500; const step = type0 ? uni?.width || 2 : 1; let read = null;
  if (type0) {
    const own = get(get(f.DescendantFonts)?.[0]) || {}; base = Number(get(own.DW) ?? 1000); const w = get(own.W) || [];
    for (let i = 0; i < w.length;) { const c = get(w[i]); const x = get(w[i + 1]); if (Array.isArray(x)) { x.forEach((v, k) => wides.set(c + k, get(v))); i += 2; } else { for (let k = c; k <= x && k - c < 65536; k += 1) wides.set(k, get(w[i + 2])); i += 3; } }
    if (typeof encoding === 'string' && /UCS2|UTF16/.test(encoding)) read = (b) => wide(b); else if (typeof encoding === 'string' && /KSC/.test(encoding)) read = (b) => cp949.decode(b);
  } else {
    const first = Number(get(f.FirstChar) || 0); (get(f.Widths) || []).forEach((v, i) => wides.set(first + i, get(v))); const missing = get(get(f.FontDescriptor)?.MissingWidth); if (missing) base = missing;
    const names = new Map(); let c = 0; for (const v of get(encoding?.Differences) || []) { if (typeof v === 'number') c = v; else { names.set(c, glyph(String(v).slice(1))); c += 1; } }
    const symbol = /Symbol|Wingdings|ZapfDingbats/i.test(String(get(f.BaseFont)));
    const subset = !encoding && f.FontFile3; read = (b) => { const n = b[0]; return names.has(n) ? names.get(n) : symbol || subset ? undefined : cp1252.decode(b); };
  }
  return { decode(b) { const out = []; for (let i = 0; i < b.length; i += step) { const one = b.subarray(i, i + step); const code = num(one); const t = uni?.map.get(code) ?? (uni?.map.size && type0 ? undefined : read?.(one)); out.push({ text: t, w: (wides.get(code) ?? base) / 1000, space: step === 1 && code === 32 }); } return out; } };
}

const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
function readPage(pdf, page, fonts) {
  const { get, bytes } = pdf; let out = ''; let last = null; let good = 0; let bad = 0; let drawn = 0;
  function put(text, m, size, width) {
    const x = m[4]; const y = m[5]; const high = Math.max(1, Math.abs(size * Math.hypot(m[2], m[3]))); const along = Math.hypot(m[0], m[1]) || 1; const flat = Math.abs(m[1]) < Math.abs(m[0]);
    if (last && text) { const down = flat ? Math.abs(y - last.y) : Math.abs(x - last.x); const gap = flat ? x - last.end : 0; if (down > Math.max(high, last.high) * 0.5 || gap < -high * 3) out += down > high * 2.2 ? '\n\n' : '\n'; else if (gap > high * 1.6) out += '\t'; else if (gap > high * 0.18 && !/\s$/.test(out) && !/^\s/.test(text)) out += ' '; }
    if (text) { out += text; last = { x, y, end: x + width * along, high }; }
  }
  function run(data, resources, ctm, depth) {
    const r = createReader(data); let stack = []; const saved = []; let g = { ctm, font: null, size: 1, char: 0, word: 0, scale: 1, lead: 0, rise: 0 }; let tm = [1, 0, 0, 1, 0, 0]; let line = tm;
    const show = (b) => { if (!g.font || !b) return; const start = mul([1, 0, 0, 1, 0, g.rise], mul(tm, g.ctm)); let text = ''; let width = 0; for (const c of g.font.decode(b)) { if (c.text === undefined || /[\u0000-\u0008\u000e-\u001f\ufffd\ue000-\uf8ff]/.test(c.text)) { bad += 1; } else { good += /\s/.test(c.text) ? 0 : 1; text += c.text; } width += (c.w * g.size + g.char + (c.space ? g.word : 0)) * g.scale; } put(text, start, g.size, width); tm = mul([1, 0, 0, 1, width, 0], tm); };
    const move = (x, y) => { line = mul([1, 0, 0, 1, x, y], line); tm = line; };
    for (let v; (v = r.next()) !== undefined;) {
      if (!v?.op) { if (stack.length < 2000) stack.push(v); continue; }
      const s = stack; stack = []; if (out.length > MOST_TEXT) return;
      switch (v.op) {
        case 'q': saved.push(g); g = { ...g }; break; case 'Q': g = saved.pop() || g; break; case 'cm': if (s.length >= 6) g.ctm = mul(s, g.ctm); break;
        case 'BT': tm = line = [1, 0, 0, 1, 0, 0]; break; case 'Tm': if (s.length >= 6) tm = line = s.slice(0, 6); break;
        case 'Td': move(s[0] || 0, s[1] || 0); break; case 'TD': g.lead = -(s[1] || 0); move(s[0] || 0, s[1] || 0); break; case 'T*': move(0, -g.lead); break;
        case 'TL': g.lead = s[0] || 0; break; case 'Tc': g.char = s[0] || 0; break; case 'Tw': g.word = s[0] || 0; break; case 'Tz': g.scale = (s[0] ?? 100) / 100; break; case 'Ts': g.rise = s[0] || 0; break;
        case 'Tf': { const at = get(resources?.Font)?.[String(s[0]).slice(1)]; const key = at?.ref ?? at; if (at && !fonts.has(key)) fonts.set(key, createFont(pdf, at)); g.font = fonts.get(key) || null; g.size = s[1] || 1; break; }
        case 'Tj': show(s[0]?.s); break; case "'": move(0, -g.lead); show(s[0]?.s); break; case '"': g.word = s[0] || 0; g.char = s[1] || 0; move(0, -g.lead); show(s[2]?.s); break;
        case 'TJ': for (const one of Array.isArray(s[0]) ? s[0] : []) { if (one?.s) show(one.s); else if (typeof one === 'number') tm = mul([1, 0, 0, 1, -one / 1000 * g.size * g.scale, 0], tm); } break;
        case 'Do': { const x = get(get(resources?.XObject)?.[String(s[0]).slice(1)]); if (x?.dict?.Subtype === '/Image') drawn += 1; else if (x?.dict?.Subtype === '/Form' && depth < 8) { const inner = bytes(x); const m = get(x.dict.Matrix); if (inner) run(inner, get(x.dict.Resources) || resources, m ? mul(m.map(get), g.ctm) : g.ctm, depth + 1); } break; }
        case 'BI': { drawn += 1; const from = r.at(); const stop = data.indexOf('EI', from); let to = stop; while (to >= 0 && !(/\s/.test(String.fromCharCode(data[to - 1])) && (to + 2 >= data.length || /\s/.test(String.fromCharCode(data[to + 2]))))) to = data.indexOf('EI', to + 2); if (to < 0) return; r.jump(to + 2); break; }
        default:
      }
    }
  }
  const parts = [get(page.Contents)].flat().map((c) => bytes(get(c))).filter(Boolean);
  if (parts.length) run(Buffer.concat(parts.flatMap((p) => [p, Buffer.from('\n')])), page.Resources, [1, 0, 0, 1, 0, 0], 0);
  // 글자를 못 알아본 쪽, 그림만 있고 글이 거의 없는 쪽은 눈으로 봐야 한다.
  return { text: out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), blind: bad > (good + bad) * 0.2 || (good < 20 && (drawn > 0 || !good)) };
}
function pdfText(buffer) {
  const pdf = openPdf(buffer);
  if (pdf.locked === 'other') throw Object.assign(new Error('문서 보안'), { sealed: true, say: '회사 문서 보안(DRM)이 걸린 PDF라 내가 바로는 못 열어. 이 파일만 따로 저장해서 주거나 보안을 푼 파일을 줘.' });
  if (pdf.locked === 'copy') throw Object.assign(new Error('복사 금지'), { say: '암호를 걸거나 내용 복사를 막아 둔 PDF라 읽지 않아. 만든 사람에게 막지 않은 파일을 받아서 줘.' });
  if (pdf.locked) return { text: '', count: 0, blind: 'all' }; // 인쇄나 고치기만 막은 것. 암호를 풀지 않고, Windows가 보여 주는 쪽을 그림으로 읽는다
  if (!pdf.pages.length) return { text: '', count: 0, blind: 'all' };
  const fonts = new Map(); const blind = []; const texts = []; let size = 0;
  pdf.pages.forEach((page, i) => { if (size > MOST_TEXT) return; let r; try { r = readPage(pdf, page, fonts); } catch { r = { text: '', blind: true }; } if (r.blind) blind.push(i + 1); texts.push(r.blind ? '' : r.text); size += r.text.length; });
  return { pages: texts, count: pdf.pages.length, blind };
}
module.exports = { pdfText };
