'use strict';
// 설정 첫 화면: 사내 AI는 단추 하나로 잇고, 화면 대신 하기는 세 칸 중 하나만 고른다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'settings', name), 'utf8');
const settle = async () => { for (let i = 0; i < 4; i += 1) await new Promise((done) => { setImmediate(done); }); };
const GLM = 'corp/glm-5.3';
const OUT = 'openai/gpt-x';

function open(file, found, { connect = async () => ({ ok: true }), fit = { ok: true, measured: false }, settings = {}, policy = {}, save = async () => true, detail = false, check = { ok: true } } = {}) {
  const { ui } = createMiniDom();
  Object.assign(ui, { petText: (x) => x });
  const log = [];
  const part = (name) => () => ui.el('div', { className: name });
  const window = {
    CEmongUI: ui,
    CEmongSettingsFields: {
      getPath: (o, p, d) => p.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o) ?? d,
      isLocked: (p, key) => key.split('.').reduce((v, k) => (v == null ? undefined : v[k]), p.locked) !== undefined,
      lockBadge: part('lock'), llmTestControl: part('talk-test'), textField: part('text'), radioCardsField: part('radio'), toggleField: part('toggle')
    },
    CEmongSettingsDiagnose: { renderResult() {} },
    CEmongSettingsWizard: { linkBox: (_ctx, ids) => ui.el('div', { className: 'links', text: ids.join() }), waits: (x) => x.wait === true }
  };
  for (const name of [].concat(file)) vm.runInNewContext(read(name), { window });
  const queue = Array.isArray(found) ? found : [found];
  const ctx = {
    screenCheck: async () => check, settings, policy, toast: (text) => log.push(['toast', text]),
    savePatch: async (patch) => { log.push(['save', JSON.parse(JSON.stringify(patch))]); return save(patch); },
    easy: { find: async () => (queue.length > 1 ? queue.shift() : queue[0]), connect: async (model) => { log.push(['connect', model]); return connect(model); }, login: async () => { log.push(['login']); return { ok: true }; } },
    fit: { status: async () => fit, measure: async () => { log.push(['measure']); return { ok: true }; } }, onFit() {},
    connections: { list: async () => ({ items: [] }) }, opencode: { pick: async () => ({ ok: true, path: 'C:\\oc\\opencode.exe' }) }, diagnose: async () => ({})
  };
  const at = (box) => ({
    box, log, text: () => box.textContent, buttons: () => box.querySelectorAll('button').map((b) => b.textContent),
    press: async (label) => { const b = box.querySelectorAll('button').find((x) => x.textContent.startsWith(label)); assert.ok(b, `"${label}" 단추가 없음: ${box.textContent}`); b.click(); await settle(); }
  });
  return { window, ctx, at, ai: async () => { const w = at(window.CEmongSettingsAi.buildEasyAi(ctx, detail)); await settle(); return w; } };
}

test('찾은 AI를 보여 주고, 단추 하나로 잇는다', async () => {
  const w = await open('settings-ai.js', { state: 'choose', model: GLM, outside: false, others: [{ model: OUT, outside: true }] }).ai();
  assert.match(w.text(), /찾았어! 이 AI로 연결할까\?/);
  assert.match(w.text(), /glm-5\.3/);
  assert.deepEqual(w.log, []); // 사람이 누르기 전에는 아무것도 바꾸지 않는다
  await w.press('응, 연결해 줘');
  assert.deepEqual(w.log, [['connect', GLM]]);
  assert.match(w.text(), /연결돼 있어/);
});

test('회사 밖일 수 있는 AI는 허락받은 것인지 먼저 묻는다', async () => {
  const w = await open('settings-ai.js', { state: 'choose', model: OUT, outside: true, others: [] }).ai();
  assert.match(w.text(), /회사가 허락한 것인지 먼저 확인/);
  assert.deepEqual(w.buttons(), ['허락받은 것이 맞아, 연결해 줘']);
});

test('다른 AI는 달라고 할 때만 목록으로 나온다', async () => {
  const w = await open('settings-ai.js', { state: 'choose', model: GLM, others: [{ model: OUT, outside: true }] }).ai();
  const list = w.box.querySelector('.ai-others');
  assert.equal(list.classList.contains('hidden'), true);
  await w.press('다른 걸로 할래');
  assert.equal(list.classList.contains('hidden'), false);
  const select = w.box.querySelector('select');
  select.value = OUT;
  select.dispatch('change');
  await w.press('허락받은 것이 맞아');
  assert.deepEqual(w.log, [['connect', OUT]]);
});

test('막힌 까닭마다 다음에 누를 단추가 하나씩 있다', async () => {
  const missing = open('settings-ai.js', [{ state: 'missing', error: 'x' }, { state: 'ready', model: GLM, others: [] }]);
  const a = await missing.ai();
  assert.deepEqual(a.buttons(), ['다시 찾기', '설치했는데 못 찾아']);
  await a.press('설치했는데 못 찾아');
  assert.deepEqual(a.log, [['save', { opencode: { path: 'C:\\oc\\opencode.exe' } }]]);
  assert.match(a.text(), /연결돼 있어/);
  assert.deepEqual(a.buttons(), ['이 AI에 맞추기']); // 바꿀 다른 AI가 없으면 그 단추도 없다
  const b = await open('settings-ai.js', { state: 'login', error: '로그인이 필요한 것 같아.' }).ai();
  await b.press('로그인 창 열기');
  assert.deepEqual(b.log, [['login']]);
  assert.match(b.text(), /로그인 정보는 내가 보지 않아/);
  const c = await open('settings-ai.js', { state: 'choose', model: GLM, others: [] }, { connect: async () => ({ ok: false, error: '로그인이 풀렸어.', next: 'login' }) }).ai();
  await c.press('응, 연결해 줘');
  assert.match(c.text(), /로그인이 풀렸어/);
  assert.equal(c.buttons()[0], '로그인 창 열기');
});

test('모델에 맞춘 결과는 첫 화면에서는 알아야 할 때만, 자세한 설정에서는 언제나 보인다', async () => {
  const good = { ok: true, measured: true, weak: false, text: '도구를 잘 써.' };
  const ready = { state: 'ready', model: GLM, others: [] };
  assert.doesNotMatch((await open('settings-ai.js', ready, { fit: good }).ai()).text(), /도구를 잘 써/);
  assert.match((await open('settings-ai.js', ready, { fit: { ...good, weak: true, text: '간단한 방식으로 바꿨어.' } }).ai()).text(), /간단한 방식으로 바꿨어/);
  const w = await open('settings-ai.js', ready, { fit: good, detail: true }).ai();
  assert.match(w.text(), /도구를 잘 써/);
  await w.press('다시 재보기');
  assert.deepEqual(w.log, [['measure']]);
});

test('화면 대신 하기는 세 칸 중 하나이고, 볼 권한까지 함께 켠다', async () => {
  const s = open('settings-home.js', {}, { settings: { computer: { mode: 'off', direct: false }, capabilities: { computer: false } } });
  const w = s.at(s.window.CEmongSettingsHome.buildScreenChoice(s.ctx));
  const on = () => w.box.querySelectorAll('button').filter((b) => b.classList.contains('is-on')).map((b) => b.children[0].textContent);
  assert.deepEqual(on(), ['안 해']);
  await w.press('말하면 바로 하기');
  assert.deepEqual(w.log, [['save', { capabilities: { computer: true }, computer: { mode: 'drive', direct: true } }]]);
  assert.deepEqual(on(), ['말하면 바로 하기']);
  assert.match(w.text(), /어느 쪽이든 보내기·결재·삭제 단추는 누르지 않고/);
  assert.match(w.text(), /준비됐어! 채팅에서/);
  await w.press('안 해');
  assert.doesNotMatch(w.text(), /준비됐어/);
});

test('켰는데 이 PC에서 도우미가 막혀 있으면 그 자리에서 까닭과 할 일을 알려 준다', async () => {
  const s = open('settings-home.js', {}, { settings: {}, check: { ok: false, error: '회사 정책이 막고 있어(AllSigned).', fix: '보안 담당에게 물어봐 줘.' } });
  const w = s.at(s.window.CEmongSettingsHome.buildScreenChoice(s.ctx));
  await w.press('물어보고 하기');
  assert.match(w.text(), /회사 정책이 막고 있어[\s\S]*보안 담당에게 물어봐 줘/);
  assert.doesNotMatch(w.text(), /준비됐어/);
});

test('저장하지 못했으면 고르기 전으로 돌아가고, 팀이 막은 칸은 누를 수 없다', async () => {
  const settings = { computer: { mode: 'drive', direct: false }, capabilities: { computer: true } };
  const s = open('settings-home.js', {}, { settings, save: async () => false });
  const w = s.at(s.window.CEmongSettingsHome.buildScreenChoice(s.ctx));
  await w.press('안 해');
  assert.deepEqual(w.box.querySelectorAll('button').map((b) => b.classList.contains('is-on')), [false, true, false]);
  const t = open('settings-home.js', {}, { settings, policy: { locked: { computer: { direct: false } } } });
  const locked = t.at(t.window.CEmongSettingsHome.buildScreenChoice(t.ctx));
  assert.deepEqual(locked.box.querySelectorAll('button').map((b) => b.disabled), [false, false, true]);
  assert.match(locked.text(), /팀이 정해 둔 것/);
  // 팀이 "대신 누르기"까지 허락했으면 묻고 할지 바로 할지는 각자 고르고, 끄는 것은 언제나 된다
  const u = open('settings-home.js', {}, { settings, policy: { locked: { computer: { mode: 'drive' } } } });
  const free = u.at(u.window.CEmongSettingsHome.buildScreenChoice(u.ctx));
  assert.deepEqual(free.box.querySelectorAll('button').map((b) => b.disabled), [false, false, false]);
  await free.press('말하면 바로 하기');
  await free.press('안 해');
  assert.deepEqual(free.log, [['save', { capabilities: { computer: true }, computer: { direct: true } }], ['save', { capabilities: { computer: false } }]]);
  // 팀이 보여주기만으로 정했으면 대신 누르는 두 칸이 막힌다
  const g = open('settings-home.js', {}, { settings: { computer: { mode: 'guide' }, capabilities: { computer: true } }, policy: { locked: { computer: { mode: 'guide' } } } });
  const guide = g.at(g.window.CEmongSettingsHome.buildScreenChoice(g.ctx));
  assert.deepEqual(guide.box.querySelectorAll('button').map((b) => b.disabled), [false, true, true]);
  assert.match(guide.text(), /말로 안내만/);
});

test('첫 화면은 카드 다섯 장이고, 할 일이 있는 회사 시스템만 꺼내 놓는다', async () => {
  const s = open(['settings-ai.js', 'settings-learned.js', 'settings-home.js'], { state: 'demo' });
  s.ctx.connections.list = async () => ({ items: [{ id: 'mail', label: '메일', enabled: true, wait: true }, { id: 'wiki', label: '위키', enabled: true }, { id: 'llm', purpose: 'llm', enabled: true, wait: true }, { id: 'old', enabled: false, wait: true }] });
  const went = [];
  const w = s.at(s.window.CEmongSettingsHome.buildHome(s.ctx, (id) => went.push(id)));
  await settle();
  assert.deepEqual(w.box.querySelectorAll('.home-title').map((x) => x.textContent), ['사내 AI', '화면 대신 하기', '나와 친구', '먼저 말 걸기', '사내 연결']);
  assert.equal(w.box.querySelector('.links').textContent, 'mail');
  await w.press('친구 바꾸기');
  await w.press('시간과 횟수 정하기');
  assert.deepEqual(went, ['pet', 'proactive']);
});

test('설정 화면: 이번 실행에만 적용된 값과 저장 실패 까닭을 보여 준다', async () => {
  const { ui } = createMiniDom();
  const elements = new Map();
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, ui.el('div'));
    return elements.get(id);
  } };
  const toasts = [];
  Object.assign(ui, {
    showToast: (_slot, text) => toasts.push(text),
    createMascotController: () => ({ updateLayout() {} })
  });
  let ctx;
  let saveResult = { ok: false, reason: '디스크에 빈자리가 없어.' };
  const window = {
    CEmongUI: ui,
    CEmongSettingsFields: { getPath: (o, p, d) => p.split('.').reduce((v, k) => v?.[k], o) ?? d },
    CEmongSettingsSections: { renderSection(_node, context) { ctx = context; } },
    cemong: { settings: {
      get: async () => ({ item: { app: { firstRunDone: true } } }),
      set: async (patch) => ({ ok: true, item: { app: { firstRunDone: true }, ...patch }, saveResult }),
      setApiKey: async () => ({ ok: true })
    } }
  };
  vm.runInNewContext(read('settings.js'), { window, document, clearTimeout() {}, setTimeout() {} });
  await settle();
  const badge = document.getElementById('saveStateBadge');
  assert.equal(await ctx.savePatch({ pet: { lowPower: true } }, true), true);
  assert.equal(ctx.settings.pet.lowPower, true);
  assert.equal(badge.textContent, '이번에만 적용됨');
  assert.match(toasts.at(-1), /껐다 켜면 돌아와.*디스크/);
  await ctx.saveApiKey('시험용');
  assert.equal(badge.textContent, '이번에만 적용됨');
  saveResult = { ok: true };
  await ctx.savePatch({ pet: { lowPower: false } }, true);
  assert.equal(badge.textContent, '저장됨');
});

test('새 버전 카드는 지금 무슨 일이 있는지 한 줄로 말하고, 할 수 있는 단추만 보인다', async () => {
  const { checkUpdate } = require('../app/main/update/health');
  const base = { ok: true, installed: true, hasKey: true, on: true, auto: true, version: '1.0.0', release: 202701051430, phase: 'latest', percent: 0, next: null, problem: '', checkedAt: 1 };
  const next = { version: '1.1.0', notes: '말풍선이 예뻐짐' };
  const cases = [
    [{}, /1\.0\.0 \(1월 5일에 만듦\)\. 가장 새 버전/, ['지금 확인'], 'ok'], [{ installed: false }, /설치해서 쓰는/, [], 'skip'], [{ hasKey: false }, /아직 자동 업데이트를 쓰지 않아/, [], 'skip'], [{ auto: false }, /꺼 뒀어/, [], 'skip'],
    [{ phase: 'get', percent: 42, next }, /1\.1\.0 받는 중이야\. 42%/, [], 'ok'], [{ phase: 'ready', next }, /준비 끝/, ['지금 갈아입기', '지금 확인'], 'ok'], [{ phase: 'share', next }, /차례가 오면/, ['지금 확인'], 'ok'], [{ phase: 'hold', next }, /멈춰 뒀어/, ['지금 확인'], 'ok'],
    [{ phase: 'gaveUp', next }, /담당에게/, ['지금 확인'], 'warn'], [{ problem: '서버에 닿지 않아.' }, /서버에 닿지 않아/, ['지금 확인'], 'warn'], [{ phase: 'ready', next, problem: '지난번 일' }, /준비 끝/, ['지금 갈아입기', '지금 확인'], 'warn']
  ];
  for (const [more, says, buttons, health] of cases) {
    const o = open('settings-update.js'); const s = { ...base, ...more }; let pressed = 0;
    o.window.cemong = { update: { status: async () => s, check: async () => s, now: async () => { pressed += 1; return { ok: false, error: '조금 뒤에' }; } } };
    const card = o.at(o.window.CEmongSettingsUpdate.buildUpdate(o.ctx, (_id, title, _desc, ...rest) => { const box = o.window.CEmongUI.el('div', { className: 'card', text: '' }); rest.forEach((x) => box.appendChild(x)); return box; })); await settle();
    assert.match(card.text(), says);
    const shown = card.box.querySelectorAll('button').filter((b) => !b.classList.contains('hidden')).map((b) => b.textContent);
    assert.deepEqual(shown, buttons, JSON.stringify(more));
    assert.equal(checkUpdate(s).status, health, JSON.stringify(more));
    if (buttons.includes('지금 갈아입기')) { await card.press('지금 갈아입기'); assert.deepEqual([pressed, card.log.at(-1)], [1, ['toast', '조금 뒤에']]); }
  }
});
