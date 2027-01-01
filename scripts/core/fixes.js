'use strict';
/* 사내에서 급히 고친 틀 파일을 적어 두고(site/fixes), 새 틀을 넣을 때 그대로 맞는 것은 다시 얹는다.
   같은 파일을 밖에서도 고쳤으면 얹지 않고 알려 준다. 한 파일의 두 고침을 섞는 것은 사람이나 AI가 보고 할 일이다. */
const fs = require('node:fs');
const path = require('node:path');
const { isCore, leadsAway, digest, readManifest, compare } = require('./owner');

const HOME = ['site', 'fixes'];
const stop = (message) => Object.assign(new Error(message), { friendly: true });
const put = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
const at = (root, fix, rel) => path.join(root, ...HOME, fix.id, 'files', ...rel.split('/'));
const note = (root, fix) => path.join(root, ...HOME, fix.id, 'fix.json');

// 적어 둔 것 모두. 손으로 지웠거나 깨진 것은 건너뛴다
function list(root) {
  const home = path.join(root, ...HOME);
  if (!fs.existsSync(home)) return [];
  return fs.readdirSync(home, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().flatMap((id) => {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(home, id, 'fix.json'), 'utf8').replace(/^\uFEFF/, ''));
      const files = Object.fromEntries(Object.entries(v.files).filter(([rel, f]) => isCore(rel) && typeof f.from === 'string' && fs.existsSync(at(root, { id }, rel))));
      return [{ id, why: String(v.why || ''), version: String(v.version || ''), files }];
    } catch { return []; }
  });
}
// 파일 하나를 적어 둔 것에서 뺀다. 남은 파일이 없으면 통째로 지운다
function forget(root, fix, rel) {
  delete fix.files[rel]; fs.rmSync(at(root, fix, rel), { force: true });
  if (Object.keys(fix.files).length) fs.writeFileSync(note(root, fix), `${JSON.stringify({ why: fix.why, version: fix.version, files: fix.files }, null, 2)}\n`);
  else fs.rmSync(path.join(root, ...HOME, fix.id), { recursive: true, force: true });
}

// 지금 고쳐져 있는 틀 파일을 까닭과 함께 적어 둔다. names를 주면 그것만
function save(root, why, names = [], now = new Date()) {
  const manifest = readManifest(root);
  if (!manifest) throw stop('틀의 표(kit-manifest.json)가 없어요. 회사 밖의 개발 저장소라면 그냥 고치고 커밋하면 돼요.');
  if (!String(why || '').trim()) throw stop('왜 고쳤는지 한 줄을 적어 주세요. 예: core.cmd fix "표 붙여넣기가 한 칸씩 밀림"');
  const { changed } = compare(root, manifest); const wanted = names.map((n) => n.replace(/\\/g, '/').replace(/^\.\//, ''));
  const odd = wanted.filter((n) => !changed.includes(n));
  if (odd.length) throw stop(`받은 것과 다른 틀 파일이 아니에요: ${odd.join(', ')}`);
  const before = list(root);
  const known = (rel) => before.find((f) => f.files[rel] && digest(at(root, f, rel)) === digest(path.join(root, rel)) && f.files[rel].from === manifest.core[rel]);
  const files = (wanted.length ? wanted : changed.filter((rel) => !known(rel)));
  if (!files.length) throw stop(changed.length ? '고친 틀 파일은 이미 다 적어 두었어요.' : '고친 틀 파일이 없어요.');
  for (const rel of files) for (const old of before) if (old.files[rel]) forget(root, old, rel);
  const day = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  let id = day; for (let n = 2; fs.existsSync(path.join(root, ...HOME, id)); n += 1) id = `${day}-${n}`;
  const fix = { id, why: String(why).trim().slice(0, 300), version: manifest.version, files: Object.fromEntries(files.map((rel) => [rel, { from: manifest.core[rel] }])) };
  for (const rel of files) put(path.join(root, rel), at(root, fix, rel));
  fs.writeFileSync(note(root, fix), `${JSON.stringify({ why: fix.why, version: fix.version, files: fix.files }, null, 2)}\n`);
  return fix;
}

/* 새 틀 위에 다시 얹는다. 돌려주는 것: put(얹은 파일), stale(새 틀에서도 바뀌어 사람이 봐야 하는 파일), adopted(새 틀에 그대로 들어간 파일), back(얹기 전으로) */
function reapply(root, core) {
  const done = { put: [], stale: [], adopted: [] }; const kept = new Map();
  for (const fix of list(root)) for (const rel of Object.keys(fix.files)) {
    const [mine, to] = [at(root, fix, rel), path.join(root, rel)];
    if (leadsAway(root, rel)) { done.stale.push({ rel, why: fix.why }); continue; }
    if (core[rel] === digest(mine)) { done.adopted.push({ rel, why: fix.why, fix }); continue; }
    if (core[rel] !== fix.files[rel].from || !fs.existsSync(to)) { done.stale.push({ rel, why: fix.why, id: fix.id }); continue; }
    kept.set(rel, fs.readFileSync(to)); put(mine, to); done.put.push({ rel, why: fix.why });
  }
  return { ...done, settle() { for (const a of done.adopted) forget(root, a.fix, a.rel); }, back() { for (const [rel, text] of kept) fs.writeFileSync(path.join(root, rel), text); } };
}
const covers = (root) => { const manifest = readManifest(root); return new Set(manifest ? list(root).flatMap((f) => Object.keys(f.files).filter((rel) => f.files[rel].from === manifest.core[rel] && fs.existsSync(path.join(root, rel)) && digest(at(root, f, rel)) === digest(path.join(root, rel)))) : []); };

module.exports = { list, save, reapply, covers };
