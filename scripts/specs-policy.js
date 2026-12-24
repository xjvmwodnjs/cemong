'use strict';

const { DEFAULTS, ENUMS, RANGES, TIMES, KNOWN_POLICY_KEYS } = require('../app/main/config');
const descriptions = require('./specs-text');
const { find, revisions } = require('./specs-source');

function description(key) {
  if (!descriptions[key]) throw new Error(key + '의 한국어 설명을 scripts/specs-text.js에 적어 줘.');
  return descriptions[key];
}

const packId = find('app/main/pack-id.js', /&& \/(.+)\/\.test\(value\)/);

function policySchema() {
  const timePattern = find('app/main/config.js', /!\/(\^\(\[01\].+?)\/\.test\(val\)/);
  const seen = new Set();
  function field(value, name) {
    seen.add(name);
    const info = { description: description(name), default: value };
    if (Array.isArray(value)) {
      const items = { type: 'string', ...(name === 'packs.enabled' ? { pattern: packId } : {}) };
      return { ...info, type: 'array', items };
    }
    if (value === null) return { ...info, type: ['number', 'null'] };
    if (typeof value === 'object') {
      return { ...info, type: 'object', properties: fields(value, name + '.') };
    }
    if (ENUMS[name]) return { ...info, type: 'string', enum: ENUMS[name] };
    if (TIMES.has(name)) return { ...info, type: 'string', pattern: timePattern };
    // 범위 밖 숫자도 파일은 읽으며, 적용할 때 가장 가까운 경곗값으로 맞춘다.
    if (RANGES[name]) return { ...info, type: 'number', 'x-cemong-appliedRange': { minimum: RANGES[name][0], maximum: RANGES[name][1] } };
    return { ...info, type: typeof value };
  }
  function fields(values, prefix = '') {
    return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, field(value, prefix + key)]));
  }
  const properties = fields(DEFAULTS);
  for (const name of [...Object.keys(ENUMS), ...Object.keys(RANGES), ...TIMES]) {
    if (!seen.has(name)) throw new Error(name + '이 DEFAULTS에 없어. 정책의 범위와 선택값을 확인해 줘.');
  }
  const top = {
    defaults: { description: description('defaults'), default: {}, $ref: '#/$defs/settings' },
    locked: { description: description('locked'), default: {}, $ref: '#/$defs/settings' },
    redactPatterns: {
      description: description('redactPatterns'), default: [], type: 'array',
      items: {
        type: 'object', required: ['type', 'pattern'],
        properties: {
          type: { description: description('redactPatterns.type'), type: 'string', pattern: '\\S' },
          pattern: { description: description('redactPatterns.pattern'), type: 'string', minLength: 1, format: 'regex' },
          everywhere: { description: description('redactPatterns.everywhere'), type: 'boolean', default: false }
        }
      }
    }
  };
  if (Object.keys(top).some((key) => !KNOWN_POLICY_KEYS.has(key)) || Object.keys(top).length !== KNOWN_POLICY_KEYS.size) {
    throw new Error('정책 최상위 항목이 바뀌었어. scripts/specs-policy.js와 설명 표를 고쳐 줘.');
  }
  return {
    description: '팀 정책에서 넣을 수 있는 설정과 적용되는 기본값을 정합니다.',
    type: 'object', properties: top,
    $defs: { settings: { type: 'object', properties } },
    'x-cemong-check': 'policy',
    'x-cemong-sources': revisions('app/main/config.js', 'app/main/pack-id.js')
  };
}

module.exports = { policySchema, packId };
