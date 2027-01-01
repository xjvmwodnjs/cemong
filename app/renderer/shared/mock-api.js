/* 브라우저 단독 확인용 모의 window.cemong API (preload가 있으면 실행하지 않음) */
(function (root) {
  'use strict';

  if (root.cemong) return;

  const params = new URLSearchParams(root.location ? root.location.search : '');
  const listeners = new Map();
  let seq = 1;
  let timers = [];
  let pendingApproval = null;
  let apiKeySaved = false;

  const STAGE_LABELS = ['새싹', '튼튼 새싹', '꽃봉오리', '꽃', '활짝 핀 꽃'];
  const STAGE_NEXT = [10, 25, 45, 75, null];

  // 구독자에게 모의 이벤트를 전달한다.
  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    for (const cb of Array.from(set)) {
      try { cb(payload); } catch (err) { console.error('[mock-api]', event, err); }
    }
  }

  function clearTimers() { for (const t of timers) clearTimeout(t); timers = []; }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  // 설정 패치를 중첩 객체에 반영한다.
  function mergeDeep(target, patch) {
    if (!patch || typeof patch !== 'object') return target;
    for (const [k, v] of Object.entries(patch)) {
      const isObj = v && typeof v === 'object' && !Array.isArray(v);
      const tObj = target[k] && typeof target[k] === 'object' && !Array.isArray(target[k]);
      if (isObj && tObj) mergeDeep(target[k], v);
      else target[k] = clone(v);
    }
    return target;
  }

  // 오늘 기준 offset일 뒤의 YYYY-MM-DD 문자열을 만든다.
  function isoDay(offset) {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  const settings = {
    user: { id: 'user-demo', name: '나', nickname: '동료A' },
    persona: { speech: 'banmal' },
    engine: { kind: 'opencode' },
    opencode: { path: '', model: '', allowedProviders: [], transport: 'auto', maxCallsPerMinute: 0, timeoutSec: 180 },
    llm: { baseUrl: 'https://llm.example.internal/v1', model: 'internal-chat-v1', temperature: 0.3, maxTokens: 2048, timeoutSec: 60, maxContextChars: 24000, toolMode: 'auto' },
    pet: { character: params.get('character') || 'sprout', name: '', x: 1200, y: 620, size: Number(params.get('size')) || 150, alwaysOnTop: true, lowPower: params.get('lowPower') === '1', dnd: false, visible: true, reactions: true },
    shortcut: { enabled: true, quick: 'Control+Alt+M' },
    care: { enabled: true },
    proactive: { enabled: true, morning: '08:50', evening: '17:30', quietStart: '19:00', quietEnd: '08:00', maxPerHour: 3 },
    capabilities: { todo: true, memory: true, feed: true, files: true, clipboard: false, window: false, apps: false, team: true, connections: true, computer: false, features: true },
    features: { off: [], on: [], aiPerDay: 30 }, ledger: { store: 'folder', everyMin: 3, collect: true, auto: ['p1'] },
    packs: { enabled: ['ce'] },
    files: { allowedDirs: ['C:\\work\\고객A_자료'] },
    folder: { run: true, trust: true, scope: 'pick', places: [] },
    mail: { folder: 'C:\\work\\메일함', extensions: ['.eml'], everyMin: 10 },
    team: { dir: '\\\\share.example.internal\\ce-team' },
    computer: { mode: 'off', adapter: 'windows', urlHosts: [], apps: [], tasks: true },
    app: { autostart: false, firstRunDone: params.get('wizard') === '1' ? false : params.get('firstRun') !== '0', theme: 'light' }
  };

  const policy = {
    defaults: { llm: { baseUrl: 'https://llm.example.internal/v1' } },
    locked: { 'proactive.maxPerHour': 3, 'computer.adapter': 'windows' }
  };

  const packPreview = {
    active: ['ce'], terms: { customer: '고객', issue: '이슈' }, issues: [],
    items: [
      { id: 'ce', label: 'CE 업무', description: '고객 문의와 팀 공유 이슈 정리를 도와줘.' },
      { id: 'general', label: '일반 사무', description: '자료 요약, 회의 후속 작업, 업무 문서 초안을 도와줘.' }
    ],
    starters: [
      ['오늘 마감인 할 일부터 정리해 줘', 'todo'], ['방금 먹인 자료 핵심만 3줄로 요약해 줘', 'feed'],
      ['고객A 문의에 보낼 답변 초안 같이 써볼래?'], ['이번 주 팀에 공유할 만한 이슈를 골라줘', 'feed']
    ].map(([text, needs]) => ({ label: text, text: text, needs: needs }))
  };

  let todos = [
    { id: 'todo-0', title: '고객A 야간 재부팅 로그 요약 회신', note: '', due: isoDay(-1), customer: '고객A', status: 'open', feedId: 'feed-1', createdAt: new Date(Date.now() - 98000000).toISOString(), doneAt: null },
    { id: 'todo-1', title: '고객A 장비 로그 분석 결과 회신하기', note: '', due: isoDay(0), customer: '고객A', status: 'open', feedId: 'feed-1', createdAt: new Date(Date.now() - 18000000).toISOString(), doneAt: null },
    { id: 'todo-4', title: '주간 공유 안건 메모 정리', note: '', due: isoDay(0), customer: '', status: 'open', feedId: null, createdAt: new Date(Date.now() - 12000000).toISOString(), doneAt: null },
    { id: 'todo-2', title: '고객B 정기점검 체크리스트 정리', note: '', due: isoDay(2), customer: '고객B', status: 'open', feedId: null, createdAt: new Date(Date.now() - 72000000).toISOString(), doneAt: null },
    { id: 'todo-3', title: '주간 이슈 요약 공유 확인', note: '', due: isoDay(-2), customer: '고객A', status: 'done', feedId: null, createdAt: new Date(Date.now() - 172800000).toISOString(), doneAt: new Date(Date.now() - 36000000).toISOString() }
  ];

  let feeds = [
    {
      id: 'feed-1', title: '[고객A] 펌웨어 v2.4 업데이트 후 재부팅 문의.eml', source: '메일 폴더', kind: 'mail',
      text: '안녕하세요, 고객A 담당자입니다.\n어제 펌웨어 v2.4 적용 뒤 센서 모듈이 간헐적으로 재부팅됩니다.\n재현 시각은 야간 배치 직후 02:10경이며 로그 파일 일부를 전달드립니다.\n목요일 오전까지 원인 확인 부탁드립니다.',
      meta: { size: 1840 }, createdAt: new Date(Date.now() - 10800000).toISOString()
    },
    {
      id: 'feed-2', title: '고객B_점검메모.txt', source: '끌어놓기', kind: 'file',
      text: '고객B 2호기 온도 센서 보정값 확인 완료.\n다음 정기점검 때 예비 케이블 2세트 지참 필요.\n점검 결과표는 표로 요약해서 전달 요청.',
      meta: { size: 420 }, createdAt: new Date(Date.now() - 93600000).toISOString()
    }
  ];

  let memories = [['style', '보고서는 결론부터 세 줄로'], ['preference', '표보다 문장을 좋아함'], ['fact', '내 담당 고객은 고객A'], ['fact', '고객A 보고서는 결론부터 3줄 요약 선호'], ['skill', '1. 로그를 받는다\n2. 보정값과 견준다\n3. 결과를 적는다', '로그 점검'], ['work', '고객A 로그 회신']].map(([kind, text, title], i) => ({ id: 'mem-' + (i + 1), kind, text, title: title || '' }));
  let chatMessages = [];
  let focusState = { active: false, minutes: 0, label: '', startedAt: null, endsAt: null };
  let careState = { stage: 1, stageLabel: STAGE_LABELS[1], points: 14, nextAt: STAGE_NEXT[1], days: 3 };
  let mockClipboard = '안녕하세요, 고객A 담당자입니다.\n어제 전달드린 펌웨어 v2.4 로그 검토 진행 상황 공유 부탁드립니다.\n내일 오전 10시 전까지 회신 가능하실까요?';

  // 오늘 카드 응답을 현재 할 일·집중·새싹 상태로 즉시 계산한다.
  function buildTodayItem() {
    const now = new Date();
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    const h = now.getHours();
    const greeting = h < 12 ? '좋은 아침이야! 오늘도 천천히 해보자.' : h < 18 ? '안녕! 지금 필요한 것부터 같이 정리해 볼까?' : '오늘 하루도 고생 많았어. 남은 일만 가볍게 챙겨볼까?';
    const dateLabel = (now.getMonth() + 1) + '월 ' + now.getDate() + '일 (' + days[now.getDay()] + ')';
    const todayKey = isoDay(0);
    const open = todos.filter((t) => t.status !== 'done');
    const overdue = [], todayList = [], upcoming = [];
    for (const item of open) {
      const due = item.due ? String(item.due).slice(0, 10) : '';
      if (due && due < todayKey) overdue.push(item);
      else if (due === todayKey) todayList.push(item);
      else upcoming.push(item);
    }
    return {
      greeting: greeting, dateLabel: dateLabel,
      overdue: clone(overdue), today: clone(todayList), upcoming: clone(upcoming),
      openCount: open.length, focus: clone(focusState), care: clone(careState)
    };
  }

  // 마크다운 요소를 포함한 모의 답변을 만든다.
  function buildMockReply(userText, usedFeeds) {
    if (/영어/.test(userText)) {
      return 'Hello,\n\nThank you for sharing the firmware v2.4 reboot logs. We are reviewing the 02:10 batch window and will send an update before Thursday morning.\n\nBest regards,';
    }
    const feedNote = usedFeeds.length
      ? '붙여 준 **' + usedFeeds.map((f) => f.title).join(', ') + '** 기준으로 정리했어!'
      : '요청한 **' + userText.slice(0, 28) + '** 정리해 봤어!';
    return [
      feedNote, '',
      '- **고객A** 펌웨어 v2.4 재부팅 건은 오늘 안에 회신해야 해.',
      '- 참고 문서는 `고객A_로그요약.txt` 기준으로 확인했어.',
      '- 사내 가이드: [내부 안내서](https://llm.example.internal/guide)', '',
      '| 고객 | 할 일 | 기한 |', '|---|---|---|',
      '| 고객A | 펌웨어 v2.4 재부팅 회신 | 오늘 |',
      '| 고객B | 정기점검 체크리스트 정리 | 2일 뒤 |', '',
      '```text', '상태: 확인 완료 (브라우저 미리보기)', '```'
    ].join('\n');
  }

  // 모의 답변을 짧은 조각으로 나눠 스트리밍한다.
  function streamText(session, fullText, extraFinal) {
    const chunks = fullText.match(/.{1,22}/gs) || [fullText];
    chunks.forEach((chunk, idx) => {
      timers.push(setTimeout(() => {
        emit('chat:event', { type: 'delta', text: chunk });
        if (idx === chunks.length - 1) {
          chatMessages.push({ role: 'assistant', content: fullText, createdAt: new Date().toISOString() });
          emit('chat:event', Object.assign({ type: 'final', content: fullText }, extraFinal || {}));
          emit('pet:state', { state: 'success', bubble: { text: '정리 다 했어!', actions: [], ttlMs: 2200 } });
          timers.push(setTimeout(() => emit('pet:state', { state: 'idle', bubble: null }), 2200));
        }
      }, 30 * (idx + 1)));
    });
  }

  // 즉시 답, 오류, 도구 칩, 승인 카드, 스트리밍 흐름을 흉내 낸다.
  function simulateReply(userText, session, feedIds) {
    clearTimers();
    const ids = Array.isArray(feedIds) ? feedIds.slice(0, 3) : [];
    const usedFeeds = ids.map((id) => feeds.find((f) => f.id === id)).filter(Boolean);

    if (/오류 테스트|실패 테스트/.test(userText)) {
      emit('chat:event', { type: 'start', session: session });
      timers.push(setTimeout(() => emit('chat:event', { type: 'error', message: '잠깐 연결이 끊겼어. 다시 해볼래?' }), 240));
      return;
    }
    if (/할 일(로)? 추가|할 일에 추가/.test(userText)) {
      const title = userText.replace(/할 일(로|에)?\s*추가.*$/, '').trim() || '새 할 일';
      const item = { id: 'todo-' + (seq++), title: title, note: '', due: isoDay(0), customer: '', status: 'open', feedId: ids[0] || null, createdAt: new Date().toISOString(), doneAt: null };
      todos.unshift(item);
      emit('data:changed', { kind: 'todo' });
      const content = '할 일에 바로 적어뒀어: **' + title + '**';
      chatMessages.push({ role: 'assistant', content: content, createdAt: new Date().toISOString() });
      emit('chat:event', { type: 'start', session: session });
      timers.push(setTimeout(() => emit('chat:event', { type: 'final', content: content, instant: true, undo: { todoId: item.id } }), 60));
      return;
    }
    if (/오늘 할 일|할 일 보여/.test(userText)) {
      const open = todos.filter((t) => t.status !== 'done');
      const content = open.length ? '지금 남은 할 일이 ' + open.length + '개야.\n' + open.slice(0, 5).map((t) => '- ' + t.title).join('\n') : '오늘 남은 할 일이 없어!';
      chatMessages.push({ role: 'assistant', content: content, createdAt: new Date().toISOString() });
      emit('chat:event', { type: 'start', session: session });
      timers.push(setTimeout(() => emit('chat:event', { type: 'final', content: content, instant: true }), 60));
      return;
    }
    const callId = 'call-' + (seq++);
    const needsExternal = /이슈|공유|저장|보내/.test(userText) && !/초안|요약|영어/.test(userText);
    const needsSensitive = /클립보드|화면/.test(userText);
    const sources = (usedFeeds.length ? usedFeeds : feeds.slice(0, 1)).map((f) => ({ id: f.id, title: f.title }));
    emit('pet:state', { state: 'think', bubble: null });
    emit('chat:event', { type: 'start', session: session });
    emit('chat:event', { type: 'reasoning' });
    timers.push(setTimeout(() => {
      emit('pet:state', { state: 'work', bubble: null });
      emit('chat:event', { type: 'tool', callId: callId, name: needsExternal ? 'team_share' : 'feed_search', label: needsExternal ? '팀 이슈 초안 준비 중' : '먹인 자료 살펴보는 중', status: 'running', summary: '' });
    }, 240));
    timers.push(setTimeout(() => {
      if (needsExternal || needsSensitive) {
        const aprId = 'apr-' + (seq++);
        pendingApproval = { id: aprId, session: session, callId: callId };
        emit('pet:state', { state: 'think', bubble: null });
        emit('chat:event', {
          type: 'approval', id: aprId, risk: needsExternal ? 'external' : 'sensitive',
          title: needsExternal ? '팀 공유 폴더에 이슈 올리기' : '클립보드 글자 읽기',
          body: needsExternal ? '고객: 고객A\n분류: 기술문의 (중요도: 높음)\n제목: 펌웨어 v2.4 적용 후 센서 모듈 간헐 재부팅\n요약: 야간 배치 직후 02:10경 재현됨.\n가림 확인: 이메일 1건 자동 가림 완료.' : '지금 복사돼 있는 클립보드 글자를 한 번 읽어올게.',
          confirmLabel: needsExternal ? '이대로 공유해 줘' : '이대로 해줘', allowSession: needsSensitive
        });
      } else {
        emit('chat:event', { type: 'tool', callId: callId, name: 'feed_search', label: '먹인 자료 살펴보기', status: 'done', summary: '관련 자료 ' + sources.length + '건' });
        streamText(session, buildMockReply(userText, usedFeeds), { sources: sources });
      }
    }, 600));
  }

  root.cemong = {
    pet: {
      setHitRegions: async () => ({ ok: true }), dragStart: async () => ({ ok: true }), dragEnd: async () => ({ ok: true }),
      chat: async () => { root.cemong.app.open('chat'); return { ok: true, open: true }; }, menu: async () => { emit('pet:state', { state: 'guide', bubble: { text: '메뉴는 앱에서 열려! 대화나 설정을 바로 열어볼래?', actions: [{ id: 'open_chat', label: '대화 열기' }, { id: 'open_settings', label: '설정' }], ttlMs: 6000 } }); return { ok: true }; },
      bubbleAction: async (id) => { if (id === 'open_settings') root.cemong.app.open('settings'); else if (id === 'open_chat') root.cemong.app.open('chat'); emit('pet:state', { state: 'idle', bubble: null }); return { ok: true }; },
      dragHover: async (on) => { emit('pet:state', { state: on ? 'listen' : 'idle', bubble: null }); return { ok: true }; }
    },
    chat: {
      prepare: async () => ({ ok: true }),
      send: async ({ text, session, feedIds }) => {
        chatMessages.push({ role: 'user', content: text, extra: feedIds && feedIds.length ? { feedIds: feedIds.slice(0, 3) } : undefined, createdAt: new Date().toISOString() });
        simulateReply(text, session || 'main', feedIds);
        return { ok: true };
      },
      stop: async () => { clearTimers(); pendingApproval = null; emit('chat:event', { type: 'stopped' }); emit('pet:state', { state: 'idle', bubble: null }); return { ok: true }; },
      history: async () => ({ ok: true, items: clone(chatMessages) }),
      clear: async () => { clearTimers(); chatMessages = []; return { ok: true }; },
      typing: async (on) => { if (on) emit('pet:state', { state: 'listen', bubble: null }); return { ok: true }; }
    },
    today: { get: async () => ({ ok: true, item: buildTodayItem() }) },
    focus: {
      start: async ({ minutes, label } = {}) => {
        const mins = Math.max(1, Math.min(180, Number(minutes) || 25));
        focusState = { active: true, minutes: mins, label: String(label || '집중 시간'), startedAt: new Date().toISOString(), endsAt: new Date(Date.now() + mins * 60000).toISOString() };
        emit('focus:changed', clone(focusState));
        emit('pet:state', { state: 'focus', bubble: null });
        return { ok: true, item: clone(focusState) };
      },
      stop: async () => {
        focusState = { active: false, minutes: 0, label: '', startedAt: null, endsAt: null };
        emit('focus:changed', clone(focusState));
        emit('pet:state', { state: 'idle', bubble: null });
        return { ok: true, item: clone(focusState) };
      },
      get: async () => ({ ok: true, item: clone(focusState) })
    },
    care: {
      get: async () => ({ ok: true, item: clone(careState) }),
      pat: async () => {
        careState.points += 2;
        const stage = careState.points >= 75 ? 4 : careState.points >= 45 ? 3 : careState.points >= 25 ? 2 : careState.points >= 10 ? 1 : 0;
        careState.stage = stage;
        careState.stageLabel = STAGE_LABELS[stage];
        careState.nextAt = STAGE_NEXT[stage];
        emit('care:changed', clone(careState));
        emit('pet:state', { state: 'pat', bubble: null });
        return { ok: true, item: clone(careState) };
      }
    },
    quick: {
      open: async () => { emit('quick:open', { source: 'menu' }); return { ok: true }; },
      close: async () => ({ ok: true }),
      resize: async (heightPx) => ({ ok: true, height: Number(heightPx) || 0 }),
      clipboard: async () => ({ ok: true, text: mockClipboard, truncated: false })
    },
    approval: {
      respond: async (id, decision) => {
        emit('chat:event', { type: 'approval_closed', id: id, decision: decision });
        if (!pendingApproval || pendingApproval.id !== id) return { ok: true };
        const p = pendingApproval;
        pendingApproval = null;
        const denied = decision === 'deny';
        emit('chat:event', { type: 'tool', callId: p.callId, name: 'action', label: denied ? '요청된 작업' : '승인된 작업', status: denied ? 'denied' : 'done', summary: denied ? '취소됨' : '확인 완료' });
        streamText(p.session, denied ? '알겠어, 실행하지 않고 멈췄어. 다른 방법으로 도와줄까?' : '짜잔! 승인해 준 대로 처리하고 확인까지 마쳤어.');
        return { ok: true };
      }
    },
    feed: {
      addText: async ({ text, title, source }) => {
        const item = { id: 'feed-' + (seq++), title: title || text.slice(0, 24).replace(/\s+/g, ' '), source: source || '붙여넣기', kind: 'text', text: text, meta: { size: text.length }, createdAt: new Date().toISOString() };
        feeds.unshift(item);
        emit('data:changed', { kind: 'feed' });
        return { ok: true, item: clone(item) };
      },
      addPicture: async () => root.cemong.feed.addFiles([{ name: '캡처한 그림' }]).then((r) => ({ ok: true, item: r.items[0] })),
      addFiles: async (fileList) => {
        const added = Array.from(fileList || []).map((f) => {
          const item = { id: 'feed-' + (seq++), title: f.name || '자료 파일', source: '끌어놓기', kind: 'file', text: '(미리보기) ' + (f.name || '파일') + ' 내용을 읽었어.', meta: { size: f.size || 0 }, createdAt: new Date().toISOString() };
          feeds.unshift(item);
          return item;
        });
        emit('data:changed', { kind: 'feed' });
        return { ok: true, items: clone(added) };
      },
      list: async ({ query, limit } = {}) => {
        const q = (query || '').trim().toLowerCase();
        const filtered = q ? feeds.filter((f) => f.title.toLowerCase().includes(q) || f.text.toLowerCase().includes(q)) : feeds;
        return { ok: true, items: clone(filtered.slice(0, limit || 50)) };
      },
      get: async (id) => {
        const found = feeds.find((f) => f.id === id); return found ? { ok: true, item: clone(found) } : { ok: false, error: '그 자료를 못 찾았어. 목록을 새로고침해 봐.' };
      },
      remove: async (id) => { feeds = feeds.filter((f) => f.id !== id); emit('data:changed', { kind: 'feed' }); return { ok: true }; }
    },
    todo: {
      list: async ({ status } = {}) => ({ ok: true, items: clone(status && status !== 'all' ? todos.filter((t) => t.status === status) : todos) }),
      add: async (todo) => {
        const item = { id: 'todo-' + (seq++), title: todo.title || '', note: todo.note || '', due: todo.due || null, customer: todo.customer || '', status: 'open', feedId: todo.feedId || null, createdAt: new Date().toISOString(), doneAt: null };
        todos.unshift(item); emit('data:changed', { kind: 'todo' });
        return { ok: true, item: clone(item) };
      },
      update: async (id, patch) => {
        const item = todos.find((t) => t.id === id);
        if (!item) return { ok: false, error: '그 할 일을 못 찾았어.' };
        Object.assign(item, patch);
        item.doneAt = patch.status === 'done' ? new Date().toISOString() : (patch.status === 'open' ? null : item.doneAt);
        emit('data:changed', { kind: 'todo' });
        return { ok: true, item: clone(item) };
      },
      remove: async (id) => { todos = todos.filter((t) => t.id !== id); emit('data:changed', { kind: 'todo' }); return { ok: true }; }
    },
    memory: {
      list: async () => ({ ok: true, items: clone(memories) }),
      add: async ({ text }) => { const item = { id: 'mem-' + (seq++), text: text, title: '', kind: 'fact' }; memories.unshift(item); emit('data:changed', { kind: 'memory' }); return { ok: true, item: clone(item) }; }, update: async (id, text) => { const item = memories.find((m) => m.id === id); item.text = text; return { ok: true, item: clone(item) }; },
      remove: async (id) => { memories = memories.filter((m) => m.id !== id); emit('data:changed', { kind: 'memory' }); return { ok: true }; }
    },
    team: {
      status: async () => ({ ok: true, connected: Boolean(settings.team.dir), dir: settings.team.dir, name: 'CE팀 공유 보드', categories: ['기술문의', '일정', '품질', '요청', '기타'], customers: ['고객A', '고객B'], broken: 0 }),
      list: async () => ({ ok: true, issues: [], me: settings.user.id }),
      overview: async () => ({ ok: true, overview: {}, me: settings.user.id }),
      draft: async () => ({ ok: true, issue: {}, hits: [], by: 'rule' }),
      preview: async (issue) => ({ ok: true, issue: issue, hits: [], errors: [] }),
      share: async () => ({ ok: true, verified: true }), update: async () => ({ ok: true }), withdraw: async () => ({ ok: true }), weekly: async () => ({ ok: true, markdown: '' })
    },
    settings: {
      get: async () => ({ ok: true, item: clone(settings), hasApiKey: apiKeySaved, packs: clone(packPreview) }),
      set: async (patch) => {
        if (params.get('shortcutFail') === '1' && patch && patch.shortcut && patch.shortcut.quick) {
          return { ok: false, error: '이 단축키는 다른 프로그램이 쓰고 있어서 등록하지 못했어. 다른 키를 골라줘.' };
        }
        mergeDeep(settings, patch);
        emit('settings:changed', clone(settings));
        return { ok: true, item: clone(settings), packs: clone(packPreview) };
      },
      setApiKey: async (key) => { apiKeySaved = Boolean(key && String(key).trim()); return { ok: true, saved: apiKeySaved }; },
      testLlm: async () => (!settings.llm.baseUrl || !settings.llm.baseUrl.startsWith('http'))
        ? { ok: false, error: '사내 AI 주소 형식이 올바르지 않아. https:// 로 시작하는 주소를 넣어줘.' }
        : { ok: true, message: '사내 AI(' + settings.llm.model + ')랑 잘 연결됐어!' },
      pickFolder: async (purpose) => ({ ok: true, path: { allowedDir: 'C:\\work\\고객B_자료', mail: 'C:\\work\\메일함_보관', team: '\\\\share.example.internal\\ce-team' }[purpose] || 'C:\\work\\선택폴더' }),
      policy: async () => ({ ok: true, item: clone(policy) })
    },
    sight: { status: async () => ({ ok: true, on: settings.pictures?.show !== false, model: 'corp/vision', label: '사내 LLM API', sure: true }), test: async () => ({ ok: true, message: 'corp/vision이(가) 시험 그림을 제대로 읽었어!' }) },
    fit: { status: async () => ({ ok: true, level: 'full', measured: Boolean(settings.opencode.model), running: false, text: settings.opencode.model ? '도구를 잘 다뤄서 모든 도구를 그대로 쓰게 해 뒀어.' : '' }), measure: async () => ({ ok: true }) },
    opencode: { inspect: async () => ({ ok: true, version: '2.3.2', path: '' }), models: async () => ({ ok: true, items: ['corp/glm-5.3', 'corp/glm-5.3-flash'] }), stats: async () => ({ ok: false }), pick: async () => ({ ok: false }), login: async () => ({ ok: true }), find: async () => ({ ok: true, version: '2.3.2', state: params.get('ai') || (settings.opencode.model ? 'ready' : 'choose'), error: '모델이 안 보여.', model: 'corp/glm-5.3', outside: false, fixed: false, others: [{ model: 'corp/glm-5.3-flash', outside: false }, { model: 'openai/gpt-x', outside: true }] }),
      connect: async (model) => { mergeDeep(settings, { opencode: { model: model, allowedProviders: [model.split('/')[0]] } }); return { ok: true, message: '연결됐어!' }; } },
    app: {
      open: async (screen) => { console.info('[mock-api] app.open:', screen); return { ok: true }; },
      info: async () => ({ ok: true, name: 'CE몽', version: '0.8.0', mock: true, privacy: { removed: { 이름: 12, 전화번호: 3 }, refused: 1 } }),
      exportData: async () => ({ ok: true, path: 'C:\\work\\cemong-backup.json' }),
      wipeData: async () => { todos = []; feeds = []; memories = []; chatMessages = []; emit('data:changed', { kind: 'all' }); return { ok: true }; },
      close: async () => ({ ok: true }),
      copy: async (text) => {
        if (navigator.clipboard && navigator.clipboard.writeText) { try { await navigator.clipboard.writeText(text); } catch (_) { /* 무시 */ } }
        return { ok: true };
      }
    },
    on: (event, cb) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(cb);
      return () => { const s = listeners.get(event); if (s) s.delete(cb); };
    }
  };

  setTimeout(() => {
    emit('pet:layout', { vertical: params.get('vertical') === 'down' ? 'down' : 'up', size: settings.pet.size, lowPower: settings.pet.lowPower });
    emit('pet:state', { state: 'greet', bubble: { text: '왔어?! 오늘도 같이 해보자! 나를 누르면 대화창이 열려.', actions: [{ id: 'open_chat', label: '대화 열기' }, { id: 'open_settings', label: '설정' }], ttlMs: 9000 } });
  }, 140);

  root.CEmongMock = { emit: emit, clone: clone, getSettings: () => settings, setClipboard: (t) => { mockClipboard = String(t || ''); } };
})(window);
