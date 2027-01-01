/* 설정 "새 버전" 카드. 지금 어떤 판인지, 새 판을 받고 있는지, 언제 갈아입는지를 한 줄로 보여 준다 */
(function (root) {
  'use strict';
  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const { el } = ui;
  const api = () => root.cemong?.update;
  let refresh = null;
  if (typeof root.cemong?.on === 'function') root.cemong.on('data:changed', (p) => { if (refresh && p && ['update', 'all'].includes(p.kind)) refresh(); });

  const when = (n) => { const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(String(n || '')); return m ? ` (${Number(m[2])}월 ${Number(m[3])}일에 만듦)` : ''; };
  // [상자 모양, 할 말]
  function lineOf(s) {
    if (!s || s.ok === false) return ['', '이 실행에서는 새 버전을 확인할 수 없어.'];
    const next = s.next ? `새 버전 ${s.next.version}` : '';
    const mine = `지금 ${s.version}${when(s.release)}`;
    if (!s.installed) return ['', `${mine}. 설치해서 쓰는 CE몽만 스스로 갈아입을 수 있어.`];
    if (!s.hasKey) return ['', `${mine}. 우리 팀은 아직 자동 업데이트를 쓰지 않아. 새 버전이 나오면 말풍선으로 알려 줄게.`];
    if (!s.auto) return ['', `${mine}. 자동으로 갈아입기를 꺼 뒀어.`];
    const lines = {
      get: `${next} 받는 중이야. ${s.percent}%`, build: `${next} 준비하는 중이야.`, leave: '옷 갈아입는 중이야. 곧 다시 올게!',
      ready: `${next} 준비 끝! 자리를 비우면 갈아입을게.`, soon: `${next} 곧 받을 거야. 한꺼번에 몰리지 않게 조금 기다리는 중이야.`,
      share: `${next} 조금씩 나눠 주는 중이야. 차례가 오면 저절로 받아.`, hold: `${next} 나눠 주기는 팀에서 잠깐 멈춰 뒀어. 기다리면 돼.`,
      gaveUp: `${next}, 이 PC에서는 잘 안 돼서 쓰던 버전 그대로야. 팀의 CE몽 담당에게 알려 줘.`
    };
    if (s.problem && !['get', 'build', 'leave', 'ready'].includes(s.phase)) return [' is-error', `${mine}. ${s.problem}`];
    return s.phase === 'latest' ? [' is-ok', s.checkedAt ? `${mine}. 가장 새 버전이야!` : `${mine}. 조금 뒤에 새 버전이 있는지 볼게.`] : [s.phase === 'gaveUp' ? ' is-error' : '', `${mine}. ${lines[s.phase] || ''}`];
  }

  function buildUpdate(ctx, makeCard) {
    const line = el('div', { className: 'status-box', role: 'status', text: '확인하는 중...' });
    const note = el('p', { className: 'field-help hidden' });
    const look = el('button', { type: 'button', className: 'btn btn-sm', text: '지금 확인', onClick: async () => { look.disabled = true; try { show(await api().check()); } finally { look.disabled = false; } } });
    const news = root.CEmongReleaseNews?.create({ api: root.cemong, ui, onTry: (text) => api().tryNote(text), onError: (text) => ctx.toast(text, 'error') });
    const archive = news && el('button', { type: 'button', className: 'btn btn-sm', text: '새로 바뀐 것', onClick: () => news.open({ back: archive }) });
    const now = el('button', { type: 'button', className: 'btn btn-primary btn-sm hidden', text: '지금 갈아입기', onClick: async () => {
      now.disabled = true;
      const r = await api().now();
      if (r && r.ok === false) { now.disabled = false; ctx.toast(r.error || '지금은 못 했어. 조금 뒤에 다시 해 볼게.', 'error'); refresh(); }
    } });
    const more = el('div', { className: 'field-list' });
    function show(s) {
      const [cls, text] = lineOf(s);
      line.className = `status-box${cls}`;
      line.textContent = text;
      const notes = s?.next?.notes;
      note.textContent = notes ? `바뀐 것: ${notes}` : '';
      note.classList.toggle('hidden', !notes);
      const on = Boolean(s && s.installed && s.hasKey);
      more.classList.toggle('hidden', !on);
      look.classList.toggle('hidden', !on || !s.auto || ['get', 'build', 'leave'].includes(s.phase));
      now.classList.toggle('hidden', !on || s.phase !== 'ready');
    }
    refresh = async () => show(api() ? await api().status() : null);
    more.append(
      f.toggleField(ctx, { path: 'update.auto', defaultValue: true, label: '새 버전으로 알아서 갈아입기', desc: '일하는 동안 조용히 받아 두고, 자리를 비웠을 때 잠깐 껐다 켜져. 할 일과 대화는 그대로야. 잘 안 켜지면 쓰던 버전으로 스스로 돌아와.', onChange: async (on) => { await ctx.savePatch({ update: { auto: on } }); await refresh(); } }),
      f.toggleField(ctx, { path: 'update.early', label: '새 버전을 먼저 받아 보기', desc: '팀에 조금씩 나눠 줄 때 차례를 기다리지 않고 바로 받아.' }),
      el('p', { className: 'field-help', text: '우리 팀 담당이 서명한 것만 받아. 누가 어떤 버전을 쓰는지는 모으지 않아.' }));
    void refresh();
    return makeCard('update', '새 버전', '새로 나온 CE몽으로 바꾸는 곳이야. 보통은 저절로 바뀌어.', line, note, el('div', { className: 'input-row' }, now, look, archive), more);
  }
  root.CEmongSettingsUpdate = { buildUpdate, lineOf };
})(window);
