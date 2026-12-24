'use strict';
// work.cmd try: 비밀값은 앱만 열 수 있으므로 앱을 잠깐 켜서 읽기 도구를 한 번 부른다.
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function tryConnection(root, name, value, say, need) {
  if (!name || !/^(?:sync:[a-z0-9-]+|(?:api|db|mcp)_[\w-]+)$/.test(name)) return need('도구 이름을 적어 줘. 예: work.cmd try api_mail_list, 값이 있으면 work.cmd try api_mail_list "limit=1", 자동 수집은 work.cmd try sync:mail');
  let args = {};
  try {
    if (value?.trim().startsWith('{')) args = JSON.parse(value);
    else if (value) args = Object.fromEntries(value.split('&').map((p) => { const [k, ...v] = p.split('='); const text = v.join('='); return [k, /^-?\d+$/.test(text) ? Number(text) : text === 'true' ? true : text === 'false' ? false : text]; }));
  } catch { return need('값은 "limit=1&status=open"처럼 적어 줘.'); }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const exe = process.versions.electron ? process.execPath : path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const r = spawnSync(exe, [root, `--try=${Buffer.from(JSON.stringify({ name, args })).toString('base64url')}`], { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 90000 });
  say((r.stdout || '').trim() || '앱이 켜지지 않았어. run.cmd가 되는지 먼저 봐 줘.');
  if (r.status) process.exitCode = 1;
}
module.exports = { tryConnection };
