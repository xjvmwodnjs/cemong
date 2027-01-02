(function (root) {
  'use strict';
  const api = root.cemong.entry;
  const { el } = root.CEmongUI;
  const $ = (id) => document.getElementById(id);
  const state = $('entryState');
  const form = $('entryMain');
  const message = $('entryMessage');
  const toggle = $('entryCodeToggle');
  const logout = $('entryLogout');
  const codeForm = $('entryCodeForm');
  const code = $('entryCode');
  const failed = '잘 안 됐어. 다시 해 줘.';
  let view = { step: 'check' };
  let busy = false;
  let read = 0;
  let word, primary, painted;

  function lock() {
    for (const node of [word, primary, toggle, logout, code, $('entryCodeSend')]) {
      if (node) node.disabled = busy;
    }
  }
  function showCode(open) {
    codeForm.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) code.focus();
    else code.value = '';
  }
  function paint() {
    const names = (view.bosses || []).filter(Boolean).join(', ');
    const faces = {
      check: ['확인하고 있어'],
      login: ['회사 계정으로 들어와 줘', '회사 계정으로 로그인해 줘.', '회사 로그인'],
      new: [view.name ? `${view.name}, 처음 왔구나!` : '처음 왔구나!', names ? `관리자 ${names}에게 알림이 가.` : '관리자에게 알림이 가. 처음 켜는 서버라 관리자가 아직 없으면, 서버 담당자에게 관리자 코드를 받아 아래에 넣어 줘.', '들어가고 싶다고 알리기'],
      wait: ['관리자가 확인하고 있어', '허용되면 저절로 켜져. 이 창은 닫아도 돼.', '지금 다시 확인'],
      no: ['아직은 들어올 수 없어', names ? `관리자 ${names}에게 직접 물어봐 줘.` : '관리자에게 직접 물어봐 줘.', '다시 알리기'],
      offline: ['회사 저장 서버에 닿지 않아', '', '다시 해 보기'],
      old: ['서버를 새 판으로 바꿔야 해', '', '다시 해 보기'],
      in: ['들어왔어!']
    };
    const { step } = view;
    const [title, detail, action] = faces[step] || faces.check;
    state.replaceChildren(...[el('h1', { text: title, tabindex: '-1' }), detail ? el('p', { text: detail }) : null,
      view.note && view.note !== detail ? el('p', { text: view.note }) : null,
      step === 'check' ? el('span', { className: 'entry-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')) : null].filter(Boolean));
    if (painted !== step) {
      const focus = document.activeElement;
      const moveFocus = focus && (form.contains(focus) || codeForm.contains(focus) || focus === logout);
      word = step === 'new' ? el('textarea', { id: 'entryWord', className: 'input', maxlength: '200', rows: '2', placeholder: '예: 2그룹에서 같이 일해요' }) : null;
      primary = action ? el('button', { type: 'submit', className: 'btn btn-primary', text: action }) : null;
      form.replaceChildren(...[word && el('label', { for: 'entryWord', text: '한마디 (선택)' }), word, primary].filter(Boolean));
      if (step === 'login' || step === 'in') showCode(false);
      logout.hidden = !view.sso || step === 'login' || step === 'in';
      if (moveFocus) (busy ? state.querySelector('h1') : primary || toggle)?.focus();
      painted = step;
    }
    toggle.hidden = step === 'in';
    logout.hidden = !view.sso || step === 'login' || step === 'in';
    lock();
  }

  function accept(next) {
    if (next.step !== view.step) message.textContent = '';
    view = next;
    paint();
  }
  async function refresh(fresh) {
    const turn = ++read;
    try {
      const next = await api.view(fresh);
      if (turn === read && next.ok) accept(next);
      return next;
    } catch {
      return { ok: false, error: failed };
    }
  }
  async function run(action, waiting = '') {
    if (busy) return;
    busy = true;
    const focus = document.activeElement;
    lock();
    message.textContent = waiting;
    try {
      const result = await action();
      if (!result.ok) message.textContent = result.error || failed;
      else message.textContent = '';
    } catch {
      message.textContent = failed;
    } finally {
      busy = false;
      lock();
      if (focus && document.activeElement === document.body) {
        const stillVisible = (form.contains(focus) || (!codeForm.hidden && codeForm.contains(focus)) || (focus === logout && !logout.hidden));
        (stillVisible ? focus : primary || (!toggle.hidden && toggle))?.focus?.();
      }
    }
  }
  async function change(call) {
    const result = await call();
    if (result.ok) await refresh();
    return result;
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (view.step === 'login') void run(() => change(() => api.login()), '브라우저에서 로그인을 마치면 저절로 이어져.');
    else if (view.step === 'new' || view.step === 'no') void run(() => change(() => api.ask((word?.value || '').trim().slice(0, 200))));
    else if (primary) void run(() => refresh(true));
  });
  toggle.addEventListener('click', () => {
    if (busy) return;
    if (view.step === 'login') { message.textContent = '먼저 회사 로그인을 해 줘.'; return; }
    showCode(codeForm.hidden);
  });
  codeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (codeForm.hidden || view.step === 'login') return;
    if (code.value.trim()) void run(() => change(() => api.code(code.value.trim())));
  });
  logout.addEventListener('click', () => {
    if (!logout.hidden) void run(() => change(() => api.logout()));
  });
  root.cemong.on?.('data:changed', (e) => { if (e?.kind === 'entry') void refresh(); });
  paint();
  void run(() => refresh(true));
})(window);
