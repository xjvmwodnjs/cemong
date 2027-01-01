'use strict';
// 사내에서 만든 것을 두는 곳(site/). 틀은 밖에서 고쳐 통째로 바꿔 넣으므로, 사내 것은 모두 여기에 있어야 한다. 약속은 docs/SITE.md.
const fs = require('node:fs');
const path = require('node:path');

const SITE = path.join(__dirname, '..', '..', 'site');
const PROMPT_LIMIT = 3000;
const texts = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);
const pairs = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).filter(([k, x]) => k.trim() && typeof x === 'string' && x.trim()) : []);

const sitePath = (...parts) => path.join(SITE, ...parts);

// 우리 팀 낱말. 한 칸이 틀려도 나머지는 쓴다. 모양이 틀린 것은 problems로 알린다.
function readWords(file = sitePath('words.json')) {
  const empty = { say: new Map(), kinds: {}, final: [], apps: new Map(), places: new Map(), holidays: new Set(), columns: new Map(), forms: [], problems: [] };
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch (e) {
    return e.code === 'ENOENT' ? empty : { ...empty, problems: ['site/words.json을 읽지 못했어. 쉼표와 따옴표를 확인해 줘.'] };
  }
  const known = ['say', 'kinds', 'final', 'apps', 'places', 'holidays', 'columns', 'forms'];
  const problems = Object.keys(raw || {}).filter((k) => !k.startsWith('_') && !known.includes(k)).map((k) => `site/words.json에 모르는 칸이 있어: ${k}`);
  const days = texts(raw?.holidays); const bad = days.filter((d) => !/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(d));
  if (bad.length) problems.push(`site/words.json의 holidays는 "2027-01-01"처럼 적어 줘: ${bad.slice(0, 3).join(', ')}`);
  if (raw?.columns !== undefined && (!raw.columns || typeof raw.columns !== 'object' || Array.isArray(raw.columns) || pairs(raw.columns).length !== Object.keys(raw.columns).length)) problems.push('site/words.json의 columns는 { "칸 이름": "보일 이름" }으로 적어 줘.');
  return {
    say: new Map(pairs(raw?.say).map(([k, v]) => [k.trim(), v.trim()])),
    kinds: Object.fromEntries(Object.entries(raw?.kinds || {}).map(([k, v]) => [k, texts(v)])),
    final: texts(raw?.final), // 짧은 글자 하나는 보통 낱말까지 막는다
    apps: new Map(pairs(raw?.apps).map(([k, v]) => [k.trim().toLowerCase(), v.trim()])),
    places: new Map(pairs(raw?.places).map(([k, v]) => [k.trim(), v.trim()])), // 고객·지사 이름 → 도시나 나라. 시차를 물을 때 쓴다
    holidays: new Set(days.filter((d) => !bad.includes(d))), // 쉬는 날. 영업일과 회의 시간을 셀 때 뺀다
    columns: new Map(pairs(raw?.columns).map(([k, v]) => [columnKey(k.trim()), v.trim()])),
    forms: pairs(raw?.forms).slice(0, 30).map(([title, prompt]) => ({ title: title.trim().slice(0, 30), prompt: prompt.trim().slice(0, 300) })), // 대화창 "할 수 있는 일"에 뜨는 우리 팀 말 틀. 바뀌는 곳은 [고객]처럼
    problems
  };
}
// 팀이 함께 쓰는 외운 일(site/learned.json). 설정의 "팀에 나눌 글로 복사"가 주는 모양 그대로다. 잘못된 것은 빼고 알린다.
const DO = new Set(['click', 'double', 'type', 'add', 'cells', 'choose', 'check', 'uncheck', 'key', 'scroll', 'wait']);
const word = (v, most) => v === undefined || (typeof v === 'string' && v.length <= most);
const goodStep = (s) => Boolean(s) && typeof s === 'object' && (typeof s.open === 'string' ? /^[A-Za-z0-9_.-]{1,40}$/.test(s.open)
  : DO.has(s.do) && Boolean(s.app) && Boolean(s.title) && word(s.app, 60) && word(s.title, 200) && word(s.target, 200) && word(s.text, 300) && word(s.ask, 30) && word(s.site, 200) && (s.options === undefined || (Array.isArray(s.options) && s.options.length <= 20 && s.options.every((o) => typeof o === 'string' && o.length <= 40))));
function readLearned(file = sitePath('learned.json')) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch (e) { return { items: [], problems: e.code === 'ENOENT' ? [] : ['site/learned.json을 읽지 못했어. 쉼표와 따옴표를 확인해 줘.'] }; }
  const items = []; const problems = [];
  for (const r of Array.isArray(raw?.jobs) ? raw.jobs : []) {
    const bad = typeof r?.name !== 'string' || !/^[가-힣A-Za-z0-9][가-힣A-Za-z0-9 ._-]{1,19}$/.test(r.name) ? '이름은 2~20자' : !Array.isArray(r.steps) || !r.steps.length || r.steps.length > 40 ? '단계는 1~40개' : r.steps.findIndex((s) => !goodStep(s)) + 1;
    if (bad) problems.push(`site/learned.json의 "${String(r?.name ?? '').slice(0, 20)}": ${typeof bad === 'number' ? `${bad}번째 단계의 모양이 틀렸어` : bad}`);
    else items.push({ name: r.name.trim(), steps: r.steps.map((s) => (s.open ? { open: s.open, ...(s.had === true ? { had: true } : {}) } : Object.fromEntries(['app', 'title', 'site', 'born', 'do', 'target', 'hand', 'text', 'ask', 'options'].filter((k) => s[k] !== undefined).map((k) => [k, k === 'app' ? s[k].toLowerCase() : s[k]])))) });
  }
  return { items, problems };
}
let jobs = null;
const learned = () => (jobs ||= readLearned());
let cached = null;
const words = () => (cached ||= readWords());

// 우리 팀 지시문. 길면 앞의 규칙을 잊는 모델이 많아 상한을 둔다.
function prompt(file = sitePath('prompt.txt')) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''); } catch { return ''; }
  return text.split(/\r?\n/).filter((l) => !l.startsWith('#!')).join('\n').trim().slice(0, PROMPT_LIMIT);
}

const columnKey = (key) => key.toLowerCase().replace(/[_-]/g, '');
module.exports = { SITE, sitePath, readWords, words, readLearned, learned, prompt, PROMPT_LIMIT, columnKey };
