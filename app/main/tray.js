'use strict';
// 알림 영역 아이콘과 오른쪽 클릭 메뉴. 두 메뉴의 내용은 같다: 어디서 눌러도 헷갈리지 않게.
const { Tray, Menu } = require('electron');

function createTray({ icon, actions, getConfig }) {
  const build = () => {
    const c = getConfig();
    return Menu.buildFromTemplate([
      { label: '대화하기', click: actions.chat },
      { label: c.shortcut.enabled ? `빠르게 물어보기 (${c.shortcut.quick})` : '빠르게 물어보기', click: () => actions.quickOpen('menu') },
      { label: actions.focusActive() ? '집중 그만' : '25분 집중', click: actions.toggleFocus },
      { label: '팀 보관함', click: actions.team },
      { type: 'separator' },
      { label: '바탕화면에 보이기', type: 'checkbox', checked: c.pet.visible, click: (i) => actions.setPet({ visible: i.checked }) },
      { label: '방해 금지 (쿨쿨)', type: 'checkbox', checked: c.pet.dnd, click: (i) => actions.setPet({ dnd: i.checked }) },
      { label: '캐릭터', submenu: [
        { label: '원래 자리로', click: actions.resetPet },
        { label: '항상 위에', type: 'checkbox', checked: c.pet.alwaysOnTop, click: (i) => actions.setPet({ alwaysOnTop: i.checked }) },
        { label: '움직임 줄이기 (절전)', type: 'checkbox', checked: c.pet.lowPower, click: (i) => actions.setPet({ lowPower: i.checked }) }
      ] },
      { type: 'separator' },
      { label: '설정', click: actions.settings },
      { label: 'CE몽 끄기', click: actions.quit }
    ]);
  };
  const tray = new Tray(icon);
  tray.setToolTip('CE몽');
  tray.on('click', actions.chat);
  const refresh = () => tray.setContextMenu(build());
  refresh();
  return { refresh, popup: (win) => build().popup({ window: win }), destroy: () => tray.destroy() };
}
module.exports = { createTray };
