/* CE몽 대화창 메인: 헤더 캐릭터, 탭 전환, 입력·IME 보호, 붙여넣기·끌어놓기 */
(function () {
  'use strict';

  const ui = window.CEmongUI;
  const md = window.CEmongMarkdown;
  const api = window.cemong;

  let issueTerm = '이슈';

  const LONG_PASTE_CHARS = 360;
  const LONG_PASTE_LINES = 8;

  const miniPetCanvas = document.getElementById('miniPetCanvas');
  const petStatusText = document.getElementById('petStatusText');
  const tabBtns = Array.from(document.querySelectorAll('.tab-btn'));
  const panels = {
    chat: document.getElementById('panelChat'),
    todos: document.getElementById('panelTodos'),
    feeds: document.getElementById('panelFeeds')
  };
  const badgeTodos = document.getElementById('badgeTodos');
  const badgeFeeds = document.getElementById('badgeFeeds');
  const chatScroll = document.getElementById('chatScroll');
  const emptyState = document.getElementById('emptyState');
  const starterList = document.getElementById('starterList');
  const messageList = document.getElementById('messageList');
  const pasteSuggest = document.getElementById('pasteSuggest');
  const btnFeedPaste = document.getElementById('btnFeedPaste');
  const btnKeepPaste = document.getElementById('btnKeepPaste');
  const composerForm = document.getElementById('composerForm');
  const chatInput = document.getElementById('chatInput');
  const fileInput = document.getElementById('fileInput');
  const btnAttach = document.getElementById('btnAttach');
  const btnSend = document.getElementById('btnSend');
  const btnStop = document.getElementById('btnStop');
  const dropOverlay = document.getElementById('dropOverlay');
  const toastSlot = document.getElementById('toastSlot');

  const btnOpenTeam = document.getElementById('btnOpenTeam');
  const btnOpenSettings = document.getElementById('btnOpenSettings');
  const btnNewChat = document.getElementById('btnNewChat');
  const btnCloseWin = document.getElementById('btnCloseWin');

  btnOpenTeam.appendChild(ui.icon('team', 16));
  btnOpenSettings.appendChild(ui.icon('settings', 16));
  btnNewChat.appendChild(ui.icon('refresh', 15));
  btnCloseWin.appendChild(ui.icon('close', 16));
  btnAttach.appendChild(ui.icon('paperclip', 16));
  btnSend.appendChild(ui.icon('send', 15));
  btnSend.appendChild(ui.el('span', { text: '보내기' }));
  btnStop.appendChild(ui.icon('stop', 14));
  btnStop.appendChild(ui.el('span', { text: '멈추기' }));

  const miniPet = ui.createMascotController(miniPetCanvas, { state: 'idle', shadow: false, size: 40, lowPower: false });

  let sessionId = 'main';
  let isStreaming = false;
  let isComposing = false;
  let typingTimer = null;
  let pendingPasteText = '';
  let dragDepth = 0;

  // 대화 영역을 맨 아래로 내린다.
  function scrollToBottom() {
    requestAnimationFrame(() => { chatScroll.scrollTop = chatScroll.scrollHeight; });
  }

  // 대화 목록이 비었으면 추천 말 화면을 보여준다.
  function syncEmptyState() {
    emptyState.classList.toggle('hidden', messageList.childElementCount > 0);
  }

  // 스트리밍 여부에 따라 보내기/멈추기 버튼을 전환한다.
  function setStreaming(active) {
    isStreaming = active;
    btnSend.classList.toggle('hidden', active);
    btnStop.classList.toggle('hidden', !active);
  }

  // 상단 탭(대화/할 일/먹인 자료)을 바꾼다.
  function switchTab(tabName) {
    for (const btn of tabBtns) {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const [key, panel] of Object.entries(panels)) {
      const active = key === tabName;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    }
    if (tabName === 'chat') chatInput.focus();
  }

  // 입력창 높이를 글 줄 수에 맞춰 조절한다.
  function autoResizeInput() {
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(120, Math.max(36, chatInput.scrollHeight)) + 'px';
  }

  // 긴 글 붙여넣기 제안 배너를 숨긴다.
  function hidePasteSuggest() {
    pendingPasteText = '';
    pasteSuggest.classList.add('hidden');
  }

  // 사용자 말풍선을 대화 목록에 붙인다.
  function appendUserMessage(text, isoTime) {
    messageList.appendChild(ui.el(
      'div',
      { className: 'msg-row is-user' },
      ui.el('div', { className: 'msg-bubble', text: text }),
      ui.el('span', { className: 'msg-time', text: ui.formatTime(isoTime || new Date().toISOString()) })
    ));
    syncEmptyState();
    scrollToBottom();
  }

  // 과거 대화 기록의 어시스턴트 답변을 안전하게 마크다운 렌더링한다.
  function appendAssistantHistory(text, isoTime) {
    messageList.appendChild(ui.el(
      'div',
      { className: 'msg-row is-assistant' },
      ui.el('div', { className: 'msg-bubble md-body' }, md.render(text)),
      ui.el('span', { className: 'msg-time', text: ui.formatTime(isoTime) })
    ));
    syncEmptyState();
  }

  const streamCtrl = window.CEmongChatStream.createStreamController({
    messageList: messageList,
    api: api,
    onScroll: scrollToBottom,
    onSyncEmpty: syncEmptyState,
    onStreaming: setStreaming,
    onSession: (s) => { sessionId = s; },
    onToast: (msg, kind) => ui.showToast(toastSlot, msg, kind)
  });

  // 메시지를 메인 chat.send로 보낸다.
  async function sendMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text || isStreaming || !api || !api.chat) return;
    hidePasteSuggest();
    switchTab('chat');
    appendUserMessage(text);
    chatInput.value = '';
    autoResizeInput();
    if (api.chat.typing) api.chat.typing(false);
    setStreaming(true);

    const res = await api.chat.send({ text: text, session: sessionId });
    if (res && res.ok === false) {
      streamCtrl.handleEvent({ type: 'error', message: res.error || '메시지를 못 보냈어. 잠시 뒤 다시 보내봐.' });
    }
  }

  // 선택한 파일이나 끌어온 파일을 먹인 자료에 추가한다.
  async function ingestFiles(files) {
    if (!files || files.length === 0 || !api || !api.feed) return;
    const res = await api.feed.addFiles(files);
    if (res && res.ok === false) {
      ui.showToast(toastSlot, res.error || '파일을 못 읽었어. 지원하는 문서인지 확인해 봐.', 'error');
    } else {
      const count = Array.isArray(res.items) ? res.items.length : files.length;
      ui.showToast(toastSlot, '자료 ' + count + '건을 먹였어! 이제 대화로 물어봐.');
      tabsCtrl.refreshFeeds();
    }
  }

  // 저장된 대화 기록을 불러와 화면에 복원한다.
  async function loadHistory() {
    if (!api || !api.chat || !api.chat.history) return;
    const res = await api.chat.history(sessionId);
    if (!res || res.ok === false || !Array.isArray(res.items)) return;
    ui.clear(messageList);
    streamCtrl.reset(); // 그리는 사이 먼저 온 승인 카드는 지워졌으므로, 아래에서 다시 받아 그린다
    for (const m of res.items) {
      if (m.role === 'user') appendUserMessage(m.content, m.createdAt);
      else if (m.role === 'assistant') appendAssistantHistory(m.content, m.createdAt);
    }
    // 창을 닫았다 열어도 하던 일과 승인 카드를 이어서 보여준다.
    const now = api.chat.resume ? await api.chat.resume() : null;
    if (now && now.busy) {
      streamCtrl.handleEvent({ type: 'start' });
      for (const card of now.cards || []) streamCtrl.handleEvent(card);
    }
    syncEmptyState();
    scrollToBottom();
  }

  async function loadPackPresentation() {
    const { packs } = await api.settings.get();
    if (!packs) return;
    issueTerm = packs.terms.issue || '이슈';
    const customer = packs.terms.customer || '고객';
    document.querySelector('label[for="todoCustomerInput"]').textContent = customer;
    document.getElementById('todoCustomerInput').placeholder = customer + ' (선택)';
    tabsCtrl.setIssueTerm(issueTerm);
    starterList.append(...packs.starters.map(({ label, text }) => ui.el('button', {
      type: 'button',
      className: 'starter-btn',
      text: label,
      onClick: () => sendMessage(text)
    })));
  }

  const tabsCtrl = window.CEmongChatTabs.init({
    onTodoCount: (n) => { badgeTodos.textContent = String(n); badgeTodos.classList.toggle('hidden', n <= 0); },
    onFeedCount: (n) => { badgeFeeds.textContent = String(n); badgeFeeds.classList.toggle('hidden', n <= 0); },
    onPickFile: () => fileInput.click(),
    onToast: (msg, kind) => ui.showToast(toastSlot, msg, kind),
    onRequestIssueFromFeed: (item) => {
      sendMessage('먹인 자료 "' + (item.title || '선택한 자료') + '"(ID: ' + item.id + ') 내용을 바탕으로 팀 공유 ' + issueTerm + ' 초안을 만들어 줘.');
    }
  });
  loadPackPresentation().catch(() => {});

  tabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : tabBtns.length - 1)) % tabBtns.length;
        tabBtns[nextIdx].focus();
        switchTab(tabBtns[nextIdx].dataset.tab);
      }
    });
  });

  btnOpenTeam.addEventListener('click', () => api && api.app && api.app.open('team'));
  btnOpenSettings.addEventListener('click', () => api && api.app && api.app.open('settings'));
  btnCloseWin.addEventListener('click', () => api && api.app && api.app.close());
  btnNewChat.addEventListener('click', async () => {
    if (isStreaming && api && api.chat) await api.chat.stop();
    if (api && api.chat && api.chat.clear) await api.chat.clear(sessionId);
    ui.clear(messageList);
    streamCtrl.reset();
    setStreaming(false);
    syncEmptyState();
    switchTab('chat');
    ui.showToast(toastSlot, '새 대화를 시작했어!');
  });

  chatInput.addEventListener('compositionstart', () => { isComposing = true; });
  chatInput.addEventListener('compositionend', () => { isComposing = false; });
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.isComposing || isComposing || e.keyCode === 229) return;
      e.preventDefault();
      sendMessage(chatInput.value);
    }
  });

  chatInput.addEventListener('input', () => {
    autoResizeInput();
    if (!api || !api.chat || !api.chat.typing) return;
    api.chat.typing(chatInput.value.trim().length > 0);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => api.chat.typing(false), 1800);
  });

  chatInput.addEventListener('paste', (e) => {
    const pasted = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    const lineCount = pasted ? pasted.split(/\r?\n/).length : 0;
    if (pasted && (pasted.length >= LONG_PASTE_CHARS || lineCount >= LONG_PASTE_LINES)) {
      pendingPasteText = pasted;
      pasteSuggest.classList.remove('hidden');
    }
  });

  btnFeedPaste.addEventListener('click', async () => {
    const text = pendingPasteText.trim();
    if (!text || !api || !api.feed) return;
    const res = await api.feed.addText({ text: text, title: '', source: 'paste' });
    if (res && res.ok === false) {
      ui.showToast(toastSlot, res.error || '자료로 못 먹였어. 다시 붙여넣어 봐.', 'error');
      return;
    }
    if (chatInput.value.includes(pendingPasteText)) {
      chatInput.value = chatInput.value.replace(pendingPasteText, '').trim();
      autoResizeInput();
    }
    hidePasteSuggest();
    ui.showToast(toastSlot, '긴 글을 자료로 먹였어! 먹인 자료 탭에서 볼 수 있어.');
    tabsCtrl.refreshFeeds();
  });

  btnKeepPaste.addEventListener('click', hidePasteSuggest);
  composerForm.addEventListener('submit', (e) => { e.preventDefault(); sendMessage(chatInput.value); });
  btnStop.addEventListener('click', () => api && api.chat && api.chat.stop());
  btnAttach.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length > 0) { ingestFiles(fileInput.files); fileInput.value = ''; }
  });

  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth += 1; dropOverlay.classList.remove('hidden'); });
  window.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) dropOverlay.classList.add('hidden'); });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add('hidden');
    const dt = e.dataTransfer;
    if (!dt) return;
    if (dt.files && dt.files.length > 0) {
      ingestFiles(dt.files);
    } else {
      const text = dt.getData('text/plain');
      if (text && text.trim() && api && api.feed) {
        const res = await api.feed.addText({ text: text.trim(), title: '', source: 'drop' });
        if (res && res.ok !== false) { ui.showToast(toastSlot, '끌어온 글을 자료로 먹였어!'); tabsCtrl.refreshFeeds(); }
      }
    }
  });

  if (api && api.on) {
    api.on('pet:state', (payload) => {
      if (payload && payload.state) {
        miniPet.setState(payload.state);
        petStatusText.textContent = ui.stateLabel(payload.state);
      }
    });
    api.on('chat:event', streamCtrl.handleEvent);
    api.on('data:changed', () => tabsCtrl.refreshAll());
    api.on('chat:prefill', (payload) => {
      if (!payload || !payload.text) return;
      switchTab('chat');
      chatInput.value = payload.text;
      autoResizeInput();
      chatInput.focus();
      if (payload.autoSend) sendMessage(payload.text);
    });
  }

  loadHistory();
  syncEmptyState();
})();
