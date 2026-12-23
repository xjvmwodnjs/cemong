/* 바탕화면 CE몽 컨트롤러: 상태 전환, 말풍선, 드래그·클릭, 자료 먹이기, 클릭 영역 계산 */
(function () {
  'use strict';

  const ui = window.CEmongUI;
  const api = window.cemong;

  const stageEl = document.getElementById('petStage');
  const bubbleBox = document.getElementById('bubbleBox');
  const bubbleText = document.getElementById('bubbleText');
  const bubbleActions = document.getElementById('bubbleActions');
  const petWrap = document.getElementById('petWrap');
  const petCanvas = document.getElementById('petCanvas');

  const DRAG_THRESHOLD_PX = 4;
  // 256x256 캐릭터 좌표에서 귀와 타원 몸통에 맞춘 여러 사각형 슬라이스
  const BODY_SLICES = [
    [78, 178, 24, 72],
    [66, 190, 72, 102],
    [54, 202, 102, 138],
    [50, 206, 138, 176],
    [60, 196, 176, 202],
    [74, 182, 202, 222]
  ];

  const mascotCtrl = ui.createMascotController(petCanvas, { state: 'idle', shadow: true, size: 150, lowPower: false });

  let currentBubble = null;
  let bubbleTimer = null;
  let bubbleRemainMs = 0;
  let bubbleDeadline = 0;
  let bubbleHovered = false;
  let bubbleFocused = false;
  let isDropHover = false;
  let dragDepth = 0;
  let stateBeforeDrop = 'idle';
  let lastHitJson = '';
  let hitScheduled = false;

  let pointerDown = false;
  let draggingWindow = false;
  let startX = 0;
  let startY = 0;

  // 말풍선 자동 닫힘 타이머를 정리한다.
  function clearBubbleTimer() {
    if (bubbleTimer) {
      clearTimeout(bubbleTimer);
      bubbleTimer = null;
    }
  }

  // ttlMs 뒤 말풍선을 숨기되, 마우스 올림·포커스 중이면 유지한다.
  function scheduleBubbleHide(ms) {
    clearBubbleTimer();
    if (!ms || ms <= 0 || isDropHover) return;
    bubbleRemainMs = ms;
    if (bubbleHovered || bubbleFocused) return;
    bubbleDeadline = Date.now() + ms;
    bubbleTimer = setTimeout(() => {
      bubbleTimer = null;
      bubbleRemainMs = 0;
      if (!isDropHover && !bubbleHovered && !bubbleFocused) hideBubble();
    }, ms);
  }

  // 말풍선을 숨기고 클릭 영역을 다시 알린다.
  function hideBubble() {
    clearBubbleTimer();
    currentBubble = null;
    bubbleBox.classList.add('hidden');
    bubbleBox.classList.remove('is-drop', 'is-error');
    ui.clear(bubbleActions);
    bubbleActions.classList.add('hidden');
    scheduleHitRegions();
  }

  // 말풍선 텍스트와 최대 2개 동작 버튼을 그린다.
  function renderBubble(bubble, mode) {
    clearBubbleTimer();
    if (!bubble || !bubble.text) { hideBubble(); return; }
    bubbleBox.classList.remove('hidden', 'is-drop', 'is-error');
    if (mode === 'drop') bubbleBox.classList.add('is-drop');
    if (mode === 'error') bubbleBox.classList.add('is-error');
    bubbleText.textContent = String(bubble.text);

    ui.clear(bubbleActions);
    const actions = Array.isArray(bubble.actions) ? bubble.actions.slice(0, 2) : [];
    if (actions.length > 0 && mode !== 'drop') {
      bubbleActions.classList.remove('hidden');
      for (const act of actions) {
        bubbleActions.appendChild(ui.el('button', {
          type: 'button',
          className: 'pet-bubble-btn',
          text: act.label || '확인',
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

    scheduleHitRegions();
    if (mode !== 'drop' && bubble.ttlMs) scheduleBubbleHide(Number(bubble.ttlMs));
  }

  // 몸통 타원 사각형들과 보이는 말풍선 영역만 메인에 알린다.
  function updateHitRegions() {
    hitScheduled = false;
    if (!api || !api.pet || !api.pet.setHitRegions) return;
    const regions = [];
    const maxW = Math.max(1, window.innerWidth);
    const maxH = Math.max(1, window.innerHeight);

    const rect = petCanvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const sx = rect.width / 256;
      const sy = rect.height / 256;
      for (const [x1, x2, y1, y2] of BODY_SLICES) {
        const rx = Math.max(0, Math.floor(rect.left + x1 * sx));
        const ry = Math.max(0, Math.floor(rect.top + y1 * sy));
        const rw = Math.min(maxW - rx, Math.ceil((x2 - x1) * sx));
        const rh = Math.min(maxH - ry, Math.ceil((y2 - y1) * sy));
        if (rw > 0 && rh > 0) regions.push({ x: rx, y: ry, w: rw, h: rh });
      }
    }

    if (!bubbleBox.classList.contains('hidden')) {
      const br = bubbleBox.getBoundingClientRect();
      if (br.width > 0 && br.height > 0) {
        const bx = Math.max(0, Math.floor(br.left - 2));
        const by = Math.max(0, Math.floor(br.top - 2));
        const bw = Math.min(maxW - bx, Math.ceil(br.width + 4));
        const bh = Math.min(maxH - by, Math.ceil(br.height + 4));
        if (bw > 0 && bh > 0) regions.push({ x: bx, y: by, w: bw, h: bh });
      }
    }

    const serialized = JSON.stringify(regions);
    if (serialized === lastHitJson) return;
    lastHitJson = serialized;
    api.pet.setHitRegions(regions);
  }

  // 다음 애니메이션 프레임에 클릭 영역을 한 번만 재계산한다.
  function scheduleHitRegions() {
    if (hitScheduled) return;
    hitScheduled = true;
    requestAnimationFrame(updateHitRegions);
  }

  // pet:layout의 vertical, size, lowPower 값을 반영한다.
  function applyLayout(layout) {
    if (!layout) return;
    const isDown = layout.vertical === 'down';
    stageEl.classList.toggle('is-down', isDown);
    stageEl.classList.toggle('is-up', !isDown);
    const nextSize = typeof layout.size === 'number'
      ? Math.max(80, Math.min(240, Math.round(layout.size)))
      : mascotCtrl.getSize();
    mascotCtrl.updateLayout({
      size: nextSize,
      lowPower: typeof layout.lowPower === 'boolean' ? layout.lowPower : undefined
    });
    scheduleHitRegions();
  }

  // pet:state의 캐릭터 상태와 말풍선을 반영한다.
  function applyState(payload) {
    if (!payload) return;
    if (payload.state && !isDropHover) mascotCtrl.setState(payload.state);
    if (Object.prototype.hasOwnProperty.call(payload, 'bubble')) {
      currentBubble = payload.bubble;
      if (!isDropHover) renderBubble(currentBubble);
    }
  }

  // 창 드래그 상태를 안전하게 마무리하고 dragEnd를 알린다.
  function finishDrag() {
    if (!pointerDown && !draggingWindow) return;
    const wasDragging = draggingWindow;
    pointerDown = false;
    draggingWindow = false;
    petWrap.classList.remove('is-dragging');
    if (wasDragging && api && api.pet && api.pet.dragEnd) api.pet.dragEnd();
  }

  // 말풍선 타이머를 일시정지해 읽는 동안 사라지지 않게 한다.
  function holdBubble() {
    if (bubbleTimer) {
      bubbleRemainMs = Math.max(1200, bubbleDeadline - Date.now());
      clearBubbleTimer();
    }
  }

  // 마우스와 포커스가 모두 벗어나면 남은 시간 뒤 말풍선을 닫는다.
  function releaseBubble() {
    if (!bubbleHovered && !bubbleFocused && bubbleRemainMs > 0 && !isDropHover) {
      scheduleBubbleHide(bubbleRemainMs);
    }
  }

  // 자료를 끌어올렸을 때 듣기 표정과 안내 말풍선을 띄운다.
  function enterDropHover() {
    if (isDropHover) return;
    isDropHover = true;
    stateBeforeDrop = mascotCtrl.getState();
    petWrap.classList.add('is-drop-hover');
    mascotCtrl.setState('listen');
    renderBubble({ text: '냠! 여기 놓으면 내가 읽어볼게', actions: [] }, 'drop');
    if (api && api.pet && api.pet.dragHover) api.pet.dragHover(true);
  }

  // 끌어오기 상태를 풀고 필요하면 원래 상태와 말풍선을 복원한다.
  function leaveDropHover(restoreBubble) {
    if (!isDropHover) return;
    isDropHover = false;
    dragDepth = 0;
    petWrap.classList.remove('is-drop-hover');
    if (api && api.pet && api.pet.dragHover) api.pet.dragHover(false);
    if (restoreBubble) {
      mascotCtrl.setState(stateBeforeDrop);
      renderBubble(currentBubble);
    }
  }

  // 놓은 파일이나 글자를 자료로 먹이고 결과를 짧게 알린다.
  async function handleDropData(dt) {
    leaveDropHover(false);
    if (!dt || !api || !api.feed) return;
    let res = null;
    if (dt.files && dt.files.length > 0) {
      res = await api.feed.addFiles(dt.files);
    } else {
      const text = dt.getData('text/plain');
      if (text && text.trim()) res = await api.feed.addText({ text: text.trim(), title: '', source: 'drop' });
    }
    if (!res) { renderBubble(currentBubble); return; }
    if (res.ok === false) {
      mascotCtrl.setState('error');
      renderBubble({ text: res.error || '그 자료는 못 읽었어. 지원하는 문서나 글자로 다시 줘볼래?', actions: [], ttlMs: 3600 }, 'error');
    } else {
      mascotCtrl.setState('success');
      renderBubble({ text: '냠냠! 잘 먹었어. 궁금한 거 있으면 물어봐!', actions: [{ id: 'open_chat', label: '대화 열기' }], ttlMs: 3500 });
    }
  }

  petWrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pointerDown = true;
    draggingWindow = false;
    startX = e.screenX;
    startY = e.screenY;
    try { petWrap.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
  });

  window.addEventListener('pointermove', (e) => {
    if (!pointerDown || draggingWindow) return;
    if (Math.hypot(e.screenX - startX, e.screenY - startY) >= DRAG_THRESHOLD_PX) {
      draggingWindow = true;
      petWrap.classList.add('is-dragging');
      if (api && api.pet && api.pet.dragStart) api.pet.dragStart();
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!pointerDown) return;
    const wasDragging = draggingWindow;
    finishDrag();
    if (!wasDragging && e.button === 0 && api && api.app && api.app.open) api.app.open('chat');
  });

  window.addEventListener('pointercancel', finishDrag);
  window.addEventListener('blur', finishDrag);

  petWrap.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (api && api.pet && api.pet.menu) api.pet.menu();
  });

  petWrap.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (api && api.app && api.app.open) api.app.open('chat');
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      if (api && api.pet && api.pet.menu) api.pet.menu();
    }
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
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleHitRegions);
    ro.observe(stageEl);
    ro.observe(bubbleBox);
    ro.observe(petWrap);
  }
  window.addEventListener('resize', scheduleHitRegions);
  scheduleHitRegions();
})();
