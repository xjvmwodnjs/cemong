/* 바탕화면 CE몽 컨트롤러: 상태 전환, 말풍선, 집중 알약, 쓰다듬기, 심심 반응, 드래그·클릭, 자료 먹이기 */
(function () {
  'use strict';

  const ui = window.CEmongUI;
  const life = window.CEmongPetLife;
  const touchKit = window.CEmongPetTouch;
  const api = window.cemong;

  const stageEl = document.getElementById('petStage');
  const bubbleBox = document.getElementById('bubbleBox');
  const bubbleText = document.getElementById('bubbleText');
  const bubbleActions = document.getElementById('bubbleActions');
  const focusPill = document.getElementById('focusPill');
  const focusLabel = document.getElementById('focusLabel');
  const focusTime = document.getElementById('focusTime');
  const petWrap = document.getElementById('petWrap');
  const petCanvas = document.getElementById('petCanvas');

  const PAT_DURATION_MS = 2600;
  const HELLO_AFTER_MS = 8 * 60000; // 한참 만에 다가오면 먼저 손을 흔든다
  const PAT_LINES = ['헤헤, 기분 좋다!', '고마워, 힘난다!', '기분 좋아졌어!'];

  let mainState = 'idle';
  let reactionsEnabled = true;
  let careEnabled = true;
  let careStage = 0;
  let localTimer = null; // 손길에 바로 보이는 반응(쓰다듬기·간지럼). 끝나면 메인이 정한 상태로 돌아간다
  let localName = '';
  let patLineIdx = 0;
  let patCount = 0;
  let lastPatAt = -Infinity;
  let lastNearAt = Date.now();

  let currentBubble = null;
  let bubbleTimer = null;
  let bubbleRemainMs = 0;
  let bubbleDeadline = 0;
  let bubbleHovered = false;
  let bubbleFocused = false;
  let isDropHover = false;
  let dragDepth = 0;
  let lastHitJson = '';
  let hitScheduled = false;

  let focusState = null;
  let focusTimer = null;
  let draggingWindow = false;
  let idleReactor = null;

  const mascotCtrl = ui.createMascotController(petCanvas, {
    state: 'idle', shadow: true, size: 150, lowPower: false,
    onPlaybackChange: () => { if (idleReactor) idleReactor.sync(); syncFocusPill(); }
  });

  // 가만히 있을 때만 심심 반응(하품·기지개·콧노래)을 스스로 재생한다.
  idleReactor = life.createIdleReactor({
    minMs: 40000, maxMs: 120000, reactions: () => touchKit.reactionsAt(new Date()),
    getDuration: (name) => (window.CEmong && window.CEmong.states[name] ? window.CEmong.states[name].duration : 3400),
    canRun: () => (
      mainState === 'idle' && reactionsEnabled && !mascotCtrl.isLowPower() && !mascotCtrl.isReducedMotion() &&
      !document.hidden && !isDropHover && !draggingWindow && !localTimer && bubbleBox.classList.contains('hidden')
    ),
    onStart: (name) => mascotCtrl.setState(name),
    onEnd: () => { if (!isDropHover && !localTimer) mascotCtrl.setState(mainState); }
  });

  // 누르면 대화창이 열리고, 한 번 더 누르면 접힌다.
  function toggleChat() { if (api && api.pet && api.pet.chat) api.pet.chat(); }

  const hoverPath = life.createRubDetector({ cooldownMs: 3000 });
  const clickHandler = life.createClickHandler({
    dblClickMs: 190,
    hasDoubleAction: () => Boolean(api && api.quick && typeof api.quick.open === 'function'),
    onSingle: () => toggleChat(),
    onDouble: () => { if (api && api.quick && api.quick.open) api.quick.open(); }
  });

  function syncStage() { mascotCtrl.setStage(careEnabled ? careStage : 0); }
  function clearFocusTimer() { if (focusTimer) { clearTimeout(focusTimer); focusTimer = null; } }
  function clearBubbleTimer() { if (bubbleTimer) { clearTimeout(bubbleTimer); bubbleTimer = null; } }
  function clearLocal() { if (localTimer) clearTimeout(localTimer); localTimer = null; localName = ''; mascotCtrl.mascot.petAt(null); }

  // 메인 상태 위에 잠깐 보여주는 반응.
  function play(name, ms) {
    idleReactor.yield(); clearLocal(); localName = name; mascotCtrl.setState(name);
    localTimer = setTimeout(() => { clearLocal(); if (!isDropHover) mascotCtrl.setState(mainState); idleReactor.sync(); }, ms || window.CEmong.states[name].duration);
  }

  // care 응답이나 care:changed payload에서 단계를 안전하게 꺼낸다.
  function applyCare(payload) {
    const item = payload && payload.item ? payload.item : payload;
    if (!item || typeof item.stage !== 'number') return;
    careStage = item.stage;
    syncStage();
  }

  // 집중 상태면 말풍선이 비어 있을 때만 작은 알약에 남은 시간을 표시한다.
  function syncFocusPill() {
    clearFocusTimer();
    const bubbleVisible = !bubbleBox.classList.contains('hidden');
    if (!focusState || !focusState.active || !focusState.endsAt || bubbleVisible) {
      focusPill.classList.add('hidden');
      return;
    }
    const info = life.formatFocusRemaining(focusState.endsAt, Date.now());
    if (info.remainMs <= 0) { focusPill.classList.add('hidden'); return; }
    const label = focusState.label ? String(focusState.label).trim() : '';
    focusLabel.textContent = label;
    focusLabel.classList.toggle('hidden', !label);
    focusTime.textContent = info.text;
    focusPill.classList.remove('hidden');
    if (!document.hidden && info.nextTickMs > 0) focusTimer = setTimeout(syncFocusPill, info.nextTickMs);
  }

  function applyFocus(payload) {
    const item = payload && payload.item ? payload.item : payload;
    focusState = item && item.active ? item : null;
    syncFocusPill();
  }

  // ttlMs 뒤 말풍선을 숨기되, 마우스 올림·포커스 중이면 유지한다.
  function scheduleBubbleHide(ms) {
    clearBubbleTimer();
    if (!ms || ms <= 0 || isDropHover) return;
    bubbleRemainMs = ms;
    if (bubbleHovered || bubbleFocused) return;
    bubbleDeadline = Date.now() + ms;
    bubbleTimer = setTimeout(() => {
      bubbleTimer = null; bubbleRemainMs = 0;
      if (!isDropHover && !bubbleHovered && !bubbleFocused) hideBubble();
    }, ms);
  }

  function hideBubble() {
    clearBubbleTimer();
    currentBubble = null;
    bubbleBox.classList.add('hidden');
    bubbleBox.classList.remove('is-drop', 'is-error', 'is-pop');
    ui.clear(bubbleActions);
    bubbleActions.classList.add('hidden');
    syncFocusPill();
    scheduleHitRegions();
    idleReactor.sync();
  }

  // 커서를 바라본다. 한참 만에 다가오면 먼저 손을 흔든다.
  function look(point) {
    mascotCtrl.mascot.setLook(point);
    if (!point) return;
    const away = Date.now() - lastNearAt; lastNearAt = Date.now();
    if (away > HELLO_AFTER_MS && mainState === 'idle' && reactionsEnabled && !localTimer && !draggingWindow && !isDropHover) play('greet', 1300);
  }

  // 말풍선 텍스트와 최대 2개 동작 버튼을 그린다.
  function renderBubble(bubble, mode) {
    clearBubbleTimer();
    if (!bubble || !bubble.text) { hideBubble(); return; }
    const wasHidden = bubbleBox.classList.contains('hidden');
    const nextText = String(bubble.text);
    const changed = wasHidden || bubbleText.textContent !== nextText;

    bubbleBox.classList.remove('hidden', 'is-drop', 'is-error');
    if (mode === 'drop') bubbleBox.classList.add('is-drop');
    if (mode === 'error') bubbleBox.classList.add('is-error');
    bubbleText.textContent = nextText;

    if (changed) {
      bubbleBox.classList.remove('is-pop');
      void bubbleBox.offsetWidth;
      bubbleBox.classList.add('is-pop');
    }

    ui.clear(bubbleActions);
    const actions = Array.isArray(bubble.actions) ? bubble.actions.slice(0, 2) : [];
    if (actions.length > 0 && mode !== 'drop') {
      bubbleActions.classList.remove('hidden');
      for (const act of actions) {
        bubbleActions.appendChild(ui.el('button', {
          type: 'button', className: 'pet-bubble-btn', text: act.label || '확인',
          onClick: async (e) => {
            e.stopPropagation();
            if (api && api.pet && api.pet.bubbleAction) await api.pet.bubbleAction(act.id);
            hideBubble();
          }
        }));
      }
    } else {
      bubbleActions.classList.add('hidden');
    }

    syncFocusPill();
    scheduleHitRegions();
    idleReactor.sync();
    if (mode !== 'drop' && bubble.ttlMs) scheduleBubbleHide(Number(bubble.ttlMs));
  }

  // 몸통과 보이는 말풍선만 클릭 영역으로 보낸다. 집중 알약은 클릭 통과 대상이라 제외한다.
  function updateHitRegions() {
    hitScheduled = false;
    if (!api || !api.pet || !api.pet.setHitRegions) return;
    const regions = life.computeHitRegions({
      canvasRect: petCanvas.getBoundingClientRect(),
      bubbleRect: bubbleBox.classList.contains('hidden') ? null : bubbleBox.getBoundingClientRect(),
      winW: window.innerWidth, winH: window.innerHeight
    });
    const serialized = JSON.stringify(regions);
    if (serialized === lastHitJson) return;
    lastHitJson = serialized;
    api.pet.setHitRegions(regions);
  }

  function scheduleHitRegions() {
    if (hitScheduled) return;
    hitScheduled = true;
    requestAnimationFrame(updateHitRegions);
  }

  function applySettings(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (cfg.pet && typeof cfg.pet.reactions === 'boolean') reactionsEnabled = cfg.pet.reactions;
    if (cfg.care && typeof cfg.care.enabled === 'boolean') careEnabled = cfg.care.enabled;
    syncStage();
    idleReactor.sync();
  }

  function applyLayout(layout) {
    if (!layout) return;
    const isDown = layout.vertical === 'down';
    stageEl.classList.toggle('is-down', isDown);
    stageEl.classList.toggle('is-up', !isDown);
    const nextSize = typeof layout.size === 'number' ? Math.max(80, Math.min(240, Math.round(layout.size))) : mascotCtrl.getSize();
    mascotCtrl.updateLayout({ size: nextSize, lowPower: typeof layout.lowPower === 'boolean' ? layout.lowPower : undefined });
    idleReactor.sync();
    scheduleHitRegions();
  }

  // 머리 쓰다듬기: 표정을 바로 보여주고, care.pat이 있으면 함께 기록한다. 거듭 쓰다듬으면 하트를 안는다.
  function triggerPat() {
    const now = Date.now();
    patCount = now - lastPatAt < 20000 ? patCount + 1 : 1; lastPatAt = now;
    if (patCount % 4 === 0) play('heart'); else play('pat', PAT_DURATION_MS);

    if (!api || !api.care || typeof api.care.pat !== 'function') return;
    if (reactionsEnabled && !currentBubble && !isDropHover && bubbleBox.classList.contains('hidden')) {
      const text = PAT_LINES[patLineIdx % PAT_LINES.length];
      patLineIdx += 1;
      renderBubble({ text, actions: [], ttlMs: 2400 });
    }
    Promise.resolve(api.care.pat()).then((res) => { if (res && res.ok && res.item) applyCare(res.item); }).catch(() => {});
  }

  // 메인에서 상태가 오면 혼자 하던 심심 반응은 즉시 양보한다.
  function applyState(payload) {
    if (!payload) return;
    if (payload.state && payload.state !== mainState) idleReactor.yield();
    if (payload.state) {
      // 같은 상태를 다시 알려 온 것뿐이면 하던 반응을 끊지 않는다.
      if (payload.state !== mainState && payload.state !== 'pat') clearLocal();
      mainState = payload.state;
      if (!isDropHover && !localTimer) mascotCtrl.setState(payload.state);
    }
    if (Object.prototype.hasOwnProperty.call(payload, 'bubble')) {
      currentBubble = payload.bubble;
      if (!isDropHover) renderBubble(currentBubble);
    }
    idleReactor.sync();
  }

  const playful = touchKit.createPlayful();
  const touch = touchKit.createTouch({
    mascot: mascotCtrl.mascot,
    on: {
      tap: () => clickHandler.handleTap({ x: lastPoint.x, y: lastPoint.y, now: Date.now() }),
      squish: () => { clickHandler.cancel(); play('squish', 60000); },
      relax: () => play(playful(Date.now())),
      tug: () => play('poke'),
      lift: () => {
        clickHandler.cancel(); clearLocal(); draggingWindow = true; idleReactor.yield(); hoverPath.reset();
        petWrap.classList.add('is-dragging'); mascotCtrl.setState('held');
        if (api && api.pet && api.pet.dragStart) api.pet.dragStart();
      },
      drop: (how) => {
        draggingWindow = false; petWrap.classList.remove('is-dragging');
        if (api && api.pet && api.pet.dragEnd) api.pet.dragEnd(how); else play(how.shaken ? 'dizzy' : 'land');
        idleReactor.sync();
      }
    }
  });
  let lastPoint = { x: 0, y: 0 };
  function pointOf(e) {
    const rect = petCanvas.getBoundingClientRect(); const k = 256 / Math.max(1, rect.height);
    lastPoint = { x: e.screenX, y: e.screenY, cx: (e.clientX - rect.left) * k, cy: (e.clientY - rect.top) * k, now: Date.now() };
    return lastPoint;
  }

  function holdBubble() { if (bubbleTimer) { bubbleRemainMs = Math.max(1200, bubbleDeadline - Date.now()); clearBubbleTimer(); } }
  function releaseBubble() { if (!bubbleHovered && !bubbleFocused && bubbleRemainMs > 0 && !isDropHover) scheduleBubbleHide(bubbleRemainMs); }

  function enterDropHover() {
    if (isDropHover) return;
    isDropHover = true; idleReactor.yield(); clearLocal();
    petWrap.classList.add('is-drop-hover');
    mascotCtrl.setState('hungry');
    renderBubble({ text: '냠! 여기 놓으면 내가 읽어볼게', actions: [] }, 'drop');
    if (api && api.pet && api.pet.dragHover) api.pet.dragHover(true);
  }

  function leaveDropHover(restoreBubble) {
    if (!isDropHover) return;
    isDropHover = false; dragDepth = 0;
    petWrap.classList.remove('is-drop-hover');
    if (api && api.pet && api.pet.dragHover) api.pet.dragHover(false);
    if (restoreBubble) { mascotCtrl.setState(mainState); renderBubble(currentBubble); }
    idleReactor.sync();
  }

  async function handleDropData(dt) {
    leaveDropHover(false);
    if (!dt || !api || !api.feed) return;
    let res = null;
    if (dt.files && dt.files.length > 0) res = await api.feed.addFiles(Array.from(dt.files)); // 목록 그대로 넘기면 비어 버린다
    else {
      const text = dt.getData('text/plain');
      if (text && text.trim()) res = await api.feed.addText({ text: text.trim(), title: '', source: 'drop' });
    }
    if (!res) renderBubble(currentBubble);
  }

  petWrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    hoverPath.reset(); touch.down(pointOf(e));
    try { petWrap.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
  });
  petWrap.addEventListener('pointerleave', () => hoverPath.reset());
  window.addEventListener('pointermove', (e) => {
    const at = pointOf(e);
    if (touch.move(at) || isDropHover || e.buttons !== 0) return;
    if (localName === 'pat') mascotCtrl.mascot.petAt((at.cx - 128) / 70);
    if (hoverPath.move({ x: at.cx, y: at.cy, now: at.now })) triggerPat();
  });
  window.addEventListener('pointerup', (e) => { if (e.button === 0) { pointOf(e); touch.up(Date.now()); } });
  window.addEventListener('pointercancel', () => { clickHandler.cancel(); touch.cancel(); });
  window.addEventListener('blur', () => { clickHandler.cancel(); hoverPath.reset(); touch.cancel(); });

  petWrap.addEventListener('contextmenu', (e) => {
    e.preventDefault(); clickHandler.cancel();
    if (api && api.pet && api.pet.menu) api.pet.menu();
  });
  petWrap.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) toggleChat(); }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); if (api && api.pet && api.pet.menu) api.pet.menu(); }
  });

  bubbleBox.addEventListener('mouseenter', () => { bubbleHovered = true; holdBubble(); });
  bubbleBox.addEventListener('mouseleave', () => { bubbleHovered = false; releaseBubble(); });
  bubbleBox.addEventListener('focusin', () => { bubbleFocused = true; holdBubble(); });
  bubbleBox.addEventListener('focusout', () => { bubbleFocused = false; releaseBubble(); });

  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth += 1; enterDropHover(); });
  window.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) leaveDropHover(true); });
  window.addEventListener('drop', (e) => { e.preventDefault(); handleDropData(e.dataTransfer); });

  if (api && api.on) {
    api.on('pet:layout', applyLayout);
    api.on('pet:state', applyState);
    api.on('pet:look', look);
    api.on('care:changed', applyCare);
    api.on('focus:changed', applyFocus);
    api.on('settings:changed', applySettings);
    if (api.pet && api.pet.ready) api.pet.ready();
  }
  if (api && api.settings && typeof api.settings.get === 'function') {
    Promise.resolve(api.settings.get()).then((res) => { if (res && res.ok && res.item) applySettings(res.item); }).catch(() => {});
  }
  if (api && api.care && typeof api.care.get === 'function') {
    Promise.resolve(api.care.get()).then((res) => { if (res && res.ok && res.item) applyCare(res.item); }).catch(() => {});
  }
  if (api && api.focus && typeof api.focus.get === 'function') {
    Promise.resolve(api.focus.get()).then((res) => { if (res && res.ok && res.item) applyFocus(res.item); }).catch(() => {});
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleHitRegions);
    ro.observe(stageEl); ro.observe(bubbleBox); ro.observe(petWrap);
  }
  window.addEventListener('resize', scheduleHitRegions);
  idleReactor.sync();
  scheduleHitRegions();
})();
