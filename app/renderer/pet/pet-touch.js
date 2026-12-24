/* 손길 해석기. 마우스로 하는 일을 캐릭터의 반응으로 바꾼다. 화면 요소를 만지지 않는 순수 로직이라 그대로 시험할 수 있다.
   짧게 누름 → 대화 열기 | 꾹 누름 → 말랑 | 머리 장식을 위로 당김 → 늘어나다가 들림 | 끌기 → 대롱대롱 | 흔들기 → 어질어질 | 던지기 → 미끄러지다 착지 */
(function (root) {
  'use strict';
  const HOLD_MS = 360; const DRAG_PX = 4; const TUG_PX = 26; const HEAD_Y = 118;
  const TIMERS = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) };

  // 짧은 시간에 좌우로 여러 번 방향을 바꾸면 흔든 것으로 본다.
  function createShakeDetector({ turns = 5, windowMs = 1300, stroke = 34 } = {}) {
    let marks = []; let dir = 0; let edge = null; let last = null;
    return {
      reset() { marks = []; dir = 0; edge = null; last = null; },
      move(x, now) {
        if (last === null) { last = x; edge = x; return false; }
        const next = Math.sign(x - last); last = x;
        if (next && next !== dir) { if (dir && Math.abs(x - edge) >= stroke) marks.push(now); if (dir) edge = x; dir = next; }
        marks = marks.filter((at) => now - at <= windowMs);
        return marks.length >= turns;
      }
    };
  }

  /* mascot: press/tug/nudge를 가진 인형. on: { tap, squish, relax, tug, lift, drop }
     down·move의 점: { x, y: 화면 좌표, cy: 캔버스 속 높이(256칸), now } */
  function createTouch({ mascot, on, timers = TIMERS }) {
    let mode = 'none'; let start = null; let last = null; let hold = null; let speed = { x: 0, y: 0 }; let shaken = false;
    const shake = createShakeDetector();
    const clearHold = () => { if (hold !== null) timers.clearTimeout(hold); hold = null; };
    function release() { clearHold(); mascot.press(false); mascot.tug(0); const was = mode; mode = 'none'; return was; }
    function lift() { release(); mode = 'drag'; shaken = false; speed = { x: 0, y: 0 }; shake.reset(); on.lift(); }

    return {
      mode: () => mode,
      down(p) {
        release(); mode = 'press'; start = last = p; mascot.press(true);
        hold = timers.setTimeout(() => { hold = null; if (mode === 'press') { mode = 'squish'; on.squish(); } }, HOLD_MS);
      },
      move(p) {
        if (mode === 'none') return false;
        const far = Math.hypot(p.x - start.x, p.y - start.y); const up = start.y - p.y;
        if (mode === 'drag') {
          const dt = Math.max(1, p.now - last.now); const dx = p.x - last.x; const dy = p.y - last.y;
          speed = { x: speed.x * 0.6 + (dx / dt) * 0.4, y: speed.y * 0.6 + (dy / dt) * 0.4 };
          mascot.nudge(dx * 0.35, dy * 0.35); if (shake.move(p.x, p.now)) shaken = true;
        } else if (start.cy <= HEAD_Y && up > 2 && up >= Math.abs(p.x - start.x)) {
          if (mode !== 'tug') { clearHold(); mascot.press(false); mode = 'tug'; }
          if (up >= TUG_PX) lift(); else mascot.tug(up / TUG_PX);
        } else if (far >= DRAG_PX + (mode === 'press' ? 0 : 4)) lift();
        last = p; return true;
      },
      up(now) {
        const was = release();
        if (was === 'press') on.tap();
        else if (was === 'squish') on.relax();
        else if (was === 'tug') on.tug();
        else if (was === 'drag') { const idle = now - last.now > 90; on.drop({ shaken, vx: idle ? 0 : speed.x, vy: idle ? 0 : speed.y }); }
        return was;
      },
      cancel() { if (release() === 'drag') on.drop({ shaken: false, vx: 0, vy: 0 }); }
    };
  }

  // 꾹 눌렀다 놓을 때의 반응. 잇따라 장난치면 삐졌다가 금방 풀린다.
  function createPlayful({ random = Math.random, restMs = 9000 } = {}) {
    let count = 0; let at = -Infinity;
    return function next(now) {
      count = now - at > restMs ? 1 : count + 1; at = now;
      if (count === 4) return 'pout';
      if (count >= 5) { count = 0; return 'heart'; }
      return random() < 0.7 ? 'poke' : 'shy';
    };
  }

  // 시간대에 어울리는 혼자 놀기.
  function reactionsAt(date) {
    const hour = date.getHours() + date.getMinutes() / 60; const list = ['yawn', 'stretch', 'hum'];
    if (hour >= 7 && hour < 11) list.push('coffee'); if ((hour >= 13 && hour < 15) || hour >= 18) list.push('drowsy');
    return list;
  }
  root.CEmongPetTouch = { createTouch, createShakeDetector, createPlayful, reactionsAt, HOLD_MS, TUG_PX };
  if (typeof module === 'object' && module.exports) module.exports = root.CEmongPetTouch;
})(typeof window !== 'undefined' ? window : globalThis);
