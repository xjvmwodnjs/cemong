/* CE몽 대화창 메인: 헤더 캐릭터, 오늘 카드, 도움말, 탭 전환, 스마트 스크롤, 메시지 조립 */
(function () {
  'use strict';

  const ui = window.CEmongUI;
  const md = window.CEmongMarkdown;
  const api = window.cemong;

  const NEAR_BOTTOM_PX = 48;
  const EXTRA_STATE_LABELS = {
    pat: '기분 좋아!', cheer: '최고야!', focus: '집중하는 중',
    yawn: '하암...', stretch: '쭈욱~', hum: '흥얼흥얼'
  };

  let issueTerm = '이슈', sessionId = 'main', isStreaming = false, userScrolledUp = false, lastSentPayload = null, queueSending = null;

  const $ = (id) => document.getElementById(id);
  const tabBtns = Array.from(document.querySelectorAll('.tab-btn'));
  const panels = { chat: $('panelChat'), todos: $('panelTodos'), feeds: $('panelFeeds') };
  const petStatusText = $('petStatusText'), badgeTodos = $('badgeTodos'), badgeFeeds = $('badgeFeeds');
  const todayDrawer = $('todayDrawer'), emptyTodaySlot = $('emptyTodaySlot'), chatScroll = $('chatScroll');
  const emptyState = $('emptyState'), messageList = $('messageList');
  const btnNewReply = $('btnNewReply'), chatInput = $('chatInput'), fileInput = $('fileInput');
  const btnSend = $('btnSend'), btnQueueSend = $('btnQueueSend'), btnStop = $('btnStop'), toastSlot = $('toastSlot');
  const btnToggleToday = $('btnToggleToday'), btnHelp = $('btnHelp');

  btnToggleToday.appendChild(window.CEmongChatToday.makeTodayIcon());
  $('btnOpenTeam').appendChild(ui.icon('team', 16));
  $('btnOpenSettings').appendChild(ui.icon('settings', 16));
  $('btnNewChat').appendChild(ui.icon('refresh', 15));
  $('btnCloseWin').appendChild(ui.icon('close', 16));
  $('btnAttach').appendChild(ui.icon('paperclip', 16));
  btnSend.append(ui.icon('send', 15), ui.el('span', { text: '보내기' }));
  btnStop.append(ui.icon('stop', 14), ui.el('span', { text: '멈추기' }));

  const miniPet = ui.createMascotController($('miniPetCanvas'), { state: 'idle', shadow: false, size: 38, lowPower: false });

  const toast = (msg, kind, action) => ui.showToast(toastSlot, msg, kind, action);
  function formatPetStatus(state) { return EXTRA_STATE_LABELS[state] || ui.stateLabel(state); }

  // AI를 부르지 않고 두뇌만 미리 켠다. 실패해도 조용히 넘긴다.
  function prepareBrain() {
    if (api && api.chat && typeof api.chat.prepare === 'function') Promise.resolve(api.chat.prepare()).catch(() => {});
  }

  // 새싹 단계가 바뀌면 캐릭터 마스코트에도 반영한다(setStage가 있는 버전에서만).
  function syncMascotStage(care) {
    if (care && typeof care.stage === 'number' && miniPet && miniPet.mascot && typeof miniPet.mascot.setStage === 'function') {
      miniPet.mascot.setStage(care.stage);
    }
  }

  // 위로 올려 읽고 있으면 스크롤을 끌어내리지 않고 "새 답 보기"를 띄운다.
  function scrollIfFollowing() {
    if (userScrolledUp) { btnNewReply.classList.remove('hidden'); return; }
    requestAnimationFrame(() => { chatScroll.scrollTop = chatScroll.scrollHeight; });
  }

  function forceScrollToBottom() {
    userScrolledUp = false;
    btnNewReply.classList.add('hidden');
    requestAnimationFrame(() => { chatScroll.scrollTop = chatScroll.scrollHeight; });
  }

  function setTodayDrawer(open) {
    todayDrawer.classList.toggle('hidden', !open);
    btnToggleToday.classList.toggle('is-active', open);
    btnToggleToday.setAttribute('aria-pressed', open ? 'true' : 'false');
    if (open) { todayCtrl.refresh(); featuresCtrl.refresh(); }
  }
  const closeTodayDrawer = () => setTodayDrawer(false);
  function openTodayDrawer(toggle) {
    switchTab('chat');
    if (messageList.childElementCount === 0) { chatScroll.scrollTop = 0; todayCtrl.refresh(); featuresCtrl.refresh(); return; }
    setTodayDrawer(toggle ? todayDrawer.classList.contains('hidden') : true);
  }
  function syncEmptyState() {
    const empty = messageList.childElementCount === 0;
    emptyState.classList.toggle('hidden', !empty);
    if (empty) { closeTodayDrawer(); featuresCtrl.refresh(); }
  }

  function syncComposerButtons() {
    const hasText = chatInput.value.trim().length > 0;
    btnSend.classList.toggle('hidden', isStreaming);
    btnStop.classList.toggle('hidden', !isStreaming);
    btnQueueSend.classList.toggle('hidden', !isStreaming || !hasText || attachCtrl.hasQueued());
  }

  function setStreaming(active) {
    isStreaming = active;
    if (!active) petStatusText.textContent = formatPetStatus(miniPet.getState());
    syncComposerButtons();
  }

  function switchTab(tabName) {
    for (const btn of tabBtns) {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active); btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const [key, panel] of Object.entries(panels)) { panel.classList.toggle('is-active', key === tabName); panel.hidden = key !== tabName; }
    if (tabName === 'chat') chatInput.focus(); else tabsCtrl.shown();
  }

  // 사용자 말풍선(붙인 자료 이름 포함)을 대화 목록에 붙인다.
  function appendUserMessage(text, isoTime, feeds) {
    const feedRow = Array.isArray(feeds) && feeds.length > 0
      ? ui.el('div', { className: 'user-feeds', 'aria-label': '함께 보낸 자료' },
          ...feeds.map((f) => ui.el('span', { className: 'user-feed-tag' },
            ui.icon('file', 11), ui.el('span', { className: 'user-feed-name', text: f.title || '자료' })
          )))
      : null;
    messageList.appendChild(ui.el('div', { className: 'msg-row is-user' },
      feedRow,
      ui.el('div', { className: 'msg-bubble', text: text }),
      ui.el('span', { className: 'msg-time', text: ui.formatTime(isoTime || new Date().toISOString()) })
    ));
    syncEmptyState();
    if (messageList.childElementCount > 0) forceScrollToBottom();
    else chatScroll.scrollTop = 0;
  }

  // 과거 대화 기록의 어시스턴트 답변을 안전하게 마크다운 렌더링한다.
  function appendAssistantHistory(m, isLast) {
    const row = ui.el('div', { className: 'msg-row is-assistant' }, ui.el('div', { className: 'msg-bubble md-body' }, md.render(m.content)));
    messageList.appendChild(row);
    streamCtrl.decorate(row, m.content, m.extra || {}, { isLast: isLast, at: m.createdAt });
    syncEmptyState();
  }

  const todayCtrl = window.CEmongChatToday.createTodayController({
    api: api, ui: ui, emptySlot: emptyTodaySlot, drawerSlot: $('drawerTodaySlot'),
    onCare: syncMascotStage, onCloseDrawer: closeTodayDrawer,
    onOpenTodos: () => { closeTodayDrawer(); switchTab('todos'); },
    onTodosChanged: () => tabsCtrl.refreshTodos(),
    onToast: toast
  });

  const featuresCtrl = window.CEmongChatFeatures.createFeaturesController({
    api: api, ui: ui, card: window.CEmongCard, emptySlot: $('emptyFeaturesSlot'), drawerSlot: $('drawerFeaturesSlot'),
    todayBtn: btnToggleToday, isEmptyVisible: () => !emptyState.classList.contains('hidden'),
    isDrawerOpen: () => !todayDrawer.classList.contains('hidden'), onOpenDrawer: () => openTodayDrawer(false)
  });

  const helpCtrl = window.CEmongChatHelp.createHelpController({
    ui: ui, overlay: $('helpOverlay'), triggerBtn: btnHelp,
    onPick: (promptText) => {
      switchTab('chat');
      chatInput.value = promptText;
      inputCtrl.autoResize();
      syncComposerButtons();
      chatInput.focus();
      chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
    }
  });

  const startersCtrl = window.CEmongChatStarters.createStartersController({ ui: ui, list: $('starterList'), onSay: (text) => sendOrQueue(text), onMore: () => helpCtrl.open() });
  const tabsCtrl = window.CEmongChatTabs.init({
    onTodoCount: (n) => { badgeTodos.textContent = String(n); badgeTodos.classList.toggle('hidden', n <= 0); startersCtrl.count('todo', n); },
    onFeedCount: (n) => { badgeFeeds.textContent = String(n); badgeFeeds.classList.toggle('hidden', n <= 0); startersCtrl.count('feed', n); },
    onPickFile: () => fileInput.click(),
    onToast: toast,
    onRequestIssueFromFeed: (item) => sendOrQueue(
      '먹인 자료 "' + (item.title || '선택한 자료') + '"(ID: ' + item.id + ') 내용을 바탕으로 팀 공유 ' + issueTerm + ' 초안을 만들어 줘.',
      [{ id: item.id, title: item.title || '선택한 자료' }]
    )
  });

  const attachCtrl = window.CEmongChatAttach.createAttachController({
    api: api, ui: ui, trayEl: $('attachTray'), chipsEl: $('attachChips'),
    actionsEl: $('attachActions'), queueBarEl: $('queueBar'), queueTextEl: $('queueBarText'),
    onQuickPrompt: (prompt) => sendOrQueue(prompt),
    onFeedsChanged: () => tabsCtrl.refreshFeeds(),
    onQueueChanged: syncComposerButtons,
    onToast: toast
  });

  const screenCtrl = window.CEmongChatScreen.createScreenController({ api: api, ui: ui, button: $('btnScreen'), slot: $('screenSlot'), onPicked: () => chatInput.focus(), onToast: toast });
  window.CEmongChatFolder.createFolderController({ api: api, ui: ui, button: $('btnFolder'), slot: $('folderSlot'), onPicked: () => chatInput.focus(), onToast: toast });
  const postcards = window.CEmongPostcards.createPostcards({ api: api, ui: ui, onToast: toast, onScroll: scrollIfFollowing });
  const streamCtrl = window.CEmongChatStream.createStreamController({
    messageList: messageList, api: api, ui: ui, md: md,
    onScroll: scrollIfFollowing, onSyncEmpty: syncEmptyState, onStreaming: setStreaming,
    onSession: (s) => { sessionId = s; },
    onPhase: (_phase, text) => { if (isStreaming) petStatusText.textContent = text; },
    onToast: toast,
    onTodosChanged: () => { tabsCtrl.refreshTodos(); todayCtrl.refresh(); },
    onOpenFeed: (feedId) => { switchTab('feeds'); tabsCtrl.openFeed(feedId); },
    onFollowUp: (prompt) => sendOrQueue(prompt), onCard: (row, card) => { postcards.show(row, card).catch(() => toast('엽서를 그리지 못했어.', 'error')); },
    onAddTodoFromAnswer: async (answerText) => {
      if (!api || !api.todo || !api.todo.add) return false;
      const title = md.extractTodoTitle(answerText);
      const res = await api.todo.add({ title: title, note: md.stripMarkdownForMail(answerText).slice(0, 300) });
      if (res && res.ok === false) { toast(res.error || '할 일을 못 넣었어.', 'error'); return false; }
      toast('할 일에 적어뒀어: ' + title);
      tabsCtrl.refreshTodos(); todayCtrl.refresh();
      return true;
    },
    onRetry: (payload) => sendMessageNow(payload.text, payload.feeds || []),
    getLastSent: () => lastSentPayload, learned: window.CEmongChatLearned.createLearnedController({ api: api, ui: ui, onSend: (text) => sendOrQueue(text), onScroll: forceScrollToBottom, onToast: toast }), onOffer: (row) => screenCtrl.offer(row, () => sendMessageNow(lastSentPayload.text, lastSentPayload.feeds)),
    onTurnFinished: (reason) => {
      if (reason === 'final') setTimeout(sendQueued, 0);
    }
  });

  const inputCtrl = window.CEmongChatInput.bindChatInput({
    api: api, chatInput: chatInput, composerForm: $('composerForm'), pasteSuggest: $('pasteSuggest'),
    btnFeedPaste: $('btnFeedPaste'), btnKeepPaste: $('btnKeepPaste'),
    btnStop: btnStop, btnAttach: $('btnAttach'), fileInput: fileInput, dropOverlay: $('dropOverlay'),
    onSubmit: (val) => sendOrQueue(val, undefined, true),
    onInputChanged: syncComposerButtons,
    onFeedFiles: (files) => attachCtrl.ingestFiles(files), onPasteFiles: (files) => attachCtrl.pastePictures(files),
    onFeedText: (text, src, lbl) => attachCtrl.ingestText(text, src, lbl),
    onEscape: () => {
      if (helpCtrl.isOpen()) { helpCtrl.close(true); return true; }
      if (!todayDrawer.classList.contains('hidden')) { closeTodayDrawer(); return true; }
      if (isStreaming && api && api.chat && api.chat.stop) { api.chat.stop(); return true; }
      if (api && api.app && api.app.close) { api.app.close(); return true; }
      return false;
    }
  });

  // 이어 쓰기 추천. 도움말과 추천 말을 재료로 함께 쓴다.
  const suggestCtrl = window.CEmongSuggest.createSuggest({
    api: api, ui: ui, input: chatInput, slot: $('suggestSlot'), examples: () => helpCtrl.prompts().concat(startersCtrl.prompts()), onTake: () => { inputCtrl.autoResize(); syncComposerButtons(); },
    onChange: () => { if (suggestCtrl.isOpen()) ui.clear(toastSlot); }
  });

  // 메시지를 즉시 화면에 띄우고(100ms 안) 메인 chat.send로 보낸다. typed: 사람이 입력창에 직접 친 말.
  async function sendMessageNow(rawText, explicitFeeds, typed) {
    const text = String(rawText || '').trim();
    if (!text || isStreaming || !api || !api.chat) return;
    inputCtrl.hidePasteSuggest(); suggestCtrl.close();
    closeTodayDrawer();
    switchTab('chat');
    const feedsToSend = explicitFeeds || attachCtrl.takeReadyFeeds();

    inputCtrl.pushHistory(text);
    lastSentPayload = { text: text, feeds: feedsToSend };
    appendUserMessage(text, null, feedsToSend);
    chatInput.value = '';
    inputCtrl.autoResize();
    if (api.chat.typing) api.chat.typing(false);
    setStreaming(true);
    streamCtrl.beginPendingTurn(lastSentPayload);

    const req = screenCtrl.tag({ text: text, session: sessionId, typed: typed === true });
    if (feedsToSend.length > 0) req.feedIds = feedsToSend.map((f) => f.id);
    const res = await api.chat.send(req);
    if (res && res.stopped) streamCtrl.handleEvent({ type: 'final', content: '멈췄어.', instant: true }); // 다른 창에서 시킨 일을 멈춘 것
    if (res && res.ok === false) streamCtrl.handleEvent({ type: 'error', private: res.private, message: res.error || '메시지를 못 보냈어. 잠시 뒤 다시 보내봐.' });
  }

  // 줄 서 있던 말을 보낸다. 쓰고 있던 새 글은 건드리지 않고, 메인이 받아 준 뒤에만 줄에서 뺀다.
  async function sendQueued() {
    const next = attachCtrl.peekQueued();
    if (!next || isStreaming || queueSending) return;
    queueSending = next;
    const req = { text: next.text, session: sessionId };
    if (next.feeds.length > 0) req.feedIds = next.feeds.map((f) => f.id);
    const res = await api.chat.send(req);
    queueSending = null;
    if (!res || res.ok === false) {
      if (res && res.busy) setTimeout(sendQueued, 500);
      else toast((res && res.error) || '줄 서 있던 말을 못 보냈어. 취소하고 다시 보내줘.', 'error');
      return;
    }
    if (attachCtrl.peekQueued() === next) attachCtrl.takeQueued();
    inputCtrl.pushHistory(next.text);
  }

  // 답하는 중이면 최대 1개 줄 세우고, 아니면 즉시 보낸다.
  function sendOrQueue(rawText, explicitFeeds, typed) {
    const text = String(rawText || '').trim();
    if (!text) return;
    if (!isStreaming) { sendMessageNow(text, explicitFeeds, typed); return; }
    if (window.CEmongStopWord.isStop(text)) { chatInput.value = ''; inputCtrl.autoResize(); api.chat.stop(); return; }
    const feedsToQueue = explicitFeeds || attachCtrl.takeReadyFeeds();
    if (attachCtrl.enqueue(text, feedsToQueue)) { chatInput.value = ''; inputCtrl.autoResize(); }
  }

  // 저장된 대화 기록과 진행 중인 승인 카드를 복원한다.
  async function loadHistory() {
    if (!api || !api.chat || !api.chat.history) return;
    const res = await api.chat.history(sessionId);
    if (!res || res.ok === false || !Array.isArray(res.items)) return;
    ui.clear(messageList);
    streamCtrl.reset();
    const userMsgs = [];
    const lastItem = res.items[res.items.length - 1];
    for (const m of res.items) {
      if (m.role === 'user') { userMsgs.push(m.content); appendUserMessage(m.content, m.createdAt); }
      else if (m.role === 'assistant') appendAssistantHistory(m, m === lastItem);
    }
    inputCtrl.setHistory(userMsgs);
    const now = api.chat.resume ? await api.chat.resume() : null;
    if (now && now.busy) {
      streamCtrl.handleEvent({ type: 'start' });
      for (const card of now.cards || []) streamCtrl.handleEvent(card);
    } else if (now && now.postcard && messageList.lastElementChild) postcards.show(messageList.lastElementChild, now.postcard).catch(() => {}); // 빠른 창에서 만든 엽서를 이어서 꾸민다
    syncEmptyState();
    if (messageList.childElementCount > 0) forceScrollToBottom();
    else chatScroll.scrollTop = 0;
  }

  // 업무 묶음 문구, 추천 말, 새싹 표시 설정을 불러온다.
  async function loadSettingsAndPack() {
    const res = api && api.settings && api.settings.get ? await api.settings.get() : null;
    if (!res) return;
    if (res.item && res.item.care) todayCtrl.setCareEnabled(res.item.care.enabled !== false);
    const packs = res.packs; if (!packs) return;
    issueTerm = (packs.terms && packs.terms.issue) || '이슈';
    const customer = (packs.terms && packs.terms.customer) || '고객';
    document.querySelector('label[for="todoCustomerInput"]').textContent = customer;
    $('todoCustomerInput').placeholder = customer + ' (선택)';
    tabsCtrl.setIssueTerm(issueTerm);
    const policy = api.settings.policy ? await api.settings.policy() : null;
    const screen = window.CEmongChatStarters.screenAllowed(res.item, policy && policy.item && policy.item.locked);
    const can = (res.item && res.item.capabilities) || {}; helpCtrl.set({ issueTerm: issueTerm, screen: screen, peers: Boolean(can.peers), folder: can.folder !== false });
    startersCtrl.set({ starters: packs.starters, screen: screen });
  }

  tabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = tabBtns[(idx + (e.key === 'ArrowRight' ? 1 : tabBtns.length - 1)) % tabBtns.length];
        next.focus(); switchTab(next.dataset.tab);
      }
    });
  });

  btnToggleToday.addEventListener('click', () => openTodayDrawer(true));
  btnHelp.addEventListener('click', () => helpCtrl.toggle());
  for (const [id, name] of [['btnOpenTeam', 'team'], ['btnOpenSettings', 'settings']]) {
    $(id).addEventListener('click', () => api && api.app && api.app.open(name));
    $(id).addEventListener('mouseenter', () => api && api.app && api.app.warm && api.app.warm(name)); // 누르기 전에 미리 만들어 둔다
  }
  $('btnCloseWin').addEventListener('click', () => api && api.app && api.app.close());
  btnNewReply.addEventListener('click', forceScrollToBottom);
  $('btnCancelQueue').addEventListener('click', () => {
    const canceled = attachCtrl.cancelQueued();
    if (canceled && !chatInput.value.trim()) { chatInput.value = canceled.text; inputCtrl.autoResize(); syncComposerButtons(); }
    chatInput.focus();
  });
  $('btnNewChat').addEventListener('click', async () => {
    if (isStreaming && api && api.chat) await api.chat.stop();
    if (api && api.chat && api.chat.clear) await api.chat.clear(sessionId);
    attachCtrl.clearQueue();
    ui.clear(messageList);
    streamCtrl.reset();
    setStreaming(false);
    syncEmptyState();
    todayCtrl.refresh(); switchTab('chat'); toast('새 대화를 시작했어!');
  });

  chatScroll.addEventListener('scroll', () => {
    userScrolledUp = (chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight) > NEAR_BOTTOM_PX;
    if (!userScrolledUp) btnNewReply.classList.add('hidden');
  });
  window.addEventListener('focus', () => { prepareBrain(); suggestCtrl.refresh(); todayCtrl.refresh(); featuresCtrl.refresh(); });

  if (api && api.on) {
    api.on('pet:state', (p) => { if (p && p.state) { miniPet.setState(p.state); if (!isStreaming) petStatusText.textContent = formatPetStatus(p.state); } });
    api.on('chat:event', (ev) => {
      // 빠른 창에서 물은 말도 여기에 보여야 답만 덩그러니 남지 않는다.
      if (ev && ev.type === 'start' && ev.text && !isStreaming && ev.session === sessionId) {
        lastSentPayload = { text: ev.text, feeds: queueSending ? queueSending.feeds : [] };
        appendUserMessage(ev.text, null, lastSentPayload.feeds);
      }
      streamCtrl.handleEvent(ev);
    });
    // 한꺼번에 여러 번 바뀌어도 한 번만, 바뀐 것만 다시 읽는다.
    const changed = new Set();
    api.on('data:changed', (p) => {
      if (changed.add((p && p.kind) || 'all').size === 1) setTimeout(() => { tabsCtrl.refresh(changed); todayCtrl.refresh(); changed.clear(); }, 40);
    });
    api.on('care:changed', (care) => { syncMascotStage(care); todayCtrl.setCare(care); });
    api.on('focus:changed', (focus) => todayCtrl.setFocus(focus));
    api.on('settings:changed', (next) => { if (next && next.care) todayCtrl.setCareEnabled(next.care.enabled !== false); });
    // 접어 둔 지 오래됐다. 쓰던 것이 없으면 닫는다
    api.on('chat:tidy', () => { if (document.hidden && !isStreaming && !chatInput.value.trim() && !attachCtrl.getAttached().length && !attachCtrl.hasQueued()) api.app.close(); });
    api.on('chat:prefill', async (p) => {
      if (!p || !p.text) return;
      await historyReady; // 지난 대화를 다 그린 뒤에 이어 붙인다
      switchTab('chat'); chatInput.value = p.text;
      inputCtrl.autoResize(); syncComposerButtons(); chatInput.focus();
      if (p.autoSend) sendOrQueue(p.text, Array.isArray(p.feeds) && p.feeds.length ? p.feeds : undefined);
    });
  }

  prepareBrain();
  loadSettingsAndPack().catch(() => {});
  const historyReady = loadHistory().catch(() => {});
  todayCtrl.refresh();
  syncEmptyState();
  syncComposerButtons();
})();
