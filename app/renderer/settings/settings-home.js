/* 설정 첫 화면: 찾기(적은 대로 바꾸기), 자리마다 한 줄. 그리고 화면 대신 하기를 고르는 세 칸 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;

  // 화면 대신 하기를 고르는 세 가지. 권한(볼 수 있는 것)도 함께 켠다.
  const SCREEN = [
    { id: 'off', label: '안 해', desc: '화면을 건드리지 않아. 하겠냐고 묻지도 않아.', patch: { computer: { mode: 'off', offer: false } } },
    { id: 'ask', label: '물어보고 하기', desc: '꼭 필요할 때만 "내가 대신 해 볼까?" 하고 묻고, 좋다고 하면 해.', patch: { capabilities: { computer: true }, computer: { mode: 'drive', direct: false } } },
    { id: 'direct', label: '말하면 바로 하기', desc: '채팅으로 시키면 바로 해. Esc를 누르면 멈춰.', patch: { capabilities: { computer: true }, computer: { mode: 'drive', direct: true } } }
  ];
  const OTHER = { guide: '지금은 자세한 설정에서 "말로 안내만"으로 정해져 있어.', background: '지금은 자세한 설정에서 "앱 열기·창 전환"까지만 하기로 정해져 있어.' };
  const screenNow = (settings, policy) => {
    const mode = f.getPath(settings, 'computer.mode', 'off');
    if (mode === 'off' && f.getPath(settings, 'computer.offer', true) !== false && f.getPath(settings, 'computer.tasks', true) !== false && screenPatch(SCREEN[1], policy || {})) return 'later'; // 아직 안 켰지만 필요할 때 물어본다
    if (mode === 'off' || f.getPath(settings, 'capabilities.computer', false) !== true) return 'off';
    if (mode !== 'drive') return mode;
    return f.getPath(settings, 'computer.direct', false) === true ? 'direct' : 'ask';
  };
  // 팀이 정한 값과 부딪치지 않는 칸만 고를 수 있다. "안 해"는 범위가 정해져 있어도 권한을 꺼서 언제나 고를 수 있다.
  const KEYS = [['computer', 'mode'], ['computer', 'direct'], ['capabilities', 'computer'], ['computer', 'offer']];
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
    let now = screenNow(ctx.settings, ctx.policy);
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
    function mark() { cards.forEach((c, i) => { const on = SCREEN[i].id === (now === 'later' ? 'ask' : now); c.classList.toggle('is-on', on); c.setAttribute('aria-checked', String(on)); }); other.textContent = OTHER[now] || ''; }
    mark();
    for (const c of cards) group.appendChild(c);
    return ui.el('div', null, group, other, state,
      ui.el('p', { className: 'field-help', text: '어느 쪽이든 보내기·결재·삭제 단추는 누르지 않고 자리만 짚어 줘. 비밀번호도 적지 않아.' }),
      patches.includes(null) ? ui.el('p', { className: 'field-help' }, f.lockBadge(), ui.el('span', { text: ' 팀이 정해 둔 것이라 고를 수 없는 칸이 있어.' })) : null);
  }

  // ---- 첫 화면: 자리마다 그림, 이름, 한 줄 설명, 지금 상태. 누르면 그 자리가 열린다. 자리는 shared/places.js에 한 줄 적으면 늘어난다 ----
  const short = (model) => String(model || '').slice(String(model || '').indexOf('/') + 1);
  const count = (n, unit, word) => (n ? n + unit + ' ' + word : '');

  // 줄 끝에 보일 지금 상태. need는 사람이 할 일이 있다는 뜻이다.
  const NOW = {
    approval: (_ctx, get) => {
      const options = root.CEmongSettingsApproval.OPTIONS;
      return (options.find((item) => item.value === get('approval.mode')) || options[0]).label;
    },
    profile: (ctx, get) => [get('user.nickname') || get('user.name'), get('persona.speech') === 'jondaemal' ? '존댓말' : '반말'].filter(Boolean).join(' · '),
    look: (ctx, get) => [{ dark: '어둡게', system: 'Windows처럼' }[get('app.theme')] || '밝게', { large: '크게', xlarge: '아주 크게' }[get('app.textSize')] || '보통 글자'].join(' · '),
    pet: (ctx, get) => (get('pet.visible') === false ? '숨겨 둠' : get('pet.dnd') ? '쉬는 중' : ui.petText('{이름}')),
    proactive: (ctx, get) => (get('proactive.enabled') === false ? '꺼 둠' : [get('proactive.morning'), get('proactive.evening')].filter(Boolean).join(' · ')),
    llm: (ctx, get) => (root.CEmongSettingsReady.hasAi(ctx.settings) ? { text: get('engine.kind') === 'api' ? '사내 API' : short(get('opencode.model')) } : { text: '아직 안 이어짐', need: true }),
    connections: async (ctx) => {
      const items = ((await ctx.connections.list()) || {}).items || [];
      const mine = items.filter((x) => x.purpose !== 'llm' && x.enabled);
      const wait = mine.filter(root.CEmongSettingsWizard.waits).length;
      return wait ? { text: wait + '곳 로그인 필요', need: true } : count(mine.length, '곳', '이어짐') || '아직 없음';
    },
    mail: (ctx, get) => (get('mail.folder') ? '읽는 중' : '안 씀'),
    computer: (ctx) => { const now = screenNow(ctx.settings, ctx.policy); return { guide: '말로 안내만', background: '앱 열기까지', later: '물어보고 하기' }[now] || SCREEN.find((o) => o.id === now)?.label; },
    capabilities: (ctx) => count(f.CAPABILITY_ITEMS.filter((c) => f.getPath(ctx.settings, 'capabilities.' + c.key, false) === true).length, '가지', '허용'),
    folder: (ctx, get) => get('capabilities.folder') === false && get('capabilities.files') !== true ? '꺼 둠' :
      root.CEmongSettingsFolder?.label(get('folder.scope')) || '그때그때 골라 줄게',
    features: async (ctx) => { const r = await ctx.features.list(); return count(((r && r.items) || []).filter((x) => x.enabled).length, '개', '켜짐'); },
    packs: (ctx) => ((ctx.packs && ctx.packs.active) || []).map((id) => (ctx.packs.items || []).find((p) => p.id === id)?.label || id).join(', '),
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
      slot.textContent = s.text || '';
      slot.classList.toggle('is-need', s.need === true);
    }
    const drawStates = () => { turn += 1; for (const p of places.ALL) drawState(p); };

    function row(place, onClick) {
      const state = ui.el('span', { className: 'place-now' });
      const at = ui.el('button', { type: 'button', className: 'place-row', dataset: { place: place.id }, onClick: onClick },
        ui.el('span', { className: 'place-icon', 'aria-hidden': 'true' }, ui.icon(place.icon, 18)),
        ui.el('span', { className: 'place-text' }, ui.el('span', { className: 'place-name', text: place.label }), ui.el('span', { className: 'place-desc', text: place.desc })),
        state, ui.icon('next', 14));
      return { at, state };
    }

    const groups = ui.el('div', { className: 'place-groups' });
    for (const g of places.GROUPS) {
      const box = ui.el('div', { className: 'place-box' });
      for (const p of g.items) { const r = row(p, () => goTo(p.id)); states.set(p.id, r.state); box.appendChild(r.at); }
      groups.appendChild(ui.el('section', { className: 'place-group' }, ui.el('h2', { className: 'place-title', text: g.label }), box));
    }

    // 찾기: 적는 대로 맞는 자리만 남는다. "글자 크게"처럼 바꿀 것을 적으면 여기서 바로 바꾼다. 엔터를 누르면 첫 줄이 된다.
    const found = ui.el('div', { className: 'place-found hidden', 'aria-live': 'polite' });
    const input = ui.el('input', { type: 'search', className: 'input search-input', placeholder: '무엇을 바꿀까? (예: 글자 크게, 아침 인사 9시)', 'aria-label': '설정 찾기' });
    let first = null;
    let asked = 0;
    let looking = null; // 아직 알아보는 중에 엔터를 쳐도 지금 적은 것을 한다

    function tuneRow(t) {
      const now = t.locked ? '팀에서 정한 값이야' : t.done ? '이미 그래' : t.manual ? '직접 켜러 가기' : '바로 바꾸기';
      const at = ui.el('button', { type: 'button', className: 'place-row is-tune', disabled: Boolean(t.locked || t.done), onClick: () => apply(t) },
        ui.el('span', { className: 'place-icon', 'aria-hidden': 'true' }, ui.icon('sparkles', 18)),
        ui.el('span', { className: 'place-text' }, ui.el('span', { className: 'place-name', text: t.label })),
        ui.el('span', { className: 'place-now' + (t.locked || t.done ? '' : ' is-need'), text: now }));
      return at;
    }
    async function apply(t) {
      if (t.manual) { goTo(t.place, t.word); return; }
      const r = await ctx.tune.apply(input.value.trim());
      if (!r || !r.ok) { ctx.toast((r && r.error) || '바꾸지 못했어.', 'error'); if (r && r.place) goTo(r.place); return; }
      ctx.toastUndo(r.text, r.undo);
      input.value = ''; search(); input.focus();
    }
    async function search() {
      const word = input.value.trim();
      const mine = (asked += 1);
      groups.classList.toggle('hidden', Boolean(word));
      found.classList.toggle('hidden', !word);
      ready.classList.toggle('is-away', Boolean(word));
      first = null;
      if (!word) { ui.clear(found); return; }
      const hits = places.find(word);
      first = hits.length ? () => goTo(hits[0].id, word) : null;
      const box = ui.el('div', { className: 'place-box' }, ...hits.map((p) => row(p, () => goTo(p.id, word)).at));
      const none = ui.el('p', { className: 'field-help', text: '"' + word + '"에 맞는 설정이 없어. 다른 말로 적어 볼래?' });
      ui.clear(found);
      found.appendChild(hits.length ? box : none);
      const t = ctx.tune ? await ctx.tune.peek(word) : null;
      if (mine !== asked || !t) return;
      if (!hits.length) { ui.clear(found); found.appendChild(box); }
      box.insertBefore(tuneRow(t), box.children[0] || null);
      if (!t.locked && !t.done) first = () => apply(t);
    }
    input.addEventListener('input', () => { looking = search(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); const mine = looking; Promise.resolve(mine).then(() => { if (mine === looking && first) first(); }); }
      if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; search(); }
    });

    const ready = root.CEmongSettingsReady.buildReady(ctx, goTo);
    drawStates();
    if (ctx.onChange) ctx.onChange(drawStates);
    return ui.el('div', { className: 'home' },
      ui.el('label', { className: 'search-box' }, ui.el('span', { className: 'search-icon', 'aria-hidden': 'true' }, ui.icon('search', 15)), input), ready, found, groups);
  }

  root.CEmongSettingsHome = { buildHome: buildHome, buildScreenChoice: buildScreenChoice, screenNow: screenNow, SCREEN: SCREEN };
})(window);
