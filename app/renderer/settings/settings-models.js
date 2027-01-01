/* 일마다 맡길 AI 고르기: 그림을 보는 AI, 글만 빨리 정리하는 AI. 이름을 적지 않고, 그때 불러온 목록에서 고른다 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const ROLES = [
    { path: 'opencode.imageModel', label: '그림을 보는 AI', none: '알아서 (지금 쓰는 AI가 볼 수 있으면 그것)', picture: true, help: '회사에 이미지용 AI가 따로 있으면 골라 줘.' },
    { path: 'opencode.fastModel', label: '글을 빨리 정리하는 AI', none: '지금 쓰는 AI가 함께', help: '자료 요약이나 과제 기록 초안처럼 짧은 정리를 맡겨. 가벼운 AI를 고르면 기다리는 시간이 줄어.' }
  ];

  function optionsOf(items, role, current) {
    const fit = items.filter((m) => role.picture || !m.picture);
    const first = role.picture ? fit.filter((m) => m.picture || m.sees).concat(fit.filter((m) => !m.picture && !m.sees)) : fit; // 그림을 본다고 표시된 것을 앞에
    const list = [{ value: '', label: role.none }].concat(first.map((m) => ({ value: m.id, label: m.name + (role.picture && m.sees ? ' · 그림을 봄' : '') })));
    if (current && !list.some((o) => o.value === current)) list.push({ value: current, label: current + ' (지금 목록에는 없어)' });
    return list;
  }

  function buildRoles(ctx) {
    const box = ui.el('div', { className: 'ai-roles hidden' });
    async function load(force) {
      const r = await ctx.models.list(force);
      ui.clear(box);
      box.classList.toggle('hidden', !(r && r.ok && r.on)); // 아직 안 이어졌거나 사내 API로 바로 부르면 고를 것이 없다
      if (!r || !r.ok || !r.on) return;
      const pace = root.CEmongModels;
      const timed = r.items.filter((m) => m.firstMs > 0).map((m) => m.name + ' ' + Math.max(1, Math.round(m.firstMs / 1000)) + '초');
      box.appendChild(ui.el('strong', { className: 'field-label', text: '일마다 맡길 AI' }));
      box.appendChild(ui.el('div', { className: 'field-grid-2' }, ...ROLES.map((role) => f.selectField(ctx, { path: role.path, label: role.label, help: role.help, options: optionsOf(r.items, role, f.getPath(ctx.settings, role.path, '')) }))));
      if (pace && timed.length) box.appendChild(ui.el('p', { className: 'field-help', text: '이 PC에서 첫 답까지 걸린 시간: ' + timed.join(' · ') }));
      box.appendChild(ui.el('div', { className: 'ai-buttons' }, ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '목록 다시 불러오기', onClick: (e) => { e.currentTarget.disabled = true; load(true); } })));
    }
    load(false);
    ctx.onFit(() => load(false));
    return box;
  }

  root.CEmongSettingsModels = { buildRoles: buildRoles, optionsOf: optionsOf };
})(window);
