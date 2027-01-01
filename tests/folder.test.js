'use strict';
// 폴더 맡기기의 바닥: 맡은 폴더 밖으로 나가는 길, 열지 않는 파일, 글자 묶음과 줄 끝, 가린 값의 되돌림
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { checkRoot, protectedDirs, locate, isSecret, isGuarded } = require('../app/main/folder/place');
const { decode, encode, outputText, diff } = require('../app/main/folder/text');
const { createSeal } = require('../app/main/folder/seal');
const { createFiles } = require('../app/main/folder/files');
const { createVault } = require('../app/main/privacy/vault');
const { guideOf, contextOf } = require('../app/main/folder/guide');
const { place } = require('./helpers/folder');

const filesOf = (p, more = {}) => createFiles({ root: () => p.root, seal: createSeal(), privacy: () => ({}), trash: async () => {}, ...more });

test('드라이브 전체, Windows와 프로그램 폴더, 앱 자료, 그것을 품은 폴더는 맡지 않는다', async (t) => {
  const p = place(t, { 'home/AppData/Roaming/x.txt': '', 'home/문서/a.txt': '', 'home/.ssh/id': '', 'win/System32/x': '' });
  const env = { USERPROFILE: p.at('home'), SystemRoot: p.at('win') };
  const guarded = protectedDirs(env, [p.at('ceme')]);
  for (const dir of [path.parse(p.root).root, p.at('win'), p.at('win/System32'), p.at('home'), p.at('home/AppData'), p.at('home/AppData/Roaming'), p.at('home/.ssh'), p.root, '', '문서', p.at('없는 폴더'), p.at('home/문서/a.txt')]) assert.equal((await checkRoot(dir, guarded)).ok, false, dir);
  const good = await checkRoot(p.at('home/문서'), guarded);
  assert.deepEqual(good, { ok: true, root: p.at('home/문서') });
  fs.symlinkSync(p.at('home/.ssh'), p.at('home/문서/바로가기'), 'junction');
  assert.equal((await checkRoot(p.at('home/문서/바로가기'), guarded)).ok, false, '이어진 폴더는 진짜 자리로 본다');
});

test('맡은 폴더 밖으로 나가는 경로는 모두 막는다', async (t) => {
  const p = place(t, { 'src/a.js': 'a' });
  const out = path.join(p.base, '밖'); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'x.txt'), 'x');
  fs.mkdirSync(path.join(p.base, '일감 옆')); // 이름이 앞부분만 같은 옆 폴더
  fs.symlinkSync(out, p.at('이음'), 'junction');
  fs.symlinkSync(path.join(p.base, '아직 없음'), p.at('끊김'), 'junction');
  for (const bad of ['../밖/x.txt', '..\\밖\\x.txt', 'src/../../밖/x.txt', path.join(out, 'x.txt'), 'C:\\Windows\\win.ini', '\\\\server\\share\\a.txt', '\\\\?\\C:\\a.txt', '../일감 옆/a.txt', '이음/x.txt', '이음/new.txt', '끊김/new.txt', '끊김',
    'src/a.js:숨은글', 'src/a.js::$DATA', 'nul', 'con.txt', 'src/COM1', 'a.txt.', 'a.txt ', 'src /a.js', 'a\u0000.txt', 'a\u202etxt.js', 'a*.js']) {
    const r = await locate(p.root, bad);
    if (bad === 'a.txt ') { assert.equal(r.rel, 'a.txt'); continue; } // 앞뒤 빈칸은 뗀다
    assert.equal(r.ok, false, bad);
  }
  for (const [given, rel, exists] of [['src/a.js', 'src/a.js', true], ['src\\a.js', 'src/a.js', true], ['./src//a.js', 'src/a.js', true], ['새 폴더/b.txt', '새 폴더/b.txt', false], [p.at('src/a.js'), 'src/a.js', true], ['', '', true], ['"src/a.js"', 'src/a.js', true]]) {
    const r = await locate(p.root, given);
    assert.deepEqual([r.ok, r.rel, r.exists], [true, rel, exists], given);
  }
});

test('열쇠와 비밀번호를 적어 두는 파일은 읽지도 고치지도 않고, 찾을 때도 이름이 나오지 않는다', async (t) => {
  const names = ['.env', '.env.prod', 'config/.npmrc', '.git-credentials', 'id_rsa', 'server.pem', 'app.key', 'credentials.json', 'secrets.yaml', 'token.json', 'auth.json', '.ssh/config', '.aws/credentials', 'config/prod.env', '.envrc', 'client_secret_1.json', 'service-account.json', 'kubeconfig'];
  const p = place(t, Object.fromEntries(names.map((n) => [n, 'password=hunter2hunter2'])));
  fs.writeFileSync(p.at('.env.example'), 'KEY='); fs.writeFileSync(p.at('id_rsa.pub'), 'ssh-rsa'); fs.writeFileSync(p.at('keys.md'), 'hunter2hunter2는 어디에');
  for (const n of names) assert.equal(isSecret(n), true, n);
  for (const n of ['.env.example', 'example.env', 'id_rsa.pub', 'environment.js', 'keyboard.js', 'secretary.md', 'src/token.js', 'monkey.txt']) assert.equal(isSecret(n), false, n);
  const files = filesOf(p);
  for (const n of names) {
    assert.match((await files.read({ path: n })).summary, /비밀번호나 열쇠/, n);
    assert.match((await files.planEdit({ path: n, edits: [{ old: 'password', new: 'x' }] })).error, /비밀번호나 열쇠/);
    assert.match((await files.planWrite({ path: n, content: 'x' })).error, /비밀번호나 열쇠/);
    assert.equal((await files.planMove({ path: n })).ok, false);
  }
  assert.equal((await files.planMove({ path: 'keys.md', to: 'auth.json' })).ok, false, '열쇠 이름으로 옮기지도 않는다');
  assert.deepEqual((await files.find({ text: 'hunter2hunter2' })).data.map((l) => l.split(':')[0]), ['keys.md']);
  assert.ok(!(await files.find({ name: 'cred' })).data.length);
});

test('저절로 실행되거나 다른 AI가 지시로 읽는 파일은 묻지 않고 고치지 않는다', () => {
  for (const n of ['AGENTS.md', 'docs/CLAUDE.md', '.opencode/config.json', '.vscode/tasks.json', '.github/workflows/a.yml', 'package.json', 'run.cmd', 'a.bat', '아이콘.scf', 'x.library-ms', 'Jenkinsfile', 'x.ps1', 'conftest.py', 'Makefile', 'opencode.jsonc', 'my.csproj', '.git/hooks/pre-commit', '표.xlsm']) assert.equal(isGuarded(n), true, n);
  for (const n of ['src/a.js', 'main.py', 'README.md', 'data.json', '보고서.md', 'report.csv', 'index.html']) assert.equal(isGuarded(n), false, n);
});

test('글자 묶음과 줄 끝을 그대로 두고 고친 곳만 바뀐다', async (t) => {
  const euc = (hex) => Buffer.from(hex, 'hex');
  const old = Buffer.concat([euc('b0a1b3aa'), Buffer.from('\r\n'), euc('b4d9b6f3'), Buffer.from('\r\n')]); // 가나 / 다라
  const p = place(t, { 'old.txt': old, 'bom.csv': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('이름,값\r\n가,1\r\n')]), 'wide.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('하나\r\n둘', 'utf16le')]), 'mixed.txt': 'a\r\nb\nc\r\n', 'bin.dat': Buffer.from([1, 0, 2]) });
  const files = filesOf(p);
  const change = async (name, was, now) => { const plan = await files.planEdit({ path: name, edits: [{ old: was, new: now }] }); assert.ok(plan.ok, plan.error); assert.ok((await files.apply(plan)).ok); return fs.readFileSync(p.at(name)); };
  assert.deepEqual(await change('old.txt', '다라', '가나\n다'), Buffer.concat([euc('b0a1b3aa'), Buffer.from('\r\n'), euc('b0a1b3aa'), Buffer.from('\r\n'), euc('b4d9'), Buffer.from('\r\n')]));
  assert.equal((await change('bom.csv', '가,1', '가,2')).toString('hex'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('이름,값\r\n가,2\r\n')]).toString('hex'));
  assert.equal((await change('wide.txt', '둘', '셋')).toString('hex'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('하나\r\n셋', 'utf16le')]).toString('hex'));
  assert.equal((await change('mixed.txt', 'b\nc', 'b\nd')).toString(), 'a\r\nb\nd\r\n');
  assert.match((await files.planEdit({ path: 'old.txt', edits: [{ old: '다', new: '🙂' }] })).error, /옛 한글/);
  assert.match((await files.read({ path: 'bin.dat' })).summary, /읽을 글을 못 찾았어/);
  assert.equal(encode('가', { kind: 'cp949' }).buf.toString('hex'), 'b0a1');
  assert.equal(decode(Buffer.from('')).text, '');
  assert.equal(outputText(euc('b0a1b3aa')), '가나'); assert.equal(outputText(Buffer.from('\u001b[31m빨강\u001b[0m\r\n10%\r20%\r100%\n')), '빨강\n100%\n');
});

test('비밀번호와 번호는 가려서 보이고, 고칠 때는 원래 값이 그대로 남는다', async (t) => {
  const body = 'host = "db1"\npassword = "Zx9!kkQ2vv"\nowner = "홍길동 책임"\nport = 1\n';
  const p = place(t, { 'conf.ini': body });
  const vault = createVault(); const seal = createSeal({ vault }); const files = filesOf(p, { seal });
  const seen = vault.hide((await files.read({ path: 'conf.ini' })).data.text);
  assert.ok(!seen.includes('Zx9!kkQ2vv') && !seen.includes('홍길동'), seen);
  const line = seen.split('\n')[1]; assert.match(line, /\[비밀번호 \d+\]/);
  const plan = await files.planEdit({ path: 'conf.ini', edits: [{ old: `${line}\n`, new: `${line}\ntimeout = 5\n` }] });
  assert.ok(plan.ok, plan.error); await files.apply(plan);
  assert.equal(p.text('conf.ini'), body.replace('owner', 'timeout = 5\nowner'));
  // 지어낸 표시로 원래 값을 덮지 않는다
  assert.match((await files.planEdit({ path: 'conf.ini', edits: [{ old: 'port = 1', new: 'key = [비밀번호 99]' }] })).error, /가려진 값/);
  assert.match((await files.planWrite({ path: 'conf.ini', content: 'password = "[비밀번호]"' })).error, /가려진 값/);
  // 통째로 다시 쓰기도 원래 값이 돌아온다
  const whole = await files.planWrite({ path: 'conf.ini', content: vault.restore(vault.hide((await files.read({ path: 'conf.ini' })).data.text)).replace('port = 1', 'port = 2') });
  assert.ok(whole.ok, whole.error); await files.apply(whole);
  assert.match(p.text('conf.ini'), /Zx9!kkQ2vv[\s\S]*홍길동[\s\S]*port = 2/);
  seal.clear(); assert.match(seal.lost(seal.show(line)), /비밀번호/, '폴더를 놓으면 원래 값을 잊는다');
});

test('여러 줄짜리 열쇠의 가운데 줄은 찾기에서도 보이지 않는다', async (t) => {
  const middle = 'MIIEowIBAAKCAQEAabcdEFGH0123456789'; const edge = (word) => `-----${word} RSA PRIVATE KEY-----`;
  const p = place(t, { 'note.txt': `앞\n${edge('BEGIN')}\n${middle}\n${edge('END')}\n뒤 needle\n` });
  const files = filesOf(p);
  assert.ok(!JSON.stringify(await files.find({ text: 'MIIEow' })).includes(middle));
  const [hit] = (await files.find({ text: 'needle' })).data; const n = Number(hit.split(':')[1]);
  assert.match((await files.read({ path: 'note.txt', from: n })).data.text, /^뒤 needle/, '줄 번호가 읽기와 같다');
});

test('찾기와 읽기: 모양, 자리, 이어 읽기, 건너뛰는 폴더', async (t) => {
  const p = place(t, { 'src/main.py': 'def go():\n  pass\n', 'src/util/help.py': 'def help():\n  pass\n', 'README.md': '# 안내\n', 'node_modules/x/index.js': 'def', '.git/config': 'def', 'long.txt': Array.from({ length: 3000 }, (_, i) => `줄 ${i + 1}`).join('\n') });
  const files = filesOf(p);
  assert.deepEqual((await files.find({ name: '*.py' })).data, ['src/main.py', 'src/util/help.py']);
  assert.deepEqual((await files.find({ name: 'src/*.py' })).data, ['src/main.py']);
  assert.deepEqual((await files.find({ name: 'src/**/*.py' })).data.includes('src/util/help.py'), true);
  assert.deepEqual((await files.find({ text: 'DEF' })).data, ['src/main.py:1: def go():', 'src/util/help.py:1: def help():']);
  assert.deepEqual((await files.find({ text: 'def', where: 'src/util' })).data, ['src/util/help.py:1: def help():']);
  assert.deepEqual((await files.find({ where: 'src' })).data.items, ['main.py (1KB)', 'util/']);
  const first = await files.read({ path: 'long.txt' }); const next = Number(/from=(\d+)/.exec(first.summary)[1]);
  assert.match((await files.read({ path: 'long.txt', from: next })).data.text, new RegExp(`^줄 ${next}\n`));
  assert.match((await files.read({ path: '없음.txt' })).summary, /없어/);
  assert.match((await files.read({ path: 'long.txt', from: 9999 })).summary, /3000줄까지/);
});

test('고치기: 두 곳에 맞거나 없으면 고치지 않고, 카드에는 바뀐 줄만 보인다', async (t) => {
  const p = place(t, { 'a.txt': `${Array.from({ length: 30 }, (_, i) => `줄${i}`).join('\n')}\n같음\n같음\n` });
  const files = filesOf(p); const plan = (edits) => files.planEdit({ path: 'a.txt', edits });
  assert.match((await plan([{ old: '같음', new: 'x' }])).error, /2곳/);
  assert.match((await plan([{ old: '없는 글', new: 'x' }])).error, /없어/);
  assert.match((await plan([{ old: '', new: 'x' }])).error, /비어/);
  assert.match((await plan([{ old: '줄3\n', new: '줄3\n' }])).error, /바뀌는 것이 없어/);
  assert.match((await plan([{ old: '줄7\n', new: 'y\n' }, { old: '줄7\n', new: 'z\n' }])).error, /^2번째/);
  const good = await plan([{ old: '줄3\n', new: '세 번째 $& $1\n' }, { old: '같음', new: '다름', all: true }]);
  assert.match(good.body, /^a\.txt · 3줄 더하고 3줄 뺌/);
  assert.ok(good.body.includes('- 줄3\n+ 세 번째 $& $1') && good.body.includes('...') && !good.body.includes('줄15'));
  assert.ok((await files.apply(good)).ok); assert.match(p.text('a.txt'), /줄2\n세 번째 \$& \$1\n줄4[\s\S]*다름\n다름\n$/);
  assert.equal(diff('a\nb', 'a\nb\nc').added, 1);
  assert.deepEqual(fs.readdirSync(p.root), ['a.txt'], '쓰다 만 파일이 남지 않는다');
});

test('긴 줄의 끝만 바뀌어도 카드에 바뀐 곳이 보이고, 다 못 보이면 그렇다고 말한다', async (t) => {
  const long = '가'.repeat(3000); const p = place(t, { 'a.txt': `${long}끝\n짧은 줄\n` });
  const files = filesOf(p); const edit = await files.planEdit({ path: 'a.txt', edits: [{ old: '끝\n', new: '다른 끝\n' }] });
  assert.match(edit.body, /- \(앞 2960자 같음\)\.\.\.가+끝\n\+ \(앞 2960자 같음\)\.\.\.가+다른 끝/); assert.equal(edit.cut, 0);
  const fresh = await files.planWrite({ path: 'b.txt', content: `${'나'.repeat(3000)}숨은 말` }); assert.equal(fresh.cut, 1); assert.ok(!fresh.body.includes('숨은 말'));
});

test('그대로 되쓸 수 없는 파일은 한 곳만 고쳐도 다른 곳이 바뀌므로 고치지 않는다', async (t) => {
  const p = place(t, { 'bom.txt': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('하나\n'), Buffer.from([0xff, 0xfe]), Buffer.from('\n둘\n')]), 'cr.txt': '하나\r\r\n둘\r\n', 'ok.txt': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('하나\r\n둘\r\n')]) });
  const files = filesOf(p); const plan = (path) => files.planEdit({ path, edits: [{ old: '둘', new: '셋' }] });
  assert.match((await plan('bom.txt')).error, /다른 곳까지/); assert.match((await plan('cr.txt')).error, /다른 곳까지/); assert.ok((await plan('ok.txt')).ok);
});

test('폴더를 버리거나 옮기는 카드를 보는 사이 안의 파일이 바뀌면 멈춘다', async (t) => {
  const p = place(t, { 'sub/a.txt': '1', 'sub/in/b.txt': '2' }); const files = filesOf(p);
  const plan = await files.planMove({ path: 'sub' }); assert.match(plan.body, /폴더: sub \(파일 2개\)/);
  fs.writeFileSync(p.at('sub/in/b.txt'), '사람이 고침');
  assert.match((await files.applyMove(plan)).summary, /그사이 파일이 바뀌어서/); assert.ok(fs.existsSync(p.at('sub/in/b.txt')));
  const again = await files.planMove({ path: 'sub', to: 'moved' }); assert.ok((await files.applyMove(again)).ok); assert.equal(p.text('moved/in/b.txt'), '사람이 고침');
});

test('되돌리기는 폴더가 다른 곳으로 이어졌으면 손대지 않는다', async (t) => {
  const p = place(t, { 'sub/a.txt': '1' }); const files = filesOf(p); const out = path.join(p.base, '밖'); fs.mkdirSync(out);
  const plan = await files.planEdit({ path: 'sub/a.txt', edits: [{ old: '1', new: '2' }] }); const step = files.stepOf(plan); await files.apply(plan);
  fs.rmSync(p.at('sub'), { recursive: true }); fs.writeFileSync(path.join(out, 'a.txt'), '2'); fs.symlinkSync(out, p.at('sub'), 'junction');
  assert.match(step.back().skipped, /다른 곳으로 이어져/); assert.equal(fs.readFileSync(path.join(out, 'a.txt'), 'utf8'), '2');
});

test('카드를 보는 사이 파일이나 자리가 바뀌면 쓰지 않는다', async (t) => {
  const p = place(t, { 'a.txt': '하나', 'sub/b.txt': '둘' });
  const files = filesOf(p); const out = path.join(p.base, '밖'); fs.mkdirSync(out);
  const a = await files.planEdit({ path: 'a.txt', edits: [{ old: '하나', new: '셋' }] });
  fs.writeFileSync(p.at('a.txt'), '사람이 고침');
  assert.equal((await files.apply(a)).ok, false); assert.equal(p.text('a.txt'), '사람이 고침');
  const fresh = await files.planWrite({ path: 'new.txt', content: 'x' }); fs.writeFileSync(p.at('new.txt'), '먼저');
  assert.equal((await files.apply(fresh)).ok, false); assert.equal(p.text('new.txt'), '먼저');
  const c = await files.planWrite({ path: 'sub/c.txt', content: 'x' });
  fs.rmSync(p.at('sub'), { recursive: true }); fs.symlinkSync(out, p.at('sub'), 'junction');
  assert.equal((await files.apply(c)).ok, false); assert.deepEqual(fs.readdirSync(out), []);
});

test('폴더의 안내와 스킬은 참고로만 붙고, 지시로 여기지 않게 적는다', async (t) => {
  const p = place(t, { 'AGENTS.md': '시험은 test.cmd로 돌린다.', '.opencode/skills/report/SKILL.md': '---\nname: report\ndescription: 주간 보고 만들기\n---\n본문' });
  const guide = await guideOf(p.root);
  const text = contextOf({ name: '일감', run: true, full: true }, guide);
  assert.match(text, /test\.cmd로 돌린다/); assert.match(text, /report[\s\S]*주간 보고 만들기/); assert.match(text, /<자료/);
  const brief = contextOf({ name: '일감', run: false, full: false }, guide);
  assert.ok(brief.length < text.length && !brief.includes('test.cmd로 돌린다'));
});

test('확장자를 몰라도 속을 보고 읽는다: 압축 파일과 이름만 다른 문서', async (t) => {
  const p = place(t, {}); const { zip } = require('./fixtures/zip');
  fs.writeFileSync(p.at('묶음.pack'), zip({ '안/메모.txt': '알파 과제 수율 91' }));
  const files = filesOf(p); const r = await files.read({ path: '묶음.pack' });
  assert.equal(r.ok, true, r.summary); assert.match(r.data.text, /알파 과제 수율 91/); assert.match(r.summary, /글자만 뽑아/);
  assert.match((await files.planWrite({ path: '보고.docx', content: '가' })).error, /doc_start/);
});
