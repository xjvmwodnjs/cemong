/* 모두 찾기(Ctrl+K): 할 일·자료·대화·과제·할 수 있는 일·설정을 한 칸에서. 아무것도 안 적었으면 지난 대화를 보여 준다. */
(function (root) {
  'use strict';

  const seek = (typeof require === 'function' && require('../shared/seek')) || root.CEmongSeek;
  const WAIT_MS = 140;
  const ICONS = { todos: 'check', feeds: 'file', chats: 'chat', projects: 'folder', records: 'team', peers: 'chat', can: 'sparkles', places: 'settings' };

  function whenLabel(ui, iso) {
    if (!iso) return '';
    const day = ui.formatShortDate(iso);
    return day === ui.formatShortDate(new Date().toISOString()) ? ui.formatTime(iso) : day;
  }

  function createFindController(opts) {
    const { ui, api, overlay, places } = opts;
    const doc = opts.doc || root.document;
    const toast = opts.onToast || (() => {});
    const waitMs = opts.waitMs === undefined ? WAIT_MS : opts.waitMs;
    let isOpen = false;
    let round = 0;
    let timer = null;
    let input = null; let list = null; let rows = []; let at = -1;
    let asking = false; // "모두 지우기"를 한 번 더 묻는 중
    let pending = false; // 적은 말의 결과가 아직 안 왔다. 앞서 찾은 것을 열지 않는다

    function mark(next) {
      if (rows[at]) rows[at].node.classList.remove('is-at');
      at = rows.length ? (next + rows.length) % rows.length : -1;
      if (!rows[at]) return;
      rows[at].node.classList.add('is-at');
      if (rows[at].node.scrollIntoView) rows[at].node.scrollIntoView({ block: 'nearest' });
    }

    function pick(run) { close(); run(); }

    // 한 줄. { icon, title, sub, when, run, del }
    function line(it) {
      const node = ui.el('div', { className: 'find-row' },
        ui.el('button', { type: 'button', className: 'find-go', onClick: () => pick(it.run) },
          ui.el('span', { className: 'find-icon' }, ui.icon(it.icon, 15)),
          ui.el('span', { className: 'find-main' }, ui.el('span', { className: 'find-title', text: it.title }), it.sub ? ui.el('span', { className: 'find-sub', text: it.sub }) : null),
          it.when ? ui.el('span', { className: 'find-when', text: it.when }) : null),
        it.del ? ui.el('button', { type: 'button', className: 'btn btn-ghost btn-icon find-del', 'aria-label': it.title + ' 지우기', title: '지우기', onClick: it.del }, ui.icon('trash', 13)) : null);
      rows.push({ node: node, run: it.run });
      return node;
    }
    function group(label, items) {
      if (!items.length) return;
      list.appendChild(ui.el('section', { className: 'find-group' }, ui.el('h3', { className: 'find-group-title', text: label }), ...items.map(line)));
    }
    const note = (text) => list.appendChild(ui.el('p', { className: 'sub-empty', text: text }));
    function reset() { ui.clear(list); rows = []; at = -1; }

    async function showPast(mine) {
      const res = api && api.past ? await api.past.list({ limit: 200 }) : { ok: true, items: [] };
      if (mine !== round || !isOpen) return;
      reset();
      const items = (res && res.items) || [];
      if (!res || res.ok === false) { note((res && res.error) || '지난 대화를 못 불러왔어.'); return; }
      if (!items.length) { note('아직 지난 대화가 없어. "새 대화"를 누르면 지금 대화가 여기에 들어와.'); return; }
      group('지난 대화', items.map((c) => ({ icon: 'chat', title: c.title, when: whenLabel(ui, c.at), run: () => opts.onOpenPast(c.id), del: () => removePast(c) })));
      list.appendChild(ui.el('div', { className: 'find-foot' }, ui.el('span', { text: '이 PC에만 있어.' }),
        ui.el('button', { type: 'button', className: 'link-btn' + (asking ? ' is-danger' : ''), text: asking ? '정말 모두 지울게' : '모두 지우기', onClick: removeAll })));
    }
    async function removePast(c) {
      const res = await api.past.remove(c.id);
      if (res && res.ok === false) toast(res.error || '못 지웠어.', 'error'); else ui.toastUndo(toast, '지난 대화를 지웠어.', res && res.undo);
      refresh();
    }
    async function removeAll() {
      if (!asking) { asking = true; refresh(); return; }
      asking = false;
      const res = await api.past.removeAll();
      if (res && res.ok === false) toast(res.error || '못 지웠어.', 'error'); else toast('지난 대화 ' + ((res && res.count) || 0) + '개를 지웠어.');
      refresh();
    }

    // 찾은 것 하나를 어디로 데려갈지
    function goes(id, it, query) {
      if (id === 'todos') return () => opts.onOpenTodo(it.id, it.status);
      if (id === 'feeds') return () => opts.onOpenFeed(it.id);
      if (id === 'chats') return () => (it.id === 'main' ? opts.onOpenChat(query) : opts.onOpenPast(it.id, query)); // 찾은 말이 있는 자리로
      if (id === 'projects') return () => api.ledger.show({ project: it.id });
      if (id === 'peers') return () => api.peers.open({ what: it.what, id: it.id }); // 그 동료나 그 질문이 있는 방으로
      return () => api.ledger.show({ record: it.id });
    }
    const sayFor = (query) => opts.examples().filter((e) => seek.hits([e.title, e.prompt], query)).slice(0, 4);
    async function showFound(query, mine) {
      const [res, setting] = await Promise.all([
        api?.find ? api.find.all({ query: query, limit: 5 }) : { ok: true, groups: [] },
        api?.tune?.peek(query)
      ]);
      if (mine !== round || !isOpen) return;
      reset();
      if (!res || res.ok === false) note((res && res.error) || '지금은 찾지 못했어.');
      for (const g of (res && res.groups) || []) {
        group(g.label + (g.total > g.items.length ? ' ' + g.total + '개 중 ' + g.items.length + '개' : ''), g.items.map((it) => ({
          icon: ICONS[g.id] || 'file', title: it.title, when: whenLabel(ui, it.at), run: goes(g.id, it, query),
          sub: [g.id === 'records' ? it.project : g.id === 'peers' ? it.alias : g.id === 'todos' && it.status === 'done' ? '끝낸 것' : '', it.snippet === it.title ? '' : it.snippet].filter(Boolean).join(' · ')
        })));
      }
      group('기능', opts.features ? opts.features(query).map((f) => ({ icon: ICONS.can, title: f.title, sub: f.sub, run: f.run })) : []);
      group('이렇게 시켜 봐', sayFor(query).map((e) => ({ icon: ICONS.can, title: e.title, sub: e.from || e.prompt, run: () => opts.onPrompt(e.prompt) })));
      const settings = places.find(query, 4).map((p) => ({ icon: ICONS.places, title: p.label, sub: p.desc, run: () => api.app.openSettings(p.id, query) }));
      const tune = setting?.item;
      if (tune) {
        const sub = tune.manual ? '설정에서 직접 바꾸기' : tune.locked ? '팀에서 정한 값' : tune.done ? '이미 적용됨' : '적용하기';
        settings.unshift({ icon: ICONS.places, title: tune.label, sub, run: async () => {
          if (tune.manual || tune.locked || tune.done) { api.app.openSettings(tune.place); return; }
          const result = await api.tune.apply(query);
          if (result.undo || result.ok) ui.toastUndo(toast, result.text, result.undo);
          else toast(result.error, 'error');
          if (!result.ok && result.place) api.app.openSettings(result.place);
        } });
      }
      group('설정', settings);
      if (res && res.ok !== false && !rows.length) note('"' + query + '"에 맞는 것이 없어. 짧은 낱말로 다시 찾아볼래?');
      list.appendChild(ui.el('div', { className: 'find-foot' }, ui.el('button', { type: 'button', className: 'link-btn', text: '"' + query.slice(0, 30) + '" 이대로 물어보기', onClick: () => pick(() => opts.onAsk(query)) })));
      if (rows.length) mark(0);
    }

    function refresh() {
      if (!isOpen) return Promise.resolve();
      const mine = round += 1;
      const query = input.value.trim();
      if (query) asking = false;
      return (query ? showFound(query, mine) : showPast(mine)).then(() => { if (mine === round) pending = false; });
    }

    // 치자마자 엔터를 눌러도 지금 적은 말의 결과를 연다.
    async function enter() {
      if (pending) { const said = input.value; clearTimeout(timer); await refresh(); if (!isOpen || pending || input.value !== said) return; }
      if (rows[at]) pick(rows[at].run);
    }

    function open() {
      if (isOpen) { input.focus(); return; }
      isOpen = true; asking = false; pending = false;
      input = ui.el('input', { type: 'text', className: 'find-input', placeholder: '무엇이든 찾기', 'aria-label': '모두 찾기', autocomplete: 'off', maxlength: '80',
        onInput: () => { pending = true; round += 1; if (rows[at]) rows[at].node.classList.remove('is-at'); at = -1; clearTimeout(timer); timer = setTimeout(refresh, waitMs); },
        onKeydown: (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mark(at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1)); }
          else if (e.key === 'Enter') { e.preventDefault(); enter(); }
        } });
      list = ui.el('div', { className: 'find-list' });
      ui.clear(overlay);
      overlay.appendChild(ui.el('div', { className: 'find-box', role: 'dialog', 'aria-modal': 'true', 'aria-label': '모두 찾기', onClick: (e) => e.stopPropagation() },
        ui.el('div', { className: 'find-head' }, ui.icon('search', 17), input,
          ui.el('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '찾기 닫기', title: '닫기 (Esc)', onClick: () => close(true) }, ui.icon('close', 15))), list));
      overlay.classList.remove('hidden');
      overlay.setAttribute('aria-hidden', 'false');
      input.focus();
      return refresh();
    }
    function close(back) {
      if (!isOpen) return;
      isOpen = false; round += 1;
      clearTimeout(timer);
      overlay.classList.add('hidden');
      overlay.setAttribute('aria-hidden', 'true');
      ui.clear(overlay);
      if (back && opts.onClosed) opts.onClosed();
    }

    overlay.addEventListener('click', () => close(true));
    doc.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || e.code === 'KeyF')) { e.preventDefault(); if (isOpen) close(true); else open(); }
    });

    return { open: open, close: close, isOpen: () => isOpen, refresh: refresh };
  }

  const exported = { createFindController: createFindController };
  if (root && typeof root === 'object') root.CEmongChatFind = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
