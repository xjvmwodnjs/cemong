'use strict';
// 파일. 설정에서 고른 폴더 안에서만 움직인다. 덮어쓰기와 삭제는 만들지 않았다: 되돌릴 수 없기 때문이다.
const fs = require('node:fs/promises');
const path = require('node:path');
const { clean } = require('../../privacy/clean');
const { isPrivateDoc } = require('../../privacy/intake');
const { locate, isSecret } = require('../../folder/place');
const { createReach, READ_ONLY, OUTSIDE } = require('../../folder/reach');
const TEXT_EXT = new Set(['.txt', '.md', '.csv', '.json', '.html']);

const refused = (summary = OUTSIDE) => ({ ok: false, verified: false, summary });
const reachOf = (ctx) => ctx.folder?.reach || createReach(ctx);
async function fileAt(target, ctx, edit = false) {
  if (!path.isAbsolute(target)) return { why: OUTSIDE };
  const reach = reachOf(ctx);
  const version = reach.version();
  const state = await reach.snapshot();
  const p = await reach.may(path.dirname(target), { legacyFiles: true }, state);
  if (!p.ok) return p;
  const root = path.parse(target).root;
  const r = await locate(root, target);
  if (!r.ok || !r.rel || isSecret(target) || isSecret(r.file)) return { why: OUTSIDE };
  if (r.exists && !(await fs.stat(r.file).catch(() => null))?.isFile()) return { why: OUTSIDE };
  if (!r.exists && !edit) return { why: '그런 파일이 없어.' };
  const actual = await reach.may(path.dirname(r.file), { legacyFiles: true }, state);
  if (!actual.ok) return actual;
  if (reach.version() !== version) return { why: '폴더 설정이 바뀌어서 멈췄어.' };
  if (edit && (!p.edit || !actual.edit)) return { why: READ_ONLY };
  return { file: r.file };
}

async function findFiles(args, ctx) {
  const { getConfig, signal } = ctx;
  const reach = reachOf(ctx);
  const version = reach.version();
  const where = getConfig().folder?.scope === 'all' && args.where?.trim();
  const hits = []; const seen = new Set();
  const word = args.name.toLowerCase();
  let looked = 0; let stopped = false; let partial = false; let timer;
  const full = () => stopped || hits.length >= 30 || looked >= 20000;
  const walk = async (dir, state, depth = 0) => {
    if (full()) return;
    signal.throwIfAborted();
    const { root: actual, access: p } = await reach.inspect(dir, { legacyFiles: true }, state);
    if (!p.ok || seen.has(actual) || full()) return;
    seen.add(actual);
    const entries = await fs.opendir(actual).catch(() => null);
    if (!entries) { partial = true; return; }
    for await (const e of entries) {
      signal.throwIfAborted();
      if (full()) return;
      looked += 1;
      const file = path.join(actual, e.name);
      if (isSecret(file)) continue;
      if (e.isDirectory() && p.deep && !e.name.startsWith('.')) {
        if (depth < 6) await walk(file, state, depth + 1);
        else partial = true;
      } else if (e.isFile() && e.name.toLowerCase().includes(word)) hits.push(file);
    }
  };
  const search = async () => {
    const state = await reach.snapshot();
    const roots = where ? await reach.find(where) : reach.roots();
    if (stopped) return null;
    if (where && roots.length !== 1) return { ...refused(roots.length ? '같은 이름의 폴더가 여러 곳에 있어. 어느 곳인지 물어볼 것.' : OUTSIDE), data: roots };
    if (where) {
      const p = await reach.may(roots[0], { legacyFiles: true }, state);
      if (!p.ok) return refused(p.why);
    }
    for (const dir of roots) await walk(dir, state);
    return null;
  };
  let failure;
  try {
    failure = await Promise.race([search(), new Promise((resolve) => {
      timer = setTimeout(() => { stopped = true; resolve(null); }, 2000);
    })]);
  } finally { clearTimeout(timer); }
  signal.throwIfAborted();
  if (failure) return failure;
  if (reach.version() !== version) return refused('찾는 사이에 폴더 설정이 바뀌어서 멈췄어.');
  return { ok: true, verified: true, summary: `${hits.length ? `${hits.length}개 찾았어.` : '못 찾았어.'}${full() || partial ? ' 다 둘러보지는 못했어.' : ''}`, data: hits };
}

module.exports = [
  {
    name: 'files_find', label: '파일 찾기', risk: 'read', pose: 'search', capability: 'files', inPc: true,
    description: '아직 먹이지 않은 파일을 허용된 폴더에서 이름으로 찾는다. 이 PC의 모든 폴더를 허락한 경우 where로 찾을 폴더를 고른다. 비우면 바탕화면, 문서, 다운로드와 목록의 폴더에서 찾는다. 이미 먹인 자료는 feed_search로 찾는다.',
    parameters: { type: 'object', properties: { name: { type: 'string', description: '파일 이름의 일부' }, where: { type: 'string', description: '찾을 폴더 이름이나 전체 위치' } }, required: ['name'] },
    run: findFiles
  },
  {
    name: 'files_read', label: '파일 읽기', risk: 'sensitive', capability: 'files', inPc: true,
    description: '허용된 폴더의 파일을 읽어 자료로 넣는다. 문서(워드·엑셀·파워포인트·한글·PDF), 메일, 그림, 스캔, 압축(zip), 글 파일을 읽는다. 결과의 id로 feed_read를 쓴다.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    async preview(a, ctx) {
      const { file, why } = await fileAt(a.path, ctx);
      if (!file) throw new Error(why);
      return { title: '이 파일을 읽어도 될까?', body: file, confirmLabel: '읽어도 돼', bind: { path: file } };
    },
    async run(args, ctx) {
      const { feeder, signal, approved } = ctx;
      const { file, why } = await fileAt(args.path, ctx);
      if (!file) return refused(why);
      if (approved && file !== approved.path) return refused('승인한 뒤에 파일의 자리가 바뀌어서 멈췄어.');
      const r = await feeder.addFile(file, { signal });
      if (!r.ok) return { ok: false, verified: false, summary: r.error };
      return { ok: true, verified: true, summary: `${r.feed.title} 읽었어.`, data: { id: r.feed.id } };
    }
  },
  {
    name: 'files_save', label: '파일 저장', risk: 'write', capability: 'files', inPc: true,
    description: '짧은 글을 새 파일로 저장한다(txt, md, csv, json, html). 보고서나 워드·엑셀·파워포인트 문서는 doc_start로 만든다. 이미 있는 파일은 덮어쓰지 않는다.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    // 파일도 쌓이는 자료라 개인정보를 뺀 글로 저장한다. 승인 카드에도 저장될 그대로를 보여준다.
    async preview(a, ctx) {
      const { file: p, why } = await fileAt(a.path, ctx, true);
      if (!p) throw new Error(why);
      if (isPrivateDoc(a.content)) throw new Error('업무가 아닌 사적인 내용(급여·인사·건강·가족 일)이라 파일로 만들지 않아.');
      if (clean(path.basename(p)).hits.length) throw new Error('파일 이름에 사람 이름이나 연락처가 있어. 업무 내용으로 이름을 지어 줘.');
      return { title: '새 파일로 저장할게', body: `위치: ${p}\n\n${clean(a.content).text}`, confirmLabel: '저장해 줘', bind: { path: p } };
    },
    async run(args, ctx) {
      const { approved } = ctx;
      const { file: p, why } = await fileAt(args.path, ctx, true);
      if (!p) return refused(why);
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
