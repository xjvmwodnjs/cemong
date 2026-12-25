/* 설정 첫 화면: 꼭 필요한 것만 큰 카드로. 나머지는 왼쪽 "자세한 설정"에 있다. */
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
      ui.el('p', { className: 'field-help', text: '보내기·결재·삭제 단추와 비밀번호는 어느 쪽이든 내가 누르지 않아. 누를 자리를 짚어 줄게.' }),
      patches.includes(null) ? ui.el('p', { className: 'field-help' }, f.lockBadge(), ui.el('span', { text: ' 팀이 정해 둔 것이라 고를 수 없는 칸이 있어.' })) : null);
  }

  // 로그인이나 키가 필요한 회사 시스템만 보여 준다. 할 일이 없으면 없다고 말한다.
  function buildLinks(ctx) {
    const box = ui.el('div', null, ui.el('p', { className: 'field-help', text: '살펴보는 중...' }));
    const { linkBox, waits } = root.CEmongSettingsWizard;
    Promise.resolve(ctx.connections.list()).then((res) => {
      const items = ((res && res.items) || []).filter((x) => x.purpose !== 'llm' && x.enabled);
      const need = items.filter(waits).map((x) => x.id);
      ui.clear(box);
      if (need.length) { box.appendChild(ui.el('p', { className: 'field-help', text: '아래 ' + need.length + '곳은 로그인이나 키가 필요해. 쓰고 싶은 것만 하면 돼.' })); box.appendChild(linkBox(ctx, need)); return; }
      box.appendChild(ui.el('p', { className: 'ai-text', text: items.length ? items.map((x) => x.label).join(', ') + '까지 모두 이어져 있어. 할 일이 없어!' : '아직 이어진 회사 시스템이 없어. 팀에서 정해 주면 여기에 나타나.' }));
    }).catch(() => { ui.clear(box); });
    return box;
  }

  function card(icon, title, ...children) {
    return ui.el('section', { className: 'home-card' },
      ui.el('h2', { className: 'home-title' }, ui.icon(icon, 18), ui.el('span', { text: title })), ...children);
  }

  function buildHome(ctx, goTo) {
    const link = (text, id) => ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: text, onClick: () => goTo(id) });
    return ui.el('div', { className: 'home' },
      card('sparkles', '사내 AI', root.CEmongSettingsAi.buildEasyAi(ctx)),
      card('screen', '화면 대신 하기', buildScreenChoice(ctx), root.CEmongSettingsLearned.buildLearned(ctx.toast)),
      card('heart', '나와 친구',
        ui.el('div', { className: 'field-grid-2' },
          f.textField(ctx, { path: 'user.nickname', label: ui.petText('{이름}{이/가} 나를 부를 이름'), placeholder: '예: 동료A' }),
          f.radioCardsField(ctx, { path: 'persona.speech', label: '말투', options: [{ value: 'banmal', label: '반말', desc: '친근하게' }, { value: 'jondaemal', label: '존댓말', desc: '부드럽게' }] })),
        ui.el('div', { className: 'home-links' }, link('친구 바꾸기', 'pet'))),
      card('bell', '먼저 말 걸기',
        f.toggleField(ctx, { path: 'proactive.enabled', defaultValue: true, label: '할 일과 일정을 먼저 알려 줘', desc: '아침과 퇴근 전에 챙기고, 기한이 오면 알려 줘.' }),
        ui.el('div', { className: 'home-links' }, link('시간과 횟수 정하기', 'proactive'))),
      card('link', '사내 연결', buildLinks(ctx)));
  }

  root.CEmongSettingsHome = { buildHome: buildHome, buildScreenChoice: buildScreenChoice, screenNow: screenNow, SCREEN: SCREEN };
})(window);
