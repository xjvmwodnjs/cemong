'use strict';
// 과제 장부의 말과 모양. 과제 하나에 기록이 쌓이고, 모든 변화는 사건 한 줄로 남는다. 글자 말고는 담지 않는다.
const { randomUUID } = require('node:crypto');
const { isValidId, isValidDate, isTimestamp } = require('../team/schema');

const STAGES = { ready: '준비', doing: '진행', hold: '멈춤', done: '끝' };
// track: 끝날 때까지 따라가야 하는 것(열림 → 끝)
const KINDS = {
  progress: { label: '진행' }, decision: { label: '결정' }, result: { label: '결과' }, meeting: { label: '회의' }, note: { label: '메모' },
  risk: { label: '위험', track: true }, ask: { label: '요청', track: true }, milestone: { label: '마일스톤', track: true }
};
const SOURCES = ['mail', 'chat', 'file', 'text', 'event', 'issue', 'direct'];
const LIMITS = { name: 60, alias: 40, aliases: 8, customer: 60, goal: 300, title: 100, text: 4000, tag: 20, tags: 8 };

// 사건의 종류와 그 사건이 바꿀 수 있는 칸. who는 fold.js가 읽을 때마다 다시 확인한다.
const PROJECT_FIELDS = ['name', 'aliases', 'customer', 'goal', 'stage', 'due', 'tags'];
const RECORD_FIELDS = ['project', 'kind', 'title', 'text', 'day', 'due', 'status', 'tags', 'from', 'reply', 'mark'];
const OPS = {
  'project.add': PROJECT_FIELDS, 'project.set': PROJECT_FIELDS, 'project.merge': ['into'], 'project.hide': [], 'project.show': [],
  'record.add': [...RECORD_FIELDS, 'created'], 'record.set': RECORD_FIELDS, 'record.hide': ['why', 'of'], 'record.show': [], 'record.thank': [], 'record.erase': []
};

// 글자 수를 자를 때 이모지 가운데를 끊지 않는다.
function cut(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\r\n?/g, '\n').trim();
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
}
const oneLine = (value, limit) => cut(typeof value === 'string' ? value.replace(/\s+/g, ' ') : '', limit);
const list = (value, max, limit) => (Array.isArray(value) ? [...new Set(value.map((v) => oneLine(v, limit)).filter(Boolean))].slice(0, max) : []);
const has = (o, k) => Object.hasOwn(o, k) && o[k] !== undefined;

// 과제. partial이면 준 칸만 본다(고치기).
function normalizeProject(input, { partial = false } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  const out = {};
  const want = (k) => !partial || has(src, k);
  if (want('name')) { out.name = oneLine(src.name, LIMITS.name); if (!out.name) errors.push('과제 이름을 적어 줘.'); }
  if (want('aliases')) out.aliases = list(src.aliases, LIMITS.aliases, LIMITS.alias).filter((v) => v !== out.name);
  if (want('customer')) out.customer = oneLine(src.customer, LIMITS.customer);
  if (want('goal')) out.goal = cut(src.goal, LIMITS.goal);
  if (want('stage')) {
    out.stage = Object.hasOwn(STAGES, src.stage) ? src.stage : 'doing';
    if (has(src, 'stage') && src.stage !== out.stage) errors.push(`단계는 ${Object.keys(STAGES).join(', ')} 가운데 하나야.`);
  }
  if (want('due')) { out.due = src.due || null; if (out.due && !isValidDate(out.due)) errors.push('과제 기한은 2026-12-24처럼 적어 줘.'); }
  if (want('tags')) out.tags = list(src.tags, LIMITS.tags, LIMITS.tag);
  return { ok: !errors.length, value: out, errors };
}

function normalizeRecord(input, { partial = false, today = '' } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  const out = {};
  const want = (k) => !partial || has(src, k);
  if (want('project')) { out.project = src.project; if (!isValidId(out.project)) errors.push('어느 과제의 기록인지 골라 줘.'); }
  if (want('kind')) {
    out.kind = Object.hasOwn(KINDS, src.kind) ? src.kind : 'note';
    if (has(src, 'kind') && src.kind !== out.kind) errors.push(`종류는 ${Object.keys(KINDS).join(', ')} 가운데 하나야.`);
  }
  if (want('text')) out.text = cut(src.text, LIMITS.text);
  if (want('title')) { out.title = oneLine(src.title, LIMITS.title) || oneLine(String(out.text || '').split('\n')[0], 60); if (!out.title) errors.push('무엇을 남길지 한 줄이라도 적어 줘.'); }
  if (want('day')) { out.day = src.day || today; if (!isValidDate(out.day)) errors.push('날짜는 2026-12-24처럼 적어 줘.'); }
  if (want('due')) { out.due = src.due || null; if (out.due && !isValidDate(out.due)) errors.push('기한은 2026-12-24처럼 적어 줘.'); }
  if (out.kind === 'milestone' && !partial && !out.due) errors.push('마일스톤에는 날짜가 있어야 해. 언제까지인지 적어 줘.');
  if (want('status')) out.status = partial ? (src.status === 'done' ? 'done' : 'open') : KINDS[out.kind].track ? (src.status === 'done' ? 'done' : 'open') : '';
  if (want('tags')) out.tags = list(src.tags, LIMITS.tags, LIMITS.tag);
  if (!partial || has(src, 'from')) out.from = SOURCES.includes(src.from) ? src.from : 'direct';
  if (has(src, 'reply') && isValidId(src.reply)) out.reply = src.reply;
  if (has(src, 'mark') && /^[\da-f]{16}$/.test(src.mark)) out.mark = src.mark;
  if (!partial && isTimestamp(src.created)) out.created = src.created;
  return { ok: !errors.length, value: out, errors };
}

const newId = () => randomUUID();
module.exports = { STAGES, KINDS, SOURCES, LIMITS, OPS, PROJECT_FIELDS, RECORD_FIELDS, normalizeProject, normalizeRecord, newId, cut, oneLine, isValidId, isValidDate, isTimestamp };
