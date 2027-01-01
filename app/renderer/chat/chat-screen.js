/* 화면 대신 하기: "+" 메뉴의 "보고 있던 창에서 해 줘", 고른 창 표시, 처음 켤 때 한 번 묻는 말 */
(function (root) {
  'use strict';

  function createScreenController(opts) {
    const { api, ui, button, slot } = opts;
    let picked = null;   // { handle, title, app }. 말 한 번에 한 번만 쓴다
    let asking = false;

    function draw(...children) {
      ui.clear(slot);
      slot.classList.toggle('hidden', children.length === 0);
      for (const c of children) slot.appendChild(c);
      button.classList.toggle('is-on', Boolean(picked));
      button.setAttribute('aria-pressed', String(Boolean(picked)));
      const label = button.querySelector('.menu-label'); if (label) label.textContent = picked ? '고른 창 빼기' : '보고 있던 창에서 해 줘';
    }
    function clear() { picked = null; draw(); }

    // 켜는 방법은 두 가지뿐이다. 고르면 바로 저장하고 이어서 한다.
    function choices(then) {
      const pick = (direct) => async () => {
        const res = await api.settings.set({ capabilities: { computer: true }, computer: { mode: 'drive', direct: direct } });
        const got = res && res.item && res.item.computer;
        if (!res || res.ok === false || !got || got.mode !== 'drive' || got.direct !== direct) { opts.onToast('팀 설정이 막아 둔 기능이라 켤 수 없어.', 'error'); then(false); return; }
        opts.onToast(direct ? '이제 말하면 화면에서 바로 할게. 멈추려면 Esc!' : '이제 할 일을 먼저 보여 주고, 좋다고 하면 할게.');
        then(true);
      };
      return ui.el('div', { className: 'screen-choices' },
        ui.el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '응, 말하면 바로 해 줘', onClick: pick(true) }),
        ui.el('button', { type: 'button', className: 'btn btn-sm', text: '응, 할 때마다 물어보고', onClick: pick(false) }),
        ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '아니, 괜찮아', onClick: () => then(false) }));
    }

    async function toggle() {
      if (picked) { clear(); return; }
      if (asking || !api || !api.screen) return;
      asking = true; button.disabled = true;
      const res = await api.screen.front();
      asking = false; button.disabled = false;
      if (res && res.off) {
        draw(ui.el('p', { className: 'screen-line', text: '보고 있던 창에서 내가 대신 눌러 줄까? 보내기, 결재, 삭제 단추와 비밀번호는 켜 둬도 내가 누르지 않아.' }), choices((ok) => { clear(); if (ok) toggle(); }));
        return;
      }
      if (!res || !res.ok) { opts.onToast((res && res.error) || '지금 창을 못 찾았어.', 'error'); return; }
      picked = res.item;
      draw(ui.el('span', { className: 'attach-chip' }, ui.icon('screen', 13),
        ui.el('span', { className: 'attach-chip-title', text: '이 창에서 할게: ' + picked.title }),
        ui.el('button', { type: 'button', className: 'attach-chip-remove', 'aria-label': '창 고르기 취소', title: '빼기', onClick: clear }, ui.icon('close', 12))));
      opts.onPicked();
    }
    button.addEventListener('click', toggle);

    return {
      // 보낼 말에 고른 창을 달고, 고른 것은 비운다.
      tag(req) { const out = picked ? Object.assign({}, req, { screen: picked.handle }) : req; clear(); return out; },
      // 답 아래에 붙는 "켜 줄까?" 단추. 켜면 방금 한 말을 다시 한다.
      offer(row, resend) { const box = choices((ok) => { box.remove(); if (ok) resend(); }); row.appendChild(box); }
    };
  }

  const exported = { createScreenController: createScreenController };
  if (root && typeof root === 'object') root.CEmongChatScreen = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
