/* 설정 "비서 기능" 카드: 오늘 AI 남은 횟수, 하루 상한, 기능별 켜기/끄기, 권한 안내, 읽지 못한 기능 */
(function (root) {
  'use strict';

  let activeRefresh = null;

  if (root && root.cemong && typeof root.cemong.on === 'function') {
    root.cemong.on('data:changed', (p) => {
      if (p && (p.kind === 'features' || p.kind === 'all') && activeRefresh) activeRefresh();
    });
    root.cemong.on('settings:changed', () => {
      if (activeRefresh) activeRefresh();
    });
  }

  // 정책 locked의 평탄 키와 중첩 키 모두에서 잠긴 값을 꺼낸다.
  function lockedValue(policy, dotPath, fields) {
    if (!policy || !policy.locked || Array.isArray(policy.locked)) return undefined;
    if (Object.prototype.hasOwnProperty.call(policy.locked, dotPath)) return policy.locked[dotPath];
    return fields.getPath(policy.locked, dotPath, undefined);
  }

  // 정책이 features.off나 features.on을 잠갔을 때 해당 기능 스위치를 잠글지 판별한다.
  function isFeatureLocked(policy, item, fields) {
    const lockedOff = fields.isLocked(policy, 'features.off');
    const lockedOn = fields.isLocked(policy, 'features.on');
    const offList = lockedValue(policy, 'features.off', fields);
    const onList = lockedValue(policy, 'features.on', fields);
    if (Array.isArray(offList) && offList.includes(item.id)) return true;
    if (Array.isArray(onList) && onList.includes(item.id)) return true;
    if (lockedOff && (item.enabled || !Array.isArray(offList))) return true;
    if (lockedOn && (!item.enabled || !Array.isArray(onList))) return true;
    return false;
  }

  // 권한 키를 기존 설정 화면의 한국어 이름으로 바꾼다.
  function capabilityLabel(fields, key) {
    const list = (fields && fields.CAPABILITY_ITEMS) || [];
    const found = list.find((c) => c.key === key);
    return found ? found.label : key;
  }

  function buildFeaturesCard(ctx, makeCard) {
    const ui = ctx.ui || root.CEmongUI;
    const fields = ctx.fields || root.CEmongSettingsFields;
    const apiFeat = ctx.features || (root.cemong && root.cemong.features);

    const aiLeftEl = ui.el('p', { className: 'feat-ai-left', text: '오늘 AI 남은 횟수를 확인하는 중...' });
    const masterNoticeEl = ui.el('div', { className: 'status-box hidden' });
    const listSlot = ui.el('div', { className: 'feat-set-list' });
    const errSlot = ui.el('div', { className: 'feat-errors hidden' });

    function syncMasterNotice() {
      const enabled = fields.getPath(ctx.settings, 'capabilities.features', true) !== false;
      ui.clear(masterNoticeEl);
      if (enabled) {
        masterNoticeEl.classList.add('hidden');
        return;
      }
      masterNoticeEl.classList.remove('hidden');
      const lockedCap = fields.isLocked(ctx.policy, 'capabilities.features');
      masterNoticeEl.appendChild(ui.el('div', { className: 'field-label-bar' },
        ui.el('span', { text: "'허락한 것'에서 '비서 기능' 권한이 꺼져 있어서 지금은 비서 기능이 쉬고 있어." }),
        lockedCap ? fields.lockBadge(ui) : null
      ));
    }

    function renderList(res) {
      ui.clear(listSlot);
      ui.clear(errSlot);
      errSlot.classList.add('hidden');

      if (!res || res.ok === false) {
        aiLeftEl.textContent = '';
        listSlot.appendChild(ui.el('div', {
          className: 'status-box is-error',
          role: 'alert',
          text: (res && res.error) || '비서 기능 목록을 불러오지 못했어.'
        }));
        return;
      }

      const aiLeft = Number.isFinite(Number(res.aiLeft)) ? Math.max(0, Number(res.aiLeft)) : 0;
      aiLeftEl.textContent = '오늘 AI를 ' + aiLeft + '번 더 쓸 수 있어';

      const items = Array.isArray(res.items) ? res.items : [];
      if (items.length === 0) {
        listSlot.appendChild(ui.el('p', { className: 'field-help', text: '아직 들어 있는 비서 기능이 없어.' }));
      } else {
        for (const item of items) {
          const locked = isFeatureLocked(ctx.policy, item, fields);
          const inputId = 'feat-toggle-' + item.id;
          const toggle = ui.el('input', {
            id: inputId,
            type: 'checkbox',
            className: 'switch-input',
            checked: Boolean(item.enabled),
            disabled: locked,
            onChange: async () => {
              const nextVal = toggle.checked;
              toggle.disabled = true;
              const out = apiFeat && typeof apiFeat.setEnabled === 'function'
                ? await apiFeat.setEnabled(item.id, nextVal)
                : { ok: false, error: '지금은 기능을 바꿀 수 없어.' };
              if (!out || out.ok === false) {
                toggle.checked = !nextVal;
                toggle.disabled = locked;
                if (ctx.toast) ctx.toast((out && out.error) || '기능 상태를 바꾸지 못했어.', 'error');
                return;
              }
              renderList(out);
            }
          });

          const needs = Array.isArray(item.needs) ? item.needs.filter(Boolean) : [];
          const needNote = needs.length > 0
            ? ui.el('p', {
                className: 'feat-need-note',
                text: needs.map((k) => "'" + capabilityLabel(fields, k) + "'").join(', ') + ' 권한을 켜면 움직여.'
              })
            : null;

          listSlot.appendChild(ui.el('div', { className: 'feat-set-item' },
            ui.el('div', { className: 'feat-set-main' },
              ui.el('div', { className: 'field-label-bar' },
                ui.el('label', { className: 'field-label', for: inputId, text: item.label || item.id }),
                item.usesAi ? ui.el('span', { className: 'badge badge-cream', text: 'AI 사용' }) : null,
                locked ? fields.lockBadge(ui) : null
              ),
              item.about ? ui.el('p', { className: 'field-help feat-set-about', text: item.about }) : null,
              needNote
            ),
            ui.el('span', { className: 'switch' }, toggle)
          ));
        }
      }

      const errors = Array.isArray(res.errors) ? res.errors.filter((e) => e && e.id) : [];
      if (errors.length > 0) {
        errSlot.classList.remove('hidden');
        errSlot.appendChild(ui.el('p', { className: 'feat-errors-title', text: '읽지 못한 기능' }));
        for (const err of errors) {
          errSlot.appendChild(ui.el('p', {
            className: 'feat-error-line',
            text: err.id + ' · ' + (err.reason || '형식을 확인해 줘.')
          }));
        }
      }
    }

    async function load() {
      syncMasterNotice();
      if (!apiFeat || typeof apiFeat.list !== 'function') {
        renderList({ ok: false, error: '이 실행에서는 비서 기능을 불러올 수 없어.' });
        return;
      }
      try {
        const res = await apiFeat.list();
        renderList(res);
      } catch (_) {
        renderList({ ok: false, error: '비서 기능 목록을 불러오지 못했어.' });
      }
    }

    activeRefresh = load;

    const aiLimitField = fields.radioCardsField(ctx, {
      path: 'features.aiPerDay', label: '하루에 AI를 얼마나 쓸까', compact: true, near: true, now: (n) => `지금 ${n}번`,
      options: [{ value: 0, label: '안 쓰기' }, { value: 10, label: '아껴서' }, { value: 30, label: '보통' }, { value: 100, label: '넉넉히' }],
      help: '비서 기능이 스스로 쓰는 횟수야. 하루에 0번, 10번, 30번, 100번까지. 네가 묻는 것은 세지 않아.'
    });

    const quotaBox = ui.el('div', { className: 'feat-quota-box' }, aiLeftEl, aiLimitField);
    const card = makeCard('features', '비서 기능',
      '때가 되면 먼저 챙겨 주는 도우미들이야. 필요한 것만 켜 둬.',
      masterNoticeEl,
      listSlot,
      quotaBox,
      errSlot
    );

    load();
    return card;
  }

  const exported = {
    buildFeaturesCard: buildFeaturesCard,
    isFeatureLocked: isFeatureLocked,
    capabilityLabel: capabilityLabel
  };

  if (root && typeof root === 'object') root.CEmongSettingsFeatures = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
