/* 이어 쓰기 추천: 치는 동안 외운 일, 자주 하는 말, 할 수 있는 말을 세 개까지 보여 준다. AI를 부르지 않는다.
   Tab, 화살표, 클릭으로 골라야만 들어가고, 고른 말도 입력창에 넣기만 한다. 그냥 Enter를 누르면 친 글이 그대로 간다. */
(function (root) {
  'use strict';
  const MAX = 3;
  const LONGEST = 40; // 이보다 길게 치고 있으면 할 말이 정해진 것이다
  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅗㅏ', 'ㅗㅐ', 'ㅗㅣ', 'ㅛ', 'ㅜ', 'ㅜㅓ', 'ㅜㅔ', 'ㅜㅣ', 'ㅠ', 'ㅡ', 'ㅡㅣ', 'ㅣ'];
  const JONG = ['', 'ㄱ', 'ㄲ', 'ㄱㅅ', 'ㄴ', 'ㄴㅈ', 'ㄴㅎ', 'ㄷ', 'ㄹ', 'ㄹㄱ', 'ㄹㅁ', 'ㄹㅂ', 'ㄹㅅ', 'ㄹㅌ', 'ㄹㅍ', 'ㄹㅎ', 'ㅁ', 'ㅂ', 'ㅂㅅ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
  // 도움말에 없는, 알아 두면 편한 말. 모두 AI 없이 바로 답한다(tests/cozy-ui.test.js가 확인한다).
  const MORE = ['방금 거 되돌려 줘', '다음 공휴일 언제야?', '근무일로 5일 뒤 며칠이야?', '금요일까지 근무일 며칠 남았어?', '미국 서부 지금 몇 시야?', '집중 그만', '점심 뭐 먹지?', '같이 쉬자', '옷장 열어 줘', '춤춰 줘', '가위바위보 하자', '고마워 엽서 만들어 줘', '생일 축하 엽서 만들어 줘', '수고했어 엽서 만들어 줘'];

  // 글을 자판으로 친 순서로 푼다. "곰"을 치다 "고마"가 되는 중간에도 맞출 수 있다.
  function keys(text) {
    let out = '';
    for (const ch of String(text).normalize('NFC').toLowerCase()) {
      const at = ch.charCodeAt(0) - 0xac00;
      if (at >= 0 && at < 11172) out += CHO[Math.floor(at / 588)] + JUNG[Math.floor((at % 588) / 28)] + JONG[at % 28];
      else if (!/[\s.?!~,"'“”]/.test(ch)) out += ch;
    }
    return out;
  }
  // pool: [{ text, hint }]. 앞에서부터 맞는 것이 먼저, 낱말 중간부터 맞는 것이 다음. 같은 점수면 pool에 놓인 순서대로.
  function pick(typed, pool) {
    const said = String(typed || '').trim(); const want = keys(said);
    if (want.length < 3 || said.length > LONGEST || /\n/.test(said)) return [];
    const found = []; const seen = new Set([want]);
    for (const one of pool) {
      const whole = keys(one.text); if (seen.has(whole)) continue;
      const words = one.text.split(/\s+/); let score = whole.startsWith(want) ? 0 : 9;
      for (let i = 1; score && i < words.length && want.length > 3; i += 1) if (keys(words.slice(i).join('')).startsWith(want)) score = 1;
      if (score > 1) continue;
      seen.add(whole); found.push({ text: one.text, hint: one.hint || '', score: score });
    }
    return found.sort((a, b) => a.score - b.score).slice(0, MAX);
  }
  // given: chat:suggest가 준 것({ jobs, often, places }), examples: 화면이 이미 아는 예시 말
  function poolOf(given, examples) {
    const g = given || {};
    return [...(g.often || []).map((text) => ({ text: text, hint: '자주 하는 말' })), ...(g.jobs || []).map((name) => ({ text: name + ' 해 줘', hint: '외운 일' })),
      ...(g.places || []).map((name) => ({ text: name + ' 지금 몇 시야?', hint: '시차' })), ...(examples || []).concat(MORE).map((text) => ({ text: String(text).trim(), hint: '' }))];
  }

  // opts: { api, ui, input, slot(목록이 놓일 자리), examples(), off(글)이면 안 띄움, onTake(), onChange() }
  function createSuggest(opts) {
    const { api, ui, input, slot } = opts;
    let given = null; let shown = []; let at = -1; let composing = false; let owed = null; let tookAt = 0; let dropped = ''; let held = false; let asking = 0;
    const id = 'suggest-' + (input.id || 'input');
    slot.id = id; slot.setAttribute('role', 'listbox'); slot.setAttribute('aria-label', '이어 쓰기 추천'); slot.classList.add('suggest', 'hidden');
    input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', id); input.setAttribute('aria-expanded', 'false');

    async function refresh() {
      if (!api || !api.chat || !api.chat.suggest) return;
      const mine = ++asking; const res = await Promise.resolve(api.chat.suggest()).catch(() => null);
      if (res && res.ok && mine === asking) given = res;
    }
    // 습관 알아채기를 끄거나 자료를 다 지우면, 들고 있던 말도 그 자리에서 버리고 다시 묻는다.
    function forget() { asking += 1; given = null; close(); void refresh(); }
    function close() {
      if (!shown.length) return;
      shown = []; at = -1; ui.clear(slot); slot.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
      if (opts.onChange) opts.onChange();
    }
    function mark(next) {
      at = next;
      Array.from(slot.children).forEach((node, i) => { node.classList.toggle('is-here', i === at); node.setAttribute('aria-selected', String(i === at)); });
      if (at >= 0) input.setAttribute('aria-activedescendant', id + '-' + at); else input.removeAttribute('aria-activedescendant');
    }
    function take(item) {
      if (!item) return;
      owed = null; tookAt = Date.now(); close();
      input.value = item.text; input.focus(); input.setSelectionRange(input.value.length, input.value.length);
      if (opts.onTake) opts.onTake(item.text);
    }
    function look() {
      const text = input.value;
      const found = text === dropped || input.selectionStart !== text.length || (opts.off && opts.off(text)) ? [] : pick(text, poolOf(given, opts.examples ? opts.examples() : []));
      if (text !== dropped) dropped = '';
      if (!found.length) { close(); return; }
      if (found.map((x) => x.text).join('\n') === shown.map((x) => x.text).join('\n')) { if (at >= 0) mark(-1); return; }
      shown = found; ui.clear(slot);
      found.forEach((item, i) => slot.appendChild(ui.el('div', { className: 'suggest-item', id: id + '-' + i, role: 'option', 'aria-selected': 'false',
        // 누르는 동안 입력창이 초점을 잃지 않게 한다.
        onMousedown: (e) => e.preventDefault(), onClick: () => take(item) },
      ui.el('span', { className: 'suggest-text', text: item.text }), item.hint ? ui.el('span', { className: 'suggest-hint', text: item.hint }) : null, i === 0 ? ui.el('kbd', { className: 'suggest-key', text: 'Tab' }) : null)));
      at = -1; slot.classList.remove('hidden'); input.setAttribute('aria-expanded', 'true');
      if (opts.onChange) opts.onChange();
    }

    input.addEventListener('input', look);
    input.addEventListener('blur', close);
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; if (owed) { const item = owed; setTimeout(() => take(item), 0); } });
    // 입력창의 다른 키 처리(보내기, 지난 말 부르기, 닫기)보다 먼저 받는다.
    input.addEventListener('keydown', (e) => {
      const mine = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.code === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        if (Date.now() - tookAt < 200) { mine(); return; }
        if (!shown.length) return;
        mine(); const item = shown[Math.max(0, at)];
        if (composing || e.isComposing) { owed = item; setTimeout(() => { if (owed === item) take(item); }, 80); } else take(item); // 글자를 만드는 중이면 끝난 뒤에 넣는다
        return;
      }
      if (e.key === 'Enter') { if (e.repeat && held) { mine(); return; } held = false; } // 추천을 고른 Enter를 누르고 있어도 보내지지 않게
      if (!shown.length || e.isComposing || composing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') { mine(); mark((at + 1) % shown.length); }
      else if (e.key === 'ArrowUp') { mine(); mark(at <= 0 ? shown.length - 1 : at - 1); }
      else if (e.key === 'Enter' && !e.shiftKey && at >= 0) { mine(); held = true; take(shown[at]); }
      else if (e.key === 'Escape') { mine(); dropped = input.value; close(); }
    }, true);
    if (api && api.on) { api.on('settings:changed', forget); api.on('data:changed', (p) => { const kind = (p && p.kind) || 'all'; if (kind === 'all') forget(); else if (kind === 'learned') void refresh(); }); }
    refresh();
    return { refresh: refresh, close: close, look: look, isOpen: () => shown.length > 0 };
  }

  const exported = { createSuggest: createSuggest, pick: pick, poolOf: poolOf, keys: keys, MORE: MORE };
  if (root && typeof root === 'object') root.CEmongSuggest = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
