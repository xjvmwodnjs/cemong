/* 오늘 카드 컨트롤러: 인사, 밀린 것, 오늘 할 일 최대 3개(체크 + 5초 되돌리기), 집중, 새싹 단계 */
(function (root) {
  'use strict';

  const STAGE_LABELS = ['새싹', '튼튼 새싹', '꽃봉오리', '꽃', '활짝 핀 꽃'];
  const UNDO_MS = 5000;
  const MAX_TODAY_SHOW = 3;

  // 오늘 날짜를 현지 YYYY-MM-DD 문자열로 만든다.
  function localDateKey(date) {
    const d = date || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  // today.get이 아직 없는 환경에서 시간대 인사와 날짜 라벨을 만든다.
  function fallbackHeader(date) {
    const d = date || new Date();
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    const h = d.getHours();
    const greeting = h < 12
      ? '좋은 아침이야! 오늘도 천천히 해보자.'
      : h < 18
        ? '왔어?! 오늘 어떤 일부터 같이 해볼까?'
        : '오늘 하루도 고생 많았어. 남은 일만 가볍게 챙겨볼까?';
    return {
      greeting: greeting,
      dateLabel: (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + days[d.getDay()] + ')'
    };
  }

  // 할 일 배열을 오늘 날짜 기준으로 밀린 것 / 오늘 / 예정으로 나눈다.
  function categorizeTodosFallback(items, nowDate) {
    const todayKey = localDateKey(nowDate);
    const open = (Array.isArray(items) ? items : []).filter((t) => t && t.status !== 'done');
    const overdue = [];
    const today = [];
    const upcoming = [];
    for (const t of open) {
      const due = t.due ? String(t.due).slice(0, 10) : '';
      if (due && due < todayKey) overdue.push(t);
      else if (due === todayKey) today.push(t);
      else upcoming.push(t);
    }
    const hdr = fallbackHeader(nowDate);
    return {
      greeting: hdr.greeting,
      dateLabel: hdr.dateLabel,
      overdue: overdue,
      today: today,
      upcoming: upcoming,
      openCount: open.length,
      focus: null,
      care: null
    };
  }

  // 새싹 단계 표시 한 줄 문구를 만든다(죄책감 없는 따뜻한 안내).
  function formatCareLine(care) {
    if (!care || typeof care !== 'object') return '';
    const stage = Math.max(0, Math.min(4, Number(care.stage) || 0));
    const label = care.stageLabel || STAGE_LABELS[stage] || STAGE_LABELS[0];
    if (stage >= 4 || care.nextAt === null || care.nextAt === undefined) {
      return '꽃 키우기 · ' + label + ' (활짝 피었어)';
    }
    const points = Number(care.points);
    const nextAt = Number(care.nextAt);
    if (Number.isFinite(points) && Number.isFinite(nextAt) && nextAt > points) {
      return '꽃 키우기 · ' + label + ' (다음 단계까지 ' + (nextAt - points) + ')';
    }
    return '꽃 키우기 · ' + label;
  }

  // 집중 종료 시각까지 남은 분을 계산한다.
  function formatFocusRemaining(focus, nowMs) {
    if (!focus || !focus.active) return '';
    const label = focus.label || '집중 시간';
    if (focus.endsAt) {
      const diffMin = Math.max(1, Math.ceil((new Date(focus.endsAt).getTime() - (nowMs || Date.now())) / 60000));
      if (Number.isFinite(diffMin)) return '집중 중 · ' + label + ' (' + diffMin + '분 남음)';
    }
    return '집중 중 · ' + label;
  }

  // 오늘 카드 컨트롤러를 만든다. 빈 화면과 제목줄 토글 서랍이 같은 상태와 5초 되돌리기를 공유한다.
  function createTodayController(opts) {
    const ui = opts.ui || root.CEmongUI;
    const api = opts.api;
    const emptySlot = opts.emptySlot;
    const drawerSlot = opts.drawerSlot;
    const undoMs = typeof opts.undoMs === 'number' ? opts.undoMs : UNDO_MS;

    let data = fallbackHeader();
    data.overdue = [];
    data.today = [];
    data.upcoming = [];
    data.openCount = 0;
    data.focus = null;
    data.care = null;

    let careEnabled = true;
    // 체크 직후 5초 동안 되돌리기를 보여주기 위해 방금 완료한 항목을 잠깐 유지한다.
    const pendingUndos = new Map();

    // 새 API(today.get)가 있으면 쓰고, 아직 없으면 기존 todo.list로 자연스럽게 채운다.
    async function refresh() {
      let next = null;
      if (api && api.today && typeof api.today.get === 'function') {
        try {
          const res = await api.today.get();
          if (res && res.ok !== false && res.item) next = res.item;
        } catch (_) { /* 구버전 프리로드 폴백 */ }
      }
      if (!next && api && api.todo && typeof api.todo.list === 'function') {
        try {
          const res = await api.todo.list({ status: 'open' });
          if (res && res.ok !== false) next = categorizeTodosFallback(res.items || []);
        } catch (_) { /* 무시 */ }
      }
      if (next) {
        data = next;
        if (opts.onCare && data.care) opts.onCare(data.care);
      }
      render();
    }

    // care:changed 이벤트로 새싹 정보만 즉시 반영한다.
    function setCare(care) {
      data = Object.assign({}, data, { care: care });
      render();
    }

    // focus:changed 이벤트로 집중 상태만 즉시 반영한다.
    function setFocus(focus) {
      data = Object.assign({}, data, { focus: focus });
      render();
    }

    // 설정의 care.enabled 값을 반영한다.
    function setCareEnabled(on) {
      careEnabled = on !== false;
      render();
    }

    // 체크박스를 누르면 바로 완료하고 5초 동안 되돌리기 버튼을 보여준다.
    async function completeWithUndo(item, section) {
      if (!api || !api.todo || !api.todo.update) return;
      const prev = pendingUndos.get(item.id);
      if (prev) clearTimeout(prev.timer);

      const timer = setTimeout(() => {
        pendingUndos.delete(item.id);
        refresh();
      }, undoMs);

      pendingUndos.set(item.id, { item: item, section: section, timer: timer });
      render();

      const res = await api.todo.update(item.id, { status: 'done' });
      if (res && res.ok === false) {
        clearTimeout(timer);
        pendingUndos.delete(item.id);
        if (opts.onToast) opts.onToast(res.error || '할 일을 완료하지 못했어. 다시 눌러봐.', 'error');
        render();
      } else if (opts.onTodosChanged) {
        opts.onTodosChanged();
      }
    }

    // 5초 안에 되돌리기를 누르면 다시 미완료로 돌린다.
    async function undoComplete(id) {
      const entry = pendingUndos.get(id);
      if (entry) {
        clearTimeout(entry.timer);
        pendingUndos.delete(id);
      }
      render();
      if (!api || !api.todo || !api.todo.update) return;
      const res = await api.todo.update(id, { status: 'open' });
      if (res && res.ok === false) {
        if (opts.onToast) opts.onToast(res.error || '되돌리지 못했어.', 'error');
      } else {
        if (opts.onToast) opts.onToast('다시 할 일에 돌려놨어.');
        if (opts.onTodosChanged) opts.onTodosChanged();
        refresh();
      }
    }

    // 섹션 목록에 아직 5초 되돌리기 중인 항목을 중복 없이 합친다.
    function mergeWithUndos(items, section, limit) {
      const base = Array.isArray(items) ? items : [];
      const seen = new Set();
      const merged = [];
      for (const entry of pendingUndos.values()) {
        if (entry.section === section) {
          seen.add(entry.item.id);
          merged.push({ item: entry.item, undoing: true });
        }
      }
      for (const item of base) {
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        merged.push({ item: item, undoing: false });
      }
      return {
        shown: merged.slice(0, limit),
        total: merged.length
      };
    }

    // 할 일 한 줄(체크박스 + 제목 + 마감/고객 배지 또는 되돌리기 버튼)을 만든다.
    function renderTodoRow(entry, section) {
      const item = entry.item;
      if (entry.undoing) {
        return ui.el('div', { className: 'today-todo-row is-done-undo', role: 'status', 'aria-live': 'polite' },
          ui.el('span', { className: 'today-done-mark', 'aria-hidden': 'true' }, ui.icon('check', 13)),
          ui.el('span', { className: 'today-todo-title is-struck', text: item.title }),
          ui.el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm today-undo-btn',
            text: '되돌리기',
            onClick: () => undoComplete(item.id)
          })
        );
      }

      const checkbox = ui.el('input', {
        type: 'checkbox',
        className: 'today-todo-check',
        'aria-label': item.title + ' 완료 표시',
        onChange: () => completeWithUndo(item, section)
      });

      const meta = item.customer ? ui.el('span', { className: 'today-todo-tag', text: item.customer }) : null;
      return ui.el('label', { className: 'today-todo-row' },
        checkbox,
        ui.el('span', { className: 'today-todo-title', text: item.title }),
        meta
      );
    }

    // 오늘 카드 DOM을 조립한다.
    function buildCard(inDrawer) {
      const overdueSet = mergeWithUndos(data.overdue, 'overdue', MAX_TODAY_SHOW);
      const todaySet = mergeWithUndos(data.today, 'today', MAX_TODAY_SHOW);
      const hasAnyActionable = overdueSet.shown.length > 0 || todaySet.shown.length > 0;
      const totalShown = overdueSet.shown.length + todaySet.shown.length;
      const extraCount = Math.max(0, (Number(data.openCount) || 0) - totalShown);

      const header = ui.el('div', { className: 'today-head' },
        ui.el('div', { className: 'today-head-main' },
          ui.el('p', { className: 'today-greeting', text: data.greeting || '왔어?! 오늘 어떤 일부터 같이 해볼까?' }),
          data.dateLabel ? ui.el('span', { className: 'today-date', text: data.dateLabel }) : null
        ),
        inDrawer ? ui.el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-icon today-close-btn',
          'aria-label': '오늘 카드 닫기',
          title: '닫기',
          onClick: () => opts.onCloseDrawer && opts.onCloseDrawer()
        }, ui.icon('close', 14)) : null
      );

      const body = ui.el('div', { className: 'today-body' });

      if (data.focus && data.focus.active) {
        const stopFocusBtn = api && api.focus && typeof api.focus.stop === 'function'
          ? ui.el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              text: '끝내기',
              onClick: async () => { await api.focus.stop(); refresh(); }
            })
          : null;
        body.appendChild(ui.el('div', { className: 'today-focus-bar' },
          ui.el('span', { className: 'today-focus-text', text: formatFocusRemaining(data.focus) }),
          stopFocusBtn
        ));
      }

      if (overdueSet.shown.length > 0) {
        const group = ui.el('div', { className: 'today-group is-overdue' },
          ui.el('div', { className: 'today-group-head' },
            ui.el('span', { className: 'today-group-label', text: '밀린 것' }),
            ui.el('span', { className: 'badge badge-cream', text: String(overdueSet.total) })
          )
        );
        for (const entry of overdueSet.shown) group.appendChild(renderTodoRow(entry, 'overdue'));
        body.appendChild(group);
      }

      if (todaySet.shown.length > 0) {
        const group = ui.el('div', { className: 'today-group' },
          ui.el('div', { className: 'today-group-head' },
            ui.el('span', { className: 'today-group-label', text: '오늘 할 일' }),
            ui.el('span', { className: 'badge', text: String(todaySet.total) })
          )
        );
        for (const entry of todaySet.shown) group.appendChild(renderTodoRow(entry, 'today'));
        body.appendChild(group);
      }

      if (!hasAnyActionable) {
        body.appendChild(ui.el('p', {
          className: 'today-drop-hint',
          text: '오늘 급한 할 일은 없어. 파일이나 메일을 여기 끌어다 놓으면 내가 읽고 정리해 줄게.'
        }));
      }

      const footer = ui.el('div', { className: 'today-foot' });
      const careLine = careEnabled ? formatCareLine(data.care) : '';
      if (careLine) {
        footer.appendChild(ui.el('span', { className: 'today-care-line', text: careLine }));
      }
      if (extraCount > 0 || (data.upcoming && data.upcoming.length > 0)) {
        const openTodosBtn = ui.el('button', {
          type: 'button',
          className: 'today-more-link',
          text: extraCount > 0 ? '할 일 ' + extraCount + '개 더 보기' : '할 일 보기',
          onClick: () => opts.onOpenTodos && opts.onOpenTodos()
        });
        footer.appendChild(openTodosBtn);
      }

      const card = ui.el('section', { className: 'today-card', 'aria-label': '오늘 카드' }, header, body);
      if (footer.childElementCount > 0) card.appendChild(footer);
      return card;
    }

    // 빈 화면과 서랍 슬롯 중 필요한 곳에 오늘 카드를 다시 그린다.
    function render() {
      if (emptySlot) {
        ui.clear(emptySlot);
        emptySlot.appendChild(buildCard(false));
      }
      if (drawerSlot && !drawerSlot.classList.contains('hidden')) {
        ui.clear(drawerSlot);
        drawerSlot.appendChild(buildCard(true));
      }
    }

    // 진행 중인 타이머를 정리한다.
    function destroy() {
      for (const entry of pendingUndos.values()) clearTimeout(entry.timer);
      pendingUndos.clear();
    }

    return {
      refresh: refresh,
      render: render,
      setCare: setCare,
      setFocus: setFocus,
      setCareEnabled: setCareEnabled,
      completeWithUndo: completeWithUndo,
      undoComplete: undoComplete,
      destroy: destroy
    };
  }

  // ui.js를 고치지 않고 제목줄 오늘 카드용 달력 아이콘을 안전하게 만든다.
  function makeTodayIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = root.document.createElementNS(ns, 'svg');
    for (const [k, v] of [['width', '15'], ['height', '15'], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) {
      svg.setAttribute(k, v);
    }
    for (const d of ['M4 6H20V20H4Z', 'M8 3V7', 'M16 3V7', 'M4 11H20']) {
      const p = root.document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  const exported = {
    makeTodayIcon: makeTodayIcon,
    STAGE_LABELS: STAGE_LABELS,
    UNDO_MS: UNDO_MS,
    MAX_TODAY_SHOW: MAX_TODAY_SHOW,
    categorizeTodosFallback: categorizeTodosFallback,
    formatCareLine: formatCareLine,
    formatFocusRemaining: formatFocusRemaining,
    createTodayController: createTodayController
  };

  if (root && typeof root === 'object') root.CEmongChatToday = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
