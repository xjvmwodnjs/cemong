'use strict';
// 캐릭터: 친구 목록, 자세 그림, 동작표, 인형 엔진, 손길 해석, 바탕화면 상호작용.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const petLife = require('../app/renderer/pet/pet-life.js');
const touchKit = require('../app/renderer/pet/pet-touch.js');
const cast = require('../app/assets/characters/catalog.js');
const poses = require('../app/assets/characters/poses.js');
const effects = require('../app/assets/characters/effects.js');
const { ACTS, HABIT_POSES, frame, posesOf, createHabits } = require('../app/assets/characters/motion.js');
const ART = path.join(__dirname, '../app/assets/characters');
const ENGINE = ['catalog', 'poses', 'motion', 'effects', 'puppet'].map((name) => `app/assets/characters/${name}.js`);

// Canvas 2D 호출을 기록하는 가짜 캔버스.
function makeFakeCanvas(width = 150, height = 150) {
  const drawn = [];
  const canvas = { width, height, style: {}, drawn };
  const ctx = { canvas, globalAlpha: 1, save() {}, restore() {}, clearRect() { drawn.length = 0; }, setTransform() {}, translate() {}, scale() {}, rotate() {}, beginPath() {}, arc() {}, ellipse() {}, fill() {},
    createRadialGradient: () => ({ addColorStop() {} }), drawImage: (...args) => drawn.push(args) };
  canvas.getContext = () => ctx; canvas.on = {};
  canvas.addEventListener = (name, fn) => { canvas.on[name] = fn; }; canvas.removeEventListener = (name) => { delete canvas.on[name]; };
  return canvas;
}

// 스크립트를 격리된 브라우저 비슷한 곳에서 실행한다. broken에 든 그림은 읽기에 실패한다.
function loadScripts(files, extraGlobal = {}, broken = new Set()) {
  let nowMs = 1000; let seq = 1; const raf = new Map(); const asked = [];
  class Image { decode() { asked.push(this.src); return broken.has(this.src) ? Promise.reject(new Error('no image')) : Promise.resolve(); } }
  const listeners = new Set();
  const document = { hidden: false, currentScript: { src: '/art/x.js' }, createElement: () => makeFakeCanvas(), querySelectorAll: () => [],
    addEventListener: (_name, fn) => listeners.add(fn), removeEventListener: (_name, fn) => listeners.delete(fn) };
  // 줄인 그림은 그래픽 장치가 다시 시작돼도 남는 ImageBitmap이어야 한다. 캔버스를 만들면 여기서 드러난다.
  const createImageBitmap = async (_image, { resizeWidth, resizeHeight }) => ({ bitmap: true, width: resizeWidth, height: resizeHeight, close() {} });
  const sandbox = { Image, createImageBitmap, document, performance: { now: () => nowMs }, setTimeout, clearTimeout,
    requestAnimationFrame: (fn) => { raf.set(seq, fn); return seq++; }, cancelAnimationFrame: (id) => raf.delete(id), ...extraGlobal };
  sandbox.window = sandbox; sandbox.globalThis = sandbox; vm.createContext(sandbox);
  for (const rel of files) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'), sandbox, { filename: rel });
  return { sandbox, document, listeners, asked, rafCount: () => raf.size, ready: () => new Promise((done) => setImmediate(done)),
    run(ms) { for (let i = 0; i < ms; i += 16) { nowMs += 16; const list = [...raf.values()]; raf.clear(); list.forEach((fn) => fn(nowMs)); } } };
}

describe('친구 목록과 자세 그림', () => {
  it('친구는 넷이고, 모두 같은 자세를 빠짐없이 갖고 있으며 그림 파일이 실제로 있다', () => {
    assert.deepEqual(cast.IDS, ['sprout', 'cat', 'bear', 'bot']);
    assert.deepEqual(Object.keys(poses), cast.IDS);
    const needed = [...new Set([...Object.keys(ACTS).flatMap(posesOf), ...Object.values(ACTS).map((act) => act.still), ...HABIT_POSES])];
    for (const id of cast.IDS) {
      for (const pose of needed) {
        assert.ok(poses[id][pose], `${id}에 ${pose} 자세가 없다`);
        assert.ok(fs.statSync(path.join(ART, id, `${pose}.webp`)).size > 1000, `${id}/${pose}.webp`);
      }
      for (const [pose, [cx, foot, top, neckX, neckY, fix]] of Object.entries(poses[id])) {
        assert.ok(cx > 150 && cx < 360 && top >= 0 && top <= neckY && neckY < foot && foot < 512 && neckX > 100 && neckX < 420 && fix > 0.7 && fix < 1.4, `${id}/${pose}`);
      }
    }
    for (const name of [...Object.values(effects.NEEDS).flat(), 'bud', 'budpink', 'flower', 'bloom', 'santa', 'party']) assert.ok(fs.existsSync(path.join(ART, 'props', `${name}.webp`)), name);
  });

  it('이름은 글자만 남기고, 조사는 받침에 맞게 붙는다', () => {
    assert.equal(cast.cleanName('  <b>몽</b>\n이"야  ngu '), 'b몽b이야 ngu'.slice(0, cast.NAME_MAX).trim());
    assert.equal(cast.nameOf({ character: 'cat', name: '' }), '냥몽');
    assert.equal(cast.nameOf({ character: 'nope', name: '  !! ' }), 'CE몽');
    assert.equal(cast.fill('{이름}{이/가} {이름}{을/를}', '두부'), '두부가 두부를');
    assert.equal(cast.fill('{이름}{이/가}', '냥몽'), '냥몽이');
    assert.equal(cast.fill('{이름}{은/는}', 'Leo'), 'Leo는');
    assert.equal(cast.dressOf(new Date(2026, 11, 24)), 'santa');
    assert.equal(cast.dressOf(new Date(2026, 5, 24)), '');
  });
});

describe('동작표', () => {
  it('모든 상태가 라벨과 할 말을 갖고, 어느 순간에도 멀쩡한 자세와 움직임을 준다', () => {
    for (const name of ['idle', 'greet', 'listen', 'think', 'work', 'guide', 'success', 'error', 'sleep', 'hungry', 'munch', 'held', 'pat', 'cheer', 'focus', 'yawn', 'stretch', 'hum',
      'squish', 'poke', 'shy', 'pout', 'heart', 'fall', 'land', 'dizzy', 'ask', 'mail', 'alarm', 'coffee', 'search', 'gift', 'drowsy', 'wake']) assert.ok(ACTS[name], name);
    for (const [name, act] of Object.entries(ACTS)) {
      assert.ok(act.label && act.message && act.duration > 0 && act.still, name);
      assert.ok(!act.fx || effects.NEEDS[act.fx], `${name}의 소품 ${act.fx}`);
      for (let t = 0; t < 12000; t += 47) {
        const f = frame(name, t);
        assert.ok(posesOf(name).includes(f.pose), `${name} ${t}`);
        for (const key of ['y', 'dx', 'sx', 'sy', 'lean', 'sway']) assert.ok(Number.isFinite(f[key]), `${name}.${key}`);
        assert.ok(f.y >= 0 && f.y <= 40 && f.sx > 0.85 && f.sx < 1.15 && f.sy > 0.85 && f.sy < 1.15 && Math.abs(f.lean) <= 12, `${name} ${t}`);
      }
    }
    assert.equal(frame('success', 60000).pose, 'proud'); // 되풀이하지 않는 동작은 마지막 자세에 머문다
  });

  it('집중 동작은 일할 때 거슬리지 않게 숨만 쉰다', () => {
    for (let t = 0; t < 16000; t += 90) { const f = frame('focus', t); assert.ok(f.y === 0 && f.lean === 0 && f.dx === 0 && Math.abs(f.sy - 1) <= 0.01); }
    assert.ok(ACTS.focus.fps <= 15);
  });

  it('가만히 있으면 눈을 깜빡이고 두리번거리고 가끔 앉으며, 커서가 가까우면 바라보고 웃는다', () => {
    let seed = 11; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const habit = createHabits(random); const seen = new Set();
    for (let t = 0; t < 240000; t += 33) seen.add(habit(t, null).pose);
    for (const pose of ['idle', 'blink', 'left', 'right', 'sit', 'sitblink']) assert.ok(seen.has(pose), pose);
    const look = createHabits(() => 0.5);
    look(0, { x: 0.9, y: 0 }); assert.equal(look(500, { x: 0.9, y: 0 }).pose, 'right');
    assert.equal(look(1000, { x: 0.1, y: 0 }).pose, 'smile');
  });

  it('소품은 언제 그려도 화면 근처의 제자리에 있다', () => {
    for (const fx of Object.keys(effects.NEEDS)) for (let t = 0; t < 6000; t += 130) {
      const ctx = { save() {}, restore() {}, rotate() {}, beginPath() {}, arc() {}, ellipse() {}, fill() {}, drawImage() {}, translate(x, y) { assert.ok(x > -40 && x < 296 && y > -40 && y < 296, `${fx} ${t} ${x},${y}`); } };
      effects.draw(ctx, fx, t, () => ({}));
    }
  });
});

describe('인형 엔진(puppet.js)', () => {
  const make = async (options = {}, broken) => { const env = loadScripts(ENGINE, {}, broken); const canvas = makeFakeCanvas(); const m = new env.sandbox.CEmong.Mascot(canvas, options); await env.ready(); env.run(64); await env.ready(); env.run(64); return { ...env, canvas, m }; };

  it('모든 친구의 모든 상태를 그리고, 몸의 값이 언제나 정해진 범위에 있다', async () => {
    const { m, run, ready, canvas, sandbox } = await make({ stage: 3, dress: 'santa' });
    for (const id of cast.IDS) for (const state of Object.keys(sandbox.CEmong.states)) {
      m.setCharacter(id); m.setState(state); await ready(); m.press(true); run(200); m.press(false); m.nudge(60, -40); m.tug(1); run(200); m.tug(0); run(600); await ready(); run(32);
      const b = m.body; assert.ok(canvas.drawn.length > 12, `${id} ${state}: 그려지지 않음`);
      assert.ok(Number.isFinite(b.q + b.lean + b.sway + b.perk) && b.q >= -0.42 && b.q <= 0.34 && b.perk >= 0.6 && b.perk <= 1.5, `${id} ${state}`);
      for (const args of canvas.drawn) assert.ok(args.slice(1).every(Number.isFinite), `${id} ${state}`);
    }
  });

  it('성장 단계는 0~4로 맞추고, 멈추면 그리기 예약이 하나도 남지 않는다', async () => {
    const { m, rafCount } = await make();
    m.setStage(99); assert.equal(m.stage, 4); m.setStage(-3); assert.equal(m.stage, 0); m.setStage(3.9); assert.equal(m.stage, 3);
    assert.equal(rafCount(), 1); m.setPaused(true); assert.equal(rafCount(), 0); m.setPaused(false); assert.equal(rafCount(), 1); m.destroy(); assert.equal(rafCount(), 0);
    assert.throws(() => m.setState('nope'), /Unknown/);
  });

  it('읽지 못한 자세는 기본 자세로 대신하고, 모르는 친구 이름은 새싹으로 연다', async () => {
    const { m, canvas, run, ready } = await make({ character: 'dragon' }, new Set(['/art/sprout/mail.webp']));
    assert.equal(m.character, 'sprout');
    m.setState('mail'); await ready(); run(400); await ready(); run(100); assert.ok(canvas.drawn.length > 40);
    m.setCharacter('dragon'); assert.equal(m.character, 'sprout');
  });

  it('그래픽 장치가 다시 시작돼도 그림을 잃지 않고, 멈춰 있을 때는 캔버스가 돌아오면 다시 그린다', async () => {
    const { m, canvas, ready, run } = await make(); const on = canvas.on;
    run(300); assert.ok(canvas.drawn.length > 40); assert.ok(canvas.drawn.every(([image]) => image.bitmap), '캔버스에 담아 둔 그림은 절전에서 돌아오면 비어 있을 수 있다');
    m.setPaused(true); m.setState('success'); await ready(); canvas.drawn.length = 0; on.contextrestored(); assert.ok(canvas.drawn.length > 40);
    m.destroy(); assert.equal(on.contextrestored, undefined);
  });

  it('절전에서는 대표 자세 한 장만 그린다', async () => {
    const { m, canvas, rafCount, ready } = await make();
    m.setPaused(true); m.setState('success'); await ready(); assert.equal(m.pose, 'proud'); assert.equal(rafCount(), 0); assert.ok(canvas.drawn.length > 40);
  });
});

describe('마스코트 조종기(mascot.js)', () => {
  const FILES = [...ENGINE, 'app/renderer/shared/ui.js', 'app/renderer/shared/mascot.js'];
  it('창 숨김·움직임 줄이기에 멈추고, 설정에서 친구를 바꾸면 따라 바뀐다(고정한 카드는 그대로)', async () => {
    const motions = new Set(); const on = {};
    const query = { matches: false, addEventListener: (_name, fn) => motions.add(fn), removeEventListener: (_name, fn) => motions.delete(fn) };
    const label = { dataset: { petName: '{이름}{이/가} 도와줄게' }, textContent: '' };
    const env = loadScripts(FILES, { matchMedia: () => query, devicePixelRatio: 2, cemong: { on: (name, fn) => { on[name] = fn; }, settings: { get: async () => ({ ok: true, item: { pet: { character: 'cat', name: '' } } }) } } });
    env.document.querySelectorAll = () => [label];
    const ui = env.sandbox.CEmongUI; const mine = ui.createMascotController(makeFakeCanvas(), { size: 150, stage: 1 }); const card = ui.createMascotController(makeFakeCanvas(), { size: 96, character: 'bot' });
    await env.ready();
    assert.equal(mine.mascot.character, 'cat'); assert.equal(card.mascot.character, 'bot'); assert.equal(label.textContent, '냥몽이 도와줄게');
    on['settings:changed']({ pet: { character: 'bear', name: '두부' } });
    assert.equal(mine.mascot.character, 'bear'); assert.equal(card.mascot.character, 'bot'); assert.equal(label.textContent, '두부가 도와줄게'); assert.equal(ui.petName(), '두부');
    card.destroy(); assert.equal(env.rafCount(), 1);
    env.document.hidden = true; env.listeners.forEach((fn) => fn()); assert.equal(env.rafCount(), 0);
    env.document.hidden = false; env.listeners.forEach((fn) => fn()); assert.equal(env.rafCount(), 1);
    motions.forEach((fn) => fn({ matches: true })); assert.equal(mine.isReducedMotion(), true); assert.equal(env.rafCount(), 0);
    mine.destroy();
  });
});

describe('손길 해석(pet-touch.js)', () => {
  function setup() {
    const log = []; const holds = []; const doll = { press: (on) => log.push(on ? 'press' : 'unpress'), tug: (n) => { if (n) log.push(`tug${n.toFixed(1)}`); }, nudge: () => log.push('nudge') };
    const drops = []; const touch = touchKit.createTouch({ mascot: doll, timers: { setTimeout: (fn) => holds.push(fn), clearTimeout: (id) => { holds[id - 1] = null; } },
      on: { tap: () => log.push('tap'), squish: () => log.push('squish'), relax: () => log.push('relax'), tug: () => log.push('boing'), lift: () => log.push('lift'), drop: (how) => { log.push('drop'); drops.push(how); } } });
    return { log, touch, drops, hold: () => holds.at(-1)?.(), at: (x, y, now, cy = 180) => ({ x, y, cy, now }) };
  }
  const said = (log) => log.filter((one) => !/press|nudge|tug/.test(one));

  it('짧게 누르면 대화, 꾹 누르면 말랑거리고 대화는 열리지 않는다', () => {
    const a = setup(); a.touch.down(a.at(100, 100, 0)); a.touch.up(90); assert.deepEqual(said(a.log), ['tap']);
    const b = setup(); b.touch.down(b.at(100, 100, 0)); b.hold(); b.touch.up(900); assert.deepEqual(said(b.log), ['squish', 'relax']);
  });

  it('몸을 끌면 바로 들리고, 머리 장식을 위로 당기면 늘어나다가 들린다', () => {
    const a = setup(); a.touch.down(a.at(100, 100, 0)); a.touch.move(a.at(106, 100, 16)); assert.equal(a.touch.mode(), 'drag');
    const b = setup(); b.touch.down(b.at(100, 100, 0, 60)); b.touch.move(b.at(100, 90, 16)); assert.equal(b.touch.mode(), 'tug'); assert.ok(b.log.some((one) => /^tug0/.test(one)));
    b.touch.up(40); assert.deepEqual(said(b.log), ['boing']);
    const c = setup(); c.touch.down(c.at(100, 100, 0, 60)); c.touch.move(c.at(100, 90, 16)); c.touch.move(c.at(100, 70, 32)); assert.equal(c.touch.mode(), 'drag');
  });

  it('흔들었는지, 던졌는지를 놓을 때 알려 주고, 멈췄다가 놓으면 던진 게 아니다', () => {
    const a = setup(); a.touch.down(a.at(0, 100, 0)); for (let i = 1; i <= 12; i += 1) a.touch.move(a.at(i % 2 ? 60 : 0, 100, i * 80)); a.touch.up(970);
    assert.equal(a.drops[0].shaken, true);
    const b = setup(); b.touch.down(b.at(0, 100, 0)); for (let i = 1; i <= 8; i += 1) b.touch.move(b.at(i * 40, 100, i * 16)); b.touch.up(130);
    assert.equal(b.drops[0].shaken, false); assert.ok(b.drops[0].vx > 1.5);
    const c = setup(); c.touch.down(c.at(0, 100, 0)); for (let i = 1; i <= 8; i += 1) c.touch.move(c.at(i * 40, 100, i * 16)); c.touch.up(600); assert.equal(c.drops[0].vx, 0);
    const d = setup(); d.touch.down(d.at(0, 100, 0)); d.touch.move(d.at(30, 100, 16)); d.touch.cancel(); assert.deepEqual(said(d.log), ['lift', 'drop']); assert.equal(d.touch.mode(), 'none');
  });

  it('장난을 거듭하면 삐졌다가 바로 풀리고, 혼자 놀기는 시간대에 맞는다', () => {
    const play = touchKit.createPlayful({ random: () => 0.1 });
    assert.deepEqual([0, 1000, 2000, 3000, 4000].map((t) => play(t)), ['poke', 'poke', 'poke', 'pout', 'heart']);
    assert.ok(touchKit.reactionsAt(new Date(2026, 11, 24, 8)).includes('coffee')); assert.ok(touchKit.reactionsAt(new Date(2026, 11, 24, 14)).includes('drowsy'));
    assert.deepEqual(touchKit.reactionsAt(new Date(2026, 11, 24, 16)), ['yawn', 'stretch', 'hum']);
    for (const hour of [8, 14, 20]) for (const name of touchKit.reactionsAt(new Date(2026, 11, 24, hour))) assert.ok(ACTS[name], name);
  });
});

describe('pet-life.js (쓰다듬기, 심심 반응, 집중 알약, 더블클릭, 클릭 영역)', () => {
  it('쓰다듬기는 머리 위에서 좌우 2번 이상 문질러야 동작하고 3초 쿨다운을 지킨다', () => {
    const det = petLife.createRubDetector({ cooldownMs: 3000 });
    // 한 방향으로만 스치면 발동하지 않는다.
    assert.equal(det.move({ x: 80, y: 90, now: 100 }), false);
    assert.equal(det.move({ x: 120, y: 90, now: 140 }), false);
    assert.equal(det.move({ x: 160, y: 90, now: 180 }), false);

    // 반전 1회(왼쪽으로) -> 아직 발동 안 함
    assert.equal(det.move({ x: 130, y: 90, now: 220 }), false);
    // 반전 2회(다시 오른쪽으로) -> 발동!
    assert.equal(det.move({ x: 160, y: 90, now: 260 }), true);

    // 3초 이내에 다시 문질러도 연달아 부르지 않는다.
    det.move({ x: 80, y: 90, now: 1000 });
    det.move({ x: 130, y: 90, now: 1040 });
    det.move({ x: 90, y: 90, now: 1080 });
    assert.equal(det.move({ x: 130, y: 90, now: 1120 }), false);

    // 3초가 지난 뒤에는 다시 발동한다.
    det.move({ x: 80, y: 90, now: 3300 });
    det.move({ x: 130, y: 90, now: 3340 });
    det.move({ x: 90, y: 90, now: 3380 });
    assert.equal(det.move({ x: 130, y: 90, now: 3420 }), true);

    // 발/배 영역(y=200)에서는 발동하지 않는다.
    det.move({ x: 80, y: 200, now: 7000 });
    det.move({ x: 130, y: 200, now: 7040 });
    det.move({ x: 90, y: 200, now: 7080 });
    assert.equal(det.move({ x: 130, y: 200, now: 7120 }), false);
  });

  it('심심 반응은 40~120초 사이에 재생하고 메인 상태가 오면 즉시 양보한다', () => {
    const queue = [];
    let seq = 1;
    const timers = {
      setTimeout: (fn, ms) => { const id = seq++; queue.push({ id, fn, ms, alive: true }); return id; },
      clearTimeout: (id) => { const item = queue.find((q) => q.id === id); if (item) item.alive = false; }
    };
    let eligible = true;
    const started = [];
    const ended = [];
    const reactor = petLife.createIdleReactor({
      minMs: 40000, maxMs: 120000, timers, random: () => 0.5,
      getDuration: () => 3200,
      canRun: () => eligible,
      onStart: (n) => started.push(n),
      onEnd: (n) => ended.push(n)
    });

    reactor.sync();
    assert.equal(queue.length, 1);
    assert.ok(queue[0].ms >= 40000 && queue[0].ms <= 120000);

    // 타이머 만료 -> 반응 시작
    queue[0].fn();
    assert.equal(started.length, 1);
    assert.ok(['yawn', 'stretch', 'hum'].includes(started[0]));
    assert.equal(reactor.isActive(), started[0]);

    // 메인에서 상태가 오면 즉시 양보한다(종료 콜백으로 메인 상태를 덮지 않는다).
    const yielded = reactor.yield();
    assert.equal(yielded, started[0]);
    assert.equal(reactor.isActive(), null);
    assert.equal(ended.length, 0);

    // 조건이 꺼지면(저전력/모션감소/말풍선 등) 예약하지 않는다.
    eligible = false;
    const before = queue.length;
    reactor.sync();
    assert.equal(queue.length, before);
  });

  it('집중 알약 시간은 1분 단위, 마지막 1분은 초 단위로 표시한다', () => {
    const now = 1_000_000;
    assert.equal(petLife.formatFocusRemaining(now + 25 * 60000, now).text, '25분');
    assert.equal(petLife.formatFocusRemaining(now + 65000, now).text, '2분');
    assert.equal(petLife.formatFocusRemaining(now + 60000, now).text, '60초');
    assert.equal(petLife.formatFocusRemaining(now + 12300, now).text, '13초');
    assert.equal(petLife.formatFocusRemaining(now, now).text, '');
  });

  it('클릭 핸들러는 quick.open이 없으면 즉시 열고, 있으면 190ms 안 더블클릭을 구분한다', () => {
    const queue = [];
    let seq = 1;
    const timers = {
      setTimeout: (fn, ms) => { const id = seq++; queue.push({ id, fn, ms, alive: true }); return id; },
      clearTimeout: (id) => { const item = queue.find((q) => q.id === id); if (item) item.alive = false; }
    };
    let singleCount = 0;
    let doubleCount = 0;
    let hasQuick = false;
    const click = petLife.createClickHandler({
      dblClickMs: 190, timers,
      hasDoubleAction: () => hasQuick,
      onSingle: () => { singleCount += 1; },
      onDouble: () => { doubleCount += 1; }
    });

    // quick.open 없음 -> 지연 없이 즉시 single
    click.handleTap({ x: 100, y: 100, now: 0 });
    assert.equal(singleCount, 1);
    assert.equal(queue.length, 0);

    // quick.open 있음 -> 100ms 뒤 두 번째 클릭이면 double만 실행
    hasQuick = true;
    click.handleTap({ x: 100, y: 100, now: 500 });
    click.handleTap({ x: 102, y: 101, now: 600 });
    assert.equal(doubleCount, 1);
    assert.equal(singleCount, 1);
    assert.equal(queue.every((q) => !q.alive), true);

    // 한 번만 클릭하고 190ms 지나면 single 실행
    click.handleTap({ x: 100, y: 100, now: 1000 });
    const active = queue.find((q) => q.alive);
    assert.equal(active.ms, 190);
    active.fn();
    assert.equal(singleCount, 2);
  });

  it('클릭 영역 계산은 몸통과 보이는 말풍선만 포함하고 집중 알약은 제외한다', () => {
    const withoutBubble = petLife.computeHitRegions({
      canvasRect: { left: 75, top: 178, width: 150, height: 150 },
      bubbleRect: null,
      winW: 300, winH: 340
    });
    assert.equal(withoutBubble.length, petLife.BODY_SLICES.length);

    const withBubble = petLife.computeHitRegions({
      canvasRect: { left: 75, top: 178, width: 150, height: 150 },
      bubbleRect: { left: 20, top: 90, width: 260, height: 70 },
      winW: 300, winH: 340
    });
    assert.equal(withBubble.length, petLife.BODY_SLICES.length + 1);
  });

  it('브라우저 전역 setTimeout을 strict this 검사 환경에서 호출해도 Illegal invocation이 나지 않는다', () => {
    let scheduled = 0;
    let cleared = 0;
    const { sandbox } = loadScripts(['app/renderer/pet/pet-life.js'], {
      setTimeout(fn, ms) {
        if (this !== undefined && this !== sandbox) throw new TypeError('Illegal invocation');
        scheduled += 1;
        return scheduled;
      },
      clearTimeout(id) {
        if (this !== undefined && this !== sandbox) throw new TypeError('Illegal invocation');
        if (id) cleared += 1;
      }
    });
    const click = sandbox.CEmongPetLife.createClickHandler({
      hasDoubleAction: () => true,
      onSingle: () => {},
      onDouble: () => {}
    });
    click.handleTap({ x: 10, y: 10, now: 100 });
    click.cancel();
    assert.equal(scheduled, 1);
    assert.equal(cleared, 1);
  });
});
