'use strict';
// 어느 파일이 틀이고 어느 파일이 사내 것인가. 새 틀 넣기, 고장 신고서, 카드 확인이 모두 이 표 하나를 본다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const MANIFEST = 'kit-manifest.json';
// 사내 것: 틀을 바꿔도 그대로 두고, 밖으로 나가는 것에는 절대 넣지 않는다.
const SITE = /^(?:site|align|고장신고|eval\/(?:cases\/local|results)|work\/(?:answers|\.snapshot|\.undo|\.core)|server(?:-flask)?\/data)(?:\/|$)|^(?:policy|connections|policy\.new|server(?:-flask)?\/config)\.json$|^work\/(?:cards\/N\d+\.json|speed\.json)$|^landing-report\.|^doctor-report\.txt$/i; // Windows에서는 SITE와 site가 같은 폴더다
// 이 PC에만 있는 것: 견주지도 옮기지도 않는다.
const LOCAL = /^(?:node_modules|dist|tmp|tmp-shots|\.git|\.team|\.opencode\/node_modules|server-flask\/(?:run|\.?venv))(?:\/|$)|(?:^|\/)__pycache__(?:\/|$)|^\.gitignore$|^TEAM-[A-Z]+\.md$|^AGENTS\.md$|^CLAUDE\.md$|\.log$/i;
const STATE = 'work/state.json'; // 틀이 끝낸 카드와 사내에서 끝낸 카드가 함께 적혀 있어 합친다
const RUNTIME = /^runtime\//i;
// 표에 적힌 자리를 믿어도 되는가. Windows가 다르게 읽는 이름(끝의 점과 빈칸, 짧은 이름, 다른 드라이브)은 검사와 실제 자리가 어긋날 수 있어 받지 않는다.
const isPlace = (rel) => typeof rel === 'string' && !/[\\:*?"<>|\u0000-\u001f]/.test(rel) && rel.split('/').every((p) => p && !/[. ]$/.test(p) && !/~\d/.test(p));
// 쓰거나 지울 자리의 윗폴더가 다른 곳으로 이어진 것(정션, 링크)이면 틀 밖을 건드리게 된다.
function leadsAway(root, rel) {
  const parts = rel.split('/');
  return parts.some((_, i) => { try { return fs.lstatSync(path.join(root, ...parts.slice(0, i + 1))).isSymbolicLink(); } catch { return false; } });
}

const isSite = (rel) => SITE.test(rel);
const isCore = (rel) => isPlace(rel) && !SITE.test(rel) && !LOCAL.test(rel) && ![MANIFEST, STATE].includes(rel.toLowerCase()) && !RUNTIME.test(rel);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
// 편집기나 git이 줄 끝만 바꾼 것은 고친 것으로 보지 않는다.
const plain = (buf) => (buf.includes(0) ? buf : Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n')));
const digest = (file) => sha(plain(fs.readFileSync(file)));

function walk(root, dir = '') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isSymbolicLink() || LOCAL.test(rel) || SITE.test(rel) || rel === 'runtime') return [];
    return e.isDirectory() ? walk(root, rel) : e.isFile() ? [rel] : [];
  });
}
const readManifest = (root) => { try { const m = JSON.parse(fs.readFileSync(path.join(root, MANIFEST), 'utf8')); return m?.core ? m : null; } catch { return null; } };

// 받은 틀에서 무엇이 달라졌나. core 표는 줄 끝을 맞춘 지문이라 git을 거쳐도 그대로다.
function compare(root, manifest = readManifest(root)) {
  if (!manifest) return null;
  const changed = []; const missing = [];
  for (const [rel, want] of Object.entries(manifest.core)) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) missing.push(rel); else if (digest(file) !== want) changed.push(rel);
  }
  const added = walk(root).filter((rel) => isCore(rel) && !Object.hasOwn(manifest.core, rel));
  return { version: manifest.version, changed: changed.sort(), missing: missing.sort(), added: added.sort() };
}
// 틀의 지문 하나. 신고서의 판과 밖의 판, 보낸 꾸러미와 받은 꾸러미가 정말 같은지 볼 때 쓴다. 넷씩 끊어 읽고 견주기 쉽게 한다.
const fingerprint = (manifest) => sha(Object.entries(manifest.core).map(([k, v]) => `${k} ${v}`).sort().join('\n')).slice(0, 16).replace(/(.{4})(?=.)/g, '$1-');
const coreTable = (root) => Object.fromEntries(walk(root).filter(isCore).sort().map((rel) => [rel, digest(path.join(root, rel))]));

module.exports = { ROOT, MANIFEST, STATE, isSite, isCore, leadsAway, sha, digest, walk, readManifest, compare, fingerprint, coreTable };
