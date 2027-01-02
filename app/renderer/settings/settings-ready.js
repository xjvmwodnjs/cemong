/* 시작 준비: 처음 쓰는 사람이 다음에 할 일을 하나씩만 보여 준다. 다 했거나 안 하겠다고 하면 사라진다.
   준비를 늘리려면 STEPS에 한 줄 적는다. "나중에"라고 한 것은 guide.seen에 ready:이름으로 남는다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const get = (settings, key) => f.getPath(settings, key, undefined);
  const hasAi = (settings) => (get(settings, 'engine.kind') === 'api' ? Boolean(get(settings, 'llm.baseUrl')) : Boolean(get(settings, 'opencode.model')));

  // has: 이 사람에게 있는 준비인가. done: 이미 했는가. links는 이어 쓰는 회사 시스템 가운데 로그인을 기다리는 수, 조직을 쓰는 팀이면 내 자리가 있거나 신청해 뒀는지(org), 기억해 둔 로그인이 있는지(login)다.
  const STEPS = [
    { id: 'ai', place: 'llm', label: '먼저 AI부터 이어 줘', done: (s) => hasAi(s) },
    { id: 'name', place: 'profile', icon: 'user', label: '뭐라고 부르면 될까?', why: '이름을 알려 주면 그렇게 부르고, 글에서 너를 알아봐.', go: '이름 적기', done: (s) => Boolean(get(s, 'user.nickname') || get(s, 'user.name')) },
    { id: 'links', place: 'connections', icon: 'link', label: '회사 시스템에 로그인해 둘까?', why: '메일이나 과제 시스템을 이어 두면 "내 과제 뭐 있어?"에 바로 답해.', go: '로그인하러 가기', has: (s, links) => links.all > 0, done: (s, links) => links.wait === 0 },
    { id: 'team', place: 'team', icon: 'team', label: '팀과 함께 쓸래?', why: '팀 보관함을 고르면 과제 기록을 같이 쌓고 동료에게 물어볼 수 있어.', go: '팀 보관함 고르기', done: (s) => get(s, 'ledger.store') === 'api' || Boolean(get(s, 'team.dir')) },
    { id: 'org', screen: 'team', icon: 'team', label: '우리 파트에 들어갈래?', why: '들어가면 우리 파트의 과제가 보여. 신청하면 파트장에게 바로 전해 줄게.', go: '내 파트 고르기', has: (s, links) => links.org !== undefined, done: (s, links) => links.org === true },
    { id: 'login', place: 'web', icon: 'lock', label: '자주 쓰는 로그인을 기억해 둘까?', why: '사내 계정이나 포털 비밀번호를 한 번만 적어 두면, 웹에서 찾아올 때 내가 알아서 들어가. 이 PC에만 잠가서 보관해.', go: '기억해 두기', has: (s, links) => links.login !== undefined, done: (s, links) => links.login === true }
  ];

  // 지금 남은 준비. 순서대로 하나만 크게 보인다.
  function plan(settings, links, seen) {
    const mine = STEPS.filter((s) => !s.has || s.has(settings, links));
    const left = mine.filter((s) => !s.done(settings, links) && !seen('ready:' + s.id));
    return { total: mine.length, count: mine.length - left.length, next: left[0] || null };
  }

  function buildReady(ctx, goTo) {
    const box = ui.el('section', { className: 'home-card ready hidden', 'aria-label': '시작 준비' });
    let links = { all: 0, wait: 0 };
    let shown = '';

    const top = ui.el('div', { className: 'ready-top' });
    function drawTop(p) {
      const dots = ui.el('span', { className: 'ready-dots', 'aria-hidden': 'true' });
      for (let i = 0; i < p.total; i += 1) dots.appendChild(ui.el('i', { className: i < p.count ? 'is-on' : '' }));
      ui.clear(top);
      top.appendChild(ui.el('span', { className: 'ready-count', text: '시작 준비 ' + p.count + '/' + p.total }));
      top.appendChild(dots);
    }

    function draw() {
      const p = plan(ctx.settings, links, ctx.guide.has);
      box.classList.toggle('hidden', !p.next);
      const step = p.next;
      if (step) drawTop(p);
      if ((step ? step.id : '') === shown) return; // AI를 잇는 동안 카드가 다시 그려지면 하던 것이 처음으로 돌아간다
      shown = step ? step.id : '';
      ui.clear(box);
      if (!step) return;
      box.appendChild(top);
      box.appendChild(ui.el('h2', { className: 'home-title' }, ui.icon(step.icon || 'sparkles', 18), ui.el('span', { text: step.label })));
      if (step.id === 'ai') { box.appendChild(root.CEmongSettingsAi.buildEasyAi(ctx)); return; }
      box.appendChild(ui.el('p', { className: 'ai-text', text: step.why }));
      box.appendChild(ui.el('div', { className: 'ai-buttons ready-go' },
        ui.el('button', { type: 'button', className: 'btn btn-primary', text: step.go, onClick: () => (step.screen ? ctx.openScreen(step.screen) : goTo(step.place)) }),
        ui.el('button', { type: 'button', className: 'btn btn-ghost', text: '나중에', onClick: async () => { await ctx.guide.mark('ready:' + step.id); draw(); } })));
    }

    async function look() {
      try {
        const items = (((await ctx.connections.list()) || {}).items || []).filter((x) => x.purpose !== 'llm' && x.enabled);
        links = { all: items.length, wait: items.filter(root.CEmongSettingsWizard.waits).length };
      } catch { /* 연결을 못 읽어도 다른 준비는 보인다 */ }
      try {
        const v = root.cemong.org ? await root.cemong.org.view() : null;
        if (v && v.ok && v.on) links.org = Boolean(v.boss || (v.seats || []).length || (v.asks || []).length);
        const l = root.cemong.login ? await root.cemong.login.list() : null;
        if (l && l.ok && l.canKeep) links.login = l.items.length > 0;
      } catch { /* 팀 서버가 답하지 않아도 그대로 둔다 */ }
      draw();
    }
    draw();
    look();
    if (ctx.onChange) ctx.onChange(draw);
    return box;
  }

  root.CEmongSettingsReady = { STEPS: STEPS, plan: plan, hasAi: hasAi, buildReady: buildReady };
})(window);
