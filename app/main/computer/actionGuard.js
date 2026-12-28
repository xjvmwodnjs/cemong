'use strict';
const { refuseKeys, refuseOpen, refusePress } = require('./guard');

const warning = '이 자리에 무엇이 있는지 읽지 못했어. 보내기·결재·삭제 단추면 취소하고 직접 눌러 줘.';
const navigation = new Set(['tab', 'shift+tab', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown',
  'escape', 'ctrl+home', 'ctrl+end', 'shift+up', 'shift+down']);

function actionTarget(action) {
  if (action.type === 'drag') return { point: [action.to_x, action.to_y] };
  if (['click', 'double_click', 'right_click'].includes(action.type)) return { point: [action.x, action.y] };
  if (action.type === 'key') return { keys: action.keys };
  // 줄바꿈은 가상 키가 아닌 문자로 가지만, 앱이 그 문자로 입력을 끝낼 수도 있다.
  if (action.type === 'type' && /[\r\n]/.test(action.text)) return { keys: ['enter'] };
  return null;
}

async function checkActionTarget(computer, action, target, window, signal) {
  const { handle, title, app } = window;
  const item = await computer.inspectActionTarget?.({ handle, title, point: target.point, signal });
  signal?.throwIfAborted();
  let reason = '';
  if (target.point) {
    reason = (action.type === 'double_click' && refuseOpen(app)) || (item ? refusePress(item) : '');
  } else {
    const combo = target.keys.join('+');
    if (combo === 'ctrl+c') reason = item?.password ? '비밀번호 칸은 직접 해 줘.' : '';
    else if (item || navigation.has(combo)) reason = refuseKeys(target.keys, item, '', app);
    else reason = '무엇이 골라져 있는지 알 수 없어. 이 키는 직접 눌러 줘.';
  }
  if (reason) throw Object.assign(new Error(reason), { friendly: true });
  return { name: item?.name ?? null, label: item?.name ? `요소: ${item.name}` : (target.point ? warning : '') };
}

module.exports = { actionTarget, checkActionTarget };
