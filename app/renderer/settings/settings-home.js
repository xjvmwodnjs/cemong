/* 설정 첫 화면: 자리마다 한 줄과 찾기. 그리고 화면 대신 하기를 고르는 세 칸 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;

  // 화면 대신 하기를 고르는 세 가지. 권한(볼 수 있는 것)도 함께 켠다.
  const SCREEN = [
    { id: 'off', label: '안 해', desc: '화면을 건드리지 않아.', patch: { computer: { mode: 'off' } } },
    { id: 'ask', label: '물어보고 하기', desc: '할 일을 카드로 보여 주고, 좋다고 하면 해.', patch: { capabilities: { computer: true }, computer: { mode: 'drive', direct: false } } },
    { id: 'direct', label: '말하면 바로 하기', desc: '채팅으로 시키면 바로 해. Esc를 누르면 멈춰.', patch: { capabilities: { computer: true }, computer: { mode: 'drive', direct: true } } }
  ];
  const OTHER = { guide: '지금은 자세한 설정에서 "말로 안내만"으로 정해져 있어.', background: '지금은 자세한 설정에서 "앱 열기·창 전환"까지만 하기로 정해져 있어.' };
  const screenNow = (settings) => {
    const mode = f.getPath(settings, 'computer.mode', 'off');
    if (mode === 'off' || f.getPath(settings, 'capabilities.computer', false) !== true) return 'off';
    if (mode !== 'drive') return mode;
    return f.getPath(settings, 'computer.direct', false) === true ? 'direct' : 'ask';
  };
  // 팀이 정한 값과 부딪치지 않는 칸만 고를 수 있다. "안 해"는 범위가 정해져 있어도 권한을 꺼서 언제나 고를 수 있다.
  const KEYS = [['computer', 'mode'], ['computer', 'direct'], ['capabilities', 'computer']];
  function screenPatch(option, policy) {
    const locked = (key) => f.isLocked(policy, key.join('.'));
    const value = (key) => f.getPath(policy.locked, key.join('.'), undefined);
    const want = option.id === 'off' && locked(KEYS[0]) && value(KEYS[0]) !== 'off' ? { capabilities: { computer: false } } : option.patch;
    const patch = {};
    for (const key of KEYS) {
      const v = f.getPath(want, key.join('.'), undefined);
      if (v === undefined) continue;
      if (!locked(key)) (patch[key[0]] = patch[key[0]] || {})[key[1]] = v;
      else if (value(key) !== v) return null;
    }
    return patch;
  }

  function buildScreenChoice(ctx) {
    const patches = SCREEN.map((o) => screenPatch(o, ctx.policy || {}));
    let now = screenNow(ctx.settings);
    const other = ui.el('p', { className: 'field-help' });
    const state = ui.el('div', { className: 'ai-fit', 'aria-live': 'polite' });
    // 켜 놓고 정작 시켰을 때 안 되면 까닭을 알기 어렵다. 켜자마자 이 PC에서 되는지 본다. 창은 읽지 않는다.
    async function tryHelper() {
      const say = (...lines) => { ui.clear(state); for (const [cls, text] of lines) if (text) state.appendChild(ui.el('p', { className: cls, text: text })); };
      if (now !== 'ask' && now !== 'direct') { say(); return; }
      const mine = now;
      say(['ai-text', '이 PC에서 되는지 보는 중이야...']);
      const r = await ctx.screenCheck();
      if (mine !== now) return;
      if (r && r.ok) say(['ai-text', '준비됐어! 채팅에서 "메모장 열어 줘"처럼 시켜 봐.']); else say(['ai-warn', (r && r.error) || '지금은 확인하지 못했어.'], ['field-help', r && r.fix]);
    }
    const group = ui.el('div', { className: 'pick-row', role: 'radiogroup', 'aria-label': '화면 대신 하기' });
    const cards = SCREEN.map((o, i) => ui.el('button', {
      type: 'button', className: 'pick-card', role: 'radio', disabled: !patches[i],
      onClick: async () => {
        if (o.id === now) return;
        const before = now;
        now = o.id; mark();
        if (await ctx.savePatch(patches[i])) tryHelper(); else { now = before; mark(); }
      }
    }, ui.el('strong', { text: o.label }), ui.el('span', { text: o.desc })));
    function mark() { cards.forEach((c, i) => { const on = SCREEN[i].id === now; c.classList.toggle('is-on', on); c.setAttribute('aria-checked', String(on)); }); other.textContent = OTHER[now] || ''; }
    mark();
    for (const c of cards) group.appendChild(c);
    return ui.el('div', null, group, other, state,
      ui.el('p', { className: 'field-help', text: '어느 쪽이든 보내기·결재·삭제 단추는 누르지 않고 자리만 짚어 줘. 비밀번호도 적지 않아.' }),
      patches.includes(null) ? ui.el('p', { className: 'field-help' }, f.lockBadge(), ui.el('span', { text: ' 팀이 정해 둔 것이라 고를 수 없는 칸이 있어.' })) : null);
  }

  // ---- 첫 화면: 자리마다 한 줄. 이름과 지금 상태가 보이고, 누르면 그 자리가 열린다. 자리는 shared/places.js에 한 줄 적으면 늘어난다 ----
  const short = (model) => String(model || '').slice(String(model || '').indexOf('/') + 1);
  const count = (n, unit, word) => (n ? n + unit + ' ' + word : '');
  const hasAi = (settings) => f.getPath(settings, 'engine.kind', 'opencode') === 'api' ? Boolean(f.getPath(settings, 'llm.baseUrl', '')) : Boolean(f.getPath(settings, 'opencode.model', ''));

  // 줄 끝에 보일 지금 상태. 글이 없으면 그 자리의 설명이 보인다. need는 사람이 할 일이 있다는 뜻이다.
  const NOW = {
    profile: (ctx, get) => [get('persona.speech') === 'jondaemal' ? '존댓말' : '반말', { dark: '어둡게', system: 'Windows처럼' }[get('app.theme')] || '밝게'].join(' · '),
    pet: (ctx, get) => (get('pet.visible') === false ? '숨겨 둠' : get('pet.dnd') ? '쉬는 중' : ui.petText('{이름}')),
    proactive: (ctx, get) => (get('proactive.enabled') === false ? '꺼 둠' : [get('proactive.morning'), get('proactive.evening')].filter(Boolean).join(' · ')),
    llm: (ctx, get) => (hasAi(ctx.settings) ? { text: get('engine.kind') === 'api' ? '사내 API' : short(get('opencode.model')) } : { text: '아직 안 이어짐', need: true }),
    connections: async (ctx) => {
      const items = ((await ctx.connections.list()) || {}).items || [];
      const mine = items.filter((x) => x.purpose !== 'llm' && x.enabled);
      const wait = mine.filter(root.CEmongSettingsWizard.waits).length;
      return wait ? { text: wait + '곳 로그인 필요', need: true } : count(mine.length, '곳', '이어짐') || '아직 없음';
    },
    mail: (ctx, get) => (get('mail.folder') ? '읽는 중' : '안 씀'),
    computer: (ctx) => ({ guide: '말로 안내만', background: '앱 열기까지' })[screenNow(ctx.settings)] || SCREEN.find((o) => o.id === screenNow(ctx.settings))?.label,
    capabilities: (ctx) => count(f.CAPABILITY_ITEMS.filter((c) => f.getPath(ctx.settings, 'capabilities.' + c.key, false) === true).length, '가지', '허용'),
    features: async (ctx) => { const r = await ctx.features.list(); return count(((r && r.items) || []).filter((x) => x.enabled).length, '개', '켜짐'); },
    packs: (ctx) => ((ctx.packs && ctx.packs.active) || []).join(', '),
    team: (ctx, get) => (get('ledger.store') === 'api' ? '사내 서버' : get('team.dir') ? '공유 폴더' : '아직 안 정함'),
    data: (ctx, get) => (get('chat.keepPast') === false ? '지난 대화 안 남김' : '지난 대화 남김'),
    update: async () => {
      const s = root.cemong && root.cemong.update ? await root.cemong.update.status() : null;
      if (!s || !s.version) return '';
      return s.phase === 'ready' ? { text: '새 버전 준비됨', need: true } : s.problem || s.phase === 'gaveUp' ? { text: '봐 줄 것이 있어', need: true } : s.version;
    }
  };

  function buildHome(ctx, goTo) {
    const places = root.CEmongPlaces;
    const get = (key) => f.getPath(ctx.settings, key, undefined);
    const states = new Map();
    let turn = 0;

    async function drawState(place) {
      const mine = turn;
      const slot = states.get(place.id);
      let now = null;
      try { now = NOW[place.id] ? await NOW[place.id](ctx, get) : null; } catch { /* 상태를 못 읽어도 줄은 눌러서 열 수 있다 */ }
      if (mine !== turn) return;
      const s = now && typeof now === 'object' ? now : { text: now || '' };
      slot.textContent = s.text || place.desc;
      slot.classList.toggle('is-need', s.need === true);
    }
    const drawStates = () => { turn += 1; for (const p of places.ALL) drawState(p); };

    function row(place, sub, onClick) {
      const state = ui.el('span', { className: 'place-now', text: sub || '' });
      const at = ui.el('button', { type: 'button', className: 'place-row', dataset: { place: place.id }, onClick: onClick },
        ui.el('span', { className: 'place-name', text: place.label }), state, ui.icon('next', 14));
      return { at, state };
    }

    const groups = ui.el('div', { className: 'place-groups' });
    for (const g of places.GROUPS) {
      const box = ui.el('div', { className: 'place-box' });
      for (const p of g.items) { const r = row(p, '', () => goTo(p.id)); states.set(p.id, r.state); box.appendChild(r.at); }
      groups.appendChild(ui.el('section', { className: 'place-group' }, ui.el('h2', { className: 'place-title', text: g.label }), box));
    }

    // 찾기: 적는 대로 맞는 자리만 남는다. 엔터를 누르면 첫 자리로 간다.
    const found = ui.el('div', { className: 'place-found hidden', 'aria-live': 'polite' });
    const input = ui.el('input', { type: 'search', className: 'input search-input', placeholder: '설정 찾기 (예: 말투, 알림, 모델)', 'aria-label': '설정 찾기' });
    let first = null;
    function search() {
      const word = input.value.trim();
      groups.classList.toggle('hidden', Boolean(word));
      found.classList.toggle('hidden', !word);
      if (start) start.classList.toggle('hidden', Boolean(word));
      ui.clear(found);
      first = null;
      if (!word) return;
      const hits = places.find(word);
      if (!hits.length) { found.appendChild(ui.el('p', { className: 'field-help', text: '"' + word + '"에 맞는 설정이 없어. 다른 말로 적어 볼래?' })); return; }
      first = () => goTo(hits[0].id, word);
      const box = ui.el('div', { className: 'place-box' });
      for (const p of hits) box.appendChild(row(p, p.desc, () => goTo(p.id, word)).at);
      found.appendChild(box);
    }
    input.addEventListener('input', search);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && first && !e.isComposing) { e.preventDefault(); first(); }
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; search(); }
    });

    // 아직 AI가 없으면 그것부터. 이어져 있으면 줄 하나로만 보인다.
    const start = hasAi(ctx.settings) ? null : ui.el('section', { className: 'home-card' },
      ui.el('h2', { className: 'home-title' }, ui.icon('sparkles', 18), ui.el('span', { text: '먼저 AI부터 이어 줘' })), root.CEmongSettingsAi.buildEasyAi(ctx));

    drawStates();
    if (ctx.onChange) ctx.onChange(drawStates);
    return ui.el('div', { className: 'home' }, start,
      ui.el('label', { className: 'search-box' }, ui.el('span', { className: 'search-icon', 'aria-hidden': 'true' }, ui.icon('search', 15)), input), found, groups);
  }

  root.CEmongSettingsHome = { buildHome: buildHome, buildScreenChoice: buildScreenChoice, screenNow: screenNow, SCREEN: SCREEN };
})(window);
