/* 설정 "팀 보관함" 카드: 무엇을 담는지, 팀에 보이는 별명, 저장하는 곳, 담을 거리, 팀 전체 설정. 그리고 내 데이터 카드의 보존 기간과 거두기 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const { el } = ui;
  const api = () => (root.cemong && root.cemong.ledger) || {};
  const call = async (name, ...args) => {
    const fn = api()[name];
    if (typeof fn !== 'function') return { ok: false, error: '이 실행에서는 팀 보관함을 쓸 수 없어. 최신 배포본에서 써 줘.' };
    try { return await fn(...args); } catch { return { ok: false, error: '팀 보관함에 물어보지 못했어. 다시 한 번 눌러 줄래?' }; }
  };
  const button = (text, onClick, cls = 'btn btn-sm') => {
    const b = el('button', { type: 'button', className: cls, text });
    b.addEventListener('click', async () => { if (b.disabled) return; b.disabled = true; try { await onClick(b); } finally { b.disabled = false; } });
    return b;
  };
  const row = (label, locked, ...children) => el('div', { className: 'field-row' },
    el('div', { className: 'field-label-bar' }, el('span', { className: 'field-label', text: label }), locked ? f.lockBadge() : null), ...children);
  const help = (text) => el('p', { className: 'field-help', text });
  let refresh = null; // 장부가 바뀌면 상태 줄만 다시 읽는다
  if (root.cemong && typeof root.cemong.on === 'function') root.cemong.on('data:changed', (p) => { if (refresh && p && ['ledger', 'all'].includes(p.kind)) refresh(); });

  // 담는 것과 담지 않는 것. 첫 실행 안내에서도 같은 것을 보여 준다.
  function promise() {
    const list = (cls, title, items) => el('div', { className: `keep-box ${cls}` }, el('strong', { text: title }), el('ul', null, items.map((text) => el('li', { text }))));
    return el('div', { className: 'keep-grid' },
      list('is-yes', '팀 보관함에 담는 것', ['네가 직접 적거나 고른 업무 기록', '결정, 위험, 요청, 일정, 결과를 적은 글', '정한 별명과 적은 날짜']),
      list('is-no', '절대 담지 않는 것', ['이름, 연락처, 메일 주소, 각종 번호', '급여, 인사, 건강, 가족 같은 사적인 이야기', '파일 원본, 화면, 사람별 순위나 통계']));
  }

  // 별명은 다 적고 나서(엔터나 다른 곳을 누를 때) 저장한다. 적는 도중에 "안 돼"라고 하지 않으려는 것이다.
  function aliasRow(ctx, shown) {
    const locked = f.isLocked(ctx.policy, 'team.alias');
    const input = el('input', { id: 'field-team-alias', type: 'text', className: 'input', maxlength: '20', placeholder: '예: 공정 담당', value: f.getPath(ctx.settings, 'team.alias', ''), disabled: locked });
    let saved = input.value;
    const save = async () => {
      const want = input.value.trim();
      if (want === saved) return;
      if (await ctx.savePatch({ team: { alias: want } })) { saved = want; refresh?.(); } else input.focus();
    };
    input.addEventListener('change', save);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } });
    return el('div', { className: 'field-row' },
      el('div', { className: 'field-label-bar' }, el('label', { className: 'field-label', for: 'field-team-alias', text: '팀에 보이는 내 별명' }), locked ? f.lockBadge() : null, shown),
      input, help('실명 대신 맡은 일로 적어 줘. 비워 두면 번호로만 보여. 이미 올린 기록의 별명은 그대로 남아.'));
  }

  function folderRow(ctx, extra) {
    const locked = f.isLocked(ctx.policy, 'team.dir');
    const input = el('input', { id: 'field-team-dir', type: 'text', className: 'input', readOnly: true, disabled: locked, value: f.getPath(ctx.settings, 'team.dir', ''), placeholder: '예: \\\\share.example.internal\\ce-team' });
    const pick = button('폴더 고르기', async () => { const picked = await ctx.pickFolder('team'); if (picked) await ctx.savePatch({ team: { dir: picked } }, true); });
    pick.disabled = locked;
    const clear = extra && input.value ? button('비우기', () => ctx.savePatch({ team: { dir: '' } }, true), 'btn btn-ghost btn-sm') : null;
    if (clear) clear.disabled = locked;
    return el('div', { className: 'field-row' },
      el('div', { className: 'field-label-bar' }, el('label', { className: 'field-label', for: 'field-team-dir', text: extra ? '팀 공유 폴더(없어도 돼)' : '팀 공유 폴더' }), locked ? f.lockBadge() : null),
      el('div', { className: 'input-row' }, input, pick, clear),
      help(extra ? '이슈를 이미 공유 폴더에 쌓아 온 팀만 골라. 사람마다 다르면 서로의 이슈가 안 보여.' : '팀원 모두 같은 폴더를 골라야 서로 보여. 그 폴더를 볼 수 있는 사람은 기록도 볼 수 있어.'));
  }

  function storeRow(ctx) {
    const locked = f.isLocked(ctx.policy, 'ledger.store');
    const now = f.getPath(ctx.settings, 'ledger.store', 'folder');
    const options = [['folder', '사내 공유 폴더', '서버 없이 바로 쓸 수 있어.'], ['api', '사내 서버', '팀이 저장 서버를 세워 두었을 때 골라.']];
    const grid = el('div', { className: 'radio-grid', role: 'radiogroup', 'aria-label': '저장하는 곳' }, options.map(([value, title, desc]) => el('label', { className: `radio-card${now === value ? ' is-selected' : ''}` },
      el('input', { type: 'radio', name: 'radio-ledger-store', value, checked: now === value, disabled: locked, onChange: () => ctx.savePatch({ ledger: { store: value } }, true) }),
      el('span', null, el('span', { className: 'radio-title', text: title }), el('span', { className: 'radio-desc', text: desc })))));
    return [row('저장하는 곳', locked, grid), now === 'folder' ? folderRow(ctx) : help('주소와 로그인은 위의 "사내 연결"에서 확인해. 이슈와 팀 지식도 같은 서버에 둬. 아래에 팀 공유 폴더를 골라 두면 그 둘은 폴더에 둬.'), now === 'folder' ? null : folderRow(ctx, true)];
  }

  // 묻지 않고 담을 과제. 과제 이름이 자료에 그대로 나온 것만 바로 담는다.
  function autoRow(ctx) {
    const locked = f.isLocked(ctx.policy, 'ledger.auto');
    const box = el('div', { className: 'auto-list' });
    const wrap = row('묻지 않고 담을 과제', locked, box, help('고른 과제의 이름이 자료에 그대로 적혀 있을 때만 바로 담아. 이때도 개인정보는 똑같이 빼.'));
    async function draw() {
      const chosen = f.getPath(ctx.settings, 'ledger.auto', []) || [];
      const r = await call('projects', { all: true });
      const items = r.ok ? r.items : [];
      wrap.classList.toggle('hidden', !items.length && !chosen.length);
      const save = async (next) => { if (await ctx.savePatch({ ledger: { auto: next } })) { ctx.settings.ledger = { ...ctx.settings.ledger, auto: next }; await draw(); } };
      ui.clear(box);
      for (const id of chosen) {
        const name = items.find((p) => p.id === id)?.name || '지금은 없는 과제';
        const off = button('빼기', () => save(chosen.filter((x) => x !== id)), 'btn btn-ghost btn-sm');
        off.disabled = locked;
        off.setAttribute('aria-label', `${name} 빼기`);
        box.appendChild(el('div', { className: 'dir-item' }, el('span', { text: name }), off));
      }
      const rest = items.filter((p) => !chosen.includes(p.id) && p.stage !== 'done');
      if (!rest.length || locked) return;
      const select = el('select', { className: 'select', 'aria-label': '묻지 않고 담을 과제 더하기', onChange: () => { if (select.value) void save([...chosen, select.value]); } },
        el('option', { value: '', text: '과제 더하기' }), rest.map((p) => el('option', { value: p.id, text: p.name })));
      box.appendChild(select);
    }
    void draw();
    return wrap;
  }

  function statusLine(s) {
    if (!s.on) return ['', s.why || s.error || '팀 폴더가 아직 연결 안 됐어.'];
    const parts = [`${s.name || '팀 보관함'}에 연결돼 있어`, `기록 ${s.records || 0}개`];
    if (s.waiting) parts.push(`보낼 것 ${s.waiting}개`);
    if (s.erasing) parts.push(`지우는 중 ${s.erasing}개`);
    if (s.broken) parts.push(`읽지 못한 줄 ${s.broken}개`);
    if (s.newer) parts.push('더 새로운 CE몽이 남긴 기록이 있어. CE몽을 새로 받아 줘');
    if (s.ok === false && s.error) return [' is-error', `${s.error} 그동안 적은 것은 내 PC에 두었다가 보낼게.`];
    if (s.at) parts.push(`마지막으로 맞춘 때 ${ui.formatShortDate(s.at)} ${ui.formatTime(s.at)}`);
    return [' is-ok', `${parts.join(' · ')}.`];
  }

  // 팀 전체 설정: 이름, 보존 기간, 관리자. 관리자만 바꾸고, 아직 아무도 없으면 처음 정하는 사람이 관리자가 된다.
  // 관리자 고르기. 번호가 아니라 별명으로 고른다. 기록을 한 번이라도 적은 사람이 목록에 나온다
  function bossPicker(managers, people, me, can) {
    let now = [...managers];
    const nameOf = (id) => people.find((p) => p.id === id)?.alias || `별명 없는 사람(${id.slice(0, 8)})`;
    const list = el('div', { className: 'boss-list' });
    const draw = () => {
      const more = people.filter((p) => !now.includes(p.id));
      const add = el('select', { id: 'field-ledger-boss', className: 'select' }, el('option', { value: '', text: '관리자 더하기' }), more.map((p) => el('option', { value: p.id, text: p.alias })));
      add.addEventListener('change', () => { if (add.value) { now.push(add.value); draw(); } });
      list.replaceChildren(...now.map((id) => el('div', { className: 'input-row' }, el('strong', { text: `${nameOf(id)}${id === me ? ' (나)' : ''}` }), can && now.length > 1 ? button('빼기', () => { now = now.filter((x) => x !== id); draw(); }, 'btn btn-ghost btn-sm') : null)), ...(can && more.length ? [add] : []));
    };
    draw();
    return { value: () => now, node: el('div', { className: 'field-row' }, el('label', { className: 'field-label', for: 'field-ledger-boss', text: '관리자' }), list, help('두 명 이상이면 한 사람이 자리를 비워도 괜찮아. 기록을 한 번이라도 적은 사람이 목록에 나와. 고른 뒤 저장을 눌러 줘.')) };
  }

  function adminBox(ctx) {
    const body = el('div', { className: 'adv-body' });
    const box = el('details', { className: 'adv-box hidden' }, el('summary', { className: 'adv-summary', text: '팀 전체 설정' }), body);
    let shown = '';
    async function draw(on) {
      box.classList.toggle('hidden', !on);
      if (!on) return;
      const r = await call('info');
      if (!r.ok) return;
      const key = JSON.stringify([r.info, r.me]);
      if (key === shown) return; // 적는 도중에 칸을 갈아 끼우지 않는다
      shown = key;
      const { info, me } = r;
      const people = r.tab ? [] : (await call('people')).items || [];
      const first = !info.managers.length;
      const can = r.manager || first;
      const name = el('input', { id: 'field-ledger-name', type: 'text', className: 'input', maxlength: '60', value: info.name || '', placeholder: '예: 공정 1팀 보관함', disabled: !can });
      const months = el('input', { id: 'field-ledger-months', type: 'number', className: 'input', min: '0', max: '240', step: '1', value: String(info.keepMonths || 0), disabled: !can });
      const boss = bossPicker(info.managers, people, me, can);
      const save = button(first ? '정하고 관리자 되기' : '팀 설정 저장', async () => {
        const made = await call('setInfo', { name: name.value, keepMonths: Number(months.value), managers: boss.value() });
        ctx.toast(made.ok ? '팀 설정을 저장했어. 팀원에게도 곧 보여.' : made.error, made.ok ? undefined : 'error');
        if (made.ok) { shown = ''; await draw(true); refresh?.(); }
      }, 'btn btn-primary btn-sm');
      const labeled = (id, text, input, note) => el('div', { className: 'field-row' }, el('label', { className: 'field-label', for: id, text }), input, note ? help(note) : null);
      ui.clear(body);
      const parts = [
        help(first ? '아직 관리자가 없어. 처음 저장하는 사람이 관리자가 돼.' : can ? '너는 이 보관함의 관리자야.' : '관리자만 바꿀 수 있어. 고칠 것이 있으면 관리자에게 말해 줘.'),
        labeled('field-ledger-name', '보관함 이름', name),
        labeled('field-ledger-months', '기록을 남겨 두는 개월 수', months, '0이면 지우지 않아. 끝난 과제가 이만큼 조용하면 그 기록의 내용을 지워. 진행 중인 과제는 오래돼도 남겨.'),
        r.tab ? el('div', { className: 'field-row' }, el('span', { className: 'field-label', text: '관리자' }), help(r.manager ? '관리자를 정하고 넘기는 일은 팀 보관함의 "관리" 탭에서 해.' : '관리자를 정하는 일은 지금 관리자가 팀 보관함에서 해.'), r.manager ? el('div', { className: 'input-row' }, button('팀 보관함 열기', () => ctx.openScreen('team'))) : null) : first ? null : boss.node,
        can ? el('div', { className: 'input-row' }, save) : null,
        r.tab ? null : help(`내 번호 ${me}`)
      ];
      for (const p of parts) if (p) body.appendChild(p);
    }
    return { box, draw };
  }

  function buildTeam(ctx, makeCard) {
    const shown = el('span', { className: 'badge badge-cream hidden' });
    const line = el('div', { className: 'status-box', role: 'status', text: '팀 보관함을 확인하는 중...' });
    const admin = adminBox(ctx);
    refresh = async () => {
      const s = await call('status');
      const [cls, text] = statusLine(s);
      line.className = `status-box${cls}`;
      line.textContent = text;
      shown.classList.toggle('hidden', !s.alias);
      if (s.alias) shown.textContent = `지금 보이는 이름 · ${s.alias}`;
      await admin.draw(s.on === true);
    };
    void refresh();
    const sync = button('지금 맞추기', async () => { const r = await call('sync'); ctx.toast(r.ok ? '팀 보관함이랑 맞췄어!' : r.error || '지금은 맞추지 못했어.', r.ok ? undefined : 'error'); await refresh(); });
    return makeCard('team', '팀 보관함', '과제 기록과 이슈를 팀이 함께 보는 곳이야. 업무 내용만 글자로 담아.',
      promise(), aliasRow(ctx, shown), ...storeRow(ctx), line,
      el('div', { className: 'input-row' }, button('팀 보관함 열기', () => ctx.openScreen('team'), 'btn btn-primary btn-sm'), sync),
      f.radioCardsField(ctx, { path: 'ledger.everyMin', label: '팀 기록과 얼마나 자주 맞출까', compact: true, near: true, now: (n) => `지금 ${n}분마다`, options: [{ value: 3, label: '3분마다' }, { value: 15, label: '15분마다' }, { value: 60, label: '1시간마다' }] }),
      f.toggleField(ctx, { path: 'ledger.collect', defaultValue: true, label: '담을 거리 찾아 주기', desc: '내가 먹인 자료에서 과제에 남길 만한 것을 골라 보여 줘. 내가 고르기 전에는 팀에 올리지 않아.' }),
      autoRow(ctx), admin.box);
  }

  // --- 내 데이터 카드에 들어가는 두 칸 ---
  function keepDaysRow(ctx) {
    const now = Number(f.getPath(ctx.settings, 'app.keepDays', 0)) || 0;
    const values = [[0, '지우지 않기'], [90, '3개월'], [180, '6개월'], [365, '1년'], [730, '2년']];
    if (!values.some(([v]) => v === now)) values.push([now, `${now}일`]);
    return f.selectField(ctx, { path: 'app.keepDays', label: '내 PC 자료를 남겨 두는 기간', options: values.map(([value, label]) => ({ value: String(value), label })), defaultValue: '0',
      onChange: (v) => ctx.savePatch({ app: { keepDays: Number(v) } }), help: '지난 자료, 대화, 끝낸 할 일, 업무 이력을 하루에 한 번 지워. 열린 할 일과 내가 가르쳐 준 것은 남겨.' });
  }

  // 팀 보관함에 내가 남긴 것을 모두 거둔다. 두 번 확인한다.
  function eraseMineRow(ctx) {
    const slot = el('div', { className: 'field-row' });
    async function draw(step = 0) {
      const r = await call('mine');
      slot.classList.toggle('hidden', !r.ok || !r.count);
      ui.clear(slot);
      if (!r.ok || !r.count) return;
      slot.appendChild(el('span', { className: 'field-label', text: '팀 보관함에 남긴 내 기록' }));
      if (!step) {
        slot.appendChild(el('div', { className: 'input-row' }, button(`내가 남긴 기록 ${r.count}개 모두 거두기`, () => draw(1), 'btn btn-danger btn-sm')));
        slot.appendChild(help('자리를 옮기거나 그만둘 때 써. 하나씩 지우려면 팀 보관함에서 그 기록의 메뉴를 열어 줘.'));
        return;
      }
      slot.appendChild(el('div', { className: 'danger-box', role: 'alert' },
        el('p', { text: `내가 남긴 기록 ${r.count}개의 내용이 팀 저장소에서 지워지고 팀원에게도 안 보여. 되돌릴 수 없어. 정말 거둘까?` }),
        el('div', { className: 'danger-actions' },
          button('응, 모두 거둘래', async () => {
            const done = await call('eraseMine');
            ctx.toast(!done.ok ? done.error : done.waiting ? '저장소가 끊겨 있어. 연결되면 마저 거둘게.' : '내가 남긴 기록을 모두 거뒀어.', done.ok ? undefined : 'error');
            await draw();
          }, 'btn btn-danger btn-sm'),
          button('그대로 둘래', () => draw(), 'btn btn-sm'))));
    }
    void draw();
    return slot;
  }

  root.CEmongSettingsTeam = { buildTeam, promise, keepDaysRow, eraseMineRow };
})(window);
