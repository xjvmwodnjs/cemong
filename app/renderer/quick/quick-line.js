/* 빠른 창의 "#과제 한 줄": 과제를 고르고, 팀에 저장될 글 그대로를 본 뒤, 엔터를 한 번 더 눌러야 보관함에 넣는다. AI를 부르지 않는다 */
(function (root) {
  'use strict';

  const WAIT_MS = 130;
  const KIND_LABELS = { progress: '진행', decision: '결정', result: '결과', meeting: '회의', risk: '위험', ask: '요청', milestone: '마일스톤', note: '메모' };
  const isLine = (value) => /^\s*#/.test(String(value || ''));

  function createQuickLine({ ui, api, input, box, resize = () => {}, act = () => {}, waitMs = WAIT_MS }) {
    const ledger = (api && api.ledger) || {};
    const { el } = ui;
    let turn = 0; // 늦게 온 답이 새로 친 글을 덮지 않게 한다
    let timer = null;
    let picks = [];
    let at = 0;
    let ready = null; // 미리보기로 보여 준 글. 지금 칸의 글과 같을 때만 넣을 수 있다
    let armed = false; // 엔터를 한 번 눌러 "한 번 더"를 기다리는 중
    let busy = false;
    const show = (...nodes) => { ui.clear(box); for (const n of nodes) if (n) box.appendChild(n); box.classList.toggle('hidden', !nodes.length); resize(); };
    const say = (text, error) => el('p', { className: `ql-say${error ? ' is-error' : ''}`, text });
    const button = (text, onClick, cls = 'btn btn-sm') => el('button', { type: 'button', className: cls, text, onClick });
    const masked = (text) => String(text || '').split(/(\[[^\]\n]{1,14}\])/).map((part, i) => (part ? el('span', { className: i % 2 ? 'ql-mask' : '', text: part }) : null)).filter(Boolean);
    const reset = () => { ready = null; armed = false; picks = []; at = 0; };
    function clear() { clearTimeout(timer); turn += 1; reset(); show(); }

    // 글자를 칠 때마다 불린다. '#'으로 시작하지 않으면 평소의 빠른 창이다.
    function update() {
      clearTimeout(timer);
      turn += 1;
      reset();
      if (!isLine(input.value)) { if (!box.classList.contains('hidden')) show(); return false; }
      timer = setTimeout(() => { void look(); }, waitMs);
      return true;
    }

    async function look() {
      const mine = (turn += 1);
      const value = input.value;
      const part = value.replace(/^\s*#/, '');
      let found = null;
      let line = null;
      try { [found, line] = await Promise.all([ledger.complete(part), ledger.parse(value)]); } catch { found = { ok: false }; }
      if (mine !== turn) return;
      if (!found || !found.ok) { show(say((found && found.error) || '팀 보관함에 물어보지 못했어.', true), button('설정 열기', () => api.app && api.app.openSettings('team'))); return; }
      const chosen = line && line.project;
      const typing = found.items.length > 0 && !(chosen && /\s$/.test(value));
      if (typing) { picks = found.items; at = 0; drawPicks(); return; }
      if (chosen) { drawPreview(line, value); return; }
      const all = await ledger.complete('');
      if (mine !== turn) return;
      picks = (all && all.items) || [];
      if (picks.length) drawPicks((line && line.error) || '어느 과제인지 골라 줘.');
      else show(say('아직 과제가 없어. 팀 보관함에서 하나 만들어 볼래?'), button('팀 보관함 열기', () => api.app && api.app.open('team')));
    }

    function drawPicks(note = '어느 과제에 남길까? 위아래로 고르고 엔터') {
      show(say(note), el('div', { className: 'ql-picks', role: 'listbox', 'aria-label': '과제 고르기' }, picks.map((p, i) => el('button', {
        type: 'button', role: 'option', tabindex: '-1', className: `ql-pick${i === at ? ' is-on' : ''}`, 'aria-selected': String(i === at), onClick: () => choose(p)
      }, el('strong', { text: p.name }), p.customer ? el('span', { text: p.customer }) : null))));
    }
    function choose(p) {
      // 이미 적은 내용이 있으면 살려 두고 과제 이름만 바꿔 끼운다.
      const rest = /^\s*#\S*\s+(.*)$/.exec(input.value);
      const squash = (v) => String(v).replace(/\s+/g, '').toLowerCase();
      const keep = rest && !squash(p.name).includes(squash(input.value.replace(/^\s*#/, ''))) ? rest[1] : '';
      input.value = `#${p.name} ${keep}`;
      input.focus();
      update();
    }

    function drawPreview(line, value) {
      const item = line.item || {};
      const head = el('div', { className: 'ql-head' }, el('span', { className: 'badge', text: line.project.name }));
      if (!line.ok) {
        const empty = !(item.title || item.text);
        show(head, say(empty ? '이제 남길 말을 적어 줘. 예: 위험: 장비 점검으로 금요일까지 밀릴 듯' : line.error || '이 글은 담을 수 없어.', !empty));
        return;
      }
      ready = { value, item, project: line.project };
      head.appendChild(el('span', { className: 'badge badge-cream', text: KIND_LABELS[item.kind] || item.kind }));
      if (item.due) head.appendChild(el('span', { className: 'badge badge-cream', text: `${Number(item.due.slice(5, 7))}/${Number(item.due.slice(8, 10))}까지` }));
      const text = item.text && item.text !== item.title ? item.text : item.title;
      show(head, el('p', { className: 'ql-text' }, masked(text)), line.removed ? say(`개인정보 ${line.removed}곳을 가렸어. 팀에는 이대로만 남아.`) : null,
        el('div', { className: 'ql-foot' }, button(armed ? '엔터 한 번 더 누르면 넣을게' : '보관함에 넣기', () => { void put(); }, 'btn btn-primary btn-sm')));
    }

    async function put() {
      if (!ready || busy || ready.value !== input.value) return;
      const { value, project } = ready;
      busy = true;
      let r = null;
      try { r = await ledger.addLine(value); } catch { r = { ok: false, error: '넣지 못했어. 다시 한 번 눌러 줄래?' }; }
      busy = false;
      if (!r || !r.ok) { armed = false; show(say((r && r.error) || '넣지 못했어.', true), button('다시 해 보기', () => { void look(); })); return; }
      clearTimeout(timer);
      turn += 1;
      reset();
      if (input.value === value) input.value = '';
      act('munch');
      const done = say(r.said || '보관함에 넣었어!');
      const undo = button('되돌리기', async () => {
        undo.disabled = true;
        const e = await ledger.erase(r.id).catch(() => null);
        if (!e || !e.ok) { undo.disabled = false; done.textContent = (e && e.error) || '되돌리지 못했어. 다시 해 볼래?'; return; }
        show(say('방금 넣은 기록을 거뒀어.'));
      });
      show(done, r.waiting ? say(r.note || '저장소에 연결되면 보낼게.') : null, el('div', { className: 'ql-foot' },
        button('한 줄 더', () => { input.value = `#${project.name} `; input.focus(); update(); }),
        button('볼래', () => { if (ledger.show) void ledger.show({ record: r.id }); }), undo));
      input.focus();
    }

    // 엔터: 고르는 중이면 고르고, 미리보기가 있으면 한 번은 확인, 한 번 더 누르면 넣는다.
    async function enter() {
      if (picks.length) { choose(picks[at]); return; }
      if (!ready || ready.value !== input.value) { clearTimeout(timer); await look(); }
      if (!ready) return;
      if (armed) { await put(); return; }
      armed = true;
      drawPreviewAgain();
    }
    function drawPreviewAgain() { const b = box.querySelectorAll('.btn-primary')[0]; if (b) b.textContent = '엔터 한 번 더 누르면 넣을게'; resize(); }

    // 과제를 고르는 동안의 위아래·탭. 처리했으면 true.
    function key(e) {
      if (!picks.length) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + picks.length) % picks.length; drawPicks(); }
      else if (e.key === 'Tab' && !e.shiftKey) choose(picks[at]);
      else return false;
      e.preventDefault();
      return true;
    }

    return { update, enter, key, clear, put, look, active: () => isLine(input.value), open: () => !box.classList.contains('hidden') };
  }

  const exported = { createQuickLine, isLine };
  if (root && typeof root === 'object') root.CEmongQuickLine = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
