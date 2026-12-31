/* 소식과 기능 카드. 빈 화면에는 "새 소식 2개" 한 줄만 두고(누르면 펼침), "오늘 보기" 서랍에는 모두 펼쳐 놓는다 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'cemong.features.collapsed';
  const DEBOUNCE_MS = 300;
  const NOTE_MS = 6000;
  const WATCH_KINDS = new Set(['features', 'todo', 'feed', 'team', 'all']);
  const DEFAULT_OPEN_COUNT = 2;

  function readCollapsed(storage) {
    if (!storage || typeof storage.getItem !== 'function') return {};
    try {
      const raw = storage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeCollapsed(storage, map) {
    if (!storage || typeof storage.setItem !== 'function') return;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch (_) { /* 저장소가 막혀 있어도 화면은 계속 동작한다 */ }
  }

  function formatNewsTime(ui, iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    return sameDay ? ui.formatTime(iso) : ui.formatShortDate(iso) + ' ' + ui.formatTime(iso);
  }

  // 소식과 기능 카드를 관리한다. 보일 때만 cards()를 부르고, data:changed는 300ms 모아서 처리한다.
  function createFeaturesController(opts) {
    const o = opts || {};
    const api = o.api;
    const ui = o.ui || root.CEmongUI;
    const cardMod = o.card || root.CEmongCard;
    const storage = o.storage !== undefined ? o.storage : (typeof root.localStorage !== 'undefined' ? root.localStorage : null);
    const debounceMs = typeof o.debounceMs === 'number' ? o.debounceMs : DEBOUNCE_MS;
    const noteMs = typeof o.noteMs === 'number' ? o.noteMs : NOTE_MS;
    const emptySlot = o.emptySlot;
    const drawerSlot = o.drawerSlot;
    const todayBtn = o.todayBtn;

    let cards = [];
    let news = [];
    let collapsedMap = readCollapsed(storage);
    // 사용자가 직접 펼치거나 접은 소식 id를 세션 동안 기억한다.
    const newsExpanded = new Map();
    let folded = o.fold === true; // 빈 화면에서 한 줄로 접어 둘지
    let wanted = ''; // 메뉴나 찾기에서 고른 기능. 몇 번째든 펼쳐서 보여 준다
    // 버튼을 누르는 중이거나 결과를 보여주는 카드. 새로고침해도 다시 그리지 않고 그대로 둔다.
    const held = new Map();
    let debounceTimer = null;
    let unreadDot = null;
    let unsubs = [];
    let destroyed = false;

    const isEmptyVis = () => (typeof o.isEmptyVisible === 'function' ? Boolean(o.isEmptyVisible()) : Boolean(emptySlot && !emptySlot.classList.contains('hidden')));
    const isDrawerVis = () => (typeof o.isDrawerOpen === 'function' ? Boolean(o.isDrawerOpen()) : Boolean(drawerSlot && !drawerSlot.classList.contains('hidden')));
    const isVisible = () => isEmptyVis() || isDrawerVis();

    // "오늘 보기"에 안 본 소식 점(숫자 없음)과 aria-label 개수를 맞춘다.
    function syncUnreadDot() {
      const unread = news.filter((n) => n && !n.seen).length;
      if (o.onUnread) o.onUnread(unread);
      if (!todayBtn) return;
      if (!unreadDot) {
        unreadDot = ui.el('span', { className: 'today-unread-dot hidden', 'aria-hidden': 'true' });
        todayBtn.appendChild(unreadDot);
      }
      unreadDot.classList.toggle('hidden', unread <= 0);
      todayBtn.classList.toggle('has-unread', unread > 0);
      todayBtn.setAttribute('aria-label', unread > 0 ? '오늘 보기 (안 본 소식 ' + unread + '개)' : '오늘 보기');
    }

    function isCardExpanded(item, index) {
      const key = item.feature || item.id;
      if (key === wanted) return true;
      if (Object.prototype.hasOwnProperty.call(collapsedMap, key)) {
        return !collapsedMap[key];
      }
      return index < DEFAULT_OPEN_COUNT;
    }

    function isNewsExpanded(item) {
      if (newsExpanded.has(item.id)) return newsExpanded.get(item.id);
      return !item.seen;
    }

    async function markSeen(id) {
      if (!id) return;
      const target = news.find((n) => n && n.id === id);
      if (target) target.seen = true;
      syncUnreadDot();
      if (api && api.features && typeof api.features.seen === 'function') {
        try { await api.features.seen(id); } catch (_) { /* 무시 */ }
      }
    }

    async function pressButton(feature, button, newsId) {
      if (!api || !api.features || typeof api.features.press !== 'function') {
        return { ok: false, error: '지금은 버튼을 누를 수 없어.' };
      }
      const payload = { feature: feature, button: button.id, value: button.value ?? '' };
      if (newsId) payload.news = newsId;
      const res = await api.features.press(payload);
      if (res && res.ok !== false) {
        if (button.id === 'dismiss' && newsId) {
          news = news.filter((n) => n.id !== newsId);
          newsExpanded.delete(newsId);
          held.delete('news:' + newsId);
          syncUnreadDot();
          render();
        } else if (newsId) {
          const hit = news.find((n) => n.id === newsId);
          if (hit && !hit.seen) markSeen(newsId);
        }
      }
      return res;
    }

    // 카드를 그리고, 버튼을 누르면 결과를 볼 때까지 그 카드를 붙잡아 둔다.
    function keepable(key, kind, title, make, run) {
      if (held.has(key)) return held.get(key).node;
      const node = make({
        onBack: () => { held.delete(key); render(); refresh(); },
        onPress: async (btn) => {
          const mine = { node: node, kind: kind };
          held.set(key, mine);
          // 그 사이 다른 버튼을 눌렀으면 나중 것이 붙잡고 있으므로 놓지 않는다.
          const release = () => { if (held.get(key) === mine) { held.delete(key); if (!destroyed) scheduleRefresh(); } };
          let res = null;
          try { res = await run(btn); } finally {
            // 제목이 다른 카드는 결과라서 닫을 때까지, 한 줄 안내와 오류는 읽을 동안만 둔다. 제목이 같으면 새 목록으로 충분하다.
            const result = res && res.ok !== false && res.card && res.card.title !== title;
            if (!result && (!res || res.text || res.ok === false)) setTimeout(release, noteMs);
            else if (!result) release();
          }
          return res;
        }
      });
      return node;
    }
    // 목록에서 빠졌어도 결과를 보고 있는 카드는 남긴다.
    const heldOnly = (kind, keys) => [...held].filter(([key, h]) => h.kind === kind && !keys.includes(key)).map(([, h]) => h.node);

    function buildSectionContent() {
      const lostNews = heldOnly('news', news.map((n) => 'news:' + n.id));
      const lostCards = heldOnly('card', cards.map((c) => 'card:' + (c.feature || c.id)));
      const hasNews = news.length + lostNews.length > 0;
      const hasCards = cards.length + lostCards.length > 0;
      if (!hasNews && !hasCards) return [];

      const parts = [];
      if (hasNews) {
        const newsGroup = ui.el('div', { className: 'feat-group feat-news-group' },
          ui.el('div', { className: 'feat-group-head' },
            ui.el('span', { className: 'feat-group-title', text: '소식' })
          )
        );
        for (const item of news) {
          const expanded = isNewsExpanded(item);
          const cardData = item.card || { title: item.text || item.label || '소식', text: item.text || '' };
          const cardEl = keepable('news:' + item.id, 'news', cardData.title, (hooks) => cardMod.render(cardData, Object.assign({
            ui: ui,
            variant: 'news',
            badge: item.label || '',
            meta: formatNewsTime(ui, item.at),
            collapsible: true,
            expanded: expanded,
            toggleClass: 'fnews-toggle',
            dataset: { newsId: item.id },
            onToggle: (nextOpen) => {
              newsExpanded.set(item.id, nextOpen);
              if (nextOpen && !item.seen) markSeen(item.id);
            }
          }, hooks)), (btn) => pressButton(item.feature, btn, item.id));
          newsGroup.appendChild(cardEl);
        }
        for (const node of lostNews) newsGroup.appendChild(node);
        parts.push(newsGroup);
      }

      if (hasCards) {
        const cardsGroup = ui.el('div', { className: 'feat-group feat-cards-group' });
        cards.forEach((item, index) => {
          const key = item.feature || item.id;
          const cardEl = keepable('card:' + key, 'card', item.title, (hooks) => cardMod.render(item, Object.assign({
            ui: ui,
            collapsible: true,
            expanded: isCardExpanded(item, index),
            toggleClass: 'fcard-toggle',
            dataset: { featureId: key },
            onToggle: (nextOpen) => {
              collapsedMap = Object.assign({}, collapsedMap, { [key]: !nextOpen });
              writeCollapsed(storage, collapsedMap);
            }
          }, hooks)), (btn) => pressButton(item.feature, btn, null));
          cardsGroup.appendChild(cardEl);
        });
        for (const node of lostCards) cardsGroup.appendChild(node);
        parts.push(cardsGroup);
      }

      return parts;
    }

    // 접어 둔 빈 화면에 놓는 한 줄. 새 소식이 있으면 그것부터, 없으면 카드가 있다고만 알린다.
    function foldLine() {
      const unread = news.filter((n) => !n.seen);
      if (!unread.length && !cards.length) return null;
      const text = unread.length ? '새 소식 ' + unread.length + '개' : '비서가 챙긴 것 ' + cards.length + '개';
      const sub = unread.length ? unread[0].text || unread[0].label : cards.slice(0, 3).map((c) => c.title).join(', ');
      return ui.el('button', { type: 'button', className: 'feat-fold', onClick: () => { folded = false; render(); } },
        ui.icon(unread.length ? 'bell' : 'sparkles', 15), ui.el('span', { className: 'feat-fold-main' }, ui.el('span', { className: 'feat-fold-title', text: text }), ui.el('span', { className: 'feat-fold-sub', text: sub })), ui.icon('next', 14));
    }

    function renderInto(slot) {
      if (!slot) return;
      ui.clear(slot);
      if (folded && slot === emptySlot && !held.size) {
        const line = foldLine();
        slot.classList.toggle('hidden', !line);
        if (line) slot.appendChild(line);
        return;
      }
      const nodes = buildSectionContent();
      slot.classList.toggle('hidden', nodes.length === 0);
      for (const n of nodes) slot.appendChild(n);
    }

    function render() {
      if (emptySlot && isEmptyVis()) renderInto(emptySlot);
      else if (emptySlot && news.length === 0 && cards.length === 0) {
        ui.clear(emptySlot);
        emptySlot.classList.add('hidden');
      }
      if (drawerSlot && isDrawerVis()) renderInto(drawerSlot);
    }

    // 같은 순간에 여러 곳에서 불러도 한 번만 읽는다.
    let soon = null;
    function refresh() {
      soon = soon || Promise.resolve().then(() => { soon = null; return load(); });
      return soon;
    }
    async function load() {
      if (destroyed || !api || !api.features) return;
      const visible = isVisible();
      try {
        const newsTask = typeof api.features.news === 'function' ? api.features.news() : Promise.resolve(null);
        const cardsTask = visible && typeof api.features.cards === 'function' ? api.features.cards() : Promise.resolve(null);
        const [newsRes, cardsRes] = await Promise.all([newsTask, cardsTask]);
        if (destroyed) return;
        if (newsRes && newsRes.ok !== false && Array.isArray(newsRes.items)) news = newsRes.items;
        if (cardsRes && cardsRes.ok !== false && Array.isArray(cardsRes.items)) cards = cardsRes.items;
        syncUnreadDot();
        if (visible) render();
      } catch (_) { /* 일시 실패는 기존 표시를 유지한다 */ }
    }

    function scheduleRefresh() {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        refresh();
      }, debounceMs);
    }

    // 말풍선 "볼래"로 온 features:show 처리: 대화 중이어도 서랍을 열고 그 소식으로 스크롤한 뒤 seen을 부른다.
    async function showNews(id) {
      if (destroyed) return;
      if (id) newsExpanded.set(id, true);
      folded = false;
      if (typeof o.onOpenDrawer === 'function') o.onOpenDrawer();
      await refresh();
      if (destroyed) return;
      const activeSlot = isDrawerVis() ? drawerSlot : emptySlot;
      if (activeSlot && id) {
        const target = findNewsNode(activeSlot, id);
        if (target && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      if (id) await markSeen(id);
    }

    // 메뉴나 찾기에서 고른 기능의 카드로 간다. 지금 보여 줄 것이 없으면 false.
    async function showCard(feature) {
      wanted = feature; folded = false;
      if (typeof o.onOpenDrawer === 'function') o.onOpenDrawer();
      await refresh();
      if (destroyed || !cards.some((c) => (c.feature || c.id) === feature)) return false;
      const slot = isDrawerVis() ? drawerSlot : emptySlot;
      const node = Array.from(slot.querySelectorAll('.fcard')).find((n) => n.dataset.featureId === feature);
      if (node && node.scrollIntoView) node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return Boolean(node);
    }

    function findNewsNode(rootNode, id) {
      if (typeof rootNode.querySelector === 'function') {
        const found = rootNode.querySelector('[data-news-id="' + String(id).replace(/"/g, '\\"') + '"]');
        if (found) return found;
      }
      if (typeof rootNode.findAll === 'function') {
        return rootNode.findAll((n) => n.dataset && n.dataset.newsId === id)[0] || null;
      }
      return null;
    }

    if (api && typeof api.on === 'function') {
      unsubs.push(api.on('data:changed', (p) => {
        if (p && p.kind && !WATCH_KINDS.has(p.kind)) return;
        scheduleRefresh();
      }));
      unsubs.push(api.on('features:show', (p) => {
        showNews(p && p.id);
      }));
    }

    function destroy() {
      destroyed = true;
      clearTimeout(debounceTimer);
      for (const off of unsubs) if (typeof off === 'function') off();
      unsubs = [];
    }

    return {
      refresh: refresh,
      render: render,
      showNews: showNews,
      showCard: showCard,
      unfold: () => { folded = false; },
      fold: () => { folded = o.fold === true; wanted = ''; },
      destroy: destroy
    };
  }

  const exported = {
    STORAGE_KEY: STORAGE_KEY,
    DEBOUNCE_MS: DEBOUNCE_MS,
    createFeaturesController: createFeaturesController
  };
  if (root && typeof root === 'object') root.CEmongChatFeatures = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
