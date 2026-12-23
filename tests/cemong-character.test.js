'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const petLife = require('../app/renderer/pet/pet-life.js');

// Node에서 Electron 없이 Canvas 2D 호출을 안전하게 검증하기 위한 가짜 컨텍스트.
function makeFakeCanvas(width = 256, height = 256) {
  const calls = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '', globalAlpha: 1,
    save() { calls.push('save'); },
    restore() { calls.push('restore'); },
    clearRect() { calls.push('clearRect'); },
    translate() {}, scale() {}, rotate() {},
    beginPath() {}, closePath() {}, clip() {},
    moveTo() {}, lineTo() {}, quadraticCurveTo() {}, bezierCurveTo() {},
    arc() {}, ellipse() {}, rect() {}, roundRect() {},
    fill() { calls.push('fill'); },
    stroke() { calls.push('stroke'); }
  };
  return {
    width, height, style: {}, calls,
    getContext: () => ctx
  };
}

// 지정한 스크립트 목록을 격리된 브라우저 유사 전역에서 실행한다.
function loadScripts(files, extraGlobal = {}) {
  let nowMs = 1000;
  let rafSeq = 1;
  const rafMap = new Map();
  const sandbox = {
    Math, Date, Number, Boolean, String, Array, Object, Set, Map, Error, JSON, Promise, Infinity,
    performance: { now: () => nowMs },
    requestAnimationFrame: (fn) => { const id = rafSeq++; rafMap.set(id, fn); return id; },
    cancelAnimationFrame: (id) => { rafMap.delete(id); },
    setTimeout, clearTimeout,
    ...extraGlobal
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of files) {
    const code = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return {
    sandbox,
    setNow: (ms) => { nowMs = ms; },
    rafCount: () => rafMap.size,
    flushRaf: (ms) => {
      if (typeof ms === 'number') nowMs = ms;
      const entries = Array.from(rafMap.entries());
      rafMap.clear();
      for (const [, fn] of entries) fn(nowMs);
    }
  };
}

describe('CEmong 캐릭터(cemong.js + cemong-extras.js)', () => {
  it('기존 12개 상태와 새 6개 상태, 5단계 라벨을 모두 제공한다', () => {
    const { sandbox } = loadScripts(['app/assets/cemong/cemong-extras.js', 'app/assets/cemong/cemong.js']);
    const { states, stageLabels } = sandbox.CEmong;
    const expected = [
      'idle', 'greet', 'listen', 'think', 'work', 'guide', 'success', 'error', 'sleep', 'hungry', 'munch', 'held',
      'pat', 'cheer', 'focus', 'yawn', 'stretch', 'hum'
    ];
    for (const name of expected) {
      assert.ok(states[name], `상태 누락: ${name}`);
      assert.ok(states[name].duration > 0);
    }
    assert.equal(states.pat.duration, 2600);
    assert.equal(states.cheer.duration, 3000);
    assert.deepEqual(Array.from(stageLabels), ['새싹', '튼튼 새싹', '꽃봉오리', '꽃', '활짝 핀 꽃']);
  });

  it('모든 상태 x 5단계(0~4)가 extras 유무와 무관하게 오류 없이 그려진다', () => {
    for (const scripts of [
      ['app/assets/cemong/cemong-extras.js', 'app/assets/cemong/cemong.js'],
      ['app/assets/cemong/cemong.js']
    ]) {
      const { sandbox } = loadScripts(scripts);
      const { states, draw } = sandbox.CEmong;
      const canvas = makeFakeCanvas(256, 256);
      for (const name of Object.keys(states)) {
        for (let stage = 0; stage <= 4; stage += 1) {
          const p = draw(canvas, name, states[name].duration * 0.3, { stage, shadow: true });
          assert.ok(Number.isFinite(p.sx) && Number.isFinite(p.sy) && Number.isFinite(p.y));
        }
      }
      assert.ok(canvas.calls.includes('fill'));
      assert.ok(canvas.calls.includes('stroke'));
    }
  });

  it('focus 상태는 일할 때 거슬리지 않게 움직임 폭이 아주 작다', () => {
    const { sandbox } = loadScripts(['app/assets/cemong/cemong.js']);
    const { pose } = sandbox.CEmong;
    let maxDy = 0;
    let maxRot = 0;
    for (let i = 0; i <= 20; i += 1) {
      const p = i / 20;
      const o = pose('focus', p, p * Math.PI * 2);
      maxDy = Math.max(maxDy, Math.abs(o.y));
      maxRot = Math.max(maxRot, Math.abs(o.rot));
    }
    assert.equal(maxDy, 0);
    assert.ok(maxRot <= 0.02);
  });

  it('blendPose가 상태 전환 시 숫자 자세 값을 부드럽게 보간한다', () => {
    const { sandbox } = loadScripts(['app/assets/cemong/cemong.js']);
    const { pose, blendPose } = sandbox.CEmong;
    const a = pose('idle', 0, 0);
    const b = pose('stretch', 0.48, 0.48 * Math.PI * 2);
    const mid = blendPose(a, b, 0.5);
    assert.ok(mid.sy > Math.min(a.sy, b.sy) && mid.sy < Math.max(a.sy, b.sy));
    assert.ok(mid.armL[1] > Math.min(a.armL[1], b.armL[1]) && mid.armL[1] < Math.max(a.armL[1], b.armL[1]));
    const end = blendPose(a, b, 1);
    assert.equal(end.sy, b.sy);
    assert.equal(end.eyes, b.eyes);
  });

  it('Mascot는 setStage(0~4)를 범위 제한하고, paused 시 RAF를 완전히 멈춘다', () => {
    const { sandbox, rafCount, flushRaf } = loadScripts(['app/assets/cemong/cemong-extras.js', 'app/assets/cemong/cemong.js']);
    const canvas = makeFakeCanvas(150, 150);
    const m = new sandbox.CEmong.Mascot(canvas, { state: 'idle', stage: 2 });
    assert.equal(m.stage, 2);
    assert.equal(rafCount(), 1);

    m.setStage(99); assert.equal(m.stage, 4);
    m.setStage(-3); assert.equal(m.stage, 0);
    m.setStage(3.9); assert.equal(m.stage, 3);

    // 한 프레임 그려 lastPose를 채운 뒤 상태 전환하면 180ms 보간이 시작된다.
    flushRaf(1040);
    m.setState('pat');
    assert.ok(m.prevPose !== null);
    flushRaf(1100); // 60ms 경과 -> 보간 진행 중
    assert.ok(m.prevPose !== null);
    flushRaf(1260); // 220ms 경과 -> 보간 완료
    assert.equal(m.prevPose, null);

    // paused=true면 대기 중인 RAF가 즉시 해제되고 더 이상 예약되지 않는다.
    m.setPaused(true);
    assert.equal(rafCount(), 0);
    m.setPaused(false);
    assert.equal(rafCount(), 1);
    m.destroy();
    assert.equal(rafCount(), 0);
  });
});

describe('createMascotController (ui.js)', () => {
  it('setStage와 문서 숨김/모션감소 정지를 지원한다', () => {
    let hidden = false;
    let reduced = false;
    const docListeners = new Map();
    const mqListeners = [];
    const doc = {
      get hidden() { return hidden; },
      addEventListener: (k, fn) => docListeners.set(k, fn),
      removeEventListener: (k) => docListeners.delete(k)
    };
    const matchMedia = () => ({
      get matches() { return reduced; },
      addEventListener: (_k, fn) => mqListeners.push(fn),
      removeEventListener: () => {}
    });
    const { sandbox, rafCount } = loadScripts(
      ['app/assets/cemong/cemong-extras.js', 'app/assets/cemong/cemong.js', 'app/renderer/shared/ui.js'],
      { document: doc, matchMedia, devicePixelRatio: 2 }
    );
    const canvas = makeFakeCanvas(150, 150);
    const ctrl = sandbox.CEmongUI.createMascotController(canvas, { state: 'idle', size: 150, stage: 1 });
    assert.equal(ctrl.getStage(), 1);
    assert.equal(rafCount(), 1);

    ctrl.setStage(4);
    assert.equal(ctrl.getStage(), 4);
    assert.equal(ctrl.mascot.stage, 4);

    // 창이 숨겨지면 RAF가 완전히 멈춘다.
    hidden = true;
    docListeners.get('visibilitychange')();
    assert.equal(rafCount(), 0);

    // 다시 보이면 재개된다.
    hidden = false;
    docListeners.get('visibilitychange')();
    assert.equal(rafCount(), 1);

    // 모션 감소가 켜지면 정지 프레임만 남기고 RAF를 멈춘다.
    reduced = true;
    mqListeners[0]({ matches: true });
    assert.equal(ctrl.isReducedMotion(), true);
    assert.equal(rafCount(), 0);
    ctrl.destroy();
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
