'use strict';
// 맡겨도 되는 폴더인가, 그 안의 어느 파일인가. 맡은 폴더 밖으로 나가는 길은 모두 여기서 막는다(..과 바로가기, 이어진 폴더, 숨은 흐름).
const fs = require('node:fs/promises');
const realpath = require('node:util').promisify(require('node:fs').realpath.native);
const path = require('node:path');

const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(?:\.|$)/i;
// 열쇠나 비밀번호를 적어 두는 파일. 읽지도 고치지도 않는다.
const SECRET = /^(?:\.env(?:\.(?!example$|sample$|template$).+)?|(?!(?:example|sample|template)\.).+\.env|\.envrc|\.htpasswd|kubeconfig|(?:client[-_]?secret|service[-_]?account)[\w.-]*\.json|\.npmrc|\.netrc|_netrc|\.pypirc|\.pgpass|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?!\.pub$).*|auth\.json|credentials?(?:\.\w+)?|secrets?\.\w+|tokens?\.json|release-key\.json|.+\.(?:pem|key|pfx|p12|jks|keystore|kdbx?|ovpn|ppk|asc|gpg))$/i;
const SECRET_DIR = /^\.(?:ssh|aws|azure|kube|gnupg|docker)$/i;
// 사람이 따로 돌리지 않아도 저절로 실행되거나, 다른 AI가 지시로 읽는 파일. 고칠 때마다 묻는다.
const GUARDED = /^(?:agents|claude|gemini|copilot-instructions|skill)\.md$|^(?:package|opencode|settings|tasks|launch|policy|connections|kit-manifest)\.jsonc?$|^(?:desktop\.ini|autorun\.inf|makefile|jenkinsfile|azure-pipelines\.ya?ml|conftest\.py|setup\.py|sitecustomize\.py|usercustomize\.py)$|\.(?:exe|dll|com|scr|cpl|msc|msi|bat|cmd|ps1|psm1|psd1|vbs|vbe|jse|wsf|wsh|sct|hta|chm|reg|inf|lnk|url|scf|library-ms|searchconnector-ms|appref-ms|application|xll|iqy|slk|jar|pth|xlsm|xlsb|xlam|docm|pptm|node|pyd|sln|\w*proj|props|targets)$/i;
const SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '.mypy_cache', '.pytest_cache', '.idea', '.vs']);

const inside = (root, file) => { const rel = path.relative(root, file); return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)); };
const parts = (rel) => rel.split(/[\\/]/).filter(Boolean);

// 맡을 수 없는 자리: Windows와 프로그램 폴더, 앱 자료(로그인 정보가 있다), 열쇠 폴더, CE몽 자신의 자료. 그것들을 품은 큰 폴더(C:\, 내 사용자 폴더)도 안 된다.
function protectedDirs(env = process.env, more = []) {
  const home = env.USERPROFILE || '';
  return [env.SystemRoot || 'C:\\Windows', env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData, home && path.join(home, 'AppData'), env.APPDATA, env.LOCALAPPDATA,
    ...['.ssh', '.aws', '.azure', '.kube', '.gnupg', '.config', '.local', '.opencode', '.claude', '.codex'].map((d) => home && path.join(home, d)), ...more].filter(Boolean).map((d) => path.resolve(d));
}
async function checkRoot(dir, guarded = protectedDirs(), { missing = false, resolvedGuards = false } = {}) {
  if (typeof dir !== 'string' || !dir.trim() || !path.isAbsolute(dir)) return { ok: false, error: '폴더를 다시 골라 줘.' };
  const unsafe = (p) => /^\\\\(?:[?.]\\|[^\\]+\\(?:[a-z]|admin)\$(?:\\|$))/i.test(p.replaceAll('/', '\\'));
  if (unsafe(dir)) return { ok: false, error: '관리용 주소라 열지 않아. 일할 폴더를 골라 줘.' };
  let real;
  try {
    if (missing) {
      const found = await locate(path.parse(dir).root, dir);
      if (!found.ok) return found;
      real = found.file;
      if (found.exists && !(await fs.stat(real)).isDirectory()) throw new Error('not a folder');
    } else {
      real = await realpath(dir);
      if (!(await fs.stat(real)).isDirectory()) throw new Error('not a folder');
    }
  } catch { return { ok: false, error: '그 폴더를 열 수 없어. 다시 골라 줘.' }; }
  const low = real.toLowerCase();
  if (path.parse(real).root.toLowerCase() === low) return { ok: false, error: '드라이브 전체는 맡지 않아. 일할 폴더 하나만 골라 줘.' };
  if (unsafe(real) || isSecret(real)) return { ok: false, error: '관리용 주소나 로그인 정보가 있는 폴더는 열지 않아.' };
  for (const d of typeof guarded === 'function' ? guarded(real) : guarded) {
    const at = (resolvedGuards ? d : await realpath(d).catch(() => d)).toLowerCase();
    if (inside(at, low)) return { ok: false, error: 'Windows나 프로그램이 쓰는 폴더라 맡지 않아. 일할 폴더를 골라 줘.' };
    if (inside(low, at)) return { ok: false, error: '너무 넓은 폴더라 맡지 않아. 그 안에서 일할 폴더 하나만 골라 줘.' };
  }
  return { ok: true, root: real };
}

// 폴더 안의 자리 하나. 아직 없는 파일이면 있는 윗폴더까지의 진짜 위치로 본다.
async function locate(root, given) {
  const text = String(given ?? '').trim().replace(/^["']|["']$/g, '');
  const no = (error) => ({ ok: false, error });
  if (/[\u0000-\u001f<>"|?*\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(text)) return no('파일 이름에 쓸 수 없는 글자가 있어.');
  const full = path.resolve(root, text || '.');
  const rel = path.relative(root, full);
  if (!inside(root, full)) return no('맡은 폴더 밖이라 건드리지 않아.');
  if (/:/.test(rel) || parts(rel).some((p) => DEVICE.test(p) || /[. ]$/.test(p))) return no('이 이름의 파일은 다루지 않아.');
  let have = full; const rest = [];
  let real = null;
  while (!real) {
    try { real = await realpath(have); } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return no('그 파일을 열 수 없어.');
      // 가리키는 곳이 없는 바로가기는 "없는 파일"이 아니다. 거기에 쓰면 폴더 밖에 생긴다.
      if (await fs.lstat(have).then(() => true, () => false)) return no('다른 곳으로 이어진 파일이라 건드리지 않아.');
      const up = path.dirname(have);
      if (up === have) return no('그 자리를 찾을 수 없어.');
      rest.unshift(path.basename(have)); have = up;
    }
  }
  const file = path.join(real, ...rest);
  if (!inside(root, file)) return no('맡은 폴더 밖으로 이어진 파일이라 건드리지 않아.');
  const at = path.relative(root, file);
  return { ok: true, file, rel: at.split(path.sep).join('/'), exists: !rest.length };
}
const isSecret = (rel) => parts(rel).some((p, i, all) => (i === all.length - 1 && SECRET.test(p)) || SECRET_DIR.test(p));
const isGit = (rel) => parts(rel)[0]?.toLowerCase() === '.git' || parts(rel).some((p) => p.toLowerCase() === '.git');
const isGuarded = (rel) => parts(rel).some((p, i, all) => p.startsWith('.') || (i === all.length - 1 && GUARDED.test(p)));

module.exports = { checkRoot, protectedDirs, locate, realpath, isSecret, isGit, isGuarded, inside, SKIP };
