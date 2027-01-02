/* 기억해 둔 로그인에 거는 PIN을 적는 모습. 같은 작은 창을 쓰고, 적은 값은 main으로 한 번 건너간 뒤 화면에서 지운다(main의 logins/pin.js) */
(function (root) {
  'use strict';
  const api = root.cemong && root.cemong.login; const $ = (id) => document.getElementById(id);
  const show = (id, on) => $(id).classList.toggle('hidden', !on);
  const fields = ['pinOld', 'pinNew', 'pinSame'];
  const FACES = {
    pin: ['PIN을 적어 줘', '기억해 둔 로그인을 쓰려면 필요해. CE몽을 끌 때까지 다시 묻지 않아.', '확인'],
    pinset: ['기억한 로그인에 PIN 걸기', 'CE몽을 켜고 기억한 로그인을 처음 쓸 때 한 번만 물어볼게.', 'PIN 걸기'],
    pinchange: ['PIN 바꾸기', '지금 PIN과 새 PIN을 적어 줘.', 'PIN 바꾸기'],
    pinoff: ['PIN 끄기', '지금 PIN을 적으면 꺼 둘게. 기억한 로그인은 그대로 남아.', 'PIN 끄기']
  };
  let mode = ''; let sure = false;
  const error = (text) => { $('pinError').textContent = text || ''; show('pinError', Boolean(text)); };
  const lock = (on) => { for (const n of document.querySelectorAll('#pinForm button:not(#btnPinCancel), #pinForm input')) n.disabled = on; $('btnPin').textContent = on ? '확인하는 중...' : FACES[mode][2]; };
  const wipe = () => { for (const id of fields) $(id).value = ''; };
  function draw(item) {
    mode = FACES[item.mode] ? item.mode : ''; show('pinForm', Boolean(mode)); if (!mode) return false;
    const fresh = mode === 'pinset' || mode === 'pinchange';
    $('loginTitle').textContent = FACES[mode][0]; $('loginSub').textContent = (item.host ? item.host + '에 로그인하려고 해. ' : '') + FACES[mode][1];
    $('loginPromise').textContent = 'PIN은 어디에도 적어 두지 않아서 잊으면 되찾을 수 없어. 그때는 기억한 로그인을 지우고 새로 적으면 돼.';
    $('pinOldLabel').textContent = fresh ? '지금 PIN' : 'PIN'; show('rowOld', mode !== 'pinset'); show('rowNew', fresh); show('rowSame', fresh);
    show('btnType', mode === 'pin' && Boolean(item.origin)); show('btnForgot', mode !== 'pinset'); sure = false; $('btnForgot').textContent = 'PIN을 잊었어';
    wipe(); error(''); lock(false); $(mode === 'pinset' ? 'pinNew' : 'pinOld').focus(); return true;
  }
  async function send(p) {
    error(''); lock(true); const res = await api.send(p); wipe();
    if (res && (res.ok || res.again)) return; // 잘되면 main이 창을 닫거나 다른 것을 묻는다
    lock(false); error((res && res.error) || '하다가 막혔어. 다시 해 볼래?'); $(mode === 'pinset' ? 'pinNew' : 'pinOld').focus();
  }
  $('pinForm').addEventListener('submit', (e) => {
    e.preventDefault(); const [old, pin, same] = fields.map((id) => $(id).value);
    if (mode !== 'pinset' && !old) { error('PIN을 적어 줘.'); return; }
    if (mode === 'pinset' || mode === 'pinchange') { if (!pin) { error('새 PIN을 적어 줘.'); return; } if (pin !== same) { error('두 번 적은 PIN이 서로 달라.'); return; } }
    void send({ old: old, pin: pin });
  });
  $('btnType').addEventListener('click', () => void send({ type: true }));
  $('btnForgot').addEventListener('click', () => {
    if (sure) { void send({ forgot: true }); return; }
    sure = true; $('btnForgot').textContent = '모두 지우고 새로 시작'; error('PIN은 되찾을 수 없어. 한 번 더 누르면 이 PC에 기억한 로그인을 모두 지우고 PIN도 없애.');
  });
  $('btnPinCancel').addEventListener('click', () => { wipe(); $('btnCancel').click(); });
  root.CEmongPin = { draw: draw };
})(window);
