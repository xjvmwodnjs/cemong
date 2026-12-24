'use strict';
// API 문서와 켜 둔 연결에서 도구와 자동 수집을 만들어 내는지 본다. 문서는 지어낸 것이다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { readApi, chooseTools, testPath } = require('../scripts/align/openapi');
const { recipeFor } = require('../scripts/align/recipes');
const { normalize } = require('../app/main/integrations/schema');
const { fitSync } = require('../app/main/integrations/fit');
const { readRule } = require('../app/main/sync/rules');
const { look } = require('../app/main/integrations/tryOut');

const doc = (name) => readApi(fs.readFileSync(path.join(__dirname, 'fixtures', 'align', name), 'utf8'));
const check = (tools, more = {}) => normalize({ id: 'x', baseUrl: 'https://a.example/v1', auth: { type: 'none' }, tools, ...more }, 'api', 'team', '시험', false);

test('Swagger 2.0 문서에서 읽기만 자동으로 고르고, 로그인과 헤더를 알아본다', () => {
  const api = doc('swagger2-mail.json');
  const got = chooseTools(api, { kind: 'mail' });
  assert.deepEqual(got.tools.map((t) => [t.name, t.risk]), [['getMessageList', 'read'], ['getMessage', 'read']]);
  assert.deepEqual(api.login, { login: '키', header: 'X-Api-Key' });
  assert.deepEqual(got.ask, ['X-System-Id']);
  assert.equal(testPath(api), '/health');
  assert.equal(api.base(''), 'https://mail-api.example/mail/v2');
  assert.equal(api.base('https://real.example'), 'https://real.example/mail/v2', '주소만 적으면 문서의 길을 붙인다');
  assert.equal(api.base('https://real.example/gw/mail'), 'https://real.example/gw/mail');
  check(got.tools);
  const more = chooseTools(api, { wanted: ['sendMessage', 'GETMESSAGE', '없는것'], kind: 'mail' });
  assert.deepEqual(more.tools.map((t) => [t.name, t.risk]), [['sendMessage', 'external'], ['getMessage', 'read']]);
  assert.deepEqual(more.missing, ['없는것']);
  assert.match(api.items.find((x) => x.tool.name === 'upload').no, /파일/);
});

test('OpenAPI 3 문서의 참조, 겹친 모양, 점이 든 이름을 풀어 앱이 받는 도구로 만든다', () => {
  const api = doc('openapi3-issue.json');
  const got = chooseTools(api, { kind: 'text' });
  assert.deepEqual(got.tools.map((t) => t.name), ['listIssues', 'get_issues_issue-key'], 'GET이라도 취소하는 기능은 고르지 않는다');
  const list = got.tools[0];
  assert.deepEqual(list.query, { 'page.no': '{page_no}', updatedFrom: '{updatedFrom}', limit: '{limit}' });
  assert.equal(got.tools[1].path, '/issues/{issue-key}');
  assert.equal(api.title, '이슈 API v1');
  assert.deepEqual(api.login, { login: '회사 로그인', issuer: 'https://login.example/realms/a' });
  assert.equal(api.base('https://issue.example'), 'https://issue.example/issue/api/v1');
  assert.equal(api.base(''), '', '문서에 주소가 없으면 지어내지 않는다');
  const all = chooseTools(api, { wanted: api.items.filter((x) => !x.no).map((x) => x.tool.name) });
  const risk = Object.fromEntries(all.tools.map((t) => [t.name, t.risk]));
  assert.deepEqual([risk.searchIssues, risk.createIssue, risk.cancelIssue, risk.saveMemo], ['read', 'external', 'external', 'external']);
  const search = all.tools.find((t) => t.name === 'searchIssues');
  assert.deepEqual([search.body, search.parameters.required], [{ keyword: '{keyword}', 'page.no': '{page_no}' }, ['keyword']]);
  assert.equal(all.tools.find((t) => t.name === 'saveMemo').bodyType, 'form');
  assert.doesNotMatch(JSON.stringify(all.tools), /진짜번호/, '문서의 예시 값은 옮기지 않는다');
  check(all.tools);
});

test('문서가 아니거나 YAML이면 무엇을 해야 하는지 말한다', () => {
  assert.throws(() => readApi('openapi: 3.0.0\npaths:'), /JSON으로 바꿔 줘/);
  assert.throws(() => readApi('<html>'), /swagger\.json/);
  assert.throws(() => readApi('{"info":{}}'), /OpenAPI 문서가 아니에요/);
  assert.equal(readApi('{"swagger":"2.0","paths":{"/a":{"get":{"parameters":[{"$ref":"#/none"}]}}}}').items.length, 1, '없는 것을 가리켜도 멈추지 않는다');
});

test('본보기 연결은 모두 앱의 규격에 맞고, 바꾸는 기능은 읽기로 적지 않는다', () => {
  for (const [way, kind] of [['Microsoft Graph', 'mail'], ['Microsoft Graph', 'event'], ['Confluence', ''], ['Jira', 'text']]) {
    const r = recipeFor(way, kind);
    const e = check([...r.tools, ...(r.extra || [])], { ...(r.test ? { test: r.test } : {}), ...(r.headers ? { headers: r.headers } : {}) });
    assert.equal(e.tools.filter((t) => t.method !== 'GET').every((t) => t.risk === 'external'), true, way);
    if (r.sync) readRule({ id: 'x', kind: kind || 'text', ...r.sync, from: `api_x_${r.sync.from}`, ...(r.sync.detail ? { detail: { ...r.sync.detail, from: 'api_x_read' } } : {}) });
  }
  assert.equal(recipeFor('Microsoft Graph', 'text'), null);
});

// 앱 안의 연결을 흉내 낸다. 도구 이름마다 무엇을 돌려줄지 적는다.
function fake(tools, answers) {
  const calls = [];
  return {
    calls, tools: () => tools.map((t) => ({ risk: 'read', source: 'mail:f1', description: '', ...t })),
    async readRaw(name, args) { calls.push([name, args]); const a = answers[name]; return a === undefined ? { ok: false, error: `'${name}'에 맞는 연결이 없어.` } : a.error ? { ok: false, error: a.error } : { ok: true, value: a }; }
  };
}
const p = (props, required = []) => ({ type: 'object', properties: props, required });

test('켜 둔 연결을 불러 보고 칸을 맞추되, 받은 내용은 밖으로 내보내지 않는다', async () => {
  const integrations = fake([
    { name: 'api_mail_list', parameters: p({ from: { type: 'string', description: 'yyyyMMdd' }, page: { type: 'integer' } }, ['from']) },
    { name: 'api_mail_get', parameters: p({ mailNo: { type: 'string' } }, ['mailNo']) },
    { name: 'api_mail_folders', parameters: p({}) },
    { name: 'mcp_other_list', source: 'other:f2', parameters: p({}) }
  ], { api_mail_list: { data: { rows: [{ mailNo: 'M-비밀번호1', mailTitle: '아주 비밀', regDt: '20261224093000', sendNm: '홍길동' }] } }, api_mail_get: { mail: { mailContents: '본문 비밀' } }, api_mail_folders: { ok: true } });
  const spec = Buffer.from(JSON.stringify({ name: 'fit:mail', args: { kind: 'mail', label: '사내 메일' } })).toString('base64url');
  const out = await look({ integrations, spec });
  assert.equal(out.ok, true, out.lines.join('\n'));
  assert.doesNotMatch(out.lines.join('\n'), /비밀|홍길동/);
  const rule = JSON.parse(out.lines.at(-1).slice(5));
  assert.deepEqual(rule, { id: 'mail', label: '사내 메일', kind: 'mail', from: 'api_mail_list', args: { from: '{sinceYmd}' }, items: 'data.rows', map: { id: 'mailNo', title: 'mailTitle', from: 'sendNm', at: 'regDt' }, detail: { from: 'api_mail_get', args: { mailNo: '{id}' }, map: { text: 'mail.mailContents' } }, page: { arg: 'page', start: 1, step: 1 } });
  readRule(rule);
  assert.match(integrations.calls[0][1].from, /^\d{8}$/);
  assert.deepEqual(integrations.calls[1], ['api_mail_get', { mailNo: 'M-비밀번호1' }]);
});

test('첫 도구가 안 되면 다음 것을 해 보고, 끝내 못 맞추면 까닭을 말한다', async () => {
  const second = fake([{ name: 'api_mail_list_old', parameters: p({}) }, { name: 'api_mail_inbox', parameters: p({}) }], { api_mail_list_old: { error: '서버에 문제가 생겼어.' }, api_mail_inbox: [{ id: 1, subject: '가', body: '나' }] });
  assert.equal((await fitSync({ integrations: second, id: 'mail', kind: 'mail' })).rule.from, 'api_mail_inbox');
  const none = fake([{ name: 'api_mail_list', parameters: p({}) }], { api_mail_list: { rows: [] } });
  const bad = await fitSync({ integrations: none, id: 'mail', kind: 'mail' });
  assert.equal(bad.ok, false);
  assert.match(bad.lines.join('\n'), /목록이 비었거나/);
  const off = { tools: () => [], readRaw: async (name) => ({ ok: false, error: name.startsWith('mcp') ? "설정 → 사내 연결에서 '사내 메일'을(를) 먼저 켜 줘." : `'${name}'에 맞는 연결이 없어.` }) };
  assert.match((await fitSync({ integrations: off, id: 'mail', kind: 'mail' })).lines[0], /먼저 켜 줘/);
});
