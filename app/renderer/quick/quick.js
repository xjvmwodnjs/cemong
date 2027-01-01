/* CE몽 빠른 창 컨트롤러: 클릭 시에만 고른 글이나 복사한 글 읽기·미리보기, main 세션 스트리밍, 높이 자동 조절, 승인 시 대화창 열기 */
(function (root) {
  'use strict';

  const SLOW_HINT_MS = 10000;

  // 빠른 창 동작을 묶어 초기화한다(DOM 테스트와 브라우저 실행 모두 지원).
  function createQuickController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const md = opts.md || root.CEmongMarkdown;
    const helpers = opts.helpers || root.CEmongQuickHelpers;
    const api = opts.api;
    const doc = opts.doc || root.document;
    const win = opts.win || root;
    const slowMs = typeof opts.slowMs === 'number' ? opts.slowMs : SLOW_HINT_MS;
    const raf = opts.raf || (typeof win.requestAnimationFrame === 'function'
      ? win.requestAnimationFrame.bind(win) : (fn) => setTimeout(fn, 16));
    const caf = opts.caf || (typeof win.cancelAnimationFrame === 'function'
      ? win.cancelAnimationFrame.bind(win) : clearTimeout);

    const byId = (id) => doc.getElementById(id);
    const shell = byId('quickShell'), form = byId('quickForm'), petCanvas = byId('quickPetCanvas');
    const input = byId('quickInput'), btnSend = byId('btnQuickSend'), btnStop = byId('btnQuickStop'), btnClose = byId('btnQuickClose');
    const clipActionList = byId('clipActionList'), clipPreview = byId('clipPreview'), clipPreviewMode = byId('clipPreviewMode');
    const clipPreviewCount = byId('clipPreviewCount'), clipPreviewTrunc = byId('clipPreviewTrunc'), clipPreviewText = byId('clipPreviewText');
    const btnClipCancelTop = byId('btnClipCancelTop'), btnClipConfirm = byId('btnClipConfirm'), btnClipCancel = byId('btnClipCancel'), btnClipSwap = byId('btnClipSwap');
    const noticeEl = byId('quickNotice'), answerSec = byId('quickAnswer'), statusBar = byId('quickStatusBar');
    const statusText = byId('quickStatusText'), slowHint = byId('quickSlowHint'), answerBody = byId('quickAnswerBody');
    const answerFoot = byId('quickAnswerFoot'), answerActions = byId('quickAnswerActions'), btnContinueChat = byId('btnContinueChat');

    btnSend.appendChild(ui.icon('send', 14));
    btnStop.appendChild(ui.icon('stop', 13));
    btnClose.appendChild(ui.icon('close', 15));
    btnClipCancelTop.appendChild(ui.icon('close', 13));

    const mascotCtrl = petCanvas && ui.createMascotController && root.CEmong
      ? ui.createMascotController(petCanvas, { state: 'idle', shadow: false, size: 34, lowPower: false })
      : null;

    // "#과제 한 줄". 팀 보관함이 있는 실행에서만 켜진다.
    const lineBox = byId('quickLine'), btnLine = byId('btnQuickLine'), lineMod = opts.line || root.CEmongQuickLine;
    const line = lineBox && lineMod && api && api.ledger ? lineMod.createQuickLine({ ui: ui, api: api, input: input, box: lineBox, resize: scheduleResize, act: petAct }) : null;
    function petAct(name) { if (!mascotCtrl) return; mascotCtrl.setState(name); setTimeout(() => mascotCtrl.setState('idle'), 2200); }
    async function showLineButton() {
      if (!line || !btnLine) return;
      const s = await Promise.resolve(api.ledger.status()).catch(() => null);
      btnLine.classList.toggle('hidden', !(s && s.on));
    }

    let isStreaming = false, isComposing = false, awaitingMine = false, pendingClip = null;
    let streamText = '', streamDirty = false, deltaRaf = null, deltaPending = false, slowTimer = null, lastSentText = '', lastClip = '', lastHeight = 0, resizeRaf = null, resizePending = false;

    // AI를 부르지 않고 두뇌만 미리 켠다. 실패해도 조용히 넘긴다.
    function prepareBrain() {
      if (api && api.chat && typeof api.chat.prepare === 'function') Promise.resolve(api.chat.prepare()).catch(() => {});
    }

    // 내용 높이에 맞춰 빠른 창 크기를 조절한다(quick.resize가 있는 버전에서만).
    function scheduleResize() {
      if (!api || !api.quick || typeof api.quick.resize !== 'function' || !shell || resizePending) return;
      resizePending = true;
      const id = raf(() => {
        resizePending = false;
        resizeRaf = null;
        const next = helpers.clampQuickHeight(Math.max(shell.scrollHeight, shell.offsetHeight || 0));
        if (Math.abs(next - lastHeight) >= 2) {
          lastHeight = next;
          Promise.resolve(api.quick.resize(next)).catch(() => {});
        }
      });
      if (resizePending) resizeRaf = id;
    }

    function closeQuick() {
      clearClipPreview();
      if (api && api.quick && typeof api.quick.close === 'function') api.quick.close();
      else if (api && api.app && typeof api.app.close === 'function') api.app.close();
    }

    function showNotice(msg, isError) {
      if (!msg) { noticeEl.classList.add('hidden'); noticeEl.textContent = ''; }
      else { noticeEl.textContent = msg; noticeEl.className = 'quick-notice' + (isError ? ' is-error' : ''); }
      scheduleResize();
    }

    function clearStreamTimers() {
      if (deltaRaf !== null) { caf(deltaRaf); deltaRaf = null; }
      deltaPending = false;
      if (slowTimer !== null) { clearTimeout(slowTimer); slowTimer = null; }
    }

    function setStreaming(active) {
      isStreaming = active;
      btnSend.classList.toggle('hidden', active);
      btnStop.classList.toggle('hidden', !active);
    }

    function clearClipPreview() {
      pendingClip = null;
      clipPreview.classList.add('hidden');
      clipPreviewText.textContent = '';
      scheduleResize();
    }

    // 단추를 직접 눌렀을 때만 읽는다. 바로 뒤의 창에서 끌어 고른 글이 있으면 그것을, 없으면 복사한 글을 미리 보여 준다.
    async function openPreview(action) {
      showNotice('');
      if (!api || !api.quick || typeof api.quick.picked !== 'function') { await openClipboardPreview(action); return; }
      const slow = setTimeout(() => showNotice('고른 글을 찾아보는 중...'), 350);
      const res = await Promise.resolve(api.quick.picked()).catch(() => null);
      clearTimeout(slow); showNotice('');
      if (res && res.ok) showPreview(action, res, true);
      else if (res && res.code === 'refused') showNotice(res.error, true); // 비밀번호 관리 프로그램 같은 창이다. 복사한 글로도 넘어가지 않는다
      else await openClipboardPreview(action, res && res.code === 'locked' ? '회사 설정이 다른 창의 글 읽기를 잠가 뒀어. 글을 복사한 다음 눌러 줘.' : '고른 글이 없어. 다른 창에서 글을 마우스로 끌거나 복사한 다음 눌러 줘.');
    }

    // quick.clipboard()로 복사한 글을 읽어 미리보기를 띄운다.
    async function openClipboardPreview(action, none) {
      showNotice('');
      if (!api || !api.quick || typeof api.quick.clipboard !== 'function') {
        showNotice('이 실행에서는 복사한 글 읽기가 아직 준비 안 됐어.', true);
        return;
      }
      const res = await api.quick.clipboard();
      if (!res || res.ok === false) {
        showNotice((res && res.error) || '복사한 글을 읽지 못했어. 다시 복사한 뒤 눌러봐.', true);
        return;
      }
      const text = String(res.text || '').trim();
      if (!text) { clearClipPreview(); showNotice(none || '복사해 둔 글이 비어 있어. 먼저 글을 복사하고 눌러봐.', false); return; }
      showPreview(action, { text: text, truncated: res.truncated }, false);
    }

    function showPreview(action, res, picked) {
      const text = res.text; const prev = helpers.formatClipboardPreview(text);
      pendingClip = { action: action, text: text, picked: picked };
      clipPreviewMode.textContent = (picked ? '고른 글로' + (res.app ? '(' + res.app + ')' : '') : '복사한 글로') + ' · ' + action.label;
      if (btnClipSwap) btnClipSwap.classList.toggle('hidden', !picked);
      clipPreviewCount.textContent = prev.length + '자';
      clipPreviewTrunc.classList.toggle('hidden', !res.truncated);
      clipPreviewText.textContent = prev.snippet;
      btnClipConfirm.textContent = action.confirmLabel || '이 글로 보내기';
      clipPreview.classList.remove('hidden');
      scheduleResize();
      raf(() => btnClipConfirm.focus && btnClipConfirm.focus());
    }

    function flushDelta() {
      deltaPending = false;
      deltaRaf = null;
      if (!streamDirty) return;
      streamDirty = false;
      ui.clear(answerBody);
      answerBody.appendChild(md.render(streamText));
      scheduleResize();
    }

    function renderAnswerFooter(finalText, ev) {
      ui.clear(answerActions);
      const copyBtn = ui.el('button', {
        type: 'button', className: 'btn btn-sm', text: '복사',
        onClick: async () => {
          const mailText = md.stripMarkdownForMail(finalText);
          if (api && api.app && api.app.copy) await api.app.copy(mailText);
          copyBtn.textContent = '복사했어';
          copyBtn.classList.add('quick-done-btn');
          setTimeout(() => { copyBtn.textContent = '복사'; copyBtn.classList.remove('quick-done-btn'); }, 1800);
        }
      });
      const chips = root.CEmongChatActions ? root.CEmongChatActions.buildChips(ev && ev.chips, { ui: ui, api: api, onFollowUp: (say) => sendPrompt(say) }) : null;
      if (chips) answerActions.appendChild(chips);
      const fix = ev && (ev.instant || ev.practice) && ui.fixButton ? ui.fixButton(finalText) : null; // "설정에서 켜 줘"라고 답했으면 그 자리로 가는 단추
      if (fix) answerActions.appendChild(fix);
      answerActions.appendChild(copyBtn);
      // 엽서는 넓은 대화창에서 고친다.
      if (ev && ev.card) answerActions.appendChild(ui.el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '대화창에서 꾸미기', onClick: () => btnContinueChat.click() }));

      if (ev && ev.undo && ev.undo.todoId && api && api.todo && api.todo.remove) {
        const todoId = ev.undo.todoId;
        const undoBtn = ui.el('button', {
          type: 'button', className: 'btn btn-sm', text: '되돌리기',
          onClick: async () => {
            undoBtn.disabled = true;
            const res = await api.todo.remove(todoId);
            if (res && res.ok === false) { undoBtn.disabled = false; showNotice(res.error || '되돌리지 못했어.', true); return; }
            undoBtn.textContent = '되돌렸어';
            undoBtn.classList.add('quick-done-btn');
          }
        });
        answerActions.appendChild(undoBtn);
      }
      answerFoot.classList.remove('hidden');
      scheduleResize();
    }

    // 빠른 창에서 main 세션으로 질문을 보내고 즉시 대기 점을 보여준다.
    async function sendPrompt(rawText, clip, typed) {
      const text = String(rawText || '').trim();
      if (!text || !api || !api.chat) return;
      if (isStreaming) { if (root.CEmongStopWord && root.CEmongStopWord.isStop(text)) { input.value = ''; api.chat.stop(); } return; }
      clearClipPreview(); if (suggest) suggest.close();
      showNotice('');
      clearStreamTimers();

      lastSentText = text;
      lastClip = clip || '';
      streamText = '';
      streamDirty = false;
      awaitingMine = true;
      setStreaming(true);

      answerSec.classList.remove('hidden');
      answerFoot.classList.add('hidden');
      ui.clear(answerBody);
      statusText.textContent = '생각하는 중';
      slowHint.classList.add('hidden');
      statusBar.classList.remove('hidden');
      scheduleResize();

      slowTimer = setTimeout(() => { slowTimer = null; if (isStreaming) { slowHint.classList.remove('hidden'); scheduleResize(); } }, slowMs);
      const res = await api.chat.send(Object.assign({ text: text, session: helpers.QUICK_SESSION }, clip ? { clip: clip } : null, typed ? { typed: true } : null));
      if (res?.news) handleChatEvent({ type: 'final', content: '대화창에서 새 소식을 열었어.', instant: true });
      if (res && res.stopped) handleChatEvent({ type: 'final', content: '멈췄어.', instant: true });
      if (res && res.ok === false) handleChatEvent({ type: 'error', private: res.private, message: res.error || '보내지 못했어. 잠시 뒤 다시 해봐.' });
    }

    // 클립보드 미리보기 확인 시 "자료로 먹이기"는 AI 없이 바로 먹이고, 나머지는 main 세션으로 보낸다.
    async function confirmClipboardAction() {
      if (!pendingClip) return;
      const picked = pendingClip;
      clearClipPreview();
      if (picked.action.id === 'feed') {
        if (!api || !api.feed || !api.feed.addText) { showNotice('자료 먹이기 기능을 찾지 못했어.', true); return; }
        const res = await api.feed.addText({ text: picked.text, title: '', source: picked.picked ? 'quick-selection' : 'quick-clipboard' });
        if (!res || res.ok === false) { showNotice((res && res.error) || '자료로 먹이지 못했어.', true); return; }
        const msg = '자료로 먹였어! "' + ((res.item && res.item.title) || (picked.picked ? '고른 글' : '복사한 글')) + '" — 이제 대화창에서 바로 물어볼 수 있어.';
        answerSec.classList.remove('hidden');
        statusBar.classList.add('hidden');
        ui.clear(answerBody);
        answerBody.appendChild(md.render(msg));
        renderAnswerFooter(msg, { instant: true });
        return;
      }
      sendPrompt(helpers.buildClipboardPrompt(picked.action.id, picked.text, md.isMostlyEnglish, picked.picked), picked.text);
    }

    // 답이 늦거나 막혔다. 다른 AI로 바꿔서 같은 말을 다시 한다.
    let swapping = false;
    function offerSwap(ev, ask, onUsed) {
      const row = root.CEmongModels ? root.CEmongModels.swapRow({ ui: ui, api: api, ev: ev, ask: ask, onUsed: onUsed, onToast: (msg) => showNotice(msg, true) }) : null;
      if (row) { answerBody.appendChild(row); scheduleResize(); }
    }

    // 빠른 창이 보낸 요청의 chat:event만 반영하고, 승인 카드가 오면 대화창을 연다.
    function handleChatEvent(ev) {
      if (!ev || !ev.type || !awaitingMine) return;
      if (ev.type === 'reasoning') { if (!streamText) statusText.textContent = '생각하는 중'; }
      else if (ev.type === 'waiting') statusText.textContent = ev.message || '차례를 기다리는 중';
      else if (ev.type === 'slow') { if (!streamText) offerSwap(ev, ev.message, () => { swapping = true; api.chat.stop(); }); }
      else if (ev.type === 'tool') { if (ev.status === 'running' && !streamText) statusText.textContent = '자료 읽는 중'; }
      else if (ev.type === 'approval') {
        // 승인 카드는 넓은 대화창에서 전문을 보고 결정하게 바로 대화창을 연다.
        showNotice('확인이 필요한 작업이라 대화창을 열었어!', false);
        if (api && api.app && typeof api.app.open === 'function') api.app.open('chat');
      } else if (ev.type === 'delta') {
        streamText += ev.text || '';
        statusText.textContent = '쓰는 중';
        streamDirty = true;
        if (!deltaPending) {
          deltaPending = true;
          const id = raf(flushDelta);
          if (deltaPending) deltaRaf = id;
        }
      } else if (ev.type === 'final') {
        clearStreamTimers();
        statusBar.classList.add('hidden');
        const finalText = typeof ev.content === 'string' && ev.content ? ev.content : streamText;
        ui.clear(answerBody); swapping = false;
        answerBody.appendChild(md.render(finalText || '응답이 비어 있어.'));
        awaitingMine = false;
        setStreaming(false);
        renderAnswerFooter(finalText, ev);
      } else if (ev.type === 'error') {
        clearStreamTimers();
        statusBar.classList.add('hidden');
        awaitingMine = false;
        setStreaming(false);
        ui.clear(answerBody);
        const retryBtn = lastSentText && !ev.private ? ui.el('button', { type: 'button', className: 'btn btn-sm', text: '다시 해보기', onClick: () => sendPrompt(lastSentText, lastClip) }) : null;
        answerBody.appendChild(ui.el('div', { className: 'quick-error-box' }, ui.el('span', { text: ev.message || '답변을 못 받았어. 다시 해볼래?' }), retryBtn, ui.fixButton ? ui.fixButton(ev.message) : null));
        if (retryBtn) offerSwap(ev, '', () => sendPrompt(lastSentText, lastClip));
        answerFoot.classList.add('hidden');
        scheduleResize();
      } else if (ev.type === 'stopped') {
        clearStreamTimers();
        statusBar.classList.add('hidden');
        awaitingMine = false;
        setStreaming(false);
        if (swapping) { swapping = false; sendPrompt(lastSentText, lastClip); return; }
        answerBody.appendChild(ui.el('p', { className: 'md-p', text: '여기서 멈췄어.' }));
        scheduleResize();
      }
    }

    for (const act of helpers.CLIP_ACTIONS) {
      clipActionList.appendChild(ui.el('button', { type: 'button', className: 'btn btn-sm clip-action-btn', text: act.label, onClick: () => openPreview(act) }));
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      if (line && line.active()) { void line.enter(); return; }
      if (line) line.clear();
      input.value = '';
      sendPrompt(val, '', true);
    });
    if (line) input.addEventListener('input', () => { if (line.update()) { clearClipPreview(); answerSec.classList.add('hidden'); } });
    if (btnLine) btnLine.addEventListener('click', () => { if (!line) return; if (!line.active()) input.value = '# ' + input.value; input.value = input.value.replace(/^# (?=$)/, '#'); input.focus(); line.update(); });
    const suggestSlot = byId('suggestSlot');
    const suggest = suggestSlot && root.CEmongSuggest ? root.CEmongSuggest.createSuggest({ api: api, ui: ui, input: input, slot: suggestSlot, off: (text) => /^\s*#/.test(text), onChange: scheduleResize }) : null;
    input.addEventListener('compositionstart', () => { isComposing = true; });
    input.addEventListener('compositionend', () => { isComposing = false; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.isComposing || isComposing || e.keyCode === 229)) e.preventDefault();
      else if (line && !e.isComposing && !isComposing && line.key(e)) return;
      else if (e.key === 'ArrowUp' && !input.value && lastSentText) { e.preventDefault(); input.value = lastSentText; }
    });
    btnStop.addEventListener('click', () => api && api.chat && api.chat.stop && api.chat.stop());
    btnClose.addEventListener('click', closeQuick);
    btnClipCancel.addEventListener('click', () => { clearClipPreview(); input.focus(); });
    btnClipCancelTop.addEventListener('click', () => { clearClipPreview(); input.focus(); });
    btnClipConfirm.addEventListener('click', confirmClipboardAction);
    if (btnClipSwap) btnClipSwap.addEventListener('click', () => { if (pendingClip) void openClipboardPreview(pendingClip.action); });
    btnContinueChat.addEventListener('click', () => { if (api && api.app && typeof api.app.open === 'function') api.app.open('chat'); closeQuick(); });

    win.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || isComposing) return;
      e.preventDefault();
      if (pendingClip) { clearClipPreview(); input.focus(); return; }
      if (line && line.open()) { line.clear(); input.focus(); return; }
      if (isStreaming && api && api.chat && api.chat.stop) { api.chat.stop(); return; }
      closeQuick();
    });
    win.addEventListener('focus', () => { prepareBrain(); scheduleResize(); });

    if (api && api.on) {
      api.on('quick:open', () => { showNotice(''); void showLineButton(); prepareBrain(); if (suggest) void suggest.refresh(); input.focus(); scheduleResize(); });
      api.on('chat:event', handleChatEvent);
      api.on('pet:state', (p) => { if (mascotCtrl && p && p.state) mascotCtrl.setState(p.state); });
      api.on('care:changed', (care) => {
        if (care && typeof care.stage === 'number' && mascotCtrl && mascotCtrl.mascot && typeof mascotCtrl.mascot.setStage === 'function') mascotCtrl.mascot.setStage(care.stage);
      });
    }
    if (typeof win.ResizeObserver === 'function' && shell) new win.ResizeObserver(scheduleResize).observe(shell);

    prepareBrain();
    void showLineButton();
    if (api && api.care && typeof api.care.get === 'function') {
      Promise.resolve(api.care.get()).then((r) => {
        if (r && r.ok && r.item && mascotCtrl && mascotCtrl.mascot && typeof mascotCtrl.mascot.setStage === 'function') mascotCtrl.mascot.setStage(r.item.stage);
      }).catch(() => {});
    }
    input.focus();
    scheduleResize();

    return { sendPrompt: sendPrompt, openClipboardPreview: openClipboardPreview, confirmClipboardAction: confirmClipboardAction, clearClipPreview: clearClipPreview, handleChatEvent: handleChatEvent, closeQuick: closeQuick, scheduleResize: scheduleResize };
  }

  const exported = { createQuickController: createQuickController };
  if (root && typeof root === 'object') root.CEmongQuick = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;

  if (typeof window !== 'undefined' && window.document && window.document.getElementById('quickShell')) {
    createQuickController({ api: window.cemong, ui: window.CEmongUI, md: window.CEmongMarkdown, helpers: window.CEmongQuickHelpers, doc: window.document, win: window });
  }
})(typeof window !== 'undefined' ? window : globalThis);
