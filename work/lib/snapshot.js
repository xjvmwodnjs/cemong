'use strict';
// 카드를 시작할 때의 모습을 적어 둔다. git이 없는 PC에서도 무엇을 바꿨는지 보고, 되돌릴 수 있게 하기 위해서다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { MANIFEST, readManifest, fingerprint } = require('../../scripts/core/owner');

const SKIP = /^TEAM-[A-Z]+\.md$|^(?:node_modules|runtime|dist|tmp|tmp-shots|\.git|\.team|eval\/results|eval\/cases\/local|work\/\.(?:snapshot|undo|core)|고장신고|site\/틀에서-고친-것|work\/answers|align|server\/data|\.opencode\/node_modules)(?:\/|$)|^(?:policy|connections|policy\.new|server\/config)\.json$|^landing-report\.|^tests\/\.team-|^work\/(?:state|speed)\.json$|^\.opencode\/(?:package(?:-lock)?\.json|bun\.lockb?|\.gitignore)$|\.(?:log|tmp)$/;
const BIG = 1000000;
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
// 줄 끝만 바뀐 것은 바뀐 것으로 보지 않는다. 편집기마다 줄 끝이 다르다.
const digest = (file) => { const b = fs.readFileSync(file); return sha(b.includes(0) ? b : Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n'))); };

// own은 카드의 파일 목록이다. 폴더를 내려갈 때는 그 위 폴더도 지나가야 한다.
const covers = (own, rel) => own.some((g) => g === rel || g.startsWith(`${rel}/`) || (g.endsWith('/**') && rel.startsWith(g.slice(0, -2))));
// 팀 설정 파일은 사람이 따로 고치는 일이 잦아, 카드의 파일 목록에 적혀 있을 때만(own) 함께 본다.
function walk(root, own = [], dir = '') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if ((SKIP.test(rel) && !covers(own, rel)) || e.isSymbolicLink()) return [];
    return e.isDirectory() ? walk(root, own, rel) : e.isFile() ? [rel] : [];
  });
}
const home = (root) => path.join(root, 'work', '.snapshot');
// 카드 밖의 설정 파일은 막지 않되, 하는 동안 바뀌었으면 사람에게 알려 준다. 내용은 남기지 않고 표시만 견준다.
const SETTINGS = ['connections.json', 'policy.json'];
const settingsOf = (root) => Object.fromEntries(SETTINGS.map((f) => { try { return [f, digest(path.join(root, f))]; } catch { return [f, '']; } }));

function take(root, own = []) {
  const base = home(root);
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(base, { recursive: true });
  const files = {};
  for (const rel of walk(root, own)) {
    const from = path.join(root, rel);
    const keep = fs.statSync(from).size <= BIG;
    files[rel] = { sha: digest(from), keep };
    if (keep) { const to = path.join(base, 'files', rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
  }
  fs.writeFileSync(path.join(base, 'index.json'), JSON.stringify({ own, files, settings: settingsOf(root) }));
}
const index = (root) => { try { return JSON.parse(fs.readFileSync(path.join(home(root), 'index.json'), 'utf8')); } catch { return null; } };

/* 카드를 하는 사이에 새 틀을 넣었거나 되돌렸으면(core.cmd), 틀이 바뀐 것은 카드가 고친 것이 아니다. 그대로 두면 확인이 막히고, 되돌리기가 새 틀을 옛 틀로 바꿔 버린다.
   그래서 받은 그대로인 틀 파일은 새것을 처음 모습으로 삼는다. 새 틀을 넣은 뒤에 고친 틀 파일은 고친 것으로 세고, 옛 모습으로 되돌리지는 않는다(처음 모습이 없다). */
function follow(root, saved) {
  const base = path.join(home(root), 'files'); const now = readManifest(root);
  let was = null; try { was = JSON.parse(fs.readFileSync(path.join(base, MANIFEST), 'utf8')); } catch { /* 표가 없던 폴더 */ }
  if (!now || !was?.core || fingerprint(now) === fingerprint(was)) return saved;
  const files = { ...saved.files }; const have = new Set(walk(root, saved.own));
  const put = (rel) => { const from = path.join(root, rel); const keep = fs.statSync(from).size <= BIG; files[rel] = { sha: digest(from), keep }; const to = path.join(base, rel); fs.rmSync(to, { force: true }); if (keep) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); } };
  for (const rel of Object.keys(was.core)) if (!Object.hasOwn(now.core, rel) && !have.has(rel)) delete files[rel];
  for (const [rel, sum] of Object.entries(now.core)) {
    if (have.has(rel) && digest(path.join(root, rel)) === sum) put(rel);
    else { files[rel] = { sha: sum, keep: false }; fs.rmSync(path.join(base, rel), { force: true }); }
  }
  const guide = [path.join(root, 'AGENTS.md'), path.join(root, 'docs', 'GLM_GUIDE.md')];
  if (guide.every((f) => fs.existsSync(f)) && digest(guide[0]) === digest(guide[1])) put('AGENTS.md'); // 새 틀의 지침을 따라 바뀐 것
  put(MANIFEST);
  const next = { ...saved, files, moved: `${was.version} → ${now.version}` };
  fs.writeFileSync(path.join(home(root), 'index.json'), JSON.stringify(next));
  return next;
}
const moved = (root) => index(root)?.moved || '';

function changes(root) {
  let saved = index(root);
  if (!saved?.files) return null;
  saved = follow(root, saved);
  const before = saved.files;
  const now = new Set(walk(root, saved.own));
  const out = [];
  for (const rel of now) { if (!before[rel]) out.push({ file: rel, how: '새로' }); else if (digest(path.join(root, rel)) !== before[rel].sha) out.push({ file: rel, how: '고침' }); }
  for (const rel of Object.keys(before)) if (!now.has(rel)) out.push({ file: rel, how: '지움' });
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

// 카드를 하는 동안 바뀐 설정 파일(카드에 적힌 것은 빼고).
function settings(root) {
  const saved = index(root);
  const now = settingsOf(root);
  return saved?.settings ? SETTINGS.filter((f) => !covers(saved.own, f) && saved.settings[f] !== now[f]) : [];
}
// 고칠 수 있는 파일은 카드를 시작한 때의 약속을 따른다. 하는 도중에 카드를 고쳐 넓힐 수 없다.
const scope = (root) => index(root)?.own || null;

// 되돌리기 전의 모습을 따로 남긴다. 카드를 하는 동안 사람이 만들거나 고친 파일이 함께 사라지지 않게 하기 위해서다.
const KEEP = 5;
function backup(root, list) {
  const base = path.join(root, 'work', '.undo');
  const dir = path.join(base, new Date().toISOString().replace(/[:.]/g, '-'));
  let count = 0;
  for (const { file, how } of list) {
    if (how === '지움') continue;
    const to = path.join(dir, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(root, file), to);
    count += 1;
  }
  if (!count) return '';
  for (const old of fs.readdirSync(base).sort().slice(0, -KEEP)) fs.rmSync(path.join(base, old), { recursive: true, force: true });
  return path.relative(root, dir).replace(/\\/g, '/');
}

function restore(root, only = () => true) {
  const list = (changes(root) || []).filter((c) => only(c.file));
  const kept = backup(root, list);
  const missed = [];
  for (const { file, how } of list) {
    const to = path.join(root, file);
    if (how === '새로') { fs.rmSync(to, { force: true }); try { fs.rmdirSync(path.dirname(to)); } catch { /* 비지 않은 폴더는 둔다 */ } continue; }
    const from = path.join(home(root), 'files', file);
    if (!fs.existsSync(from)) { missed.push(file); continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  return { count: list.length - missed.length, missed, kept };
}
const clear = (root) => fs.rmSync(home(root), { recursive: true, force: true });
// 확인한 뒤 또 고쳤는지 알아보는 표시.
const stamp = (root) => sha(JSON.stringify((changes(root) || []).map((c) => [c.file, c.how, c.how === '지움' ? '' : digest(path.join(root, c.file))])));
module.exports = { take, changes, restore, clear, stamp, settings, scope, moved };
