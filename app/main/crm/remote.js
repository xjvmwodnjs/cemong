'use strict';
// 맞춤표대로 업무 시스템을 찾고 읽고 적는다. 칸의 이름과 값을 바꾸는 일만 하고, 무엇을 올릴지는 service.js가 정한다.
const { at } = require('../sync/rules');
const DAY = /^(\d{4})-?(\d{2})-?(\d{2})/;
const TOKEN = /\{(\w+)\}/g;
const text = (v) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map(text).filter(Boolean).join(', ') : typeof v === 'object' ? '' : String(v)).trim();

// 점으로 이어진 칸에 넣는다. "owner.id"면 { owner: { id } }
function put(into, path, value) {
  const keys = path.split('.');
  let o = into;
  for (const k of keys.slice(0, -1)) { if (!Object.hasOwn(o, k) || typeof o[k] !== 'object' || o[k] === null) Object.defineProperty(o, k, { value: {}, enumerable: true, writable: true, configurable: true }); o = o[k]; }
  Object.defineProperty(o, keys.at(-1), { value, enumerable: true, writable: true, configurable: true });
}
// {id} 같은 자리를 채운다. 혼자 있으면 값 그대로, 긴 글 가운데 있으면 따옴표를 빼고 넣는다(찾는 말이 조건문을 끊지 않게)
const fill = (v, values) => {
  if (Array.isArray(v)) return v.map((x) => fill(x, values));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, values)]));
  if (typeof v !== 'string') return v;
  const [whole] = v.match(/^\{(\w+)\}$/) || [];
  return whole ? values[whole.slice(1, -1)] ?? '' : v.replace(TOKEN, (all, k) => (Object.hasOwn(values, k) ? String(values[k] ?? '').replace(/['"\\]/g, ' ') : all));
};

function toRemote(f, value) {
  if (Object.hasOwn(f, 'value')) return f.value;
  const v = text(value);
  if (f.values?.has(v)) return f.values.get(v);
  if (!v) return f.as === 'list' ? [] : null;
  const word = f.options?.[v] ?? v; // 바꿀 표를 안 적었으면 "진행"처럼 사람이 읽는 말로 적는다
  const d = DAY.exec(v);
  if (f.as === 'number') return Number(v);
  if (f.as === 'list') return word.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  if (f.as === 'date8' && d) return d.slice(1, 4).join('');
  if (f.as === 'datetime' && d) return `${d.slice(1, 4).join('-')}T00:00:00Z`;
  return f.max ? [...word].slice(0, f.max).join('') : word;
}
function fromRemote(f, raw) {
  for (const [ours, theirs] of f.values || []) if (theirs === raw || text(theirs) === text(raw)) return ours;
  const v = text(raw);
  if (f.options) { const code = Object.keys(f.options).find((c) => c === v || f.options[c] === v); if (code) return code; }
  const d = ['date', 'date8', 'datetime'].includes(f.as) || f.key === 'due' ? DAY.exec(v) : null;
  return d ? d.slice(1, 4).join('-') : v.replace(/\r\n/g, '\n');
}
// 우리 값 둘이 그쪽에서 같은 값인지. 길이를 줄이거나 값을 바꿔 적은 것 때문에 다르다고 보지 않는다
const same = (f, a, b) => text(a) === text(b) || text(toRemote(f, a)) === text(toRemote(f, b));

function createRemote({ work, table }) {
  const kindOf = (kind) => table().kinds[kind];
  const call = (spec, values, more = {}, write = false) => work.call(table().connection, spec.tool, { ...fill(spec.args, values), ...more }, { write });
  const bodyOf = (t, fields) => { const out = {}; for (const f of t.fields) if (Object.hasOwn(f, 'value') || Object.hasOwn(fields, f.key)) put(out, f.to, toRemote(f, fields[f.key])); return out; };
  const withBody = (spec, body) => (spec.put ? { [spec.put]: body } : body);
  return {
    async find(kind, { name = '', customer = '', key = '' }) {
      const t = kindOf(kind);
      const r = await call(t.calls.find, { name, customer, key, query: name });
      if (!r.ok) return r;
      const rows = at(r.value, t.calls.find.items);
      if (!Array.isArray(rows)) return { ok: false, error: `${table().name}의 찾은 결과가 목록이 아니야. site/crm.json의 ${kind} → find → items를 확인해 줘.` };
      const flat = (v) => text(v).toLowerCase().replace(/\s+/g, '');
      const title = t.fields.find((f) => f.key === t.title);
      const mark = t.fields.find((f) => f.key === 'key');
      return { ok: true, items: rows.slice(0, 20).map((x) => { const label = text(at(x, t.calls.find.name || title.from)); return { id: text(at(x, t.calls.find.id)), name: label, exact: Boolean(key && mark && text(at(x, mark.from)) === key) || flat(label) === flat(name) }; }).filter((x) => x.id) };
    },
    async get(kind, id) {
      const t = kindOf(kind);
      const r = await call(t.calls.get, { id });
      if (!r.ok) return r;
      const one = at(r.value, t.calls.get.item);
      const row = Array.isArray(one) ? one[0] : one;
      if (!row || typeof row !== 'object') return { ok: false, error: `${table().name}에서 그 ${t.label}을(를) 읽지 못했어. site/crm.json의 ${kind} → get → item을 확인해 줘.` };
      return { ok: true, fields: Object.fromEntries(t.fields.map((f) => [f.key, fromRemote(f, at(row, f.from))])), has: new Set(t.fields.filter((f) => at(row, f.from) !== undefined).map((f) => f.key)) };
    },
    async create(kind, fields) {
      const t = kindOf(kind);
      const r = await call(t.calls.create, {}, withBody(t.calls.create, bodyOf(t, fields)), true);
      if (!r.ok) return r;
      const id = text(at(r.value, t.calls.create.id));
      return id ? { ok: true, id } : { ok: false, unsure: true, error: `올렸는데 새 번호를 못 받았어. ${table().name}에서 만들어졌는지 확인해 줘.` };
    },
    update: (kind, id, fields) => { const t = kindOf(kind); const body = bodyOf({ fields: t.fields.filter((f) => !Object.hasOwn(f, 'value')) }, fields); return call(t.calls.update, { id }, withBody(t.calls.update, body), true); },
    note: (kind, id, words) => call(kindOf(kind).calls.note, { id, text: words }, {}, true)
  };
}
module.exports = { createRemote, toRemote, fromRemote, same, fill, text };
