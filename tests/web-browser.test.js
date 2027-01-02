'use strict';
/* 뒤에서 하는 웹을 진짜 엣지나 크롬으로 시험한다. 브라우저를 켜므로 평소의 npm test에서는 건너뛰고, 이렇게 돌린다:
   CEMONG_BROWSER_TEST=1 node --test tests/web-browser.test.js   (어느 브라우저인지는 CEMONG_BROWSER=edge|chrome) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWeb } = require('../app/main/web');
const { locate } = require('../app/main/web/browser');
const { createSite } = require('./helpers/web-site');
const skip = process.env.CEMONG_BROWSER_TEST !== '1' ? 'CEMONG_BROWSER_TEST=1일 때만' : !locate() ? '엣지도 크롬도 없음' : false;

async function start(t, { login = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceweb-')); const site = createSite({ login }); const base = await site.listen();
  const m = new Map(); const kv = { get: (k, d) => structuredClone(m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, structuredClone(v)) };
  const states = []; const needs = []; const fed = [];
  const web = createWeb({ dir: path.join(dir, 'browser'), downloads: path.join(dir, 'Downloads'), kv, getConfig: () => ({ web: { browser: process.env.CEMONG_BROWSER || 'auto' }, capabilities: { web: true }, computer: { urlHosts: [] } }), addFile: async (f) => { fed.push(f); return { ok: true, feed: { id: 'f1' } }; }, onState: (s) => states.push(s), onNeed: (n) => needs.push(n) });
  t.after(async () => { await web.close(); await site.close(); await new Promise((r) => { setTimeout(r, 600); }); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }); });
  const text = () => web.page().lines.join('\n');
  return { web, site, base, dir, states, needs, fed, text, kv, run: (...steps) => web.run(steps.map(([d, target, value]) => ({ do: d, ...(target !== undefined ? { target } : {}), ...(value !== undefined ? { text: value } : {}) })), { session: 'main' }) };
}

test('찾아보고, 기억하고, 다음에는 값만 바꿔 그대로 한다', { skip, timeout: 90000 }, async (t) => {
  const w = await start(t); const said = `${w.base} 에서 요청 목록 열어서 라인 A 찾아 줘`;
  await w.web.open(w.base, { said });
  let r = await w.run(['click', '요청 목록'], ['type', '검색어', '라인 A'], ['click', '조회']);
  assert.equal(r.ok, true, r.problem); assert.match(w.text(), /모두 2건/);
  const made = w.web.settled({ said, ok: true });
  assert.equal(made.fresh, true); assert.match(made.route.say, /\{1\}/); assert.match(made.route.jump.url, /\/list$/);
  const t0 = Date.now(); r = await w.web.ahead({ text: said.replace('라인 A', '라인 B'), session: 'main' });
  assert.equal(r.done, true); assert.equal(r.ok, true, r.problem); assert.match(w.text(), /E-202/); assert.match(w.text(), /모두 1건/);
  t.diagnostic(`기억한 길로 ${Date.now() - t0}ms`);
  assert.equal(w.web.routes.list()[0].count, 2);
  assert.equal((await w.web.ahead({ text: '오늘 점심 뭐 먹지', session: 'main' })), null);
});
test('누르고 한참 뒤에 바뀌는 화면: 앞의 결과를 이번 결과로 읽지 않는다', { skip, timeout: 90000 }, async (t) => {
  const w = await start(t); const at = `${w.base}/slow`; const said = `${at} 에서 라인 A 결과 찾아 줘`;
  await w.web.open(at, { said });
  let r = await w.run(['type', '검색어', '라인 A'], ['click', '조회']); assert.equal(r.ok, true, r.problem);
  assert.equal(r.stale, true); await w.run(['wait', undefined, '결과: 라인 A']);
  assert.ok(w.web.settled({ said, ok: true }));
  r = await w.web.ahead({ text: said.replace('라인 A', '라인 B'), session: 'main' });
  assert.equal(r.ok, true, r.problem); assert.equal(r.stale, false); assert.match(w.text(), /결과: 라인 B/);
});
test('신청은 물어본 뒤에만 누르고, 승인은 사람에게 넘긴다', { skip, timeout: 90000 }, async (t) => {
  const w = await start(t); const said = `${w.base}/form 열어서 복사 용지 신청해 줘`; await w.web.open(`${w.base}/form`, { said });
  let r = await w.run(['type', '품명', '복사 용지'], ['type', '수량', '3'], ['type', '필요한 날', '2027-01-09'], ['choose', '부서', '공정'], ['check', '긴급'], ['click', '신청']);
  assert.equal(r.ok, false); assert.equal(r.ask, true); assert.equal(w.site.posts.length, 0);
  const a = w.web.asks([{ do: 'click', target: '신청' }]); assert.equal(a.kind, 'press');
  assert.deepEqual(w.web.written(), ['품명: 복사 용지', '수량: 3', '필요한 날: 2027-01-09', '부서: 공정', '긴급: 켜짐']);
  w.web.approve(a); r = await w.run(['click', '신청']);
  assert.equal(r.ok, true, r.problem); assert.deepEqual(w.site.posts, [{ item: '복사 용지', count: '3', day: '2027-01-09', team: '2', fast: 'on', why: '' }]); assert.match(w.text(), /접수했습니다/);
  // 예약한 일처럼 혼자 다시 할 때도 신청 앞에서 멈춘다
  const made = w.web.settled({ said, ok: true }); assert.equal((await w.web.ahead({ text: said, session: 'main', alone: true })).done, false); // 날짜는 그때마다 다르다
  r = await w.web.again(made.route.id, { values: { 품명: '연필', '필요한 날': '2027-01-12' }, said, alone: true });
  assert.equal(r.ok, true, r.problem); assert.equal(r.left[0].target.name, '신청'); assert.equal(w.site.posts.length, 1);
  await w.web.open(`${w.base}/item?id=E-202`, { said: w.base });
  r = await w.run(['click', '승인']); assert.equal(r.hand, true); assert.equal(w.needs.at(-1).why, 'press');
  // 저장은 물어보고, 그때만 페이지의 확인 상자에 예라고 답한다
  w.web.approve(w.web.asks([{ do: 'click', target: '메모 저장' }])); r = await w.run(['click', '메모 저장']); assert.match(w.text(), /저장했습니다/);
});
test('로그인이 필요하면 창을 보여 주고, 끝나면 도로 숨기고 이어 간다. 혼자 할 때는 기다리지 않는다', { skip, timeout: 90000 }, async (t) => {
  const w = await start(t, { login: true });
  await assert.rejects(w.web.open(`${w.base}/list`, { said: w.base, wait: false }), /로그인이 필요해/);
  const going = w.web.open(`${w.base}/list`, { said: w.base });
  for (let n = 0; n < 60 && w.needs.length < 1; n += 1) await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(w.needs[0].why, 'login'); assert.equal((await w.web.show()).ok, true); assert.equal(w.web.view().shown, true);
  w.site.person(); // 사람이 창에서 로그인한 것처럼
  const page = await going; assert.match(page.url, /\/list$/); assert.equal(w.web.view().shown, false); assert.equal(w.web.view().need, null);
});
test('새 창을 따라가고, 파일은 다운로드 폴더에 두고 먹이고, 창을 꺼냈다 숨겨도 그대로다', { skip, timeout: 90000 }, async (t) => {
  const w = await start(t); await w.web.open(w.base, { said: w.base });
  let r = await w.run(['click', '새 창으로 보기']); assert.equal(r.ok, true, r.problem); assert.match(w.web.page().url, /popup=1/);
  r = await w.run(['back']); assert.match(w.text(), /오늘 공지/);
  r = await w.run(['click', '안내문 받기']); assert.match(r.lines[0], /파일 받음.*guide\.txt/); assert.equal(w.fed.length, 1); assert.match(fs.readFileSync(w.fed[0], 'utf8'), /1월 20일/);
  await w.web.open(`${w.base}/form`, { said: w.base }); await w.run(['type', '품명', '그대로 있는지']);
  await w.web.show(); await w.web.hide(); r = await w.run(['read']); assert.match(w.text(), /그대로 있는지/);
  await w.web.open(`${w.base}/late`, { said: w.base }); assert.match(w.text(), /늦게 온 항목/);
});
