/* CE몽 대화창 메인: 조각들을 잇는다. 제목줄과 메뉴, 탭 전환, 스크롤, 말 보내기와 기록 */
(function () {
  'use strict';

  const ui = window.CEmongUI;
  const md = window.CEmongMarkdown;
  const api = window.cemong;

  const EXTRA_STATE_LABELS = {
    pat: '기분 좋아!', cheer: '최고야!', focus: '집중하는 중',
    yawn: '하암...', stretch: '쭈욱~', hum: '흥얼흥얼'
  };

  let issueTerm = '이슈', sessionId = 'main', isStreaming = false, lastSentPayload = null, queueSending = null;

  const $ = (id) => document.getElementById(id);
  const panels = { chat: $('panelChat'), todos: $('panelTodos'), feeds: $('panelFeeds') };
  const petStatusText = $('petStatusText'), badgeTodos = $('badgeTodos'), btnMore = $('btnMore'), starterList = $('starterList');
  const todayDrawer = $('todayDrawer'), emptyTodaySlot = $('emptyTodaySlot'), chatScroll = $('chatScroll');
  const emptyState = $('emptyState'), messageList = $('messageList');
  const btnNewReply = $('btnNewReply'), chatInput = $('chatInput'), fileInput = $('fileInput');
  const btnSend = $('btnSend'), btnQueueSend = $('btnQueueSend'), btnStop = $('btnStop'), toastSlot = $('toastSlot');
  const btnToggleToday = $('btnToggleToday'), btnHelp = $('btnHelp');

  ui.fillIcons(document);
  for (const [button, menu, align] of [[btnMore, $('moreMenu'), 'right'], [$('btnAdd'), $('addMenu'), 'left']]) {
    const made = window.CEmongMenu.attach({ ui: ui, button: button, menu: menu, align: align });
    button.addEventListener('click', made.toggle);
  }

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

  const { follow: scrollIfFollowing, force: forceScrollToBottom, stay: scrollTo } = window.CEmongChatView.createFollow({ scroll: chatScroll, button: btnNewReply });

  function setTodayDrawer(open) {
    todayDrawer.classList.toggle('hidden', !open);
    btnToggleToday.classList.toggle('is-on', open);
    btnToggleToday.setAttribute('aria-pressed', open ? 'true' : 'false');
    if (open) { todayCtrl.refresh(); featuresCtrl.refresh(); }
  }
  const closeTodayDrawer = () => setTodayDrawer(false);
  function openTodayDrawer(toggle) {
    switchTab('chat');
    if (messageList.childElementCount === 0) { chatScroll.scrollTop = 0; featuresCtrl.unfold(); todayCtrl.refresh(); featuresCtrl.refresh(); return; }
    setTodayDrawer(toggle ? todayDrawer.classList.contains('hidden') : true);
  }
  function syncEmptyState() {
    const empty = messageList.childElementCount === 0;
    emptyState.classList.toggle('hidden', !empty); starterList.classList.toggle('hidden', !empty);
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

  const tabs = window.CEmongChatView.createTabs({ buttons: Array.from(document.querySelectorAll('.tab-btn')), panels: panels,
    onShown: (name) => { if (name === 'chat') chatInput.focus(); else if (name === 'todos') todosCtrl.shown(); else feedsCtrl.shown(); } });
  const switchTab = tabs.show, isTab = tabs.isOn;
  const putInput = (text) => { chatInput.value = text; inputCtrl.autoResize(); syncComposerButtons(); };
  // 입력창에 말을 넣어 둔다. 고쳐서 보낼 수 있다.
  function fillInput(text) {
    const was = chatInput.value;
    switchTab('chat');
    putInput(text); chatInput.focus(); blanks.put();
    if (was.trim() && was !== text) toast('적던 글 대신 넣었어.', undefined, { label: '적던 글로', onClick: () => { putInput(was); chatInput.focus(); } });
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
    onTodosChanged: () => todosCtrl.load(),
    onToast: toast
  });

  const featuresCtrl = window.CEmongChatFeatures.createFeaturesController({
    api: api, ui: ui, card: window.CEmongCard, emptySlot: $('emptyFeaturesSlot'), drawerSlot: $('drawerFeaturesSlot'),
    todayBtn: btnToggleToday, fold: true, onUnread: (n) => btnMore.classList.toggle('has-dot', n > 0), isEmptyVisible: () => !emptyState.classList.contains('hidden'),
    isDrawerOpen: () => !todayDrawer.classList.contains('hidden'), onOpenDrawer: () => openTodayDrawer(false)
  });

  const blanks = window.CEmongChatForms.createBlanks({ input: chatInput, hint: $('blankHint') }); const forms = window.CEmongChatForms.createForms({ ui: ui, api: api, onToast: toast, onChange: () => helpCtrl.redraw() });
  const helpCtrl = window.CEmongChatHelp.createHelpController({ forms: forms, ui: ui, overlay: $('helpOverlay'), triggerBtn: btnMore, onPick: fillInput, ownGroups: () => ownCtrl.groups(), onTour: startTour
  });
  // 회사에서 붙인 기능과 비서 기능이 메뉴와 찾기에 저절로 나타난다.
  const ownCtrl = window.CEmongChatOwn.createOwnController({
    ui: ui, api: api, menu: $('moreMenu'), before: $('menuLineApps'), onPrompt: fillInput,
    onShowCard: async (id) => { if (!await featuresCtrl.showCard(id)) toast('지금은 보여 줄 것이 없어. 생기면 여기서 알려 줄게.'); }
  });

  const startersCtrl = window.CEmongChatStarters.createStartersController({ ui: ui, list: starterList, onSay: (text) => sendOrQueue(text), onMore: () => helpCtrl.open() });
  const todosCtrl = window.CEmongChatTodos.createTodosController({
    ui: ui, api: api, menu: window.CEmongMenu, form: $('todoAddForm'), input: $('todoInput'), hint: $('todoHint'), list: $('todoList'), doneBtn: $('btnTodoDone'),
    isVisible: isTab('todos'), onToast: toast,
    onAdded: () => todayCtrl.refresh(), onOpen: () => switchTab('todos'),
    onCount: (n) => { badgeTodos.textContent = n > 99 ? '99+' : String(n); badgeTodos.classList.toggle('hidden', n <= 0); startersCtrl.count('todo', n); }
  });
  const feedsCtrl = window.CEmongChatFeeds.createFeedsController({
    ui: ui, api: api, menu: window.CEmongMenu, search: $('feedSearchInput'), searchBox: $('feedSearchBox'), list: $('feedList'), browse: $('feedBrowse'), view: $('feedPreview'),
    isVisible: isTab('feeds'), onToast: toast, onCount: (n) => startersCtrl.count('feed', n),
    onAsk: (pick) => { attachCtrl.attachReadyItems([pick]); switchTab('chat'); },
    onSay: (text, picks) => sendOrQueue(text, picks),
    onIssue: (item) => sendOrQueue('먹인 자료 "' + (item.title || '선택한 자료') + '"(ID: ' + item.id + ') 내용을 바탕으로 팀 공유 ' + issueTerm + ' 초안을 만들어 줘.', [{ id: item.id, title: item.title || '선택한 자료' }])
  });

  const glance = window.CEmongChatGlance.createGlance({ ui: ui, api: api, box: $('attachGlance'), onAddTodos: (rows) => todosCtrl.addFrom(rows), onChange: () => attachCtrl.redraw() });
  const attachCtrl = window.CEmongChatAttach.createAttachController({ glance: glance, api: api, ui: ui, trayEl: $('attachTray'), chipsEl: $('attachChips'),
    actionsEl: $('attachActions'), queueBarEl: $('queueBar'), queueTextEl: $('queueBarText'),
    onQuickPrompt: (prompt) => sendOrQueue(prompt),
    onFeedsChanged: () => feedsCtrl.load(),
    onQueueChanged: syncComposerButtons,
    onToast: toast
  });

  const screenCtrl = window.CEmongChatScreen.createScreenController({ api: api, ui: ui, button: $('btnScreen'), slot: $('screenSlot'), onPicked: () => chatInput.focus(), onToast: toast });
  const aiPicker = window.CEmongModels.createPicker({ api: api, ui: ui, menu: window.CEmongMenu, line: $('btnModel'), anchor: btnMore, onToast: toast }); btnMore.addEventListener('click', () => aiPicker.refresh()); aiPicker.refresh(); window.CEmongChatFolder.createFolderController({ api: api, ui: ui, button: $('btnFolder'), slot: $('folderSlot'), onPicked: () => chatInput.focus(), onToast: toast }); window.CEmongChatWeb.createWebController({ api: api, ui: ui, slot: $('webSlot'), onToast: toast }); window.CEmongChatPapers.createPapersController({ api: api, ui: ui, slot: $('paperSlot'), onToast: toast });
  const postcards = window.CEmongPostcards.createPostcards({ api: api, ui: ui, onToast: toast, onScroll: scrollIfFollowing });
  const streamCtrl = window.CEmongChatStream.createStreamController({
    messageList: messageList, api: api, ui: ui, md: md,
    onScroll: scrollIfFollowing, onSyncEmpty: syncEmptyState, onStreaming: setStreaming,
    onSession: (s) => { sessionId = s; },
    onPhase: (_phase, text) => { if (isStreaming) petStatusText.textContent = text; },
    onToast: toast,
    onTodosChanged: () => { todosCtrl.load(); todayCtrl.refresh(); },
    onOpenFeed: openFeed,
    onFollowUp: (prompt) => sendOrQueue(prompt), onCard: (row, card) => { postcards.show(row, card).catch(() => toast('엽서를 그리지 못했어.', 'error')); },
    onAddTodoFromAnswer: (text, lines) => todosCtrl.addFrom(lines && lines.length ? lines.map((line) => ({ line: line })) : [{ title: md.extractTodoTitle(text), note: md.stripMarkdownForMail(text).slice(0, 300) }]),
    onRetry: (payload) => sendMessageNow(payload.text, payload.feeds || []),
    getLastSent: () => lastSentPayload, learned: window.CEmongChatLearned.createLearnedController({ api: api, ui: ui, onSend: (text) => sendOrQueue(text), onScroll: forceScrollToBottom, onToast: toast }), onOffer: (row) => screenCtrl.offer(row, () => sendMessageNow(lastSentPayload.text, lastSentPayload.feeds)),
    onTurnFinished: (reason) => {
      if (reason === 'final') setTimeout(sendQueued, 0);
    }
  });

  function openFeed(id) { switchTab('feeds'); feedsCtrl.open(id); }

  const inputCtrl = window.CEmongChatInput.bindChatInput({
    api: api, chatInput: chatInput, composerForm: $('composerForm'), pasteSuggest: $('pasteSuggest'),
    btnFeedPaste: $('btnFeedPaste'), btnKeepPaste: $('btnKeepPaste'),
    btnStop: btnStop, btnAttach: $('btnAttach'), fileInput: fileInput, dropOverlay: $('dropOverlay'),
    onSubmit: (val) => { if (!blanks.hold()) sendOrQueue(val, undefined, true); },
    onInputChanged: syncComposerButtons,
    onFeedFiles: (files) => attachCtrl.ingestFiles(files), onPasteFiles: (files) => attachCtrl.pastePictures(files),
    onFeedText: (text, src, lbl) => attachCtrl.ingestText(text, src, lbl),
    onEscape: () => {
      if (findCtrl.isOpen()) { findCtrl.close(true); return true; }
      if (helpCtrl.isOpen()) { helpCtrl.close(true); return true; }
      if (isTab('feeds')() && feedsCtrl.back()) return true;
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

  const findCtrl = window.CEmongChatFind.createFindController({
    ui: ui, api: api, overlay: $('findOverlay'), places: window.CEmongPlaces, onToast: toast,
    examples: () => helpCtrl.examples(), features: (query) => ownCtrl.find(query, 3),
    onOpenPast: openPast, onOpenChat: (word) => { switchTab('chat'); if (word && isStreaming) toast('답이 끝나면 그 자리로 갈 수 있어.'); else if (word) loadHistory(word); }, onOpenFeed: openFeed,
    onOpenTodo: (id, status) => { switchTab('todos'); todosCtrl.reveal(id, status); },
    onPrompt: fillInput, onAsk: (query) => sendOrQueue(query, undefined, true), onClosed: () => { if (!panels.chat.hidden) chatInput.focus(); }
  });

  const guide = window.CEmongTour.createGuide(api);
  const tour = window.CEmongTour.createTour({ id: 'chat', ui: ui, guide: guide, steps: () => window.CEmongChatFirst.TOUR });
  function startTour() { helpCtrl.close(false); findCtrl.close(); switchTab('chat'); tour.start(); }
  window.CEmongChatFirst.createFirstController({ api: api, ui: ui, guide: guide, slot: $('firstSlot'), home: $('emptyTodaySlot'), list: messageList, drawer: todayDrawer, onSay: (text) => sendOrQueue(text), onFill: fillInput, onPick: () => fileInput.click(), onSample: async () => { const r = await api.feed.practice(); if (r && r.ok && r.item) attachCtrl.attachReadyItems([r.item]); else toast((r && r.error) || '연습용 메일을 못 꺼냈어.', 'error'); }, onTour: startTour, onToast: toast, onShown: (on) => $('appShell').classList.toggle('is-first', on) });
  function resetChat() {
    const queued = attachCtrl.cancelQueued(); // 줄 서 있던 말은 버리지 않고 적는 칸에 돌려놓는다
    if (queued && !chatInput.value.trim()) putInput(queued.text);
    ui.clear(messageList); streamCtrl.reset();
    setStreaming(false);
  }
  // 지금 대화는 지난 대화에 들어간다(설정에서 안 남기기로 했으면 지워진다).
  async function startNew() {
    if (!messageList.childElementCount) { switchTab('chat'); return; }
    const res = api && api.chat && api.chat.clear ? await api.chat.clear(sessionId) : null;
    if (res && res.ok === false) { toast(res.error || '새 대화를 시작하지 못했어. 다시 눌러 줘.', 'error'); return; }
    resetChat(); featuresCtrl.fold(); syncEmptyState();
    todayCtrl.refresh(); switchTab('chat');
    if (res && res.kept) toast('새 대화야. 앞 대화는 지난 대화에 넣어 뒀어.', undefined, { label: '돌아가기', onClick: () => openPast(res.kept) });
    else toast('새 대화를 시작했어!');
  }
  async function openPast(id, word) {
    const res = await api.past.open(id);
    if (res && res.ok === false) { toast(res.error || '그 대화를 못 열었어.', 'error'); return; }
    resetChat(); switchTab('chat');
    await loadHistory(word);
  }

  // 메시지를 즉시 화면에 띄우고(100ms 안) 메인 chat.send로 보낸다. typed: 사람이 입력창에 직접 친 말.
  async function sendMessageNow(rawText, explicitFeeds, typed) {
    const text = String(rawText || '').trim();
    if (!text || isStreaming || !api || !api.chat) return;
    inputCtrl.hidePasteSuggest(); suggestCtrl.close();
    closeTodayDrawer(); switchTab('chat');
    const feedsToSend = explicitFeeds || attachCtrl.takeReadyFeeds();

    inputCtrl.pushHistory(text);
    lastSentPayload = { text: text, feeds: feedsToSend };
    appendUserMessage(text, null, feedsToSend);
    clearSaid(text);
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

  // 적는 칸의 글을 보낸 것이면 비운다. 단추로 시킨 말이면 적던 글은 그대로 둔다.
  function clearSaid(text) { if (chatInput.value.trim() === text) putInput(''); }
  // 답하는 중이면 최대 1개 줄 세우고, 아니면 즉시 보낸다. 보냈거나 줄을 세웠으면 true
  function sendOrQueue(rawText, explicitFeeds, typed) {
    const text = String(rawText || '').trim();
    if (!text) return false; if (releaseNews.say(text)) { clearSaid(text); return true; }
    if (!isStreaming) { sendMessageNow(text, explicitFeeds, typed); return true; }
    if (window.CEmongStopWord.isStop(text)) { clearSaid(text); api.chat.stop(); return true; }
    if (attachCtrl.hasQueued()) return attachCtrl.enqueue(text, []); // 이미 하나가 줄 서 있다고 알려만 준다. 붙인 자료를 꺼내지 않는다
    attachCtrl.enqueue(text, explicitFeeds || attachCtrl.takeReadyFeeds()); clearSaid(text);
    return true;
  }

  // 저장된 대화 기록과 진행 중인 승인 카드를 복원한다.
  async function loadHistory(word) {
    if (!api || !api.chat || !api.chat.history) return;
    const res = await api.chat.history(sessionId, word);
    if (!res || res.ok === false || !Array.isArray(res.items) || (word && isStreaming)) return; // 찾는 사이에 말을 보냈으면 그 답을 그대로 둔다
    ui.clear(messageList); streamCtrl.reset();
    const userMsgs = []; let spot = null; // 찾은 말이 있는 말풍선
    const lastItem = res.items[res.items.length - 1];
    for (const m of res.items) {
      if (m.role === 'user') { userMsgs.push(m.content); appendUserMessage(m.content, m.createdAt); }
      else if (m.role === 'assistant') appendAssistantHistory(m, m === lastItem);
      if (res.found && m.id === res.found) spot = messageList.lastElementChild;
    }
    inputCtrl.setHistory(userMsgs);
    const now = api.chat.resume ? await api.chat.resume() : null;
    if (now && now.busy) {
      streamCtrl.handleEvent({ type: 'start' });
      for (const card of now.cards || []) streamCtrl.handleEvent(card);
    } else if (now && now.postcard && messageList.lastElementChild) postcards.show(messageList.lastElementChild, now.postcard).catch(() => {}); // 빠른 창에서 만든 엽서를 이어서 꾸민다
    syncEmptyState();
    if (spot) { spot.classList.add('is-found'); scrollTo(() => spot.scrollIntoView({ block: 'center' })); }
    else if (messageList.childElementCount > 0) forceScrollToBottom();
    else chatScroll.scrollTop = 0;
  }

  // 업무 묶음 문구, 추천 말, 새싹 표시 설정을 불러온다.
  async function loadSettingsAndPack() {
    const res = api && api.settings && api.settings.get ? await api.settings.get() : null;
    if (!res) return;
    if (res.item && res.item.care) todayCtrl.setCareEnabled(res.item.care.enabled !== false);
    const packs = res.packs; if (!packs) return;
    issueTerm = (packs.terms && packs.terms.issue) || '이슈';
    feedsCtrl.setIssueTerm(issueTerm);
    const policy = api.settings.policy ? await api.settings.policy() : null;
    const screen = window.CEmongChatStarters.screenAllowed(res.item, policy && policy.item && policy.item.locked);
    forms.set({ team: res.forms, mine: res.item && res.item.chat && res.item.chat.forms }); const can = (res.item && res.item.capabilities) || {}; helpCtrl.set({ issueTerm: issueTerm, screen: screen, peers: Boolean(can.peers), folder: can.folder !== false, web: can.web !== false, papers: can.papers !== false });
    const known = can.web !== false && api.web ? await api.web.list() : null; startersCtrl.set({ starters: packs.starters, screen: screen && window.CEmongChatStarters.screenOn(res.item), place: known && known.ok && known.places.length ? known.places[0].name : '' });
  }

  btnToggleToday.addEventListener('click', () => openTodayDrawer(true));
  btnHelp.addEventListener('click', () => helpCtrl.toggle());
  for (const id of ['btnFind', 'btnPast']) $(id).addEventListener('click', () => findCtrl.open());
  $('btnFeedAddFile').addEventListener('click', () => fileInput.click());
  for (const [id, name] of [['btnOpenTeam', 'team'], ['btnOpenSettings', 'settings']]) {
    $(id).addEventListener('click', () => api && api.app && api.app.open(name));
    $(id).addEventListener('mouseenter', () => api && api.app && api.app.warm && api.app.warm(name)); // 누르기 전에 미리 만들어 둔다
  }
  $('btnCloseWin').addEventListener('click', () => api && api.app && api.app.close());
  $('btnCancelQueue').addEventListener('click', () => {
    const canceled = attachCtrl.cancelQueued();
    if (canceled && !chatInput.value.trim()) putInput(canceled.text);
    chatInput.focus();
  });
  $('btnNewChat').addEventListener('click', startNew);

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
      if (changed.add((p && p.kind) || 'all').size === 1) setTimeout(() => {
        const has = (kind) => changed.has(kind) || changed.has('all');
        if (has('todo')) { todosCtrl.load(); attachCtrl.stale(); }
        if (has('feed')) feedsCtrl.load();
        if (has('features')) ownCtrl.load();
        todayCtrl.refresh(); findCtrl.refresh(); changed.clear();
      }, 40);
    });
    api.on('care:changed', (care) => { syncMascotStage(care); todayCtrl.setCare(care); });
    api.on('tour:start', startTour);
    api.on('focus:changed', (focus) => todayCtrl.setFocus(focus));
    api.on('settings:changed', (next) => { if (next && next.care) todayCtrl.setCareEnabled(next.care.enabled !== false); });
    // 접어 둔 지 오래됐다. 쓰던 것이 없으면 닫는다
    api.on('chat:tidy', () => { if (document.hidden && !isStreaming && !chatInput.value.trim() && !attachCtrl.getAttached().length && !attachCtrl.hasQueued()) api.app.close(); });
    api.on('chat:prefill', async (p) => {
      if (!p || !p.text) return;
      await historyReady; // 지난 대화를 다 그린 뒤에 이어 붙인다
      const feeds = Array.isArray(p.feeds) && p.feeds.length ? p.feeds : undefined;
      if (p.autoSend && (sendOrQueue(p.text, feeds) || chatInput.value.trim())) { switchTab('chat'); chatInput.focus(); return; } // 적던 글은 건드리지 않는다
      fillInput(p.text);
    });
  }

  prepareBrain(); loadSettingsAndPack().catch(() => {});
  const historyReady = loadHistory().catch(() => {}); const releaseNews = window.CEmongChatReleaseNews.bind({ api, ui, button: $('btnReleaseNews'), more: btnMore, fillInput, features: featuresCtrl, tour, toast });
  todayCtrl.refresh(); todosCtrl.load(); feedsCtrl.load(); ownCtrl.load();
  syncEmptyState(); syncComposerButtons();
})();
