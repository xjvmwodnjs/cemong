/* 과제 만들기·고치기·합치기·치우기·내보내기 창 */
(function (root) {
  'use strict';
  const { el } = root.CEmongUI;
  const L = root.CEmongLedger;

  // 새 과제. project가 있으면 고치기.
  L.projectForm = function projectForm(project, done) {
    const p = project || { name: '', customer: '', goal: '', due: '', stage: 'doing', aliases: [] };
    const name = el('input', { className: 'input', value: p.name, maxlength: 60, 'data-first': true, placeholder: '예: 고객A 신규 샘플' });
    const customer = el('input', { className: 'input', value: p.customer, maxlength: 60 });
    const goal = el('textarea', { className: 'textarea', rows: 3, maxlength: 300, value: p.goal, placeholder: '무엇이 되면 끝난 걸까?' });
    const due = el('input', { type: 'date', max: '9999-12-31', className: 'input', value: p.due || '' });
    const stage = L.pick(L.STAGES, p.stage);
    const aliases = el('input', { className: 'input', value: p.aliases.join(', '), placeholder: '예: A사 샘플, 에이샘플' });
    const who = project ? null : L.org?.field(); // 조직별로 나눠 보는 팀에서만
    const msg = el('p', { className: 'form-bad', 'aria-live': 'polite' });
    const save = L.button(project ? '고치기' : '만들기', async () => {
      const input = { name: name.value, customer: customer.value, goal: goal.value, due: due.value || null, stage: stage.value, aliases: aliases.value.split(','), ...(who?.value() ? { place: who.value() } : {}) };
      const r = project ? await L.api.setProject(project.id, input) : await L.api.addProject(input);
      if (!r.ok) { msg.textContent = L.failed(r); return; }
      s.close();
      if (!project) L.act('cheer', 3000);
      L.toast(r.waiting ? r.note : project ? '과제를 고쳤어.' : r.found ? `새 과제를 만들었어! 먹여 둔 자료에서 담을 거리 ${r.found}개를 찾았어.` : '새 과제를 만들었어!', r.waiting ? 'warn' : undefined);
      done(r.id);
    }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: project ? '과제 고치기' : '새 과제', body: [L.field('이름', name), el('div', { className: 'field-row' }, L.field(L.termText('고객'), customer), L.field('기한', due), L.field('단계', stage)), who?.node,
      L.field('목표', goal), L.field('다르게 부르는 이름', aliases, '쉼표로 나눠 적어 두면 메일에서 그 이름이 나와도 이 과제로 알아봐.'), msg], foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save] });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });
  };

  function merge(project, projects, done) {
    const others = projects.filter((p) => p.id !== project.id);
    if (!others.length) { L.toast('합칠 다른 과제가 없어.'); return; }
    const to = L.pick(Object.fromEntries(others.map((p) => [p.id, p.name])), others[0].id, { 'data-first': true });
    const msg = el('p', { className: 'form-bad', 'aria-live': 'polite' });
    const s = L.sheet({ title: '과제 합치기', body: [el('p', { className: 'sheet-text', text: `'${project.name}'의 기록을 모두 다른 과제로 옮겨 볼게. 같은 과제가 두 이름으로 있을 때 써.` }), L.field('어디로 합칠까?', to), msg], foot: [L.button('그만', () => s.close(), { cls: 'btn' }), L.button('합치기', async () => {
      const r = await L.api.mergeProject(project.id, to.value);
      if (!r.ok) { msg.textContent = L.failed(r); return; }
      s.close(); L.toast('하나로 합쳤어.'); done(to.value);
    }, { cls: 'btn btn-primary' })] });
  }
  L.exportSheet = function exportSheet(project) {
    const format = L.pick({ xlsx: '엑셀 (과제·기록·열린 일·바뀐 내역)', csv: 'CSV (기록만)', md: '글 (한 장 요약)', jsonl: '줄 단위 JSON (다른 도구로 옮길 때)' }, 'xlsx', { 'data-first': true });
    const scope = L.pick(project ? { one: `'${project.name}'만`, all: '모든 과제' } : { all: '모든 과제' }, project ? 'one' : 'all');
    const msg = el('p', { className: 'form-bad', 'aria-live': 'polite' });
    const s = L.sheet({ title: '내보내기', body: [L.field('모양', format), L.field('범위', scope), el('p', { className: 'sheet-text', text: '이름과 연락처는 이미 빠진 글만 나가고, 가려 둔 기록은 들어가지 않아.' }), msg], foot: [L.button('그만', () => s.close(), { cls: 'btn' }), L.button('저장할 곳 고르기', async () => {
      const r = await L.api.exportFile({ format: format.value, ids: scope.value === 'one' ? [project.id] : null });
      if (r.canceled) return;
      if (!r.ok) { msg.textContent = L.failed(r); return; }
      s.close(); L.act('success', 2400); L.toast(`기록 ${r.records}건을 저장했어.`);
    }, { cls: 'btn btn-primary', name: 'download' })] });
  };
  L.projectMenu = (anchor, project, projects, done) => L.menu(anchor, [
    { label: '과제 고치기', run: () => L.projectForm(project, done) },
    { label: '내보내기', name: 'download', run: () => L.exportSheet(project) },
    { label: '다른 과제와 합치기', run: () => merge(project, projects, done) },
    { label: '목록에서 치우기', name: 'trash', danger: true, run: async () => {
      if (!(await L.ask({ title: `'${project.name}'을(를) 치울까?`, text: '모두의 목록에서 안 보이게 돼. 만든 사람과 관리자만 할 수 있어. 끝난 과제라면 단계를 "끝"으로 바꾸는 게 좋아.', yes: '치울래', danger: true }))) return;
      const r = await L.api.hideProject(project.id);
      if (!r.ok) { L.toast(L.failed(r), 'error'); return; }
      L.toast('목록에서 치웠어.'); done('');
    } }
  ]);
})(window);
