'use strict';
// OpenCode 설정에 적어 둔 MCP의 정의만 CE몽의 연결 모양으로 바꾼다. 비밀값은 옮기지 않고 이름만 남겨 설정 화면에 비밀 칸이 생기게 한다.
// 파일은 읽지 않는다. 로그인 정보(auth.json)는 받지도 찾지도 않는다.
const { isSecretName } = require('./schema');

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const REFERENCE = /\{(?:env|file):[^}]*\}/i;
// 이름은 평범해도 값이 열쇠처럼 생겼으면 비밀로 본다. 모르는 값을 파일에 적는 것보다 한 번 더 묻는 편이 낫다.
const KEY_LIKE = /^(?:Bearer|Basic|Token)\s+\S|^(?:sk|pk|ghp|gho|glpat|xox[abp])[-_]|^eyJ[\w-]+\.|^[A-Za-z0-9+/_=-]{32,}$/i;
const secret = (name, value) => isSecretName(name) || REFERENCE.test(value) || KEY_LIKE.test(value);
const idOf = (name) => String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

function split(values) {
  const open = {};
  const hidden = [];
  for (const [name, raw] of Object.entries(object(values) ? values : {})) {
    const value = String(raw ?? '');
    if (secret(name, value)) hidden.push(name); else open[name] = value;
  }
  return { open, hidden };
}

function remote(m) {
  let url;
  try { url = new URL(m.url); } catch { return { reason: '주소(url)가 없거나 모양이 달라.' }; }
  // 주소 뒤의 물음표 값에는 키가 들어 있을 때가 많고 CE몽은 그런 주소를 받지 않는다.
  if (url.search || url.username || url.password) return { reason: '주소 안에 키나 물음표 값이 있어. 주소만 남기고 키는 비밀 칸에 넣어 줘.' };
  const all = Object.entries(object(m.headers) ? m.headers : {});
  const sign = all.find(([k]) => /^authorization$/i.test(k));
  const { open, hidden } = split(Object.fromEntries(all.filter(([k]) => !/^authorization$/i.test(k))));
  const oauth = object(m.oauth) || (m.oauth === undefined && !sign && !hidden.length && m.auth === 'oauth');
  const auth = sign ? { type: /^Basic\s/i.test(String(sign[1])) ? 'basic' : 'bearer' } : oauth ? { type: 'oauth', ...(typeof m.oauth?.clientId === 'string' && !REFERENCE.test(m.oauth.clientId) ? { clientId: m.oauth.clientId } : {}) } : null;
  return { entry: { url: m.url, ...(auth ? { auth } : {}), ...(Object.keys(open).length ? { headers: open } : {}), ...(hidden.length ? { secretHeaders: hidden } : {}) } };
}

function local(m) {
  const [command, ...args] = Array.isArray(m.command) ? m.command : [m.command, ...(Array.isArray(m.args) ? m.args : [])];
  if (typeof command !== 'string' || !command) return { reason: '실행할 프로그램(command)이 없어.' };
  if (!/\.exe$/i.test(command)) return { reason: `CE몽은 exe 파일만 바로 실행해. "${command.split(/[\\/]/).pop().slice(0, 30)}" 대신 실제 exe의 전체 위치를 적어 줘.` };
  if (args.some((a) => typeof a !== 'string' || REFERENCE.test(a) || KEY_LIKE.test(a))) return { reason: '실행 값에 키처럼 보이는 글자가 있어. 환경 변수로 바꾼 뒤 다시 가져와 줘.' };
  const { open, hidden } = split(m.environment || m.env);
  return { entry: { command, args, ...(Object.keys(open).length ? { env: open } : {}), ...(hidden.length ? { secretEnv: hidden } : {}) } };
}

function fromOpencode(config) {
  const mcp = [];
  const skipped = [];
  for (const [name, m] of Object.entries(object(config?.mcp) ? config.mcp : {})) {
    const id = idOf(name);
    const skip = (reason) => skipped.push({ id: id || String(name).slice(0, 40), reason });
    if (!object(m)) { skip('모양이 달라.'); continue; }
    if (m.enabled === false) { skip('OpenCode에서 꺼 둔 연결이야.'); continue; }
    if (!id || mcp.some((x) => x.id === id)) { skip('이름을 영문과 숫자로 서로 다르게 바꿔 줘.'); continue; }
    const r = m.type === 'local' || (m.type === undefined && m.command) ? local(m) : remote(m);
    if (r.reason) { skip(r.reason); continue; }
    mcp.push({ id, ...(id === name ? {} : { label: String(name).slice(0, 60) }), ...r.entry });
  }
  return { mcp, skipped };
}
module.exports = { fromOpencode };
