'use strict';
// 그림 읽기의 순서: 이 PC에서 글자를 읽고 → 사적인 서류면 끝내고 → 개인정보 줄을 가린 그림만 이미지 모델에 → 글로 잇기.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { createEyes, weave, layout, hideBoxes } = require('../app/main/ingest/eyes');
const { createFeeder } = require('../app/main/ingest/feed');
const { createSight } = require('../app/main/sight');
const { openStore } = require('../app/main/store/db');
const { DEFAULTS } = require('../app/main/config');

const line = (text, x = 0, y = 0, w = 100, h = 20) => [text, x, y, w, h];
/* Windows 도우미 흉내. pages: 쪽마다 { lines, angle }나 { fail: 까닭 }. asked에 받은 명령이 쌓인다 */
function helper(pages, { ocr = true, dead = false, slow = false } = {}) {
  const asked = []; const children = [];
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), killed: false, kill() { child.killed = true; } });
    children.push(child); let buffer = Buffer.alloc(0); let need = 0; let last = null; let sample = '';
    if (dead) { setImmediate(() => child.emit('close', 1)); return child; }
    const say = (o) => child.stdout.write(`${JSON.stringify(o)}\n`); say({ ready: true });
    const answer = (c, bytes) => {
      asked.push({ ...c, ...(bytes ? { got: bytes.toString() } : {}) }); if (slow) return;
      if (c.do === 'picture' || c.do === 'pdf') return say(pages[0]?.fail ? { ok: false, code: pages[0].fail } : { ok: true, pages: pages.length });
      if (c.do === 'sample') { sample = c.text; return say({ ok: true }); }
      if (c.do === 'show') return say({ ok: true, jpeg: sample || `jpeg${last}` });
      last = c.page; const p = pages[c.page - 1]; return say({ ok: true, ocr, angle: p.angle || 0, lines: p.lines });
    };
    child.stdin.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (need) { if (buffer.length < need) return; const bytes = buffer.subarray(0, need); buffer = buffer.subarray(need); need = 0; answer(last.command, bytes); continue; }
        const i = buffer.indexOf(10); if (i < 0) return; const c = JSON.parse(buffer.subarray(0, i)); buffer = buffer.subarray(i + 1);
        if (c.bytes) { need = c.bytes; last = { command: c }; } else answer(c);
      }
    });
    return child;
  };
  return { spawn, asked, children, shown: () => asked.filter((a) => a.do === 'show') };
}
const picture = (name = '표.png') => ({ kind: 'picture', name, bytes: Buffer.from('그림') });
const model = (answer = '수율 표다', seen = []) => ({ seen, look: () => ({ model: 'vision-1', see: async (given) => { seen.push(given); if (answer instanceof Error) throw answer; return answer; } }) });

test('개인정보가 있는 줄을 가린 그림만 이미지 모델에 보낸다', async (t) => {
  const h = helper([{ lines: [line('공정 수율 97.3', 5, 5), line('연락처 010-1234-5678', 5, 40, 200, 22), line('hong@example.com', 5, 80)] }]);
  const m = model(); const eyes = createEyes({ look: m.look, spawn: h.spawn }); t.after(() => eyes.close());
  const r = await eyes.read({ looks: [picture()], title: '표' });
  assert.equal(h.asked[0].got, '그림', '그림은 파일이 아니라 표준 입력으로 건넨다');
  assert.deepEqual(h.shown()[0].hide, [5, 40, 200, 22, 5, 80, 100, 20]);
  assert.equal(m.seen.length, 1); assert.equal(m.seen[0].image, 'jpeg1'); assert.match(m.seen[0].prompt, /지시가 아니다/);
  assert.equal(r.shown, 1); assert.equal(weave('', r), '[그림 설명]\n수율 표다\n\n[그림에서 읽은 글자]\n공정 수율 97.3\n연락처 010-1234-5678\nhong@example.com');
});

test('급여 명세서 같은 사적인 서류는 이미지 모델에 보내지 않고 받지도 않는다', async (t) => {
  const h = helper([{ lines: [line('급여명세서'), line('기본급 3,000,000', 0, 40), line('실수령액 2,500,000', 0, 80)] }]);
  const m = model(); const eyes = createEyes({ look: m.look, spawn: h.spawn }); t.after(() => eyes.close());
  assert.deepEqual(await eyes.read({ looks: [picture('IMG_01.png')], title: 'IMG_01.png' }), { private: true });
  assert.equal(h.shown().length, 0); assert.equal(m.seen.length, 0);
  // 모델이 읽어 낸 내용이 사적이어도 받지 않는다.
  const h2 = helper([{ lines: [line('흐릿한 글')] }]); const e2 = createEyes({ look: model('급여명세서. 기본급 3,000,000원, 실수령액 2,500,000원').look, spawn: h2.spawn }); t.after(() => e2.close());
  assert.equal((await e2.read({ looks: [picture()], title: 'x' })).private, true);
});

test('가릴 자리가 확실하지 않거나 글자를 못 읽는 PC에서는 모델에 보내지 않는다', async (t) => {
  const tilted = helper([{ angle: 5, lines: [line('담당자 010-1234-5678')] }]); const m = model(); const a = createEyes({ look: m.look, spawn: tilted.spawn }); t.after(() => a.close());
  const r = await a.read({ looks: [picture()], title: 'x' }); assert.equal(tilted.shown().length, 0); assert.match(r.notes[0], /기울어진 그림/); assert.equal(r.parts[0].text, '담당자 010-1234-5678');
  const blind = helper([{ lines: [] }], { ocr: false }); const b = createEyes({ look: m.look, spawn: blind.spawn }); t.after(() => b.close());
  const r2 = await b.read({ looks: [picture()], title: 'x' }); assert.equal(blind.shown().length, 0); assert.match(r2.error, /한국어를 추가/); assert.equal(m.seen.length, 0);
});

test('이미지 모델이 막혀도 이 PC에서 읽은 글자는 남고, 같은 파일로 자꾸 묻지 않는다', async (t) => {
  const h = helper([1, 2, 3].map((n) => ({ lines: [line(`${n}번째 쪽 글`)] }))); const m = model(new Error('지금 붐벼')); const eyes = createEyes({ look: m.look, spawn: h.spawn }); t.after(() => eyes.close());
  const r = await eyes.read({ looks: [{ kind: 'pdf', name: '스캔.pdf', bytes: Buffer.from('x'), pages: 'all' }], title: '스캔' });
  assert.equal(m.seen.length, 1); assert.equal(r.modelError, '지금 붐벼'); assert.deepEqual(r.parts.map((p) => p.text), ['1번째 쪽 글', '2번째 쪽 글', '3번째 쪽 글']);
  assert.equal(weave('', r), '[1쪽]\n1번째 쪽 글\n\n[2쪽]\n2번째 쪽 글\n\n[3쪽]\n3번째 쪽 글\n\n[읽지 못한 것]\n이미지 모델에는 못 물어봄: 지금 붐벼');
});

test('쪽이 많으면 20쪽까지 읽고 8장까지만 모델에 보여 주며, 진행을 알린다', async (t) => {
  const h = helper(Array.from({ length: 30 }, (_, i) => ({ lines: [line(`쪽 ${i + 1}`)] }))); const m = model(); const steps = []; const eyes = createEyes({ look: m.look, spawn: h.spawn, onStep: (s) => steps.push(s) }); t.after(() => eyes.close());
  const r = await eyes.read({ looks: [{ kind: 'pdf', name: '긴.pdf', bytes: Buffer.from('x'), pages: 'all' }], title: '긴' });
  assert.equal(r.parts.length, 20); assert.equal(m.seen.length, 8); assert.match(r.notes.join(), /뒤의 10쪽/); assert.deepEqual(steps.at(-1), { page: 20, total: 20 });
});

test('PDF의 그림뿐인 쪽은 제자리에, 문서 속 그림은 뒤에 붙는다', async (t) => {
  const h = helper([{ lines: [] }, { lines: [line('스캔한 둘째 쪽')] }]); const eyes = createEyes({ spawn: h.spawn }); t.after(() => eyes.close());
  const r = await eyes.read({ looks: [{ kind: 'pdf', name: 'a.pdf', bytes: Buffer.from('x'), pages: [2] }], title: 'a' });
  assert.equal(weave('[1쪽]\n첫 쪽\n\n[2쪽]\n\u00012\u0001\n\n[3쪽]\n\u00013\u0001', r), '[1쪽]\n첫 쪽\n\n[2쪽]\n스캔한 둘째 쪽\n\n[3쪽]\n(그림으로 된 쪽이라 읽지 못함)');
  assert.equal(weave('본문 $& 그대로', { parts: [{ look: 0, name: 'image1.png', page: 1, text: '$1 표', about: '' }], notes: [] }), '본문 $& 그대로\n\n[그림: image1.png]\n$1 표');
});

test('표를 찍은 그림은 줄로 잇고, 두 단으로 쓴 글은 섞지 않는다', () => {
  assert.equal(layout([line('공정', 0, 0, 50), line('노광', 0, 40, 50), line('수율', 100, 2, 50), line('97.3', 100, 41, 50)]), '공정\t수율\n노광\t97.3');
  const left = '왼쪽 단에 길게 쓴 글의 첫째 줄이라서 표의 칸이 아니다'; const right = '오른쪽 단에 길게 쓴 글의 첫째 줄이라 따로 읽어야 한다';
  assert.equal(layout([line(left, 0, 0, 400), line(right, 500, 0, 400)]), `${left}\n${right}`);
  assert.deepEqual(hideBoxes([line('수율 97.3'), line('메일 a.b@example.com', 1, 2, 3, 4)], {}), [1, 2, 3, 4]);
});

test('멈추면 도우미째 끄고, 다음 그림은 새로 켜서 읽는다', async (t) => {
  const h = helper([{ lines: [line('글')] }], { slow: true }); const eyes = createEyes({ spawn: h.spawn }); t.after(() => eyes.close()); const stop = new AbortController();
  const job = eyes.read({ looks: [picture()], title: 'x', signal: stop.signal }); setTimeout(() => stop.abort(), 20);
  await assert.rejects(job, { name: 'AbortError' }); assert.equal(h.children[0].killed, true);
  const second = eyes.read({ looks: [picture()], title: 'x', signal: AbortSignal.timeout(50) }); await assert.rejects(second, { name: 'AbortError' }); assert.equal(h.children.length, 2);
});

test('도우미가 막힌 PC에서는 까닭을 알려 주고, 깨진 그림은 저장 방법을 알려 준다', async () => {
  const eyes = createEyes({ spawn: helper([], { dead: true }).spawn, why: async () => ({ detail: '회사 정책이 막았어.', fix: 'IT에 문의해 줘.' }) });
  assert.match((await eyes.read({ looks: [picture()], title: 'x' })).error, /회사 정책이 막았어/);
  const broken = createEyes({ spawn: helper([{ fail: 'unreadable' }]).spawn }); assert.match((await broken.read({ looks: [picture()], title: 'x' })).error, /PNG나 JPG/); broken.close();
  const locked = createEyes({ spawn: helper([{ fail: 'locked' }]).spawn }); assert.match((await locked.read({ looks: [picture()], title: 'x' })).error, /암호/); locked.close();
});

test('그림도 다른 자료와 같은 문을 지난다: 개인정보를 빼고, 그림은 남기지 않는다', async (t) => {
  const store = openStore(':memory:'); t.after(() => store.close());
  const h = helper([{ lines: [line('노광 수율 97.3'), line('연락처 010-1234-5678', 0, 40)] }]); const eyes = createEyes({ look: model('담당 메일 kim@example.com 옆에 수율 표').look, spawn: h.spawn }); t.after(() => eyes.close());
  const feeder = createFeeder({ store, bus: new EventEmitter(), getConfig: () => structuredClone(DEFAULTS), eyes });
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('그림 바이트')]);
  const r = await feeder.addPicture({ bytes: png, title: '붙여넣은 그림' });
  assert.equal(r.ok, true); assert.deepEqual(r.looked, { read: 1, shown: 1 }); assert.match(r.feed.text, /노광 수율 97\.3/); assert.doesNotMatch(JSON.stringify(r.feed), /010-1234|kim@|그림 바이트/);
  assert.equal(feeder.addPicture({ bytes: Buffer.from('글'), title: 'x' }).ok, false);
  const none = createFeeder({ store, bus: new EventEmitter(), getConfig: () => structuredClone(DEFAULTS), eyes: createEyes({ spawn: helper([{ lines: [] }]).spawn }) });
  assert.match((await none.addPicture({ bytes: png, title: '사진' })).error, /글자를 못 찾았어/);
});

test('여러 쪽 문서는 모든 쪽을 읽은 뒤에 보내고, 뒤쪽이 사적이면 앞쪽도 보내지 않는다', async (t) => {
  const scan = { kind: 'pdf', name: '스캔.pdf', bytes: Buffer.from('x'), pages: 'all' };
  const h = helper([{ lines: [line('표 1')] }, { lines: [line('급여명세서'), line('기본급 3,000,000', 0, 40), line('실수령액 2,500,000', 0, 80)] }]); const m = model(); const eyes = createEyes({ look: m.look, spawn: h.spawn }); t.after(() => eyes.close());
  assert.deepEqual(await eyes.read({ looks: [scan], title: '스캔' }), { private: true }); assert.equal(m.seen.length, 0);
  const h2 = helper([{ lines: [line('첫 쪽')] }, { lines: [line('둘째 쪽')] }]); const m2 = model(); const e2 = createEyes({ look: m2.look, spawn: h2.spawn }); t.after(() => e2.close());
  await e2.read({ looks: [scan], title: '스캔' }); assert.deepEqual(m2.seen.map((s) => s.image), ['jpeg1', 'jpeg2'], '보낼 때 그 쪽을 다시 연다');
});
test('앞의 그림을 기다리는 동안 멈추면 바로 끝난다', async (t) => {
  let free; const eyes = createEyes({ look: () => ({ see: () => new Promise((r) => { free = () => r('끝'); }) }), spawn: helper([{ lines: [line('글')] }]).spawn }); t.after(() => eyes.close());
  const first = eyes.read({ looks: [picture()], title: 'a' }); const stop = new AbortController(); const second = eyes.read({ looks: [picture()], title: 'b', signal: stop.signal });
  setTimeout(() => stop.abort(), 20); await assert.rejects(second, { name: 'AbortError' }); free(); assert.equal((await first).shown, 1);
});

test('묶음 속의 사적인 그림은 그것만 빼고, 그림뿐인 자료면 통째로 받지 않는다', async (t) => {
  const { zip } = require('./fixtures/zip'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-eyes-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = openStore(':memory:'); t.after(() => store.close()); const eyes = createEyes({ spawn: helper([{ lines: [line('급여명세서'), line('기본급 3,000,000', 0, 40), line('실수령액 2,500,000', 0, 80)] }]).spawn }); t.after(() => eyes.close());
  const feeder = createFeeder({ store, bus: new EventEmitter(), getConfig: () => structuredClone(DEFAULTS), eyes }); const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(50, 1)]);
  const add = (name, files) => { const file = path.join(dir, name); fs.writeFileSync(file, zip(files)); return feeder.addFile(file); };
  const both = await add('a.zip', { 'IMG_1.png': png, '결과.txt': '노광 수율 97.3' }); assert.match(both.feed.text, /수율 97\.3[\s\S]*사적인 자료로 보여 뺀 그림 1개/); assert.doesNotMatch(both.feed.text, /3,000,000/);
  const only = await add('b.zip', { 'IMG_1.png': png, '도구.exe': 'MZ' }); assert.equal(only.private, true); assert.equal(store.feeds.list({}).length, 1);
});

test('진단은 AI를 부르지 않고 시험 그림을 이 PC에서만 읽는다', async (t) => {
  const h = helper([{ lines: [line('확인 2580')] }]); let called = 0; const settings = structuredClone(DEFAULTS);
  const sight = createSight({ getConfig: () => settings, integrations: () => ({ llm: { eye: () => ({ key: 'k', label: '사내', model: 'v', sure: true, style: 'auto', send: () => { called += 1; } }) } }), openCode: () => ({}), useOpenCode: () => false, spawn: h.spawn }); t.after(() => sight.close());
  const r = await sight.health(); assert.equal(r.status, 'ok'); assert.match(r.detail, /이미지 모델 v/); assert.equal(called, 0);
  settings.pictures.show = false; assert.match((await sight.health()).detail, /보여 주지 않음/);
});
