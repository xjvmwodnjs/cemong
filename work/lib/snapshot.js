'use strict';
// 카드를 시작할 때의 모습을 적어 둔다. git이 없는 PC에서도 무엇을 바꿨는지 보고, 되돌릴 수 있게 하기 위해서다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SKIP = /^TEAM-[A-Z]+\.md$|^(?:node_modules|runtime|dist|tmp|tmp-shots|\.git|\.team|eval\/results|eval\/cases\/local|work\/\.snapshot|work\/answers|\.opencode\/node_modules)(?:\/|$)|^(?:policy|connections|policy\.new)\.json$|^landing-report\.|^tests\/\.team-|^work\/state\.json$|^\.opencode\/(?:package(?:-lock)?\.json|bun\.lockb?|\.gitignore)$|\.(?:log|tmp)$/;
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

function take(root, own = []) {
  const base = home(root);
  fs.rmSync(base, { recursive: true, force: true });
  const files = {};
  for (const rel of walk(root, own)) {
    const from = path.join(root, rel);
    const keep = fs.statSync(from).size <= BIG;
    files[rel] = { sha: digest(from), keep };
    if (keep) { const to = path.join(base, 'files', rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
  }
  fs.writeFileSync(path.join(base, 'index.json'), JSON.stringify({ own, files }));
}
const index = (root) => { try { return JSON.parse(fs.readFileSync(path.join(home(root), 'index.json'), 'utf8')); } catch { return null; } };

function changes(root) {
  const saved = index(root);
  if (!saved?.files) return null;
  const before = saved.files;
  const now = new Set(walk(root, saved.own));
  const out = [];
  for (const rel of now) { if (!before[rel]) out.push({ file: rel, how: '새로' }); else if (digest(path.join(root, rel)) !== before[rel].sha) out.push({ file: rel, how: '고침' }); }
  for (const rel of Object.keys(before)) if (!now.has(rel)) out.push({ file: rel, how: '지움' });
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

function restore(root, only = () => true) {
  const list = (changes(root) || []).filter((c) => only(c.file));
  const missed = [];
  for (const { file, how } of list) {
    const to = path.join(root, file);
    if (how === '새로') { fs.rmSync(to, { force: true }); try { fs.rmdirSync(path.dirname(to)); } catch { /* 비지 않은 폴더는 둔다 */ } continue; }
    const from = path.join(home(root), 'files', file);
    if (!fs.existsSync(from)) { missed.push(file); continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  return { count: list.length - missed.length, missed };
}
const clear = (root) => fs.rmSync(home(root), { recursive: true, force: true });
// 확인한 뒤 또 고쳤는지 알아보는 표시.
const stamp = (root) => sha(JSON.stringify((changes(root) || []).map((c) => [c.file, c.how, c.how === '지움' ? '' : digest(path.join(root, c.file))])));
module.exports = { take, changes, restore, clear, stamp };
