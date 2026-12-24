'use strict';
// 사건들을 접어 지금 모습을 만든다. 어느 PC에서 어떤 순서로 받아도 같은 결과가 나온다(칸마다 가장 나중 값).
// 권한도 여기서 본다. 남의 기록 내용을 바꾸는 줄은 누가 적어 넣어도 무시한다.
const { PROJECT_FIELDS, RECORD_FIELDS, KINDS } = require('./schema');

const order = (a, b) => a.clock - b.clock || (a.author < b.author ? -1 : a.author > b.author ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const LOGGED = new Set(['name', 'customer', 'goal', 'stage', 'due', 'kind', 'title', 'text', 'status', 'project', 'day']);

function apply(state, e, fields) {
  for (const key of fields) {
    if (!Object.hasOwn(e.set, key) || same(state[key], e.set[key])) continue;
    if (LOGGED.has(key)) state.changes.push({ at: e.at, by: e.by, author: e.author, field: key, before: state[key] ?? null, after: e.set[key] ?? null });
    state[key] = e.set[key];
  }
  state.updatedAt = e.at > state.updatedAt ? e.at : state.updatedAt;
}

function foldProject(events, { managers = new Set() } = {}) {
  let state = null;
  for (const e of [...events].sort(order)) {
    if (!e.set) continue; // 내용이 지워진 사건
    if (e.op === 'project.add') {
      if (state && state.author !== e.author) continue;
      if (!state) state = { id: e.on, author: e.author, by: e.by, createdAt: e.at, updatedAt: e.at, mergedInto: '', hidden: false, changes: [] };
      for (const key of PROJECT_FIELDS) if (Object.hasOwn(e.set, key)) state[key] = e.set[key];
      continue;
    }
    if (!state) continue;
    const boss = e.author === state.author || managers.has(e.author);
    if (e.op === 'project.set') apply(state, e, PROJECT_FIELDS);
    else if (e.op === 'project.merge') { state.mergedInto = typeof e.set.into === 'string' && e.set.into !== state.id ? e.set.into : ''; state.updatedAt = e.at > state.updatedAt ? e.at : state.updatedAt; }
    else if (e.op === 'project.hide' && boss) state.hidden = true;
    else if (e.op === 'project.show' && boss) state.hidden = false;
  }
  return state && { name: '', aliases: [], customer: '', goal: '', stage: 'doing', due: null, tags: [], ...state };
}

function foldRecord(events, { managers = new Set() } = {}) {
  const sorted = [...events].sort(order);
  const thanks = new Set();
  let state = null;
  // 관리자가 지운 기록은 순서와 상관없이 지워진 것이다. 쓴 사람이 같은 때에 고쳐 썼어도 되살아나지 않는다.
  const writer = sorted.find((e) => e.op === 'record.add')?.author;
  if (sorted.some((e) => e.op === 'record.erase' && e.set && (managers.has(e.author) || e.author === writer))) return null;
  for (const e of sorted) {
    if (!e.set) continue;
    if (e.op === 'record.thank') { thanks.add(e.author); continue; }
    if (e.op === 'record.add') {
      if (state && state.author !== e.author) continue;
      // 같은 사람이 다시 적은 것은 고쳐 쓴 새 기록이다(개인정보를 뺀 뒤). 앞의 신고도 함께 풀린다.
      const { created, ...set } = e.set;
      state = { id: e.on, rev: e.id, author: e.author, by: e.by, createdAt: created || e.at, updatedAt: e.at, hidden: '', hiddenAt: null, changes: [], ...Object.fromEntries(RECORD_FIELDS.filter((k) => Object.hasOwn(set, k)).map((k) => [k, set[k]])) };
      continue;
    }
    if (!state) continue;
    const own = e.author === state.author;
    const boss = own || managers.has(e.author);
    if (e.op === 'record.set') apply(state, e, own ? RECORD_FIELDS : managers.has(e.author) ? ['status', 'project', 'kind', 'tags'] : KINDS[state.kind]?.track ? ['status'] : []);
    else if (e.op === 'record.hide' && e.set.of && e.set.of !== state.rev) continue; // 고쳐 쓰기 전의 글을 보고 한 신고
    else if (e.op === 'record.hide' && (boss || e.set.why === 'privacy')) { state.hidden = e.set.why === 'privacy' ? 'privacy' : 'hidden'; state.hiddenAt = e.at; }
    else if (e.op === 'record.show' && boss) { state.hidden = ''; state.hiddenAt = null; }
  }
  if (!state) return null;
  thanks.delete(state.author);
  return { kind: 'note', title: '', text: '', day: state.createdAt.slice(0, 10), due: null, status: '', tags: [], from: 'direct', ...state, thanks: thanks.size, thankedBy: [...thanks] };
}
module.exports = { foldProject, foldRecord, order };
