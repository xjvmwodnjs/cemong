/* 대화창 자료 붙이기 칩(최대 10개, 읽는 중·실패 상태, 빠른 버튼 4개)과 다음 말 줄 세우기(1개) */
(function (root) {
  'use strict';

  const MAX_ATTACH_FEEDS = 10; // agent/prefetch.js의 MAX_FEEDS와 같다
  const QUICK_ACTIONS = [
    { label: '3줄 요약', prompt: '붙인 자료 핵심만 3줄로 요약해 줘.' },
    { label: '할 일 뽑기', prompt: '붙인 자료에서 내가 해야 할 일을 뽑아줘.' },
    { label: '답장 초안', prompt: '붙인 자료에 보낼 답장 초안을 써줘.' },
    { label: '영어로', prompt: '붙인 자료 내용을 자연스러운 영어로 옮겨줘.' }
  ];

  // 붙인 자료 칩과 1개 대기 줄을 관리하는 컨트롤러를 만든다.
  function createAttachController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const api = opts.api;
    const trayEl = opts.trayEl;
    const chipsEl = opts.chipsEl;
    const actionsEl = opts.actionsEl;
    const queueBarEl = opts.queueBarEl;
    const queueTextEl = opts.queueTextEl;
    const glance = opts.glance || null; // 한눈에 보기(chat-glance.js)

    let seq = 1;
    let attached = [];
    let queued = null;

    // 입력창 위 자료 칩(읽는 중·준비됨·실패)과 빠른 요청 버튼 4개를 그린다.
    function renderTray() {
      if (!trayEl || !chipsEl || !actionsEl) return;
      ui.clear(chipsEl);
      ui.clear(actionsEl);
      const readyIds = attached.filter((f) => f.status === 'ready').map((f) => f.id);
      if (glance) glance.draw(readyIds);
      if (attached.length === 0) {
        trayEl.classList.add('hidden');
        return;
      }
      trayEl.classList.remove('hidden');

      for (const item of attached) {
        const cls = 'attach-chip' + (item.status === 'loading' ? ' is-loading' : item.status === 'error' ? ' is-error' : '');
        const chip = ui.el('span', { className: cls });
        if (item.status === 'loading') {
          chip.appendChild(ui.el('span', { className: 'dot-pulse', 'aria-hidden': 'true' }));
          chip.appendChild(ui.el('span', { className: 'attach-chip-title', text: item.title + ' 읽는 중...' }));
        } else if (item.status === 'error') {
          chip.appendChild(ui.icon('alert', 13));
          chip.appendChild(ui.el('span', { className: 'attach-chip-title', text: item.title + ' · ' + item.error }));
        } else {
          chip.appendChild(ui.icon('file', 13));
          chip.appendChild(ui.el('span', { className: 'attach-chip-title', text: item.title }));
        }
        if (item.status !== 'loading') {
          chip.appendChild(ui.el('button', {
            type: 'button',
            className: 'attach-chip-remove',
            'aria-label': item.title + ' 붙이기 빼기',
            title: '빼기',
            onClick: () => {
              attached = attached.filter((x) => x.key !== item.key);
              renderTray();
            }
          }, ui.icon('close', 12)));
        }
        chipsEl.appendChild(chip);
      }

      const ready = attached.filter((f) => f.status === 'ready');
      if (ready.length > 0) {
        actionsEl.classList.remove('hidden');
        for (const act of glance ? glance.asks(readyIds, QUICK_ACTIONS) : QUICK_ACTIONS) {
          actionsEl.appendChild(ui.el('button', {
            type: 'button',
            className: 'btn btn-sm attach-quick-btn',
            text: act.label,
            onClick: () => opts.onQuickPrompt && opts.onQuickPrompt(act.prompt)
          }));
        }
      } else {
        actionsEl.classList.add('hidden');
      }
    }

    // 준비된 자료 칩을 한도 안에서 붙인다.
    function attachReadyItems(items) {
      let overflow = false;
      for (const item of items || []) {
        if (!item || !item.id) continue;
        if (attached.some((x) => x.status === 'ready' && x.id === item.id)) continue;
        const readyCount = attached.filter((x) => x.status === 'ready').length;
        if (readyCount >= MAX_ATTACH_FEEDS) {
          overflow = true;
          continue;
        }
        attached.push({ key: 'f-' + (seq++), id: item.id, title: item.title || '자료', status: 'ready' });
      }
      if (overflow && opts.onToast) {
        opts.onToast('자료는 한 번에 ' + MAX_ATTACH_FEEDS + '개까지 붙일 수 있어. 나머지는 자료 탭에 넣어 뒀어.');
      }
      renderTray();
    }

    // 전송할 준비된 자료를 꺼내고 트레이에서 비운다.
    function takeReadyFeeds() {
      const ready = attached
        .filter((f) => f.status === 'ready')
        .slice(0, MAX_ATTACH_FEEDS)
        .map((f) => ({ id: f.id, title: f.title }));
      attached = attached.filter((f) => f.status !== 'ready');
      renderTray();
      return ready;
    }

    // 파일을 먹여 칩으로 붙이고, 읽는 중·실패 상태를 분명히 보여준다.
    async function ingestFiles(files) {
      if (!files || files.length === 0 || !api || !api.feed) return;
      const list = Array.from(files);
      const loadKey = 'load-' + (seq++);
      const label = list.length === 1 ? (list[0].name || '파일') : (list[0].name || '파일') + ' 외 ' + (list.length - 1) + '개';
      attached.push({ key: loadKey, title: label, status: 'loading' });
      renderTray();

      const res = await api.feed.addFiles(list); // 떨어뜨린 목록(FileList)을 그대로 넘기면 건너가면서 비어 버린다. 꼭 배열로 넘긴다
      attached = attached.filter((x) => x.key !== loadKey);
      if (!res || res.ok === false) {
        const errMsg = (res && res.error) || '파일을 못 읽었어';
        attached.push({ key: 'err-' + (seq++), title: label, status: 'error', error: errMsg });
        renderTray();
        if (opts.onToast) opts.onToast(errMsg, 'error');
        return;
      }
      const items = Array.isArray(res.items) ? res.items : (res.item ? [res.item] : []);
      attachReadyItems(items);
      if (opts.onToast && Array.isArray(res.errors) && res.errors.length) opts.onToast(res.errors.length + '개는 못 담았어: ' + res.errors[0], 'error');
      if (opts.onFeedsChanged) opts.onFeedsChanged();
    }

    // 화면을 캡처해 붙여넣은 그림. 파일로 남기지 않고 글자와 내용만 읽는다.
    async function pastePictures(files) {
      for (const file of Array.from(files).slice(0, MAX_ATTACH_FEEDS)) await ingestPicture(file);
    }
    async function ingestPicture(file) {
      if (!/^image\//.test(file.type) || !api.feed.addPicture) { await ingestFiles([file]); return; }
      const loadKey = 'load-' + (seq++);
      attached.push({ key: loadKey, title: '캡처한 그림', status: 'loading' });
      renderTray();
      const res = await api.feed.addPicture(file, await file.arrayBuffer());
      attached = attached.filter((x) => x.key !== loadKey);
      if (res && res.onDisk) { await ingestFiles([file]); return; } // 탐색기에서 복사한 그림 파일
      if (res && res.ok && res.item) attachReadyItems([res.item]);
      else { attached.push({ key: 'err-' + (seq++), title: '캡처한 그림', status: 'error', error: (res && res.error) || '그림을 못 읽었어' }); renderTray(); }
      if (opts.onFeedsChanged) opts.onFeedsChanged();
    }

    // 긴 글 붙여넣기나 끌어온 글을 자료로 먹여 칩으로 붙인다.
    async function ingestText(text, source, label) {
      if (!text || !api || !api.feed) return false;
      const loadKey = 'load-' + (seq++);
      attached.push({ key: loadKey, title: label || '붙여넣은 글', status: 'loading' });
      renderTray();

      const res = await api.feed.addText({ text: text, title: '', source: source || 'paste' });
      attached = attached.filter((x) => x.key !== loadKey);
      if (!res || res.ok === false) {
        const errMsg = (res && res.error) || '자료로 못 먹였어';
        attached.push({ key: 'err-' + (seq++), title: label || '글', status: 'error', error: errMsg });
        renderTray();
        if (opts.onToast) opts.onToast(errMsg, 'error');
        return false;
      }
      if (res.item) attachReadyItems([res.item]);
      if (opts.onFeedsChanged) opts.onFeedsChanged();
      return true;
    }

    // 줄 서기 막대(최대 1개)를 갱신한다.
    function renderQueue() {
      if (!queueBarEl || !queueTextEl) return;
      if (!queued) {
        queueBarEl.classList.add('hidden');
        queueTextEl.textContent = '';
      } else {
        const feedNote = queued.feeds.length ? ' [자료 ' + queued.feeds.length + '건]' : '';
        queueTextEl.textContent = queued.text + feedNote;
        queueBarEl.classList.remove('hidden');
      }
      if (opts.onQueueChanged) opts.onQueueChanged(Boolean(queued));
    }

    // 답하는 중 보낼 다음 말을 1개까지만 줄 세운다.
    function enqueue(text, feeds) {
      if (queued) {
        if (opts.onToast) opts.onToast('이미 1개가 줄 서 있어. 앞의 말을 취소하거나 끝난 뒤에 보내줘.');
        return false;
      }
      queued = { text: text, feeds: Array.isArray(feeds) ? feeds : [] };
      renderQueue();
      return true;
    }

    // 줄 서 있던 말을 꺼내고 막대를 비운다.
    function takeQueued() {
      const item = queued;
      queued = null;
      renderQueue();
      return item;
    }

    // 줄 선 말을 취소하고 원래 입력·자료로 돌려준다.
    function cancelQueued() {
      const item = takeQueued();
      if (item && item.feeds && item.feeds.length) attachReadyItems(item.feeds);
      return item;
    }

    return {
      attachReadyItems: attachReadyItems,
      redraw: renderTray,
      stale: () => { if (glance) glance.stale(attached.filter((f) => f.status === 'ready').map((f) => f.id)); },
      takeReadyFeeds: takeReadyFeeds,
      ingestFiles: ingestFiles,
      pastePictures: pastePictures,
      ingestText: ingestText,
      enqueue: enqueue,
      takeQueued: takeQueued,
      peekQueued: () => queued,
      cancelQueued: cancelQueued,
      hasQueued: () => Boolean(queued),
      getAttached: () => attached.slice(),
      clearQueue: () => { queued = null; renderQueue(); }
    };
  }

  const exported = {
    MAX_ATTACH_FEEDS: MAX_ATTACH_FEEDS,
    QUICK_ACTIONS: QUICK_ACTIONS,
    createAttachController: createAttachController
  };

  if (root && typeof root === 'object') root.CEmongChatAttach = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
