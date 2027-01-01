/* 사내 AI 잇기: 찾기·모델 고르기·확인은 저절로 하고, 사람은 "응, 연결해 줘"만 누른다. 설정 첫 화면과 첫 실행 안내가 같이 쓴다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const short = (model) => String(model || '').slice(String(model || '').indexOf('/') + 1);
  const from = (model) => String(model || '').split('/')[0];

  // detail: 자세한 설정에서는 모델에 맞춘 결과와 "다시 재보기"까지 보여 준다. 첫 화면에는 알아야 할 때만 나온다.
  function buildEasyAi(ctx, detail) {
    const box = ui.el('div', { className: 'ai-easy', 'aria-live': 'polite' });
    let turn = 0; // 늦게 온 답이 새 화면을 덮지 않게

    const button = (text, onClick, kind) => ui.el('button', { type: 'button', className: 'btn' + (kind ? ' btn-' + kind : ''), text: text, onClick: onClick });
    function draw(dot, title, lines, buttons, more) {
      ui.clear(box);
      box.appendChild(ui.el('div', { className: 'ai-line' },
        ui.el('span', { className: 'oc-dot' + (dot ? ' is-' + dot : ' is-wait'), 'aria-hidden': 'true' }),
        ui.el('strong', { className: 'ai-title', text: title })));
      for (const line of lines || []) if (line) box.appendChild(typeof line === 'string' ? ui.el('p', { className: 'ai-text', text: line }) : line);
      if (buttons && buttons.length) box.appendChild(ui.el('div', { className: 'ai-buttons' }, ...buttons));
      if (more) box.appendChild(more);
    }

    async function connect(model) {
      const mine = (turn += 1);
      draw('', '인사해 보는 중이야...', ['AI를 한 번 불러서 답이 오는지 봐. 몇 초 걸려.']);
      const r = await ctx.easy.connect(model);
      if (mine !== turn) return;
      if (r && r.ok) { ready(model, r.fitting); return; }
      draw('bad', '아직 연결이 안 됐어', [(r && r.error) || '답이 오지 않았어.'], [
        r && r.next === 'login' ? button('로그인 창 열기', login, 'primary') : button('다시 해보기', () => connect(model), 'primary'),
        button('다른 AI 고르기', () => find(true))
      ], diagnosis());
    }

    // 모델에 맞춘 결과 한 줄. 재는 동안에도 쓸 수 있다.
    async function fitLine(slot, waiting) {
      const s = await ctx.fit.status();
      ui.clear(slot);
      if (!s || s.ok === false) return;
      if (s.running || (waiting && !s.measured)) { slot.appendChild(ui.el('p', { className: 'ai-text', text: '이 AI가 도구를 얼마나 잘 쓰는지 재는 중이야(1~2분). 그동안 말을 걸어도 돼.' })); return; }
      if (!detail && s.measured && !s.weak) return;
      if (s.text) slot.appendChild(ui.el('p', { className: 'ai-text', text: s.text }));
      if (s.fixed || (!detail && s.measured)) return;
      slot.appendChild(ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: s.measured ? '다시 재보기' : '이 AI에 맞추기', onClick: async () => {
        const job = ctx.fit.measure();
        fitLine(slot, true);
        const r = await job;
        if (r && r.ok === false && r.error) ctx.toast(r.error, 'warn');
        fitLine(slot, false);
      } }));
    }

    function ready(model, fitting, others) {
      const slot = ui.el('div', { className: 'ai-fit' });
      draw('ok', '연결돼 있어', ['지금 쓰는 AI: ' + short(model) + ' (' + from(model) + ')', slot],
        others === 0 ? [] : [button('다른 AI로 바꾸기', () => find(true), 'sm')]);
      fitLine(slot, fitting);
      ctx.onFit(() => fitLine(slot, false));
    }

    async function login() {
      const r = await ctx.easy.login();
      if (r && r.ok === false) { ctx.toast(r.error || '창을 열지 못했어.', 'error'); return; }
      draw('', '평소처럼 로그인해 줘', ['OpenCode 창을 열었어. 거기서 로그인하고 창을 닫은 다음 아래 단추를 눌러줘. 로그인 정보는 내가 보지 않아.'], [button('로그인했어', () => find(), 'primary')]);
    }

    // 안 될 때만 보이는 원인 찾기
    function diagnosis() {
      const slot = ui.el('div', { className: 'diag-list' });
      const go = ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '왜 안 되는지 찾아보기', onClick: async () => {
        go.disabled = true;
        const res = await ctx.diagnose();
        go.disabled = false;
        root.CEmongSettingsDiagnose.renderResult(slot, res, { compact: true });
      } });
      return ui.el('div', null, go, slot);
    }

    function choose(f, open) {
      const picks = [f.model].concat((f.others || []).map((o) => o.model));
      const outside = { [f.model]: f.outside };
      for (const o of f.others || []) outside[o.model] = o.outside;
      const warn = ui.el('p', { className: 'ai-warn' });
      const name = ui.el('p', { className: 'ai-model' });
      const yes = button('응, 연결해 줘', () => connect(select.value), 'primary');
      const select = ui.el('select', { className: 'select', 'aria-label': '다른 AI', onChange: () => show() });
      for (const m of picks) select.appendChild(ui.el('option', { value: m, text: m + (outside[m] ? ' (회사 밖일 수 있음)' : '') }));
      select.value = f.model;
      function show() {
        const m = select.value;
        ui.clear(name);
        name.appendChild(ui.el('strong', { text: short(m) }));
        name.appendChild(ui.el('span', { text: ' · ' + from(m) }));
        warn.classList.toggle('hidden', !outside[m]);
        warn.textContent = outside[m] ? '회사 밖의 AI일 수 있어. 업무 내용을 보내도 된다고 회사가 허락한 것인지 먼저 확인해 줘.' : '';
        yes.textContent = outside[m] ? '허락받은 것이 맞아, 연결해 줘' : '응, 연결해 줘';
      }
      show();
      const list = ui.el('div', { className: 'ai-others' + (open ? '' : ' hidden') }, select);
      draw('ok', '찾았어! 이 AI로 연결할까?', [name, f.fixed ? '팀이 정해 둔 AI야.' : '회사가 업무에 쓰라고 한 AI가 맞으면 눌러줘.', warn, list],
        [yes, ...(picks.length > 1 && !open ? [button('다른 걸로 할래', (e) => { list.classList.remove('hidden'); e.currentTarget.remove(); }, 'ghost')] : [])]);
    }

    async function find(change) {
      const mine = (turn += 1);
      draw('', '사내 AI를 찾아보고 있어...', ['이 PC의 OpenCode만 살짝 봐. 몇 초면 돼.']);
      const f = (await ctx.easy.find()) || {};
      if (mine !== turn) return;
      const again = button('다시 찾기', () => find(), 'primary');
      if (f.state === 'ready' && !change) ready(f.model, false, (f.others || []).length);
      else if (f.state === 'choose' || f.state === 'ready') choose(f, Boolean(change));
      else if (f.state === 'missing') draw('bad', 'OpenCode가 아직 없어', [
        ui.el('ol', { className: 'ai-steps' }, ui.el('li', { text: '회사가 나눠 주는 OpenCode를 설치해 줘.' }), ui.el('li', { text: '한 번 켜서 로그인해 줘.' }), ui.el('li', { text: '돌아와서 "다시 찾기"를 눌러줘. 나머지는 내가 할게.' }))
      ], [again, button('설치했는데 못 찾아', async () => { const r = await ctx.opencode.pick(); if (r && r.ok && r.path && await ctx.savePatch({ opencode: { path: r.path } })) find(); }, 'ghost')]);
      else if (f.state === 'login') draw('bad', 'OpenCode에 로그인이 필요해', [f.error], [button('로그인 창 열기', login, 'primary'), button('로그인했어', () => find())]);
      else if (f.state === 'demo') draw('ok', '지금은 연습 모드야', ['가짜 자료로 답하는 중이라 AI를 잇지 않아.']);
      else if (f.state === 'api') { const slot = ui.el('div', { className: 'ai-fit' }); draw('', '사내 API로 이야기해', [root.CEmongSettingsFields.llmTestControl(ctx), slot]); fitLine(slot, false); ctx.onFit(() => fitLine(slot, false)); }
      else draw('bad', '지금은 연결할 수 없어', [f.error || '잠깐 막혔어.'], [again], diagnosis());
    }
    find();
    return box;
  }

  root.CEmongSettingsAi = { buildEasyAi: buildEasyAi };
})(window);
