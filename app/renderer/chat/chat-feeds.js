/* 자료 탭: 먹인 자료 목록과 찾기, 하나를 열어 읽고 물어보기 */
(function (root) {
  'use strict';

  const KINDS = { mail: ['메일', 'mail'], chat: ['대화', 'chat'], text: ['글', 'file'], file: ['파일', 'file'] };
  const kindOf = (kind) => KINDS[kind] || ['자료', 'file'];
  const SEARCH_FROM = 8; // 몇 개 없을 때는 찾는 칸이 자리만 차지한다
  const shape = () => root.CEmongShape || require('../shared/shape');
  const pile = () => root.CEmongPile || require('../shared/pile');

  function createFeedsController(opts) {
    const { ui, api, menu, search, list, browse, view } = opts;
    const toast = opts.onToast || (() => {});
    const now = opts.now || (() => new Date());
    const holder = ui.el('div', { className: 'pile' });
    // 찾는 칸은 위에 따로 있다(제목뿐 아니라 글 전체를 메인에서 찾는다).
    const rows = pile().createPile({ ui: ui, holder: holder, rowOf: row, findable: false, facetOf: (f) => kindOf(f.kind)[0], groupsOf: (items) => shape().bySince(items, (f) => (f.createdAt ? new Date(f.createdAt) : null), now()) });
    let issueTerm = '이슈';
    let openId = null;
    let late = null; // 안 보이는 동안에는 미뤄 두었다가 그린다
    let round = 0;
    let timer = null;

    function draw(paint) { if (opts.isVisible()) { late = null; paint(); } else late = paint; }
    const whenOf = (iso) => { const day = ui.formatShortDate(iso); return day === ui.formatShortDate(new Date().toISOString()) ? ui.formatTime(iso) : day; };

    async function load() {
      if (!api || !api.feed) return;
      const mine = round += 1;
      const query = (search.value || '').trim();
      const res = await api.feed.list({ query: query, limit: 200 });
      if (mine !== round) return;
      if (res && res.ok !== false && !query) {
        const count = (res.items || []).length;
        if (opts.onCount) opts.onCount(count);
        opts.searchBox.classList.toggle('hidden', count < SEARCH_FROM);
      }
      draw(() => render(res, query));
    }

    function render(res, query) {
      ui.clear(list);
      const note = (text) => list.appendChild(ui.el('p', { className: 'sub-empty', text: text }));
      if (!res || res.ok === false) { note((res && res.error) || '자료를 못 불러왔어. 잠시 뒤 다시 확인해 봐.'); return; }
      const items = res.items || [];
      if (!items.length) { note(query ? '"' + query + '"에 맞는 자료가 없어. 다른 낱말로 찾아볼래?' : '아직 자료가 없어. 문서, 메일, PDF, 캡처한 그림을 여기에 끌어다 놔 봐. 내가 읽어 둘게!'); return; }
      rows.set(items);
      list.appendChild(holder);
    }

    function row(item) {
      const [label, icon] = kindOf(item.kind);
      return ui.el('button', { type: 'button', className: 'feed-row', onClick: () => open(item.id) },
        ui.el('span', { className: 'feed-icon', title: label }, ui.icon(icon, 16)),
        ui.el('span', { className: 'feed-main' },
          ui.el('span', { className: 'feed-title', text: item.title || '제목 없는 자료' }),
          ui.el('span', { className: 'feed-snippet', text: (item.text || '').replace(/\s+/g, ' ').slice(0, 90) })),
        ui.el('span', { className: 'feed-when', text: item.createdAt ? whenOf(item.createdAt) : label }));
    }

    function back() {
      openId = null;
      view.classList.add('hidden');
      browse.classList.remove('hidden');
      ui.clear(view);
    }

    async function open(id) {
      if (!api || !api.feed) return;
      const res = await api.feed.get(id);
      if (!res || res.ok === false || !res.item) { toast((res && res.error) || '자료를 못 열었어.', 'error'); return; }
      openId = id;
      const item = res.item;
      const [label] = kindOf(item.kind);
      const pick = { id: item.id, title: item.title || '자료' };
      const more = ui.el('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '더 보기', title: '더 보기', onClick: () => menu.show(more, [
        { icon: 'team', label: issueTerm + ' 초안 만들기', desc: '올리기 전에 먼저 보여 줄게', onClick: () => opts.onIssue(item) },
        { icon: 'trash', label: '지우기', danger: true, onClick: () => remove(item) }
      ], { ui: ui, label: '자료 더 보기', doc: opts.doc }) }, ui.icon('more', 18));
      ui.clear(view);
      view.appendChild(ui.el('div', { className: 'feed-view-head' },
        ui.el('button', { type: 'button', className: 'btn btn-ghost btn-icon', 'aria-label': '자료 목록으로', title: '목록으로', onClick: back }, ui.icon('back', 17)),
        ui.el('div', { className: 'feed-view-name' },
          ui.el('h3', { className: 'feed-view-title', text: item.title || '제목 없는 자료' }),
          ui.el('p', { className: 'feed-view-meta', text: [label, item.source, item.createdAt && whenOf(item.createdAt)].filter(Boolean).join(' · ') })),
        more));
      view.appendChild(ui.el('pre', { className: 'feed-view-body', tabindex: '0', text: item.text || '' }));
      view.appendChild(ui.el('div', { className: 'feed-view-foot' },
        ui.el('button', { type: 'button', className: 'btn btn-primary', text: '이걸로 물어보기', onClick: () => { back(); opts.onAsk(pick); } }),
        ui.el('button', { type: 'button', className: 'btn', text: '3줄 요약', onClick: () => { back(); opts.onSay('붙인 자료 핵심만 3줄로 요약해 줘.', [pick]); } })));
      browse.classList.add('hidden');
      view.classList.remove('hidden');
    }

    async function remove(item) {
      const res = await api.feed.remove(item.id);
      if (res && res.ok === false) { toast(res.error || '자료를 못 지웠어.', 'error'); return; }
      back();
      ui.toastUndo(toast, '자료를 지웠어.', res && res.undo);
      load();
    }

    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 120); });

    return {
      load: load,
      open: open,
      shown: () => { if (late) draw(late); },
      back: () => { if (!openId) return false; back(); return true; },
      setIssueTerm: (value) => { issueTerm = value; }
    };
  }

  const exported = { createFeedsController: createFeedsController };
  if (root && typeof root === 'object') root.CEmongChatFeeds = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
