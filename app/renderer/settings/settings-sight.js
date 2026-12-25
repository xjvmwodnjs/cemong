/* 그림 보기: 지금 그림을 어떻게 읽는지 한 줄로 알려 주고, 시험 그림을 한 번 보내 본다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const LOCAL = '그림 속 글자는 이 PC에서 바로 읽어. ';

  function describe(s) {
    if (!s || s.ok === false) return '';
    if (!s.on) return LOCAL + '이미지 모델에는 보여 주지 않아.';
    if (s.error) return LOCAL + '이미지 모델은 아직 못 써: ' + s.error;
    if (!s.model) return LOCAL + '그림을 보는 AI는 아직 없어. 있으면 그래프나 사진 내용까지 읽을 수 있어.';
    if (s.sure || s.sees) return LOCAL + '그래프와 사진은 이미지 모델이 함께 봐: ' + s.model + ' (' + s.label + ')';
    if (s.sees === false) return LOCAL + '지금 쓰는 AI(' + s.model + ')는 그림을 못 봐. 이미지 모델이 따로 있으면 그래프나 사진 내용까지 읽을 수 있어.';
    return LOCAL + '지금 쓰는 AI(' + s.model + ')가 그림도 볼 수 있는지는 처음 그림을 줄 때 확인해.';
  }

  function buildSight(ctx) {
    const line = ui.el('p', { className: 'ai-text', text: LOCAL });
    const result = ui.el('p', { className: 'status-box hidden', role: 'status' });
    const load = async () => { const s = await ctx.sight.status(); const text = describe(s); if (text) line.textContent = text; go.disabled = Boolean(s && s.on === false); };
    const go = ui.el('button', { type: 'button', className: 'btn btn-sm', text: '그림 시험', onClick: async () => {
      go.disabled = true;
      result.className = 'status-box';
      result.textContent = '숫자와 도형이 든 시험 그림을 보내 보는 중이야. 내 자료는 보내지 않아.';
      const r = await ctx.sight.test();
      go.disabled = false;
      result.className = 'status-box ' + (r && r.ok ? 'is-ok' : 'is-error');
      result.textContent = r && r.ok ? r.message : (r && r.error) || '시험하지 못했어.';
      load();
    } });
    const box = ui.el('div', { className: 'field-row' },
      ui.el('strong', { className: 'field-label', text: '그림과 스캔 문서 읽기' }), line,
      root.CEmongSettingsFields.toggleField(ctx, { path: 'pictures.show', defaultValue: true, label: '이미지 모델에게도 보여 주기', desc: '이름이나 연락처가 보이는 줄은 까맣게 가리고 보내. 그림은 저장하지 않아.' }),
      ui.el('div', { className: 'ai-buttons' }, go), result);
    load();
    ctx.onFit(load);
    return box;
  }

  root.CEmongSettingsSight = { buildSight: buildSight, describe: describe };
})(window);
