'use strict';

const input = ['move', 'click', 'double_click', 'right_click', 'drag', 'scroll', 'type', 'key'];
const labels = {
  move: '포인터를 옮길게.', click: '한 번 클릭할게.', double_click: '두 번 클릭할게.',
  right_click: '오른쪽 버튼으로 클릭할게.', drag: '지정한 위치까지 끌어 놓을게.',
  scroll: '화면을 스크롤할게.', type: '지정한 글자를 입력할게.', key: '지정한 키를 누를게.',
  wait: '잠깐 기다릴게.', launch: '지정한 대상을 열게.', focus: '지정한 창으로 전환할게.',
  annotate: '말로 위치를 안내할게.', done: '여기서 마칠게.',
};
const script = /\.(?:bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|sh|bash|zsh|fish|py|pyw|rb|pl|au3|ahk|msc)$/iu;
const shell = /(?:^|[^\p{L}\p{N}])(?:cmd|powershell(?:_ise)?|pwsh|wt|windowsterminal|terminal|bash|sh|zsh|fish|wsl|regedit|reg|cscript|wscript|mshta|rundll32|regsvr32|msiexec|msbuild|wmic|schtasks|conhost|pythonw?|node|perl|ruby)(?:$|[^\p{L}\p{N}])/iu;
const aliases = new Map(Object.entries({
  control: 'ctrl', lctrl: 'ctrl', rctrl: 'ctrl', leftctrl: 'ctrl', rightctrl: 'ctrl',
  leftcontrol: 'ctrl', rightcontrol: 'ctrl', lcontrol: 'ctrl', rcontrol: 'ctrl',
  option: 'alt', lalt: 'alt', ralt: 'alt', leftalt: 'alt', rightalt: 'alt', altgr: 'alt',
  windows: 'win', super: 'win', meta: 'win', lwin: 'win', rwin: 'win',
  leftwin: 'win', rightwin: 'win', del: 'delete', return: 'enter', esc: 'escape',
}));

// 한 줄 값은 제어 문자가 없어야 한다.
function literal(value, max) {
  return typeof value === 'string' && value.length <= max && value.trim() && !/[\x00-\x1f\x7f]/u.test(value);
}

// 브라우저에 넘길 주소는 HTTP(S)와 안전한 문자열로 제한한다.
function isWebTarget(target) {
  if (!/^https?:\/\/[^/]/iu.test(target) || /[\s\\\x60"'<>|;&$^!()]/u.test(target)) return false;
  try {
    const url = new URL(target);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch {
    return false;
  }
}

// 웹 주소는 설정(computer.urlHosts)에 적힌 사내 사이트만 연다. 주소에 글을 실어 밖으로 보내는 길을 막는다.
function canOpen(target, hosts = []) {
  if (!/^https?:/iu.test(String(target))) return true; // 앱 이름은 다른 검사가 맡는다
  if (!isWebTarget(target)) return false;
  const host = new URL(target).hostname.toLowerCase();
  return hosts.some((h) => { const name = String(h).trim().toLowerCase(); return Boolean(name) && (host === name || host.endsWith(`.${name}`)); });
}

// 단축키 표기를 통일해 별칭이나 순서에 관계없이 검사한다.
function normalizeKey(key) {
  const name = typeof key === 'string' ? key.trim().toLowerCase().replace(/[_-](?=[a-z])/g, '') : '';
  return aliases.get(name) ?? name;
}

// 범위 밖의 값을 보정하면 승인받은 동작이 달라진다.
function bounded(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

// 계약에 있는 필드만 새 객체에 담아 실행 경계를 좁힌다.
function validateAction(raw) {
  const invalid = { ok: false, action: null, error: '동작을 읽을 수 없어. 동작 이름과 입력값을 확인해 줘.' };
  if (typeof raw?.type !== 'string' || !Object.hasOwn(labels, raw.type)) return invalid;
  const { type } = raw;
  const action = { type };
  const click = ['click', 'double_click', 'right_click'].includes(type);
  const coords = type === 'drag' ? ['from_x', 'from_y', 'to_x', 'to_y'] : ['x', 'y'];
  const hasPoint = coords.some((key) => raw[key] !== undefined);
  if (type === 'drag' || type === 'move' || (click && raw.target === undefined) ||
      ((click || type === 'scroll' || type === 'annotate') && hasPoint)) {
    if (!coords.every((key) => bounded(raw[key], 0, 1000))) return invalid;
    for (const key of coords) action[key] = raw[key];
  }
  if (raw.target !== undefined || type === 'launch') {
    if (!literal(raw.target, 2048)) return invalid;
    const target = raw.target.trim();
    if (type === 'launch' && !isWebTarget(target) &&
        !/^[\p{L}\p{N}][\p{L}\p{N}._-]*(?: +[\p{L}\p{N}][\p{L}\p{N}._-]*)*$/u.test(target)) return invalid;
    action.target = target;
  }
  if ((click || type === 'drag') && raw.button !== undefined) {
    if (!['left', 'middle', 'right'].includes(raw.button) ||
        (type === 'right_click' && raw.button !== 'right')) return invalid;
    action.button = raw.button;
  }
  if (type === 'scroll') {
    for (const key of ['dx', 'dy']) {
      const ticks = raw[key] === undefined ? 0 : raw[key];
      if (!Number.isInteger(ticks) || !bounded(ticks, -1000, 1000)) return invalid;
      action[key] = ticks;
    }
  }
  if (type === 'key') {
    if (!Array.isArray(raw.keys) || !bounded(raw.keys.length, 1, 8)) return invalid;
    action.keys = Array.from(raw.keys, normalizeKey);
    if (!action.keys.every((key) => /^[a-z0-9]{1,20}$/u.test(key)) ||
        new Set(action.keys).size !== action.keys.length) return invalid;
  }
  if (type === 'type' || (['annotate', 'done'].includes(type) && raw.text !== undefined)) {
    if (typeof raw.text !== 'string' || !bounded(raw.text.length, 1, 20000) || raw.text.includes('\0')) return invalid;
    action.text = raw.text;
  }
  if (type === 'wait') {
    action.ms = raw.ms === undefined ? 500 : raw.ms;
    if (!Number.isInteger(action.ms) || !bounded(action.ms, 0, 10000)) return invalid;
  }
  if (type === 'focus') {
    const handle = Number.isSafeInteger(raw.handle) ? String(raw.handle) : raw.handle;
    if (typeof handle !== 'string' || !/^[1-9]\d{0,18}$/u.test(handle)) return invalid;
    action.handle = handle;
  }
  for (const field of ['expectWindow', 'expect', 'window', 'control', 'color', 'summary']) {
    if (raw[field] === undefined) continue;
    if (!literal(raw[field], field === 'expectWindow' ? 32767 : 512)) return invalid;
    action[field] = raw[field];
  }
  if (action.expect !== undefined && (!action.expectWindow || !input.includes(type))) return invalid;
  if (raw.box !== undefined) {
    if (!Array.isArray(raw.box) || raw.box.length !== 4 ||
        !Array.from(raw.box).every((n) => bounded(n, 0, 1000))) return invalid;
    action.box = [...raw.box];
  }
  if (raw.finish_on_success !== undefined) {
    if (typeof raw.finish_on_success !== 'boolean') return invalid;
    action.finish_on_success = raw.finish_on_success;
  }
  return { ok: true, action, error: null };
}

// 모드와 승인에 관계없이 금지할 실행 대상과 키를 검사한다.
function isAlwaysBlocked(action) {
  if (action?.type === 'launch' && typeof action.target === 'string') {
    const name = action.target.trim().normalize('NFKC');
    return !isWebTarget(action.target) && (script.test(name) || shell.test(name));
  }
  if (action?.type !== 'key' || !Array.isArray(action.keys)) return false;
  const keys = new Set(action.keys.map(normalizeKey));
  return (keys.has('ctrl') && keys.has('alt') && keys.has('delete')) ||
    (keys.has('win') && (keys.has('r') || keys.has('x')));
}

// 좌표와 실행 대상이 있으면 안내 문장에 함께 보여준다.
function describeAction(action) {
  if (action?.type === 'launch' && action.target) return `“${action.target}”을 열게.`;
  if (action?.type === 'launch') return labels.launch;
  if (action?.type === 'wait' && action.ms !== undefined) return `${action.ms}밀리초 기다릴게.`;
  if (action?.type === 'key' && action.keys) return `${action.keys.join(' + ')} 키를 누를게.`;
  if (action?.type === 'drag' && action.from_x !== undefined) {
    return `(${action.from_x}, ${action.from_y})에서 (${action.to_x}, ${action.to_y})까지 끌어 놓을게.`;
  }
  if (action?.type === 'annotate' && action.text) {
    const point = action.x === undefined ? '' : `(${action.x}, ${action.y})에 있는 `;
    return `${point}“${action.text}”을 확인해 줘.`;
  }
  const label = Object.hasOwn(labels, action?.type) ? labels[action.type] : '동작을 확인해 줘.';
  return action?.x === undefined ? label : `(${action.x}, ${action.y})에서 ${label}`;
}

// 안내와 미리보기는 어댑터를 실행하지 않는다.
function checkMode(mode, action) {
  if (!['guide', 'background', 'drive', 'dry-run'].includes(mode)) {
    return { allowed: false, reason: 'off', note: 'PC 제어가 꺼져 있어. 설정에서 모드를 골라 줘.' };
  }
  if (mode === 'guide' || mode === 'dry-run') {
    return { allowed: false, reason: mode, note: describeAction(action) };
  }
  if (mode === 'background' && input.includes(action?.type)) {
    return { allowed: false, reason: 'background-input-blocked', note: '이 모드에서는 입력할 수 없어. 직접 제어 모드로 바꿔 줘.' };
  }
  return { allowed: Object.hasOwn(labels, action?.type), reason: null, note: null };
}

// "화면 대신 하기"는 권한(볼 수 있는 것)과 수준(모드) 두 칸이다. 수준을 고르면 권한도 함께 켠다. 하나만 켜서 말없이 안 되는 일이 없게.
function withPermission(patch, before) {
  const mode = patch?.computer?.mode;
  if (!mode || mode === 'off' || mode === before.computer.mode || patch.capabilities?.computer !== undefined) return patch;
  return { ...patch, capabilities: { ...patch.capabilities, computer: true } };
}

module.exports = { withPermission, validateAction, checkMode, describeAction, isAlwaysBlocked, isWebTarget, canOpen };
