'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createConnectors } = require('../app/main/connectors');
const { createFeeder } = require('../app/main/ingest/feed');
const { openStore } = require('../app/main/store/db');
const { koreanMail } = require('./fixtures/mail');

// 선택한 폴더와 밖에 있는 파일을 같은 임시 공간에 만든다.
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-connectors-'));
  const folder = path.join(dir, 'mail');
  fs.mkdirSync(folder);
  const store = openStore(':memory:');
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const getConfig = () => ({ mail: { folder, extensions: ['.eml', '.mail'] } });
  return { dir, folder, store, feeder: createFeeder({ store, getConfig }), getConfig };
}

// 제목과 본문을 다르게 만들어 이전 처리 상태와 새 상태를 구분한다.
function writeMail(folder, name, body = name) {
  const file = path.join(folder, name);
  fs.writeFileSync(file, 'Subject: ' + name + '\r\n\r\n' + body);
  return file;
}

test('메일 폴더에서 최근 파일과 한 단계 아래만 읽고 확인했던 파일을 건너뛴다', async (t) => {
  const ctx = setup(t);
  const { dir, folder, store } = ctx;
  const nested = path.join(folder, 'nested');
  fs.mkdirSync(path.join(nested, 'deeper'), { recursive: true });
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  const outsideMail = writeMail(outside, 'outside.eml');
  fs.symlinkSync(outside, path.join(folder, 'linked'), 'junction');
  let linkedFile = true;
  try {
    fs.symlinkSync(outsideMail, path.join(folder, 'linked.eml'), 'file');
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    linkedFile = false;
    t.diagnostic('파일 심볼릭 링크 생성 권한이 없어 디렉터리 링크로 확인했어.');
  }
  const plain = writeMail(folder, 'root.eml');
  const old = writeMail(folder, 'old.eml');
  const past = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  fs.utimesSync(old, past, past);
  writeMail(path.join(nested, 'deeper'), 'deep.eml');
  const fixture = koreanMail();
  const korean = path.join(nested, 'korean.mail');
  fs.writeFileSync(korean, fixture);
  const original = fs.readFileSync(plain);
  const before = fs.statSync(plain).mtimeMs;
  const connectors = createConnectors(ctx);
  assert.deepEqual(connectors.list().map(({ id, configured }) => [id, configured]), [['mailFolder', true]]);
  const first = await connectors.pollAll();
  assert.deepEqual(first.errors, []);
  assert.deepEqual(first.added.map(({ title }) => title).sort(), ['root.eml', '한글']);
  assert.deepEqual(fs.readFileSync(plain), original);
  assert.equal(fs.statSync(plain).mtimeMs, before);
  assert.deepEqual(fs.readFileSync(korean), fixture);
  assert.equal(store.feeds.list().length, 2);
  assert.deepEqual(await connectors.pollAll(), { added: [], skipped: 2, errors: [] });
  writeMail(folder, 'root.eml', '새 본문');
  const third = await connectors.pollAll();
  assert.deepEqual(third.added.map(({ text }) => text), ['새 본문']);
  assert.equal(third.skipped, 1);
  const unsafe = ctx.feeder.addFile(path.join(folder, 'linked', 'outside.eml'), { root: fs.realpathSync(folder) });
  assert.equal(unsafe.ok, false);
  if (linkedFile) {
    assert.equal(ctx.feeder.addFile(path.join(folder, 'linked.eml'), { root: fs.realpathSync(folder) }).ok, false);
  }
});

test('한 차례에 50개만 읽고 취소 후 남은 파일을 처리한다', async (t) => {
  const ctx = setup(t);
  for (let i = 0; i < 52; i += 1) writeMail(ctx.folder, i + '.eml');
  const controller = new AbortController();
  const connectors = createConnectors(ctx);
  const first = await connectors.pollAll();
  assert.equal(first.added.length, 50);
  controller.abort();
  assert.deepEqual(await connectors.pollAll({ signal: controller.signal }), { added: [], skipped: 0, errors: [] });
  const second = await connectors.pollAll();
  assert.equal(second.added.length, 2);
  assert.equal(second.skipped, 50);
  writeMail(ctx.folder, 'next.eml');
  writeMail(ctx.folder, 'later.eml');
  const active = new AbortController();
  const stopping = createConnectors({
    ...ctx,
    feeder: {
      addFile(file, options) {
        const result = ctx.feeder.addFile(file, options);
        active.abort();
        return result;
      },
    },
  });
  assert.equal((await stopping.pollAll({ signal: active.signal })).added.length, 1);
  assert.equal((await connectors.pollAll()).added.length, 1);
});

test('자동 로드는 템플릿을 제외하고 실패한 연결 이후에도 실행한다', async (t) => {
  const ctx = setup(t);
  const modules = path.join(ctx.dir, 'modules');
  fs.mkdirSync(modules);
  fs.writeFileSync(path.join(modules, 'index.js'), 'throw Error("index was executed");');
  fs.writeFileSync(path.join(modules, '_template.js'), 'throw Error("template was executed");');
  fs.writeFileSync(path.join(modules, 'a.js'), 'throw Error("load error");');
  fs.writeFileSync(path.join(modules, 'b.js'),
    'module.exports = {id:"b", label:"예시", isConfigured:()=>true, poll:async()=>{throw Error("poll error");}};');
  fs.writeFileSync(path.join(modules, 'c.js'),
    'module.exports = {id:"c", label:"예시", isConfigured:()=>true, poll:async()=>({added:[{id:"ok"}],skipped:1,errors:[]})};');
  const connectors = require('../app/main/connectors').createConnectors({ ...ctx, dirs: [modules, path.join(ctx.dir, '없는폴더')] });
  assert.deepEqual(connectors.list().map(({ id }) => id).sort(), ['b', 'c']);
  const result = await connectors.pollAll();
  assert.deepEqual(result.added, [{ id: 'ok' }]);
  assert.equal(result.skipped, 1);
  assert.equal(result.errors.length, 2);
});
