/* 설정의 "웹 대신 보기": 켜고 끄기, 어느 브라우저로 할지, 해 보기, 가 본 곳과 기억한 길을 보고 잊게 하기. 시키는 것은 대화창에서 한다 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const day = (v) => { const d = new Date(v); return isNaN(d) ? '' : (d.getMonth() + 1) + '/' + d.getDate(); };

  // 두 번 눌러야 잊는 단추
  function forget(text, run) {
    const b = ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: text }); let sure = false;
    b.addEventListener('click', () => { if (sure) { run(); return; } sure = true; b.textContent = '정말 잊을래?'; setTimeout(() => { sure = false; b.textContent = text; }, 4000); });
    return b;
  }
  const row = (title, sub, button) => ui.el('div', { className: 'web-row' }, ui.el('div', { className: 'web-row-text' }, ui.el('strong', { text: title }), ui.el('span', { className: 'field-help', text: sub })), button);

  function memory(api) {
    const box = ui.el('div', { className: 'learned-list' });
    async function draw() {
      const r = await api.list(); ui.clear(box);
      if (!r || !r.ok) return;
      box.appendChild(ui.el('p', { className: 'field-help', text: r.routes.length ? '같은 부탁을 다시 하면 이 길로 바로 다녀와. 괄호 안은 부탁할 때마다 바꿔 말해도 돼.' : '아직 기억한 길이 없어. 대화창에서 주소와 함께 시키면, 해낸 순서를 여기에 기억해.' }));
      for (const x of r.routes) box.appendChild(row(x.say, [x.host, x.steps + '걸음', x.count + '번 함', day(x.usedAt), x.missed ? '지난번에 막혀서 다시 찾았어' : ''].filter(Boolean).join(' · '), forget('잊기', async () => { await api.forget({ id: x.id }); draw(); })));
      if (r.places.length) box.appendChild(ui.el('p', { className: 'field-label web-head', text: '이름으로 불러도 되는 곳' }));
      for (const p of r.places) box.appendChild(row(p.name, p.url + (p.team ? ' · 팀이 넣어 줌' : ''), p.team ? null : forget('잊기', async () => { await api.forget({ place: p.url }); draw(); })));
    }
    draw();
    return { box: box, draw: draw };
  }

  function tryOut(api) {
    const out = ui.el('div', { className: 'status-box hidden', role: 'status' });
    const input = ui.el('input', { id: 'field-web-test', type: 'text', className: 'input', placeholder: '자주 가는 사내 주소를 넣어 봐 (비워도 돼)', maxLength: 2000, spellcheck: false });
    const go = ui.el('button', { type: 'button', className: 'btn', text: '해 보기' });
    const show = (bad, text) => { ui.clear(out); out.className = 'status-box' + (bad ? ' is-error' : ' is-ok'); out.appendChild(ui.el('span', { text: text })); };
    go.addEventListener('click', async () => {
      go.disabled = true; show(false, '뒤에서 열어 보는 중이야...');
      const r = await api.test(input.value.trim()); go.disabled = false;
      if (!r || !r.ok) show(true, (r && r.error) || '열지 못했어.');
      else if (r.login === undefined) show(false, r.browser + '로 할 수 있어. 주소를 넣으면 그 사이트가 열리는지도 볼게.');
      else show(false, r.login ? '열렸어. 로그인이 필요한 곳이라, 시킬 때 한 번 창을 보여 줄게. 로그인은 직접 하면 돼.' : '"' + r.title + '"이(가) 로그인 없이 바로 열렸어. 이제 대화창에서 시키면 돼.');
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go.click(); } });
    return ui.el('div', { className: 'field-row' }, ui.el('label', { className: 'field-label', for: 'field-web-test', text: '되는지 해 보기' }), ui.el('div', { className: 'input-row' }, input, go), out);
  }

  function buildWeb(ctx, makeCard) {
    const api = root.cemong && root.cemong.web;
    const list = api && memory(api);
    return makeCard('web', '웹 대신 보기', '대화창에서 "portal 주소 열어서 오늘 일정 알려 줘"처럼 시키면, 창을 띄우지 않고 뒤에서 찾아와. 로그인과 보내기, 결재, 삭제는 직접 하게 창을 보여 줘.',
      f.toggleField(ctx, { path: 'capabilities.web', label: '웹 대신 보기', desc: '내가 말한 주소와 가 본 곳만 바로 열고, 처음 보는 곳은 물어봐.', defaultValue: true }),
      api ? tryOut(api) : null,
      f.toggleField(ctx, { path: 'web.remember', label: '해낸 길 기억하기', desc: '다음에 같은 부탁을 하면 빠르고 똑같이 해. 이 PC에만 남고, 비밀번호와 페이지 내용은 적지 않아.', defaultValue: true }),
      list ? list.box : null,
      f.adminBox('고급: 어느 브라우저로 할지', f.radioCardsField(ctx, { path: 'web.browser', label: '브라우저', options: [
        { value: 'auto', label: '알아서 (추천)', desc: '엣지를 먼저, 없으면 크롬으로 해.' }, { value: 'edge', label: '엣지', desc: '회사 계정으로 저절로 로그인되는 곳이 많아.' },
        { value: 'chrome', label: '크롬', desc: '크롬에서만 잘 되는 사이트가 있을 때.' }, { value: 'inner', label: 'CE몽 안에서', desc: '둘 다 막힌 PC에서. CE몽을 끄면 로그인이 풀려.' }
      ] })));
  }

  root.CEmongSettingsWeb = { buildWeb: buildWeb };
})(window);
