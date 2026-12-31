'use strict';
const { columnLabel } = require('./columnNames');

const LIMIT = { blocks: 6, text: 1200, rows: 200, cells: 12, key: 60, cell: 300, rowButtons: 2, options: 12, fields: 8, hint: 80, value: 2000, label: 14 };
const VIEWS = ['list', 'table', 'time', 'bars', 'facts'];
const KINDS = ['text', 'long', 'number', 'date', 'choice', 'yesno'];
const FIELD_ID = /^[a-z][a-zA-Z0-9]{0,30}$/;
const isObject = (v) => Boolean(v) && Object.getPrototypeOf(v) === Object.prototype;
const scalar = (v) => typeof v === 'string' || Number.isFinite(v);
const fail = (where, why) => { throw new Error(`${where}${why}`); };

function shape(raw, keys, where) {
  if (!isObject(raw)) fail(where, '에는 객체를 넣어 줘.');
  const unknown = Object.keys(raw).filter((k) => !keys.includes(k));
  if (unknown.length) fail(where, `에 모르는 칸이 있어: ${unknown.join(', ')}`);
}
function string(v, max, where, required = false) {
  if (v === undefined && !required) return '';
  if (typeof v !== 'string' || (required && !v.trim())) fail(where, '에는 글을 적어 줘.');
  return v.trim().slice(0, max);
}
function keyName(value, where) {
  if (typeof value !== 'string' || !value.length) fail(where, '에는 칸 이름을 적어 줘.');
  return value.slice(0, LIMIT.key);
}
function list(v, min, max, where) {
  if (!Array.isArray(v) || v.length < min) fail(where, `에는 ${min ? `${min}개 이상의 ` : ''}목록을 넣어 줘.`);
  return v.slice(0, max);
}
function bool(v, where) {
  if (v !== undefined && typeof v !== 'boolean') fail(where, '에는 true나 false를 적어 줘.');
  return v ?? false;
}
function choice(v, values, fallback, where) {
  if (v === undefined) return fallback;
  if (!values.includes(v)) fail(where, `에는 ${values.join(', ')} 중 하나를 적어 줘.`);
  return v;
}

function cell(value) {
  if (Array.isArray(value) && value.every(scalar)) value = value.join(', ');
  if (typeof value === 'string') return value.slice(0, LIMIT.cell);
  return Number.isFinite(value) || typeof value === 'boolean' || value === null ? value : undefined;
}

// 카드와 도구 결과에 같은 줄·칸 상한을 적용한다.
function tidyRows(raw, { max = LIMIT.rows, allow = () => true, where = 'rows' } = {}) {
  return list(raw, 0, max, where).map((row, i) => {
    if (!isObject(row)) fail(`${where}[${i}]`, '에는 보통 객체를 넣어 줘.');
    const entries = new Map();
    for (const [key, value] of Object.entries(row)) {
      if (!allow(value)) continue;
      const clean = cell(value);
      const short = key.slice(0, LIMIT.key);
      if (clean !== undefined && !entries.has(short)) entries.set(short, clean);
      if (entries.size === LIMIT.cells) break;
    }
    return Object.fromEntries(entries);
  });
}

function columnsOf(rows, input, where = 'columns', labelFor = columnLabel) {
  if (input === undefined) return [...new Set(rows.flatMap(Object.keys))].map((key) => ({ key, label: labelFor(key) }));
  if (!isObject(input) && !Array.isArray(input)) fail(where, '에는 칸 이름 목록이나 이름표 객체를 넣어 줘.');
  const entries = Array.isArray(input) ? input.map((k) => [k, undefined]) : Object.entries(input);
  const columns = new Map();
  for (const [k, v] of entries) {
    const key = keyName(k, where);
    const label = v === undefined && Array.isArray(input) ? labelFor(key) : string(v, LIMIT.key, `${where}.${key}`, true);
    if (!columns.has(key)) columns.set(key, { key, label });
  }
  return [...columns.values()];
}

function button(raw, actions, where, row = false) {
  shape(raw, row ? ['id', 'label', 'value'] : ['id', 'label'], where);
  if (typeof raw.id !== 'string' || !actions.includes(raw.id)) fail(`${where}.id`, '에 맞는 actions 함수가 없어.');
  const label = string(raw.label, LIMIT.label, `${where}.label`, true);
  return { id: raw.id, label, ...(row ? { value: keyName(raw.value, `${where}.value`) } : {}) };
}
function rowsBlock(b, actions, at) {
  shape(b, ['type', 'rows', 'columns', 'title', 'group', 'as', 'rowButtons', 'total'], at);
  const rows = tidyRows(b.rows, { where: `${at}.rows` });
  const rowButtons = list(b.rowButtons === undefined ? [] : b.rowButtons, 0, LIMIT.rowButtons, `${at}.rowButtons`).map((v, i) => {
    const where = `${at}.rowButtons[${i}]`;
    const result = button(v, actions, where, true);
    if (!rows.every((r) => Object.hasOwn(r, result.value))) fail(`${where}.value`, `의 '${result.value}' 칸이 모든 줄에 있어야 해.`);
    return result;
  });
  if (b.total !== undefined && !(Number.isSafeInteger(b.total) && b.total >= 0)) fail(`${at}.total`, '에는 0 이상의 정수를 적어 줘.');
  return { type: b.type, title: string(b.title, LIMIT.key, `${at}.title`), rows,
    columns: columnsOf(rows, b.columns, `${at}.columns`), group: b.group === undefined || b.group === '' ? '' : keyName(b.group, `${at}.group`),
    as: choice(b.as, VIEWS, '', `${at}.as`), rowButtons, total: Math.max(b.rows.length, b.total ?? 0) };
}
function pickBlock(b, actions, at) {
  shape(b, ['type', 'ask', 'options', 'many', 'button'], at);
  const options = list(b.options, 2, LIMIT.options, `${at}.options`).map((o, i) => {
    const where = `${at}.options[${i}]`;
    shape(o, ['label', 'sub', 'value'], where);
    const label = string(o.label, LIMIT.cell, `${where}.label`, true);
    const value = o.value === undefined ? label : o.value;
    if (!scalar(value)) fail(`${where}.value`, '에는 글이나 숫자를 적어 줘.');
    return { label, sub: string(o.sub, LIMIT.cell, `${where}.sub`), value: typeof value === 'string' ? value.slice(0, LIMIT.value) : value };
  });
  return { type: b.type, ask: string(b.ask, LIMIT.text, `${at}.ask`), options,
    many: bool(b.many, `${at}.many`), button: button(b.button, actions, `${at}.button`) };
}
function formBlock(b, actions, at) {
  shape(b, ['type', 'ask', 'fields', 'button'], at);
  const ids = new Set();
  const fields = list(b.fields, 1, LIMIT.fields, `${at}.fields`).map((f, i) => {
    const where = `${at}.fields[${i}]`;
    shape(f, ['id', 'label', 'kind', 'value', 'options', 'required', 'hint'], where);
    if (typeof f.id !== 'string' || !FIELD_ID.test(f.id) || ids.has(f.id)) fail(`${where}.id`, '에는 서로 다른 영문 이름을 적어 줘. 소문자로 시작하고 영문·숫자 31자까지 쓸 수 있어.');
    ids.add(f.id);
    const kind = choice(f.kind, KINDS, 'text', `${where}.kind`);
    const value = f.value === undefined ? '' : f.value;
    if (!scalar(value) && typeof value !== 'boolean') fail(`${where}.value`, '에는 글, 숫자, true나 false를 적어 줘.');
    const options = kind === 'choice' || f.options !== undefined
      ? list(f.options, kind === 'choice' ? 2 : 0, LIMIT.options, `${where}.options`).map((o, j) => string(o, LIMIT.cell, `${where}.options[${j}]`, true)) : [];
    return { id: f.id, label: string(f.label, LIMIT.cell, `${where}.label`, true), kind,
      value: typeof value === 'string' ? value.slice(0, LIMIT.value) : value, options,
      required: bool(f.required, `${where}.required`), hint: string(f.hint, LIMIT.hint, `${where}.hint`) };
  });
  return { type: b.type, ask: string(b.ask, LIMIT.text, `${at}.ask`), fields, button: button(b.button, actions, `${at}.button`) };
}
function checkBlocks(raw = [], actions = []) {
  return list(raw, 0, LIMIT.blocks, 'blocks').map((b, i) => {
    const at = `blocks[${i}]`;
    if (!isObject(b)) fail(at, '에는 객체를 넣어 줘.');
    if (b.type === 'rows') return rowsBlock(b, actions, at);
    if (b.type === 'pick') return pickBlock(b, actions, at);
    if (b.type === 'form') return formBlock(b, actions, at);
    if (b.type !== 'text') fail(`${at}.type`, '에는 text, rows, pick, form 중 하나를 적어 줘.');
    shape(b, ['type', 'text'], at);
    return { type: b.type, text: string(b.text, LIMIT.text, `${at}.text`, true) };
  });
}

function pressValue(value) {
  if (Array.isArray(value) && value.every(scalar)) return value.slice(0, LIMIT.options).map((v) => String(v).slice(0, LIMIT.value)); // 숫자를 골라도 글 목록으로 간다
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.every(([, v]) => typeof v === 'string' || typeof v === 'boolean')) return Object.fromEntries(entries.slice(0, LIMIT.fields).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, LIMIT.value) : v]));
  }
  return String(value);
}

module.exports = { checkBlocks, tidyRows, columnsOf, pressValue, isObject, LIMIT, VIEWS, KINDS, FIELD_ID };
