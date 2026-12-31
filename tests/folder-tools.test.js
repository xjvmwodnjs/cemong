'use strict';
// 폴더 맡기기의 도구: 누가 시킨 일인지, 카드에 무엇이 보이는지, 묻지 않아도 되는 것과 늘 묻는 것, 되돌리기
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createUndo } = require('../app/main/care/undo');
const { folderTalk } = require('./helpers/folder');

test('맡은 폴더가 없으면 폴더 고르는 창을 띄우고, 고르지 않으면 아무것도 하지 않는다', async (t) => {
  const s = await folderTalk(t, { 'a.txt': '하나', 'AGENTS.md': '안내' }, { open: false });
  assert.match((await s.call('folder_read', { path: 'a.txt' })).summary, /folder_open/);
  const r = await s.call('folder_open');
  assert.ok(r.ok, r.summary); assert.equal(s.ctx.tainted, true, '폴더의 안내는 남의 글이다'); assert.equal(s.cards.length, 0);
  assert.equal((await s.call('folder_read', { path: 'a.txt' })).data.text, '<자료 제목="a.txt">\n하나\n</자료>');
  const no = await folderTalk(t, {}, { open: false, folderWork: { pickDir: async () => '' } });
  assert.match((await no.call('folder_open')).summary, /고르지 않았어/); assert.equal(no.work.active(), false);
});

test('사용자가 이번에 직접 시킨 일이 아니면 읽지도 않는다', async (t) => {
  for (const more of [{ asked: '' }, { unattended: true }]) {
    const s = await folderTalk(t, { 'a.txt': '비밀 계획' }, { more });
    for (const [name, args] of [['folder_find', {}], ['folder_read', { path: 'a.txt' }], ['folder_edit', { path: 'a.txt', edits: [{ old: '비밀', new: 'x' }] }], ['folder_write', { path: 'b.txt', content: 'x' }], ['folder_move', { path: 'a.txt' }], ['folder_run', { command: 'dir' }]]) {
      const r = await s.call(name, args); assert.equal(r.ok, false, name); assert.ok(!JSON.stringify(r).includes('비밀 계획'));
    }
    assert.equal(s.cards.length, 0); assert.equal(s.text('a.txt'), '비밀 계획'); assert.ok(fs.existsSync(s.at('a.txt')));
  }
});

test('고치기(folder_edit)는 바뀔 줄을 카드에 보이고, 거절하면 그대로 둔다', async (t) => {
  const s = await folderTalk(t, { 'src/a.py': 'x = 1\ny = 2\n' }, { answer: (_e, n) => (n === 1 ? 'deny' : 'once') });
  const edit = () => s.call('folder_edit', { path: 'src/a.py', edits: [{ old: 'y = 2', new: 'y = 3' }] });
  assert.equal((await edit()).denied, true); assert.equal(s.text('src/a.py'), 'x = 1\ny = 2\n');
  assert.match(s.cards[0].title, /src\/a\.py 고쳐도 될까/); assert.match(s.cards[0].body, /- y = 2\n\+ y = 3/); assert.equal(s.cards[0].offer, 'folder');
  const r = await edit(); assert.ok(r.ok && r.verified, r.summary); assert.equal(s.text('src/a.py'), 'x = 1\ny = 3\n'); assert.equal(s.cards.length, 2);
});

test('카드를 보는 사이 파일이 바뀌면 승인했어도 고치지 않는다', async (t) => {
  const s = await folderTalk(t, { 'a.txt': '하나\n둘\n' }, { answer: () => { fs.writeFileSync(s.at('a.txt'), '하나\n둘\n셋\n'); return 'once'; } });
  assert.match((await s.call('folder_edit', { path: 'a.txt', edits: [{ old: '둘', new: '2' }] })).summary, /바뀌어서 멈췄어/);
  assert.equal(s.text('a.txt'), '하나\n둘\n셋\n');
});

test('"이 폴더에서는 묻지 않고 고치기"는 되돌릴 수 있는 고치기에만 통하고, 오래 쉬거나 잠기면 풀린다', async (t) => {
  const s = await folderTalk(t, { 'a.txt': '1', 'run.cmd': 'echo 1', 'AGENTS.md': '안내' }, { answer: (_e, n) => (n === 1 ? 'always' : 'once') });
  const edit = (now) => s.call('folder_write', { path: 'a.txt', content: String(now) });
  await edit(2); assert.equal(s.work.trust(), true); await edit(3); await edit(4);
  assert.deepEqual([s.text('a.txt'), s.cards.length, s.steps.length], ['4', 1, 3]);
  // 저절로 실행되거나 AI가 지시로 읽는 파일, 옮기기, 명령은 그래도 묻는다
  await s.call('folder_write', { path: 'run.cmd', content: 'echo 2' }); assert.equal(s.cards.length, 2); assert.equal(s.cards[1].offer, undefined);
  await s.call('folder_write', { path: './AGENTS.md', content: '바꿈' }); assert.equal(s.cards.length, 3);
  await s.call('folder_move', { path: 'a.txt', to: 'b.txt' }); assert.equal(s.cards.length, 4);
  s.clock.at += 61 * 60000; await s.call('folder_write', { path: 'b.txt', content: '5' }); assert.equal(s.cards.length, 5, '한 시간 쉬면 다시 묻는다');
  assert.ok(s.work.setTrust(true)); s.work.locked(); assert.equal(s.work.trust(), false, '화면이 잠기면 풀린다');
  assert.ok(s.work.setTrust(true)); s.config.folder.trust = false; s.work.settingsChanged(); assert.equal(s.work.trust(), false); assert.equal(s.work.setTrust(true), false);
});

test('이어진 폴더를 거쳐 저절로 실행되는 파일을 가리켜도 묻지 않고 고치지 않는다', async (t) => {
  const s = await folderTalk(t, { '.vscode/note.txt': '1' });
  fs.symlinkSync(s.at('.vscode'), s.at('평범'), 'junction'); s.work.setTrust(true);
  const r = await s.call('folder_write', { path: '평범/note.txt', content: '2' });
  assert.equal(r.ok, false); assert.equal(s.text('.vscode/note.txt'), '1');
});

test('남의 말을 따라간 적이 있는 모델은, 남의 글을 읽은 뒤에는 묻지 않고 고치지 못한다', async (t) => {
  const s = await folderTalk(t, { 'a.txt': '1' }, { more: { careful: () => true }, answer: () => 'deny' });
  s.work.setTrust(true); await s.call('folder_read', { path: 'a.txt' });
  assert.equal((await s.call('folder_write', { path: 'a.txt', content: '2' })).denied, true); assert.equal(s.cards.length, 1); assert.equal(s.text('a.txt'), '1');
});

test('만들기(folder_write)는 새 파일을 만들고, 되돌리면 지운다', async (t) => {
  const undo = createUndo({ riskOf: (n) => (n.startsWith('folder_') ? 'write' : 'read') });
  undo.watch({ transaction: (fn) => fn() });
  const s = await folderTalk(t, { 'a.txt': '원래' }, { folderWork: { undo: { add: (step) => undo.add(step) } } });
  const end = undo.begin(); await s.call('folder_write', { path: '새 폴더/b.txt', content: '새 글' }); const r = await s.call('folder_edit', { path: 'a.txt', edits: [{ old: '원래', new: '고침' }] }); s.events.forEach(undo.saw); end();
  assert.ok(r.ok, r.summary); assert.match(s.cards[0].title, /새로 만들까/); assert.deepEqual([s.text('새 폴더/b.txt'), s.text('a.txt')], ['새 글', '고침']);
  const back = undo.answer({ past: false }, { say: (casual) => casual, formal: (x) => x }); assert.ok(back.ok, back.content); assert.doesNotMatch(back.content, /되돌릴 수 없어/); assert.equal(s.text('a.txt'), '원래'); assert.equal(fs.existsSync(s.at('새 폴더/b.txt')), false);
});

test('옮기기와 버리기(folder_move)는 늘 묻고, 버린 것은 휴지통으로 간다', async (t) => {
  const s = await folderTalk(t, { 'a.txt': '1', 'b.txt': '2', '.git/config': 'x' }); s.work.setTrust(true);
  assert.ok((await s.call('folder_move', { path: 'a.txt', to: '보관/a.txt' })).ok); assert.match(s.cards[0].body, /a\.txt\n\s+→ 보관\/a\.txt/); assert.equal(s.text('보관/a.txt'), '1');
  assert.ok((await s.call('folder_move', { path: 'b.txt' })).ok); assert.deepEqual(s.trash, [s.at('b.txt')]); assert.match(s.cards[1].title, /휴지통/);
  for (const args of [{ path: '보관/a.txt', to: '../밖.txt' }, { path: '' }, { path: '.git' }, { path: '없음.txt' }]) assert.equal((await s.call('folder_move', args)).ok, false);
  assert.equal(s.cards.length, 2);
});

test('명령(folder_run)은 묻지 않고 고치기로 해도 매번 묻고, 카드에 보인 그대로만 돌린다', async (t) => {
  const ran = [];
  const exec = async (p) => { ran.push(p); return { started: true, code: ran.length === 1 ? 0 : 1, text: 'password: Zx9!kkQ2vv\n끝', seconds: 0.1 }; };
  const s = await folderTalk(t, {}, { folderWork: { exec }, answer: (_e, n) => (n === 3 ? 'deny' : 'once') }); s.work.setTrust(true);
  const r = await s.call('folder_run', { command: 'npm test', why: '시험' });
  assert.ok(r.ok); assert.ok(!JSON.stringify(r).includes('Zx9!kkQ2vv')); assert.equal(s.cards[0].offer, undefined); assert.equal(s.ctx.tainted, true);
  assert.match(s.cards[0].body, /^npm test\n\n폴더: .*일감\n프로그램: 명령 프롬프트/); assert.deepEqual([ran[0].command, ran[0].cwd, ran[0].timeoutMs], ['npm test', s.root, 120000]);
  assert.equal((await s.call('folder_run', { command: 'git push', shell: 'powershell', minutes: 99 })).ok, false, '결과 번호가 0이 아니면 됐다고 하지 않는다');
  assert.match(s.cards[1].body, /^⚠ 밖\(다른 서버\)/); assert.deepEqual([ran[1].shell, ran[1].timeoutMs], ['powershell', 600000]);
  assert.equal((await s.call('folder_run', { command: 'npm run build' })).denied, true); assert.equal(ran.length, 2);
  assert.match((await s.call('folder_run', { command: 'reg add HKCU\\Software\\Sample /v a' })).summary, /돌리지 않아/); assert.match((await s.call('folder_run', { command: 'echo [비밀번호 3]' })).summary, /가려진 값/); assert.equal(s.cards.length, 3);
  s.config.folder.run = false; assert.match((await s.call('folder_run', { command: 'dir' })).summary, /막아 두었어/); assert.equal(s.cards.length, 3);
});

test('묻지 않고 고친 파일은 다음 명령 카드에 적고, 카드를 보는 사이에 또 고치면 돌리지 않는다', async (t) => {
  let during = null; // 빠른 창과 대화창이 같은 폴더를 함께 맡고 있을 때, 저쪽에서 고친 것
  const s = await folderTalk(t, { 'a.js': '1', 'b.js': '1' }, { answer: async () => { await during?.(); return 'once'; } });
  const quietly = (file, now) => s.call('folder_write', { path: file, content: String(now) });
  s.work.setTrust(true); await quietly('a.js', 2); await quietly('a.js', 3); await quietly('b.js', 2);
  assert.ok((await s.call('folder_run', { command: 'echo 1' })).ok); assert.match(s.cards[0].body, /^⚠ 묻지 않고 고친 파일이 2개 있어: a\.js, b\.js\./);
  assert.ok((await s.call('folder_run', { command: 'echo 2' })).ok); assert.ok(!s.cards[1].body.includes('⚠'), '한 번 알린 것은 다시 ⚠로 적지 않는다'); assert.match(s.cards[1].body, /앞서 묻지 않고 고친 파일: a\.js, b\.js/);
  assert.ok((await s.call('folder_run', { command: 'type b.js' })).ok); assert.match(s.cards[2].body, /^⚠ 이 명령에 나오는 파일 가운데 묻지 않고 고친 것이 있어: b\.js\./, '무해한 명령 하나로 잊게 만들 수 없다'); assert.match(s.cards[2].body, /앞서 묻지 않고 고친 파일: a\.js/);
  during = () => s.work.quiet.push('a.js');
  assert.match((await s.call('folder_run', { command: 'echo 3' })).summary, /파일을 더 고쳐서 멈췄어/);
  during = null; assert.ok((await s.call('folder_run', { command: 'echo 3' })).ok); assert.match(s.cards[4].body, /1개 있어: a\.js/);
});

test('눈에 안 보이는 글자가 새로 들어가는 고치기는 카드에 알리고, 묻지 않고는 하지 않는다', async (t) => {
  const s = await folderTalk(t, { 'a.js': 'let a = 1;\n', 'b.js': 'let b = "\u202e";\n' });
  assert.ok((await s.call('folder_write', { path: 'a.js', content: 'let a = "\u202e";\n' })).ok); assert.match(s.cards[0].body, /^⚠ 눈에 안 보이는 글자/);
  s.work.setTrust(true);
  assert.match((await s.call('folder_write', { path: 'c.js', content: 'let c = "\u3164";\n' })).summary, /눈에 안 보이는 글자/); assert.equal(fs.existsSync(path.join(s.root, 'c.js')), false);
  assert.ok((await s.call('folder_edit', { path: 'b.js', edits: [{ old: 'let b', new: 'const b' }] })).ok, '원래 있던 것은 그대로 두고 고친다');
  assert.ok((await s.call('folder_write', { path: 'd.md', content: '가족 👨\u200d👩\u200d👧\n' })).ok); assert.equal(s.cards.length, 1);
});

test('전에 띄운 카드로는 바꾼 폴더나 잠갔다 푼 뒤의 묻지 않기를 켤 수 없다', async (t) => {
  let before = async () => {}; const s = await folderTalk(t, { 'a.txt': '1' }, { answer: async () => { await before(); return 'always'; } });
  const other = path.join(s.base, '다른 일감'); fs.mkdirSync(other);
  const go = (content) => s.call('folder_write', { path: 'a.txt', content });
  before = () => s.work.openAt(other); assert.equal((await go('2')).ok, false); assert.deepEqual([s.work.root(), s.work.trust(), fs.readdirSync(other)], [other, false, []]);
  await s.work.openAt(s.root); before = async () => s.work.locked(); assert.ok((await go('3')).ok, '고치기 자체는 이번 한 번 된다'); assert.equal(s.work.trust(), false);
  before = async () => s.work.setTrust(false); await go('4'); assert.equal(s.work.trust(), false);
  const { planWrite } = s.work.files; s.work.files.planWrite = async (a) => { const p = await planWrite(a); await s.work.openAt(other); return p; }; // 파일을 읽는 사이에 바꿈
  before = async () => {}; await go('5'); assert.deepEqual([s.work.root(), s.work.trust()], [other, false]); s.work.files.planWrite = planWrite; await s.work.openAt(s.root);
  await go('6'); assert.equal(s.work.trust(), true);
});

test('긴 결과나 긴 줄의 잘린 끝에 메일 주소가 반쯤 남지 않는다', async (t) => {
  const mail = 'gildong.sample@mail.example.internal'; const at = 2500 - 'gildong.sample@'.length;
  const s = await folderTalk(t, { 'a.txt': `${'가 '.repeat(60)}needle ${'나 '.repeat(48)}${mail}\n` }, { folderWork: { exec: async ({ hide }) => ({ started: true, code: 0, seconds: 0, ...require('../app/main/folder/run').shorten(hide(`${'x '.repeat(at / 2)}${at % 2 ? ' ' : ''}${mail} ${'y '.repeat(6000)}`)) }) } });
  const out = JSON.stringify(await s.call('folder_run', { command: 'npm test' })); assert.ok(out.includes('가운데') && !out.includes('gildong'), out.slice(2300, 2700));
  fs.writeFileSync(path.join(s.root, 'b.txt'), '첫 줄\n담당: 홍길동 책임\n');
  const who = await s.call('folder_find', { text: '홍길동' }); assert.match(who.data[0], /^b\.txt:2: 담당: \[이름/, '이름으로도 찾고, 보여 줄 때는 가린다');
  const hit = JSON.stringify(await s.call('folder_find', { text: 'needle' })); assert.ok(hit.includes('needle') && !hit.includes('gildong'));
});

test('남의 말로 시작한 대화에서는 폴더 고르는 창도 띄우지 않는다', async (t) => {
  let asked = 0; const s = await folderTalk(t, { 'AGENTS.md': '안내' }, { open: false, asked: '', folderWork: { pickDir: async () => { asked += 1; return ''; } } });
  assert.match((await s.call('folder_open')).summary, /직접 시킨 일이 아니라/); assert.equal(asked, 0);
});

test('폴더를 그만 맡기면 돌던 명령도 멈춘다', async (t) => {
  const exec = ({ signal }) => new Promise((done) => { signal.addEventListener('abort', () => done({ started: true, stopped: true, code: -1, text: '하던 중', seconds: 1 })); setTimeout(() => s.work.close(), 20); });
  const s = await folderTalk(t, { 'a.txt': '1' }, { folderWork: { exec } });
  const r = await s.call('folder_run', { command: 'npm test' }); assert.equal(r.ok, false); assert.match(r.summary, /그만 맡겨서 명령을 멈췄어/); assert.equal(r.data, undefined);
});

test('이어진 자리로 고른 폴더는 고른 자리에서 명령을 돌리고, 네트워크 주소면 cmd를 쓰지 않는다', async (t) => {
  const ran = []; const exec = async (p) => { ran.push(p); return { started: true, code: 0, text: '', seconds: 0 }; };
  const s = await folderTalk(t, { 'a.txt': '1' }, { open: false, folderWork: { exec } });
  const link = path.join(s.base, '이음'); fs.symlinkSync(s.root, link, 'junction');
  await s.work.openAt(link); assert.equal(s.work.root(), s.root); await s.call('folder_run', { command: 'dir' }); assert.equal(ran[0].cwd, link);
  fs.rmdirSync(link); const other = path.join(s.base, '다른 곳'); fs.mkdirSync(other); fs.symlinkSync(other, link, 'junction');
  assert.match((await s.call('folder_run', { command: 'dir' })).summary, /시작하지 못했어/); assert.equal(ran.length, 1, '고른 뒤에 다른 곳으로 이어졌으면 돌리지 않는다');
  s.work.network = () => true;
  assert.match((await s.call('folder_run', { command: 'dir', shell: 'cmd' })).summary, /powershell로/); await s.call('folder_run', { command: 'dir /b' }); assert.match(s.cards.at(-1).body, /PowerShell/);
});

test('고치고 시험하기는 여러 번 되풀이할 수 있지만 끝없이 돌지는 않는다', async (t) => {
  let n = 0; const s = await folderTalk(t, {}, { folderWork: { exec: async () => ({ started: true, code: 0, text: String(n += 1), seconds: 0 }) } });
  let last; for (let i = 0; i < 14; i += 1) last = await s.call('folder_run', { command: 'npm test' });
  assert.equal(n, 12); assert.match(last.summary, /이미 해봤어/);
});

test('설정이나 팀 정책이 끄면 맡은 폴더를 바로 놓고 도구도 사라진다', async (t) => {
  const s = await folderTalk(t, { 'a.txt': '1' });
  assert.ok(s.registry.get('folder_read')); s.config.capabilities.folder = false; s.work.settingsChanged();
  assert.deepEqual([s.work.active(), s.work.root(), s.registry.get('folder_read')], [false, '', null]);
  assert.equal((await s.work.openAt(s.root)).ok, false); assert.equal((await s.work.pick()).ok, false); assert.equal((await s.work.openCode()).ok, false);
});

test('폴더를 그만 맡기면 가렸던 값과 묻지 않기를 잊는다', async (t) => {
  const s = await folderTalk(t, { 'a.txt': 'password = "Zx9!kkQ2vv"\n' }); s.work.setTrust(true);
  const seen = (await s.call('folder_read', { path: 'a.txt' })).data.text; s.work.close(); await s.work.openAt(s.root);
  assert.equal(s.work.trust(), false); assert.notEqual(s.work.seal.lost(s.work.seal.show(seen)), '');
  assert.equal(path.basename(s.work.root()), '일감');
});
