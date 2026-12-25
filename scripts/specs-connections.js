'use strict';

const { find, revisions } = require('./specs-source');
const file = 'app/main/integrations/schema.js';
const dbFile = 'app/main/integrations/db.js';
const sqlFile = 'app/main/integrations/dbSql.js';
const toolFile = 'app/main/integrations/apiTools.js';
const rx = (name, from = file) => find(from, new RegExp('const ' + name + ' = /(.+)/[a-z]*;'));
const { TOKEN_SENDS, TOKEN_TTL } = require('../app/main/integrations/tokenConfig');
const { LLM_OURS, LLM_PER_MINUTE, IMAGE_STYLES } = require('../app/main/integrations/llmConfig');
const IMAGE = ['imageModel', 'imageStyle', 'imagePath', 'imageBody', 'imageAnswer'];
const risk = { enum: find(file, /const risks = \[(.+)\];/).match(/'[^']+'/g).map((s) => s.slice(1, -1)) };
const text = { type: 'string' };
const nonblank = { ...text, pattern: '\\S' };
const id = { ...text, pattern: rx('identifier') };
const noNul = { ...text, pattern: '^[^\\u0000]*$' };
const object = (properties, required = [], extra = {}) => ({
  type: 'object', properties, ...(required.length ? { required } : {}), ...extra
});
const ref = (name) => ({ $ref: '#/$defs/' + name });
const array = (items) => ({ type: 'array', items });
const map = (propertyNames, additionalProperties) => ({ type: 'object', propertyNames, additionalProperties });
const absent = (...keys) => ({ not: { anyOf: keys.map((key) => ({ required: [key] })) } });
const optional = (schema) => ({ anyOf: [schema, { type: 'null' }] });
const address = { ...text, format: 'cemong-http-address' };
const secure = { ...text, format: 'cemong-https-or-loopback' };
const ignoreCase = (pattern) => pattern.replace(/[A-Z]/gi, (c) => '[' + c.toUpperCase() + c.toLowerCase() + ']');
const connKey = { ...text, pattern: find(dbFile, /const CONN_KEY = \/(.+?)\/u;/) };

// 자동 가져오기 목록. 칸 이름과 범위는 앱이 쓰는 표를 그대로 가져온다. 종류마다 다른 칸은 앱의 검사가 이름까지 알려 준다.
function syncDefs() {
  const { KINDS, FIELDS, PATH, TOOL, LIMITS } = require('../app/main/sync/rules');
  const whole = (name) => ({ type: 'integer', minimum: LIMITS[name][1], maximum: LIMITS[name][2], default: LIMITS[name][0] });
  const reads = { from: ref('syncTool'), args: ref('syncArgs'), map: ref('syncMap') };
  return {
    syncPlace: { ...text, pattern: PATH.source }, syncTool: { ...text, pattern: TOOL.source },
    syncArgs: { type: 'object', additionalProperties: { anyOf: ['string', 'number', 'boolean'].map((type) => ({ type })) } },
    syncMap: map({ enum: ['id', ...new Set(Object.values(FIELDS).flat())] }, ref('syncPlace')),
    sync: object({
      id: { ...text, pattern: '^[a-z0-9][a-z0-9-]{0,40}$' }, label: text, kind: { enum: Object.keys(KINDS) }, ...reads, items: ref('syncPlace'),
      detail: object(reads, ['from', 'map'], { additionalProperties: false }), everyMin: whole('everyMin'), limit: whole('limit'), firstDays: whole('firstDays'),
      page: object({ arg: { ...text, pattern: '^\\w{1,60}$' }, next: ref('syncPlace'), start: { type: 'integer', minimum: 0, default: 1 }, step: { type: 'integer', minimum: 1, default: 1 } }, ['arg'], { additionalProperties: false })
    }, ['id', 'kind', 'from', 'map'], { additionalProperties: false, 'x-cemong-fields': FIELDS })
  };
}

function connectionsSchema() {
  const [minimum, maximum] = find(file, /(raw\.timeoutSec >= \d+ && raw\.timeoutSec <= \d+)/).match(/\d+/g).map(Number);
  const common = { label: nonblank, timeoutSec: { type: 'number', minimum, maximum } };
  const header = { ...text, pattern: rx('headerName') };
  const usableHeader = (rule) => ({ ...header, not: { pattern: ignoreCase(rx(rule)) } });
  const http = { headers: ref('headers'), secretHeaders: ref('secretHeaders') };
  const env = { env: optional(ref('envMap')), secretEnv: ref('secretEnv') };
  const authTypes = find(file, /check\(object\(v\) && \[(.+?)\]\.includes\(v.type\)/).match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const oauthProps = {
    type: { const: 'oauth' }, clientId: { ...text, pattern: '^[\\x21-\\x7e]{1,200}$' },
    scopes: { ...array({ ...text, pattern: '^[\\x21\\x23-\\x5b\\x5d-\\x7e]{1,200}$' }), maxItems: 30 },
    authServer: secure, pkce: { const: 'assume' }, resource: { const: false },
    redirectHost: { enum: ['127.0.0.1', 'localhost'] }, redirectPort: { type: 'integer', minimum: 1024, maximum: 65535 }
  };
  const oauthAssume = {
    allOf: [
      { if: { required: ['pkce'] }, then: { required: ['authServer'] } },
      { if: { required: ['resource'] }, then: { required: ['authServer'] } }
    ]
  };
  const basicAuth = object({ type: { enum: authTypes.filter((t) => !['header', 'oauth', 'windows', 'token', 'web'].includes(t)) }, header: true }, ['type'], { additionalProperties: false });
  const headerAuth = object({ type: { const: 'header' }, header: usableHeader('forbiddenAuthHeader') }, ['type', 'header'], { additionalProperties: false });
  const windowsAuth = object({ type: { const: 'windows' } }, ['type'], { additionalProperties: false });
  // 비밀값이 본문에 그대로 적혔는지 같은 것은 앱의 검사가 이름까지 알려 준다.
  const dotted = { ...text, pattern: '^[\\w-]+(?:\\.[\\w-]+)*$' };
  const tokenAuth = object({
    type: { const: 'token' }, tokenUrl: secure, send: { enum: TOKEN_SENDS, default: 'form' }, clientId: oauthProps.clientId, scope: { ...text, pattern: '^[\\x20-\\x7e]{1,1000}$' },
    body: { type: 'object', minProperties: 1, additionalProperties: { anyOf: ['string', 'number', 'boolean'].map((type) => ({ type })) } },
    pick: { ...dotted, default: 'access_token' }, expiresPick: { ...dotted, default: 'expires_in' }, ttlSec: { type: 'integer', minimum: TOKEN_TTL[0], maximum: TOKEN_TTL[1] },
    header: { ...usableHeader('forbiddenAuthHeader'), default: 'Authorization' }, prefix: { ...text, pattern: '^[\\x20-\\x7e]{0,40}$', default: 'Bearer ' }
  }, ['type', 'tokenUrl'], { additionalProperties: false });
  const webAuth = object({ type: { const: 'web' }, start: { ...text, format: 'cemong-test-path', default: '/' }, loginServers: { ...array(secure), maxItems: 8 } }, ['type'], { additionalProperties: false });
  const mcpOauth = object(oauthProps, ['type'], { additionalProperties: false, ...oauthAssume });
  const apiOauth = object({ ...oauthProps, scopes: { ...oauthProps.scopes, minItems: 1 } }, ['type', 'authServer', 'clientId', 'scopes'], { additionalProperties: false });
  const secureWhenLogin = (field) => ({
    if: { required: ['auth'], properties: { auth: { properties: { type: { enum: find(file, /const SECURE_LOGINS = \[(.+?)\]/).match(/'[^']+'/g).map((s) => s.slice(1, -1)) } } } } },
    then: { properties: { [field]: secure } }
  });
  const commands = { ...noNul, format: 'cemong-command' };
  const toolPath = { ...text, format: 'cemong-tool-path' };
  const valuePath = { ...text, pattern: '^[\\w-]+(?:\\.[\\w-]+)*$' };
  const names = optional({ type: 'object', additionalProperties: risk });
  // db 조회문의 상세 검사(SELECT 한 문장, :이름 일치)는 코드가 하므로 규격은 모양만 정한다.
  const dbQuery = object({
    name: id, description: nonblank, sql: nonblank,
    parameters: { $ref: '#/$defs/parameters', properties: { type: { const: 'object' } }, required: ['type'] },
    limit: { type: 'integer', minimum: 1, maximum: Number(find(sqlFile, /const .*ROW_LIMIT_MAX = (\d+)/)) }
  }, ['name', 'description', 'sql']);
  const db = object({
    id, ...common, type: { enum: ['sqlite', 'odbc'] },
    file: { ...noNul, pattern: '^(?:%[^%]+%|[a-zA-Z]:[\\\\/])' },
    connection: { ...noNul, not: { pattern: '(?:^|;)[ \\t]*' + ignoreCase('(?:uid|pwd|password|userid|user_id|authentication|auth|token|secret|api[-_]?key)') + '[ \\t]*=' } },
    secretConnection: array(connKey), queries: array(ref('dbQuery'))
  }, ['id', 'type'], {
    ...absent('auth', 'headers', 'secretHeaders', 'secretEnv', 'env', 'tools'),
    allOf: [
      { if: { required: ['type'], properties: { type: { const: 'sqlite' } } },
        then: { required: ['file'], ...absent('connection', 'secretConnection') } },
      { if: { required: ['type'], properties: { type: { const: 'odbc' } } },
        then: { required: ['connection'], ...absent('file') } }
    ]
  });
  const mcp = (imported) => {
    const withId = imported ? common : { id, ...common };
    const required = imported ? [] : ['id'];
    return { oneOf: [
      object({ ...withId, ...http, url: address, auth: ref('mcpAuth'), tools: names }, [...required, 'url'], {
        ...absent('command', 'env', 'environment', 'secretEnv'),
        ...secureWhenLogin('url')
      }),
      object({
        ...withId, ...env, auth: ref('stdioAuth'), tools: names, args: array(noNul),
        command: imported ? { anyOf: [commands, { ...array(noNul), minItems: 1, prefixItems: [commands] }] } : commands
      }, [...required, 'command'], absent('url', 'headers', 'secretHeaders'))
    ] };
  };
  const transportHeader = usableHeader('forbiddenTransportHeader');
  const envName = { ...text, pattern: rx('envName'), not: { pattern: ignoreCase(rx('forbiddenEnv')) } };
  return {
    description: '사내 REST, MCP, 읽기 전용 데이터베이스 연결 파일의 기본 형식과 가져오기 형식을 정합니다.',
    ...object({
      schema: { const: 1, default: 1 }, api: optional(array(ref('api'))), db: optional(array(ref('db'))), mcp: optional(ref('mcpList')), sync: array(ref('sync'))
    }, [], {
      if: { not: { required: ['mcp'], properties: { mcp: { not: { type: 'null' } } } } },
      then: { properties: { mcpServers: optional(ref('mcpList')) } }
    }),
    $defs: {
      ...syncDefs(),
      headers: map(transportHeader, { ...text, pattern: '^[^\\r\\n\\u0000]*$' }),
      secretHeaders: array(transportHeader),
      envMap: map(envName, noNul),
      secretEnv: array(envName),
      stdioAuth: { anyOf: [object({ type: { enum: ['none'] }, header: true }, ['type'], { additionalProperties: false })] },
      mcpAuth: { anyOf: [basicAuth, headerAuth, windowsAuth, tokenAuth, mcpOauth] },
      apiAuth: { anyOf: [basicAuth, headerAuth, windowsAuth, tokenAuth, webAuth, apiOauth] },
      mcpList: { anyOf: [array(ref('mcp')), map(id, ref('importedMcp'))] },
      mcp: mcp(false),
      importedMcp: mcp(true),
      api: object({
        id, ...common, for: { enum: find(file, /const PURPOSES = \[(.+?)\]/).match(/'[^']+'/g).map((s) => s.slice(1, -1)) }, ...http, baseUrl: address, auth: ref('apiAuth'),
        test: { ...text, format: 'cemong-test-path' }, tools: array(ref('apiTool')),
        model: { ...text, pattern: '^\\S.{0,199}$' }, chatPath: { ...text, format: 'cemong-test-path', default: '/chat/completions' },
        perMinute: { type: 'integer', minimum: LLM_PER_MINUTE[0], maximum: LLM_PER_MINUTE[1] },
        body: { type: 'object', propertyNames: { not: { enum: LLM_OURS } } },
        imageModel: { ...text, pattern: '^\\S.{0,199}$' }, imagePath: { ...text, format: 'cemong-test-path' }, imageStyle: { enum: IMAGE_STYLES, default: 'auto' },
        imageBody: { type: 'object' }, imageAnswer: { ...text, pattern: '^[\\w-]+(?:\\.[\\w-]+){0,9}$' }
      }, ['id', 'baseUrl'], {
        ...absent('env', 'secretEnv'), ...secureWhenLogin('baseUrl'),
        allOf: [
          { if: { required: ['for'], properties: { for: { enum: ['llm', 'vision'] } } }, then: { required: ['model'], properties: { tools: { maxItems: 0 } } }, else: { required: ['tools'], ...absent('model', 'chatPath', 'perMinute', 'body', ...IMAGE) } },
          { if: { required: ['for'], properties: { for: { const: 'vision' } } }, then: absent('imageModel', 'imagePath') },
          { if: { not: { required: ['imageModel'] }, required: ['for'], properties: { for: { const: 'llm' } } }, then: absent(...IMAGE.slice(1)) },
          { if: { required: ['auth'], properties: { auth: { properties: { type: { const: 'web' } } } } }, then: { required: ['test'], properties: { auth: true, for: { not: { enum: ['llm', 'vision'] } } } } }
        ]
      }),
      db,
      apiTool: object({
        name: id, description: nonblank, risk,
        method: { ...text, pattern: ignoreCase(rx('method', toolFile)), default: 'GET' },
        bodyType: { enum: find(toolFile, /const BODY_TYPES = \[(.+)\];/).match(/'[^']+'/g).map((s) => s.slice(1, -1)), default: 'json' },
        path: toolPath, query: { type: 'object' }, body: true, pick: valuePath, confirm: valuePath,
        parameters: { $ref: '#/$defs/parameters', properties: { type: { const: 'object' } }, required: ['type'] }
      }, ['name', 'description', 'path'], {
        ...absent('headers'),
        allOf: [
          {
            if: { properties: { method: { pattern: ignoreCase('^(GET|HEAD)$') } } },
            then: absent('body')
          },
          {
            if: { required: ['risk'], properties: { risk: { const: 'read' } } },
            then: { properties: { method: { pattern: ignoreCase('^(GET|HEAD|POST)$') } } }
          },
          {
            if: { required: ['bodyType'], properties: { bodyType: { const: 'form' } } },
            then: { required: ['body'], properties: { body: { type: 'object', additionalProperties: { not: { type: ['object', 'array'] } } } } }
          }
        ]
      }),
      parameters: object({
        required: array(text), enum: { type: 'array' }, items: ref('parameters'),
        properties: map({ not: { const: '__proto__' } }, ref('parameters'))
      }),
      dbQuery
    },
    $comment: 'x-cemong-check는 앱과 같은 검사로 이름 중복, 경로 겹침, 헤더·환경 변수와 불러온 비밀 슬롯을 확인합니다. db 항목의 실제 파일·조회문 검사도 앱이 파일을 읽을 때 적용합니다. 파일 크기는 앱이 파일을 읽을 때 적용합니다.',
    'x-cemong-check': 'connections',
    'x-cemong-fileMaxBytes': find(file, /stat\.size > ([\d *]+)\)/).split('*').map(Number).reduce((a, b) => a * b),
    'x-cemong-sources': revisions(file, toolFile, dbFile, sqlFile, 'app/main/integrations/oauthConfig.js', 'app/main/integrations/tokenConfig.js', 'app/main/integrations/webConfig.js', 'app/main/integrations/llmConfig.js', 'app/main/sync/rules.js')
  };
}

module.exports = { connectionsSchema };
