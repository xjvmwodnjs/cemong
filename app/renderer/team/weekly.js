/* 주간 보고 탭: 과제와 이슈를 기간만큼 모아 그대로 붙여넣을 수 있는 글로 보여 준다 */
(function (root) {
  'use strict';
  const { el } = root.CEmongUI;
  const L = root.CEmongLedger;
  const state = { what: 'projects', days: '7', follow: false, unit: '' };
  let markdown = '';
  let built = false;
  let units = null; // 조직을 쓰는 팀에서 고르는 칸
  // 나에게 보이는 조직만 고를 수 있다. 조직을 안 쓰면 칸을 숨긴다
  function paintUnits() {
    const list = L.org?.on() ? L.orgKit.S.view.choices : [];
    if (!list.some((c) => c.id === state.unit)) state.unit = '';
    units.replaceChildren(...[['', '보이는 과제 모두'], ...list.map((c) => [c.id, L.orgKit.label(c.id)])].map(([value, text]) => el('option', { value, text })));
    units.value = state.unit; units.classList.toggle('hidden', state.what !== 'projects' || list.length < 2);
  }

  // 보고서에는 글자가 표시로 읽히지 않게 \가 붙어 있다. 화면에서는 떼고 보여 준다.
  const plain = (md) => md.replace(/\\([\\`*_{}<>#|])/g, '$1').replace(/ _(\d{4}-\d{2}-\d{2})_/g, ' ($1)');
  async function load() {
    const n = Number(state.days);
    const from = L.keyOf(new Date(Date.now() - (n - 1) * 86400000));
    const ids = state.what === 'projects' && state.unit ? L.orgGlance.idsOf(L.orgKit.S.view, (await L.api.projects({ all: true })).items || [], state.unit) : undefined;
    const r = state.what === 'projects' ? await L.api.weekly({ from, to: L.today(), follow: state.follow, ids }) : await root.cemong.team.weekly({ days: n });
    const box = document.getElementById('weekly');
    markdown = r.ok ? r.markdown || r.text || '' : '';
    if (!markdown.trim()) return L.fill(box, L.empty(r.ok ? 'idle' : 'error', r.ok ? '아직 쓸 내용이 없어' : '보고서를 못 만들었어', r.ok ? '기록이나 이슈가 쌓이면 여기에 저절로 모여.' : L.failed(r)));
    return L.fill(box, el('div', { className: 'md-body' }, root.CEmongMarkdown.render(plain(markdown))));
  }
  function build() {
    const bar = document.getElementById('weekly-bar');
    const seg = Object.entries({ projects: '과제', issues: L.termText('이슈') }).map(([k, label]) => L.button(label, () => { state.what = k; paint(); return load(); }, { cls: 'seg-btn' }));
    const days = L.pick({ 7: '지난 7일', 14: '지난 14일', 30: '지난 30일' }, state.days, { 'aria-label': '기간' });
    const follow = el('input', { type: 'checkbox' });
    const only = el('label', { className: 'check' }, follow, el('span', { text: '관심 과제만' }));
    days.addEventListener('change', () => { state.days = days.value; void load(); });
    units = L.pick({ '': '보이는 과제 모두' }, '', { 'aria-label': '조직' });
    units.addEventListener('change', () => { state.unit = units.value; void load(); });
    follow.addEventListener('change', () => { state.follow = follow.checked; void load(); });
    const paint = () => { seg.forEach((b, i) => { const on = (i ? 'issues' : 'projects') === state.what; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }); only.classList.toggle('hidden', state.what !== 'projects'); paintUnits(); };
    bar.append(el('div', { className: 'seg' }, seg), units, days, only, el('span', { className: 'pv-space' }),
      L.button('엑셀로 내보내기', () => L.exportSheet(null), { name: 'download', cls: 'btn' }),
      L.button('보고서 복사', async () => { if (!markdown) { L.toast('복사할 내용이 아직 없어.', 'warn'); return; } const r = await root.cemong.app.copy(markdown); if (r.ok) L.act('success', 2200); L.toast(r.ok ? '복사했어! 메일이나 메모에 붙여넣으면 돼.' : L.failed(r), r.ok ? undefined : 'error'); }, { name: 'copy', cls: 'btn btn-primary' }));
    paint();
    return paint;
  }
  L.weekly = { of(unit) { state.what = 'projects'; state.unit = unit; if (built) built.paint(); }, async show() { if (!built) built = { paint: build() }; else paintUnits(); await load(); } };
})(window);
