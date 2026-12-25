'use strict';
// 팀장이 채우는 두 파일(policy.json, connections.json)이 규격에 맞고, 예시 값이 남아 있지 않은지 본다.
const fs = require('node:fs');
const path = require('node:path');
const { createConfig } = require('../../app/main/config');
const { loadConnections } = require('../../app/main/integrations/schema');
const { isHostAllowed } = require('../../app/main/integrations/format');
const { validate } = require('../specs-validate');
const { ok, warn, fail, skip, some } = require('./checks');

const root = path.resolve(__dirname, '..', '..');
const schema = (name) => JSON.parse(fs.readFileSync(path.join(root, 'specs', name), 'utf8'));
const SAMPLE = /example\.internal|허용할-제공자|모델-이름|PJT-\[A-Z0-9\]/;

// 예시 파일에서 그대로 온 값이 어느 칸에 남았는지 찾는다.
function leftovers(value, at = '') {
  if (typeof value === 'string') return SAMPLE.test(value) ? [at] : [];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => leftovers(v, Array.isArray(value) ? `${at}[${Number(k) + 1}]` : at ? `${at}.${k}` : k));
}

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { missing: true } : { error: `읽지 못함(${e.code})` }; }
  try { return { data: JSON.parse(text.replace(/^\uFEFF/, '')) }; } catch (e) { return { error: `JSON 문법 오류: ${e.message.slice(0, 120)}` }; }
}

// 앱과 같은 순서(기본값 → 팀 기본값 → 내 설정 → 팀 잠금)로 합친 설정을 쓴다. 파일은 고치지 않는다.
function loadLanding({ dir, dataDir }) {
  const policyFile = path.join(dir, 'policy.json');
  const config = createConfig({ file: path.join(dataDir, 'settings.json'), policyFiles: [policyFile], readOnly: true });
  const links = loadConnections([path.join(dir, 'connections.json')], path.join(dataDir, 'connections.json'));
  return { policyFile, connectionsFile: path.join(dir, 'connections.json'), config, links };
}

async function filesGate({ check, landing }) {
  const { config, policyFile, connectionsFile, links } = landing;
  const cfg = config.get();
  await check('policy_file', '팀 설정(policy.json)', () => {
    const read = readJson(policyFile);
    if (read.missing) return warn('아직 없음', 'align.cmd로 맞춤표를 채우고 align.cmd apply를 하면 만들어져요. 이 PC에서 이미 잘 쓰고 있다면 landing.cmd --export-policy가 만들어 줘요.');
    if (read.error) return fail(read.error, '이 상태로 나눠주면 AI가 꺼진 채 켜져요. 따옴표와 쉼표를 확인해요.');
    const errors = [...validate(schema('policy.schema.json'), read.data), ...(config.policy().errors || []).map((e) => e.reason)];
    if (errors.length) return fail(some([...new Set(errors)], 3), '값의 형식은 specs/policy.schema.json에 있어요. 고칠 때까지 앱이 AI를 꺼 둬요.');
    const left = leftovers(read.data);
    if (left.length) return fail(`예시 값이 그대로 남은 칸: ${some(left, 4)}`, '사내 값으로 바꾸거나 쓰지 않는 칸은 지워요.');
    const extra = config.policy().warnings || [];
    return extra.length ? warn(extra[0].reason, '이름을 잘못 쓰면 잠금이 걸리지 않아요. specs/policy.schema.json의 이름과 맞춰요.') : ok('규격에 맞음');
  });
  await check('policy_ai', '회사가 허용한 AI 잠금', () => {
    if (cfg.engine.kind !== 'opencode') return ok('사내 LLM API로 대화');
    const locked = config.policy().locked?.opencode?.allowedProviders;
    if (!cfg.opencode.allowedProviders.length) return warn('허용한 제공자가 비어 있음', 'policy.json의 locked.opencode.allowedProviders에 사내 AI 제공자 ID를 적어요. 비어 있으면 아무 AI도 쓰지 않아요.');
    return Array.isArray(locked) ? ok(`${some(locked)}만 사용`) : warn('팀원이 바꿀 수 있음', 'defaults가 아니라 locked에 적어야 외부 AI를 실수로 고르지 못해요.');
  });
  await check('connections_file', '사내 연결(connections.json)', () => {
    const read = readJson(connectionsFile);
    if (read.missing && !links.entries.size) return skip('아직 없음. 사내 API·MCP를 붙일 때 만들어요(docs/INTEGRATIONS.md)');
    if (read.error) return fail(read.error, '따옴표와 쉼표를 확인해요.');
    const errors = [...(read.data ? validate(schema('connections.schema.json'), read.data) : []), ...links.errors.filter((e) => !links.secretNotices.has(e))];
    if (errors.length) return fail(some([...new Set(errors)], 3), '형식은 specs/connections.schema.json, 예시는 connections.example.json에 있어요.');
    const left = leftovers(read.data);
    if (left.length) return fail(`예시 값이 그대로 남은 칸: ${some(left, 4)}`, '쓰지 않는 예시 연결은 통째로 지워요.');
    const blocked = [...links.entries.values()].filter((e) => !isHostAllowed(e, config.policy(), cfg.connections));
    if (blocked.length) return fail(`허용 주소에 없는 연결: ${some(blocked.map((e) => e.id))}`, 'policy.json의 connections.allowedHosts에 그 주소의 호스트를 더해요.');
    const open = [...links.entries.values()].some((e) => e.origin) && !(config.policy().locked?.connections?.allowedHosts || []).length;
    const text = `연결 ${links.entries.size}개, 규격에 맞음`;
    return open ? warn(`${text} · 허용 주소를 잠그지 않음`, 'policy.json의 locked.connections.allowedHosts에 쓸 호스트만 적으면 개인이 다른 주소를 못 붙여요.') : ok(text);
  });
}

// ===== 지금 이 PC의 설정을 팀용 policy.json으로 내보내기 =====
// 개인 것(이름, 말투, 캐릭터, 내 폴더, 단축키, 할 일)은 넣지 않는다. 비밀값은 설정 파일에 원래 없다.
function exportPolicy(cfg, { localAppData = process.env.LOCALAPPDATA || '' } = {}) {
  const portable = (p) => (localAppData && p.toLowerCase().startsWith(localAppData.toLowerCase() + '\\') ? `%LOCALAPPDATA%${p.slice(localAppData.length)}` : p);
  const { opencode: o, llm, connections, computer } = cfg;
  const direct = cfg.engine.kind !== 'opencode';
  const personal = /^[a-z]:\\users\\/i;
  const exe = portable(o.path || '');
  const notes = [];
  if (personal.test(exe)) notes.push('OpenCode 위치가 내 사용자 폴더라 넣지 않았어요. 팀원은 자동으로 찾거나 각자 골라요.');
  if (!connections.allowedHosts.length) notes.push('사내 연결 허용 주소가 비어 있어요. locked.connections.allowedHosts를 채우면 더 안전해요.');
  if (!cfg.team.dir) notes.push('팀 공유 폴더가 비어 있어요.');
  else if (/^[d-z]:/i.test(cfg.team.dir)) notes.push('팀 폴더가 드라이브 문자로 되어 있어요. 사람마다 다를 수 있으니 \\\\서버\\폴더 모양이 안전해요.');
  const policy = {
    defaults: {
      engine: { kind: cfg.engine.kind },
      opencode: { model: o.model, transport: o.transport, maxCallsPerMinute: o.maxCallsPerMinute, timeoutSec: o.timeoutSec, ...(exe && !personal.test(exe) ? { path: exe } : {}) },
      ...(direct ? { llm: { model: llm.model, toolMode: llm.toolMode, maxTokens: llm.maxTokens, maxContextChars: llm.maxContextChars } } : {}),
      ...(cfg.team.dir ? { team: { dir: cfg.team.dir } } : {}),
      mail: { extensions: cfg.mail.extensions },
      packs: { enabled: cfg.packs.enabled }
    },
    locked: {
      opencode: { allowedProviders: o.allowedProviders },
      ...(direct ? { llm: { baseUrl: llm.baseUrl } } : {}),
      connections: { allowedHosts: connections.allowedHosts },
      computer: { mode: computer.mode, urlHosts: computer.urlHosts, apps: computer.apps, tasks: computer.tasks }
    }
  };
  return { policy, notes };
}

function writePolicy({ dir, policy }) {
  const errors = validate(schema('policy.schema.json'), policy);
  if (errors.length) throw new Error(`지금 설정으로는 규격에 맞는 파일을 만들 수 없어요: ${some(errors, 3)}`);
  const text = JSON.stringify(policy, null, 2) + '\n';
  for (const name of ['policy.json', 'policy.new.json']) {
    try { fs.writeFileSync(path.join(dir, name), text, { encoding: 'utf8', flag: name === 'policy.json' ? 'wx' : 'w' }); return name; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return null;
}

module.exports = { filesGate, loadLanding, exportPolicy, writePolicy, leftovers };
