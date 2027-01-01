'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parsePlace, formatPlace, createReach } = require('../app/main/folder/reach');
const { place, folderTalk } = require('./helpers/folder');
const fileTools = require('../app/main/agent/tools/files');

test('목록과 익숙한 폴더에서 이름을 찾고, 같은 이름은 후보로 돌려준다', async (t) => {
  const { base, root } = place(t);
  const desktop = path.join(base, '바탕화면');
  const other = path.join(desktop, '일감');
  fs.mkdirSync(other, { recursive: true });
  const config = { folder: { scope: 'list', places: [root] } };
  const reach = createReach({ getConfig: () => config, homeDirs: () => [desktop], protectedBy: () => [] });
  assert.deepEqual(new Set(await reach.find('일감 폴더')), new Set([root, other]));
  assert.deepEqual(await reach.find('바탕화면 폴더'), [desktop]);
  assert.deepEqual(await reach.find(root + path.sep), [root]);
  assert.deepEqual(reach.roots(), [root]);
  const settings = { path: 'C:\\일감', deep: false, edit: false };
  assert.deepEqual(parsePlace(formatPlace(settings)), settings);
  assert.deepEqual(parsePlace('C:\\일감|read|only'), settings);
});

test('더 구체적인 폴더가 이기고, 이어진 폴더와 보호한 곳은 실제 위치로 판단한다', async (t) => {
  const { base, root, at } = place(t, { '비공개/한곳/글.txt': '테스트' });
  const hidden = at('비공개');
  const child = at('비공개/한곳');
  const guard = path.join(base, '보호', '비밀');
  const outside = path.join(base, '다른일');
  fs.mkdirSync(guard, { recursive: true });
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, at('연결'), 'junction');
  fs.symlinkSync(guard, at('보호연결'), 'junction');
  fs.symlinkSync(hidden, at('읽기연결'), 'junction');
  const config = { folder: { scope: 'list', places: [formatPlace({ path: hidden, edit: false, deep: false }), root] } };
  const reach = createReach({ getConfig: () => config, protectedBy: () => [guard], homeDirs: () => [] });
  assert.deepEqual(await reach.may(hidden + path.sep), { ok: true, edit: false, deep: false, why: '' });
  assert.equal((await reach.may(at('읽기연결'))).edit, false);
  assert.equal((await reach.may(child)).ok, false);
  assert.equal((await reach.may(at('연결'))).ok, false);
  if (process.platform === 'win32') assert.equal((await reach.may(hidden.toUpperCase())).edit, false);
  config.folder.scope = 'all';
  assert.equal((await reach.may(outside)).ok, true);
  assert.equal((await reach.may(at('보호연결'))).ok, false);
  assert.equal((await reach.may(path.dirname(guard))).ok, false);
  assert.equal((await reach.may(path.parse(base).root)).ok, false);
  if (process.platform === 'win32') assert.equal((await reach.may('\\\\예\\C$\\일감')).ok, false);
});

test('맡은 폴더가 읽기만 또는 이 폴더만이면 고치기와 아래 폴더를 막는다', async (t) => {
  const a = await folderTalk(t, { '글.txt': '위', '안/글.txt': '아래' }, { open: false, folderWork: { homeDirs: () => [] } });
  a.config.folder = { ...a.config.folder, scope: 'list', places: [a.root + '|only|read'] };
  assert.equal((await a.call('folder_open', { path: '일감 폴더' })).ok, true);
  assert.deepEqual((await a.call('folder_find', { name: '글' })).data, ['글.txt']);
  assert.equal((await a.call('folder_read', { path: '안/글.txt' })).ok, false);
  for (const [name, args] of [
    ['folder_write', { path: '새.txt', content: '한 줄' }],
    ['folder_edit', { path: '글.txt', edits: [{ old: '위', new: '새' }] }],
    ['folder_move', { path: '글.txt', to: '새.txt' }],
    ['folder_run', { command: 'echo hi' }]
  ]) assert.match((await a.call(name, args)).summary, /읽기만/);
  a.config.folder.places = [a.root + '|only'];
  await a.work.settingsChanged();
  assert.match((await a.call('folder_run', { command: 'echo hi' })).summary, /이 폴더만/);
  assert.equal((await a.call('folder_write', { path: '안/새.txt', content: '한 줄' })).ok, false);
});

test('남의 글을 읽은 뒤에는 이번에 사용자가 말한 폴더만 바로 바꿔 맡는다', async (t) => {
  const picks = [];
  const a = await folderTalk(t, {}, {
    asked: '일감 폴더를 읽어 줘', more: { tainted: true },
    folderWork: { homeDirs: () => [], pickDir: async (_owner, start) => { picks.push(start); return ''; } }
  });
  const other = path.join(a.base, '다른일');
  fs.mkdirSync(other);
  a.config.folder = { ...a.config.folder, scope: 'list', places: [a.root, other] };
  assert.equal((await a.call('folder_open', { path: other })).ok, false);
  assert.deepEqual(picks, [undefined]);
  assert.equal(a.work.root(), a.root);
  a.ctx.asked = '다른일을 읽어 줘';
  assert.equal((await a.call('folder_open', { path: other })).ok, true);
  assert.equal(a.work.root(), other);
  a.config.folder.scope = 'pick';
  await a.work.settingsChanged();
  assert.equal(a.work.active(), false);
  a.config.folder.places = [other + '|only|read'];
  await a.work.openAt(other);
  await a.work.settingsChanged();
  assert.equal(a.work.active(), true);
  assert.equal(a.work.status().deep, true);
  assert.equal(a.work.status().edit, false);
});

test('파일 도구는 전에 고른 폴더를 계속 쓰고, 찾을 자리와 읽기만 설정을 따른다', async (t) => {
  const { base, root, at } = place(t, { '글.txt': '위', '안/글.txt': '아래' });
  const legacy = path.join(base, '전에고른곳');
  const downloads = path.join(base, '다운로드');
  for (const dir of [legacy, downloads]) { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, '글.txt'), '글'); }
  const config = { folder: { scope: 'pick', places: [root + '|only|read'] }, files: { allowedDirs: [legacy] } };
  const getConfig = () => config;
  const ctx = { getConfig, folder: { reach: createReach({ getConfig, protectedBy: () => [], homeDirs: () => [downloads] }) }, signal: new AbortController().signal };
  const [find, read, save] = fileTools;
  assert.deepEqual((await find.run({ name: '글' }, ctx)).data, [path.join(legacy, '글.txt')]);
  config.folder.scope = 'list';
  assert.deepEqual(new Set((await find.run({ name: '글' }, ctx)).data), new Set([path.join(legacy, '글.txt'), at('글.txt')]));
  await assert.rejects(read.preview({ path: at('안/글.txt') }, ctx), /이 폴더만/);
  await assert.rejects(save.preview({ path: at('새.txt'), content: '테스트' }, ctx), /읽기만/);
  config.folder.scope = 'all';
  assert.deepEqual((await find.run({ name: '글', where: downloads }, ctx)).data, [path.join(downloads, '글.txt')]);
  assert.equal((await find.run({ name: '글' }, ctx)).data.length, 3);
  const args = { path: path.join(downloads, '새.txt'), content: '테스트' };
  const view = await save.preview(args, ctx);
  assert.equal((await save.run(args, { ...ctx, approved: view.bind })).ok, true);
  for (let i = 0; i < 35; i += 1) fs.writeFileSync(path.join(downloads, `글${i}.txt`), '글');
  const limited = await find.run({ name: '글', where: downloads }, ctx);
  assert.equal(limited.data.length, 30);
  assert.match(limited.summary, /다 둘러보지는 못했어/);
});
