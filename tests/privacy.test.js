'use strict';
// 방어선 전체. 어느 길로 들어오든 저장 파일, AI로 나가는 글, 팀 폴더에 개인정보가 남지 않는다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { DEFAULTS } = require('../app/main/config');
const { createClient } = require('../app/main/llm/client');
const { createFeeder } = require('../app/main/ingest/feed');
const { createMemory } = require('../app/main/memory');
const { createBox } = require('../app/main/features/box');
const { createSync } = require('../app/main/sync');
const { createTeamService } = require('../app/main/team/service');
const { createVault } = require('../app/main/privacy/vault');
const { checkPrivacy, SAMPLES } = require('../app/main/privacy/check');
const { openSafeStore } = require('../app/main/store/open');
const { openStore } = require('../app/main/store/db');
const { startFake, sse } = require('./fakeLlm');
const { setup, setupEngine } = require('./helpers/agent');

const SECRETS = SAMPLES.map(([, value]) => value);
const DIRTY = SAMPLES.map(([, , text]) => text).join('\n');
const WORK = '식각 후 선폭 32.5nm, 수율 91.3%';
const tempDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-privacy-test-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const left = (text) => SECRETS.filter((v) => Buffer.from(text).includes(Buffer.from(v)));
const onDisk = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name)));

test('붙여넣기, 파일, 자동 수집, 일정, 할 일, 기억, 대화, 기능 상자 어디로 넣어도 저장 파일에 남지 않는다', async (t) => {
  const dir = tempDir(t);
  const inbox = tempDir(t);
  const store = openStore(path.join(dir, 'cemong.db'));
  const config = structuredClone(DEFAULTS);
  const feeder = createFeeder({ store, getConfig: () => config });
  const pasted = feeder.addText({ title: SAMPLES[0][2], text: `${DIRTY}\n${WORK}`, source: 'paste', meta: { from: `${SECRETS[0]} <${SECRETS[3]}>`, to: SECRETS[3], attachments: [`${SECRETS[0]}_이력.xlsx`] } });
  assert.ok(pasted.ok && pasted.removed >= SAMPLES.length);
  const file = path.join(inbox, `${SECRETS[0]} 책임 회의록.txt`);
  fs.writeFileSync(file, `${DIRTY}\n${WORK} 파일`);
  assert.ok(feeder.addFile(file).ok);
  const mail = path.join(inbox, 'a.eml');
  fs.writeFileSync(mail, ['Subject: =?UTF-8?B?' + Buffer.from(SAMPLES[1][2]).toString('base64') + '?=', `From: ${SECRETS[2]} <${SECRETS[3]}>`, 'Content-Type: text/plain; charset=utf-8', '', `${DIRTY}\n${WORK} 메일`].join('\r\n'));
  assert.ok(feeder.addFile(mail).ok);

  const rules = path.join(inbox, 'connections.json');
  fs.writeFileSync(rules, JSON.stringify({ sync: [
    { id: 'mail', label: '메일', kind: 'mail', from: 'api_mail', everyMin: 10, items: 'items', map: { id: 'id', title: 'title', from: 'from', text: 'text' } },
    { id: 'cal', label: '일정', kind: 'event', from: 'api_cal', everyMin: 10, items: 'items', map: { id: 'id', title: 'title', start: 'start', end: 'end', people: 'people', place: 'place' } }
  ] }));
  config.sync.on = ['mail', 'cal'];
  const when = new Date('2026-12-24T09:00:00+09:00');
  const row = { id: SECRETS[3], title: SAMPLES[0][2], from: `${SECRETS[2]} <${SECRETS[3]}>`, text: `${DIRTY}\n${WORK} 수집`, start: '2026-12-24T10:00:00+09:00', end: '2026-12-24T11:00:00+09:00', people: `${SECRETS[0]};${SECRETS[1]}`, place: SAMPLES[8][2] };
  const sync = createSync({ files: () => [rules], store, feeder, getConfig: () => config, policy: () => ({ locked: {} }), readRaw: async () => ({ ok: true, value: { items: [row] } }), now: () => when });
  assert.equal((await sync.poll()).added.length, 1);
  assert.match(sync.calendar.list({ from: when })[0].people, /\(2명\)|2명/);

  const todo = store.todos.add({ title: SAMPLES[0][2], note: DIRTY, customer: SECRETS[1] });
  store.todos.update(todo.id, { note: `${DIRTY} 다시` });
  const memory = createMemory({ store });
  assert.ok(memory.save({ text: SAMPLES[1][2] }).ok);
  assert.equal(memory.save({ text: SAMPLES[1][2] }).updated, true, '가린 뒤에도 같은 기억은 하나다');
  store.chat.append({ session: 's', role: 'user', content: DIRTY, extra: { sources: [{ title: DIRTY }] } });
  createBox({ store, feature: 'sample' })('notes').put({ id: SECRETS[0], memo: DIRTY });
  store.kv.set('sample', { who: SECRETS[0] });
  assert.deepEqual(left(Buffer.concat(onDisk(dir))), [], '열려 있는 동안');
  assert.deepEqual(left(JSON.stringify(store.exportAll())), [], '내보낸 파일');
  assert.ok(store.feeds.list({ query: '선폭', limit: 9 }).length >= 3, '업무 내용은 그대로 찾아진다');
  store.close();
  const files = Buffer.concat(onDisk(dir));
  assert.deepEqual(left(files), [], '닫은 뒤');
  assert.ok(files.includes(Buffer.from('32.5nm')));
});

test('사적인 자료는 가려서 담는 것이 아니라 아예 받지 않고, 몇 번이었는지만 센다', async (t) => {
  const { store, config } = setup(t);
  const feeder = createFeeder({ store, getConfig: () => config });
  const r = feeder.addText({ title: '12월 급여 명세서', text: '지급 총액과 공제 총액' });
  assert.deepEqual([r.ok, r.private], [false, true]);
  config.persona.speech = 'jondaemal';
  assert.match(feeder.addText({ title: '건강검진 결과', text: '결과' }).error, /않았어요/);
  assert.equal(createMemory({ store }).save({ text: '박서연 병가 진단서 받음' }).ok, false);
  assert.equal(store.feeds.list({ limit: 9 }).length, 0);
  assert.equal(store.privacy.state().refused, 2);
  assert.doesNotMatch(JSON.stringify(store.privacy.state()), /급여|건강/);
});

test('몇 곳을 뺐는지는 먹인 자료와 대화를 모두 세고, 다시 켜도 이어진다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-count-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'c.db');
  const total = (s) => Object.values(s.privacy.state().removed).reduce((a, b) => a + b, 0);
  const store = openStore(file);
  const r = createFeeder({ store }).addText({ text: DIRTY, title: '메모' });
  assert.ok(r.removed > 0);
  assert.equal(total(store), r.removed);
  const vault = createVault();
  store.chat.append({ session: 'main', role: 'user', content: vault.hide(`${SECRETS[0]} 책임에게 회신`) });
  assert.equal(total(store), r.removed + 1);
  store.close();
  const again = openStore(file);
  assert.equal(total(again), r.removed + 1);
  again.close();
});

test('규칙이 생기기 전에 쌓인 자료는 처음 열 때 한 번 청소하고, 옛 백업도 지운다', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'cemong.db');
  openStore(file).close();
  const db = new DatabaseSync(file);
  const cols = db.prepare('PRAGMA table_info(feeds)').all().map((c) => c.name);
  const put = (id, title, text) => db.prepare(`INSERT INTO feeds (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => ({ id, title, text, source: `C:\\Users\\${SECRETS[0]}\\메일.eml`, kind: 'mail', meta: JSON.stringify({ from: `${SECRETS[2]} <${SECRETS[3]}>`, hash: id }), createdAt: '2026-12-01T00:00:00.000Z' })[c] ?? null));
  put('a', SAMPLES[0][2], `${DIRTY}\n${WORK}`);
  put('b', '급여 명세서', '지급 내역');
  db.prepare('DELETE FROM kv WHERE key = ?').run('privacy');
  db.close();
  const backups = path.join(dir, 'backups');
  const first = openSafeStore(file, { backupDir: backups });
  const kept = first.store.feeds.list({ limit: 9 });
  assert.deepEqual(kept.map((f) => f.id), ['a']);
  assert.match(kept[0].text, /32\.5nm/);
  assert.equal(first.store.scrubbed, true);
  first.store.close();
  assert.deepEqual(left(Buffer.concat(onDisk(dir))), []);
  const second = openSafeStore(file, { backupDir: backups });
  assert.equal(second.store.scrubbed, false, '두 번째부터는 다시 훑지 않는다');
  second.store.close();
});

test('규칙 3으로 저장된 글은 규칙 4로 다시 훑는다', (t) => {
  const file = path.join(tempDir(t), 'cemong.db');
  openStore(file).close();
  const db = new DatabaseSync(file);
  db.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run('privacy', JSON.stringify({ version: 3 }));
  db.prepare('INSERT INTO kv VALUES (?, ?)').run('가상점검', JSON.stringify('PIN: 0427'));
  db.close();

  const store = openStore(file);
  try {
    assert.equal(store.privacy.state().version, 4);
    assert.equal(store.kv.get('가상점검'), 'PIN: [비밀번호]');
  } finally {
    store.close();
  }
});

test('AI로 나가는 글에는 번호표만 있고, 답에 온 번호표는 화면에서만 되돌린다', async (t) => {
  const s = await startFake(({ res }) => sse(res, [{ content: '[이름 1]에게 보낼게' }]));
  t.after(() => s.close());
  const cfg = { ...DEFAULTS, llm: { ...DEFAULTS.llm, baseUrl: s.url, model: 'm' } };
  const vault = createVault();
  const r = await createClient({ fetch, getConfig: () => cfg, getApiKey: () => 'k', vault }).chat({ messages: [{ role: 'user', content: `${DIRTY}\n${WORK}` }] });
  const sent = JSON.stringify(s.requests[0].body);
  assert.deepEqual(left(sent), []);
  assert.match(sent, /32\.5nm/);
  assert.equal(vault.reveal({ type: 'final', content: r.content }).content, `${SECRETS[0]}에게 보낼게`);
  // 답이 토막으로 와도, 내 말을 다른 창에 보일 때도 번호표가 화면에 나오지 않는다.
  assert.equal(['먼저 [이', '름 1', ']에게'].map((text) => vault.reveal({ type: 'delta', text }).text).join(''), `먼저 ${SECRETS[0]}에게`);
  assert.equal(vault.reveal({ type: 'start', text: '[이름 1]에게 보내 줘' }).text, `${SECRETS[0]}에게 보내 줘`);
  vault.clear();
  assert.equal(vault.restore('[이름 1]'), '[이름 1]', '지우면 되돌릴 수 없다');
});

test('전용 OpenCode로 가는 글과 저장된 대화에도 남지 않는다', async (t) => {
  const deps = setup(t);
  const fed = createFeeder({ store: deps.store, getConfig: deps.getConfig }).addText({ title: '회의', text: DIRTY });
  const { stats, run } = setupEngine(t, deps);
  await run(`${SAMPLES[0][2]} 그리고 ${SAMPLES[4][2]}`, [fed.feed.id]);
  assert.equal(stats.prompts.length, 1);
  assert.deepEqual(left(JSON.stringify(stats.prompts.map(({ onEvent, signal, ...p }) => p))), []);
  assert.deepEqual(left(JSON.stringify(deps.store.exportAll())), []);
});

test('팀에 올릴 이슈는 가리고, 사적인 내용이면 올리지 않는다', async () => {
  const service = createTeamService({ getConfig: () => structuredClone(DEFAULTS), policy: () => ({}), store: {}, getClient: () => ({ mock: true }) });
  const p = await service.prepare({ title: SAMPLES[0][2], summary: `${DIRTY}\n${WORK}`, customer: '고객A' });
  assert.deepEqual(left(JSON.stringify([p.issue.title, p.issue.summary])), []);
  const refused = await service.prepare({ title: '박서연 병가 진단서', summary: '내용' });
  assert.equal(refused.ok, false);
  assert.match(refused.errors[0], /사적인/);
});

test('자체 점검은 규칙이 약해지면 바로 실패로 알린다', () => {
  assert.equal(checkPrivacy({ removed: { 이름: 2 }, refused: 1 }).status, 'ok');
  const { RULES } = require('../app/main/privacy/rules');
  const at = RULES.findIndex((r) => r.type === '사번');
  const [taken] = RULES.splice(at, 1);
  try { const r = checkPrivacy(); assert.equal(r.status, 'fail'); assert.match(r.detail, /사번/); } finally { RULES.splice(at, 0, taken); }
});
