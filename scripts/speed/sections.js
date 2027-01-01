'use strict';
// 무엇을 재는가. 한 줄이 한 기능이다: at(구역, 이름, 기준 ms, 할 일). 새 기능을 만들면 여기에 한 줄을 더한다.
// 기준은 사용자가 기다린다고 느끼지 않는 선이다. 화면이 멈추는 일(본체에서 도는 것)은 50ms, 눌러서 여는 것은 200ms 안쪽을 목표로 한다.
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULTS } = require('../../app/main/config');
const make = require('./seed');

const load = (name) => require(path.join('../../app/main', name));
const DAY = 86400000;

// 앱과 같은 순서로 부품을 잇는다. AI는 부르지 않고 바로 답하는 흉내를 쓴다.
function wire(dir) {
  const config = structuredClone(DEFAULTS);
  Object.assign(config.user, { id: 'u0', name: '연습이', nickname: '연습이' });
  config.team.dir = path.join(dir, 'team');
  for (const k of Object.keys(config.capabilities)) config.capabilities[k] = true;
  config.opencode = { ...config.opencode, model: 'corp/test', allowedProviders: ['corp'], maxCallsPerMinute: 0 };
  const getConfig = () => config;
  const { openSafeStore } = load('store/open');
  const file = path.join(dir, 'cemong.db');
  const opened = openSafeStore(file);
  const { store } = opened;
  const bus = load('bus').createBus();
  const vault = load('privacy/vault').createVault({ getOptions: () => ({ own: [], me: '연습이', patterns: [] }) });
  const memory = load('memory').createMemory({ store });
  const feeder = load('ingest/feed').createFeeder({ store, bus, getConfig });
  const packs = load('packs').loadPacks({ enabled: config.packs.enabled });
  const client = { mock: true, chat: async () => ({ content: '확인했어.', reasoning: '', toolCalls: [], finishReason: 'stop' }) };
  const { createTeamService, createKnowledgeService } = load('team/service');
  const teamService = createTeamService({ getConfig, getClient: () => client, store, packs });
  const knowledge = createKnowledgeService({ getConfig });
  const integrations = { tools: () => [], get: () => null, ledger: { info: () => null }, readRaw: async () => ({ ok: false, error: '연결된 곳이 없어.' }) };
  const ledger = load('ledger/setup').createLedgerApp({ dir, store, getConfig, integrations, bus, getClient: () => client });
  const box = new Map(); // 동료 기능의 열쇠. 앱은 Windows 암호화 저장소에 둔다
  const secrets = { getNamed: (n) => box.get(n) || '', setNamed: (n, _b, v) => { box.set(n, v); return { ok: true, saved: true }; } };
  const peers = load('peers/setup').createPeersApp({ store, getConfig, integrations, secrets, bus });
  const calendar = load('sync/calendar').createCalendar({ store });
  const windows = { openPage() {}, openWith() {} };
  const send = () => {};
  const gate = load('agent/gate').createGate({ bus, send });
  const baseCtx = { store, vault, memory, knowledge, ledger, peers, feeder, bus, getConfig, team: teamService.team, prepareIssue: teamService.prepare, shareIssue: teamService.share, overlay: {}, computer: {} };
  let features = null;
  const registry = load('agent/registry').createRegistry({ getConfig, tools: packs.tools, integrations, features: () => features });
  const limiter = load('proactive/limiter').createLimiter({ getConfig });
  const agent = { busy: () => false, launch: () => ({ ok: false, error: '쉬는 중' }), stopBackground() {}, forget() {}, fromButton() {} };
  features = load('features').createFeatures({ taken: (n) => packs.tools.has(n), store, memory, calendar, knowledge, bus, getConfig, getClient: () => client, limiter, windows, ledger, agent, gate, registry, baseCtx, integrations, teamService, send, askChat() {}, say() {}, aiReady: () => false });
  const engine = load('opencode/engine').createOpenCodeEngine({ getConfig, registry, gate, store, bus, packs, baseCtx, dir, locate: () => 'opencode.exe', run: async () => ({ out: '2.3.2' }), reap: async () => false, transports: { server: quick, cli: quick } });
  const care = load('care/services').createCareServices({ store, bus, getConfig, notify() {} });
  const instant = load('agent/instant').createInstant({ store, registry, gate, bus, getConfig, focus: care.focus, care: care.care, baseCtx });
  return { config, getConfig, opened, store, file, bus, vault, memory, feeder, packs, teamService, knowledge, ledger, peers, calendar, registry, features, engine, care, instant, baseCtx, send,
    async close() { features.close(); await engine.close(); await ledger.close(); peers.close(); care.focus.destroy(); store.close(); } };
}
// 바로 답하는 흉내 두뇌. CE몽 쪽에서 쓰는 시간만 남는다.
function quick() {
  let live = false;
  return { kind: 'server', start: async () => { live = true; }, alive: () => live, handle: () => null, remove: async () => {}, close: async () => { live = false; },
    prompt: async (p) => { const sessionId = p.sessionId || 'speed'; p.onEvent({ type: 'session', sessionId }); p.onEvent({ type: 'delta', text: '확인했어.' }); return { sessionId, text: '확인했어.' }; } };
}

async function prepare(dir, size) {
  make.personal(path.join(dir, 'cemong.db'), size.feeds);
  make.team(path.join(dir, 'team'), size);
  make.ledger(path.join(dir, 'team'), size);
  const files = path.join(dir, 'files');
  fs.mkdirSync(files);
  fs.writeFileSync(path.join(files, '회신.eml'), make.mail(60));
  fs.writeFileSync(path.join(files, '긴 기록.txt'), make.text(1, 4000));
  const { zip } = load('ledger/xlsx');
  const cell = (r, c) => `<c r="${String.fromCharCode(65 + c)}${r}" t="inlineStr"><is><t>측정 ${r}-${c}</t></is></c>`;
  const sheet = `<worksheet><sheetData>${Array.from({ length: 5000 }, (_, r) => `<row r="${r + 1}">${Array.from({ length: 8 }, (_x, c) => cell(r + 1, c)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  fs.writeFileSync(path.join(files, '큰 표.xlsx'), await zip([['[Content_Types].xml', '<Types/>'], ['xl/worksheets/sheet1.xml', sheet]]));
  return files;
}

async function measure({ at, dir, size }) {
  const files = await prepare(dir, size);
  let w = null;
  let n = 0;
  const uniq = () => `${Date.now()}-${n += 1}`;

  // --- 켜기 ---
  await at('켜기', '자료 열기(오늘 처음)', 400, () => { if (w) w.store.close(); w = null; fs.rmSync(path.join(dir, 'backups'), { recursive: true, force: true }); const o = load('store/open').openSafeStore(path.join(dir, 'cemong.db')); o.store.close(); }, { times: 3 });
  await at('켜기', '자료 열기(다시 켤 때)', 150, () => { const o = load('store/open').openSafeStore(path.join(dir, 'cemong.db')); o.store.close(); }, { times: 3 });
  await at('켜기', '부품 잇기', 200, () => { w = wire(dir); }, { times: 1 });
  const { store, features } = w;
  w.calendar.replace('speed', Array.from({ length: 200 }, (_, i) => ({ id: `e${i}`, title: `${['평가', '검토', '점검'][i % 3]} 회의`, start: new Date(Date.now() + (i - 100) * 7200000).toISOString(), end: new Date(Date.now() + (i - 100) * 7200000 + 3600000).toISOString() })));

  // --- 자료 ---
  const main = [
    ['자료 목록 50개', 10, () => store.feeds.list({ limit: 50 })],
    ['자료 목록 200개', 30, () => store.feeds.list({ limit: 200 })],
    ['자료 찾기(세 글자 이상)', 30, () => store.feeds.list({ query: '세정 조건', limit: 10 })],
    ['자료 찾기(두 글자)', 60, () => store.feeds.list({ query: '식각', limit: 10 })],
    ['자료 찾기(없는 말)', 60, () => store.feeds.list({ query: '없는', limit: 10 })],
    ['할 일 목록', 10, () => store.todos.list({ status: 'open' })],
    ['할 일 넣기', 10, () => store.todos.add({ title: `검토 ${uniq()}` })],
    ['대화 불러오기', 10, () => store.chat.list({ session: 'main', limit: 200 })],
    ['대화 한 줄 저장', 10, () => store.chat.append({ session: 'main', role: 'user', content: '식각 결과 정리해 줘' })],
    ['설정값 읽기', 1, () => store.kv.get('calendar', {})],
    ['기억 떠올리기', 20, () => w.memory.recall({ text: '식각 조건 변경한 결과랑 수율 이야기 정리해 줘' })],
    ['기억 찾기', 20, () => w.memory.search({ query: '측정 결과' })],
    ['기억 저장', 30, () => w.memory.save({ kind: 'fact', text: `평가는 두 번 한다 ${uniq()}` })],
    ['자료 전체 내보내기', 1500, () => store.exportTo(path.join(dir, 'all.json'))]
  ];
  for (const [name, limit, fn] of main) await at('자료', name, limit, fn);

  // --- 먹이기와 개인정보 ---
  const small = make.text(2, 12);
  const large = make.text(5, 2500);
  await at('먹이기', '짧은 글', 20, () => w.feeder.addText({ text: `${small}\n${uniq()}` }));
  await at('먹이기', `긴 글(${Math.round(large.length / 1000)}천 자)`, 300, () => w.feeder.addText({ text: `${large}\n${uniq()}` }), { times: 3 });
  for (const f of fs.readdirSync(files)) await at('먹이기', `파일 ${path.extname(f)}(${Math.round(fs.statSync(path.join(files, f)).size / 1024)}KB)`, 400, () => { fs.appendFileSync(path.join(files, f), path.extname(f) === '.xlsx' ? '' : `\n${uniq()}`); return w.feeder.addFile(path.join(files, f)); }, { times: 3 });
  await at('개인정보', '짧은 말 가리기', 5, () => w.vault.hide('식각 결과 정리해서 고객A에 보낼 메일 초안 써 줘'));
  await at('개인정보', 'AI에 보낼 글 가리기(2만 자)', 60, () => w.vault.hideText(make.text(7, 620)));

  // --- 대화 ---
  const { prefetch } = load('agent/prefetch');
  const { buildPersona, buildContext } = load('llm/persona');
  await at('대화', '곁들일 자료 고르기', 40, () => prefetch({ store, config: w.config, text: '식각 회의 정리 2990 요약하고 다음 할 일 뽑아 줘' }));
  await at('대화', '성격 글 만들기', 5, () => buildPersona(w.config, w.packs));
  await at('대화', '지금 상황 만들기', 5, () => buildContext({ config: w.config, memories: [], openTodos: store.todos.list({ status: 'open' }) }));
  await at('대화', '도구 목록 만들기', 5, () => w.registry.specs());
  await at('대화', '바로 답하기(계산)', 10, () => w.instant.run({ text: '1250 * 3', send: w.send }));
  await at('대화', '바로 답하기(할 일)', 15, () => w.instant.run({ text: '오늘 할 일', send: w.send }));
  await at('대화', '첫 준비(두뇌 켜기 빼고)', 60, () => w.engine.prepare(), { times: 1 });
  await at('대화', '한마디 주고받기(AI 시간 빼고)', 60, () => w.engine.run({ text: '식각 회의 정리 2990 요약해 줘', send: w.send }));
  await at('대화', '짧은 말 주고받기(AI 시간 빼고)', 40, () => w.engine.run({ text: '이번 주에 신경 쓸 게 뭐야?', send: w.send }));

  // --- 팀 폴더 ---
  await at('팀', '이슈 목록(처음)', 3000, () => w.teamService.team().list({}), { times: 1 });
  await at('팀', '이슈 목록(다시)', 100, () => w.teamService.team().list({}));
  await at('팀', '이슈 찾기', 100, () => w.teamService.team().list({ query: '수율', limit: 20 }));
  await at('팀', '팀 지식(처음)', 1000, () => w.knowledge().list({}), { times: 1 });
  await at('팀', '팀 지식 찾기', 60, () => w.knowledge().list({ query: '요령' }));
  const all = await w.teamService.team().list({});
  await at('팀', '현황판 계산', 50, () => load('team/report').buildOverview(all));

  // --- 동료와 묻고 답하기 ---
  await at('팀', '동료 우편함(처음)', 1000, () => w.peers.get().tick(), { times: 1 });
  await at('팀', '동료 우편함(다시)', 100, () => w.peers.get().tick());
  const mine = w.peers.get().share;
  mine.putTopic({ words: '식각', all: true, away: true });
  await at('팀', '동료 질문에 줄 자료 찾기', 150, () => mine.find({ question: '식각 조건 결과 알려줘', who: 'u1' }));
  await at('팀', '꺼져 있을 때 볼 묶음 만들기', 300, () => mine.shelf());

  // --- 팀 보관함 ---
  await at('보관함', '처음 받기', 20000, () => w.ledger.sync(), { times: 1 });
  await at('보관함', '새 기록 확인', 400, () => w.ledger.sync(), { times: 3 });
  const l = w.ledger.get();
  const [first] = l.projects();
  await at('보관함', '과제 목록', 50, () => l.projects());
  await at('보관함', '과제 하나 열기', 50, () => l.open(first.id));
  await at('보관함', '기록 찾기(세 글자 이상)', 100, () => l.search({ query: '세정 조건' }));
  await at('보관함', '기록 찾기(두 글자)', 100, () => l.search({ query: '수율' }));
  await at('보관함', '주간 보고', 100, () => l.weeklyCalm({}));
  await at('보관함', '기록 남기기', 150, () => l.addRecord({ project: first.id, title: `평가 결과 ${uniq()}` }), { times: 3 });
  await at('보관함', '엑셀로 내보내기', 3000, () => load('ledger/export').buildExport(l, { format: 'xlsx' }), { times: 1 });

  // --- 비서 기능 ---
  await at('기능', '오늘 화면 카드 모두', 100, () => features.cards());
  await at('기능', '기능 목록', 10, () => features.list());
  await at('기능', '때맞춰 하는 일 살피기', 100, () => features.tick(), { times: 2 });
  await at('기능', '자료가 들어왔을 때', 100, () => features.emit('feed_added', { feed: store.feeds.list({ limit: 1 })[0] }));
  const folder = load('folder').createFolderWork({ getConfig: w.getConfig, protectedBy: () => [] }); // 맡은 폴더는 먹이기에 쓴 파일들로
  await folder.openAt(files);
  const ctx = { ...w.baseCtx, folder, asked: '식각', signal: new AbortController().signal, session: 'speed', now: () => new Date() };
  const sample = { path: fs.readdirSync(files).find((f) => /\.(?:txt|md)$/.test(f)), query: '수율 조건', text: '식각 조건 변경 결과', topic: '식각', customer: '고객A', project: first.name, issue: '수율 이슈 3', date: new Date(Date.now() + DAY).toISOString().slice(0, 10), from: new Date().toISOString().slice(0, 10), to: new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10), title: '식각 검토', a: 'f1', b: 'f6', first: 'f1', second: 'f6', id: 'f3' };
  const fill = (s) => Object.fromEntries((s.required || []).map((k) => [k, sample[k] ?? (s.properties[k]?.enum?.[0] || (s.properties[k]?.type === 'integer' || s.properties[k]?.type === 'number' ? 3 : s.properties[k]?.type === 'array' ? ['식각'] : '식각'))]));
  for (const t of w.registry.all().filter((x) => x.risk === 'read' && !['window', 'computer', 'clipboard', 'web'].includes(x.capability) && x.ready?.() !== false && !x.source)) await at('도구', t.label || t.name, 120, () => t.run(fill(t.parameters), ctx), { times: 3 });
  await w.close();
}

module.exports = { measure, wire, prepare };
