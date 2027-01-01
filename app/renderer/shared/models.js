/* 모델(AI) 바꾸기. 답이 늦거나 막히면 "바꿔서 이어 할까?" 단추를, "더 보기"에는 고르는 목록을 보여 준다. 이름은 늘 main이 그때 불러온 목록에서 온다(opencode/choices.js) */
(function (root) {
  'use strict';

  // 이 PC에서 첫 글자가 나오기까지 걸린 시간을 쉬운 말로. 써 본 적이 없으면 빈 글
  const secs = (ms) => (ms > 0 ? '보통 ' + Math.max(1, Math.round(ms / 1000)) + '초' : '');
  function paceOf(ms) { return ms > 0 ? secs(ms) + ' 뒤 답해' : ''; }
  function aboutOf(m) { return [m.now ? '지금 쓰는 중' : '', m.bad ? '조금 전에 막혔어' : paceOf(m.firstMs), m.picture ? '그림용' : ''].filter(Boolean).join(' · '); }

  // 바꿔서 이어 하기 한 줄. opts: { ui, api, ev({ swap, message }), ask(묻는 말), onUsed(name), onToast }
  function swapRow(opts) {
    const { ui, api, ev } = opts;
    if (!ev || !ev.swap || !ev.swap.length || !api || !api.models) return null;
    const row = ui.el('div', { className: 'swap-row', role: 'group', 'aria-label': '다른 AI로 바꾸기' }, ui.el('span', { className: 'swap-ask', text: opts.ask || '다른 AI로 바꿔서 이어 할까?' }));
    const buttons = ev.swap.map((m) => ui.el('button', { type: 'button', className: 'btn btn-sm swap-btn', title: paceOf(m.firstMs) || null, onClick: () => use(m) }, ui.icon('refresh', 13), ui.el('span', { text: m.name }), m.firstMs > 0 ? ui.el('span', { className: 'swap-pace', text: secs(m.firstMs) }) : null));
    async function use(m) {
      for (const b of buttons) b.disabled = true;
      const res = await api.models.use(m.id);
      if (res && res.ok) { opts.onUsed(res.name || m.name); return; }
      for (const b of buttons) b.disabled = false;
      if (opts.onToast) opts.onToast((res && res.error) || 'AI를 바꾸지 못했어.', 'error');
    }
    for (const b of buttons) row.appendChild(b);
    return row;
  }

  // "더 보기"의 AI 바꾸기. 줄에는 지금 쓰는 이름을 적고, 누르면 고르는 목록이 열린다
  function createPicker(opts) {
    const { ui, api, line, anchor, menu } = opts;
    const note = line.querySelector('.menu-desc');
    const call = async (force) => (api && api.models ? api.models.list(force) : { ok: false });
    const named = (r) => { const m = (r.items || []).find((x) => x.now); return m ? m.name : String(r.now || '').split('/').slice(1).join('/'); };
    async function refresh() {
      const r = await call(false).catch(() => null);
      const on = Boolean(r && r.ok && r.on && !r.locked);
      line.classList.toggle('hidden', !on);
      if (on) note.textContent = '지금은 ' + named(r);
      return on ? r : null;
    }
    async function choose(m) {
      if (m.now) return;
      const res = await api.models.use(m.id);
      if (res && res.ok) { opts.onToast(res.name + '(으)로 바꿨어. 하던 이야기는 그대로 이어져.'); refresh(); } else opts.onToast((res && res.error) || 'AI를 바꾸지 못했어.', 'error');
    }
    async function open(force) {
      const r = await call(force).catch(() => null);
      if (!r || !r.ok) { opts.onToast((r && r.error) || '고를 수 있는 AI를 불러오지 못했어.', 'error'); return; }
      const talk = (r.items || []).filter((m) => !m.picture || m.now);
      const rows = talk.map((m) => ({ icon: m.now ? 'check' : 'sparkles', label: m.name, desc: aboutOf(m), on: m.now, onClick: () => choose(m) }));
      if (talk.length < 2) rows.push(ui.el('p', { className: 'menu-note', text: '지금은 다른 AI가 안 보여. 회사에서 허락한 곳의 AI만 나와.' }));
      rows.push(ui.el('div', { className: 'menu-line', 'aria-hidden': 'true' }), { icon: 'refresh', label: '다시 불러오기', onClick: () => open(true) });
      menu.show(anchor, rows, { ui: ui, label: 'AI 바꾸기', align: 'right' });
    }
    line.addEventListener('click', () => open(false));
    return { refresh: refresh, open: open };
  }

  const exported = { swapRow: swapRow, createPicker: createPicker, paceOf: paceOf, aboutOf: aboutOf };
  if (root && typeof root === 'object') root.CEmongModels = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
