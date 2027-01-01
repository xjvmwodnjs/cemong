'use strict';
// 처음 보는 형식에서 글자만 건진다. 형식을 아는 것이 아니라 안에 적힌 낱말을 모으는 것이라, 순서와 표는 모른다. 그래서 자료 앞에 그렇다고 적는다.
// 압축되거나 잠긴 자료는 우연히 글자처럼 보이는 것뿐이라, 흔한 글자가 섞였는지 보고 아니면 못 읽은 것으로 한다.
const { decodeBytes } = require('./mime');
const NOTE = '[글자만 건진 자료] 이 형식은 전부 읽는 길이 없어서 안에 적힌 글자만 모았음. 순서, 표, 숫자 값이 빠졌을 수 있음.';
const COMMON = new Set('이다는에을를의가고하지은도로서기사한리어아자정나시인대해그일보으부장스수전주라게면만성제안여과구공상있되들적원트용업개동모중내년월작경료신분발조생관합확완음설명번처리결차량방표목요청비진행방식력양불품치예비측정온도압');
const MOST = 2e6;
const [LEAST, LINES] = [40, 3];

const korean = (run) => { const own = run.match(/[가-힣]/g) || []; const known = own.filter((c) => COMMON.has(c)).length; return own.length >= 2 && known >= (own.length < 4 ? own.length : own.length * 0.45); };
// 낱말다운 것: 대소문자가 뒤섞이지 않고 모음이 있다. 짧은 것 하나뿐이면 우연일 수 있어 버린다
const word = (w) => (/^[a-z]+$|^[A-Z][a-z]+$|^[A-Z]+$/.test(w) && /[aeiouyAEIOUY]/.test(w));
const english = (run) => { const all = run.match(/[A-Za-z]{3,}/g) || []; const good = all.filter(word); return good.length >= all.length * 0.6 && (good.length >= 2 && / |_|[a-z][A-Z]/.test(run) || good.some((w) => w.length >= 6)) && (run.match(/[A-Za-z0-9 _.,:/()-]/g) || []).length >= run.length * 0.85; };
const fine = (run) => (/[가-힣]/.test(run) ? korean(run) : english(run));

function salvage(b) {
  const part = b.subarray(0, 60e6); const found = [];
  // 두 바이트로 적은 글(윈도우 프로그램 대부분). 홀수 자리에서 시작하는 것도 본다
  for (const shift of [0, 1]) for (const m of part.toString('utf16le', shift, shift + ((part.length - shift) & ~1)).matchAll(/[\x20-\x7e가-힣ㄱ-ㅣ·℃㎛±Ω-]{4,}/g)) if (fine(m[0].trim())) found.push([m.index * 2 + shift, m[0].trim()]);
  // 한 바이트로 적은 글과 UTF-8·완성형 한글
  // eslint-disable-next-line no-control-regex
  for (const m of part.toString('latin1').matchAll(/(?:[\x20-\x7e]|[\xea-\xed][\x80-\xbf]{2}|[\xb0-\xc8][\xa1-\xfe]){6,}/g)) { const text = decodeBytes(Buffer.from(m[0], 'latin1')).trim(); if (!text.includes('\ufffd') && fine(text)) found.push([m.index, text]); }
  found.sort((x, y) => x[0] - y[0]);
  const seen = new Set(); const out = []; let size = 0;
  for (const [, text] of found) { if (seen.has(text)) continue; seen.add(text); out.push(text); size += text.length; if (size > MOST) break; }
  // 큰 파일일수록 우연한 글자도 늘어난다
  return size >= Math.max(LEAST, part.length / 10000) && out.length >= LINES ? `${NOTE}\n${out.join('\n')}` : '';
}
module.exports = { salvage, NOTE };
