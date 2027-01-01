'use strict';
// 새 판 꾸러미를 보낼 곳(팀 공유 폴더나 저장 서버의 저장 폴더)의 releases에 둔다. 파일을 모두 옮긴 다음 안내문(latest.json)을 맨 나중에 바꾼다.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { openRelease, readList, digest, SHA, TEXT_MAX, LIST_MAX } = require('../../app/main/update/envelope');
const { computeSha256 } = require('../../app/main/install');
const { stop } = require('./key');

const KEEP = 3; // 이만큼의 판에 쓰인 파일은 남긴다. 앞 판을 받던 PC가 끊기지 않게
const FOLDER = /^CEmong-\d+\.\d+\.\d+-\d{12}$/; // 처음 까는 사람이 쓸 폴더
const HISTORY = 'lists.json';
const base = (to) => path.join(to, 'releases');
const blob = (to, sha) => path.join(base(to), 'files', `${sha}.gz`);
const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return -1; } };
function writeSafe(file, data) { const temp = `${file}.${process.pid}.tmp`; fs.writeFileSync(temp, data); fs.renameSync(temp, file); }

function checkPlace(to) {
  if (!to) throw stop('보낼 곳을 먼저 정해요. 예: release.cmd to "\\\\files.example.internal\\ce-team"\n팀 공유 폴더를 쓰면 그 폴더, 저장 서버를 쓰면 서버의 저장 폴더(dataDir)예요.');
  if (/^releases$/i.test(path.basename(to))) throw stop('releases 폴더가 아니라 그 위 폴더를 적어요.');
  if (!fs.existsSync(to) || !fs.statSync(to).isDirectory()) throw stop(`그런 폴더가 없거나 지금 닿지 않아요: ${to}`);
  try { fs.mkdirSync(path.join(base(to), 'files'), { recursive: true }); const t = path.join(base(to), `.check-${process.pid}`); fs.writeFileSync(t, ''); fs.rmSync(t); } catch (e) { throw stop(`그 폴더에 쓸 수 없어요(${e.code}): ${to}`); }
}
// 지금 나와 있는 판. 내 열쇠로 서명한 것만 돌려준다
function current(to, publicKey) {
  const file = path.join(base(to), 'latest.json');
  if (sizeOf(file) < 0 || sizeOf(file) > TEXT_MAX) return { why: 'none' };
  const text = fs.readFileSync(file, 'utf8');
  const r = openRelease(text, publicKey);
  return r.ok ? { card: r.release, plain: JSON.parse(text.replace(/^\uFEFF/, '')) } : { why: r.why };
}
// 지금 나와 있는 판에 든 작은 글 파일 하나. 없거나 상했으면 null
function textIn(to, card, rel) {
  try {
    const open = (sha) => { const buf = zlib.gunzipSync(fs.readFileSync(blob(to, sha)), { maxOutputLength: LIST_MAX }); return digest(buf) === sha ? buf.toString('utf8') : null; };
    return open(readList(open(card.list.sha256))[rel].sha256);
  } catch { return null; }
}
const history = (to) => { try { const v = JSON.parse(fs.readFileSync(path.join(base(to), HISTORY), 'utf8')); return Array.isArray(v) ? v.filter((s) => SHA.test(s)) : []; } catch { return []; } };

// 안내문. version, notes, path는 스스로 갈아입지 못하는 옛 판(0.17.0까지)이 보고 말풍선으로 알리는 데 쓴다.
function announce(to, card, seal, folder) { writeSafe(path.join(base(to), 'latest.json'), JSON.stringify({ version: card.version, notes: card.notes, path: folder || `CEmong-${card.version}`, ...seal(card) }, null, 1)); }

async function put({ to, from, packed, seal, folder, onFile = () => {} }) {
  for (const sha of packed.blobs) {
    const [src, dst] = [path.join(from, 'files', `${sha}.gz`), blob(to, sha)];
    const size = sizeOf(src);
    if (sizeOf(dst) === size && await computeSha256(dst) === await computeSha256(src)) continue; // 상한 파일은 다시 올린다
    const temp = `${dst}.${process.pid}.tmp`;
    fs.copyFileSync(src, temp);
    if (sizeOf(temp) !== size) { fs.rmSync(temp, { force: true }); throw stop('파일이 다 옮겨지지 않았어요. 디스크 여유와 연결을 보고 다시 해요. 지금 쓰는 사람에게는 아무 일도 없어요.'); }
    fs.renameSync(temp, dst);
    onFile(size);
  }
  writeSafe(path.join(base(to), HISTORY), JSON.stringify([packed.card.list.sha256, ...history(to).filter((s) => s !== packed.card.list.sha256)].slice(0, 20)));
  announce(to, packed.card, seal, folder);
}

// 팀 공유 폴더에는 처음 까는 사람이 바로 열 폴더도 통째로 둔다. 임시 이름으로 다 옮긴 뒤 이름을 바꾼다
function putFolder(to, app, card) {
  const name = `CEmong-${card.version}-${card.release}`;
  const [temp, dst] = [path.join(base(to), `_${name}`), path.join(base(to), name)];
  if (fs.existsSync(dst)) return name;
  fs.rmSync(temp, { recursive: true, force: true });
  fs.cpSync(app, temp, { recursive: true });
  fs.renameSync(temp, dst);
  return name;
}

// 이제 아무도 받지 않을 옛 파일을 치운다. 어느 목록 하나라도 읽지 못하면 아무것도 지우지 않는다
function tidy(to) {
  const lists = history(to).slice(0, KEEP);
  const used = new Set(lists);
  try { for (const sha of lists) for (const f of Object.values(readList(zlib.gunzipSync(fs.readFileSync(blob(to, sha))).toString('utf8')))) used.add(f.sha256); } catch { return 0; }
  let n = 0;
  const dir = path.join(base(to), 'files');
  for (const name of used.size ? fs.readdirSync(dir) : []) if (/^[0-9a-f]{64}\.gz$/.test(name) && !used.has(name.slice(0, 64))) try { fs.rmSync(path.join(dir, name)); n += 1; } catch { /* 누가 읽는 중이면 다음에 */ }
  const folders = fs.readdirSync(base(to)).filter((f) => FOLDER.test(f)).sort((a, b) => Number(b.slice(-12)) - Number(a.slice(-12)));
  for (const f of folders.slice(2)) try { fs.rmSync(path.join(base(to), f), { recursive: true, force: true }); } catch { /* 누가 여는 중이면 다음에 */ }
  return n;
}
// 나와 있는 판의 파일이 보낼 곳에 다 있는가
function missing(to, card) {
  try { return Object.values(readList(zlib.gunzipSync(fs.readFileSync(blob(to, card.list.sha256))).toString('utf8'))).filter((f) => sizeOf(blob(to, f.sha256)) < 0).length; } catch { return -1; }
}
module.exports = { textIn, checkPlace, current, put, putFolder, announce, tidy, missing, blob, sizeOf };
