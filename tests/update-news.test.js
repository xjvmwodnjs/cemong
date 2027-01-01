'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('../app/main/store/db');
const { createReleaseNews, readSiteNews, registerReleaseNewsIpc } = require('../app/main/update/news');
const { asksForNews } = require('../app/renderer/shared/release-news');

const site = readSiteNews(path.join(__dirname, 'fixtures', 'site', 'news.json'));
const ids = (news, auto = true) => news.list(auto).releases.map((r) => r.id);
const fixture = (kv, opts = {}) => createReleaseNews({ kv, version: '0.23.0', site, ...opts });

test('팀 소식이 없거나 깨져도 기본 소식을 읽고, 정상인 팀 소식은 남긴다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-news-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'news.json');
  assert.deepEqual(readSiteNews(file), { items: [], problems: [] });
  fs.writeFileSync(file, '[');
  const broken = readSiteNews(file);
  assert.equal(broken.problems.length, 1);
  const store = openStore(':memory:');
  t.after(() => store.close());
  assert.ok(ids(fixture(store.kv, { site: broken }), false).includes('core:0.23.0'));
  assert.equal(site.problems.length, 2);
  assert.deepEqual(site.items.map((r) => r.items.length), [2, 1]);
});

test('새 설치는 조용하고 업데이트를 건너뛰어도 현재까지 못 본 판을 모은다', (t) => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const first = fixture(store.kv, { version: '0.20.0' });
  assert.deepEqual(ids(first), []);
  assert.ok(ids(first, false).includes('core:0.17.0'));

  const update = fixture(store.kv, { existing: true });
  assert.deepEqual(ids(update), ['site:0.23.0:2099-01-02', 'core:0.23.0', 'core:0.22.0', 'core:0.21.0']);
  update.seen(['unused', 'core:0.23.0']);
  assert.deepEqual(ids(fixture(store.kv, { existing: true, version: '0.22.0' })), ['core:0.22.0', 'core:0.21.0']);
  update.seen(ids(update));
  assert.deepEqual(ids(fixture(store.kv, { existing: true })), []);
  assert.equal(ids(update, false).length, 10);
});

test('기존 설치는 이전 판을 기준으로 삼고 봤다고 하기 전에는 읽음으로 만들지 않는다', (t) => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const news = fixture(store.kv, { existing: true, previous: '0.22.0' });
  const calls = new Map(), opened = [];
  registerReleaseNewsIpc((name, fn) => calls.set(name, fn), {
    news,
    features: { news: () => [{ id: 'a', text: '읽지 않은 소식' }, { id: 'b', text: '읽은 소식', seen: true }] },
    windows: { openWith: (...args) => opened.push(args) }
  });
  const pop = () => calls.get('update:news')({ auto: true, withFeatures: true });
  const pending = pop();
  assert.deepEqual(pending.unread, ['site:0.23.0:2099-01-02', 'core:0.23.0']);
  assert.deepEqual(pending.features.map((n) => n.id), ['a']);
  assert.deepEqual(pop(), pending);
  calls.get('update:newsSeen')(pending.unread);
  assert.deepEqual(pop().features, []);
  calls.get('update:tryNote')('이번 주 팀 일정 알려 줘');
  assert.deepEqual(opened, [['chat', 'chat:prefill', { text: '이번 주 팀 일정 알려 줘' }]]);
});

test('새 소식을 열어 달라는 말만 대화 없이 처리한다', () => {
  assert.equal(asksForNews(' 새로 바뀐 거 뭐야? '), true);
  assert.equal(asksForNews('릴리스 노트 보여 줘'), true);
  assert.equal(asksForNews('이 문서에서 새로 바뀐 거 뭐야?'), false);
});
