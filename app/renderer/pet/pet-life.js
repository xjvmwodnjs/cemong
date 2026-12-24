/* 바탕화면 CE몽의 상호작용 순수 로직: 쓰다듬기 판정, 심심 반응 예약, 집중 알약 시간, 클릭/더블클릭 구분 */
(function (root) {
  'use strict';

  const DEFAULT_REACTIONS = ['yawn', 'stretch', 'hum'];
  const DEFAULT_TIMERS = {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id)
  };

  // 버튼 없이 머리 위를 좌우로 2번 이상 문지르면 쓰다듬기로 인정한다.
  function createRubDetector(options) {
    const opts = options || {};
    const head = opts.headBox || { x1: 52, x2: 204, y1: 42, y2: 148 };
    const minStroke = opts.minStroke || 14;
    const neededReversals = opts.neededReversals || 2;
    const timeoutMs = opts.timeoutMs || 650;
    const cooldownMs = opts.cooldownMs || 3000;

    let lastX = null;
    let lastMoveAt = 0;
    let dir = 0;
    let stroke = 0;
    let reversals = 0;
    let lastTriggerAt = -Infinity;

    function reset() {
      lastX = null;
      lastMoveAt = 0;
      dir = 0;
      stroke = 0;
      reversals = 0;
    }

    function move({ x, y, now }) {
      const t = typeof now === 'number' ? now : Date.now();
      const inside = x >= head.x1 && x <= head.x2 && y >= head.y1 && y <= head.y2;
      if (!inside) { reset(); return false; }
      if (lastX === null || t - lastMoveAt > timeoutMs) {
        reset();
        lastX = x;
        lastMoveAt = t;
        return false;
      }

      const dx = x - lastX;
      lastX = x;
      lastMoveAt = t;
      if (Math.abs(dx) < 1) return false;

      const nextDir = dx > 0 ? 1 : -1;
      if (dir === 0) {
        // 첫 방향이 확정되기 전에는 누적 이동 거리만 쌓는다.
        stroke += dx;
        if (Math.abs(stroke) >= minStroke) {
          dir = stroke > 0 ? 1 : -1;
          stroke = 0;
        }
      } else if (nextDir === dir) {
        stroke = 0;
      } else {
        stroke += Math.abs(dx);
        if (stroke >= minStroke) {
          dir = nextDir;
          stroke = 0;
          reversals += 1;
          if (reversals >= neededReversals) {
            reset();
            if (t - lastTriggerAt >= cooldownMs) {
              lastTriggerAt = t;
              return true;
            }
          }
        }
      }
      return false;
    }

    return { move, reset, getLastTriggerAt: () => lastTriggerAt };
  }

  // 가만히 있을 때 40~120초마다 하품·기지개·콧노래 같은 반응 하나를 스스로 재생한다.
  function createIdleReactor(options) {
    const opts = options || {};
    // reactions는 목록이거나, 지금 어울리는 목록을 돌려주는 함수다.
    const listNow = () => { const list = typeof opts.reactions === 'function' ? opts.reactions() : opts.reactions; return Array.isArray(list) && list.length ? list : DEFAULT_REACTIONS; };
    const minMs = typeof opts.minMs === 'number' ? opts.minMs : 40000;
    const maxMs = typeof opts.maxMs === 'number' ? opts.maxMs : 120000;
    const timers = opts.timers || DEFAULT_TIMERS;
    const random = typeof opts.random === 'function' ? opts.random : Math.random;
    const getDuration = typeof opts.getDuration === 'function' ? opts.getDuration : () => 3400;
    const canRun = typeof opts.canRun === 'function' ? opts.canRun : () => true;
    const onStart = typeof opts.onStart === 'function' ? opts.onStart : () => {};
    const onEnd = typeof opts.onEnd === 'function' ? opts.onEnd : () => {};

    let waitTimer = null;
    let playTimer = null;
    let active = null;
    let lastPicked = '';
    let destroyed = false;

    function clearWait() {
      if (waitTimer) { timers.clearTimeout(waitTimer); waitTimer = null; }
    }

    function clearPlay() {
      if (playTimer) { timers.clearTimeout(playTimer); playTimer = null; }
    }

    function pickNext() {
      const list = listNow();
      const pool = list.length > 1 ? list.filter((item) => item !== lastPicked) : list;
      const idx = Math.floor(random() * pool.length) % pool.length;
      lastPicked = pool[Math.max(0, idx)];
      return lastPicked;
    }

    function schedule() {
      if (destroyed || waitTimer || active || !canRun()) return;
      const delay = Math.round(minMs + random() * Math.max(0, maxMs - minMs));
      waitTimer = timers.setTimeout(() => {
        waitTimer = null;
        if (destroyed || !canRun()) return;
        const name = pickNext();
        active = name;
        onStart(name);
        const dur = Math.max(500, Number(getDuration(name)) || 3400);
        playTimer = timers.setTimeout(() => {
          playTimer = null;
          if (!active) return;
          const finished = active;
          active = null;
          onEnd(finished);
          schedule();
        }, dur);
      }, delay);
    }

    // 조건이 바뀌면 즉시 취소하거나 다시 예약한다.
    function sync() {
      if (destroyed) return;
      if (!canRun()) {
        clearWait();
        if (active) {
          clearPlay();
          const prev = active;
          active = null;
          onEnd(prev);
        }
        return;
      }
      schedule();
    }

    // 메인에서 상태가 오면 스스로 재생하던 반응을 즉시 양보한다.
    function yieldNow() {
      clearWait();
      clearPlay();
      const was = active;
      active = null;
      return was;
    }

    function destroy() {
      destroyed = true;
      clearWait();
      clearPlay();
      active = null;
    }

    return { sync, yield: yieldNow, isActive: () => active, destroy };
  }

  // 집중 남은 시간을 1분 단위(마지막 1분은 초)와 다음 갱신 시각으로 계산한다.
  function formatFocusRemaining(endsAt, nowMs) {
    const end = typeof endsAt === 'number' ? endsAt : Date.parse(endsAt);
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (!Number.isFinite(end)) return { remainMs: 0, text: '', nextTickMs: 0 };
    const remainMs = Math.max(0, end - now);
    if (remainMs <= 0) return { remainMs: 0, text: '', nextTickMs: 0 };
    if (remainMs <= 60000) {
      const sec = Math.max(1, Math.ceil(remainMs / 1000));
      const into = remainMs % 1000;
      const nextTickMs = Math.max(120, (into === 0 ? 1000 : into) + 20);
      return { remainMs, text: sec + '초', nextTickMs };
    }
    const mins = Math.ceil(remainMs / 60000);
    const remAboveOneMin = (remainMs - 60000) % 60000;
    const nextTickMs = Math.max(250, (remAboveOneMin === 0 ? 60000 : remAboveOneMin) + 30);
    return { remainMs, text: mins + '분', nextTickMs };
  }

  // quick.open이 없을 때는 0ms로 즉시 열고, 있을 때만 짧은 간격(190ms)으로 더블클릭을 구분한다.
  function createClickHandler(options) {
    const opts = options || {};
    const dblClickMs = typeof opts.dblClickMs === 'number' ? opts.dblClickMs : 190;
    const maxDistPx = typeof opts.maxDistPx === 'number' ? opts.maxDistPx : 14;
    const hasDoubleAction = typeof opts.hasDoubleAction === 'function' ? opts.hasDoubleAction : () => false;
    const onSingle = typeof opts.onSingle === 'function' ? opts.onSingle : () => {};
    const onDouble = typeof opts.onDouble === 'function' ? opts.onDouble : () => {};
    const timers = opts.timers || DEFAULT_TIMERS;

    let timer = null;
    let pending = null;

    function cancel() {
      if (timer) { timers.clearTimeout(timer); timer = null; }
      pending = null;
    }

    function handleTap({ x, y, now }) {
      if (!hasDoubleAction()) {
        cancel();
        onSingle();
        return 'single';
      }
      const t = typeof now === 'number' ? now : Date.now();
      if (pending && t - pending.at <= dblClickMs && Math.hypot(x - pending.x, y - pending.y) <= maxDistPx) {
        cancel();
        onDouble();
        return 'double';
      }
      cancel();
      pending = { x, y, at: t };
      timer = timers.setTimeout(() => {
        timer = null;
        pending = null;
        onSingle();
      }, dblClickMs);
      return 'pending';
    }

    return { handleTap, cancel };
  }

  // 256x256 캐릭터 좌표에서 새싹과 몸통에 맞춘 사각형들. 이 밖의 클릭은 아래 창으로 지나간다.
  const BODY_SLICES = [
    [88, 168, 46, 74],
    [64, 192, 74, 98],
    [56, 202, 98, 150],
    [44, 214, 150, 198],
    [64, 194, 198, 228]
  ];

  // 몸통 사각형과 보이는 말풍선 영역만 클릭 영역으로 계산한다. 집중 알약은 클릭 통과 대상이라 제외한다.
  function computeHitRegions({ canvasRect, bubbleRect, winW, winH }) {
    const regions = [];
    const maxW = Math.max(1, winW);
    const maxH = Math.max(1, winH);
    if (canvasRect && canvasRect.width > 0 && canvasRect.height > 0) {
      const sx = canvasRect.width / 256;
      const sy = canvasRect.height / 256;
      for (const [x1, x2, y1, y2] of BODY_SLICES) {
        const rx = Math.max(0, Math.floor(canvasRect.left + x1 * sx));
        const ry = Math.max(0, Math.floor(canvasRect.top + y1 * sy));
        const rw = Math.min(maxW - rx, Math.ceil((x2 - x1) * sx));
        const rh = Math.min(maxH - ry, Math.ceil((y2 - y1) * sy));
        if (rw > 0 && rh > 0) regions.push({ x: rx, y: ry, w: rw, h: rh });
      }
    }
    if (bubbleRect && bubbleRect.width > 0 && bubbleRect.height > 0) {
      const bx = Math.max(0, Math.floor(bubbleRect.left - 2));
      const by = Math.max(0, Math.floor(bubbleRect.top - 2));
      const bw = Math.min(maxW - bx, Math.ceil(bubbleRect.width + 4));
      const bh = Math.min(maxH - by, Math.ceil(bubbleRect.height + 4));
      if (bw > 0 && bh > 0) regions.push({ x: bx, y: by, w: bw, h: bh });
    }
    return regions;
  }

  const exported = {
    BODY_SLICES,
    createRubDetector,
    createIdleReactor,
    formatFocusRemaining,
    createClickHandler,
    computeHitRegions
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  root.CEmongPetLife = exported;
})(typeof window !== 'undefined' ? window : globalThis);
