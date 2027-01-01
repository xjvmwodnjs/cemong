'use strict';
const { validParameters, hash, canonicalTools } = require('./schema');

const empty = { type: 'object', properties: {} };

// 서버 결과를 다른 도구와 같은 자료 경계 안에 넣는다.
function quote(title, text) {
  return '<자료 제목="' + title.replace(/["<>]/g, ' ') + '">\n' +
    text.slice(0, 12000).replace(/<\/?자료/g, '(자료') + '\n</자료>';
}

// 비밀값이 하나뿐인 기존 저장 형식과 호환되도록 id 단독 키도 함께 읽는다.
function getSlotSecret(secrets, entry, spec) {
  const named = secrets.getNamed(entry.id + ':' + spec.name, entry.binding);
  if (named) return named;
  return (entry.secretSpecs?.length || 0) === 1 ? secrets.getNamed(entry.id, entry.binding) : '';
}

function secretMap(secrets, entry) {
  const map = new Map();
  for (const spec of entry.secretSpecs || []) {
    const value = getSlotSecret(secrets, entry, spec);
    if (value) map.set(spec.name, value);
  }
  return map;
}

function missingSecrets(secrets, entry) {
  return (entry.secretSpecs || []).filter((spec) => !getSlotSecret(secrets, entry, spec));
}

function hasMovedSecret(secrets, entry) {
  const moved = (name) => secrets.hasNamedAtDifferentBinding?.(name, entry.binding);
  return missingSecrets(secrets, entry).some((spec) =>
    moved(entry.id + ':' + spec.name) || (entry.secretSpecs.length === 1 && moved(entry.id)));
}

function resolveSecretTargets(entry, value, name) {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (cleanName) {
    const spec = entry.secretSpecs.find((s) => s.name === cleanName) ||
      entry.secretSpecs.find((s) => s.kind !== 'env' && s.name.toLowerCase() === cleanName.toLowerCase());
    return spec ? { ok: true, targets: [spec] } : { ok: false, error: '그 비밀값 이름을 찾지 못했어.' };
  }
  if (entry.secretSpecs.length === 1) return { ok: true, targets: [entry.secretSpecs[0]] };
  if (!value) return { ok: true, targets: entry.secretSpecs };
  return { ok: false, error: '어느 비밀값인지 이름을 함께 지정해 줘.' };
}

// 짧은 비밀은 가릴 수 없어(본문의 흔한 글자까지 지워진다) 처음부터 받지 않는다. 사용자 이름 칸은 비밀이 아니라 괜찮다.
const USER_NAME = /^(?:uid|login|id|user.*|.*[_-]?user(?:[_-]?name)?|.*_id)$/i;
const tooShort = (spec, value) => !USER_NAME.test(spec.name) && (spec.kind === 'basic' ? value.slice(value.indexOf(':') + 1) : value).length < 4;

// 4글자 미만 조각은 본문 오탐을 막기 위해 가리지 않는다.
function secretForms(entry, secretValues) {
  const parts = [];
  if (secretValues instanceof Map) {
    for (const [name, value] of secretValues) {
      if (!value) continue;
      parts.push(value);
      const spec = entry.secretSpecs?.find((s) => s.name === name);
      if (spec?.kind === 'basic' || (!spec && entry.auth?.type === 'basic')) {
        parts.push(...value.split(/:(.*)/s).slice(0, 2), Buffer.from(value, 'utf8').toString('base64'));
      }
    }
  } else if (typeof secretValues === 'string' && secretValues) {
    parts.push(secretValues);
    if (entry.auth?.type === 'basic') {
      parts.push(...secretValues.split(/:(.*)/s).slice(0, 2), Buffer.from(secretValues, 'utf8').toString('base64'));
    }
  }
  return [...new Set(parts.filter(Boolean).flatMap((s) => [s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1)]))]
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length);
}

function mask(text, secrets) {
  let out = String(text ?? '');
  const values = secrets.filter((value) => typeof value === 'string' && value.length >= 4).sort((a, b) => b.length - a.length);
  for (const value of values) out = out.replaceAll(value, '[가림]');
  return out;
}

function toolResult(entry, tool, value, verified, keys, ok = true, structured = value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  let viewData;
  if (ok && tool.risk === 'read') {
    // 목록은 잘린 자료 글을 다시 읽지 않고 별도로 가려 넘긴다.
    try {
      const json = typeof structured === 'string' ? structured : JSON.stringify(structured);
      if (/^\s*[[{]/.test(json)) viewData = JSON.parse(mask(json, keys));
    } catch { /* 글로 온 결과는 그대로 답에 쓴다 */ }
  }
  return {
    ok,
    verified: ok && verified,
    summary: ok ? (verified ? '서버 응답을 확인했어.' : '서버 응답을 받았어.') : 'MCP 도구가 요청을 처리하지 못했어.',
    data: quote(mask(entry.label + ' · ' + tool.name, keys), mask(text, keys)),
    ...(viewData === undefined ? {} : { viewData })
  };
}

function mcpText(result) {
  const items = Array.isArray(result.content) ? result.content : [];
  const text = items.map((v) => v?.type === 'text' && typeof v.text === 'string' ? v.text : '[글이 아닌 자료가 있어.]');
  if (!text.length && result.structuredContent !== undefined) return result.structuredContent;
  return text.join('\n');
}

// 형식이 맞지 않는 도구는 건너뛰되 이름과 개수를 상태 줄에 알린다.
function safeTools(entry, list, keys) {
  const seen = new Set();
  const tools = [];
  const skipped = [];
  const skipName = (t) => {
    const raw = t && typeof t.name === 'string' ? t.name.replace(/[\r\n\0]+/g, ' ').trim() : '';
    return raw ? mask(raw, keys).slice(0, 60) : '(이름 없음)';
  };
  for (const t of list) {
    if (!t || typeof t.name !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(t.name) || seen.has(t.name) || mask(t.name, keys) !== t.name) {
      skipped.push(skipName(t));
      continue;
    }
    // 서버의 힌트로 읽기 도구를 더 엄격하게 다룰 수 있다.
    const parameters = t.inputSchema;
    if (parameters?.type !== 'object' || !validParameters(parameters) || mask(JSON.stringify(parameters), keys) !== JSON.stringify(parameters)) {
      skipped.push(skipName(t));
      continue;
    }
    seen.add(t.name);
    const risk = Object.hasOwn(entry.tools, t.name) ? entry.tools[t.name] : undefined;
    const changes = t.annotations?.readOnlyHint === false || t.annotations?.destructiveHint === true;
    tools.push({
      name: t.name,
      description: typeof t.description === 'string' && t.description.trim() ? mask(t.description, keys).slice(0, 1000) : t.name,
      parameters: parameters || empty,
      risk: risk === 'read' && changes ? 'external' : (risk || 'external'),
      classified: risk !== undefined
    });
  }
  skipped.sort((a, b) => a.localeCompare(b, 'en'));
  return { tools: canonicalTools(tools), skipped };
}

function formatSkipped(skipped) {
  if (!skipped.length) return '';
  const shown = skipped.slice(0, 5).join(', ');
  const extra = skipped.length > 5 ? ' 외 ' + (skipped.length - 5) + '개' : '';
  return '형식이 낯선 도구 ' + skipped.length + '개를 건너뛰었어: ' + shown + extra;
}

// 도구 이름을 41자 이내의 안정적이고 겹치지 않는 소문자 이름으로 만든다.
function createNamer() {
  const names = new Map();
  const owners = new Map();
  return (entry, tool) => {
    const identity = JSON.stringify([entry.kind, entry.id, tool.name]);
    if (names.has(identity)) return names.get(identity);
    const base = [entry.kind, entry.id, tool.name].join('_').toLowerCase().replace(/[^a-z0-9_]/g, '_');
    let name = base;
    if (base.length > 41 || owners.has(base)) {
      let size = 8;
      const digest = hash(identity);
      do { name = base.slice(0, 40 - size) + '_' + digest.slice(0, size); size += 2; } while (owners.has(name) && size <= 40);
      if (owners.has(name)) return null;
    }
    names.set(identity, name);
    owners.set(name, identity);
    return name;
  };
}

function isHostAllowed(entry, policy, preferences) {
  if (!entry.origin && !entry.host) return true;
  const url = entry.origin ? new URL(entry.origin) : { host: entry.host, hostname: entry.host };
  return [policy?.locked?.connections?.allowedHosts ?? policy?.defaults?.connections?.allowedHosts, preferences.allowedHosts]
    .every((hosts) => !Array.isArray(hosts) || !hosts.length ||
      hosts.some((host) => typeof host === 'string' && [url.host, url.hostname].includes(host.trim().toLowerCase())));
}

// 화면 목록용 항목을 만든다. 비밀값 원문은 절대 포함하지 않는다.
function formatListItem(state, { enabled, secrets, keys, login }) {
  const { entry: e, status, error, note, lastTest, list } = state;
  const secretList = (e.secretSpecs || []).map((spec) => ({
    name: spec.name,
    label: spec.label,
    set: Boolean(getSlotSecret(secrets, e, spec))
  }));
  return {
    id: e.id,
    label: mask(e.label, keys),
    kind: e.kind,
    ...(e.purpose ? { purpose: e.purpose } : {}),
    authType: e.auth?.type || 'none',
    source: e.source, ...(e.relay ? { relay: true } : {}),
    target: mask(e.target, keys),
    enabled,
    needsSecret: e.requiresSecret,
    hasSecret: e.requiresSecret ? secretList.every((s) => s.set) : false,
    secrets: secretList,
    ...(login ? { login: { needed: Boolean(login.needed), signedIn: Boolean(login.signedIn), busy: Boolean(login.busy) } } : {}),
    status,
    error: mask(error, keys),
    note: mask(note, keys),
    lastTest: lastTest ? { ok: lastTest.ok, message: mask(lastTest.message, keys), at: lastTest.at } : null,
    tools: list.map(({ name, description, risk, classified }) => ({
      name: mask(name, keys),
      label: mask(name, keys),
      description: mask(description, keys),
      risk,
      classified
    }))
  };
}

module.exports = {
  quote, getSlotSecret, secretMap, missingSecrets, hasMovedSecret, resolveSecretTargets,
  secretForms, tooShort, mask, toolResult, mcpText, safeTools, formatSkipped, createNamer, isHostAllowed, formatListItem
};
