'use strict';
// 뒤에서 하는 문서 일: 저장하기 전에는 디스크에 닿지 않고, 카드에 보인 것 그대로 저장하며, 원래 문서를 지킨다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPapers } = require('../app/main/papers/setup');
const { createGate } = require('../app/main/agent/gate');
const { createBus } = require('../app/main/bus');
const tools = Object.fromEntries(require('../app/main/agent/tools/papers').filter((t) => t.name).map((t) => [t.name, t]));

// 엔진 대신: docx는 "PK" 뒤에 글을 그대로 둔 것
const engine = {
  KINDS: ['docx', 'md'], make: (kind, text) => Buffer.from(kind === 'docx' ? `PK${text}` : text),
  blocksOf: (text) => text.split('\n').filter(Boolean).map((l) => (l.startsWith('# ') ? { type: 'h', level: 1, text: l.slice(2) } : { type: 'p', text: l })),
  look: (b, kind) => engine.blocksOf(kind === 'docx' ? b.toString().slice(2) : b.toString()),
  edit(b, _kind, changes) { let text = b.toString(); const did = []; const missed = []; changes.forEach((c, at) => { if (!text.includes(c.find)) { missed.push({ at, why: '그 글을 못 찾았어' }); return; } text = text.replace(c.find, c.replace); did.push(`"${c.find}"을(를) 바꿨어`); }); return { bytes: Buffer.from(text), did, missed }; }
};

function setup(t, { mode = 'ask', allow = [], readOnly = [], openSealed = null, answer = 'once', work = null, ...more } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-paper-'))); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = { root: () => '', status: () => ({}), ...(work ? work(root) : {}) };
  const cards = []; const states = []; const steps = []; const launched = [];
  const reach = { may: async (dir) => ({ ok: allow.some((a) => dir.startsWith(path.join(root, a))), edit: !readOnly.some((a) => dir.startsWith(path.join(root, a))) }), find: async (w) => allow.filter((a) => a === w).map((a) => path.join(root, a)), roots: () => allow.map((a) => path.join(root, a)) };
  const papers = createPapers({ make: engine, ...more, reach, folder, documents: () => path.join(root, '문서'), openSealed, undo: { add: (s) => steps.push(s) }, windows: { send: (_c, s) => states.push(s), openPage: () => {} }, shell: { openPath: async (f) => { launched.push(f); return ''; } } });
  let gate; gate = createGate({ bus: createBus(), mode: () => mode, send: (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(() => gate.respond(e.id, answer)); } } });
  const ctx = { papers, asked: '문서 만들어 줘', session: 's', signal: new AbortController().signal };
  const call = async (name, args = {}) => { ctx.approved = null; try { return await gate.ask(tools[name], args, ctx) ? await tools[name].run(args, ctx) : { ok: false, denied: true }; } catch (e) { if (!e.friendly) throw e; return { ok: false, summary: e.message }; } };
  const put = (rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  return { root, reach, folder, papers, cards, states, steps, launched, call, put, ctx, files: () => fs.readdirSync(root, { recursive: true }).filter((f) => path.extname(String(f))).map(String).sort() };
}

test('새 문서는 저장할 때에만 묻고, 그전에는 디스크에 아무것도 없다', async (t) => {
  const s = setup(t);
  assert.equal((await s.call('doc_start', { name: '주간: 보고.docx', text: '# 주간 보고\n첫 줄' })).ok, true);
  await s.call('doc_write', { text: '둘째 줄' });
  assert.deepEqual([s.cards.length, s.files()], [0, []]); assert.equal(s.papers.state().name, '주간 보고.docx'); assert.equal(s.papers.view().blocks.length, 3);
  const r = await s.call('doc_save'); assert.equal(r.ok, true, r.summary);
  assert.equal(s.cards.length, 1); assert.match(s.cards[0].body, /위치: .*CE몽.*주간 보고\.docx/); assert.match(s.cards[0].body, /- 주간 보고/);
  assert.deepEqual(s.files(), [path.join('문서', 'CE몽', '주간 보고.docx')]); assert.equal(fs.readFileSync(r.data.file, 'utf8'), 'PK# 주간 보고\n첫 줄\n둘째 줄');
  assert.equal((await s.papers.launch()).ok, true); assert.deepEqual(s.launched, [r.data.file]);
  // 이어서 고치면 같은 파일에, 되돌리면 앞의 모습으로
  await s.call('doc_write', { changes: [{ find: '첫 줄', replace: '고친 줄' }] }); assert.equal((await s.call('doc_save')).ok, true);
  assert.equal(s.files().length, 1); assert.match(fs.readFileSync(r.data.file, 'utf8'), /고친 줄/);
  assert.match(s.steps[1].back().did, /원래대로/); assert.match(fs.readFileSync(r.data.file, 'utf8'), /첫 줄/); assert.match(s.steps[0].back().did, /지웠어/); assert.deepEqual(s.files(), []);
  assert.match((await s.call('doc_save')).summary, /이미 저장했다/);
});

test('물어보는 정도를 낮추면 카드 없이 저장하고, 안 하겠다고 하면 남기지 않는다', async (t) => {
  const s = setup(t, { mode: 'smart' }); await s.call('doc_start', { name: 'a.docx', text: '글' }); assert.equal((await s.call('doc_save')).ok, true); assert.equal(s.cards.length, 0);
  const no = setup(t, { answer: 'deny' }); await no.call('doc_start', { name: 'a.docx', text: '글' }); assert.equal((await no.call('doc_save')).denied, true); assert.deepEqual(no.files(), []);
});

test('있던 문서는 원래 것을 두고 옆에 만들고, 바꿔 달라고 했을 때만 덮어쓴다', async (t) => {
  const s = setup(t, { allow: ['일감'] }); const file = s.put('일감/보고.docx', 'PK# 1월\n내용');
  const r = await s.call('doc_start', { from: '보고.docx' }); assert.equal(r.ok, true, r.summary); assert.equal(r.outside, true); assert.match(r.data, /<자료 제목="보고\.docx">\n# 1월/);
  assert.match((await s.call('doc_save')).summary, /아직 고친 것이 없다/);
  const missed = await s.call('doc_write', { changes: [{ find: '1월', replace: '2월' }, { find: '없는 글', replace: 'x' }] }); assert.equal(missed.ok, true); assert.match(missed.summary, /2번째: 그 글을 못 찾았어/);
  assert.equal((await s.call('doc_save')).ok, true); assert.equal(fs.readFileSync(file, 'utf8'), 'PK# 1월\n내용'); assert.equal(fs.readFileSync(path.join(s.root, '일감/보고 (고친 것).docx'), 'utf8'), 'PK# 2월\n내용');
  await s.call('doc_start', { from: '보고.docx' }); await s.call('doc_write', { changes: [{ find: '1월', replace: '3월' }] }); assert.equal((await s.call('doc_save', { overwrite: true })).ok, true);
  assert.match(fs.readFileSync(file, 'utf8'), /3월/); assert.match(s.cards.at(-1).title, /바꿀까/); assert.equal(s.files().length, 2);
});

test('그사이 문서가 바뀌면 덮어쓰지 않는다', async (t) => {
  const s = setup(t, { allow: ['일감'] }); const file = s.put('일감/보고.docx', 'PK1월'); await s.call('doc_start', { from: file }); await s.call('doc_write', { changes: [{ find: '1월', replace: '2월' }] });
  fs.writeFileSync(file, 'PK다른 사람이 고침'); assert.match((await s.call('doc_save', { overwrite: true })).summary, /바뀌어서 멈췄어/); assert.equal(fs.readFileSync(file, 'utf8'), 'PK다른 사람이 고침');
});

test('허락받은 폴더나 직접 놓은 파일만 연다', async (t) => {
  const s = setup(t, { allow: ['일감', '보기만'], readOnly: ['보기만'] }); const away = s.put('남의 것/비밀.docx', 'PK글'); s.put('보기만/규정.docx', 'PK1조');
  assert.match((await s.call('doc_start', { from: away })).summary, /허락받지 않은/); assert.match((await s.call('doc_start', { from: '비밀.docx' })).summary, /끌어다 놓아/);
  s.papers.dropped(away); assert.equal((await s.call('doc_start', { from: '비밀' })).ok, true);
  await s.call('doc_start', { from: '규정.docx' }); await s.call('doc_write', { changes: [{ find: '1조', replace: '2조' }] });
  assert.match((await s.call('doc_save', { overwrite: true })).summary, /읽기만/); const r = await s.call('doc_save'); assert.match(r.data.file, /문서.CE몽.규정 \(고친 것\)\.docx$/);
  assert.match((await s.call('doc_save', { where: '모르는 폴더' })).summary, /못 찾았거나/);
});

test('보안 문서는 사내 OpenCode로 열고, 저장할 때 늘 묻고, 원래 문서는 덮어쓰지 않는다', async (t) => {
  const s = setup(t, { mode: 'auto', allow: ['일감'], openSealed: async () => ({ ok: true, bytes: Buffer.from('PK1월') }) }); const file = s.put('일감/보안.docx', '<## DRM ##>잠긴 것');
  assert.match((await s.call('doc_start', { from: file })).summary, /회사에서 되는 길로 열었어/); await s.call('doc_write', { changes: [{ find: '1월', replace: '2월' }] });
  assert.match((await s.call('doc_save', { overwrite: true })).summary, /보안이 사라진다/); assert.equal((await s.call('doc_save')).ok, true); assert.equal(s.cards.length, 1); assert.match(s.cards[0].body, /^⚠ 원래 문서에는/);
  assert.equal(fs.readFileSync(file, 'utf8'), '<## DRM ##>잠긴 것');
  const no = setup(t, { allow: ['일감'], openSealed: async () => ({ ok: false, error: '볼 권한이 없어.' }) }); no.put('일감/보안.docx', '<## DRM'); assert.match((await no.call('doc_start', { from: '보안.docx' })).summary, /권한/);
});

test('회사가 보안을 다시 거는 길을 적어 두면 저장한 뒤 다시 걸고, 못 걸면 덮어쓴 것을 되돌린다', async (t) => {
  let works = true; const way = Object.assign(async () => ({ ok: true, bytes: Buffer.from('PK1월') }), { canProtect: () => true, protect: async (f) => { if (works) fs.writeFileSync(f, `<DRM>${fs.readFileSync(f)}`); return works; } });
  const s = setup(t, { mode: 'auto', allow: ['일감'], openSealed: way }); const file = s.put('일감/보안.docx', '<## DRM ##>잠긴 것'); const fix = async (find, replace) => s.call('doc_write', { changes: [{ find, replace }] });
  await s.call('doc_start', { from: file }); await fix('1월', '2월'); const r = await s.call('doc_save'); assert.match(r.summary, /보안도 다시 걸었어/); assert.match(s.cards[0].body, /보안을 다시 걸게/); assert.equal(fs.readFileSync(r.data.file, 'utf8'), '<DRM>PK2월');
  await fix('2월', '3월'); assert.equal((await s.call('doc_save')).ok, true); assert.equal(fs.readFileSync(r.data.file, 'utf8'), '<DRM>PK3월', '이어서 고쳐도 다시 건다'); assert.equal(s.cards.length, 1);
  assert.match(s.steps[1].back().did, /원래대로/); assert.equal(fs.readFileSync(r.data.file, 'utf8'), '<DRM>PK2월');
  works = false; await s.call('doc_start', { from: file }); await fix('1월', '4월'); assert.match((await s.call('doc_save', { overwrite: true })).summary, /원래 문서로 돌려놨어/); assert.equal(fs.readFileSync(file, 'utf8'), '<## DRM ##>잠긴 것');
  const beside = await s.call('doc_save'); assert.equal(beside.ok, true); assert.match(beside.summary, /보안은 다시 걸지 못했어/);
});

test('글만 뽑아 주는 길로 연 문서는 같은 이름의 새 문서로 이어 쓴다', async (t) => {
  const s = setup(t, { mode: 'auto', allow: ['일감'], openSealed: async () => ({ ok: true, bytes: Buffer.from('# 1월\n내용'), plain: true }) }); s.put('일감/보안.hwpx', '<## DRM');
  assert.match((await s.call('doc_start', { from: '보안.hwpx' })).summary, /글만 가져왔어/); await s.call('doc_write', { changes: [{ find: '내용', replace: '새 내용' }] });
  const r = await s.call('doc_save'); assert.equal(r.ok, true, r.summary); assert.equal(s.cards.length, 1); assert.match(r.data.file, /보안\.docx$/); assert.equal(fs.readFileSync(r.data.file, 'utf8'), 'PK# 1월\n새 내용');
});

test('사용자가 시키지 않은 일에서는 문서를 쓰지 않고, 못 만드는 형식은 알려 준다', async (t) => {
  const s = setup(t); s.ctx.asked = ''; assert.match((await s.call('doc_start', { name: 'a.docx' })).summary, /직접 시킨 일이 아니라/); s.ctx.asked = 'x';
  assert.match((await s.call('doc_start', { name: '보고.hwp' })).summary, /docx로 만들고/); assert.match((await s.call('doc_start', { from: s.put('a.doc', 'x') })).summary, /허락받지 않은/); assert.match((await s.call('doc_write', { text: 'x' })).summary, /먼저 시작/);
});

test('화면의 저장 단추와 "저장해 줘"는 그 말이 곧 허락이고, 보안 문서만 한 번 더 묻는다', async (t) => {
  const s = setup(t, { allow: ['일감'], openSealed: async () => ({ ok: true, bytes: Buffer.from('PK# 비밀\n하나') }) });
  const say = (casual) => casual; const talk = async (text) => { const hit = s.papers.kit.match(text); return hit ? (await s.papers.kit.run(hit, { say })).content : null; };
  assert.equal(await talk('저장해 줘'), null, '쓰는 문서가 없으면 AI가 듣는다');
  await s.call('doc_start', { name: '보고.docx', text: '# 보고\n내용' });
  assert.match((await s.papers.save()).error, /쓰는 중/); s.papers.settle('s');
  assert.match(await talk('쓰던 문서 보여 줘'), /지금 모습/); assert.equal(s.papers.unsaved(), true); assert.match(s.papers.brief('s'), /아직 저장 안 함/);
  assert.match(await talk('문서 저장해 줘'), /저장했어.*보고\.docx/); assert.equal(s.cards.length, 0); assert.equal(s.papers.unsaved(), false); assert.match(await talk('방금 만든 문서 열어 줘'), /열었어/); assert.equal(s.launched.length, 1);
  s.put('일감/비밀.docx', '<## 보안 ##>'); await s.call('doc_start', { from: '비밀.docx' }); await s.call('doc_write', { changes: [{ find: '하나', replace: '둘' }] }); s.papers.settle('s');
  const no = await s.papers.save(); assert.deepEqual([no.ok, no.sealed], [false, true]); assert.match(await talk('저장해 줘'), /보안이 없는 파일/);
  const yes = await s.papers.save(true); assert.equal(yes.ok, true, yes.error); assert.match(yes.file, /비밀 \(고친 것\)\.docx$/);
});

test('가려진 값은 문서에 그대로 쓰지 않고, 긴 문서는 쪽을 나눠 본다', async (t) => {
  const s = setup(t);
  assert.match((await s.call('doc_start', { name: 'a.md', text: '계정 [비밀번호 1]' })).summary, /가려진 값/);
  await s.call('doc_start', { name: 'a.md', text: '# 긴 글\n' + '가나다라마바사아자차\n'.repeat(2500) });
  const r = await s.call('doc_write', { page: 2 }); assert.match(r.data, /3쪽 가운데 2쪽/); assert.equal(r.outside, true);
});

test('진짜 엔진으로: 만들고, 저장하고, 다시 열어 고쳐도 내용이 그대로다', async (t) => {
  const { extractText } = require('../app/main/ingest/text');
  const s = setup(t, { make: undefined, allow: ['문서'] }); const read = (f) => { const r = extractText(f, {}); assert.equal(r.ok, true, r.error); return r.text; };
  const text = '# 주간 보고\n이번 주 수율은 **97.3%**\n\n## 현황\n| 공정 | 수율 |\n|---|---|\n| 노광 | 97.3% |\n\n- 챔버 점검\n- 답변 보내기';
  await s.call('doc_start', { name: '보고.docx', text }); const made = await s.call('doc_save'); assert.equal(made.ok, true, made.summary); assert.match(read(made.data.file), /^주간 보고[\s\S]*노광\t97\.3%[\s\S]*챔버 점검/);
  const shown = await s.call('doc_start', { from: '보고.docx' }); assert.match(shown.data, /# 주간 보고[\s\S]*\| 노광 \| 97\.3% \|[\s\S]*- 챔버 점검/);
  const w = await s.call('doc_write', { changes: [{ find: '97.3%', replace: '98.1%', all: true }, { after: '현황', add: '지난주보다 올랐음' }, { find: '없는 글', replace: 'x' }] });
  assert.equal(w.ok, true); assert.match(w.summary, /2곳[\s\S]*못 한 것: 3번째/);
  const again = await s.call('doc_save', { overwrite: true }); assert.equal(again.ok, true, again.summary); assert.match(read(again.data.file), /98\.1%[\s\S]*현황\n지난주보다 올랐음[\s\S]*노광\t98\.1%/);
  await s.call('doc_start', { name: '수율.xlsx', text: '## 1월\n| 날짜 | 수율 |\n|---|---|\n| 1/1 | 97.3% |\n| 1/2 | 97.9% |' }); const sheet = await s.call('doc_save'); assert.match(read(sheet.data.file), /1월[\s\S]*수율/);
  assert.match((await s.call('doc_start', { from: '수율.xlsx' })).data, /\[시트: 1월\]\n {3}\| A \| B \|\n1: \| 날짜 \| 수율 \|/);
  const c = await s.call('doc_write', { changes: [{ cell: 'B2', value: '95.0%' }, { append: [['1/3', '=AVERAGE(B2:B3)']] }] }); assert.equal(c.ok, true, c.summary); const saved = await s.call('doc_save'); assert.match(saved.data.file, /수율\.xlsx$/); assert.match(read(saved.data.file), /95/);
  await s.call('doc_start', { name: '발표.pptx', text: '# 진행 상황\n## 한 일\n- 노광 조정\n## 할 일\n- 점검' }); const deck = await s.call('doc_save'); assert.match(read(deck.data.file), /진행 상황[\s\S]*노광 조정[\s\S]*점검/);
  assert.deepEqual(s.papers.view().blocks.map((b) => b.title), ['진행 상황', '한 일', '할 일']);
});

const fix = (s, find, replace) => s.call('doc_write', { changes: [{ find, replace }] });
// 진짜 폴더 맡기기와 잇는다. 규칙 줄은 설정의 "내 PC 폴더"와 같은 모양
async function withFolder(t, places) {
  const { createFolderWork } = require('../app/main/folder');
  const config = { capabilities: { folder: true }, folder: { scope: 'pick', places: [], run: false, trust: false } }; let work;
  const s = setup(t, { work: (root) => { work = createFolderWork({ getConfig: () => config, protectedBy: () => [], homeDirs: () => [] }); config.folder.places = places.map((p) => path.join(root, p)); fs.mkdirSync(path.join(root, '일감')); return work; } });
  const open = await work.openAt(path.join(s.root, '일감')); assert.equal(open.ok, true, open.error);
  return { ...s, work, config };
}

test('맡은 폴더 안에서도 하위 폴더에 정해 둔 "읽기만"을 지킨다', async (t) => {
  const s = await withFolder(t, ['일감/규정|read']); const file = s.put('일감/규정/지침.docx', 'PK1조'); s.put('일감/보고.docx', 'PK1월');
  await s.call('doc_start', { from: '규정/지침.docx' }); await fix(s, '1조', '2조');
  assert.match((await s.call('doc_save', { overwrite: true })).summary, /읽기만/); assert.match((await s.call('doc_save', { where: '규정' })).summary, /읽기만/); assert.equal(fs.readFileSync(file, 'utf8'), 'PK1조');
  const r = await s.call('doc_save'); assert.equal(path.dirname(r.data.file), path.join(s.root, '일감'), '옆에 못 두면 맡은 폴더에 둔다'); assert.equal((await s.call('doc_start', { from: '보고.docx' })).ok, true);
  await fix(s, '1월', '2월'); const made = await s.call('doc_save', { where: '새 폴더' }); assert.equal(path.dirname(made.data.file), path.join(s.root, '일감', '새 폴더'));
  s.reach.find = async () => [path.join(s.root, '바탕화면')]; await fix(s, '2월', '3월'); assert.match((await s.call('doc_save', { where: '바탕화면' })).summary, /허락받지 않은/, '이름이 같은 폴더를 맡은 폴더 안에 새로 만들지 않는다');
});

test('문서를 연 뒤에 권한을 거두면 덮어쓰지 않고, 카드를 보는 사이에 거둬도 멈춘다', async (t) => {
  const s = await withFolder(t, []); const file = s.put('일감/보고.docx', 'PK1월'); await s.call('doc_start', { from: file }); await fix(s, '1월', '2월');
  const plan = await s.papers.plan('s', { overwrite: true }); s.work.close();
  assert.match((await s.papers.keep(plan)).error, /저장할 수 없어서 멈췄어/); assert.match((await s.call('doc_save', { overwrite: true })).summary, /바꿀 수 없으니/); assert.equal(fs.readFileSync(file, 'utf8'), 'PK1월');
  const r = await s.call('doc_save'); assert.match(r.data.file, /문서.CE몽.보고 \(고친 것\)\.docx$/, '허락이 없어진 폴더 대신 내 문서에 둔다');
  await fix(s, '2월', '3월'); assert.equal((await s.call('doc_save')).data.file, r.data.file, 'CE몽 폴더에 만든 것은 이어서 고친다');
});

test('이어진 폴더로 허락 밖에 닿으면 열지도 저장하지도 않는다', async (t) => {
  const s = setup(t, { allow: ['일감'] }); s.put('일감/a.docx', 'PK1'); s.put('밖/비밀.docx', 'PK1'); fs.symlinkSync(path.join(s.root, '밖'), path.join(s.root, '일감', '이어짐'), 'junction');
  assert.match((await s.call('doc_start', { from: path.join(s.root, '일감', '이어짐', '비밀.docx') })).summary, /허락받지 않은/); s.put('일감/secret.txt', 'x'); assert.match((await s.call('doc_start', { from: path.join(s.root, '일감', 'secret.txt') })).summary, /열쇠/);
});

test('저장하지 않은 문서는 말없이 버리지 않는다', async (t) => {
  const s = setup(t, { allow: ['일감'] }); s.put('일감/b.docx', 'PK1'); await s.call('doc_start', { name: 'a.docx', text: '하나' });
  for (const args of [{ name: 'c.docx' }, { from: 'b.docx' }]) assert.match((await s.call('doc_start', args)).summary, /저장하지 않은 "a\.docx"/); assert.equal(s.papers.state().name, 'a.docx');
  assert.equal((await s.call('doc_start', { name: 'a.docx', text: '처음부터' })).ok, true, '같은 새 문서는 다시 쓸 수 있다');
  const r = await s.call('doc_start', { from: 'b.docx', drop: true }); assert.equal(r.ok, true); assert.match(r.summary, /"a\.docx"은\(는\) 버렸어/); assert.equal(s.papers.state().name, 'b.docx');
});

test('새 대화를 시작하면 끝난 문서는 닫고, 저장하지 않은 문서는 남겨 둔다', async (t) => {
  const s = setup(t); await s.call('doc_start', { name: 'a.docx', text: '하나' }); s.papers.leave('s');
  assert.equal(s.papers.state().on, true); assert.match(s.papers.brief('s'), /앞 대화에서 쓰던 "a\.docx"/); assert.match((await s.call('doc_start', { name: 'a.docx', text: '다른 글' })).summary, /저장하지 않은/, '이름이 같아도 앞 대화의 글은 지키고 묻는다');
  await s.call('doc_write', { text: '둘' }); assert.match(s.papers.brief('s'), /뒤에 열려 있다/); await s.call('doc_save'); s.papers.leave('s'); assert.deepEqual([s.papers.state().on, s.papers.brief('s')], [false, '']);
  const { createChatService } = require('../app/main/care/services'); const left = []; createChatService({ papers: { leave: (x) => left.push(x) }, openCode: { forget() {} } }).forget('main'); assert.deepEqual(left, ['main']);
});

test('되돌리기는 같은 이름과 내용으로 다시 만든 파일을 지우지 않는다', async (t) => {
  const s = setup(t); await s.call('doc_start', { name: 'a.docx', text: '글' }); const { file } = (await s.call('doc_save')).data;
  const copy = `${file}.copy`; fs.copyFileSync(file, copy); fs.rmSync(file); fs.renameSync(copy, file);
  assert.match(s.steps[0].back().skipped, /다시 만든 파일/); assert.equal(fs.existsSync(file), true); assert.deepEqual(fs.readdirSync(path.dirname(file)), ['a.docx'], '쓰다 만 파일이 남지 않는다');
});

test('보안 문서에서 온 내용은 두 번째로 다른 곳에 저장할 때도, 새 문서로 옮겨 적을 때도 묻는다', async (t) => {
  const s = setup(t, { mode: 'auto', allow: ['일감'], openSealed: async () => ({ ok: true, bytes: Buffer.from('PK1월') }) }); s.put('일감/보안.docx', '<## DRM ##>');
  await s.call('doc_start', { from: '보안.docx' }); await fix(s, '1월', '2월'); await s.call('doc_save'); assert.equal(s.cards.length, 1); await fix(s, '2월', '3월'); await s.call('doc_save'); assert.equal(s.cards.length, 1, '이미 허락한 그 파일에 이어 저장');
  await s.call('doc_save', { name: '사본' }); assert.equal(s.cards.length, 2);
  let read = true; const m = setup(t, { mode: 'auto', work: () => ({ sealed: () => read }) }); await m.call('doc_start', { name: 'a.docx', text: '옮긴 글' }); await m.call('doc_save'); assert.match(m.cards[0].body, /이번에 읽은 회사 보안 문서/);
  read = false; await m.call('doc_write', { text: '더' }); await m.call('doc_save'); assert.equal(m.cards.length, 1);
});

test('있던 글 파일은 적힌 그대로 보여 주고, 줄바꿈과 앞머리 표시를 지키고, CSV는 표로 보인다', async (t) => {
  const s = setup(t, { make: undefined, mode: 'auto', allow: ['일감'] }); const file = s.put('일감/수율.csv', '\ufeff날짜,수율\r\n1/1,"97.3"\r\n1/2,97.9\r\n');
  const r = await s.call('doc_start', { from: '수율.csv' }); assert.match(r.data, /날짜,수율\n1\/1,"97\.3"/); assert.deepEqual(s.papers.view().blocks[0].rows, [['날짜', '수율'], ['1/1', '97.3'], ['1/2', '97.9']]);
  assert.equal((await fix(s, '수율\n1/1,"97.3"', '수율\n1/1,"98.0"')).ok, true); await s.call('doc_save', { overwrite: true }); assert.equal(fs.readFileSync(file, 'utf8'), '\ufeff날짜,수율\r\n1/1,"98.0"\r\n1/2,97.9\r\n');
  s.put('일감/메모.md', '# 메모\n**굵게** 적음'); const md = await s.call('doc_start', { from: '메모.md' }); assert.match(md.data, /\*\*굵게\*\* 적음/); assert.equal((await fix(s, '**굵게**', '보통')).ok, true);
});

test('새 파일을 올리다 막히면 빈 파일을 남기지 않고, 같은 이름이 생겼으면 덮지 않는다', (t) => {
  const { write } = require('../app/main/papers/disk'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-disk-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.md'); const real = fs.renameSync; let left = 99;
  t.mock.method(fs, 'renameSync', (a, b) => { if (left > 0) { left -= 1; throw Object.assign(new Error('no'), { code: 'EPERM' }); } return real(a, b); });
  assert.match(write({ file, bytes: Buffer.from('1') }).error, /열려 있거나/); assert.deepEqual(fs.readdirSync(dir), []);
  left = 2; assert.equal(write({ file, bytes: Buffer.from('1') }).ok, true, '잠깐 잡혀 있던 것은 기다렸다가 한다'); assert.equal(write({ file, bytes: Buffer.from('2') }).ok, false); assert.equal(fs.readFileSync(file, 'utf8'), '1'); assert.deepEqual(fs.readdirSync(dir), ['a.md']);
});
