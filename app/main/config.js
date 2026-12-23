'use strict';
// 설정 = 기본값 + 팀 정책(policy.json) + 내가 바꾼 값. 정책의 locked는 언제나 마지막에 덮는다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULTS = {
  user: { id: '', name: '', nickname: '' },
  persona: { speech: 'banmal' },
  engine: { kind: 'opencode' }, // opencode: 내 PC의 OpenCode | api: 사내 LLM API 직접 호출(예비)
  opencode: { path: '', model: '', allowedProviders: [], transport: 'auto', maxCallsPerMinute: 0, timeoutSec: 180 },
  llm: { baseUrl: '', model: '', temperature: 0.4, maxTokens: 4096, timeoutSec: 180, maxContextChars: 60000, toolMode: 'auto' },
  pet: { x: null, y: null, size: 150, alwaysOnTop: true, lowPower: false, dnd: false, visible: true },
  proactive: { enabled: true, morning: '08:50', evening: '17:30', quietStart: '19:00', quietEnd: '08:00', maxPerHour: 3 },
  capabilities: { todo: true, memory: true, feed: true, files: false, clipboard: false, window: false, apps: true, team: true, computer: false, connections: true },
  connections: { disabled: [], enabledMine: [], allowedHosts: [] },
  files: { allowedDirs: [] },
  mail: { folder: '', extensions: ['.eml'], everyMin: 10 },
  team: { dir: '' },
  computer: { mode: 'off', adapter: 'windows', urlHosts: [] },
  app: { autostart: false, firstRunDone: false, theme: 'light' }
};

const ENUMS = {
  'engine.kind': ['opencode', 'api'],
  'opencode.transport': ['auto', 'server', 'cli'],
  'app.theme': ['light', 'dark', 'system'],
  'persona.speech': ['banmal', 'jondaemal'],
  'llm.toolMode': ['auto', 'native', 'text'],
  'computer.mode': ['off', 'guide', 'background', 'drive'],
  'computer.adapter': ['windows', 'opendive']
};
const RANGES = {
  'opencode.maxCallsPerMinute': [0, 600], 'opencode.timeoutSec': [30, 1800],
  'llm.temperature': [0, 2], 'llm.maxTokens': [256, 131072], 'llm.timeoutSec': [10, 1800],
  'llm.maxContextChars': [8000, 2000000], 'pet.size': [90, 240], 'proactive.maxPerHour': [0, 20], 'mail.everyMin': [1, 1440]
};
const TIMES = new Set(['proactive.morning', 'proactive.evening', 'proactive.quietStart', 'proactive.quietEnd']);

// 기본값에 있는 칸만, 같은 형식일 때만 받아들인다. 이상한 값은 조용히 버리고 원래 값을 지킨다.
function mergeValid(base, patch, prefix = '') {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!patch || typeof patch !== 'object') return out;
  for (const key of Object.keys(base)) {
    if (!Object.hasOwn(patch, key)) continue;
    const cur = base[key];
    const val = patch[key];
    const name = prefix + key;
    if (Array.isArray(cur)) {
      if (Array.isArray(val) && val.every((v) => typeof v === 'string')) out[key] = val.slice(0, name.startsWith('connections.') ? 2000 : 50);
    } else if (cur && typeof cur === 'object') {
      out[key] = mergeValid(cur, val, `${name}.`);
    } else if (name === 'pet.x' || name === 'pet.y') {
      if (val === null || Number.isFinite(val)) out[key] = val;
    } else if (typeof val === typeof cur) {
      if (ENUMS[name] && !ENUMS[name].includes(val)) continue;
      if (TIMES.has(name) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) continue;
      if (typeof val === 'number' && !Number.isFinite(val)) continue;
      const r = RANGES[name];
      out[key] = r ? Math.min(r[1], Math.max(r[0], val)) : typeof val === 'string' ? val.slice(0, 1000).trim() : val;
    }
  }
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function createConfig({ file, policyFiles = [] }) {
  const policy = { defaults: {}, locked: {}, redactPatterns: [] };
  for (const p of policyFiles.map(readJson).filter(Boolean)) {
    Object.assign(policy.defaults, p.defaults || {});
    Object.assign(policy.locked, p.locked || {});
    if (Array.isArray(p.redactPatterns)) policy.redactPatterns.push(...p.redactPatterns);
  }
  const start = mergeValid(DEFAULTS, policy.defaults);
  const build = (saved) => mergeValid(mergeValid(start, saved), policy.locked);
  let current = build(readJson(file));

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(current, null, 2), 'utf8');
    fs.renameSync(`${file}.tmp`, file);
  }
  if (!current.user.id) {
    // 실명이나 PC 계정 대신 임의 번호를 쓴다. 팀 폴더의 개인 폴더 이름이 된다.
    current.user.id = `u${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    save();
  }
  return {
    get: () => current,
    set(patch) {
      const id = current.user.id;
      current = mergeValid(mergeValid(current, patch), policy.locked);
      current.user.id = id; // 바뀌면 내가 올린 이슈의 주인이 사라지므로 고정
      save();
      return current;
    },
    policy: () => policy
  };
}
module.exports = { createConfig, mergeValid, DEFAULTS };
