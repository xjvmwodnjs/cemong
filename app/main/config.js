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
  capabilities: { todo: true, memory: true, feed: true, files: false, clipboard: false, window: false, apps: true, team: true, computer: false },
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
      if (Array.isArray(val) && val.every((v) => typeof v === 'string')) out[key] = val.slice(0, 50);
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

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function timeStamp(date) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}`;
}

// 파일 없음과 깨진 JSON을 구분해, 손상된 설정·정책 파일을 조용히 넘기지 않는다.
function readJsonDetailed(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { exists: false, ok: false, data: null };
    return { exists: true, ok: false, data: null, error: '파일을 읽을 수 없어.' };
  }
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!isPlainObject(parsed)) return { exists: true, ok: false, data: null, error: 'JSON 객체 형식이 아니야.' };
    return { exists: true, ok: true, data: parsed };
  } catch {
    return { exists: true, ok: false, data: null, error: 'JSON 문법이 깨져 있어.' };
  }
}

function keepBrokenCopy(file, now) {
  const stamp = timeStamp(now());
  let copy = `${file}.broken-${stamp}`;
  for (let i = 1; fs.existsSync(copy); i += 1) copy = `${file}.broken-${stamp}-${i}`;
  try { fs.copyFileSync(file, copy); return copy; } catch { return null; }
}

// "내 데이터 전부 삭제" 시 settings 백업과 손상 사본도 함께 정리한다.
function cleanConfigArtifacts(file) {
  if (!file) return;
  try { fs.rmSync(`${file}.bak`, { force: true }); } catch { /* 무시 */ }
  try {
    const dir = path.dirname(file);
    const base = path.basename(file);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${base}.broken-`)) {
        try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* 무시 */ }
      }
    }
  } catch { /* 무시 */ }
}

function createConfig({ file, policyFiles = [], readOnly = false, now = () => new Date(), log } = {}) {
  const policy = { defaults: {}, locked: {}, redactPatterns: [], broken: false, errors: [], loaded: [] };
  const seenPolicy = new Set();
  for (const rawPath of policyFiles) {
    if (!rawPath) continue;
    const resolved = path.resolve(rawPath);
    if (seenPolicy.has(resolved)) continue;
    seenPolicy.add(resolved);
    const res = readJsonDetailed(resolved);
    if (!res.exists) continue;
    if (!res.ok) {
      policy.broken = true;
      policy.errors.push({ file: resolved, reason: res.error });
      continue;
    }
    const p = res.data;
    if ((p.defaults !== undefined && !isPlainObject(p.defaults))
      || (p.locked !== undefined && !isPlainObject(p.locked))
      || (p.redactPatterns !== undefined && !Array.isArray(p.redactPatterns))) {
      policy.broken = true;
      policy.errors.push({ file: resolved, reason: 'defaults, locked, redactPatterns 형식이 올바르지 않아.' });
      continue;
    }
    policy.loaded.push(resolved);
    Object.assign(policy.defaults, p.defaults || {});
    Object.assign(policy.locked, p.locked || {});
    if (Array.isArray(p.redactPatterns)) policy.redactPatterns.push(...p.redactPatterns);
  }
  if (policy.broken) {
    // 정책 파일이 깨지면 안전하게 실패(fail-closed): 파일을 고치거나 지울 때까지 AI를 꺼 둔다.
    policy.locked = {
      ...policy.locked,
      opencode: { ...(isPlainObject(policy.locked.opencode) ? policy.locked.opencode : {}), model: '', allowedProviders: [] },
      llm: { ...(isPlainObject(policy.locked.llm) ? policy.locked.llm : {}), baseUrl: '', model: '' }
    };
    log?.error?.('[config]', 'policy.json 오류로 AI를 비활성화합니다.', policy.errors.map((e) => e.reason));
  }

  const start = mergeValid(DEFAULTS, policy.defaults);
  const build = (saved) => mergeValid(mergeValid(start, saved), policy.locked);
  const buildUnbroken = (saved) => mergeValid(start, saved);

  let settingsNotice = null;
  let savedData = null;
  const loaded = readJsonDetailed(file);
  if (loaded.ok) {
    savedData = loaded.data;
  } else if (loaded.exists) {
    // settings.json이 깨졌으면 사본을 남기고 직전 정상 백업(.bak)으로 복구한다.
    const brokenCopy = readOnly ? null : keepBrokenCopy(file, now);
    const bak = readJsonDetailed(`${file}.bak`);
    if (bak.ok) {
      savedData = bak.data;
      settingsNotice = {
        recovered: 'backup',
        brokenFile: brokenCopy,
        message: '설정 파일이 깨져서 직전 백업으로 복구했어. 깨진 파일은 따로 보관해 뒀어.'
      };
    } else {
      settingsNotice = {
        recovered: 'defaults',
        brokenFile: brokenCopy,
        message: '설정 파일이 깨져서 기본 설정으로 다시 시작했어. 깨진 파일은 따로 보관해 뒀어.'
      };
    }
    log?.warn?.('[config]', settingsNotice.message);
  }

  // 정책이 깨졌을 때도 사용자의 원래 설정 값은 디스크에서 지우지 않고, 런타임 조회에만 잠금을 적용한다.
  let stored = policy.broken ? buildUnbroken(savedData) : build(savedData);
  let current = policy.broken ? mergeValid(stored, policy.locked) : stored;

  function save() {
    if (readOnly) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const text = JSON.stringify(stored, null, 2);
    fs.writeFileSync(`${file}.tmp`, text, 'utf8');
    fs.renameSync(`${file}.tmp`, file);
    // 정상 저장이 끝난 직후 .bak도 원자적으로 갱신해 다음 손상에 대비한다.
    try {
      fs.writeFileSync(`${file}.bak.tmp`, text, 'utf8');
      fs.renameSync(`${file}.bak.tmp`, `${file}.bak`);
    } catch { /* .bak 실패로 본 설정 저장이 깨지면 안 된다 */ }
  }

  if (settingsNotice && !readOnly) save();
  if (!stored.user.id && !readOnly) {
    // 실명이나 PC 계정 대신 임의 번호를 쓴다. 팀 폴더의 개인 폴더 이름이 된다.
    stored.user.id = `u${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    current = policy.broken ? mergeValid(stored, policy.locked) : stored;
    save();
  } else if (!readOnly && loaded.ok && !fs.existsSync(`${file}.bak`)) {
    // 기존 설정 파일만 있고 아직 .bak이 없을 때 첫 정상 백업을 만들어 둔다.
    try {
      fs.writeFileSync(`${file}.bak.tmp`, JSON.stringify(stored, null, 2), 'utf8');
      fs.renameSync(`${file}.bak.tmp`, `${file}.bak`);
    } catch { /* 무시 */ }
  }

  return {
    get: () => current,
    set(patch) {
      const id = stored.user.id;
      stored = policy.broken
        ? mergeValid(stored, patch)
        : mergeValid(mergeValid(stored, patch), policy.locked);
      stored.user.id = id; // 바뀌면 내가 올린 이슈의 주인이 사라지므로 고정
      current = policy.broken ? mergeValid(stored, policy.locked) : stored;
      save();
      return current;
    },
    policy: () => policy,
    status: () => ({
      settingsNotice,
      policyBroken: policy.broken,
      policyErrors: policy.errors,
      policyLoaded: policy.loaded
    })
  };
}
module.exports = { createConfig, mergeValid, DEFAULTS, cleanConfigArtifacts };
