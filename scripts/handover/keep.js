'use strict';
/* 개발 키트를 통째로(실행기와 사내에서 만든 것까지) 팀이 함께 쓰는 폴더에 둔다. 한 사람의 PC와 함께 사라지지 않게 하려는 것이다.
   서버의 설정과 자료, 열쇠, 각자의 채점 문항, 임시 파일은 넣지 않는다. 비밀값처럼 보이는 글이 있으면 둔 것이 없는 채로 멈춘다. */
const fs = require('node:fs');
const path = require('node:path');
const { redact } = require('../../app/main/team/redact');
const { digest, readManifest, fingerprint } = require('../core/owner');

const HOME = 'CE몽_개발키트'; const MARK = '사본.json'; const KEEP = 3;
const OUT = /^(?:node_modules|dist|tmp|tmp-shots|\.git|\.team|인계|고장신고|\.opencode\/node_modules|eval\/(?:results|cases\/local)|work\/(?:\.snapshot|\.undo|\.core|speed\.json)|server(?:-flask)?\/(?:data|config\.json)|server-flask\/(?:run|\.?venv|keys))(?:\/|$)|(?:^|\/)(?:__pycache__(?:\/|$)|\.env)|^(?:landing-report\.|doctor-report\.txt|TEAM-[A-Z]+\.md)|\.log$/i;
// 사람이 적는 파일만 본다. 틀의 글에는 비밀값이 들어갈 수 없다
const READ = /^(?:site|align|work\/answers)\/.+\.(?:js|json|txt|md|csv|yaml|yml|ini|cfg)$|^(?:policy|connections)\.json$|^server-flask\/(?:systems\.json|site_login\.py)$/i;
const SECRET = new Set(['비밀번호', '토큰']);
const stop = (text) => Object.assign(new Error(text), { friendly: true });

function walk(root, dir = '') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isSymbolicLink() || OUT.test(rel)) return [];
    return e.isDirectory() ? walk(root, rel) : e.isFile() ? [rel] : [];
  });
}
// {user_token}처럼 자리만 적은 것은 비밀값이 아니다
const secretIn = (text) => redact(String(text).replace(/\{[\w:.-]{1,60}\}/g, '')).hits.some((h) => SECRET.has(h.type));

function keep({ root, to, version, now = new Date(), ok = false, write = () => {} }) {
  const base = path.resolve(to); const from = path.resolve(root).toLowerCase();
  if (`${base.toLowerCase()}${path.sep}`.startsWith(`${from}${path.sep}`)) throw stop('이 폴더 안에는 둘 수 없어요. 팀이 함께 쓰는 폴더나 사내 저장소의 폴더를 적어요.');
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) throw stop(`그런 폴더가 없거나 지금 닿지 않아요: ${base}`);
  const files = walk(root); const odd = ok ? [] : files.filter((rel) => READ.test(rel) && secretIn(fs.readFileSync(path.join(root, rel), 'utf8')));
  if (odd.length) throw stop(`비밀번호나 열쇠처럼 보이는 글이 있어서 두지 않았어요: ${odd.slice(0, 6).join(', ')}\n비밀값은 CE몽 설정의 비밀 칸에만 넣고 파일에서는 지워요. 비밀값이 아니면 뒤에 --ok를 붙여 다시 해요.`);
  const stamp = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const home = path.join(base, HOME); const name = `${version}_${stamp}`; const [temp, dst] = [path.join(home, `_${name}`), path.join(home, name)];
  if (fs.existsSync(dst)) throw stop('방금 둔 사본이 있어요. 1분 뒤에 다시 해요.');
  try {
    fs.rmSync(temp, { recursive: true, force: true });
    for (const rel of files) { const [src, out] = [path.join(root, rel), path.join(temp, rel)]; fs.mkdirSync(path.dirname(out), { recursive: true }); fs.copyFileSync(src, out);
      if (fs.statSync(out).size !== fs.statSync(src).size || (!rel.startsWith('runtime/') && digest(out) !== digest(src))) throw stop(`옮긴 파일이 원래 것과 달라요: ${rel}. 디스크 여유와 연결을 보고 다시 해요.`); }
    const manifest = readManifest(root);
    fs.writeFileSync(path.join(temp, MARK), `${JSON.stringify({ kind: 'cemong-kit', version, print: manifest ? fingerprint(manifest) : '', at: now.toISOString(), files: files.length }, null, 2)}\n`);
    fs.renameSync(temp, dst);
  } catch (e) { try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* 닿지 않으면 남는다 */ } throw e.friendly ? e : stop(`사본을 두지 못했어요(${e.code || e.message}). 폴더에 쓸 수 있는지, 공간이 있는지 봐요.`); }
  fs.writeFileSync(path.join(home, '먼저 읽기.txt'), `\ufeffCE몽을 이어받을 때 보는 폴더예요.\r\n\r\n1. 인계서.html을 열어 읽어요.\r\n2. 가장 새 폴더를 내 PC에 통째로 복사해요. 공유 폴더에서 바로 열지 않아요.\r\n3. 복사한 폴더에서 run.cmd를 열면 CE몽이 켜져요.\r\n4. 더 자세한 것은 그 안의 docs\\HANDOVER.md에 있어요.\r\n\r\n비밀번호와 열쇠, 과제 기록은 여기에 없어요.\r\n`);
  write(path.join(home, '인계서.html'));
  return { to: base, at: dst, files: files.length, cleaned: tidy(home) };
}
// 오래된 사본은 치운다. 우리가 둔 표시가 있는 것만
function tidy(home) {
  const mine = fs.readdirSync(home).flatMap((n) => { try { const m = JSON.parse(fs.readFileSync(path.join(home, n, MARK), 'utf8')); return m.kind === 'cemong-kit' ? [{ n, at: m.at }] : []; } catch { return []; } }).sort((a, b) => b.at.localeCompare(a.at));
  let gone = 0; for (const { n } of mine.slice(KEEP)) try { fs.rmSync(path.join(home, n), { recursive: true, force: true }); gone += 1; } catch { /* 누가 여는 중이면 다음에 */ }
  return gone;
}
module.exports = { keep, secretIn, HOME };
