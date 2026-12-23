'use strict';
// 설치: 지금 폴더를 내 PC의 사용자 폴더로 복사하고 바로가기를 만든다. 관리자 권한이 필요 없다.
// install.cmd 가 `CEmong.exe --install` 로 부른다. 켜져 있던 CE몽은 먼저 스스로 꺼진다.
const { app, shell, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

async function install() {
  const from = path.dirname(app.getPath('exe'));
  const to = path.join(process.env.LOCALAPPDATA, 'Programs', 'CEmong');
  try {
    if (path.resolve(from) === path.resolve(to)) throw new Error('이미 설치된 폴더에서 실행했어. 새로 받은 폴더의 install.cmd를 눌러줘.');
    if (!(await waitForOld())) throw new Error('켜져 있는 CE몽이 안 꺼져. 알림 영역에서 끄고 다시 해줘.');
    process.noAsar = true;
    await fs.promises.cp(from, to, { recursive: true, force: true });
    const target = path.join(to, 'CEmong.exe');
    const link = { target, cwd: to, description: 'CE몽', appUserModelId: 'local.cemong' };
    shell.writeShortcutLink(path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs/CEmong.lnk'), 'create', link);
    shell.writeShortcutLink(path.join(app.getPath('desktop'), 'CEmong.lnk'), 'create', link);
    app.releaseSingleInstanceLock();
    require('node:child_process').spawn(target, [], { detached: true, stdio: 'ignore', cwd: to }).unref();
    app.exit(0);
  } catch (e) {
    dialog.showErrorBox('CE몽 설치', `앗, 설치하다 막혔어.\n${e.message}`);
    app.exit(1);
  }
}

// 잠금을 얻을 때까지 최대 10초 기다린다. 실행 중인 쪽은 {quit:true}를 받으면 스스로 끈다.
async function waitForOld() {
  for (let i = 0; i < 20; i += 1) {
    if (app.requestSingleInstanceLock({ quit: true })) { if (i) await new Promise((r) => setTimeout(r, 1500)); return true; }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
module.exports = { install };
