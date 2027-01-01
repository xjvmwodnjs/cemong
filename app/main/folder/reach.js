'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { checkRoot, inside, realpath, protectedDirs } = require('./place');

const READ_ONLY = '이 폴더는 읽기만 하기로 했어. 설정의 내 PC 폴더에서 바꿀 수 있어.';
const SHALLOW = '이 폴더만 보기로 했어. 아래 폴더까지 보려면 설정의 내 PC 폴더에서 바꿔 줘.';
const OUTSIDE = '내가 볼 수 있는 폴더가 아니야. 설정의 내 PC 폴더에서 더해 줘.';
const key = (p) => process.platform === 'win32' ? p.toLowerCase() : p;
const contains = (a, b) => inside(key(a), key(b));

function parsePlace(line) {
  if (typeof line !== 'string') return null;
  const [dir, ...flags] = line.split('|').map((part) => part.trim());
  if (!dir || flags.some((flag) => flag !== 'only' && flag !== 'read')) return null;
  return { path: dir, deep: !flags.includes('only'), edit: !flags.includes('read') };
}

const formatPlace = ({ path, deep = true, edit = true }) => path + (deep ? '' : '|only') + (edit ? '' : '|read');
const denied = (why) => ({ ok: false, deep: false, edit: false, why });
const allowed = (deep = true, edit = true) => ({ ok: true, deep, edit, why: '' });

function createReach({ getConfig, protectedBy = protectedDirs, homeDirs = () => ['Desktop', 'Documents', 'Downloads'].map((name) => path.join(os.homedir(), name)) }) {
  const places = (c) => (c.folder?.places || []).map(parsePlace).filter(Boolean);
  const legacy = (c) => c.files?.allowedDirs || [];
  const protect = () => protectedBy(process.env);
  const version = () => { const c = getConfig(); return JSON.stringify([c.folder?.scope, c.folder?.places, legacy(c), c.capabilities?.files]); };

  async function snapshot() {
    const c = getConfig();
    const [guards, rules, old] = await Promise.all([
      Promise.all(protect().map(async (dir) => realpath(dir).catch(() => dir))),
      Promise.all(places(c).filter((p) => path.isAbsolute(p.path)).map(async (p) => ({ ...p, root: await realpath(p.path).catch(() => '') }))),
      Promise.all(legacy(c).filter((dir) => path.isAbsolute(dir)).map((dir) => realpath(dir).catch(() => '')))
    ]);
    return {
      scope: c.folder?.scope || 'pick', guards, old: old.filter(Boolean),
      rules: rules.filter((p) => p.root).reverse().sort((a, b) => b.root.length - a.root.length)
    };
  }

  function permission(dir, state, { manual = false, legacyFiles = false } = {}) {
    const rule = state.rules.find((p) => contains(p.root, dir));
    if (manual) return allowed(true, rule?.edit ?? true);
    const old = legacyFiles && state.old.some((root) => contains(root, dir));
    if ((old || state.scope === 'list' || state.scope === 'all') && rule) {
      return rule.deep || key(rule.root) === key(dir) ? allowed(rule.deep, rule.edit) : denied(SHALLOW);
    }
    if (state.scope === 'all' || old) return allowed();
    return denied(OUTSIDE);
  }

  async function inspect(dir, options, state = null) {
    state ||= await snapshot();
    const legacyFiles = options?.legacyFiles && state.scope !== 'all';
    // 예전에 직접 고른 폴더는 그대로 쓴다. 이 PC 전체 보기에는 이 예외를 쓰지 않는다.
    const guards = legacyFiles ? (real) => state.guards.filter((guard) =>
      !state.old.some((root) => contains(guard, root) && contains(root, real))) : state.guards;
    const r = await checkRoot(dir, guards, { ...options, resolvedGuards: true });
    return r.ok ? { root: r.root, access: permission(r.root, state, options) } : { access: denied(r.error) };
  }

  const may = async (...args) => (await inspect(...args)).access;

  function roots() {
    const c = getConfig();
    return [...new Set([
      ...legacy(c),
      ...(['list', 'all'].includes(c.folder?.scope) ? places(c).map((p) => p.path) : []),
      ...(c.folder?.scope === 'all' ? homeDirs() : [])
    ])];
  }

  async function find(word) {
    const text = String(word ?? '').trim().replace(/^["']|["']$/g, '');
    if (!text) return [];
    const guards = protect();
    if (path.isAbsolute(text)) return (await checkRoot(text, guards)).ok ? [path.resolve(text)] : [];
    const name = text.replace(/\s+폴더$/, '').toLowerCase();
    const homes = homeDirs();
    const aliases = ['바탕화면', '문서', '다운로드'];
    const dirs = places(getConfig()).map((p) => p.path);
    for (const [i, home] of homes.entries()) {
      if (aliases[i] === name || path.basename(home).toLowerCase() === name) dirs.push(home);
      if (!(await checkRoot(home, guards)).ok) continue;
      const entries = await fs.readdir(home, { withFileTypes: true }).catch(() => []);
      dirs.push(...entries.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && e.name.toLowerCase() === name).map((e) => path.join(home, e.name)));
    }
    const matches = new Map();
    for (const dir of dirs) {
      if (!homes.includes(dir) && path.basename(path.normalize(dir)).toLowerCase() !== name) continue;
      const r = await checkRoot(dir, guards);
      if (r.ok) matches.set(key(r.root), dir);
    }
    return [...matches.values()];
  }

  return { may, inspect, find, roots, snapshot, version };
}

// 폴더 줄이 바뀌면서 볼 수 있는 것이 느는지. "읽기만" 줄을 빼면 그 폴더를 고칠 수 있게 되므로 빼는 것도 본다.
function opens(from, to) {
  const was = new Map(from.map(parsePlace).filter(Boolean).map((p) => [key(p.path), p]));
  const now = new Map(to.map(parsePlace).filter(Boolean).map((p) => [key(p.path), p]));
  return [...now].some(([k, p]) => { const w = was.get(k); return !w || (p.deep && !w.deep) || (p.edit && !w.edit); })
    || [...was].some(([k, w]) => !now.has(k) && !(w.deep && w.edit));
}

module.exports = { parsePlace, opens, formatPlace, createReach, contains, READ_ONLY, SHALLOW, OUTSIDE };
