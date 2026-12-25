'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isPackId } = require('./pack-id');
const { sitePath } = require('./site');
const { loadCommonTools, checkTool } = require('./agent/registry');

const PACK_DIR = path.join(__dirname, '..', 'packs');
const DEFAULT_TERMS = { customer: '고객', issue: '이슈' };
const COMMON_STARTERS = [['오늘 마감인 할 일부터 정리해 줘', 'todo'], ['방금 먹인 자료 핵심만 3줄로 요약해 줘', 'feed']]
  .map(([text, needs]) => ({ label: text, text, needs }));
const isText = (v) => typeof v === 'string';
const isObject = (v) => v && Object.getPrototypeOf(v) === Object.prototype;
const isJob = (v) => isObject(v) && isPackId(v.id)
  && typeof v.at === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.at)
  && typeof v.text === 'string' && v.text.trim();

function validate(pack, id) {
  if (!isObject(pack) || pack.id !== id) throw new Error('묶음 ID가 폴더 이름과 같아야 해.');
  for (const key of ['label', 'description', 'version', 'prompt']) {
    if (Object.hasOwn(pack, key) && !isText(pack[key])) throw new Error(`${key}는 글이어야 해.`);
  }
  if (pack.terms !== undefined && (!isObject(pack.terms) || !Object.values(pack.terms).every(isText))) {
    throw new Error('terms는 용어 이름과 표시할 글을 담은 객체여야 해.');
  }
  const lists = {
    starters: (v) => isObject(v) && isText(v.label) && isText(v.text) && [undefined, 'feed', 'todo'].includes(v.needs),
    categories: isText,
    jobs: isJob,
    tools: (v) => { checkTool(v, id); return true; }
  };
  for (const [key, check] of Object.entries(lists)) {
    if (pack[key] !== undefined && (!Array.isArray(pack[key]) || ![...pack[key]].every(check))) {
      throw new Error(`${key} 목록의 형식을 확인해 줘.`);
    }
  }
  for (const key of ['tools', 'jobs']) {
    const names = (pack[key] || []).map((v) => key === 'tools' ? v.name : v.id);
    if (new Set(names).size !== names.length) throw new Error(`${key}에 같은 이름이 두 번 들어 있어.`);
  }
  return pack;
}

function checkPath(file, isExpectedType, expectedReal) {
  const info = fs.lstatSync(file);
  if (info.isSymbolicLink() || !isExpectedType(info) || fs.realpathSync(file) !== expectedReal) {
    throw new Error('묶음 폴더와 pack.js에는 링크나 정션을 쓸 수 없어.');
  }
}

function checkPackFiles(folder, expectedReal) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    const real = path.join(expectedReal, entry.name);
    checkPath(file, (s) => s.isDirectory() || s.isFile(), real);
    if (entry.isDirectory()) checkPackFiles(file, real);
  }
}

function readPacks(dir, catalog, errors) {
  let names = [];
  let root;
  try {
    root = path.join(fs.realpathSync(path.dirname(dir)), path.basename(dir));
    checkPath(dir, (s) => s.isDirectory(), root);
    names = fs.readdirSync(dir).filter(isPackId).sort();
  } catch (e) {
    if (e.code !== 'ENOENT') errors.set('', '앱의 업무 묶음 폴더를 읽지 못했어. 링크나 권한을 확인해 줘.');
  }
  for (const id of names) {
    if (catalog.has(id) || errors.has(id)) { errors.set(`site/${id}`, '틀에 이미 있는 묶음 이름이야. 폴더 이름과 id를 바꿔 줘.'); continue; }
    const folder = path.join(dir, id);
    const file = path.join(folder, 'pack.js');
    try {
      if (fs.lstatSync(folder).isFile()) continue;
      checkPath(folder, (s) => s.isDirectory(), path.join(root, id));
      checkPath(file, (s) => s.isFile(), path.join(root, id, 'pack.js'));
      checkPackFiles(folder, path.join(root, id));
    } catch {
      errors.set(id, '묶음 폴더나 pack.js를 읽을 수 없어. 누락, 링크 또는 정션을 확인해 줘.');
      continue;
    }
    let pack;
    try { pack = require(file); } catch {
      errors.set(id, 'pack.js를 실행하지 못했어. 문법과 가져오는 파일을 확인해 줘.');
      continue;
    }
    try { catalog.set(id, validate(pack, id)); } catch (e) { errors.set(id, e.message); }
  }
}

// 설정에서 온 ID는 읽어 둔 목록을 찾을 때만 쓴다. 파일 경로는 앱 폴더 목록에서 만든다.
// site: 사내 묶음 폴더. 틀의 묶음과 이름이 같으면 틀의 것을 쓴다.
function loadPacks({ enabled = ['ce'], dir = PACK_DIR, site = dir === PACK_DIR ? sitePath('packs') : null, commonTools = loadCommonTools() } = {}) {
  const catalog = new Map();
  const errors = new Map();
  for (const place of [dir, site].filter(Boolean)) readPacks(path.resolve(place), catalog, errors);

  const active = [];
  const occupied = new Set(commonTools.keys());
  for (const id of new Set([...enabled, ...catalog.keys()])) {
    const pack = catalog.get(id);
    if (!pack) continue;
    const conflict = (pack.tools || []).find((t) => (enabled.includes(id) ? occupied : commonTools).has(t.name));
    if (conflict) errors.set(id, `도구 이름이 겹쳐서 묶음을 켤 수 없어 (${conflict.name}).`);
    else if (enabled.includes(id)) {
      active.push(pack);
      for (const t of pack.tools || []) occupied.add(t.name);
    }
  }

  const ce = active.find((pack) => pack.id === 'ce');
  const packTools = (packs) => packs.flatMap((p) => (p.tools || []).map((t) => [t.name, t]));
  const entries = [...commonTools];
  const todoIndex = entries.findIndex(([name]) => name === 'todo_add');
  // CE 도구가 원래 할 일 도구 앞에 있던 순서를 유지한다.
  if (ce) entries.splice(todoIndex < 0 ? entries.length : todoIndex, 0, ...packTools([ce]));
  const tools = new Map([...entries, ...packTools(active.filter((p) => p !== ce))]);
  const terms = Object.assign({}, DEFAULT_TERMS, ...active.map((p) => p.terms));
  const categories = [...new Set(active.flatMap((p) => p.categories || []))];
  const starters = active.flatMap((p) => p.starters || []);
  const jobs = active.flatMap((p) => (p.jobs || []).map((job) => ({ ...job, key: `pack:${p.id}:${job.id}` })));

  // 함수와 지시문은 메인에 두고 화면에는 표시할 값만 보낸다.
  function status(requested = enabled, references = requested) {
    return {
      active: active.map((p) => p.id), terms, categories,
      starters: starters.length ? starters : COMMON_STARTERS,
      items: [...catalog].map(([id, pack]) => ({ id, label: pack.label || id, description: pack.description || '', version: pack.version })),
      issues: [
        ...[...errors].map(([id, reason]) => ({ id, reason })),
        ...[...new Set([...requested, ...references])].filter((id) => !catalog.has(id) && !errors.has(id))
          .map((id) => ({ id, reason: '이 앱에 들어 있지 않은 업무 묶음이야.' }))
      ]
    };
  }
  return { active, ce, terms, categories, jobs, tools, status };
}

module.exports = { loadPacks };
