'use strict';
// 과제 장부 화면 ↔ 메인. 적는 일은 모두 service.js의 문(개인정보 빼기 → 검사 → 저장 → 다시 읽기)을 지난다.
const fs = require('node:fs/promises');
const { KINDS } = require('./schema');
const { buildExport, FORMATS } = require('./export');
const { guessKind, guessDay } = require('./guess');
const { NO_ORG } = require('./org');

const text = (v, n = 200) => String(v ?? '').slice(0, n);
const RECORD_KEYS = ['project', 'kind', 'title', 'text', 'day', 'due', 'status', 'tags', 'reply'];
const PROJECT_KEYS = ['name', 'aliases', 'customer', 'goal', 'stage', 'due', 'tags'];
const only = (o, keys) => Object.fromEntries(keys.filter((k) => o && typeof o === 'object' && Object.hasOwn(o, k)).map((k) => [k, o[k]]));

function registerLedgerIpc(on, { ledger, dialog, BrowserWindow, bus, show = () => {} }) {
  // 저장소가 없으면 어떤 요청이든 같은 안내로 답한다.
  const need = (fn) => async (p, event) => { const l = ledger.get(); return l ? fn(l, p, event) : { ok: false, off: true, error: ledger.status().why }; };
  const cheer = (r) => { if (r.ok && r.verified && !r.same) bus.emit('action_completed_verified'); return r; };

  on('ledger:status', () => ({ ok: true, ...ledger.status() }));
  on('ledger:sync', async () => { const r = await ledger.sync(); return { ok: r.ok, error: r.error, ...{ status: ledger.status() } }; });
  on('ledger:info', need((l) => ({ ok: true, info: l.info(), me: l.me(), manager: l.status().manager, tab: ledger.org?.()?.view().modern === true }))); // tab: 관리자를 "관리" 탭에서 정하는 서버인지
  on('ledger:people', need((l) => ({ ok: true, items: l.people() })));
  on('ledger:setInfo', need((l, p) => l.setInfo(only(p, ['name', 'managers', 'keepMonths']))));

  on('ledger:projects', need((l, f) => ({ ok: true, items: l.projects({ query: text(f.query), stage: text(f.stage, 20), follow: f.follow === true, all: f.all === true }), kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.label])) })));
  // 과제 번호나 기록 번호로 연다. 기록이면 그 기록(focus)을 바로 보여 준다.
  on('ledger:open', need((l, p) => { const { id, limit } = p && typeof p === 'object' ? p : { id: p }; const r = l.record(String(id)); const view = l.open(r ? r.project : String(id), { limit: Math.min(2000, Math.max(1, Number(limit) || 200)) }); return view ? { ok: true, ...view, ...(r ? { focus: r.id } : {}) } : { ok: false, error: r ? '그 기록이 있던 과제를 찾지 못했어.' : '지워졌거나 없는 기록이야.' }; }));
  on('ledger:search', need((l, f) => ({ ok: true, ...l.search({ ...only(f, ['project', 'kinds', 'status', 'from', 'to', 'sort', 'mine']), query: text(f.query), limit: Math.min(300, Number(f.limit) || 50) }) })));
  on('ledger:addProject', need(async (l, p) => {
    const r = cheer(await l.addProject(only(p, [...PROJECT_KEYS, 'place'])));
    if (r.ok) r.found = await ledger.basket()?.scan().catch(() => 0); // 먹여 둔 자료에서 이 과제의 것을 찾아 둔다
    return r;
  }));
  on('ledger:setProject', need((l, { id, patch }) => l.setProject(String(id), only(patch, PROJECT_KEYS)).then(cheer)));
  on('ledger:mergeProject', need((l, { id, into }) => l.mergeProject(String(id), into ? String(into) : '').then(cheer)));
  on('ledger:hideProject', need((l, id) => l.hideProject(String(id))));
  on('ledger:follow', need((l, { id, on: value }) => l.follow(String(id), value === true)));
  on('ledger:seen', need((l, id) => l.seen(String(id))));

  // 미리보기: 팀에 실제로 저장될 글 그대로와 뺀 곳의 수
  on('ledger:preview', need((l, p) => {
    const r = l.prepareRecord(only(p, RECORD_KEYS), { partial: true });
    const kind = guessKind(p.text, 'progress');
    const due = guessDay(p.text, l.today());
    return { ok: r.ok, item: r.value, errors: r.errors, hits: r.hits, removed: r.removed, guess: { kind: kind === 'milestone' && !due ? 'progress' : kind, due } };
  }));
  on('ledger:add', need(async (l, items) => {
    const list = (Array.isArray(items) ? items : [items]).slice(0, 30).map((x) => only(x, RECORD_KEYS));
    return cheer(await l.addRecords(list));
  }));
  on('ledger:set', need((l, { id, patch }) => l.setRecord(String(id), only(patch, RECORD_KEYS)).then(cheer)));
  on('ledger:rewrite', need((l, { id, patch }) => l.rewriteRecord(String(id), only(patch, RECORD_KEYS)).then(cheer)));
  for (const [name, fn] of [['erase', 'eraseRecord'], ['report', 'report'], ['thank', 'thank'], ['showAgain', 'showAgain']]) on(`ledger:${name}`, need((l, id) => l[fn](String(id))));

  // 빠른 창의 "#과제 한 줄"
  on('ledger:complete', need((l, part) => ({ ok: true, items: l.complete(text(part, 60)) })));
  const lineOf = (l, line) => {
    const p = l.parse(text(line, 5000));
    if (!p) return { ok: false, error: '"#과제 이름 내용"처럼 적어 줘.' };
    if (!p.project) return { ok: false, error: p.word ? `'${p.word}'에 맞는 과제가 없어. 목록에서 골라 줘.` : '어느 과제인지 골라 줘.', word: p.word };
    const kind = p.kind === 'milestone' && !p.due ? 'progress' : p.kind;
    const ready = l.prepareRecord({ project: p.project.id, kind, title: '', text: p.text, due: p.due });
    return { ok: ready.ok, project: { id: p.project.id, name: p.project.name }, item: ready.value, errors: ready.errors, error: ready.errors[0], removed: ready.removed };
  };
  on('ledger:parse', need((l, line) => lineOf(l, line)));
  on('ledger:addLine', need(async (l, line) => { const p = lineOf(l, line); if (!p.ok) return p; const r = await l.addRecord(p.item); return { ...cheer(r), project: p.project, said: ledger.word('kept', { id: r.id, 제목: p.item.title }) }; }));

  on('ledger:basket', need(() => ({ ok: true, items: ledger.basket().list() })));
  on('ledger:take', need(async (_l, items) => cheer(await ledger.basket().take(items))));
  on('ledger:skip', need((_l, ids) => ledger.basket().skip(ids)));
  on('ledger:distill', need((_l, p) => ledger.basket().distill({ text: text(p.text, 30000), feedId: p.feedId ? String(p.feedId) : undefined })));

  on('ledger:brief', need((l, id) => ({ ok: true, markdown: l.brief(String(id)) })));
  on('ledger:weekly', need(async (l, p) => ({ ok: true, markdown: await l.weeklyCalm({ ...(p.from ? { from: text(p.from, 10) } : {}), ...(p.to ? { to: text(p.to, 10) } : {}), follow: p.follow === true, ...(Array.isArray(p.ids) ? { ids: p.ids.slice(0, 2000).map((x) => text(x, 120)) } : {}) }) })));
  on('ledger:export', need(async (l, p, event) => {
    const format = Object.hasOwn(FORMATS, p.format) ? p.format : 'xlsx';
    const made = await buildExport(l, { format, ids: Array.isArray(p.ids) ? p.ids.map(String) : null });
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), { defaultPath: made.name, filters: [{ name: FORMATS[format].label, extensions: [FORMATS[format].ext] }] });
    if (r.canceled) return { ok: false, canceled: true, error: '내보내기를 그만뒀어.' };
    await fs.writeFile(r.filePath, made.bytes);
    const same = made.bytes.equals(await fs.readFile(r.filePath));
    return same ? { ok: true, verified: true, path: r.filePath, records: made.records } : { ok: false, error: '저장한 파일을 다시 읽어 보니 달라. 저장할 곳을 바꿔서 다시 해 줘.' };
  }));

  // 다른 창에서 팀 보관함의 그 자리(과제, 기록, 담을 거리)를 열어 준다.
  on('ledger:reveal', (p) => { show(p.basket === true ? { basket: true } : p.record ? { record: text(p.record, 64) } : p.project ? { project: text(p.project, 64) } : {}); return { ok: true }; });

  // 조직별로 나눠 보기(docs/ORG.md). 누가 무엇을 할 수 있는지는 서버가 정한다
  const org = (fn) => async (p) => { const o = ledger.org?.(); return o ? fn(o, p && typeof p === 'object' ? p : {}) : { ok: false, off: true, error: ledger.get() ? NO_ORG : ledger.status().why }; };
  on('org:view', org(async (o, p) => { const r = p.fresh === true ? await o.refresh() : { ok: true }; return { ...o.view(), ...(r.ok ? {} : { stale: r.error }) }; }));
  on('org:ask', org((o, p) => o.ask(p)));
  on('org:units', org((o, p) => o.units(p.units)));
  on('org:answer', org((o, p) => o.answer(p.id, p.yes)));
  for (const name of ['cancel', 'remove']) on(`org:${name}`, org((o, p) => o[name](p.id)));
  for (const name of ['asks', 'people']) on(`org:${name}`, org((o) => o[name]()));
  on('org:place', org((o, p) => ({ ok: true, id: String(p.id), place: o.placeOf(String(p.id)) })));
  on('org:move', org(async (_o, p) => cheer({ verified: true, ...(await ledger.get().move(String(p.id), String(p.to))) })));

  // 초대, 관리자, 넘기기(ledger/lead.js)
  for (const name of ['peek', 'uncode', 'unadmin', 'unkey']) on(`lead:${name}`, org((o, p) => o.lead[name](text(p.id, 200))));
  for (const name of ['code', 'place', 'next', 'admin', 'handover', 'check', 'key']) on(`lead:${name}`, org((o, p) => o.lead[name](p)));
  for (const name of ['codes', 'admins', 'state', 'log', 'keys']) on(`lead:${name}`, org((o) => o.lead[name]()));
  on('lead:join', org(async (o, p) => { const r = await o.lead.join(p); if (r.ok) void ledger.sync().catch(() => {}); return r; }));

  on('ledger:mine', need((l) => ({ ok: true, count: l.mineCount(), alias: l.alias() })));
  on('ledger:eraseMine', need((l) => l.eraseMine()));
}
module.exports = { registerLedgerIpc };
