'use strict';
// AI 없이 글을 읽고 어느 과제의 어떤 기록인지 짐작한다. 짐작일 뿐이라 저장하기 전에 언제나 사람이 본다.
const { createHash } = require('node:crypto');
const { cut, oneLine } = require('./schema');
const { words: ours } = require('../site');

const squash = (v) => String(v || '').normalize('NFC').toLowerCase().replace(/[\s·_\-–—/\\.,:;'"()[\]{}<>|#]+/g, '');
const KIND_WORDS = [
  ['milestone', /마일스톤|이정표|(?:까지|에)\s?(?:출하|납품|양산|완료)\s?(?:예정|목표)/],
  ['decision', /결정|확정|합의|하기로|승인(?:됨|받|완료)|채택|결론/],
  ['risk', /위험|리스크|지연|늦어|밀릴|불량|이상\s?(?:발생|있|함)|문제|실패|초과|부족|막힘|막혀|우려|차질/],
  ['ask', /요청|부탁|문의|회신|확인\s?(?:필요|바람|부탁)|검토\s?(?:필요|요청)|언제|가능한지|주세요|바랍니다|달라고|\?/],
  ['meeting', /회의|미팅|간담|리뷰\s?(?:회|미팅)|콜\s?미팅/],
  ['result', /완료|끝남|끝냄|끝났|결과|측정값|통과|합격|정상|해결|납품함|출하함|나왔/],
  ['progress', /진행|착수|시작|준비\s?중|작업\s?중|하는\s?중|예정/]
];
function guessKind(text, fallback = 'note') {
  const s = String(text || '').slice(0, 600);
  if (/^(?:RE|FW|회신|전달)?\s*:?\s*회의록|회의\s?(?:록|결과|내용)/i.test(s.slice(0, 60))) return 'meeting';
  // 앞에 나온 말일수록 그 글의 뜻에 가깝다. 같은 자리면 위의 것을 고른다.
  let best = null;
  for (const [kind, words] of KIND_WORDS) {
    const at = [words.exec(s)?.index, ...(ours().kinds[kind] || []).map((w) => s.indexOf(w))].filter((n) => n >= 0); // 뒤의 것은 우리 팀 낱말(site/words.json)
    if (at.length && (!best || Math.min(...at) < best.at - 12)) best = { kind, at: Math.min(...at) };
  }
  return best?.kind || fallback;
}

// 글에 나온 과제를 찾는다. 이름과 별칭이 그대로 들어 있으면 확실, 고객 이름만 같으면 짐작.
function matchProjects(text, projects) {
  const s = squash(text);
  if (!s) return [];
  const found = [];
  for (const p of projects) {
    let score = 0;
    for (const name of [p.name, ...(p.aliases || [])]) { const n = squash(name); if (n.length >= 2 && s.includes(n)) score = Math.max(score, 100 + n.length); }
    if (!score) {
      const words = String(p.name).split(/\s+/).map(squash).filter((w) => w.length >= 2);
      const hit = words.filter((w) => s.includes(w));
      if (words.length >= 2 && hit.length >= 2) score = 40 + Math.round((hit.length / words.length) * 40);
      else if (p.customer && squash(p.customer).length >= 2 && s.includes(squash(p.customer))) score = 20;
    }
    if (score) found.push({ project: p, score, sure: score >= 100 });
  }
  return found.sort((a, b) => b.score - a.score || (b.project.updatedAt || '').localeCompare(a.project.updatedAt || ''));
}
// "#고객A샘"처럼 앞부분만 적어도 찾는다.
function completeProjects(part, projects, limit = 6) {
  const s = squash(part);
  const live = projects.filter((p) => p.stage !== 'done');
  if (!s) return live.slice(0, limit);
  const rank = (p) => Math.min(...[p.name, ...(p.aliases || []), p.customer || ''].map((n, i) => { const v = squash(n); const at = v.indexOf(s); return at < 0 ? 99 : at + (i ? 0.5 : 0); }));
  return projects.map((p) => [rank(p), p]).filter(([r]) => r < 99).sort((a, b) => a[0] - b[0] || (a[1].stage === 'done') - (b[1].stage === 'done')).slice(0, limit).map(([, p]) => p);
}

// "내일", "금요일", "12/30까지"를 날짜로. 애매하면 비운다.
function guessDay(text, today) {
  const s = String(text || '');
  const base = new Date(`${today}T00:00:00Z`);
  const plus = (n) => new Date(base.getTime() + n * 86400000).toISOString().slice(0, 10);
  let m = /(20\d{2})\s?[-./년]\s?(\d{1,2})\s?[-./월]\s?(\d{1,2})/.exec(s);
  const make = (y, mo, d) => { const v = new Date(Date.UTC(y, mo - 1, d)); return v.getUTCMonth() === mo - 1 && v.getUTCDate() === d ? v.toISOString().slice(0, 10) : null; };
  if (m) return make(+m[1], +m[2], +m[3]);
  m = /(?<![\d.])(\d{1,2})\s?월\s?(\d{1,2})\s?일/.exec(s) || /(?<![\d./-])(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])(?=\s?(?:\(|까지|에|전|부터|이전|이후|일정|마감|납품|출하|예정|회신|,|$))/.exec(s); // "비율 3/4"는 날짜가 아니다
  if (m) { const v = make(base.getUTCFullYear(), +m[1], +m[2]); return v && Date.parse(v) < base.getTime() - 120 * 86400000 ? make(base.getUTCFullYear() + 1, +m[1], +m[2]) : v; }
  if (/오늘/.test(s)) return today;
  if (/내일/.test(s)) return plus(1);
  if (/모레/.test(s)) return plus(2);
  m = /(다음\s?주|이번\s?주)?\s?([월화수목금토일])요일/.exec(s);
  if (m) {
    const want = '일월화수목금토'.indexOf(m[2]);
    const now = base.getUTCDay();
    if (m[1]?.startsWith('다음')) return plus(((want + 6) % 7) + 7 - ((now + 6) % 7));
    if (m[1]) return plus(((want + 6) % 7) - ((now + 6) % 7));
    return plus((want - now + 7) % 7);
  }
  return null;
}

// 한 줄 기록: "#고객A샘플 위험: 장비 점검으로 금요일까지 밀릴 듯" → 과제, 종류, 내용, 기한
const LABELS = { 진행: 'progress', 결정: 'decision', 결과: 'result', 회의: 'meeting', 메모: 'note', 위험: 'risk', 리스크: 'risk', 요청: 'ask', 질문: 'ask', 마일스톤: 'milestone', 이정표: 'milestone', 일정: 'milestone' };
function parseLine(input, projects, today) {
  const raw = String(input || '').trim();
  if (!raw.startsWith('#')) return null;
  const s = raw.slice(1).trimStart();
  // 과제 이름에는 빈칸이 있을 수 있으므로, 앞에서부터 가장 길게 맞는 이름을 쓴다.
  let best = null;
  for (const p of projects) for (const name of [p.name, ...(p.aliases || [])]) {
    const want = squash(name);
    let seen = '';
    for (let i = 0; i < s.length && seen.length < want.length; i += 1) {
      seen += squash(s[i]);
      if (!want.startsWith(seen)) break;
      if (seen === want && (!best || want.length > best.size)) best = { project: p, size: want.length, end: i + 1 };
    }
  }
  let rest = best ? s.slice(best.end) : s.replace(/^\S+/, '');
  let project = best?.project || null;
  if (!best) { const some = completeProjects(/^\S+/.exec(s)?.[0] || '', projects, 2); if (some.length === 1) [project] = some; }
  rest = rest.replace(/^[\s:,-]+/, '');
  const label = /^([가-힣]{2,4})\s*[:：]\s*/.exec(rest);
  const kind = label && LABELS[label[1]];
  if (kind) rest = rest.slice(label[0].length);
  const text = rest.trim();
  const k = kind || guessKind(text, 'progress');
  return { project, text, kind: k, due: ['milestone', 'ask', 'risk'].includes(k) ? guessDay(text, today) : null, word: project ? '' : (/^\S+/.exec(s)?.[0] || '') };
}

// 메일의 인사말, 서명, 지난 메일 인용을 빼고 알맹이만 남긴다.
const HELLO = /^(?:안녕하(?:세요|십니까)|수고(?:하|많)|고생|감사합니다|감사드립니다|hi\b|hello|dear\b|best regards|regards|thanks|thank you|\[(?:이름|작성자|나)[A-Z]?\]\s?(?:님|책임님|프로님|드림|올림|배상)?[,.]?$)/i;
const QUOTED = /^(?:-{3,}\s*(?:original|원본|forwarded)|(?:보낸\s?사람|from)\s*[:：]|\d{4}년 .{0,40}(?:작성|wrote)\s*[:：]?|on .{5,80} wrote:|>)/i;
function gist(text, limit = 600) {
  const out = [];
  for (const rawLine of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const v = rawLine.replace(/\s+/g, ' ').trim();
    if (QUOTED.test(v) && out.length) break;
    if (!v || HELLO.test(v) || /^[-=_*~.\s]+$/.test(v)) continue;
    out.push(v);
    if (out.join('\n').length > limit) break;
  }
  return cut(out.join('\n'), limit);
}
const cleanTitle = (title) => oneLine(String(title || '').replace(/^(?:\s*(?:RE|FW|FWD|회신|전달)\s*[:：]\s*)+/i, ''), 100);

// 같은 메일을 여러 사람이 받아도 한 번만 쌓이게 하는 지문. 사람마다 다르게 가려지는 자리와 인용은 빼고 만든다.
function markOf(title, text) {
  const body = squash(gist(text, 1500).replace(/\[[^\]\n]{1,14}\]/g, ''));
  if (body.length < 30) return '';
  return createHash('sha256').update(`${squash(cleanTitle(title).replace(/\[[^\]\n]{1,14}\]/g, ''))}\n${body.slice(0, 500)}`).digest('hex').slice(0, 16);
}
module.exports = { squash, guessKind, matchProjects, completeProjects, guessDay, parseLine, gist, cleanTitle, markOf, LABELS };
