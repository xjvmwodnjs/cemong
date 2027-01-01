(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const choices = [
    ['pick', '그때그때 골라 줄게', '일할 때마다 폴더를 골라 줘. 처음엔 이게 편해.'],
    ['list', '정해 둔 폴더만', '목록의 폴더는 묻지 않고 열어.'],
    ['all', '이 PC의 모든 폴더', '어느 폴더든 찾아서 열어. Windows와 프로그램, 로그인 정보가 있는 폴더는 빼고.']
  ];
  const key = (p) => p.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();
  const button = (text, onClick, disabled = false, cls = 'btn btn-sm') =>
    ui.el('button', { type: 'button', className: cls, text, disabled, onClick });

  function buildFolder(ctx, makeCard) {
    const { settings, policy } = ctx;
    const current = settings.folder?.scope || 'pick';
    const places = settings.folder?.places || [];
    const old = settings.files?.allowedDirs || [];
    const locked = (name) => f.isLocked(policy, name);
    const placesLocked = locked('folder.places');
    const oldLocked = locked('files.allowedDirs');
    const filesLocked = locked('capabilities.files');
    const blocked = filesLocked && settings.capabilities?.files !== true;
    const confirmation = ui.el('div', { role: 'group', 'aria-label': '모든 폴더 열기 확인', className: 'field-row' });
    const saveScope = async (scope) => {
      ui.clear(confirmation);
      const patch = { folder: { scope } };
      if (scope !== 'pick' && !filesLocked) patch.capabilities = { files: true };
      await ctx.savePatch(patch, true);
    };
    const selectScope = (scope) => {
      ui.clear(confirmation);
      if (scope === 'all' && current !== 'all') {
        confirmation.appendChild(ui.el('p', { className: 'field-help', text: '목록에 없는 폴더도 먼저 묻지 않고 열 수 있어. 이 PC의 모든 폴더를 허락할래?' }));
        confirmation.appendChild(ui.el('div', { className: 'input-row' },
          button('모든 폴더 허락하기', () => saveScope('all'), false, 'btn btn-primary btn-sm'),
          button('취소', () => ui.clear(confirmation))));
      } else if (scope !== current || (scope !== 'pick' && !settings.capabilities?.files)) return saveScope(scope);
    };
    const scopePicker = ui.el('div', { className: 'radio-grid', role: 'group', 'aria-label': '어디까지 열어도 될까?' },
      ...choices.map(([scope, label, desc]) => ui.el('button', {
        type: 'button', className: 'radio-card folder-choice' + (current === scope ? ' is-selected' : ''),
        'aria-pressed': String(current === scope),
        disabled: locked('folder.scope'),
        onClick: () => selectScope(scope)
      }, ui.el('span', null, ui.el('span', { className: 'radio-title', text: label }),
        ui.el('span', { className: 'radio-desc', text: desc })))));

    const rows = new Map();
    for (const dir of old) rows.set(key(dir), { dir, old: true, deep: true, edit: true });
    for (const line of places) {
      const [dir, ...flags] = line.split('|').map((part) => part.trim());
      if (!dir || flags.some((flag) => flag !== 'only' && flag !== 'read')) continue;
      rows.set(key(dir), { ...rows.get(key(dir)), dir, saved: true, deep: !flags.includes('only'), edit: !flags.includes('read') });
    }
    const without = (dir) => places.filter((line) => key(line.split('|')[0].trim()) !== key(dir));
    const put = ({ dir, deep, edit }) => ctx.savePatch({ folder: { places: [...without(dir), dir + (deep ? '' : '|only') + (edit ? '' : '|read')] } }, true);
    const drop = (row) => {
      const patch = {};
      if (row.saved) patch.folder = { places: without(row.dir) };
      if (row.old) patch.files = { allowedDirs: old.filter((dir) => key(dir) !== key(row.dir)) };
      return ctx.savePatch(patch, true);
    };
    const select = (row, field, label, yes, no) => ui.el('select', {
      className: 'select', 'aria-label': label, disabled: placesLocked,
      onChange: async (e) => {
        if (await put({ ...row, [field]: e.target.value === 'yes' }) === false) e.target.value = row[field] ? 'yes' : 'no';
      }
    }, ui.el('option', { value: 'yes', selected: row[field], text: yes }),
    ui.el('option', { value: 'no', selected: !row[field], text: no }));
    const list = ui.el('div', { className: 'dir-list' }, ...Array.from(rows.values(), (row) => {
      const name = row.dir.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1);
      return ui.el('div', { className: 'field-row' },
        ui.el('strong', { text: name }), ui.el('small', { className: 'field-help folder-path', text: row.dir }),
        row.old && !row.saved ? ui.el('small', { className: 'field-help', text: '전에 골라 둔 폴더야. 찾고 읽고 새 파일을 저장할 수 있어. 바로 열려면 아래에서 이 폴더를 더해 줘.' }) : null,
        ui.el('div', { className: 'input-row' },
          select(row, 'deep', name + '에서 어디까지 볼지', '아래 폴더까지', '이 폴더만'),
          select(row, 'edit', name + '에서 할 수 있는 일', '고치기까지', '읽기만'),
          button('빼기', () => drop(row), (row.saved && placesLocked) || (row.old && oldLocked), 'btn btn-ghost btn-sm')));
    }));

    return makeCard('folder', '내 PC 폴더', '어느 폴더를 열고, 그 안에서 무엇을 할지 골라 줘.',
      locked('folder.scope') ? f.lockBadge(ui) : null, scopePicker, confirmation,
      blocked ? ui.el('p', { className: 'field-help' }, f.lockBadge(ui), ' 팀에서 파일 찾고 읽고 저장하기를 꺼 뒀어.') : null,
      placesLocked || oldLocked ? f.lockBadge(ui) : null, list,
      button('폴더 더하기', async () => {
        const dir = await ctx.pickFolder('allowedDir');
        if (dir && !rows.get(key(dir))?.saved) await put({ dir, deep: true, edit: true });
      }, placesLocked),
      f.moreBox('자세히',
        f.toggleField(ctx, { path: 'capabilities.folder', label: '대화에서 폴더 맡기기', desc: '대화창에서 폴더를 맡겨 같이 일할 수 있어.', defaultValue: true }),
        f.toggleField(ctx, { path: 'capabilities.files', label: '파일 찾고 읽고 저장하기', desc: '폴더를 맡기기 전에도 허락한 곳에서 파일을 찾고 열 수 있어.' }),
        f.toggleField(ctx, { path: 'folder.run', label: '명령 돌리기', desc: '만든 것이 잘 되는지 시험할 때 쓸 수 있어.', defaultValue: true }),
        f.toggleField(ctx, { path: 'folder.trust', label: '묻지 않고 고치기를 고를 수 있게', desc: '파일을 고칠 때 그 폴더에서만 다음부터 묻지 않게 고를 수 있어.', defaultValue: true })));
  }

  root.CEmongSettingsFolder = { buildFolder, label: (scope) => choices.find((c) => c[0] === scope)?.[1] || choices[0][1] };
})(window);
