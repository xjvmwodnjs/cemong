/* CE몽 화면 공통 도우미: 안전한 DOM 생성, 마스코트 제어, 날짜 표시, 아이콘 */
(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const ICON_PATHS = {
    send: ['M22 2L11 13', 'M22 2L15 22L11 13L2 9L22 2Z'],
    stop: ['M6 6H18V18H6Z'],
    plus: ['M12 5V19', 'M5 12H19'],
    check: ['M5 13L9 17L19 7'],
    trash: ['M3 6H21', 'M8 6V4H16V6', 'M6 6L7 20H17L18 6'],
    search: ['M11 4A7 7 0 1 0 11 18A7 7 0 1 0 11 4Z', 'M20 20L16.2 16.2'],
    paperclip: ['M21 11.5L12.6 19.9A5.5 5.5 0 0 1 4.8 12.1L13.2 3.7A3.5 3.5 0 0 1 18.2 8.7L9.8 17.1A1.5 1.5 0 0 1 7.7 15L15.4 7.3'],
    file: ['M6 3H14L19 8V21H6V3Z', 'M14 3V8H19'],
    lock: ['M7 11V7A5 5 0 0 1 17 7V11', 'M5 11H19V20H5V11Z'],
    settings: ['M12 8A4 4 0 1 0 12 16A4 4 0 1 0 12 8Z', 'M12 2V4', 'M12 20V22', 'M4.9 4.9L6.3 6.3', 'M17.7 17.7L19.1 19.1', 'M2 12H4', 'M20 12H22', 'M4.9 19.1L6.3 17.7', 'M17.7 6.3L19.1 4.9'],
    close: ['M6 6L18 18', 'M18 6L6 18'],
    alert: ['M12 3L22 20H2L12 3Z', 'M12 9V13', 'M12 16.5V17'],
    folder: ['M3 6H10L12 8H21V19H3V6Z'],
    download: ['M12 3V15', 'M7 10L12 15L17 10', 'M4 20H20'],
    team: ['M9 11A3 3 0 1 0 9 5A3 3 0 1 0 9 11Z', 'M16 12A2.5 2.5 0 1 0 16 7A2.5 2.5 0 1 0 16 12Z', 'M3 20C3 16.7 5.7 14 9 14C12.3 14 15 16.7 15 20', 'M15 20C15 17.8 16.8 16 19 16C20.2 16 21 16.5 21 17.5V20'],
    refresh: ['M20 11A8 8 0 1 0 18 17.3', 'M20 4V11H13'],
    sparkles: ['M12 3L14 9L20 11L14 13L12 19L10 13L4 11L10 9L12 3Z'],
    arrowUpRight: ['M7 17L17 7', 'M8 7H17V16'],
    copy: ['M9 9H20V20H9V9Z', 'M5 15H4V4H15V5'],
    minus: ['M5 12H19']
  };

  // innerHTML 없이 안전하게 DOM 요소를 조립한다.
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs && typeof attrs === 'object') {
      for (const [key, val] of Object.entries(attrs)) {
        if (val === null || val === undefined || val === false) continue;
        if (key === 'className') {
          node.className = val;
        } else if (key === 'text') {
          node.textContent = String(val);
        } else if (key.startsWith('on') && typeof val === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), val);
        } else if (key === 'dataset' && typeof val === 'object') {
          for (const [dk, dv] of Object.entries(val)) {
            if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
          }
        } else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'readOnly') {
          node[key] = Boolean(val);
        } else if (key === 'value') {
          node.value = String(val);
        } else {
          node.setAttribute(key, val === true ? '' : String(val));
        }
      }
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof child === 'string' || typeof child === 'number') {
        node.appendChild(document.createTextNode(String(child)));
      } else {
        node.appendChild(child);
      }
    }
    return node;
  }

  // 요소 안의 자식 노드를 비운다.
  function clear(node) {
    if (node) node.replaceChildren();
  }

  // CSP 인라인 style 없이 선명한 선 아이콘 SVG를 만든다.
  function icon(name, size) {
    const px = size || 16;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(px));
    svg.setAttribute('height', String(px));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const paths = ICON_PATHS[name] || [];
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  // ISO 시각을 짧은 한국어 시각으로 바꾼다.
  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const h = d.getHours();
    const m = String(d.getMinutes()).padStart(2, '0');
    const ampm = h < 12 ? '오전' : '오후';
    const hh = h % 12 || 12;
    return ampm + ' ' + hh + ':' + m;
  }

  // ISO 날짜를 월/일 형식으로 바꾼다.
  function formatShortDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return (d.getMonth() + 1) + '/' + d.getDate();
  }

  // 마감일(YYYY-MM-DD)을 오늘 기준 친근한 라벨과 긴급 여부로 계산한다.
  function formatDue(dueStr) {
    if (!dueStr) return null;
    // 시각이 있는 값은 UTC로 저장돼 있으므로 현지 날짜로 바꿔서 센다.
    const at = String(dueStr).includes('T') ? new Date(dueStr) : null;
    const parts = at ? [at.getFullYear(), at.getMonth() + 1, at.getDate()] : String(dueStr).slice(0, 10).split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) {
      return { label: String(dueStr), urgent: false };
    }
    const today = new Date();
    const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const target = new Date(parts[0], parts[1] - 1, parts[2]);
    const diff = Math.round((target - t0) / 86400000);
    if (diff < 0) return { label: Math.abs(diff) + '일 지남', urgent: true };
    if (diff === 0) return { label: '오늘까지', urgent: true };
    if (diff === 1) return { label: '내일까지', urgent: true };
    if (diff <= 7) return { label: 'D-' + diff, urgent: false };
    return { label: parts[1] + '/' + parts[2], urgent: false };
  }

  // 화면 아래 토스트 알림을 띄우고 일정 시간 뒤 닫는다.
  function showToast(slot, message, kind) {
    if (!slot || !message) return;
    clear(slot);
    const cls = kind === 'error' ? 'toast toast-error' : kind === 'warn' ? 'toast toast-warn' : 'toast';
    slot.appendChild(el('div', { className: cls, role: 'status', text: message }));
    clearTimeout(slot._timer);
    slot._timer = setTimeout(() => clear(slot), 2800);
  }

  // 원본 CEmong.Mascot를 DPR·저전력·모션감소·숨김 상태에 맞춰 감싼다.
  function createMascotController(canvas, options) {
    const opts = options || {};
    const shadow = opts.shadow !== false;
    const onPlaybackChange = typeof opts.onPlaybackChange === 'function' ? opts.onPlaybackChange : null;
    let cssSize = opts.size || 150;
    let lowPower = Boolean(opts.lowPower);
    let stage = Math.max(0, Math.min(4, Math.floor(Number(opts.stage) || 0)));
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;

    // 캔버스 픽셀 크기를 기기 배율에 맞춰 선명하게 잡는다.
    function applySize(nextSize) {
      cssSize = nextSize;
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const px = Math.round(cssSize * dpr);
      if (canvas.width !== px) canvas.width = px;
      if (canvas.height !== px) canvas.height = px;
      canvas.style.width = cssSize + 'px';
      canvas.style.height = cssSize + 'px';
    }

    applySize(cssSize);
    const mascot = new root.CEmong.Mascot(canvas, {
      state: opts.state || 'idle',
      shadow: shadow,
      stage: stage
    });

    // 정지 모드나 탭 숨김 상태에 따라 애니메이션을 켜거나 멈춘다.
    function syncPlayback() {
      const staticOnly = lowPower || reducedMotion;
      const shouldPause = document.hidden || staticOnly;
      mascot.setPaused(shouldPause);
      if (staticOnly && !document.hidden) {
        root.CEmong.draw(canvas, mascot.state, 0, { shadow: shadow, stage: stage });
      }
      if (onPlaybackChange) {
        onPlaybackChange({ hidden: document.hidden, lowPower: lowPower, reducedMotion: reducedMotion });
      }
    }

    // 유효한 상태 이름이면 캐릭터 상태를 바꾸고 정지 모드면 한 프레임 그린다.
    function setState(nextState) {
      if (!root.CEmong || !root.CEmong.states || !root.CEmong.states[nextState]) return;
      if (mascot.state === nextState) return;
      mascot.setState(nextState);
      if ((lowPower || reducedMotion) && !document.hidden) {
        root.CEmong.draw(canvas, mascot.state, 0, { shadow: shadow, stage: stage });
      }
    }

    // 새싹 성장 단계(0~4)를 반영한다.
    function setStage(nextStage) {
      const clamped = Math.max(0, Math.min(4, Math.floor(Number(nextStage) || 0)));
      if (stage === clamped) return;
      stage = clamped;
      if (typeof mascot.setStage === 'function') mascot.setStage(stage);
      if ((lowPower || reducedMotion) && !document.hidden) {
        root.CEmong.draw(canvas, mascot.state, 0, { shadow: shadow, stage: stage });
      }
    }

    // 크기나 저전력 설정을 바꾼다.
    function updateLayout(patch) {
      if (patch && typeof patch.size === 'number' && patch.size > 0) {
        applySize(patch.size);
      }
      if (patch && typeof patch.lowPower === 'boolean') {
        lowPower = patch.lowPower;
      }
      syncPlayback();
    }

    // 화면 숨김이나 모션 설정 변화에 즉시 반응한다.
    function onVisibility() {
      syncPlayback();
    }

    // 시스템 모션 감소 설정 변경을 반영한다.
    function onMotionChange(e) {
      reducedMotion = e.matches;
      syncPlayback();
    }

    document.addEventListener('visibilitychange', onVisibility);
    if (motionQuery.addEventListener) {
      motionQuery.addEventListener('change', onMotionChange);
    }
    syncPlayback();

    return {
      mascot: mascot,
      setState: setState,
      setStage: setStage,
      updateLayout: updateLayout,
      getState: () => mascot.state,
      getStage: () => stage,
      getSize: () => cssSize,
      isLowPower: () => lowPower,
      isReducedMotion: () => reducedMotion,
      destroy: () => {
        document.removeEventListener('visibilitychange', onVisibility);
        if (motionQuery.removeEventListener) {
          motionQuery.removeEventListener('change', onMotionChange);
        }
        mascot.destroy();
      }
    };
  }

  // 캐릭터 상태 코드를 한국어 짧은 안내 문구로 바꾼다.
  function stateLabel(state) {
    const map = {
      idle: '곁에 있어',
      greet: '반가워!',
      listen: '듣는 중',
      think: '생각하는 중',
      work: '열심히 일하는 중',
      guide: '안내 중',
      success: '다 했어!',
      error: '잠깐 막혔어',
      sleep: '쉬는 중',
      hungry: '아~',
      munch: '냠냠',
      held: '대롱대롱'
    };
    return map[state] || '곁에 있어';
  }

  root.CEmongUI = {
    el: el,
    clear: clear,
    icon: icon,
    formatTime: formatTime,
    formatShortDate: formatShortDate,
    formatDue: formatDue,
    showToast: showToast,
    createMascotController: createMascotController,
    stateLabel: stateLabel
  };
})(window);
