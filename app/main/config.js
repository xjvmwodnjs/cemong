'use strict';
// 설정 = 기본값 + 팀 정책(policy.json) + 내가 바꾼 값. 정책의 locked는 언제나 마지막에 덮는다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isPackList } = require('./pack-id');
const { ACCELERATORS } = require('./shortcuts');
const { IDS: CHARACTERS, DRESSES, cleanName } = require('../assets/characters/catalog');
const DEFAULTS = {
  user: { id: '', name: '', nickname: '' },
  persona: { speech: 'banmal' },
  engine: { kind: 'opencode', level: 'auto' }, // opencode: 내 PC의 OpenCode | api: 사내 LLM API 직접 호출(예비). level은 모델에 맞춘 정도(agent/fit.js)
  opencode: { path: '', model: '', imageModel: '', allowedProviders: [], transport: 'auto', maxCallsPerMinute: 0, timeoutSec: 180 },
  llm: { baseUrl: '', model: '', temperature: 0.4, maxTokens: 4096, timeoutSec: 180, maxContextChars: 60000, toolMode: 'auto' },
  pet: { character: 'sprout', name: '', dress: 'auto', x: null, y: null, size: 150, alwaysOnTop: true, lowPower: false, dnd: false, visible: true, reactions: true },
  shortcut: { enabled: true, quick: 'Control+Alt+M' }, care: { enabled: true },
  proactive: { enabled: true, morning: '08:50', evening: '17:30', quietStart: '19:00', quietEnd: '08:00', maxPerHour: 3, habits: true },
  capabilities: { todo: true, memory: true, feed: true, files: false, clipboard: false, window: false, apps: true, team: true, computer: false, connections: true, features: true },
  features: { off: [], on: [], aiPerDay: 30 }, sync: { on: [], chat: false }, pictures: { show: true },
  connections: { disabled: [], enabledMine: [], allowedHosts: [] },
  packs: { enabled: ['ce'] }, files: { allowedDirs: [] },
  mail: { folder: '', extensions: ['.eml'], everyMin: 10 },
  team: { dir: '', alias: '' }, ledger: { store: 'folder', everyMin: 3, collect: true, auto: [] },
  computer: { mode: 'off', adapter: 'windows', urlHosts: [], apps: [], tasks: true, direct: false },
  app: { autostart: false, firstRunDone: false, theme: 'light', keepDays: 0 }
};
const ENUMS = {
  'shortcut.quick': ACCELERATORS,
  'engine.kind': ['opencode', 'api'], 'engine.level': ['auto', 'full', 'simple', 'text'], 'ledger.store': ['folder', 'api'],
  'opencode.transport': ['auto', 'server', 'cli'],
  'app.theme': ['light', 'dark', 'system'], 'persona.speech': ['banmal', 'jondaemal'], 'pet.character': CHARACTERS, 'pet.dress': DRESSES,
  'llm.toolMode': ['auto', 'native', 'text'],
  'computer.mode': ['off', 'guide', 'background', 'drive'],
  'computer.adapter': ['windows', 'opendive']
};
const RANGES = {
  'opencode.maxCallsPerMinute': [0, 600], 'opencode.timeoutSec': [30, 1800],
  'llm.temperature': [0, 2], 'llm.maxTokens': [256, 131072], 'llm.timeoutSec': [10, 1800],
  'llm.maxContextChars': [8000, 2000000], 'pet.size': [90, 240], 'proactive.maxPerHour': [0, 20], 'mail.everyMin': [1, 1440], 'features.aiPerDay': [0, 500], 'ledger.everyMin': [1, 1440], 'app.keepDays': [0, 3650]
};
const TIMES = new Set(['proactive.morning', 'proactive.evening', 'proactive.quietStart', 'proactive.quietEnd']);

// 정책 파일에서 CE몽이 아는 최상위 칸. 이외의 이름은 경고만 하고 막지 않는다.
const KNOWN_POLICY_KEYS = new Set(['defaults', 'locked', 'redactPatterns']);

// 'opencode.model' 같은 점 경로로 기본값 트리의 값을 찾는다.
function nodeAt(root, name) {
  let cur = root;
  for (const part of String(name).split('.')) {
    if (!cur || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return { known: false };
    cur = cur[part];
  }
  return { known: true, value: cur };
}

// 정책의 defaults/locked 값을 알려진 설정 칸과 비교해 형식·열거값·배열 원소를 엄격히 검사한다.
// 모르는 이름은 위반으로 세지 않고 unknown에 따로 모은다(경고용).
function scanPolicyValues(obj, rootName, prefix = '') {
  const violations = [];
  const unknown = [];
  for (const [key, val] of Object.entries(obj || {})) {
    const name = prefix + key;
    const node = nodeAt(DEFAULTS, name);
    if (!node.known) {
      unknown.push(`${rootName}의 '${name}'`);
      continue;
    }
    const cur = node.value;
    if (name === 'packs.enabled') {
      if (prefix !== 'packs.' || !isPackList(val)) violations.push(`${rootName}의 'packs.enabled'에는 올바른 묶음 ID 목록이 필요해.`);
    } else if (Array.isArray(cur)) {
      if (!Array.isArray(val) || val.some((v) => typeof v !== 'string')) {
        violations.push(`${rootName}의 '${name}'은(는) 문자열 배열이어야 해.`);
      }
    } else if (cur && typeof cur === 'object') {
      if (!isPlainObject(val)) {
        violations.push(`${rootName}의 '${name}'은(는) 객체 형식이어야 해.`);
      } else {
        const sub = scanPolicyValues(val, rootName, `${name}.`);
        violations.push(...sub.violations);
        unknown.push(...sub.unknown);
      }
    } else if (name === 'pet.x' || name === 'pet.y') {
      if (val !== null && !Number.isFinite(val)) violations.push(`${rootName}의 '${name}'은(는) 숫자나 null이어야 해.`);
    } else if (ENUMS[name]) {
      if (typeof val !== 'string' || !ENUMS[name].includes(val)) {
        violations.push(`${rootName}의 '${name}'은(는) ${ENUMS[name].join('|')} 중 하나여야 해.`);
      }
    } else if (TIMES.has(name)) {
      if (typeof val !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
        violations.push(`${rootName}의 '${name}'은(는) HH:MM 형식이어야 해.`);
      }
    } else if (typeof cur === 'number') {
      if (typeof val !== 'number' || !Number.isFinite(val)) violations.push(`${rootName}의 '${name}'은(는) 숫자여야 해.`);
    } else if (typeof cur === 'boolean') {
      if (typeof val !== 'boolean') violations.push(`${rootName}의 '${name}'은(는) 참/거짓이어야 해.`);
    } else if (typeof val !== 'string') {
      violations.push(`${rootName}의 '${name}'은(는) 문자열이어야 해.`);
    }
  }
  return { violations, unknown };
}

// redactPatterns 배열 원소를 엄격히 검사한다: {type, pattern} 문자열과 쓸 수 있는 정규식만. everywhere: true면 내 PC에 저장할 때도 가린다.
function scanRedactPatterns(list) {
  const violations = [];
  for (let i = 0; i < (list?.length || 0); i += 1) {
    const item = list[i];
    if (!isPlainObject(item) || typeof item.type !== 'string' || !item.type.trim()
      || typeof item.pattern !== 'string' || !item.pattern || !['undefined', 'boolean'].includes(typeof item.everywhere)) {
      violations.push(`redactPatterns의 ${i + 1}번째 항목은 { "type": "...", "pattern": "..." } 형식이어야 해. "everywhere"는 true나 false만 쓸 수 있어.`);
      continue;
    }
    try { new RegExp(item.pattern, 'g'); } catch {
      violations.push(`redactPatterns의 ${i + 1}번째 패턴이 정규식으로 쓸 수 없어.`);
    }
  }
  return violations;
}

// 기본값에 있는 칸만, 같은 형식일 때만 받아들인다. 이상한 값은 조용히 버리고 원래 값을 지킨다.
function mergeValid(base, patch, prefix = '') {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!patch || typeof patch !== 'object') return out;
  for (const key of Object.keys(base)) {
    if (!Object.hasOwn(patch, key)) continue;
    const cur = base[key];
    const val = patch[key];
    const name = prefix + key;
    if (name === 'packs.enabled') {
      if (isPackList(val)) out[key] = [...new Set(val)];
    } else if (Array.isArray(cur)) {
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
      out[key] = r ? Math.min(r[1], Math.max(r[0], val)) : name === 'pet.name' ? cleanName(val) : typeof val === 'string' ? val.slice(0, 1000).trim() : val;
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

// 동기 코드에서 재시도 사이에 잠깐 쉬는 수단. 파일이 다른 프로그램에 잠겼을 때를 대비한다.
function sleepBriefly(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
  } catch {
    const until = Date.now() + Math.max(0, ms);
    while (Date.now() < until) { /* Atomics를 못 쓰는 환경에서의 대체 대기 */ }
  }
}

// 파일 없음(missing), 읽기 오류(EBUSY/EACCES/EPERM 등), JSON 손상(bad-json/bad-shape)을 구분해 돌려준다.
// 읽기 오류는 짧게 몇 번 재시도한 뒤에도 안 되면 그 오류를 그대로 알린다.
function readJsonDetailed(file, { readFile = (f) => fs.readFileSync(f, 'utf8'), retries = 0, delayMs = 150, sleep = sleepBriefly } = {}) {
  let raw;
  for (let attempt = 0; ; attempt += 1) {
    try {
      raw = readFile(file);
      break;
    } catch (e) {
      if (e?.code === 'ENOENT') return { exists: false, kind: 'missing', data: null };
      if (attempt < retries) {
        try { sleep(delayMs); } catch { /* 무시 */ }
        continue;
      }
      return { exists: true, kind: 'read-error', data: null, error: e };
    }
  }
  try {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!isPlainObject(parsed)) return { exists: true, kind: 'bad-shape', data: null, error: 'JSON 객체 형식이 아니야.' };
    return { exists: true, kind: 'ok', data: parsed };
  } catch {
    return { exists: true, kind: 'bad-json', data: null, error: 'JSON 문법이 깨져 있어.' };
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

function createConfig({
  file,
  policyFiles = [],
  readOnly = false,
  now = () => new Date(),
  log,
  readFile = (f) => fs.readFileSync(f, 'utf8'),
  readRetries = 3,
  retryDelayMs = 150,
  sleep = sleepBriefly
} = {}) {
  const readOpts = { readFile, retries: readRetries, delayMs: retryDelayMs, sleep };
  const policy = { defaults: {}, locked: {}, redactPatterns: [], broken: false, errors: [], warnings: [], loaded: [] };
  const seenPolicy = new Set();
  for (const rawPath of policyFiles) {
    if (!rawPath) continue;
    const resolved = path.resolve(rawPath);
    if (seenPolicy.has(resolved)) continue;
    seenPolicy.add(resolved);
    const res = readJsonDetailed(resolved, readOpts);
    if (!res.exists) continue;
    if (res.kind === 'read-error') {
      // 파일은 있는데 못 읽는 것도 정책 오류로 본다(fail-closed).
      policy.broken = true;
      policy.errors.push({ file: resolved, reason: `정책 파일을 읽지 못했어(${res.error?.code || '오류'}). 권한이나 파일 잠금을 확인해 줘.` });
      continue;
    }
    if (res.kind === 'bad-json' || res.kind === 'bad-shape') {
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
    // 알려진 정책 칸의 형식·열거값·배열 원소를 하나하나 엄격히 검사한다.
    const defScan = scanPolicyValues(p.defaults, 'defaults');
    const lockScan = scanPolicyValues(p.locked, 'locked');
    const violations = [...defScan.violations, ...lockScan.violations, ...scanRedactPatterns(p.redactPatterns)];
    if (violations.length) {
      // 하나라도 틀리면 broken으로 알리고 어떤 항목이 틀렸는지 전부 짚어 준다.
      policy.broken = true;
      policy.errors.push({
        file: resolved,
        reason: `${violations.slice(0, 5).join(' ')}${violations.length > 5 ? ` 외 ${violations.length - 5}건` : ''}`
      });
      continue;
    }
    const unknown = [
      ...Object.keys(p).filter((k) => !KNOWN_POLICY_KEYS.has(k)),
      ...defScan.unknown,
      ...lockScan.unknown
    ];
    if (unknown.length) {
      // 모르는 이름의 항목은 막지 않고 경고만 남긴다(진단에 표시).
      policy.warnings.push({
        file: resolved,
        reason: `모르는 항목(${unknown.slice(0, 3).join(', ')}${unknown.length > 3 ? ' 등' : ''})은 무시하고 있어. policy.json에서 정리하면 이 알림이 사라져.`
      });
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
      packs: { enabled: DEFAULTS.packs.enabled },
      opencode: { ...(isPlainObject(policy.locked.opencode) ? policy.locked.opencode : {}), model: '', allowedProviders: [] },
      llm: { ...(isPlainObject(policy.locked.llm) ? policy.locked.llm : {}), baseUrl: '', model: '' }
    };
    log?.error?.('[config]', 'policy.json 오류로 AI를 비활성화합니다.', policy.errors.map((e) => e.reason));
  }

  const start = mergeValid(DEFAULTS, policy.defaults);
  const build = (saved) => mergeValid(mergeValid(start, saved), policy.locked);
  const buildUnbroken = (saved) => mergeValid(start, saved);

  let settingsNotice = null;
  let saveBlockedReason = null;
  let savedData = null;
  const loaded = readJsonDetailed(file, readOpts);
  if (loaded.kind === 'ok') {
    savedData = loaded.data;
  } else if (loaded.kind === 'read-error') {
    // 읽기 오류(EBUSY/EACCES/EPERM 등)는 파일이 깨진 게 아니다.
    // 아무것도 덮어쓰지 않고 이번 실행만 기본값으로 움직이며, 저장도 하지 않는다.
    const codeText = loaded.error?.code || '읽기 오류';
    saveBlockedReason = `설정 파일을 읽지 못해서(${codeText}) 이번 실행 동안 기본값만 쓰고 저장은 하지 않아.`;
    settingsNotice = {
      recovered: 'unreadable',
      brokenFile: null,
      message: `설정 파일을 읽지 못해서(${codeText}) 이번 실행은 기본값으로만 움직여. 설정을 바꿔도 저장되지 않으니 파일을 다른 프로그램이 쓰고 있진 않은지 확인해 줘.`
    };
    log?.warn?.('[config]', settingsNotice.message);
  } else if (loaded.exists) {
    // JSON 손상: 사본을 남기고 직전 정상 백업(.bak)으로 복구한다.
    const brokenCopy = readOnly ? null : keepBrokenCopy(file, now);
    const bak = readJsonDetailed(`${file}.bak`, readOpts);
    let recovered = 'defaults';
    let message = '설정 파일이 깨져서 기본 설정으로 다시 시작했어. 깨진 파일은 따로 보관해 뒀어.';
    if (bak.kind === 'ok') {
      savedData = bak.data;
      recovered = 'backup';
      message = '설정 파일이 깨져서 직전 백업으로 복구했어. 깨진 파일은 따로 보관해 뒀어.';
    }
    if (!readOnly && !brokenCopy) {
      // 사본을 못 만들었으면 원본을 지키기 위해 이번 실행은 저장하지 않는다.
      saveBlockedReason = '깨진 설정 파일의 사본을 만들지 못해서 이번 실행 동안 저장하지 않아.';
      message = '설정 파일이 깨졌는데 깨진 파일 사본을 못 만들어서 저장을 멈춰 뒀어. 설정 파일을 직접 백업해 주고 CE몽을 다시 켜줘.';
    }
    settingsNotice = { recovered, brokenFile: brokenCopy, message };
    log?.warn?.('[config]', message);
  }

  // 정책이 깨졌을 때도 사용자의 원래 설정 값은 디스크에서 지우지 않고, 런타임 조회에만 잠금을 적용한다.
  let savedPackIds = isPackList(savedData?.packs?.enabled) ? savedData.packs.enabled : [];
  let stored = policy.broken ? buildUnbroken(savedData) : build(savedData);
  let current = policy.broken ? mergeValid(stored, policy.locked) : stored;
  function save() {
    if (readOnly) return { ok: false, reason: '읽기 전용 모드' };
    if (saveBlockedReason) {
      // 저장이 막혀 있으면 이번 실행은 settings.json을 건드리지 않고, 이유를 기록에 남긴다.
      log?.warn?.('[config]', '설정을 저장하지 않았어.', saveBlockedReason);
      return { ok: false, reason: saveBlockedReason };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const text = JSON.stringify(stored, null, 2);
    fs.writeFileSync(`${file}.tmp`, text, 'utf8');
    fs.renameSync(`${file}.tmp`, file);
    // 정상 저장이 끝난 직후 .bak도 원자적으로 갱신해 다음 손상에 대비한다.
    try {
      fs.writeFileSync(`${file}.bak.tmp`, text, 'utf8');
      fs.renameSync(`${file}.bak.tmp`, `${file}.bak`);
    } catch { /* .bak 실패로 본 설정 저장이 깨지면 안 된다 */ }
    return { ok: true };
  }
  if (settingsNotice && !readOnly) save();
  if (!stored.user.id && !readOnly) {
    // 실명이나 PC 계정 대신 임의 번호를 쓴다. 저장이 막혀 있으면 이번 실행만 쓰고 디스크에 남기지 않는다.
    stored.user.id = `u${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    current = policy.broken ? mergeValid(stored, policy.locked) : stored;
    save();
  } else if (!readOnly && !saveBlockedReason && loaded.kind === 'ok' && !fs.existsSync(`${file}.bak`)) {
    // 기존 설정 파일만 있고 아직 .bak이 없을 때 첫 정상 백업을 만들어 둔다.
    try {
      fs.writeFileSync(`${file}.bak.tmp`, JSON.stringify(stored, null, 2), 'utf8');
      fs.renameSync(`${file}.bak.tmp`, `${file}.bak`);
    } catch { /* 무시 */ }
  }

  return {
    get: () => current,
    packReferences: () => [...new Set([policy.defaults.packs?.enabled, policy.locked.packs?.enabled,
      stored.packs.enabled, savedPackIds].filter(isPackList).flat())],
    set(patch) {
      const id = stored.user.id;
      if (!policy.locked.packs?.enabled && isPackList(patch?.packs?.enabled)) savedPackIds = patch.packs.enabled;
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
      saveBlocked: saveBlockedReason,
      policyBroken: policy.broken,
      policyErrors: policy.errors,
      policyWarnings: policy.warnings,
      policyLoaded: policy.loaded
    })
  };
}
module.exports = { createConfig, mergeValid, DEFAULTS, ENUMS, RANGES, TIMES, KNOWN_POLICY_KEYS, scanPolicyValues, cleanConfigArtifacts };
