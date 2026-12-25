'use strict';
// 파일. 설정에서 고른 폴더 안에서만 움직인다. 덮어쓰기와 삭제는 만들지 않았다: 되돌릴 수 없기 때문이다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { clean } = require('../../privacy/clean');
const { isPrivateDoc } = require('../../privacy/intake');
const TEXT_EXT = new Set(['.txt', '.md', '.csv', '.json', '.html']);

// 바로가기나 ..로 폴더 밖을 가리키는 길을 막으려고 실제 경로로 비교한다.
async function resolveInside(target, allowedDirs) {
  const full = path.resolve(String(target));
  let real;
  try { real = await fs.realpath(full); } catch {
    try { real = path.join(await fs.realpath(path.dirname(full)), path.basename(full)); } catch { return null; }
  }
  for (const dir of allowedDirs) {
    const root = await fs.realpath(dir).catch(() => null);
    if (!root) continue;
    const rel = path.relative(root, real);
    if (rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) return real;
  }
  return null;
}
const outside = { ok: false, verified: false, summary: '내가 볼 수 있는 폴더가 아니야. 설정에서 폴더를 골라줘.' };

module.exports = [
  {
    name: 'files_find', label: '파일 찾기', risk: 'read', pose: 'search', capability: 'files', inPc: true,
    description: '아직 먹이지 않은 파일을 허용된 폴더에서 이름으로 찾는다. 이미 먹인 자료는 feed_search로 찾는다.',
    parameters: { type: 'object', properties: { name: { type: 'string', description: '파일 이름의 일부' } }, required: ['name'] },
    async run(args, { getConfig, signal }) {
      const hits = [];
      let looked = 0;
      const walk = async (dir, depth) => {
        for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
          signal.throwIfAborted();
          if (hits.length >= 30 || (looked += 1) > 20000) return;
          const p = path.join(dir, e.name);
          if (e.isDirectory() && depth < 6 && !e.name.startsWith('.')) await walk(p, depth + 1);
          else if (e.isFile() && e.name.toLowerCase().includes(args.name.toLowerCase())) hits.push(p);
        }
      };
      for (const d of getConfig().files.allowedDirs) await walk(d, 0);
      return { ok: true, verified: true, summary: hits.length ? `${hits.length}개 찾았어.` : '못 찾았어.', data: hits };
    }
  },
  {
    name: 'files_read', label: '파일 읽기', risk: 'sensitive', capability: 'files', inPc: true,
    description: '허용된 폴더의 파일을 읽어 자료로 넣는다. 문서(워드·엑셀·파워포인트·한글·PDF), 메일, 그림, 스캔, 압축(zip), 글 파일을 읽는다. 결과의 id로 feed_read를 쓴다.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    async preview(a, { getConfig }) {
      const p = await resolveInside(a.path, getConfig().files.allowedDirs);
      if (!p) throw new Error(outside.summary);
      return { title: '이 파일을 읽어도 될까?', body: p, confirmLabel: '읽어도 돼' };
    },
    async run(args, { getConfig, feeder, signal }) {
      const p = await resolveInside(args.path, getConfig().files.allowedDirs);
      if (!p) return outside;
      const r = await feeder.addFile(p, { signal });
      if (!r.ok) return { ok: false, verified: false, summary: r.error };
      return { ok: true, verified: true, summary: `${r.feed.title} 읽었어.`, data: { id: r.feed.id } };
    }
  },
  {
    name: 'files_save', label: '파일 저장', risk: 'write', capability: 'files', inPc: true,
    description: '글을 새 파일로 저장한다(txt, md, csv, json, html). 이미 있는 파일은 덮어쓰지 않는다.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    // 파일도 쌓이는 자료라 개인정보를 뺀 글로 저장한다. 승인 카드에도 저장될 그대로를 보여준다.
    async preview(a, { getConfig }) {
      const p = await resolveInside(a.path, getConfig().files.allowedDirs);
      if (!p) throw new Error(outside.summary);
      if (isPrivateDoc(a.content)) throw new Error('업무가 아닌 사적인 내용(급여·인사·건강·가족 일)이라 파일로 만들지 않아.');
      if (clean(path.basename(p)).hits.length) throw new Error('파일 이름에 사람 이름이나 연락처가 있어. 업무 내용으로 이름을 지어 줘.');
      return { title: '새 파일로 저장할게', body: `위치: ${p}\n\n${clean(a.content).text}`, confirmLabel: '저장해 줘', bind: { path: p } };
    },
    async run(args, { getConfig, approved }) {
      const p = await resolveInside(args.path, getConfig().files.allowedDirs);
      if (!p) return outside;
      if (p !== approved?.path) return { ok: false, verified: false, summary: '승인한 뒤에 저장 위치가 바뀌어서 멈췄어. 다시 해볼까?' };
      if (!TEXT_EXT.has(path.extname(p).toLowerCase())) return { ok: false, verified: false, summary: '글 파일(txt, md, csv, json, html)만 저장할 수 있어.' };
      const content = clean(args.content).text;
      try { await fs.writeFile(p, content, { encoding: 'utf8', flag: 'wx' }); } catch (e) {
        return { ok: false, verified: false, summary: e.code === 'EEXIST' ? '같은 이름의 파일이 있어서 멈췄어. 다른 이름으로 해보자.' : '저장하지 못했어.' };
      }
      const same = (await fs.readFile(p, 'utf8')) === content;
      return { ok: same, verified: same, summary: `저장했어: ${path.basename(p)}`, data: { path: p } };
    }
  }
];
module.exports.resolveInside = resolveInside;
