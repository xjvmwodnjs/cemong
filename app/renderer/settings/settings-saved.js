/* 값을 바꾼 뒤 잠깐 보이는 "바꿨어 · 되돌리기". 처음 쓰는 사람도 겁내지 않고 눌러 볼 수 있게 한다.
   이어서 고친 칸(이름을 한 글자씩 적는 동안)은 처음 값으로 한 번에 돌아간다. */
(function (root) {
  'use strict';
  const SHOW_MS = 8000;
  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // patch가 바꾸는 칸의 지금 값만 골라낸다. 없던 칸은 되돌릴 값도 없다.
  function before(settings, patch) {
    const out = {};
    for (const key of Object.keys(patch || {})) {
      const was = settings ? settings[key] : undefined;
      if (plain(patch[key])) { const inner = before(was, patch[key]); if (Object.keys(inner).length) out[key] = inner; }
      else if (was !== undefined) out[key] = copy(was);
    }
    return out;
  }
  // 먼저 적어 둔 값이 이긴다.
  function join(first, more) {
    const out = copy(more) || {};
    for (const key of Object.keys(first || {})) out[key] = plain(first[key]) && plain(out[key]) ? join(first[key], out[key]) : copy(first[key]);
    return out;
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // 안내를 봤다는 표시처럼 사람이 고른 값이 아닌 것은 되돌릴 일이 아니다.
  const QUIET = ['guide', 'app.firstRunDone'];
  const quiet = (patch) => Object.keys(patch).every((k) => QUIET.includes(k) || (plain(patch[k]) && Object.keys(patch[k]).every((c) => QUIET.includes(k + '.' + c))));

  function createSaved({ badge, button, restore }) {
    let timer = null;
    let back = null;
    const hide = () => { clearTimeout(timer); back = null; button.classList.add('hidden'); badge.classList.add('hidden'); };
    button.addEventListener('click', async () => { const patch = back; hide(); if (patch) await restore(patch); });
    function show(mode, text) {
      clearTimeout(timer);
      badge.className = 'save-badge' + (mode === 'saving' ? ' is-saving' : mode === 'error' ? ' is-error' : '');
      badge.textContent = text;
      button.classList.toggle('hidden', mode !== 'saved' || !back);
      if (mode === 'saved') timer = setTimeout(hide, SHOW_MS);
    }
    return {
      show, hide,
      // 바꾸기 바로 앞에서 부른다. 바꾼 것이 없으면 아무것도 적지 않는다.
      note(settings, patch) {
        if (quiet(patch)) return false;
        // 화면 대신 하기는 수준을 고르면 허락도 함께 켜진다(computer/modes.js). 되돌릴 때 허락도 고르기 전으로 돌아가게 함께 적는다.
        if (patch.computer && patch.computer.mode !== undefined && settings && settings.capabilities) patch = { ...patch, capabilities: { computer: settings.capabilities.computer, ...patch.capabilities } };
        const was = before(settings, patch);
        if (!Object.keys(was).length || same(was, patch)) return false;
        back = back ? join(back, was) : was;
        return true;
      },
      forget() { back = null; }
    };
  }

  const exported = { createSaved: createSaved, before: before, join: join };
  if (root && typeof root === 'object') root.CEmongSettingsSaved = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
