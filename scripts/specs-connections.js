'use strict';

const { find, revisions } = require('./specs-source');
const file = 'app/main/integrations/schema.js';
const rx = (name) => find(file, new RegExp('const ' + name + ' = /(.+)/[a-z]*;'));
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
    redirectHost: { enum: ['127.0.0.1', 'localhost'] }
  };
  const oauthAssume = {
    allOf: [
      { if: { required: ['pkce'] }, then: { required: ['authServer'] } },
      { if: { required: ['resource'] }, then: { required: ['authServer'] } }
    ]
  };
  const basicAuth = object({ type: { enum: authTypes.filter((t) => !['header', 'oauth', 'windows'].includes(t)) }, header: true }, ['type'], { additionalProperties: false });
  const headerAuth = object({ type: { const: 'header' }, header: usableHeader('forbiddenAuthHeader') }, ['type', 'header'], { additionalProperties: false });
  const windowsAuth = object({ type: { const: 'windows' } }, ['type'], { additionalProperties: false });
  const mcpOauth = object(oauthProps, ['type'], { additionalProperties: false, ...oauthAssume });
  const apiOauth = object({ ...oauthProps, scopes: { ...oauthProps.scopes, minItems: 1 } }, ['type', 'authServer', 'clientId', 'scopes'], { additionalProperties: false });
  const secureWhenLogin = (field) => ({
    if: { required: ['auth'], properties: { auth: { properties: { type: { enum: ['oauth', 'windows'] } } } } },
    then: { properties: { [field]: secure } }
  });
  const commands = { ...noNul, format: 'cemong-command' };
  const toolPath = { ...text, format: 'cemong-tool-path' };
  const valuePath = { ...text, pattern: '^[\\w-]+(?:\\.[\\w-]+)*$' };
  const names = optional({ type: 'object', additionalProperties: risk });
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
    description: '사내 REST와 MCP 연결 파일의 기본 형식과 가져오기 형식을 정합니다.',
    ...object({
      schema: { const: 1, default: 1 }, api: optional(array(ref('api'))), mcp: optional(ref('mcpList'))
    }, [], {
      if: { not: { required: ['mcp'], properties: { mcp: { not: { type: 'null' } } } } },
      then: { properties: { mcpServers: optional(ref('mcpList')) } }
    }),
    $defs: {
      headers: map(transportHeader, { ...text, pattern: '^[^\\r\\n\\u0000]*$' }),
      secretHeaders: array(transportHeader),
      envMap: map(envName, noNul),
      secretEnv: array(envName),
      stdioAuth: { anyOf: [object({ type: { enum: ['none'] }, header: true }, ['type'], { additionalProperties: false })] },
      mcpAuth: { anyOf: [basicAuth, headerAuth, windowsAuth, mcpOauth] },
      apiAuth: { anyOf: [basicAuth, headerAuth, windowsAuth, apiOauth] },
      mcpList: { anyOf: [array(ref('mcp')), map(id, ref('importedMcp'))] },
      mcp: mcp(false),
      importedMcp: mcp(true),
      api: object({
        id, ...common, ...http, baseUrl: address, auth: ref('apiAuth'),
        test: { ...text, format: 'cemong-test-path' }, tools: array(ref('apiTool'))
      }, ['id', 'baseUrl', 'tools'], { ...absent('env', 'secretEnv'), ...secureWhenLogin('baseUrl') }),
      apiTool: object({
        name: id, description: nonblank, risk,
        method: { ...text, pattern: ignoreCase(rx('method')), default: 'GET' },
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
          }
        ]
      }),
      parameters: object({
        required: array(text), enum: { type: 'array' }, items: ref('parameters'),
        properties: map({ not: { const: '__proto__' } }, ref('parameters'))
      })
    },
    $comment: 'x-cemong-check는 앱과 같은 검사로 이름 중복, 경로 겹침, 헤더·환경 변수와 불러온 비밀 슬롯을 확인합니다. 파일 크기는 앱이 파일을 읽을 때 적용합니다.',
    'x-cemong-check': 'connections',
    'x-cemong-fileMaxBytes': find(file, /stat\.size > ([\d *]+)\)/).split('*').map(Number).reduce((a, b) => a * b),
    'x-cemong-sources': revisions(file, 'app/main/integrations/oauthConfig.js')
  };
}

module.exports = { connectionsSchema };
