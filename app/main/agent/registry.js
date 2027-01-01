'use strict';
// 도구 모음. agent/tools 폴더에 파일을 추가하면 자동으로 등록된다(_로 시작하는 파일은 견본이라 제외).
const fs = require('node:fs');
const path = require('node:path');

const { createToolbox } = require('./toolbox');
const { usable } = require('../computer/direct');
const RISKS = ['read', 'personal', 'sensitive', 'write', 'external', 'control'];

// 잘못 만든 도구는 앱을 켤 때 바로 드러나야 한다. 특히 위험한 도구에 미리보기가 없으면 등록을 거절한다.
function checkTool(t, file) {
  const fail = (why) => { throw new Error(`도구 등록 실패 (${file}, ${t?.name}): ${why}`); };
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(t?.name || '')) fail('name은 영문 소문자와 밑줄만');
  if (!t.description) fail('description 없음');
  if (t.view !== undefined && typeof t.view !== 'boolean') fail('view에는 true나 false를 적어 줘.');
  if (t.parameters?.type !== 'object') fail("parameters.type은 'object'");
  if (!RISKS.includes(t.risk)) fail(`risk는 ${RISKS.join('|')} 중 하나`);
  if (!t.capability) fail('capability 없음');
  if (typeof t.run !== 'function') fail('run 없음');
  if (!['read', 'personal'].includes(t.risk) && typeof t.preview !== 'function') fail('승인이 필요한 도구는 preview 필수');
  if (t.granted !== undefined && (!(t.risk === 'control' || (t.risk === 'write' && t.capability === 'folder')) || typeof t.granted !== 'function')) fail('granted는 창을 맡아 이어 하는 control 도구와 맡은 폴더의 고치기만');
}

function loadCommonTools(dir = path.join(__dirname, 'tools')) {
  const tools = new Map();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js') && !f.startsWith('_')).sort()) {
    for (const t of require(path.join(dir, file))) {
      checkTool(t, file);
      if (tools.has(t.name)) throw new Error(`도구 이름이 겹침: ${t.name} (${file})`);
      tools.set(t.name, t);
    }
  }
  return tools;
}

function loadTools(dir) {
  return dir === undefined ? require('../packs').loadPacks().tools : loadCommonTools(dir);
}

function createRegistry({ getConfig, tools = require('../packs').loadPacks({ enabled: getConfig().packs?.enabled }).tools, integrations, features = () => null, hint = () => '', level = () => 'full', hot, askable = () => false }) {
  const waits = (t) => t.asksFirst === true && askable() === true; // 아직 안 켰지만, 부르면 켤지부터 카드로 묻는 도구(tools/screen.js)
  const enabled = (t) => (t.asksFirst === true ? usable(getConfig()) || waits(t) : t.capability === 'settings' || getConfig().capabilities[t.capability] === true) && t.ready?.() !== false;
  // 기본 도구와 묶음 → 사내 연결 → 기능(app/features). 이름이 겹치면 앞의 것이 이긴다.
  function list() {
    const all = new Map(tools);
    for (const t of [...(integrations?.tools() || []), ...(features()?.tools() || [])]) if (!all.has(t.name)) all.set(t.name, t);
    return [...all.values()];
  }
  const box = createToolbox({ list: () => list().filter(enabled), hot });
  const spec = (t, text) => ({ type: 'function', function: { name: t.name, description: `${text}${hint(t.name)}`, parameters: t.parameters } });
  return {
    level, // 모델에 맞춘 정도: full 그대로, simple 도구와 지시를 줄여서, text 글로 도구 부르기(agent/fit.js)
    get: (name) => { const t = tools.get(name) || integrations?.get(name) || features()?.get(name); return t ? (enabled(t) ? t : null) : level() === 'full' ? null : box.get(name); },
    all: list,
    // LLM에게는 켜진 도구만 보여준다. hint는 지금 상황에서 덧붙일 한마디(이미 자료로 들어온 것을 또 부르지 않게 등).
    specs: () => { const on = list().filter(enabled); return level() === 'full' ? on.map((t) => spec(t, t.description)) : box.shown(on).map((t) => spec(t, box.brief(t))); }
  };
}

// JSON Schema의 작은 부분만 검사한다(형식, 필수, enum, 정의 안 된 칸 제거). 모델이 만든 인자를 믿지 않기 위해서다.
function validateArgs(schema, raw) {
  let args;
  try { args = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw; } catch { return { ok: false, error: '인자가 올바른 JSON이 아니야' }; }
  const result = checkValue(schema, args, '인자');
  return result.error ? { ok: false, error: result.error } : { ok: true, args: result.value };
}

function checkValue(s, v, at) {
  if (s.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: `${at}: 객체여야 해` };
    for (const key of s.required || []) {
      if (!Object.hasOwn(v, key) || v[key] === undefined || v[key] === null || v[key] === '') return { error: `${key} 값이 필요해` };
    }
    if (!s.properties) return { value: v };
    const out = {};
    for (const [key, sub] of Object.entries(s.properties)) {
      if (v[key] === undefined || v[key] === null) continue;
      const r = checkValue(sub, v[key], key);
      if (r.error) return r;
      out[key] = r.value;
    }
    return { value: out };
  }
  if (s.type === 'array') {
    if (!Array.isArray(v)) return { error: `${at}: 목록이어야 해` };
    const items = v.map((x) => checkValue(s.items || {}, x, at));
    return items.find((x) => x.error) || { value: items.map((x) => x.value) };
  }
  if (s.type === 'number' || s.type === 'integer') {
    const n = typeof v === 'string' && v.trim() ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isFinite(n)) return { error: `${at}: 숫자여야 해` };
    return { value: s.type === 'integer' ? Math.trunc(n) : n };
  }
  if (s.type === 'boolean') {
    const b = v === 'true' ? true : v === 'false' ? false : v;
    return typeof b === 'boolean' ? { value: b } : { error: `${at}: true/false여야 해` };
  }
  if (s.type === 'string') {
    if (typeof v !== 'string') return { error: `${at}: 글이어야 해` };
    if (s.enum && !s.enum.includes(v)) return { error: `${at}: ${s.enum.join(', ')} 중 하나여야 해` };
    return { value: v };
  }
  return { value: v };
}

module.exports = { createRegistry, loadTools, loadCommonTools, checkTool, validateArgs, RISKS };
