'use strict';
/* 업무 시스템(과제관리와 VOC를 쌓는 회사의 CRM)에 맞추는 표. site/crm.json을 읽어 검사한다. 적는 법은 docs/CRM.md.
   틀이 아는 것은 CE몽 쪽의 칸(아래 BUILT)뿐이다. 그쪽 시스템의 칸 이름, 꼭 적어야 하는 칸, 도구 이름은 모두 회사 안에서 이 표에 적는다. */
const fs = require('node:fs');
const { sitePath } = require('../site');

const STAGES = { ready: '준비', doing: '진행', hold: '멈춤', done: '끝' };
const LEVELS = { high: '높음', mid: '중간', low: '낮음' };
const STATES = { open: '진행 중', waiting: '답 기다림', closed: '해결' };
const BUILT = {
  project: { label: '과제', fields: { name: ['과제 이름'], customer: ['고객'], stage: ['단계', STAGES], due: ['기한'], goal: ['목표'], next: ['다음 일정'], risk: ['열린 위험'], recent: ['최근 기록'] }, title: 'name' },
  voc: { label: 'VOC', fields: { title: ['제목'], customer: ['고객'], project: ['과제'], category: ['분류'], severity: ['심각도', LEVELS], status: ['상태', STATES], due: ['기한'], next: ['다음 할 일'], text: ['내용'], log: ['진행 내용'] }, title: 'title' }
};
const LONG = new Set(['goal', 'risk', 'recent', 'text', 'log']);
const AS = ['text', 'number', 'list', 'date', 'date8', 'datetime'];
const OPS = { find: ['tool', 'args', 'items', 'id', 'name'], get: ['tool', 'args', 'item'], create: ['tool', 'args', 'put', 'id'], update: ['tool', 'args', 'put'], note: ['tool', 'args'] };
const FIELD = ['to', 'from', 'label', 'need', 'values', 'as', 'max', 'value', 'choices', 'same'];
const ID = /^[a-z][a-z0-9_]{0,30}$/;
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, most = 300) => typeof v === 'string' && Boolean(v.trim()) && v.length <= most;
const web = (v) => { try { return /^https?:$/.test(new URL(v.replace(/\{\w+\}/g, 'x')).protocol); } catch { return false; } };

// 그쪽 시스템이 아는 값 ↔ 우리 값. 표에는 doing처럼 적어도 되고 "진행"처럼 적어도 된다
function readValues(raw, options, bad) {
  if (raw === undefined) return null;
  if (!object(raw) || !Object.values(raw).every((v) => ['string', 'number', 'boolean'].includes(typeof v))) { bad('values는 { "진행": "In Progress" }처럼 적어 줘'); return null; }
  const code = (k) => (options ? Object.keys(options).find((c) => c === k || options[c] === k) : k);
  for (const k of Object.keys(raw)) if (options && !code(k)) bad(`values의 "${k}"는 모르는 값이야. 쓸 수 있는 것: ${Object.values(options).join(', ')}`);
  return new Map(Object.entries(raw).filter(([k]) => code(k)).map(([k, v]) => [code(k), v]));
}
function readField(key, raw, built, bad) {
  const f = typeof raw === 'string' ? { to: raw } : raw;
  if (!object(f) || !(str(f.to, 120))) { bad('to에 그쪽 칸 이름을 적어 줘'); return null; }
  for (const k of Object.keys(f)) if (!k.startsWith('_') && !FIELD.includes(k)) bad(`모르는 칸이 있어: ${k}`);
  const options = built?.[1] || null;
  if (!built && !str(f.label, 30)) bad('CE몽이 모르는 칸이니 label에 사람이 읽을 이름을 적어 줘');
  if (f.as !== undefined && !AS.includes(f.as)) bad(`as는 ${AS.join(', ')} 가운데 하나야`);
  if (f.choices !== undefined && !(Array.isArray(f.choices) && f.choices.length && f.choices.every((c) => str(c, 100)))) bad('choices는 고를 값의 목록이야');
  if (f.max !== undefined && !(Number.isInteger(f.max) && f.max > 0)) bad('max는 1 이상의 정수야');
  if (f.value !== undefined && !['string', 'number', 'boolean'].includes(typeof f.value)) bad('value에는 늘 같은 값 하나를 적어 줘');
  return { key, to: f.to.trim(), from: str(f.from, 120) ? f.from.trim() : f.to.trim(), label: str(f.label, 30) ? f.label.trim() : built?.[0] || key, need: f.need === true, values: readValues(f.values, options, bad), as: AS.includes(f.as) ? f.as : 'text',
    max: Number.isInteger(f.max) && f.max > 0 ? f.max : 0, ...(f.value !== undefined ? { value: f.value } : {}), options: Array.isArray(f.choices) ? Object.fromEntries(f.choices.map((c) => [c, c])) : options, same: f.same === true, long: LONG.has(key), own: !built };
}
function readCall(op, raw, bad) {
  if (raw === undefined) return null;
  if (!object(raw) || !str(raw.tool, 120)) { bad('tool에 연결의 도구 이름을 적어 줘'); return null; }
  for (const k of Object.keys(raw)) if (!k.startsWith('_') && !OPS[op].includes(k)) bad(`모르는 칸이 있어: ${k}`);
  if (raw.args !== undefined && !object(raw.args)) bad('args는 { "값 이름": "{id}" }처럼 적어 줘');
  for (const k of ['items', 'item', 'id', 'name', 'put']) if (raw[k] !== undefined && typeof raw[k] !== 'string') bad(`${k}에는 점으로 이어진 이름을 적어 줘`);
  if (op === 'find' && !str(raw.id, 120)) bad('목록에서 번호가 든 칸의 이름을 id에 적어 줘');
  if (op === 'create' && !str(raw.id, 120)) bad('만든 뒤 돌아오는 답에서 새 번호가 든 칸의 이름을 id에 적어 줘');
  return { tool: raw.tool.trim(), args: object(raw.args) ? raw.args : {}, items: raw.items || '', item: raw.item || '', id: raw.id || '', name: raw.name || '', put: raw.put || '' };
}
function readKind(kind, raw, bad) {
  const built = BUILT[kind];
  if (!object(raw)) { bad('{ } 안에 적어 줘'); return null; }
  for (const k of Object.keys(raw)) if (!k.startsWith('_') && !['label', 'new', 'open', 'fields', ...Object.keys(OPS)].includes(k)) bad(`모르는 칸이 있어: ${k}`);
  const calls = Object.fromEntries(Object.keys(OPS).map((op) => [op, readCall(op, raw[op], (why) => bad(`${op}: ${why}`))]));
  const given = object(raw.fields) ? Object.entries(raw.fields).filter(([k]) => !k.startsWith('_')) : Object.keys(built.fields).map((k) => [k, k]); // 칸을 아직 안 적었으면 아는 칸을 모두 보여 준다(복사해서 옮길 때)
  const fields = given.map(([k, v]) => { if (!ID.test(k)) { bad(`fields.${k}: 칸의 이름은 영문 소문자로 적어 줘`); return null; } return readField(k, v, k === 'key' ? ['연결 번호'] : built.fields[k], (why) => bad(`fields.${k}: ${why}`)); }).filter(Boolean);
  if (!fields.some((f) => f.key === built.title)) bad(`fields에 ${built.title}(${built.fields[built.title][0]})은(는) 꼭 있어야 해`);
  for (const k of ['new', 'open']) if (raw[k] !== undefined && !(str(raw[k], 1000) && web(raw[k]))) bad(`${k}는 https://로 시작하는 주소야`);
  return { kind, label: str(raw.label, 20) ? raw.label.trim() : built.label, title: built.title, fields, calls, newUrl: str(raw.new, 1000) && web(raw.new) ? raw.new : '', openUrl: str(raw.open, 1000) && web(raw.open) ? raw.open : '' };
}

const OFF = { on: false, name: '업무 시스템', connection: '', kinds: {}, problems: [] };
function readTable(file = sitePath('crm.json')) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch (e) { return e.code === 'ENOENT' ? OFF : { ...OFF, problems: ['site/crm.json을 읽지 못했어. 쉼표와 따옴표를 확인해 줘.'] }; }
  const problems = [];
  const bad = (where) => (why) => problems.push(`site/crm.json의 ${where}${why}`);
  if (!object(raw)) return { ...OFF, problems: ['site/crm.json은 { }로 시작해야 해.'] };
  for (const k of Object.keys(raw)) if (!k.startsWith('_') && !['name', 'connection', 'site', 'kinds', 'off'].includes(k)) bad('')(`모르는 칸이 있어: ${k}`);
  if (!str(raw.name, 20)) bad('')('name에 화면에 보일 이름을 적어 줘(20자까지)');
  if (raw.connection !== undefined && !str(raw.connection, 60)) bad('')('connection에는 connections.json의 연결 id를 적어 줘');
  if (raw.site !== undefined && !(str(raw.site, 1000) && web(raw.site))) bad('')('site는 https://로 시작하는 첫 화면의 주소야');
  const given = object(raw.kinds) ? raw.kinds : { project: {}, voc: {} };
  for (const k of Object.keys(given)) if (!BUILT[k] && !k.startsWith('_')) bad('kinds: ')(`${k}은(는) 몰라. project(과제관리)와 voc만 있어`);
  const connection = str(raw.connection, 60) ? raw.connection.trim() : '';
  const kinds = {};
  for (const k of Object.keys(BUILT)) {
    if (given[k] === undefined) continue;
    const t = readKind(k, given[k], bad(`${k} → `));
    if (!t) continue;
    if (connection && (t.calls.create || t.calls.update) && !(t.calls.find && t.calls.get)) bad(`${k} → `)('올리거나 고치려면 find(찾기)와 get(하나 읽기)도 적어 줘. 겹쳐 만들거나 남이 고친 것을 덮지 않으려면 먼저 읽어야 해');
    // 읽고 만들 수 있어야 직접 올린다. 아니면 적을 글을 만들어 주고 사람이 옮긴다
    kinds[k] = { ...t, direct: Boolean(connection && t.calls.find && t.calls.get && t.calls.create) };
  }
  return { on: raw.off !== true && str(raw.name, 20) && Object.keys(kinds).length > 0, name: str(raw.name, 20) ? raw.name.trim() : OFF.name, connection, site: str(raw.site, 1000) && web(raw.site) ? raw.site : '', kinds, problems };
}
let cached = null;
const table = () => (cached ||= readTable());
module.exports = { readTable, table, BUILT, STAGES, LEVELS, STATES };
