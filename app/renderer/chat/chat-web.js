/* 뒤에서 하는 웹의 상태 줄. 무엇을 보고 있는지 알려 주고, 막히면 "창 볼래?" 하고 묻는다. "보기"를 누르면 하던 페이지가 그대로 나온다(main의 web/) */
(function (root) {
  'use strict';

  // 지금 모습에 맞는 말과 단추. 단추는 [이름, 하는 일, 강조]
  function lineOf(v) {
    const at = v.title || v.host || '웹 페이지';
    if (!v.on) return null;
    if (v.shown && v.need && v.need.why === 'login') return { text: '창에서 로그인해 줘. 끝나면 내가 알아서 이어 할게.', buttons: [['창 숨기기', 'hide']] };
    if (v.shown) return { text: '창에서 직접 보는 중이야. 다 했으면 눌러 줘.', buttons: [['다 했어, 이어서 해 줘', 'resume', true], ['창 숨기기', 'hide']] };
    // 로그인: 기억해 둔 것이 있으면 누르기만, 없으면 작은 창에 한 번만 적기. 적는 창은 대화창과 따로다(main의 logins/)
    if (v.need && v.need.offer) return { ask: true, text: v.need.text, buttons: [['응, 들어가 줘', 'login.use', true], ['다른 계정으로', 'login.now'], ['창에서 직접', 'show'], ['그만하기', 'stop']] };
    if (v.need && v.need.can) return { ask: true, text: v.need.text, buttons: [[v.need.pin ? 'PIN 적기' : v.need.old ? '새로 적기' : '여기서 로그인', 'login.now', true], ['창에서 직접', 'show'], ['그만하기', 'stop']] };
    if (v.need) return { ask: true, text: v.need.text, buttons: [['보기', 'show', true], ['그만하기', 'stop']] };
    if (v.running) return { busy: true, name: at, text: v.doing || '보는 중', buttons: [['보기', 'show'], ['멈추기', 'stop']] };
    return { name: at, text: '뒤에 열어 뒀어', buttons: [['보기', 'show'], ['닫기', 'stop']] };
  }

  function createWebController(opts) {
    const { api, ui, slot } = opts;
    let busy = false; let last = '';
    async function press(what) {
      if (busy) return;
      busy = true;
      const res = await (what.startsWith('login.') ? api.login[what.slice(6)]() : api.web[what]());
      busy = false;
      if (res && res.ok === false) opts.onToast(res.error || '지금은 할 수 없어.', 'error');
    }
    function draw(v) {
      const line = lineOf(v || { on: false }); const key = JSON.stringify(line);
      if (key === last) return; // 걸음마다 같은 모습으로 다시 그리면 누르려던 단추가 바뀐다
      last = key; ui.clear(slot);
      slot.classList.toggle('hidden', !line); slot.classList.toggle('is-ask', Boolean(line && line.ask)); slot.classList.toggle('is-busy', Boolean(line && line.busy));
      if (!line) return;
      slot.appendChild(ui.el('span', { className: 'folder-name' }, ui.icon('globe', 14), line.name ? ui.el('span', { className: 'folder-name-text', text: line.name, title: v.host || '' }) : null));
      slot.appendChild(ui.el('span', { className: 'folder-how', text: line.text }));
      slot.appendChild(ui.el('span', { className: 'folder-more' }, ...line.buttons.map(([text, what, main]) => ui.el('button', { type: 'button', className: 'btn btn-sm ' + (main ? 'btn-primary' : 'btn-ghost'), text: text, onClick: () => press(what) }))));
    }
    if (!api || !api.web) return { draw: draw };
    if (api.on) api.on('web:state', draw);
    api.web.state().then((r) => { if (r && r.ok) draw(r.item); });
    return { draw: draw };
  }

  const exported = { createWebController: createWebController, lineOf: lineOf };
  if (root && typeof root === 'object') root.CEmongChatWeb = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
