'use strict';
// 팀 보관함 관리 도구(ledger.cmd): 바꾸는 일은 --yes가 있을 때만, 개인정보 값은 보여 주지 않고, 지운 내용은 되살아나지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeTeam } = require('./helpers/ledger');
const { createLedgerAdmin } = require('../app/main/ledger/admin');
const { openStorage, guarded } = require('../app/main/ledger/storage');
const { readTable, parseCsv, dayOf } = require('../app/main/ledger/importCsv');
const { createFakeStorage, ledgerConnection } = require('../scripts/fake-storage');
const { readArgs, main } = require('../scripts/ledger');

function admin(team, { id = 'boss1', storage = openStorage({ kind: 'folder', dir: team.dir }), patterns = [] } = {}) {
  const tool = createLedgerAdmin({ storage, getConfig: () => ({ user: { id, name: '', nickname: '' }, team: { alias: '관리 담당' }, ledger: {} }), policy: () => ({ redactPatterns: patterns }), now: team.clock.now });
  return async (name, args) => { const r = await tool.run(name, args); return { ...r, text: r.lines.join('\n') }; };
}
function tempDir(t) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-admin-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }
async function twoPeople(t) {
  const team = makeTeam(t);
  const a = team.person('ua', { alias: '설계 담당' });
  const b = team.person('ub', { alias: '측정 담당' });
  const { id } = await a.ledger.addProject({ name: '고객A 신규 샘플', customer: '고객A' });
  await a.ledger.addRecord({ project: id, kind: 'decision', text: '두께를 3%로 확정' });
  await b.ledger.sync();
  await b.ledger.addRecord({ project: id, kind: 'risk', text: '장비 점검이 늦어짐', due: '2026-12-28' });
  await a.ledger.sync();
  return { team, a, b, project: id };
}

test('상태와 검증: 깨진 곳을 찾고, 보기만 할 때는 아무것도 적지 않는다', async (t) => {
  const { team } = await twoPeople(t);
  const run = admin(team);
  const before = team.raw();
  const s = await run('status');
  assert.match(s.text, /과제 1개 \(진행 1\) · 기록 2건 · 열린 일 1건/);
  assert.match(s.text, /깨지거나 빠진 줄 없음/);
  assert.equal((await run('verify')).text.split('\n').at(-1), '모두 온전해!');
  assert.equal(team.raw(), before);
  const file = team.files()[0];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  fs.writeFileSync(file, [lines[0].replace('고객A', '고객B'), ...lines.slice(1)].join('\n'));
  const v = await run('verify');
  assert.equal(v.ok, false);
  assert.match(v.text, /ua\/2026-12\.jsonl: 읽지 못하는 줄 1개, 빠지거나 바뀐 곳 1곳/);
  assert.match((await run('status')).text, /갈 곳 없는 기록 2건/);
});

test('저장소 확인: 공유 폴더는 시험 폴더에서, 쓰는 중인 API는 읽기만, 빈 API는 모두 보고 비운다', async (t) => {
  const { team } = await twoPeople(t);
  const before = team.raw();
  assert.match((await admin(team)('check')).text, /약속 14가지를 모두 지켜/);
  assert.equal(team.raw(), before);
  assert.deepEqual(fs.readdirSync(team.dir), ['ledger']);
  const api = apiStorage(team);
  assert.match((await admin(team, { storage: api.storage })('check')).text, /14가지를 모두 지켜.*비워 뒀어/);
  assert.ok([...api.files.values()].every((b) => !b.length));
  api.files.set('ua/2026-12.jsonl', fs.readFileSync(team.files()[0]));
  const calls = api.writes();
  assert.match((await admin(team, { storage: api.storage })('check')).text, /쓰기는 시험하지 않았어/);
  assert.equal(api.writes(), calls);
  api.shrink = true;
  const bad = await admin(team, { storage: api.storage })('check');
  assert.equal(bad.ok, false);
  assert.match(bad.text, /바이트 수여야 함/);
});

// 서버를 띄우지 않고 약속만 흉내 낸 API 저장소
function apiStorage() {
  const { createHash } = require('node:crypto');
  const { createApiStorage } = require('../app/main/ledger/storage/api');
  const files = new Map();
  const box = { files, info: '', n: 0, shrink: false };
  const tag = (b) => createHash('sha256').update(b).digest('hex').slice(0, 12);
  const conflict = () => { throw Object.assign(new Error('다름'), { status: 409 }); };
  const call = async (name, a) => {
    if (['append', 'replace', 'save_info'].includes(name)) box.n += 1;
    if (name === 'segments') return { items: [...files].filter(([n]) => n.slice(-13, -6) >= a.from).map(([n, b]) => ({ name: n, size: b.length * (box.shrink ? 2 : 1), tag: tag(b) })) };
    if (name === 'info') return { text: box.info };
    if (name === 'save_info') { box.info = a.text; return {}; }
    const old = files.get(a.name) || Buffer.alloc(0);
    if (name === 'read') return { text: old.toString('utf8', a.from), size: old.length };
    if (name === 'append' ? old.length !== a.at : tag(old) !== a.tag) conflict();
    const next = name === 'append' ? Buffer.concat([old, Buffer.from(a.text)]) : Buffer.from(a.text);
    files.set(a.name, next);
    return { size: next.length, tag: tag(next) };
  };
  return Object.assign(box, { storage: guarded(createApiStorage({ call, where: '흉내' })), writes: () => box.n });
}

test('개인정보 다시 보기: 값은 보여 주지 않고, --yes면 모두에게 가리고 남긴 사람에게 알린다', async (t) => {
  const { team, a, b, project } = await twoPeople(t);
  const { id } = await a.ledger.addRecord({ project, kind: 'note', text: 'PJT-AB12 자료 정리' });
  const run = admin(team, { patterns: [{ type: '과제코드', pattern: 'PJT-[A-Z0-9]{4,}' }] });
  const r = await run('privacy');
  assert.equal(r.ok, false);
  assert.match(r.text, /걸린 것: 기록 1건, 과제 0개\n {2}과제코드 2곳/);
  assert.ok(r.text.includes(id) && !r.text.includes('PJT-AB12') && !r.text.includes('자료 정리'));
  await b.ledger.sync();
  assert.equal(b.ledger.search({ query: 'PJT-AB12' }).total, 1);
  assert.match((await run('privacy', { yes: true })).text, /1건을 모두에게 안 보이게 가렸어/);
  await b.ledger.sync(); await a.ledger.sync();
  assert.equal(b.ledger.search({ query: 'PJT-AB12' }).total, 0);
  assert.equal(a.letters.at(-1).kind, 'report');
  assert.match((await admin(team)('privacy')).text, /걸린 것이 없어/);
});

test('보존 기간: 관리자만, 떠난 사람의 것까지 저장소에서 내용을 지운다', async (t) => {
  const { team, a, project } = await twoPeople(t);
  await a.ledger.setProject(project, { stage: 'done' });
  const boss = admin(team);
  assert.match((await boss('team', { name: '우리 팀', keep: 12, manager: 'me' })).text, /끝난 과제 보존: 12개월\n관리자: boss1 \(나\)/);
  assert.match((await boss('keep')).text, /지울 것이 없어/);
  team.clock.days(400);
  assert.match((await boss('keep')).text, /과제 1개와 거기 남긴 기록 2건[\s\S]*--yes/);
  assert.ok(team.raw().includes('두께를 3%로 확정'));
  assert.match((await admin(team, { id: 'other1' })('keep', { yes: true })).text, /관리자만/);
  assert.ok(team.raw().includes('두께를 3%로 확정'));
  assert.match((await boss('keep', { yes: true })).text, /지우고 다시 읽어 확인했어/);
  for (const word of ['두께를', '장비 점검', '고객A']) assert.ok(!team.raw().includes(word), word);
  assert.match((await boss('verify')).text, /모두 온전해/);
  assert.match((await admin(team, { id: 'other1' })('team', { name: '바꿈' })).text, /관리자만/);
});

test('관리자가 지운 기록은 관리자가 바뀌어도 되살아나지 않고, 떠난 사람의 것은 keep이 내용까지 지운다', async (t) => {
  const { team, a, b, project } = await twoPeople(t);
  const boss = admin(team);
  await boss('team', { name: '우리 팀', manager: 'me' });
  const c = team.person('boss1', { alias: '관리 담당' });
  await c.ledger.sync();
  const target = c.ledger.search({ query: '장비 점검' }).items[0];
  assert.equal((await c.ledger.eraseRecord(target.id)).verified, true);
  // 관리자를 넘기고 물러난다. 예전에 한 일은 그대로 남아야 한다.
  assert.equal((await c.ledger.setInfo({ managers: ['boss2'] })).ok, true);
  assert.deepEqual(c.ledger.info().managers, ['boss2']);
  await a.ledger.sync();
  assert.equal(a.ledger.search({ query: '장비 점검' }).total, 0);
  assert.equal((await c.ledger.setInfo({ name: '바꿈' })).ok, false);
  // 쓴 사람(ub)이 떠나서 CE몽을 켜지 않으면 저장소에는 내용이 남아 있다.
  assert.ok(team.raw().includes('장비 점검이 늦어짐'));
  const next = admin(team, { id: 'boss2' });
  assert.match((await next('keep')).text, /관리자가 지웠는데 내용이 남아 있는 기록 1건[\s\S]*--yes/);
  assert.match((await next('keep', { yes: true })).text, /지우고 다시 읽어 확인했어/);
  assert.ok(!team.raw().includes('장비 점검이 늦어짐'));
  assert.ok(team.raw().includes('두께를 3%로 확정'));
  assert.match((await next('verify')).text, /모두 온전해/);
  await b.ledger.sync();
  assert.equal(b.ledger.open(project).total, 1);
});

test('팀 설정 파일이 사라지거나 깨져도 관리자와 보존 기간을 잊지 않는다', async (t) => {
  const { team, a } = await twoPeople(t);
  assert.equal((await a.ledger.setInfo({ name: '우리 팀', keepMonths: 24 })).ok, true);
  const file = path.join(team.dir, 'ledger', 'ledger.json');
  for (const spoil of [() => fs.writeFileSync(file, '{"schema":1,'), () => fs.rmSync(file)]) {
    spoil();
    await a.ledger.sync();
    assert.deepEqual(a.ledger.info(), { schema: 1, name: '우리 팀', managers: ['ua'], keepMonths: 24 });
  }
  assert.equal((await a.ledger.setInfo({ keepMonths: 12 })).ok, true);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).keepMonths, 12);
});

test('내용을 지우는 사이에 새 줄이 붙으면 바꾸지 않아서 새 줄을 잃지 않는다', async (t) => {
  const { team } = await twoPeople(t);
  const storage = openStorage({ kind: 'folder', dir: team.dir });
  const file = team.files()[0];
  const [seg] = (await storage.list({ from: '' })).filter((f) => f.name.startsWith('ua/'));
  // 임시 파일을 쓰는 순간에 다른 PC가 한 줄을 붙인 상황
  const fsp = require('node:fs/promises');
  const open = fsp.open;
  t.after(() => { fsp.open = open; });
  fsp.open = async (at, flags) => { const h = await open(at, flags); if (flags === 'wx') { fsp.open = open; fs.appendFileSync(file, '새 줄\n'); } return h; };
  const r = await storage.replace(seg.name, Buffer.from('바뀐 내용\n'), seg.tag);
  assert.deepEqual([r.ok, r.moved], [false, true]);
  assert.match(fs.readFileSync(file, 'utf8'), /두께를 3%로 확정[\s\S]*새 줄\n$/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.tmp')), []);
});

test('사본과 되살리기: 없어지거나 잘린 것만 되살리고, 지운 내용은 되살아나지 않는다', async (t) => {
  const { team, a, b, project } = await twoPeople(t);
  const out = tempDir(t);
  const run = admin(team);
  assert.match((await run('backup', { dir: path.join(team.dir, '사본') })).text, /팀 폴더 안에는 사본을 두지 않아/);
  assert.match((await run('backup', { dir: out })).text, /cemong-ledger-20261224-0900\d\d\n {2}파일 2개/);
  const kept = path.join(out, fs.readdirSync(out)[0]);
  assert.match((await run('restore', { dir: kept })).text, /그대로인 파일 2개, 되살릴 파일 0개/);
  const whole = team.raw();
  const [fa, fb] = team.files();
  const text = fs.readFileSync(fa, 'utf8');
  fs.writeFileSync(fa, text.slice(0, text.indexOf('\n') + 1));
  fs.rmSync(fb);
  assert.match((await run('restore', { dir: kept })).text, /되살릴 파일 2개[\s\S]*(?:뒤가 잘림[\s\S]*없어짐|없어짐[\s\S]*뒤가 잘림)[\s\S]*--yes/);
  assert.match((await run('restore', { dir: kept, yes: true })).text, /되살리고 다시 읽어 확인했어/);
  assert.equal(team.raw(), whole);
  // 사본을 만든 뒤 지운 내용
  const mine = a.ledger.search({ mine: true, project }).items[0];
  await a.ledger.eraseRecord(mine.id);
  assert.match((await run('restore', { dir: kept, yes: true })).text, /내용이 달라진 파일 1개는 그대로 둬/);
  assert.ok(!team.raw().includes('두께를'));
  // 오래된 사본은 부탁했을 때만, 우리가 만든 폴더만 지운다
  fs.mkdirSync(path.join(out, 'cemong-ledger-20200101-000000'));
  team.clock.days(40);
  await run('backup', { dir: out });
  assert.equal(fs.readdirSync(out).length, 3);
  assert.match((await run('backup', { dir: out, days: 30 })).text, /지난 사본 1개를 지웠어/);
  assert.ok(!fs.existsSync(kept) && fs.existsSync(path.join(out, 'cemong-ledger-20200101-000000')));
  fs.writeFileSync(path.join(out, 'x.csv'), '');
  assert.match((await run('restore', { dir: out })).text, /사본 폴더를 적어 줘/);
  // 공유 폴더에서 사내 서버로 옮기기: 사본을 빈 서버에 되살리면 된다
  await run('backup', { dir: out });
  const last = path.join(out, fs.readdirSync(out).filter((f) => f.startsWith('cemong-ledger-2')).sort().at(-1));
  const api = apiStorage();
  const there = admin(team, { storage: api.storage });
  assert.match((await there('restore', { dir: last, yes: true })).text, /되살릴 파일 2개[\s\S]*다시 읽어 확인했어/);
  assert.equal((await there('verify')).ok, true);
  assert.equal((await there('status')).lines[2], (await run('status')).lines[2]);
});

const CSV = ['\uFEFF과제,고객,목표,단계,과제 기한,종류,제목,내용,날짜,기한,상태,담당자',
  '고객B 평가,고객B,1차 평가 끝내기,진행,2027-02-01,,,,,,,홍길동',
  '고객B 평가,,,,,위험,"장비, 점검 지연","첫 줄\n둘째 ""줄""",2026.12.20,2026/12/28,,홍길동',
  '고객B 평가,,,,,결정,조건은 B안,연락처 010-1234-5678,20261221,,,',
  '고객A 신규 샘플,,,,,,샘플 출하 완료,,,,,',
  '고객C 검토,,,이상한 단계,,,,,,,,',
  '고객B 평가,,,,,마일스톤,1차 출하,,,,,',
  '고객B 평가,,,,,진행,날짜가 이상함,,12/24,,,'].join('\r\n');

test('과제 목록 들여오기: 미리보기, 한 번 더 해도 그대로, 개인정보와 사람 이름은 빼고', async (t) => {
  const { team, b } = await twoPeople(t);
  const file = path.join(tempDir(t), '목록.csv');
  fs.writeFileSync(file, CSV);
  const run = admin(team);
  const before = team.raw();
  const look = await run('import', { file });
  assert.match(look.text, /새 과제 1개, 이미 있는 과제 1개\(내용은 그대로 둠\), 새 기록 3건/);
  assert.match(look.text, /개인정보 같은 것 1곳은 빼고/);
  assert.match(look.text, /읽지 않은 칸: 담당자/);
  assert.match(look.text, /넣지 못하는 줄 3개:\n {2}7번째 줄: 단계는[\s\S]*8번째 줄: 마일스톤에는[\s\S]*9번째 줄: 날짜 칸을 읽지 못했어/);
  assert.equal(team.raw(), before);
  assert.match((await run('import', { file, yes: true })).text, /저장하고 다시 읽어 확인했어/);
  await b.ledger.sync();
  const p = b.ledger.projects({ query: '고객B 평가' })[0];
  assert.deepEqual([p.customer, p.goal, p.stage, p.due, p.count], ['고객B', '1차 평가 끝내기', 'doing', '2027-02-01', 2]);
  const risk = b.ledger.open(p.id).due[0];
  assert.deepEqual([risk.title, risk.text, risk.day, risk.due, risk.by], ['장비, 점검 지연', '첫 줄\n둘째 "줄"', '2026-12-20', '2026-12-28', '관리 담당']);
  assert.ok(!team.raw().includes('010-1234') && !team.raw().includes('홍길동'));
  const again = team.raw();
  assert.match((await run('import', { file, yes: true })).text, /새 과제 0개, 이미 있는 과제 2개.*새 기록 0건, 이미 넣은 기록 3건[\s\S]*새로 넣을 것이 없어/);
  assert.equal(team.raw(), again);
  // 신고돼서 가려진 기록은 같은 파일을 다시 넣어도 새 기록으로 돌아오지 않는다.
  await b.ledger.report(risk.id);
  assert.match((await run('import', { file, yes: true })).text, /새 기록 0건, 이미 넣은 기록 3건/);
  await b.ledger.sync();
  assert.equal(b.ledger.search({ query: '장비, 점검 지연' }).total, 0);
});

test('들여오기 표 읽기: 나누는 글자, 한글 완성형, 날짜 적는 법', () => {
  const today = '2026-12-24';
  const tab = readTable(Buffer.from('프로젝트\t제목\n고객A\t'.concat('시험 완료\n')), { today });
  assert.deepEqual([tab.records[0].record.kind, tab.records[0].record.day], ['result', today]);
  assert.equal(readTable(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('과제\t고객\n가\t나\n', 'utf16le')]), { today }).projects[0].project.customer, '나');
  assert.equal(readTable(Buffer.from([0xb0, 0xfa, 0xc1, 0xa6, 0x0a, 0xb0, 0xa1, 0x0a]), { today }).projects[0].project.name, '가'); // CP949
  assert.match(readTable(Buffer.from('이름,내용\n가,나\n'), { today }).error, /"과제" 칸을 찾지 못했어/);
  assert.equal(readTable(Buffer.from('과제,내용\n가,"열린 따옴표\n'), { today }).ok, false);
  assert.deepEqual(parseCsv('a,"b ""c"" d"\n\n1,2').rows.map((r) => [r.line, r.cells]), [[1, ['a', 'b "c" d']], [3, ['1', '2']]]);
  for (const [v, want] of [['2026-12-24', '2026-12-24'], ['26.1.5', '2026-01-05'], ['2026년 3월 2일', '2026-03-02'], ['20261224', '2026-12-24'], ['2026-12-24 0:00', '2026-12-24'], ['12/24', ''], ['2026-13-01', '']]) assert.equal(dayOf(v), want, v);
});

test('많이 넣어도 한 번에 올리는 크기를 지키고 모두 올라간다', async (t) => {
  const team = makeTeam(t);
  const file = path.join(tempDir(t), '큰목록.csv');
  fs.writeFileSync(file, `과제,제목,내용\n${Array.from({ length: 300 }, (_, i) => `큰 과제,기록 ${i},${`업무 내용 ${i} `.repeat(280)}`).join('\n')}\n`);
  const real = openStorage({ kind: 'folder', dir: team.dir });
  let most = 0;
  let times = 0;
  const run = admin(team, { storage: { ...real, append: (n, b, at) => { most = Math.max(most, b.length); times += 1; return real.append(n, b, at); } } });
  assert.match((await run('import', { file, yes: true })).text, /새 기록 300건[\s\S]*확인했어/);
  assert.ok(most < 1000000 && times > 2, `${most} ${times}`);
  assert.match((await run('status')).text, /기록 300건/);
  // 사내 API에서는 나중에 지울 수 없을 만큼 커지기 전에 멈춘다
  assert.match((await admin(team, { storage: { ...real, id: 'api' } })('import', { file })).text, /한 달에 한 사람이 넣을 수 있는 양/);
});

test('내보내기는 네 가지 파일을 만들고, 명령줄은 모르는 말을 그냥 넘기지 않는다', async (t) => {
  const { team } = await twoPeople(t);
  const dir = path.join(tempDir(t), '보관');
  assert.match((await admin(team)('export', { dir })).text, /과제 1개, 기록 2건/);
  assert.deepEqual(fs.readdirSync(dir).map((f) => path.extname(f)).sort(), ['.csv', '.jsonl', '.md', '.xlsx']);
  assert.match((await admin(team)('export', {})).text, /저장할 폴더를 적어 줘/);
  assert.match((await admin(team, { id: '' })('import', { file: 'x' })).text, /한 번 켠 뒤에/);
  assert.throws(() => readArgs(['지우기']), /모르는 일이야/);
  assert.throws(() => readArgs(['keep', '--force']), /모르는 옵션이야/);
  assert.throws(() => readArgs(['backup', 'a', 'b']), /하나만/);
  assert.deepEqual(readArgs(['team', '--keep=24', '--name=우리 팀', '--manager=me']).args, { keep: 24, name: '우리 팀', manager: 'me' });
  const said = [];
  const data = tempDir(t);
  const opts = { say: (x) => said.push(x), policyFiles: [] }; // 회사 키트에는 policy.json이 있다. 그 값에 시험이 흔들리지 않게 한다
  assert.equal(await main(['status', `--data=${data}`], opts), 1);
  assert.match(said[0], /팀 폴더가 아직 없어/);
  assert.equal(await main(['status', `--data=${data}`, `--dir=${team.dir}`], opts), 0);
  assert.match(said[1], /기록 2건/);
  assert.deepEqual(fs.readdirSync(data), []);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ledger: { store: 'api' } }));
  assert.equal(await main(['status', `--data=${data}`], opts), 1);
  assert.match(said[2], /--data를 쓸 수 없어/); // 앱을 켜지 않고 멈춘다
});

test('사내 API 저장소는 앱 안에서 돌고, 연결이 없거나 꺼져 있으면 이유를 말한다', async (t) => {
  const { look } = require('../app/main/integrations/tryOut');
  const { createIntegrations } = require('../app/main/integrations');
  const { createConfig } = require('../app/main/config');
  const spec = (name, args = {}) => Buffer.from(JSON.stringify({ name: `ledger:${name}`, args })).toString('base64url');
  const server = createFakeStorage({ token: 'test-token' });
  const port = await server.start();
  const dir = tempDir(t);
  const file = path.join(dir, 'team.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, api: [ledgerConnection(`http://127.0.0.1:${port}`, { type: 'bearer' })] }));
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const integrations = createIntegrations({ file: path.join(dir, 'mine.json'), teamFiles: [file], config, secrets: { getNamed: () => 'test-token' }, fetch });
  t.after(async () => { await integrations.close(); await server.close(); });
  assert.match((await look({ integrations: { ledger: { info: () => null } }, config, spec: spec('status') })).lines[0], /연결이 없어/);
  assert.match((await look({ integrations: { ledger: { info: () => ({ ready: false, error: '켜 줘' }) } }, config, spec: spec('status') })).lines[0], /켜 줘/);
  const checked = await look({ integrations, config, spec: spec('check') });
  assert.match(checked.lines[0], /약속 14가지를 모두 지켜/);
  // 가짜 저장소는 과제 기록만 한다. 나머지가 없어도 실패가 아니고, 무엇이 없는지와 할 일을 말한다
  assert.equal(checked.ok, true);
  assert.match(checked.lines[1], /우편함\): 아직 안 됨\. .*서버를 새 판으로 바꾸고 align\.cmd apply.*이것 없이도/);
  assert.match(checked.lines[2], /게시판\): 아직 안 됨\. .*이것 없이도/);
  assert.match(checked.lines[3], /자동 업데이트\): 아직 안 됨\. .*이것 없이도/);
  const list = path.join(dir, '목록.csv');
  fs.writeFileSync(list, '과제,제목\n고객A 신규 샘플,출하 완료\n');
  assert.equal((await look({ integrations, config, spec: spec('import', { file: list, yes: true }) })).ok, true);
  assert.match((await look({ integrations, config, spec: spec('status') })).lines.join('\n'), /사내 API · 과제 장부 저장소[\s\S]*과제 1개[\s\S]*기록 1건/);
});

test('자가 진단: 켜진 앱의 상태와 공유 폴더를 보고, 할 일을 알려 준다', async (t) => {
  const { checkLedger } = require('../app/main/ledger/health');
  const { team } = await twoPeople(t);
  const cfg = { capabilities: { team: true }, ledger: { store: 'folder' }, team: { dir: team.dir }, user: { id: 'ua' } };
  const live = (s) => checkLedger({ cfg, state: () => ({ on: true, records: 3, waiting: 0, broken: 0, cut: 0, newer: 0, at: 'x', error: '', ...s }) });
  assert.deepEqual([(await live({})).status, (await live({ error: '끊김', waiting: 2 })).status, (await live({ cut: 1 })).status, (await live({ newer: 1 })).status, (await live({ on: false, why: '골라 줘' })).status], ['ok', 'fail', 'warn', 'warn', 'skip']);
  assert.match((await live({ error: '끊김', waiting: 2 })).fix, /2개.*이 PC에/);
  assert.match((await checkLedger({ cfg })).detail, /파일 2개, 내 파일 온전함/);
  const mine = team.files().find((f) => f.split(/[\\/]/).slice(-2).some((p) => p.includes('ua')));
  fs.appendFileSync(mine, '깨진 줄\n');
  assert.equal((await checkLedger({ cfg })).status, 'warn');
  assert.equal((await checkLedger({ cfg: { ...cfg, team: { dir: path.join(team.dir, '없음') } } })).status, 'fail');
  assert.equal((await checkLedger({ cfg: { ...cfg, ledger: { store: 'api' } } })).status, 'skip');
  assert.equal((await checkLedger({ cfg: { ...cfg, capabilities: { team: false } } })).status, 'skip');
});

test('규칙이 강해지면 내가 적은 과제 글과 고치기 전의 옛 글까지 저장소에서 다시 쓴다', async (t) => {
  const team = makeTeam(t);
  const policy = {};
  const a = team.person('ua', { policy });
  const b = team.person('ub');
  const { id } = await a.ledger.addProject({ name: 'PJT-AB12 샘플', goal: 'PJT-AB12 평가', customer: '고객A' });
  const r = await a.ledger.addRecord({ project: id, kind: 'note', text: 'PJT-AB12 첫 글' });
  await a.ledger.setRecord(r.id, { title: '고친 글', text: '고친 글' });
  await b.ledger.sync();
  await b.ledger.setProject(id, { stage: 'hold' });
  await b.ledger.report(r.id);
  await a.ledger.sync();
  assert.ok(team.raw().includes('PJT-AB12'));
  policy.redactPatterns = [{ type: '과제코드', pattern: 'PJT-[A-Z0-9]{4,}' }];
  a.cache.setMeta('guard', 0);
  team.clock.days(1);
  await a.ledger.sync();
  assert.ok(!team.raw().includes('PJT-AB12'));
  await b.ledger.sync();
  const p = b.ledger.project(id);
  assert.match(p.name, /\[과제코드\] 샘플/);
  assert.deepEqual([p.stage, p.customer, p.author], ['hold', '고객A', 'ua']);
  assert.equal(b.ledger.record(r.id).title, '고친 글');
  assert.equal(b.ledger.record(r.id).hidden, 'privacy'); // 다시 적어도 신고는 그대로다
});
