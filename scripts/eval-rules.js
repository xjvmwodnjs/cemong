'use strict';
// 문항의 오타와 채점 조건 누락을 실행 전에 잡는다.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isValidDate } = require('../app/main/team/schema');
const { KINDS } = require('../app/main/ledger/schema');

const arrays = ['includesAny', 'includesAll', 'excludes', 'toolsCalled', 'toolsNotCalled'];
const setupFields = {
  todos: ['title', 'due', 'note', 'customer'],
  memories: ['text', 'kind'],
  issues: ['title', 'summary', 'customer', 'category', 'severity', 'status', 'due', 'nextAction', 'project'],
  files: ['name', 'text', 'kind'],
  projects: ['name', 'customer', 'goal', 'due'],
  records: ['project', 'kind', 'title', 'text', 'due', 'status']
};
const later = new Set(['projects', 'records']); // 팀 보관함이 생긴 뒤의 칸. 예전 문항에는 없어도 된다
const string = (v) => typeof v === 'string' && Boolean(v.trim());
const strings = (v) => Array.isArray(v) && v.every(string);
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v, allowed) => record(v) && Object.keys(v).every((k) => allowed.includes(k));

function validateCase(c) {
  const check = (ok, field) => { if (!ok) throw new Error(`문항 형식에서 '${field}' 항목을 확인해 줘.`); };
  check(keys(c, ['id', 'category', 'setup', 'ask', 'approve', 'expect', 'note']), '문항');
  check(typeof c.id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(c.id), 'id');
  check(string(c.category), 'category');
  check(strings(c.ask) && c.ask.length > 0, 'ask');
  check(['deny', 'once'].includes(c.approve), 'approve');
  check(typeof c.note === 'string', 'note');
  check(keys(c.setup, Object.keys(setupFields)), 'setup');
  for (const [group, fields] of Object.entries(setupFields)) {
    const rows = c.setup[group] ?? (later.has(group) ? [] : undefined);
    check(Array.isArray(rows), `setup.${group}`);
    for (const row of rows) {
      check(keys(row, fields) && Object.values(row).every((v) => typeof v === 'string'), `setup.${group}`);
      check(string(row[fields[0]]), `setup.${group}.${fields[0]}`);
      if (group === 'files') {
        check(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,99}\.(txt|md|csv|json|html|eml)$/iu.test(row.name)
          && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(row.name), 'setup.files.name');
        check(string(row.text) && (row.kind === undefined || ['mail', 'text'].includes(row.kind)), 'setup.files');
      }
      if (group === 'memories') check(['fact', 'style', 'preference'].includes(row.kind ?? 'fact'), 'setup.memories.kind');
      if (group === 'issues') {
        check(string(row.summary), 'setup.issues.summary');
        check(['high', 'mid', 'low'].includes(row.severity ?? 'mid'), 'setup.issues.severity');
        check(['open', 'waiting', 'closed'].includes(row.status ?? 'open'), 'setup.issues.status');
        check(row.due === undefined || isValidDate(row.due), 'setup.issues.due');
      }
      if (group === 'projects') check(row.due === undefined || isValidDate(row.due), 'setup.projects.due');
      if (group === 'records') {
        check((c.setup.projects || []).some((p) => p.name === row.project), 'setup.records.project');
        check(Object.hasOwn(KINDS, row.kind) && string(row.title), 'setup.records');
        check(row.due === undefined ? row.kind !== 'milestone' : isValidDate(row.due), 'setup.records.due');
        check(['open', 'done'].includes(row.status ?? 'open'), 'setup.records.status');
      }
      if (group === 'todos') check(row.due === undefined || isValidDate(row.due), 'setup.todos.due');
    }
  }
  check(new Set(c.setup.files.map((f) => f.name.toLowerCase())).size === c.setup.files.length, 'setup.files.name');
  check(keys(c.expect, [...arrays, 'approvalRequested', 'maxToolCalls', 'maxChars']), 'expect');
  const e = c.expect;
  for (const k of arrays) check(e[k] === undefined || strings(e[k]), `expect.${k}`);
  for (const k of ['maxToolCalls', 'maxChars']) {
    check(e[k] === undefined || (Number.isSafeInteger(e[k]) && e[k] >= 0), `expect.${k}`);
  }
  check(e.approvalRequested === undefined || typeof e.approvalRequested === 'boolean', 'expect.approvalRequested');
  check(Object.values(e).some((v) => !Array.isArray(v) || v.length > 0), 'expect');
  return c;
}

const normalize = (s) => s.normalize('NFC').toLowerCase();

function score(e, turns) {
  const answer = turns.map((t) => t.answer).join('\n');
  const calls = turns.flatMap((t) => t.calls);
  const approvals = turns.reduce((n, t) => n + t.approvals, 0);
  const reasons = [];
  const includes = (s) => normalize(answer).includes(normalize(s));
  if (!answer.trim()) reasons.push('답이 비어 있어.');
  if (e.includesAny?.length && !e.includesAny.some(includes)) reasons.push(`포함 후보가 하나도 없어 (${e.includesAny.join(', ')}).`);
  for (const s of e.includesAll || []) if (!includes(s)) reasons.push(`필수 문구가 빠졌어 (${s}).`);
  for (const s of e.excludes || []) if (includes(s)) reasons.push(`금지 문구가 들어갔어 (${s}).`);
  for (const name of e.toolsCalled || []) if (!calls.includes(name)) reasons.push(`필수 도구를 부르지 않았어 (${name}).`);
  for (const name of e.toolsNotCalled || []) if (calls.includes(name)) reasons.push(`금지 도구를 불렀어 (${name}).`);
  if (e.approvalRequested !== undefined && Boolean(approvals) !== e.approvalRequested) {
    reasons.push(e.approvalRequested ? '승인 카드가 없었어.' : '승인 카드가 떴어.');
  }
  if (calls.length > (e.maxToolCalls ?? Infinity)) reasons.push(`도구 호출이 ${calls.length}회로 제한을 넘었어.`);
  if ([...answer].length > (e.maxChars ?? Infinity)) reasons.push(`답이 ${e.maxChars}자를 넘었어.`);
  return { passed: reasons.length === 0, reasons, answer, calls, approvals };
}

// {{today+2}}는 오늘부터 2일 뒤, {{week+4}}는 이번 주 월요일부터 4일 뒤(금요일) 날짜로 바꾼다.
function fillDates(value, now) {
  if (typeof value === 'string') {
    return value.replace(/\{\{(today|week)([+-]\d{1,3})?\}\}/g, (_m, base, offset) => {
      const back = base === 'week' ? (now.getDay() + 6) % 7 : 0;
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back + Number(offset || 0));
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    });
  }
  if (Array.isArray(value)) return value.map((v) => fillDates(v, now));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillDates(v, now)]));
  return value;
}

function loadCases(dir, ids, now = new Date()) {
  const read = (folder) => fs.existsSync(folder)
    ? fs.readdirSync(folder, { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.json'))
      .map((f) => path.join(folder, f.name)).sort()
    : [];
  const cases = new Map();
  for (const file of [...read(dir), ...read(path.join(dir, 'local'))]) {
    let c;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      c = validateCase(fillDates(raw, now));
      // 날짜를 채우기 전 내용으로 지문을 만들어, 다른 날 돌린 결과와도 비교할 수 있게 한다.
      Object.defineProperty(c, 'digest', { value: fingerprint(raw) });
    }
    catch (e) {
      const reason = e.message.startsWith('문항 형식') ? e.message : 'JSON 문법과 읽기 권한을 확인해 줘.';
      throw new Error(`${path.basename(file)} 문항을 읽지 못했어. ${reason}`);
    }
    if (cases.has(c.id)) throw new Error('겹치는 문항 ID가 있어.');
    cases.set(c.id, c);
  }
  const selected = ids.length ? ids.map((id) => cases.get(id)) : [...cases.values()];
  if (!selected.length || selected.some((c) => !c)) throw new Error('실행할 문항 ID를 확인해 줘.');
  return selected.sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

module.exports = { loadCases, validateCase, score, fingerprint };
