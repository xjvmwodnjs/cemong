/* 말 틀: 무엇이라고 시킬지 막막할 때 [빈칸]만 채워 보내는 말. 틀의 것, 우리 팀의 것(site/words.json의 forms), 내가 담은 것.
   입력창에 [누구] 같은 빈칸이 든 말을 넣으면 첫 빈칸이 골라져 있고, Tab으로 다음 빈칸에 간다. 남은 채 보내려 하면 한 번 알려 준다. */
(function (root) {
  'use strict';

  const BLANK = /\[[^[\]\n]{1,12}\]/g;
  const MINE_MOST = 20;
  const FORMS = [
    { title: '답장 쓰기', prompt: '[누구]에게 보낼 답장을 써줘. 꼭 들어갈 말: [내용]' },
    { title: '부탁하기', prompt: '[누구]에게 [무엇]을 [언제]까지 해 달라고 부탁하는 메일을 짧고 정중하게 써줘.' },
    { title: '거절하거나 미루기', prompt: '[무엇]을 지금은 못 한다고 정중하게 알리는 메일을 써줘. 까닭: [까닭]. 대신 할 수 있는 것: [대안]' },
    { title: '윗사람에게 보고', prompt: '[과제] 현황을 윗사람에게 보고할 글로 써줘. 잘된 것: [잘된 것]. 걱정되는 것: [걱정]. 필요한 도움: [도움]' },
    { title: '어려운 말 풀기', prompt: '[낱말]이 무슨 뜻인지 처음 듣는 사람도 알게 예를 들어 설명해 줘.' },
    { title: '둘 비교하기', prompt: '[하나]와 [다른 하나]를 [기준]으로 비교해서 표로 만들고, 마지막에 한 줄로 추천해 줘.' },
    { title: '회의 준비', prompt: '[주제] 회의를 준비해 줘. 물어볼 것 다섯 개와 미리 챙길 것을 알려 줘.' }
  ];
  const blanksIn = (text) => String(text || '').match(BLANK) || [];

  // opts: { input, hint(안내 줄) }
  function createBlanks(opts) {
    const { input, hint } = opts;
    let names = []; let warned = false;
    const left = () => { const now = blanksIn(input.value); return names.filter((n) => now.includes(n)); };
    function pick(back) {
      const spots = []; for (const m of input.value.matchAll(BLANK)) if (names.includes(m[0])) spots.push([m.index, m.index + m[0].length]);
      if (!spots.length) return false;
      const [from, to] = [input.selectionStart, input.selectionEnd];
      const at = back ? spots.filter((s) => s[1] <= from).pop() || spots[spots.length - 1] : spots.find((s) => s[0] >= to) || spots[0];
      input.focus(); input.setSelectionRange(at[0], at[1]);
      return true;
    }
    function show() {
      const n = left().length;
      if (!n) { names = []; warned = false; }
      hint.textContent = n ? '빈칸만 채우면 돼. Tab을 누르면 다음 빈칸으로 가.' : '';
      hint.classList.toggle('hidden', !n);
    }
    input.addEventListener('input', show);
    // 이어 쓰기 제안도 Tab을 쓴다. 빈칸이 남아 있는 동안은 빈칸이 먼저다
    input.addEventListener('keydown', (e) => { if (e.key === 'Tab' && !e.isComposing && left().length && pick(e.shiftKey)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    return {
      // 막 넣은 말에 빈칸이 있으면 첫 빈칸을, 없으면 끝을 짚는다
      put() { names = [...new Set(blanksIn(input.value))]; warned = false; input.setSelectionRange(0, 0); if (!pick()) input.setSelectionRange(input.value.length, input.value.length); show(); },
      // 보내기 직전. 빈칸이 남았으면 한 번만 붙잡는다
      hold() { if (!left().length) { names = []; show(); return false; } if (warned) { names = []; show(); return false; } warned = true; input.setSelectionRange(0, 0); pick(); hint.textContent = '아직 안 채운 빈칸이 있어. 그대로 보내려면 한 번 더 눌러 줘.'; return true; },
      clear() { names = []; show(); }
    };
  }

  // 할 수 있는 일(도움말)에 붙일 묶음. opts: { ui, api, onChange(), onToast }
  function createForms(opts) {
    const { ui, api } = opts;
    let team = []; let mine = []; let writing = false;
    async function save(next) {
      const res = api && api.settings && api.settings.set ? await api.settings.set({ chat: { forms: next } }) : null;
      if (!res || res.ok === false) { opts.onToast((res && res.error) || '담지 못했어.', 'error'); return false; }
      mine = next; opts.onChange();
      return true;
    }
    function foot() {
      if (!writing) return ui.el('button', { type: 'button', className: 'link-btn help-more', text: mine.length ? '하나 더 담기' : '자주 시키는 말 담아 두기', onClick: () => { writing = true; opts.onChange(); } });
      const field = ui.el('textarea', { className: 'input form-field', rows: 3, maxLength: 300, placeholder: '예: [고객] 주간 현황을 표로 정리하고 걱정되는 것 하나만 짚어 줘', 'aria-label': '자주 시키는 말' });
      const keep = async () => { const text = field.value.trim(); if (!text) { field.focus(); return; } if (mine.includes(text)) { opts.onToast('이미 담아 둔 말이야.'); return; } if (mine.length >= MINE_MOST) { opts.onToast(MINE_MOST + '개까지 담을 수 있어. 안 쓰는 것을 빼 줘.'); return; } writing = false; if (!await save([text].concat(mine))) writing = true; };
      setTimeout(() => field.focus(), 0);
      return ui.el('div', { className: 'form-new' }, field, ui.el('p', { className: 'help-sub', text: '바뀌는 곳은 [고객]처럼 대괄호로 적어 두면 빈칸이 돼. 이 PC에만 남아.' }),
        ui.el('div', { className: 'form-go' }, ui.el('button', { type: 'button', className: 'btn btn-sm btn-primary', text: '담기', onClick: keep }), ui.el('button', { type: 'button', className: 'btn btn-sm btn-ghost', text: '그만두기', onClick: () => { writing = false; opts.onChange(); } })));
    }
    return {
      set(next) { team = (next.team || []).filter((f) => f && f.title && f.prompt); mine = (next.mine || []).filter((t) => typeof t === 'string'); },
      groups: () => [
        { title: '우리 팀이 자주 쓰는 말', items: team },
        { title: '내가 자주 쓰는 말', items: mine.map((text) => ({ title: '', prompt: text, drop: () => save(mine.filter((t) => t !== text)) })), foot: foot },
        { title: '빈칸만 채워 줘', desc: '무엇이라고 시킬지 막막하면 여기서 골라 봐.', items: FORMS }
      ]
    };
  }

  const exported = { createBlanks: createBlanks, createForms: createForms, blanksIn: blanksIn, FORMS: FORMS };
  if (root && typeof root === 'object') root.CEmongChatForms = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
