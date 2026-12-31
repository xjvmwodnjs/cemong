'use strict';

const { RISKS } = require('../app/main/agent/registry');
const { DEFAULT_CATEGORIES } = require('../app/main/team/schema');
const { KINDS } = require('../app/main/ledger/schema');
const { find, revisions } = require('./specs-source');
const { packId } = require('./specs-policy');

const text = { type: 'string' };
const nonblank = { ...text, pattern: '\\S' };
const length = (maxLength) => ({ ...text, maxLength });
const array = (items) => ({ type: 'array', items });
const regular = (pattern) => ({ ...text, pattern });
const record = (properties, required = Object.keys(properties), additionalProperties = false) => ({
  type: 'object', properties, required, additionalProperties
});

function issueSchema() {
  const file = 'app/main/team/schema.js';
  const id = regular(find(file, /&& \/(.+)\/\.test\(value\);/));
  const timestamp = { ...text, format: 'date-time' };
  const nullable = (s) => ({ anyOf: [s, { type: 'null' }] });
  const choices = (name) => find(file, new RegExp('const ' + name + ' = \\[(.+)\\]')).match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const textLimit = (field) => Number(find(file, new RegExp('cleanText\\(input\\.' + field + ', (\\d+)\\)')));
  const tagFormat = { ...nonblank, maxLength: Number(find(file, /cleanText\(tag, (\d+)\)/)) };
  const historyText = { ...nonblank, maxLength: Number(find(file, /text: cleanText\(text, (\d+)\)/)) };
  return {
    description: '팀 공유 폴더에 저장되는 이슈 한 건의 형식을 정합니다.',
    ...record({
      schema: { const: Number(find(file, /schema: (\d+),/)) }, id, authorId: id, authorName: text,
      customer: length(textLimit('customer')), project: length(textLimit('project')),
      category: { ...text, examples: DEFAULT_CATEGORIES, description: '팀 분류표에서 고른 이름입니다.' },
      severity: { enum: choices('SEVERITIES') }, status: { enum: choices('STATUSES') },
      title: { ...nonblank, maxLength: textLimit('title') },
      summary: { ...nonblank, maxLength: textLimit('summary') }, nextAction: length(textLimit('nextAction')),
      due: nullable({ ...text, format: 'date' }),
      tags: { ...array(tagFormat), maxItems: Number(find(file, /input\.tags\.slice\(0, (\d+)\)/)) },
      history: { ...array(record({ at: timestamp, text: historyText })), maxItems: Number(find(file, /\.slice\(-(\d+)\)\.map\(\(\{ at, text \}/)) },
      createdAt: timestamp, updatedAt: timestamp, closedAt: nullable(timestamp)
    }),
    if: { properties: { status: { const: 'closed' } } },
    then: { properties: { closedAt: timestamp } },
    else: { properties: { closedAt: { type: 'null' } } },
    'x-cemong-sources': revisions(file, 'app/main/team/store.js')
  };
}

function packSchema() {
  const registry = 'app/main/agent/registry.js';
  const tool = {
    ...record({
      name: regular(find(registry, /if \(!\/(.+?)\/\.test\(t\?\.name/)), label: text, description: nonblank,
      parameters: { type: 'object', required: ['type'], properties: { type: { const: 'object' } } },
      capability: nonblank, risk: { enum: RISKS }, view: { type: 'boolean' }, confirmAfterReading: { type: 'boolean' }, askEveryTime: { type: 'boolean' }, core: { type: 'boolean' }, brief: nonblank
    }, ['name', 'description', 'parameters', 'capability', 'risk'], true)
  };
  const id = regular(packId);
  return {
    description: '업무 묶음 pack.js가 내보내는 데이터의 형식을 정합니다.',
    ...record({
      id, label: text, description: text, version: text, prompt: text,
      terms: { type: 'object', additionalProperties: text },
      starters: array(record({ label: text, text }, ['label', 'text'], true)),
      categories: array(text), tools: array(tool),
      jobs: array(record({ id, text: nonblank, at: regular('^(?:[01]\\d|2[0-3]):[0-5]\\d$') }, ['id', 'text', 'at'], true)),
      legacyPersona: record({ desktop: text, documents: text, facts: text }, [], true)
    }, ['id'], true),
    $comment: '묶음은 폴더 이름과 ID가 같아야 하며 도구의 run과 필요한 preview 함수는 앱의 묶음 로더가 검사합니다.',
    'x-cemong-check': 'pack',
    'x-cemong-sources': revisions('app/main/packs.js', 'app/main/pack-id.js', registry)
  };
}

function evalSchema() {
  const file = 'scripts/eval-rules.js';
  const count = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const stringList = array(nonblank);
  const date = {
    anyOf: [
      { ...text, format: 'date' },
      regular('^\\{\\{(?:today|week)(?:[+-]\\d{1,3})?\\}\\}$')
    ]
  };
  const expect = {
    includesAny: stringList, includesAll: stringList, excludes: stringList, toolsCalled: stringList,
    toolsNotCalled: stringList, approvalRequested: { type: 'boolean' }, maxToolCalls: count, maxChars: count
  };
  const fileName = regular(find(file, /check\(\/(.+)\/iu\.test\(row.name\)/)
    .replace(/\\\.\((.+)\)/, (_match, ext) => '\\.(' + ext.replace(/[a-z]/g, (c) => '[' + c + c.toUpperCase() + ']') + ')'));
  return {
    description: '품질 문항 한 건의 준비 자료와 질문 및 판정 기준을 정합니다.',
    ...record({
      id: regular(find(file, /typeof c.id === 'string' && \/(.+?)\/\.test\(c.id\)/)),
      category: nonblank, ask: { ...stringList, minItems: 1 }, approve: { enum: ['deny', 'once'] }, note: text,
      setup: record({
        todos: array(record({ title: nonblank, due: date, note: text, customer: text }, ['title'])),
        memories: array(record({ text: nonblank, kind: { enum: ['fact', 'style', 'preference'] } }, ['text'])),
        issues: array(record({
          title: nonblank, summary: nonblank, customer: text, category: text,
          severity: { enum: ['high', 'mid', 'low'] }, status: { enum: ['open', 'waiting', 'closed'] },
          due: date, nextAction: text, project: text
        }, ['title', 'summary'])),
        files: array(record({
          name: { ...fileName, format: 'cemong-eval-file-name' }, text: nonblank, kind: { enum: ['mail', 'text'] }
        }, ['name', 'text'])),
        projects: array(record({ name: nonblank, customer: text, goal: text, due: date }, ['name'])),
        records: array(record({
          project: nonblank, kind: { enum: Object.keys(KINDS) }, title: nonblank, text, due: date, status: { enum: ['open', 'done'] }
        }, ['project', 'kind', 'title']))
      }, ['todos', 'memories', 'issues', 'files']),
      expect: {
        ...record(expect, []), anyOf: Object.entries(expect).map(([key, s]) => ({
          required: [key], ...(s.type === 'array' ? { properties: { [key]: { minItems: 1 } } } : {})
        }))
      }
    }),
    'x-cemong-check': 'eval-case',
    'x-cemong-sources': revisions(file)
  };
}

module.exports = { issueSchema, packSchema, evalSchema };
