/* CE몽 화면 공통 도우미: 안전한 DOM 생성, 날짜 표시, 아이콘. 캐릭터 조종은 mascot.js에 있다 */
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
    screen: ['M3 5H21V16H3V5Z', 'M9 20H15', 'M12 16V20'],
    lock: ['M7 11V7A5 5 0 0 1 17 7V11', 'M5 11H19V20H5V11Z'],
    settings: ['M4 7H13', 'M19 7H20', 'M16 4.5A2.5 2.5 0 1 0 16 9.5A2.5 2.5 0 1 0 16 4.5Z', 'M4 17H5', 'M11 17H20', 'M8 14.5A2.5 2.5 0 1 0 8 19.5A2.5 2.5 0 1 0 8 14.5Z'],
    more: ['M5 11A1 1 0 1 0 5 13A1 1 0 1 0 5 11Z', 'M12 11A1 1 0 1 0 12 13A1 1 0 1 0 12 11Z', 'M19 11A1 1 0 1 0 19 13A1 1 0 1 0 19 11Z'],
    pencil: ['M4 20H8L19 9L15 5L4 16V20Z', 'M13 7L17 11'],
    calendar: ['M4 6H20V20H4Z', 'M8 3V7', 'M16 3V7', 'M4 11H20'],
    history: ['M4 5V9H8', 'M4.6 9A8 8 0 1 1 4 13', 'M12 8V12L15 14'],
    help: ['M12 3A9 9 0 1 0 12 21A9 9 0 1 0 12 3Z', 'M9.5 9.5A2.5 2.5 0 1 1 13.3 11.6C12.4 12.1 12 12.6 12 13.6', 'M12 16.6V17'],
    back: ['M19 12H5', 'M11 6L5 12L11 18'],
    down: ['M6 9L12 15L18 9'],
    next: ['M9 6L15 12L9 18'],
    chat: ['M4 5H20V16H11L7 20V16H4Z'],
    mail: ['M3 6H21V19H3Z', 'M3 7L12 13.5L21 7'],
    close: ['M6 6L18 18', 'M18 6L6 18'],
    alert: ['M12 3L22 20H2L12 3Z', 'M12 9V13', 'M12 16.5V17'],
    folder: ['M3 6H10L12 8H21V19H3V6Z'],
    globe: ['M12 3A9 9 0 1 0 12 21A9 9 0 1 0 12 3Z', 'M3 12H21', 'M12 3C15 6 15 18 12 21C9 18 9 6 12 3Z'],
    download: ['M12 3V15', 'M7 10L12 15L17 10', 'M4 20H20'],
    team: ['M9 11A3 3 0 1 0 9 5A3 3 0 1 0 9 11Z', 'M16 12A2.5 2.5 0 1 0 16 7A2.5 2.5 0 1 0 16 12Z', 'M3 20C3 16.7 5.7 14 9 14C12.3 14 15 16.7 15 20', 'M15 20C15 17.8 16.8 16 19 16C20.2 16 21 16.5 21 17.5V20'],
    refresh: ['M20 11A8 8 0 1 0 18 17.3', 'M20 4V11H13'],
    sparkles: ['M12 3L14 9L20 11L14 13L12 19L10 13L4 11L10 9L12 3Z'],
    arrowUpRight: ['M7 17L17 7', 'M8 7H17V16'],
    copy: ['M9 9H20V20H9V9Z', 'M5 15H4V4H15V5'],
    minus: ['M5 12H19'],
    heart: ['M12 20L4.5 12.5A4.7 4.7 0 0 1 12 6.8A4.7 4.7 0 0 1 19.5 12.5L12 20Z'],
    bell: ['M6 16V11A6 6 0 0 1 18 11V16L20 18H4L6 16Z', 'M10 21H14'],
    user: ['M12 4A4 4 0 1 0 12 12A4 4 0 1 0 12 4Z', 'M4 20C4 16.5 7.5 14.5 12 14.5C16.5 14.5 20 16.5 20 20'],
    paw: ['M12 12C8.8 12 6.5 14.8 6.5 17.2C6.5 19 8 20 9.6 19.6L12 19L14.4 19.6C16 20 17.5 19 17.5 17.2C17.5 14.8 15.2 12 12 12Z', 'M5 9V10.5', 'M9.5 5V7', 'M14.5 5V7', 'M19 9V10.5'],
    sun: ['M12 8A4 4 0 1 0 12 16A4 4 0 1 0 12 8Z', 'M12 2.5V4.5', 'M12 19.5V21.5', 'M2.5 12H4.5', 'M19.5 12H21.5', 'M5.3 5.3L6.7 6.7', 'M17.3 17.3L18.7 18.7', 'M5.3 18.7L6.7 17.3', 'M17.3 6.7L18.7 5.3'],
    shield: ['M12 3L20 6V11.5C20 16 16.7 19.6 12 21C7.3 19.6 4 16 4 11.5V6L12 3Z', 'M8.8 12L11.2 14.4L15.4 9.8'],
    briefcase: ['M3 8H21V20H3Z', 'M9 8V4H15V8', 'M3 13H21'],
    box: ['M4 8L12 4L20 8V16L12 20L4 16Z', 'M4 8L12 12L20 8', 'M12 12V20'],
    link: ['M10 14A4 4 0 0 0 15.7 14L19 10.7A4 4 0 0 0 13.3 5L12 6.3', 'M14 10A4 4 0 0 0 8.3 10L5 13.3A4 4 0 0 0 10.7 19L12 17.7']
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

  // HTML에 data-icon으로 적어 둔 자리에 아이콘을 넣는다.
  function fillIcons(scope) {
    for (const node of scope.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon, Number(node.dataset.size) || 16));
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

  // 화면 아래 토스트 알림을 띄우고 일정 시간 뒤 닫는다. action({ label, onClick })이 있으면 단추를 붙이고, 누를 시간을 더 준다.
  // "설정에서 …해 줘"라는 글이면 그 자리를 바로 여는 일을 돌려준다. 아니면 null
  function fixFor(text) {
    const api = root.cemong; const places = root.CEmongPlaces;
    const at = places && api && api.app && api.app.openSettings ? places.forProblem(text) : null;
    return at ? { label: at.id ? '"' + at.label + '" 설정 열기' : '설정 열기', onClick: () => api.app.openSettings(at.id) } : null;
  }
  function fixButton(text) {
    const fix = fixFor(text);
    return fix ? el('button', { type: 'button', className: 'btn btn-sm fix-btn', text: fix.label, onClick: fix.onClick }) : null;
  }

  function showToast(slot, message, kind, given) {
    if (!slot || !message) return;
    clear(slot);
    const action = given || (kind === 'error' ? fixFor(message) : null);
    const cls = kind === 'error' ? 'toast toast-error' : kind === 'warn' ? 'toast toast-warn' : 'toast';
    const box = el('div', { className: cls, role: 'status' }, el('span', { text: message }));
    const wait = (ms) => { clearTimeout(slot._timer); slot._timer = setTimeout(() => clear(slot), ms); };
    if (action) {
      box.appendChild(el('button', { type: 'button', className: 'toast-btn', text: action.label, onClick: () => { clear(slot); action.onClick(); } }));
      box.addEventListener('mouseenter', () => clearTimeout(slot._timer));
      box.addEventListener('mouseleave', () => wait(2500));
    }
    slot.appendChild(box);
    wait(action ? 7000 : 2800);
  }

  // 방금 바꾼 것을 알리면서 "되돌리기"를 붙인다. id는 메인이 준 되돌리기 번호다. 없으면 알리기만 한다.
  function toastUndo(toast, message, id) {
    const api = root.cemong;
    toast(message, undefined, id && api && api.undo ? { label: '되돌리기', onClick: async () => { const r = await api.undo.run(id); toast(r && r.ok ? r.text : (r && r.error) || '되돌리지 못했어.', r && r.ok ? undefined : 'error'); } } : undefined);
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
      held: '대롱대롱',
      ask: '네 확인을 기다려',
      search: '찾아보는 중',
      focus: '같이 집중하는 중',
      mail: '새 소식이 있어',
      alarm: '시간 됐어!',
      coffee: '한 모금 하는 중'
    };
    return map[state] || '곁에 있어';
  }

  root.CEmongUI = {
    el: el,
    clear: clear,
    icon: icon,
    fillIcons: fillIcons,
    SVG_NS: SVG_NS,
    formatTime: formatTime,
    formatShortDate: formatShortDate,
    formatDue: formatDue,
    showToast: showToast,
    fixButton: fixButton,
    toastUndo: toastUndo,
    stateLabel: stateLabel
  };
})(window);
