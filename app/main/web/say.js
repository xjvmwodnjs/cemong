'use strict';
// 읽은 페이지를 AI가 볼 글로. 처음 본 페이지는 전부(길면 나눠서), 같은 페이지에서 한 일 뒤에는 바뀐 줄만 보여 준다.
const { cleanPage } = require('../privacy/intake');
const PART = 8500;
const where = (url) => { try { const u = new URL(url); return `${u.host}${decodeURI(u.pathname).slice(0, 80)}`; } catch { return ''; } };
const PRIVATE = '사적인 내용이라 읽지 않았다.';
const blocked = (page) => Boolean(page && cleanPage(page).blocked);
const pageAt = (page) => { try { return blocked(page) ? new URL(page.url).host : where(page.url); } catch { return ''; } };
const SAID = { alert: '알림', confirm_yes: '확인 상자에 예라고 답함', confirm_no: '확인 상자가 떠서 아니오로 닫음', prompt: '글을 적으라는 상자가 떠서 닫음', file: '파일을 고르라는 창을 열려고 함' };

function parts(lines) {
  const out = [[]]; let size = 0;
  for (const l of lines) { const line = l.length > 1500 ? `${l.slice(0, 1500)}…` : l; if (size + line.length > PART && out.at(-1).length) { out.push([]); size = 0; } out.at(-1).push(line); size += line.length + 1; }
  return out;
}
function find(lines, word) {
  const want = word.toLowerCase().replace(/\s+/g, ''); const keep = new Set();
  lines.forEach((l, n) => { if (l.toLowerCase().replace(/\s+/g, '').includes(want)) for (let i = Math.max(0, n - 2); i <= Math.min(lines.length - 1, n + 3); i += 1) keep.add(i); });
  const out = []; let last = -1; for (const n of [...keep].sort((a, b) => a - b)) { if (last >= 0 && n > last + 1) out.push('…'); out.push(lines[n]); last = n; }
  return out;
}
// before가 있으면 그때와 달라진 것만
function tell(given, { before: was = null, part = 1, word = '' } = {}) {
  const cleaned = cleanPage(given);
  if (cleaned.blocked) return PRIVATE;
  const page = { ...given, lines: cleaned.lines };
  const old = was && cleanPage(was);
  const before = old && !old.blocked ? { ...was, lines: old.lines } : null;
  const head = [`페이지: ${page.title || '(제목 없음)'} (${where(page.url)})`, ...page.said.map((s) => `${SAID[s.kind] || '페이지의 말'}${s.text ? `: "${s.text}"` : ''}`), page.status >= 400 && `이 페이지는 오류 ${page.status}를 돌려줬다.`].filter(Boolean);
  if (word) { const hit = find(page.lines, word); return [...head, hit.length ? `"${word}"이(가) 있는 곳:` : `"${word}"은(는) 이 페이지에 없다.`, ...parts(hit)[0]].join('\n'); }
  if (before && before.url === page.url) {
    const had = new Set(before.lines); const has = new Set(page.lines);
    const fresh = page.lines.filter((l) => !had.has(l)); const left = before.lines.filter((l) => !has.has(l));
    if (!fresh.length && !left.length) return [...head, '화면은 아까와 같음'].join('\n');
    if (fresh.length + left.length <= Math.max(12, page.lines.length * 0.4)) return [...head, fresh.length && `바뀌었거나 새로 생긴 줄:\n${parts(fresh)[0].join('\n')}`, left.length && `사라진 줄: ${left.join(' / ').slice(0, 600)}`, '(나머지는 아까와 같음)'].filter(Boolean).join('\n');
  }
  const all = parts(page.lines); const n = Math.min(Math.max(1, part), all.length);
  return [...head, ...all[n - 1], all.length > 1 && `(${n}/${all.length}쪽. 이어 보려면 read에 "${n < all.length ? n + 1 : 1}", 찾으려면 read에 찾을 말)`].filter(Boolean).join('\n');
}
module.exports = { tell, where, pageAt, blocked, PRIVATE };
