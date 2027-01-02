/* 아이디와 비밀번호를 적는 작은 창. 적은 값은 이 창에서 main으로 한 번 건너가고, 화면에서는 바로 지운다. 대화창과 다른 화면은 이 값을 모른다(main의 logins/desk.js) */
(function (root) {
  'use strict';

  const api = root.cemong && root.cemong.login;
  const ui = root.CEmongUI;
  const $ = (id) => document.getElementById(id);
  const user = $('loginUser'); const pass = $('loginPass'); const at = $('loginAt');
  const buttons = [$('btnKeep'), $('btnOnce')];
  let item = null; let busy = false;
  const show = (node, on) => node.classList.toggle('hidden', !on);
  const note = (node, text) => { node.textContent = text || ''; show(node, Boolean(text)); };
  const kind = () => (document.querySelector('input[name=kind]:checked') || {}).value || 'site';
  function peek(on) { pass.type = on ? 'text' : 'password'; $('btnPeek').textContent = on ? '가리기' : '보이기'; $('btnPeek').setAttribute('aria-pressed', String(on)); }
  function lock(on, text) { busy = on; for (const b of document.querySelectorAll('button:not(#btnCancel), input')) b.disabled = on; $('btnKeep').textContent = on && text ? text : words().keep; }
  const words = () => (item && item.mode === 'now' ? { keep: '기억해 두고 로그인' } : { keep: item && item.had ? '이걸로 바꾸기' : '기억해 두기' });

  // 고른 종류에 맞춰: 이 사이트만이면 주소가 꼭 있어야 하고, 사내 계정과 포털은 나중에 물어봐도 된다
  function shape() {
    if (!item) return;
    show($('rowAt'), item.mode === 'keep' && !item.origin && !item.had);
    at.placeholder = kind() === 'site' ? '사이트 주소를 붙여 넣어 줘' : '몰라도 돼. 처음 로그인할 때 물어볼게';
  }
  function draw(got) {
    if (!got || !got.ok) { note($('loginError'), '지금은 적을 로그인이 없어. 이 창은 닫아도 돼.'); show($('loginForm'), true); for (const b of buttons) b.disabled = true; return; }
    item = got.item; const pin = root.CEmongPin.draw(item); show($('loginForm'), !pin); if (pin) { note($('loginWarn'), ''); show($('loginOthers'), false); return; }
    const now = item.mode === 'now'; const had = item.had;
    $('loginTitle').textContent = now ? item.host + '에 로그인' : had ? had.name + ' 비밀번호 바꾸기' : item.host ? item.host + ' 로그인 기억하기' : '로그인 기억해 두기';
    $('loginSub').textContent = now ? (had ? '비밀번호를 바꿨으면 새로 적어 줘.' : '한 번만 적어 주면 내가 들어갈게.') : '한 번만 적어 두면 다음부터는 내가 알아서 로그인해.';
    const warns = [now && had ? item.why : '', item.plain ? '암호화되지 않은 주소(http)야. 회사 안의 사이트가 맞는지 확인하고 적어 줘.' : '', item.strange ? '회사 안의 주소로 보이지 않아. 네가 아는 사이트가 맞을 때만 적어 줘.' : '', item.canKeep ? '' : '지금은 기억해 둘 수 없어서, 이번에만 쓰고 잊을게.'].filter(Boolean);
    note($('loginWarn'), warns.join(' '));
    const box = $('loginOthers'); ui.clear(box); show(box, item.others.length > 0);
    for (const o of item.others) box.appendChild(ui.el('button', { type: 'button', className: 'btn', text: '기억해 둔 로그인으로 들어가기 · ' + o.name + ' ' + o.user, onClick: () => send({ use: o.id }, '들어가는 중...') }));
    if (item.others.length) box.appendChild(ui.el('p', { className: 'login-or', text: '또는 새로 적기' }));
    user.placeholder = had ? '비워 두면 전에 적은 아이디(' + had.user + ')' : '';
    for (const r of document.querySelectorAll('input[name=kind]')) { r.checked = r.value === item.kind; }
    show($('loginKinds'), item.canKeep && !had); $('loginKindsTitle').textContent = now ? '기억해 둔다면, 어떤 로그인이야?' : '어떤 로그인이야?';
    show($('btnKeep'), !now || item.canKeep); show($('btnOnce'), now); $('btnOnce').classList.toggle('btn-primary', now && !item.canKeep);
    lock(false); shape(); (had ? pass : user).focus();
  }
  async function send(p, text) {
    if (busy) return;
    note($('loginError'), ''); lock(true, text);
    const res = await api.send(p);
    if (res && res.again) return; // 같은 창에서 PIN을 묻는다
    if (res && res.ok) { pass.value = ''; user.value = ''; if (res.note) { lock(true); $('loginError').className = 'login-note is-ok'; note($('loginError'), '로그인은 됐어. 그런데 ' + res.note); $('btnCancel').textContent = '닫기'; } return; } // 잘되면 main이 이 창을 닫는다
    lock(false); note($('loginError'), (res && res.error) || '하다가 막혔어. 다시 해 볼래?');
    if (res && res.hand) for (const b of buttons) b.disabled = true;
    if (!p.use) { pass.value = ''; peek(false); pass.focus(); }
  }
  function go(keep) {
    if (!item || busy) return;
    if (!at.value.trim() && !$('rowAt').classList.contains('hidden') && kind() === 'site') { note($('loginError'), '어느 사이트인지 주소를 적어 줘.'); at.focus(); return; }
    if (!user.value.trim() && !item.had) { note($('loginError'), '아이디를 적어 줘.'); user.focus(); return; }
    if (!pass.value) { note($('loginError'), '비밀번호를 적어 줘.'); pass.focus(); return; }
    void send({ user: user.value, password: pass.value, keep: keep, kind: kind(), origin: at.value }, item.mode === 'now' ? '들어가는 중...' : '잠그는 중...');
  }

  ui.fillIcons && ui.fillIcons(document);
  $('loginForm').addEventListener('submit', (e) => { e.preventDefault(); go(item && (item.mode === 'keep' || item.canKeep)); });
  $('btnOnce').addEventListener('click', () => go(false));
  $('btnCancel').addEventListener('click', () => { pass.value = ''; api.cancel().then((r) => { if (!r || !r.ok) root.close(); }); });
  $('btnPeek').addEventListener('click', () => { peek(pass.type === 'password'); pass.focus(); });
  $('loginKinds').addEventListener('change', shape);
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing) $('btnCancel').click(); });
  pass.addEventListener('keyup', (e) => show($('loginCaps'), Boolean(e.getModifierState && e.getModifierState('CapsLock'))));
  pass.addEventListener('blur', () => show($('loginCaps'), false));
  if (!api) return;
  const load = () => api.info().then(draw);
  if (root.cemong.on) root.cemong.on('login:again', () => { pass.value = ''; user.value = ''; at.value = ''; peek(false); note($('loginError'), ''); load(); });
  load();
})(window);
