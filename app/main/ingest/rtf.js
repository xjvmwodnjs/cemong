'use strict';
// 서식 있는 글(.rtf). 아웃룩 메일의 본문도 이 모양일 때가 있다. 글꼴 목록과 그림은 버리고 글만 남긴다.
const SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'themedata', 'colorschememapping', 'datastore', 'latentstyles', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'fldinst']);
const SAY = { par: '\n', line: '\n', sect: '\n', page: '\n', row: '\n', tab: '\t', cell: '\t', emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', '~': ' ', _: '-' };

function rtfText(buffer) {
  const s = buffer.toString('latin1'); if (!s.startsWith('{\\rtf')) throw new Error('서식 있는 글이 아니야.');
  const page = Number(/\\ansicpg(\d+)/.exec(s)?.[1] || 949); const label = { 949: 'euc-kr', 932: 'shift_jis', 936: 'gbk', 950: 'big5', 65001: 'utf-8' }[page] || `windows-${page}`;
  let decoder; try { decoder = new TextDecoder(label); } catch { decoder = new TextDecoder('windows-1252'); }
  let out = ''; let bytes = []; const stack = []; let now = { skip: false, uc: 1, html: false }; let drop = 0;
  const flush = () => { if (bytes.length) { out += decoder.decode(Uint8Array.from(bytes)); bytes = []; } };
  const token = /\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([^a-zA-Z])|([{}])|([^\\{}\r\n]+)|[\r\n]+/g;
  for (let m; (m = token.exec(s));) {
    const [, word, number, hex, sign, brace, plain] = m;
    if (brace === '{') { flush(); stack.push(now); now = { ...now }; } else if (brace === '}') { flush(); now = stack.pop() || now; drop = 0; } else if (hex) { if (drop) drop -= 1; else if (!now.skip) bytes.push(parseInt(hex, 16)); } else if (word) {
      if (word === 'bin') { token.lastIndex += Math.max(0, Number(number) || 0); continue; }
      if (word === 'u' && number) { flush(); if (!now.skip) out += String.fromCharCode((Number(number) + 65536) % 65536); drop = now.uc; } else if (word === 'uc') now.uc = Number(number) || 0;
      else if (SKIP.has(word)) now.skip = true; else if (word === 'htmlrtf') { flush(); now.skip = number !== '0'; } else if (SAY[word] && !now.skip) { flush(); out += SAY[word]; }
    } else if (sign) { flush(); if (sign === '*') now.skip = true; else if (!now.skip) out += '\\{}'.includes(sign) ? sign : SAY[sign] || ''; } else if (plain) { const text = plain.slice(Math.min(drop, plain.length)); drop -= Math.min(drop, plain.length); if (text && !now.skip) { flush(); out += text; } }
  }
  flush();
  return out.replace(/[\t ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// 아웃룩이 서식 있는 본문을 줄여 담는 방식(LZFu)을 푼다.
const SEED = '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';
function unpackRtf(b) {
  const size = b.readUInt32LE(4); if (b.readUInt32LE(8) === 0x414c454d) return b.subarray(16, 16 + size); if (size > 50 * 1024 * 1024) throw new Error('본문이 너무 커.');
  const ring = Buffer.alloc(4096); ring.write(SEED, 'latin1'); let at = SEED.length; const out = Buffer.alloc(size); let n = 0; const put = (c) => { ring[at] = c; at = (at + 1) & 4095; if (n < size) out[n++] = c; };
  for (let p = 16; p < b.length && n < size;) { const flags = b[p++]; for (let bit = 0; bit < 8 && p < b.length && n < size; bit += 1) { if (!(flags & (1 << bit))) { put(b[p++]); continue; } const v = b.readUInt16BE(p); p += 2; let from = v >> 4; if (from === at) return out.subarray(0, n); for (let left = (v & 15) + 2; left > 0; left -= 1) { put(ring[from]); from = (from + 1) & 4095; } } }
  return out.subarray(0, n);
}
module.exports = { rtfText, unpackRtf };
