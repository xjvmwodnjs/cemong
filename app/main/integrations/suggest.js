'use strict';
// 사내 API의 결과 모양과 도구의 인자 이름을 보고 자동 수집(sync) 설정의 초안을 만든다. 사람이나 AI가 칸을 하나하나 맞추는 일을 줄인다.
// 짐작일 뿐이라 결과에는 늘 "왜 그렇게 봤는지"가 아니라 "어느 칸인지"만 담고, 값은 담지 않는다. 맞는지는 work.cmd try sync:id로 확인한다.
const { FIELDS, PATH } = require('../sync/rules');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const flat = (s) => String(s).toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
// 앞에 있을수록 먼저 고른다. 뒤쪽은 사내 시스템에서 흔한 줄임말이다(nm 이름, dt 일시, ttl·sj 제목, cn·cntn 내용). 이름 끝이 이 말로 끝나면 된다(mailSubject → subject).
const NAMES = {
  id: ['id', 'uid', 'key', 'no', 'seq', 'number', '번호', '아이디'],
  title: ['subject', 'title', '제목', 'summary', 'topic', 'ttl', 'titl', 'sj', 'name'],
  from: ['sendername', 'fromname', 'fromemailaddressname', 'sender', 'from', 'authorname', 'writername', 'author', 'writer', 'creator', '보낸사람', '작성자', 'sendnm', 'sendernm', 'sndrnm', 'fromnm', 'writernm', 'wrtrnm', 'regnm', 'rgstrnm'],
  at: ['receivedat', 'receiveddatetime', 'receiveddate', 'receivedtime', 'recvdate', 'recvdt', 'rcvdt', 'received', 'sentat', 'sentdatetime', 'sentdate', 'senddt', 'sendtime', 'createdat', 'created', 'createddate', 'regdate', 'regdt', 'date', 'datetime', 'timestamp', 'time', 'updatedat', 'updated', '날짜', '일시', 'rgstdt', 'crtdt', 'snddt'],
  text: ['bodycontent', 'bodytext', 'plaintext', 'body', 'contents', 'content', 'text', 'message', '본문', '내용', 'description', 'detail', 'cntn', 'cntnt', 'cont', 'cn'],
  start: ['startdatetime', 'startat', 'starttime', 'startdate', 'startdt', 'begindt', 'start', 'begin', 'from', '시작', 'strtdt', 'stdt', 'bgndt'],
  end: ['enddatetime', 'endat', 'endtime', 'enddate', 'enddt', 'end', 'finish', 'to', '끝', '종료', 'eddt', 'fnshdt'],
  place: ['locationdisplayname', 'location', 'place', 'room', 'roomname', '장소', '회의실', 'plcnm', 'roomnm'],
  people: ['attendees', 'participants', 'members', '참석자'],
  url: ['weblink', 'permalink', 'link', 'url', 'href', '주소']
};
const TIMES = ['at', 'start', 'end'];
const PREVIEW = /preview|snippet|excerpt|abstract|미리/i;
// 번호 칸은 낱말로 본다. mailId, mail_seq는 맞고 paid는 아니다. 묶음이나 사람의 번호는 그 항목의 번호가 아니다.
const words = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9가-힣]+/).filter(Boolean).map((w) => w.toLowerCase());
const OTHERS = /thread|conversation|parent|folder|box|user|sender|writer|author|group|dept|owner|calendar|change|session|space|project|status|type/i;
const timeLike = (v) => (typeof v === 'number' ? v > 1e9 : typeof v === 'string' && (/^\d{4}[-./]?\d{2}[-./]?\d{2}/.test(v) || /^\d{10,13}$/.test(v)) && v.length >= 8);

// 한 항목 안의 모든 칸을 'sender.name'처럼 편다. 목록은 통째로 한 칸이다.
function leaves(value, at = '', depth = 0) {
  if (!isObject(value) || depth > 3) return at ? [[at, value]] : [];
  const own = at && depth ? [[at, value]] : [];
  return [...own, ...Object.entries(value).flatMap(([k, v]) => { const next = at ? `${at}.${k}` : k; return PATH.test(next) ? leaves(v, next, depth + 1) : []; })];
}

function choose(field, cells, used) {
  let best = null;
  for (const [place, value] of cells) {
    if (used.has(place) || value === undefined) continue;
    const group = isObject(value);
    if (group) continue;
    if (field === 'people' ? false : Array.isArray(value)) continue;
    if (TIMES.includes(field) && value !== null && !timeLike(value)) continue;
    if (!TIMES.includes(field) && typeof value === 'boolean') continue;
    const parts = place.split('.');
    if (field === 'id') {
      const tail = words(place).at(-1);
      const rank = parts.length > 1 ? -1 : NAMES.id.findIndex((n) => tail === n || flat(place).endsWith(n) && n.length >= 3);
      const score = rank * 2 + (flat(place) === tail ? 0 : 5) + (OTHERS.test(place) ? 20 : 0) + (value === null || value === '' ? 30 : 0);
      if (rank >= 0 && (!best || score < best.score)) best = { place, score };
      continue;
    }
    const last = flat(parts.at(-1));
    const whole = flat(place);
    if (field === 'text' && PREVIEW.test(place)) continue;
    // 머리 이름만 맞는 안쪽 칸(start.dateTime, body.content)도 본다.
    const rank = NAMES[field].findIndex((n) => whole === n || last === n || (n.length >= 3 && last.endsWith(n)) || (parts.length > 1 && flat(parts[0]) === n && (TIMES.includes(field) || ['text', 'from', 'place'].includes(field))));
    if (rank < 0) continue;
    const exact = whole === NAMES[field][rank] || last === NAMES[field][rank];
    const inner = parts.length - 1;
    const wrong = field === 'from' && /address|mail|id$/i.test(parts.at(-1)) ? 6 : TIMES.includes(field) && /zone/i.test(place) ? 50 : field === 'text' && /type/i.test(parts.at(-1)) ? 50 : 0;
    const score = rank * 2 + (exact ? 0 : 5) + inner + wrong + (value === null || value === '' ? 1 : 0);
    if (score < 50 && (!best || score < best.score)) best = { place, score };
  }
  return best;
}

// 값 하나(한 건을 읽은 결과)에서 칸을 고른다.
function mapFields(value, kind, only) {
  const cells = leaves(value);
  const used = new Set();
  const map = {};
  let score = 0;
  for (const field of only || ['id', ...FIELDS[kind]]) {
    const hit = choose(field, cells, used);
    if (hit) { map[field] = hit.place; used.add(hit.place); score += 100 - hit.score; }
  }
  return { map, score };
}

// 여러 항목을 겹쳐 본다. 첫 항목에만 비어 있는 칸도 알아보기 위해서다.
function overlay(list) {
  const out = {};
  for (const item of list.slice(0, 5)) for (const [k, v] of Object.entries(isObject(item) ? item : {})) {
    if (out[k] === undefined || out[k] === null || out[k] === '') out[k] = v;
  }
  return out;
}

function lists(value, at = '', depth = 0) {
  if (Array.isArray(value)) return value.some(isObject) ? [{ items: at, item: overlay(value) }] : [];
  if (!isObject(value) || depth > 4) return [];
  return Object.entries(value).flatMap(([k, v]) => { const next = at ? `${at}.${k}` : k; return PATH.test(next) ? lists(v, next, depth + 1) : []; });
}

const NEXT = /^(?:next(?:_?(?:cursor|page_?token|token|key))?|cursor|continuation(?:_?token)?)$/i;
const nextPlace = (value) => leaves(value).find(([p, v]) => !Array.isArray(v) && !isObject(v) && NEXT.test(p.split('.').at(-1)) && !/^https?:/.test(String(v)))?.[0] || '';

// 목록을 준 응답 전체에서 목록 자리와 칸을 고른다. 못 찾으면 null.
function suggestList(value, kind) {
  const found = lists(value).map((l) => ({ ...l, ...mapFields(l.item, kind) })).sort((a, b) => b.score - a.score)[0];
  if (!found || !found.map.id) return null;
  return { items: found.items, map: found.map, next: nextPlace(value), item: found.item };
}

const params = (tool) => Object.entries(tool.parameters?.properties || {}).map(([name, p]) => ({ name, n: flat(name), p: p || {}, need: (tool.parameters.required || []).includes(name) }));
const SINCE = /^(?:since|from|after|begin|start)|(?:since|from|start|begin)(?:date|dt|time|at|datetime|day)?$/;
const UNTIL = /^(?:until|to|before|end)(?:date|dt|time|at|datetime|day)?$|(?:to|end)(?:date|dt|time|at|datetime|day)$/;
const COUNT = /^(?:limit|size|count|top|max|rows|perpage|pagesize|maxresults|maxcount|num)$|(?:limit|pagesize|count)$/;
const PAGE = /^(?:page|pageno|pagenumber|pageindex|pagenum)$/;
const CURSOR = /cursor|pagetoken|continuation/;

// 날짜를 적는 법은 회사마다 다르다. 설명이나 보기 값에 적힌 모양을 따른다.
function timeWord(base, p) {
  const hint = `${p.format || ''} ${p.pattern || ''} ${p.example || ''} ${p.description || ''}`;
  if (/y{4}m{2}d{2}(?:hh|_)|\b\d{14}\b/i.test(hint)) return `{${base}YmdHms}`;
  if (/y{4}m{2}d{2}|\b20\d{6}\b/i.test(hint)) return `{${base}Ymd}`;
  if (p.type === 'integer' || p.type === 'number') return /초|sec/i.test(hint) && !/밀리|milli/i.test(hint) ? `{${base}Sec}` : `{${base}Ms}`;
  if (/date(?!-?time)|y{4}-m{2}-d{2}(?!t)/i.test(hint) && !/date-?time/i.test(hint)) return `{${base}Date}`;
  return /date-?time/i.test(p.format || '') && !['since', 'now'].includes(base) ? `{${base}Iso}` : `{${base}}`;
}

// 도구의 인자에 무엇을 넣을지 정한다. 모르는 필수 값은 rest에 남겨 사람에게 묻는다.
function fillArgs(tool, kind) {
  const args = {};
  const rest = [];
  let page = null;
  for (const { name, n, p, need } of params(tool)) {
    if (CURSOR.test(n)) { if (!need) page = { arg: name, cursor: true }; else rest.push(name); }
    else if (PAGE.test(n)) page = { arg: name, start: p.default === 0 || p.minimum === 0 ? 0 : 1, step: 1 };
    else if (COUNT.test(n)) args[name] = Math.min(20, p.maximum || 20);
    else if (SINCE.test(n) && ['string', 'integer', 'number', undefined].includes(p.type)) args[name] = timeWord(kind === 'event' ? 'today' : 'since', p);
    else if (UNTIL.test(n) && ['string', 'integer', 'number', undefined].includes(p.type)) args[name] = timeWord(kind === 'event' ? 'nextweek' : 'now', p);
    else if (p.default !== undefined && need && ['string', 'number', 'boolean'].includes(typeof p.default)) args[name] = p.default;
    else if (need) rest.push(name);
  }
  return { args, rest, page };
}

// 읽기 도구들 가운데 목록을 주는 것과 한 건을 읽는 것을 가른다.
function plan(tools, kind) {
  const read = tools.filter((t) => t.risk === 'read');
  const word = kind === 'event' ? /list|calendar|event|schedule|일정|목록/i : /list|inbox|mails|messages|받은|목록|최신/i;
  const list = read.map((t) => ({ t, ...fillArgs(t, kind) })).filter((x) => !x.rest.length && !/\{/.test(x.t.path || ''))
    .sort((a, b) => Number(word.test(`${b.t.name} ${b.t.description}`)) - Number(word.test(`${a.t.name} ${a.t.description}`)) || Object.keys(b.args).length - Object.keys(a.args).length)[0];
  if (!list) return null;
  const one = read.filter((t) => t !== list.t).map((t) => ({ t, need: params(t).filter((x) => x.need) })).filter((x) => x.need.length === 1 && /id$|no$|key$|seq$|uid$|number$|번호$/.test(x.need[0].n))
    .sort((a, b) => Number(/get|read|detail|상세|한 건|본문/i.test(`${b.t.name} ${b.t.description}`)) - Number(/get|read|detail|상세|한 건|본문/i.test(`${a.t.name} ${a.t.description}`)))[0];
  return { list: list.t, args: list.args, page: list.page, one: one ? { tool: one.t, arg: one.need[0].name } : null };
}

// 목록 응답(과 한 건 응답)으로 sync 항목 하나를 만든다. nameOf는 앱에서 부르는 도구 이름을 준다. 빠진 칸은 missing에 적는다.
function buildRule({ id, label, kind, nameOf = (t) => t.name, how, listValue, oneValue }) {
  const got = suggestList(listValue, kind);
  if (!got) return { rule: null, missing: ['목록'] };
  const map = Object.fromEntries(Object.entries(got.map).filter(([k]) => k !== 'text' || !how.one || map2(oneValue, kind).text === undefined));
  const rule = { id, label, kind, from: nameOf(how.list), ...(Object.keys(how.args).length ? { args: how.args } : {}), ...(got.items ? { items: got.items } : {}), map };
  if (kind !== 'event' && !map.text && how.one) {
    const place = map2(oneValue, kind).text;
    if (place) rule.detail = { from: nameOf(how.one.tool), args: { [how.one.arg]: '{id}' }, map: { text: place } };
  }
  if (how.page?.cursor) { if (got.next) rule.page = { arg: how.page.arg, next: got.next }; } else if (how.page) rule.page = how.page;
  const must = kind === 'event' ? ['id', 'title', 'start'] : ['id', 'title'];
  const missing = must.filter((k) => !map[k]);
  if (kind !== 'event' && !map.text && !rule.detail) missing.push('text');
  return { rule, missing };
}
const map2 = (value, kind) => {
  if (!isObject(value)) return {};
  const direct = mapFields(value, kind, ['text']).map;
  if (direct.text) return direct;
  // 한 건을 { data: { … } }처럼 한 겹 싸서 주는 곳
  for (const [k, v] of Object.entries(value)) if (isObject(v)) { const m = mapFields(v, kind, ['text']).map; if (m.text) return { text: `${k}.${m.text}` }; }
  return {};
};
module.exports = { suggestList, plan, buildRule, fillArgs, mapFields };
