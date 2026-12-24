'use strict';
// connections.json의 "sync" 목록을 읽는다. 어떤 연결 도구를 얼마마다 불러, 결과의 어느 칸을 제목과 본문으로 쓸지 적은 것이다.
const fs = require('node:fs');

const KINDS = { mail: '메일', chat: '메신저', event: '일정', text: '자료' };
const FIELDS = { mail: ['title', 'text', 'from', 'at', 'url'], chat: ['title', 'text', 'from', 'at', 'url'], text: ['title', 'text', 'from', 'at', 'url'], event: ['title', 'text', 'start', 'end', 'place', 'people', 'url'] };
const KEYS = ['id', 'label', 'kind', 'from', 'args', 'everyMin', 'items', 'map', 'detail', 'limit', 'firstDays', 'page'];
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const PATH = /^[\w가-힣-]+(\.[\w가-힣-]+)*$/;
// 기본값, 최소, 최대
const LIMITS = { everyMin: [10, 3, 1440], limit: [20, 1, 100], firstDays: [1, 0, 14] };
// 메신저를 다른 이름으로 적어 팀 정책을 비켜 가는 실수를 막는다.
const CHAT_TOOL = /chat|messenger|msgr/i;
const TOOL = /^(api|db|mcp)_[A-Za-z0-9_-]{1,120}$/;

function readRule(raw) {
  const check = (ok, why) => { if (!ok) throw new Error(why); };
  check(isObject(raw), '항목은 { } 모양이어야 해.');
  const unknown = Object.keys(raw).filter((k) => !KEYS.includes(k));
  check(!unknown.length, `모르는 칸이야: ${unknown.join(', ')}`);
  check(/^[a-z0-9][a-z0-9-]{0,40}$/.test(raw.id || ''), 'id는 영문 소문자, 숫자, 하이픈으로 적어 줘.');
  check(Object.hasOwn(KINDS, raw.kind), `kind는 ${Object.keys(KINDS).join(', ')} 중 하나야.`);
  check(TOOL.test(raw.from || ''), 'from에는 읽기 도구 이름(api_mail_list처럼)을 적어 줘.');
  const args = (v, at) => { check(v === undefined || (isObject(v) && Object.values(v).every((x) => ['string', 'number', 'boolean'].includes(typeof x))), `${at}의 값은 글, 숫자, true/false만 돼.`); return v || {}; };
  const map = (v, at, needed) => {
    check(isObject(v), `${at}이 필요해.`);
    const allowed = ['id', ...FIELDS[raw.kind]];
    for (const [k, p] of Object.entries(v)) check(allowed.includes(k) && typeof p === 'string' && PATH.test(p), `${at}.${k}를 확인해 줘. 쓸 수 있는 칸: ${allowed.join(', ')}, 값은 'body.text'처럼 적어.`);
    for (const k of needed) check(v[k], `${at}.${k}가 필요해.`);
    return v;
  };
  const number = (v, at) => { const [base, min, max] = LIMITS[at]; check(v === undefined || (Number.isInteger(v) && v >= min && v <= max), `${at}은(는) ${min}~${max} 사이야.`); return v ?? base; };
  check(raw.items === undefined || PATH.test(raw.items), "items는 'data.messages'처럼 목록이 있는 자리야.");
  const rule = {
    id: raw.id, label: String(raw.label || raw.id).slice(0, 60), kind: raw.kind, from: raw.from, args: args(raw.args, 'args'), items: raw.items || '',
    map: map(raw.map, 'map', raw.kind === 'event' ? ['id', 'title', 'start'] : ['id']),
    everyMin: number(raw.everyMin, 'everyMin'), limit: number(raw.limit, 'limit'), firstDays: number(raw.firstDays, 'firstDays'), detail: null, page: null
  };
  if (raw.detail !== undefined) {
    check(isObject(raw.detail) && TOOL.test(raw.detail.from || ''), 'detail.from에 한 건을 읽는 도구 이름을 적어 줘.');
    rule.detail = { from: raw.detail.from, args: args(raw.detail.args, 'detail.args'), map: map(raw.detail.map, 'detail.map', []) };
  }
  // 목록이 여러 쪽으로 나뉘어 올 때. 다음 쪽 표시를 돌려주는 곳은 next, 쪽 번호나 시작 위치로 부르는 곳은 start와 step.
  if (raw.page !== undefined) {
    const p = raw.page;
    check(isObject(p) && /^\w{1,60}$/.test(p.arg || ''), "page는 { \"arg\": \"cursor\", \"next\": \"data.nextCursor\" } 또는 { \"arg\": \"page\", \"start\": 1, \"step\": 1 } 모양이야.");
    check(p.next === undefined ? [p.start ?? 1, p.step ?? 1].every((n) => Number.isInteger(n) && n >= 0) && p.step !== 0 : PATH.test(p.next), 'page.next는 결과에서 다음 쪽 표시가 있는 자리, start와 step은 숫자야.');
    rule.page = p.next === undefined ? { arg: p.arg, start: p.start ?? 1, step: p.step ?? 1 } : { arg: p.arg, next: p.next };
  }
  check(raw.kind === 'chat' || ![rule.from, rule.detail?.from].some((name) => CHAT_TOOL.test(name || '')), '메신저 도구로 보여. kind를 chat으로 적어 줘(메신저는 팀 정책이 허용해야 켤 수 있어).');
  check(raw.kind === 'event' || rule.map.text || rule.detail?.map.text, 'map.text나 detail.map.text에 본문 칸을 적어 줘.');
  return rule;
}

// 파일 순서대로 읽고, 같은 id는 앞의 것(팀 파일)을 쓴다. 연결 자체의 오류는 연결 쪽에서 알려 주므로 여기서는 sync만 본다.
function loadRules(files) {
  const rules = new Map();
  const errors = [];
  for (const file of files) {
    let list;
    try { list = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).sync; } catch { continue; }
    if (list === undefined) continue;
    if (!Array.isArray(list)) { errors.push({ id: 'sync', reason: 'sync는 [ ] 목록이어야 해.' }); continue; }
    list.forEach((raw, i) => {
      try { const r = readRule(raw); if (!rules.has(r.id)) rules.set(r.id, r); } catch (e) { errors.push({ id: String(raw?.id || `${i + 1}번째`), reason: e.message }); }
    });
  }
  return { rules: [...rules.values()], errors };
}

const at = (value, path) => (path ? path.split('.').reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), value) : value);
module.exports = { loadRules, readRule, at, KINDS, FIELDS, PATH, TOOL, LIMITS };
