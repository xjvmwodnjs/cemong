/* 설정 "진단" 카드와 어디서든 쓰는 진단 결과 렌더러. AI를 부르지 않고 이 PC만 검사한다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;

  const ICON = { ok: 'check', warn: 'alert', fail: 'close', skip: 'minus' };
  const WORD = { ok: '정상', warn: '주의', fail: '문제', skip: '건너뜀' };

  // 진단 결과를 slot에 그린다. compact면 문제·주의만 보여서 OpenCode 카드 안에서도 짧게 쓴다.
  function renderResult(slot, res, opts) {
    ui.clear(slot);
    if (!res || res.ok === false) {
      slot.appendChild(ui.el('div', {
        className: 'status-box is-error', role: 'alert',
        text: (res && res.error) || '진단을 돌리지 못했어. 앱을 다시 켜보고, 계속되면 팀장에게 알려줘.'
      }));
      return;
    }

    const items = (Array.isArray(res.items) ? res.items : []).filter((it) => it && it.id);
    const fails = items.filter((it) => it.status === 'fail').length;
    const warns = items.filter((it) => it.status === 'warn').length;
    const compact = Boolean(opts && opts.compact);
    const shown = compact ? items.filter((it) => it.status === 'fail' || it.status === 'warn') : items;

    slot.appendChild(ui.el('p', {
      className: 'diag-summary',
      text: fails
        ? '문제 ' + fails + '개' + (warns ? ' · 주의 ' + warns + '개' : '') + '를 찾았어. "해 보기"를 하나씩 따라 해줘!'
        : warns ? '큰 문제는 없어. 주의 ' + warns + '개만 있어!' : '전부 정상이야! 아픈 데가 없어.'
    }));

    for (const it of shown) {
      slot.appendChild(ui.el('div', { className: 'diag-item is-' + (it.status || 'skip') },
        ui.icon(ICON[it.status] || 'minus', 15),
        ui.el('div', null,
          ui.el('p', { className: 'diag-item-head', text: (it.label || it.id) + (compact ? '' : ' · ' + (WORD[it.status] || '건너뜀')) }),
          it.detail ? ui.el('p', { className: 'diag-item-detail', text: it.detail }) : null,
          it.fix ? ui.el('p', { className: 'diag-item-fix', text: '해 보기: ' + it.fix }) : null
        )
      ));
    }
  }

  // "진단" 카드: 지금 점검 → 결과 목록 → 결과 복사(가림된 보고서) → 기록 폴더.
  function buildDiagnoseCard(ctx, makeCard) {
    let lastText = '';
    let running = false;

    const resultSlot = ui.el('div', { className: 'diag-list', role: 'status', 'aria-live': 'polite' });

    async function run() {
      if (running) return;
      running = true;
      runBtn.disabled = true;
      ui.clear(resultSlot);
      resultSlot.appendChild(ui.el('p', { className: 'field-help', text: '이 PC를 점검하는 중이야... 금방 끝나!' }));
      const res = await ctx.diagnose();
      running = false;
      runBtn.disabled = false;
      lastText = res && res.ok ? (res.text || '') : '';
      copyBtn.disabled = !lastText;
      renderResult(resultSlot, res);
    }

    const runBtn = ui.el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: run },
      ui.icon('sparkles', 14), ui.el('span', { text: '지금 점검' }));

    const copyBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      disabled: true,
      onClick: async () => {
        if (!lastText) return;
        const res = await ctx.copyText(lastText);
        ctx.toast(res && res.ok === false ? '복사가 안 됐어. 결과를 직접 긁어서 보내줘.' : '진단 결과를 복사했어! 그대로 팀장에게 붙여 보내면 돼.');
      }
    }, ui.icon('copy', 14), ui.el('span', { text: '결과 복사' }));

    const logsBtn = ui.el('button', {
      type: 'button',
      className: 'btn btn-sm',
      onClick: async () => {
        const res = await ctx.openLogs();
        if (res && res.ok === false) ctx.toast(res.error || '기록 폴더를 열지 못했어.', 'error');
      }
    }, ui.icon('folder', 14), ui.el('span', { text: '기록 폴더 열기' }));

    return makeCard('diagnose', '진단',
      '뭔가 안 될 때 어디가 아픈지 한 번에 보여줘. AI를 부르지 않고 이 PC만 검사해.',
      ui.el('div', { className: 'input-row' }, runBtn, copyBtn, logsBtn),
      resultSlot);
  }

  root.CEmongSettingsDiagnose = { buildDiagnoseCard: buildDiagnoseCard, renderResult: renderResult };
})(window);
