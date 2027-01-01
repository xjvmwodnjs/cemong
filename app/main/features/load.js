'use strict';
// app/features/<이름>/feature.js(틀)와 site/features/<이름>/feature.js(사내)를 읽고 약속대로 만들어졌는지 검사한다. 하나가 틀려도 나머지는 켠다.
const fs = require('node:fs');
const path = require('node:path');
const { checkTool } = require('../agent/registry');
const { sitePath } = require('../site');

const DIR = path.join(__dirname, '..', '..', 'features');
// 기능이 귀 기울일 수 있는 일. 이름과 함께 넘어오는 값(payload)은 docs/FEATURES.md 표와 같다.
const EVENTS = { feed_added: '{ feed }', todo_done: '{ todo }', todo_added: '{ todo }', issue_shared: '{ issue }', app_start: '{}', came_back: '{ minutes }', focus_done: '{ minutes }',
  ledger_offer: '{ state, id, title }', ledger_letter: '{ letters }', crm_saved: '{ kind, op, id, title, verified }' };
const DAYS = ['daily', 'weekday'];
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const isObject = (v) => Boolean(v) && Object.getPrototypeOf(v) === Object.prototype;

function checkFeature(f, id) {
  const fail = (why) => { throw new Error(why); };
  if (!isObject(f) || f.id !== id) fail('id가 폴더 이름과 같아야 해.');
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(id)) fail('폴더 이름은 영문 소문자, 숫자, 하이픈으로 적어 줘.');
  const unknown = Object.keys(f).filter((k) => !['id', 'label', 'about', 'on', 'needs', 'tools', 'rules', 'cards', 'actions', 'asks', 'menu'].includes(k));
  if (unknown.length) fail(`약속에 없는 칸이야: ${unknown.join(', ')}`);
  if (f.asks !== undefined && (!Array.isArray(f.asks) || !f.asks.every((a) => typeof a === 'string' && a.trim()))) fail('asks에는 사람이 물을 말의 목록을 적어 줘.');
  if (f.menu !== undefined && typeof f.menu !== 'boolean') fail('menu에는 true나 false를 적어 줘.');
  if (f.menu && !f.cards?.length && !f.asks?.length) fail('menu를 켜려면 cards나 asks를 하나 이상 적어 줘.');
  for (const k of ['label', 'about']) if (typeof f[k] !== 'string' || !f[k].trim()) fail(`${k}에 한 줄 설명을 적어 줘.`);
  if (typeof f.on !== 'boolean') fail('on은 처음부터 켤지 정하는 true/false야.');
  if (!Array.isArray(f.needs) || !f.needs.every((n) => typeof n === 'string')) fail("needs는 ['todo', 'feed']처럼 필요한 권한 목록이야.");
  if (f.actions !== undefined && (!isObject(f.actions) || !Object.entries(f.actions).every(([k, fn]) => /^[a-z][a-zA-Z0-9]{0,30}$/.test(k) && !['ask', 'dismiss'].includes(k) && typeof fn === 'function'))) fail('actions는 { 이름: 함수 } 모양이고 ask, dismiss는 쓸 수 없어.');
  for (const t of f.tools || []) {
    checkTool({ capability: 'features', ...t }, id);
    if (t.capability) fail(`${t.name}: capability는 적지 않아. 기능을 끄면 함께 꺼져.`);
  }
  const ids = (list, what) => { const names = list.map((x) => x?.id); if (names.some((n) => !/^[a-z][a-z0-9-]{0,30}$/.test(n || '')) || new Set(names).size !== names.length) fail(`${what}의 id를 영문 소문자로 서로 다르게 적어 줘.`); };
  ids(f.rules || [], 'rules'); ids(f.cards || [], 'cards');
  for (const r of f.rules || []) {
    const w = r.when || {};
    if (typeof r.run !== 'function') fail(`rules.${r.id}: run 함수가 필요해.`);
    if ([w.event, w.at, w.every].filter((x) => x !== undefined).length !== 1) fail(`rules.${r.id}: when에는 event, at, every 중 하나만 적어.`);
    if (w.event !== undefined && !Object.hasOwn(EVENTS, w.event)) fail(`rules.${r.id}: 모르는 일이야(${w.event}). 쓸 수 있는 이름: ${Object.keys(EVENTS).join(', ')}`);
    if (w.at !== undefined && (!TIME.test(w.at) || !(DAYS.includes(w.days ?? 'weekday') || (Array.isArray(w.days) && w.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))))) fail(`rules.${r.id}: at은 '09:00', days는 'weekday', 'daily', [1, 3] 중 하나야.`);
    if (w.every !== undefined && !(Number.isInteger(w.every) && w.every >= 1 && w.every <= 1440)) fail(`rules.${r.id}: every는 1~1440분이야.`);
  }
  for (const c of f.cards || []) if (typeof c.build !== 'function' || !Number.isInteger(c.order)) fail(`cards.${c.id}: build 함수와 order 숫자가 필요해.`);
  return f.asks === undefined ? f : { ...f, asks: f.asks.slice(0, 6).map((a) => a.trim().slice(0, 80)) };
}

// site: 사내 기능 폴더. 규격(specs)을 만들 때는 null로 빼서, 틀의 규격에 사내 것이 섞이지 않게 한다.
function loadFeatures({ dir = DIR, site = dir === DIR ? sitePath('features') : null, taken = () => false } = {}) {
  const features = [];
  const errors = [];
  const found = [];
  for (const [place, isSite] of [[dir, false], [site, true]]) {
    if (!place) continue;
    let names = [];
    try { names = fs.readdirSync(place, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => d.name).sort(); } catch { /* 폴더가 없으면 기능 없이 켠다 */ }
    for (const id of names) if (found.some((x) => x.id === id)) errors.push({ id, reason: `틀에 이미 있는 기능 이름이야. site/features/${id} 폴더의 이름을 바꿔 줘.` }); else found.push({ id, place, isSite });
  }
  const tools = new Set();
  for (const { id, place, isSite } of found) {
    try {
      const f = checkFeature(require(path.join(place, id, 'feature.js')), id);
      const clash = (f.tools || []).find((t) => tools.has(t.name) || taken(t.name));
      if (clash) throw new Error(`도구 이름이 이미 있어: ${clash.name}`);
      for (const t of f.tools || []) tools.add(t.name);
      features.push({ ...f, site: isSite });
    } catch (e) { errors.push({ id, reason: String(e.message).split('\n')[0].slice(0, 300) }); }
  }
  return { features, errors };
}
module.exports = { loadFeatures, checkFeature, EVENTS };
