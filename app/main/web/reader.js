'use strict';
/* 웹 페이지 안에서 도는 부분. 글로 바꿔 페이지에 넣으므로(reader.toString()) 이 함수 밖의 것은 하나도 쓰지 않는다.
   페이지의 프로그램과 섞이지 않는 따로 떨어진 자리(isolated world)에서 돌아, 페이지가 이것을 보거나 고칠 수 없다.
   누를 수 있는 것에 번호를 붙이고, 글을 사람이 읽는 차례대로 한 줄씩 뽑는다. 비밀번호 칸의 값은 읽지 않는다. */
function reader() {
  if (globalThis.__cemong) return true;
  const ids = new WeakMap(); const live = new Map(); const filled = new WeakSet(); let next = 1; let ticks = 0; // filled: CE몽이 로그인하려고 채운 칸. 비밀번호를 보이게 바꾸는 페이지라도 값을 읽지 않는다
  const watch = new MutationObserver((list) => { ticks += list.length; });
  const begin = () => watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'disabled', 'aria-expanded', 'aria-busy', 'value'] });
  begin();
  const squeeze = (v, most = 120) => { const t = String(v ?? '').replace(/[\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim(); return t.length > most ? `${t.slice(0, most)}…` : t; };
  const ROLE = { button: 'Button', link: 'Hyperlink', textbox: 'Edit', searchbox: 'Edit', combobox: 'ComboBox', checkbox: 'CheckBox', switch: 'CheckBox', radio: 'RadioButton', tab: 'TabItem', menuitem: 'MenuItem', menuitemcheckbox: 'MenuItem', menuitemradio: 'MenuItem', option: 'ListItem', treeitem: 'TreeItem', spinbutton: 'Spinner', slider: 'Slider' };
  const HOLD = new Set(['ListItem', 'TreeItem', 'Custom']); // 안에 또 누를 것이 들어 있을 수 있는 것
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'OBJECT', 'EMBED', 'PATH', 'DATALIST']);
  const BLOCK = /^(?:block|flex|grid|list-item|table|table-row|table-caption|flow-root|table-row-group|table-header-group|table-footer-group)$/;
  const shown = (el) => { try { return el.checkVisibility ? el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }) : el.getClientRects().length > 0; } catch { return false; } };
  const editable = (el) => el.isContentEditable && !el.parentElement?.isContentEditable;

  function typeOf(el, style) {
    const tag = el.tagName; const role = ROLE[(el.getAttribute('role') || '').trim().split(/\s+/)[0]];
    if (tag === 'INPUT') {
      const t = el.type;
      if (t === 'hidden') return '';
      if (['button', 'submit', 'reset', 'image', 'file'].includes(t)) return 'Button';
      return t === 'checkbox' ? 'CheckBox' : t === 'radio' ? 'RadioButton' : t === 'range' ? 'Slider' : 'Edit';
    }
    if (tag === 'TEXTAREA') return 'Edit';
    if (tag === 'SELECT') return 'ComboBox';
    if (tag === 'BUTTON' || tag === 'SUMMARY') return role || 'Button';
    if (role) return role;
    if (tag === 'A' && (el.hasAttribute('href') || el.hasAttribute('onclick'))) return 'Hyperlink';
    if (editable(el)) return 'Document';
    if (tag === 'LABEL' || tag === 'BODY' || tag === 'HTML') return '';
    // 단추처럼 꾸민 그림이나 글. 커서가 손 모양으로 바뀌는 첫 자리만 센다
    if (el.hasAttribute('onclick') || (style.cursor === 'pointer' && el.parentElement && getComputedStyle(el.parentElement).cursor !== 'pointer')) return 'Custom';
    return '';
  }
  const textOf = (el, most = 120) => squeeze(el.innerText ?? el.textContent, most);
  const byIds = (list) => squeeze(String(list || '').split(/\s+/).map((id) => el0(id)).filter(Boolean).map((e) => e.textContent).join(' '));
  const el0 = (id) => { try { return id ? document.getElementById(id) : null; } catch { return null; } };
  const picture = (el) => { const i = el.matches('img,input[type=image]') ? el : el.querySelector('img,svg title'); return i ? squeeze(i.getAttribute?.('alt') || i.getAttribute?.('title') || (i.tagName === 'title' ? i.textContent : '')) : ''; };
  // 칸의 이름: 붙은 이름표 → 같은 줄의 앞 칸(옛 화면은 표로 줄을 맞춘다) → 표의 머리글 → 바로 앞의 글
  function beside(el) {
    const cell = el.closest('td,th,dd,[role=cell],[role=gridcell]');
    if (cell) {
      let p = cell.previousElementSibling;
      while (p && !squeeze(p.textContent)) p = p.previousElementSibling;
      if (p && !p.querySelector('input,select,textarea,button')) return textOf(p, 60);
      const row = cell.parentElement; const table = cell.closest('table');
      const head = table?.rows?.[0];
      if (head && head !== row && head.cells?.[cell.cellIndex]) return textOf(head.cells[cell.cellIndex], 60);
    }
    let n = el.previousSibling; let hops = 0;
    for (let at = el; hops < 4; hops += 1) {
      while (n) { const t = n.nodeType === 3 ? squeeze(n.data, 60) : n.nodeType === 1 && !n.querySelector?.('input,select,textarea') && !n.matches('input,select,textarea,script,style') ? squeeze(n.innerText, 60) : ''; if (t) return t; n = n.previousSibling; }
      at = at.parentElement; if (!at || at === document.body) break; n = at.previousSibling;
    }
    return '';
  }
  function nameOf(el, type) {
    const own = byIds(el.getAttribute('aria-labelledby')) || squeeze(el.getAttribute('aria-label'));
    if (own) return own;
    const field = ['Edit', 'ComboBox', 'CheckBox', 'RadioButton', 'Slider', 'Spinner', 'Document'].includes(type);
    if (field) {
      const label = el.labels?.length ? squeeze([...el.labels].map((l) => { const c = l.cloneNode(true); c.querySelectorAll('input,select,textarea,script,style').forEach((x) => x.remove()); return c.textContent; }).join(' ')) : '';
      if (label) return label;
      if (type === 'CheckBox' || type === 'RadioButton') { if (el.tagName !== 'INPUT') return textOf(el); let n = el.nextSibling; while (n) { const t = squeeze(n.textContent, 60); if (t) return t; n = n.nextSibling; } return beside(el); }
      return squeeze(el.getAttribute('title')) || beside(el) || squeeze(el.getAttribute('placeholder')) || squeeze(el.getAttribute('data-placeholder'));
    }
    if (el.tagName === 'INPUT') return squeeze(el.value) || picture(el) || squeeze(el.getAttribute('title')) || (el.type === 'submit' ? '제출' : el.type === 'reset' ? '초기화' : el.type === 'file' ? '파일 고르기' : '');
    return textOf(el) || picture(el) || squeeze(el.getAttribute('title'));
  }
  const file = (v) => { const m = /([^/\\?#]+?)(?:\.\w{2,5})?(?:[?#].*)?$/.exec(String(v || '')); return m ? m[1].slice(0, 40) : ''; };
  const codeOf = (el) => squeeze(el.id || el.getAttribute('name') || el.getAttribute('data-testid') || file(el.querySelector?.('img')?.getAttribute('src') || el.getAttribute('src')) || (el.getAttribute('onclick') || '').slice(0, 60), 60);
  const stateOf = (el, type) => (type === 'CheckBox' || type === 'RadioButton' ? (el.checked === true || el.getAttribute('aria-checked') === 'true' ? 'on' : 'off') : el.getAttribute('aria-selected') === 'true' ? 'selected' : el.getAttribute('aria-expanded') === 'true' ? 'open' : '');
  const secret = (el) => filled.has(el) || el.tagName === 'INPUT' && (el.type === 'password' || /current-password|new-password|one-time-code/.test(el.autocomplete || ''));
  const valueOf = (el, type) => (secret(el) ? '' : el.tagName === 'SELECT' ? squeeze(el.selectedOptions?.[0]?.textContent, 80) : ['Edit', 'Spinner', 'Slider'].includes(type) ? squeeze(el.value ?? el.getAttribute('aria-valuetext') ?? el.textContent, 200) : type === 'Document' ? squeeze(el.innerText, 200) : type === 'ComboBox' ? squeeze(el.value || el.textContent, 80) : '');
  const rowOf = (el) => { const r = el.closest('tr,[role=row],li,[role=listitem]'); return r ? textOf(r, 100) : ''; };
  // 확인 단추가 무엇을 확인하는지 알 수 있게, 둘러싼 창이나 양식의 글
  const aroundOf = (el) => { const box = el.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true],form,fieldset') || el.parentElement?.parentElement; return box && box !== document.body ? textOf(box, 300) : ''; };
  const links = (el) => (el.tagName === 'A' && /^https?:/.test(el.href) ? el.href.slice(0, 1000) : '');

  function describe(el, type, n) {
    const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
    const item = { id: n, type, name: nameOf(el, type), enabled: !disabled };
    const help = squeeze([el.getAttribute('title'), el.getAttribute('placeholder')].filter(Boolean).join(' '));
    if (help && help !== item.name) item.help = help;
    const code = codeOf(el); if (code) item.code = code;
    const value = valueOf(el, type); if (value) item.value = value;
    const state = stateOf(el, type); if (state) item.state = state;
    if (secret(el)) item.password = true;
    if (el.readOnly) item.fixed = true;
    if (el.tagName === 'INPUT' && ['submit', 'file'].includes(el.type)) item.kind = el.type;
    if (el.tagName === 'SELECT') item.options = [...el.options].slice(0, 60).map((o) => squeeze(o.textContent, 60));
    const href = links(el); if (href) item.href = href;
    const row = ['Hyperlink', 'Button', 'CheckBox', 'RadioButton', 'Custom', 'Edit', 'ComboBox'].includes(type) ? rowOf(el) : ''; if (row && row !== item.name) item.row = row;
    return item;
  }
  function number(el) { let n = ids.get(el); if (!n) { n = next; next += 1; ids.set(el, n); } live.set(n, el); return n; }

  function read(base = 0, most = 60000) {
    live.clear();
    const items = []; const lines = []; let line = ''; let size = 0; let full = false;
    const flush = () => { const t = line.replace(/[ \t\u00a0]+/g, ' ').replace(/(?: \| )+$/, '').replace(/^(?: ?\| )+/, '').trim(); line = ''; if (t) { size += t.length + 1; lines.push(t); if (size > most) full = true; } };
    const KIND = { Button: '단추', Edit: '입력칸', Document: '글쓰는 곳', ComboBox: '고르는 칸', MenuItem: '메뉴', TabItem: '탭', CheckBox: '체크', Hyperlink: '링크', ListItem: '목록 항목', TreeItem: '폴더 항목', RadioButton: '하나 고르기', Spinner: '숫자칸', Slider: '막대', Custom: '누를 수 있는 글' };
    const STATE = { on: '켜짐', off: '꺼짐', selected: '선택됨', open: '펼쳐짐' };
    function tag(i) {
      const notes = [STATE[i.state], !i.enabled && '못 누름', i.password && '비밀번호, 건드리지 않음', i.fixed && '고칠 수 없음'].filter(Boolean).join(', ');
      return ` #${i.id} [${KIND[i.type]}] ${i.name || (i.code ? `(이름 없음: ${i.code})` : '(이름 없음)')}${i.value ? ` = ${i.value}` : ''}${notes ? ` (${notes})` : ''} `;
    }
    function walk(node) {
      if (full) return;
      if (node.nodeType === 3) { line += node.data.replace(/\s+/g, ' '); return; }
      if (node.nodeType !== 1 && node.nodeType !== 11) return;
      if (node.nodeType === 1) {
        if (SKIP.has(node.tagName.toUpperCase())) return;
        const style = getComputedStyle(node);
        if (style.display === 'none') return;
        const block = BLOCK.test(style.display) || node.tagName === 'BR' || node.tagName === 'HR';
        const cell = style.display === 'table-cell';
        if (block) flush(); else if (cell && line.trim()) line += ' | ';
        const type = style.visibility === 'hidden' ? '' : typeOf(node, style);
        if (type && items.length < 600 && shown(node)) {
          const hold = HOLD.has(type) && node.querySelector('a[href],button,input,select,textarea,[role=button],[role=link]');
          if (!(type === 'Custom' && hold) && !(type === 'Custom' && textOf(node, 400).length > 200)) {
            const item = describe(node, type, base + number(node));
            if (!(type === 'Custom' && !item.name && !item.help && !item.code)) {
              items.push(item);
              if (!hold) { line += tag(item); if (block) flush(); return; }
              line += ` #${item.id} `;
            }
          }
        }
        if (/^H[1-6]$/.test(node.tagName)) line += '## ';
        if (node.tagName === 'IMG') { const alt = squeeze(node.alt); if (alt && style.visibility !== 'hidden') line += ` (그림: ${alt}) `; return; }
        if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') { line += ' (안쪽 화면은 아래에) '; if (block) flush(); return; }
        if (node.tagName.toLowerCase() === 'svg') return;
        if (style.visibility === 'hidden') { for (const c of node.children) walk(c); if (block) flush(); return; }
        for (const c of (node.shadowRoot || node).childNodes) walk(c.tagName === 'SLOT' && c.assignedNodes().length ? { nodeType: 11, childNodes: c.assignedNodes() } : c);
        if (block) flush();
        return;
      }
      for (const c of node.childNodes) walk(c);
    }
    if (document.body) walk(document.body);
    flush();
    const out = []; // 같은 줄이 바로 이어지면 한 번만
    for (const l of lines) if (l !== out.at(-1)) out.push(l);
    return { title: squeeze(document.title, 120), url: location.href, lines: out, items, more: full, ready: document.readyState, secret: items.some((i) => i.password), busy: busy() };
  }
  const busy = () => { const b = document.querySelector('[aria-busy=true],.loading,.spinner,.blockUI,.loading-mask,.ui-loader'); return Boolean(b && shown(b) && b.getClientRects().length); };
  const get = (n) => { const el = live.get(n); return el?.isConnected ? el : null; };

  // 로그인 칸 찾기: 비밀번호 칸 하나와 그 앞의 아이디 칸, 들어가는 단추. 비밀번호를 바꾸라는 화면(칸이 여럿)이나 그림 글자를 적으라는 화면은 사람이 한다
  const CODE = /인증\s*(?:번호|코드)|일회용|\botp\b|one-?time|verif|passcode|2fa|mfa/i; const PICTURE = /captcha|보안\s*문자|자동\s*(?:입력|가입)|그림\s*(?:문자|글자)/i;
  function door() {
    const all = []; const dig = (root) => { for (const el of root.querySelectorAll('*')) { if (el.shadowRoot) dig(el.shadowRoot); if (/^(?:INPUT|BUTTON|A|IFRAME)$/.test(el.tagName) || el.hasAttribute('onclick') || el.getAttribute('role') === 'button') all.push(el); } };
    dig(document);
    const open = all.filter((el) => shown(el) && !el.disabled && el.getClientRects().length); const named = (el) => [el.name, el.id, el.autocomplete, el.placeholder, nameOf(el, 'Edit')].join(' ');
    const typed = open.filter((el) => el.tagName === 'INPUT' && /^(?:text|email|tel|number|)$/.test(el.type) && !el.readOnly); const pass = open.filter((el) => el.tagName === 'INPUT' && el.type === 'password' && !el.readOnly && !CODE.test(named(el)));
    const [p] = pass; const near = typed.filter((el) => !p || !p.form || el.form === p.form); const code = near.find((el) => CODE.test(named(el))) || open.find((el) => el.tagName === 'INPUT' && el.type === 'password' && CODE.test(named(el)));
    const before = near.filter((el) => el !== code && !PICTURE.test(named(el)) && (!p || el.compareDocumentPosition(p) & 4)); const ID = /user|log[-_ ]?in|sign|account|acct|emp|sabun|mail|(?:^|[^a-z])(?:id|uid)(?:$|[^a-z])|[a-z]Id(?:$|[^a-z])|사번|아이디|계정|이메일/i;
    const user = before.filter((el) => ID.test(named(el))).at(-1) || (p ? before.at(-1) : null);
    if (!p && (!user || typed.length > 2)) return code ? { stage: 'code', origin: location.origin } : null;
    const at = p || user; const text = (el) => squeeze(el.tagName === 'INPUT' ? el.value || el.alt || '' : el.innerText || el.getAttribute('aria-label') || picture(el), 30);
    const push = open.filter((el) => (el.tagName !== 'INPUT' || /^(?:submit|button|image)$/.test(el.type)) && el.tagName !== 'IFRAME' && (!at.form || el.form === at.form || at.form.contains(el)) && !/찾기|가입|취소|초기화|변경|재설정|간편|지문|qr|forgot|sign\s?up|register|reset|cancel|보기|표시|show/i.test(`${text(el)} ${el.type === 'reset' ? 'reset' : ''}`));
    const GO = p ? /^(?:로그인(?:\s*하기)?|log\s?[io]n|sign\s?in|접속(?:하기)?|입장|확인|계속|continue|ok)$/i : /^(?:다음|계속|확인|로그인|next|continue|log\s?in|sign\s?in)$/i;
    const go = push.find((el) => GO.test(text(el))) || push.find((el) => at.form && /^(?:submit|image)$/.test(el.type)) || push.find((el) => ID.test(`${el.id} ${el.className}`) && el.compareDocumentPosition(at) & 2);
    const picky = near.some((el) => PICTURE.test(named(el))) || all.some((el) => el.tagName === 'IFRAME' && PICTURE.test(`${el.src} ${el.title}`) && shown(el) && el.getClientRects()[0]?.width > 100);
    return { stage: p ? (user ? 'both' : 'pass') : 'user', origin: location.origin, user: user ? number(user) : 0, pass: p ? number(p) : 0, go: go ? number(go) : 0, code: Boolean(code), many: pass.length > 1, picky };
  }
  const tools = {
    door,
    // 로그인 칸에 적는다. 주소가 정해 둔 곳과 똑같고, 비밀번호는 정말 비밀번호 칸일 때만. 확인과 적기가 한 번에 이루어져 그사이 다른 페이지로 바뀔 수 없다
    put(n, text, origin, hidden) {
      const el = get(n); if (!el || location.origin !== origin || !shown(el) || el.tagName !== 'INPUT' || (hidden && el.type !== 'password')) return false;
      filled.add(el); el.focus(); const key = (type) => el.dispatchEvent(new KeyboardEvent(type, { bubbles: true, key: 'Unidentified' }));
      key('keydown'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text); el.dispatchEvent(new InputEvent('input', { bubbles: true })); key('keyup'); el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value === text;
    },
    read, ticks: () => ticks, state: () => ({ ready: document.readyState, ticks, busy: busy() }),
    el: get,
    item: (n, base) => { const el = get(n); return el && shown(el) ? { ...describe(el, typeOf(el, getComputedStyle(el)) || 'Custom', base + n), around: aroundOf(el) } : null; },
    // 누를 자리. 다른 것에 덮여 있으면 covered
    aim(n) {
      const el = get(n); if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = [...el.getClientRects()].find((x) => x.width > 1 && x.height > 1); if (!r) return { covered: true };
      const x = r.left + Math.min(r.width / 2, 200); const y = r.top + r.height / 2;
      let top = document.elementFromPoint(x, y); while (top?.shadowRoot) { const t = top.shadowRoot.elementFromPoint(x, y); if (!t || t === top) break; top = t; }
      return { x, y, covered: !top || !(el === top || el.contains(top) || top.contains(el) || [...(el.labels || [])].some((l) => l.contains(top))) };
    },
    mark(n) { const el = get(n); if (!el) return false; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const was = el.style.outline; el.style.outline = '4px solid #ff8a3d'; setTimeout(() => { el.style.outline = was; }, 20000); return true; },
    press(n) { const el = get(n); if (!el) return false; el.click(); return true; },
    // 글을 적을 칸에 들어가 있던 글을 모두 고른다. 날짜처럼 글로 적을 수 없는 칸이면 native가 거짓이다
    enter(n, add) {
      const el = get(n); if (!el) return null;
      el.scrollIntoView({ block: 'center', behavior: 'instant' }); el.focus();
      if (el.isContentEditable) { const s = getSelection(); const r = document.createRange(); r.selectNodeContents(el); if (add) r.collapse(false); s.removeAllRanges(); s.addRange(r); return { native: true, multi: true }; }
      const typed = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(?:text|search|email|url|tel|number|)$/.test(el.type));
      if (typed && !el.readOnly) { if (add) { try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* 숫자 칸은 자리를 정할 수 없다 */ } } else el.select?.(); }
      return { native: typed && !el.readOnly && (document.activeElement === el || el.getRootNode().activeElement === el), multi: el.tagName === 'TEXTAREA' };
    },
    set(n, text) {
      const el = get(n); if (!el) return false;
      if (el.isContentEditable) el.textContent = text; else { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, text); }
      for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
      return true;
    },
    value: (n) => { const el = get(n); return !el || secret(el) ? null : el.isContentEditable ? el.innerText : el.value ?? null; },
    left(n) { const el = get(n); if (el) { el.dispatchEvent(new Event('change', { bubbles: true })); } return true; },
    choose(n, text) {
      const el = get(n); if (!el) return { code: 'gone' };
      if (el.tagName !== 'SELECT') return { code: 'custom' };
      const flat = (v) => squeeze(v).toLowerCase().replace(/\s+/g, ''); const want = flat(text); const all = [...el.options].filter((o) => !o.disabled);
      const hits = [all.filter((o) => flat(o.textContent) === want || flat(o.value) === want), all.filter((o) => flat(o.textContent).startsWith(want)), all.filter((o) => flat(o.textContent).includes(want))].find((h) => h.length) || [];
      if (hits.length !== 1) return { code: hits.length ? 'many' : 'none', options: (hits.length ? hits : all).slice(0, 40).map((o) => squeeze(o.textContent, 60)) };
      el.focus(); el.value = hits[0].value; hits[0].selected = true;
      for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
      return { code: 'ok', value: squeeze(hits[0].textContent, 60) };
    },
    focused() { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el && el !== document.body && !/^I?FRAME$/.test(el.tagName) ? number(el) : 0; },
    scroll(pages) {
      const all = [document.scrollingElement, ...document.querySelectorAll('main,[role=main],[role=grid],[role=list],div,section,ul,tbody')].filter((e) => e && e.scrollHeight > e.clientHeight + 40 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)));
      const el = all.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0]; if (!el) return { moved: false, end: true };
      const was = el.scrollTop; el.scrollBy({ top: el.clientHeight * 0.85 * pages, behavior: 'instant' });
      return { moved: el.scrollTop !== was, end: pages > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 4 : el.scrollTop <= 0 };
    }
  };
  Object.defineProperty(globalThis, '__cemong', { value: tools });
  return true;
}

/* 페이지 쪽에 넣는 작은 것. 뒤에서 일하는 동안 화면에 튀어나올 수 있는 세 가지를 바꾼다.
   새 창은 같은 창의 탭으로, 알림 상자는 글만 적어 두고 닫고, 확인 상자는 미리 허락한 누르기에서만 "예"라고 답한다.
   사람이 "보기"를 눌러 직접 쓰는 동안(shown)에는 모두 원래대로다. */
function tame(name) {
  const say = (kind, text) => { try { globalThis[name](JSON.stringify({ kind, text: String(text ?? '').slice(0, 500) })); } catch { /* 연결이 끊겼다 */ } };
  const mode = { shown: false, yes: false };
  const was = { open: globalThis.open, alert: globalThis.alert, confirm: globalThis.confirm, prompt: globalThis.prompt };
  globalThis.open = function open(url, target, features) { return mode.shown ? was.open.call(globalThis, url, target, features) : was.open.call(globalThis, url, target); };
  globalThis.alert = function alert(text) { if (mode.shown) return was.alert.call(globalThis, text); return say('alert', text); };
  globalThis.confirm = function confirm(text) { if (mode.shown) return was.confirm.call(globalThis, text); say(mode.yes ? 'confirm_yes' : 'confirm_no', text); return mode.yes; };
  globalThis.prompt = function prompt(text, value) { if (mode.shown) return was.prompt.call(globalThis, text, value); say('prompt', text); return null; };
  globalThis.addEventListener(`${name}:mode`, (e) => { const [shown, yes] = String(e.detail).split(''); mode.shown = shown === '1'; mode.yes = yes === '1'; });
}
module.exports = { reader, tame };
