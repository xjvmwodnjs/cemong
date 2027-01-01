'use strict';
// 맞춤표의 [연결 …] 구역 하나를 connections.json의 연결 하나와 자동 수집(sync) 초안으로 바꾼다.
const fs = require('node:fs');
const path = require('node:path');
const { createNamer } = require('../../app/main/integrations/format');
const { normalize } = require('../../app/main/integrations/schema');
const { plan, buildRule } = require('../../app/main/integrations/suggest');
const { readRule } = require('../../app/main/sync/rules');
const { readApi, chooseTools, testPath } = require('./openapi');
const { recipeFor, LEDGER } = require('./recipes');
const { decode, DIR } = require('./sheet');
const { SERVER_LOGIN } = require('./fields');

const EVERY = { mail: 10, event: 30, chat: 10, text: 30 };
const DAY = { mail: 1, chat: 1, text: 7 };
const HOW_FAR = '회사 로그인에는 로그인 서버, 앱 번호, 권한이 모두 있어야 해요';

function readFileIn(root, name, what) {
  const places = path.isAbsolute(name) ? [name] : [path.join(root, DIR, name), path.join(root, name)];
  for (const file of places) { try { return decode(fs.readFileSync(file)); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`${what} 파일을 열지 못했어요(${e.code}).`); } }
  throw new Error(`${what} 파일이 없어요: ${path.basename(name)}. align 폴더에 넣고 파일 이름을 적어요.`);
}

// { auth } 또는 { lack: 더 필요한 것 }
function authOf(v, { mcp, ledger, hint = {} }) {
  const login = v.로그인 || hint.login;
  const header = v['키 헤더'] || (v.로그인 ? '' : hint.header);
  if (!login) return { lack: '로그인 방식' };
  if (login === 'Windows') return { auth: { type: 'windows' } };
  if (login === '키') return { auth: header && !/^authorization$/i.test(header) ? { type: 'header', header } : { type: 'bearer' } };
  if (login === '아이디와 비밀번호') return { auth: { type: 'basic' } };
  if (login === '없음') return { auth: { type: 'none' } };
  if (login === SERVER_LOGIN) return ledger ? { auth: { type: 'sso' } } : { lack: `로그인 방식("${SERVER_LOGIN}"는 [연결 팀 보관함]에만 쓸 수 있어요)` };
  if (login === '토큰 발급') {
    const tokenUrl = v['토큰 주소'] || hint.token;
    if (!tokenUrl) return { lack: '토큰 주소(토큰을 받는 주소)' };
    const scope = (v.권한 || hint.scopes || []).join(' ');
    return { auth: { type: 'token', tokenUrl, ...(v['앱 번호'] ? { clientId: v['앱 번호'] } : {}), ...(scope ? { scope } : {}), ...(header && !/^authorization$/i.test(header) ? { header, prefix: '' } : {}) } };
  }
  if (login === '웹 로그인') return { auth: { type: 'web', ...(v['로그인 서버'] ? { loginServers: v['로그인 서버'] } : {}) } };
  const server = v['로그인 서버']?.[0] || hint.issuer;
  const microsoft = login === 'Microsoft 로그인';
  const back = v['돌아올 주소'];
  if ((!mcp || microsoft) && !(server && v['앱 번호'] && v.권한?.length)) return { lack: HOW_FAR };
  return { auth: { type: 'oauth', ...(server ? { authServer: server } : {}), ...(v['앱 번호'] ? { clientId: v['앱 번호'] } : {}), ...(v.권한?.length ? { scopes: v.권한 } : {}), ...(microsoft ? { pkce: 'assume', resource: false, redirectHost: 'localhost' } : {}), ...(back ? { redirectHost: back.host, ...(back.port ? { redirectPort: back.port } : {}) } : {}) } };
}

const common = (section, v) => ({ id: section.own ? v['영문 이름'] : section.id, label: section.label });
const fullName = (id) => { const name = createNamer(); return (t) => name({ kind: 'api', id }, t); };

function finishRule(rule, section, id) {
  return readRule(rule) && { id, label: section.label, kind: section.sync, ...rule, everyMin: EVERY[section.sync], ...(DAY[section.sync] > 1 ? { firstDays: DAY[section.sync] } : {}) };
}

function fromRecipe(recipe, section, v, notes) {
  const { id, label } = common(section, v);
  const wanted = (v['쓸 기능'] || []).map((x) => x.toLowerCase());
  const extra = (recipe.extra || []).filter((t) => wanted.includes(t.name));
  const entry = { id, label, baseUrl: v.주소, ...(recipe.test ? { test: recipe.test } : {}), ...(recipe.headers ? { headers: recipe.headers } : {}), tools: [...recipe.tools, ...extra] };
  notes.push(`본보기로 만들었어요. 제품의 공개 문서를 보고 적은 것이라 사내에서 work.cmd try로 확인이 필요해요.`);
  let sync = null;
  if (v['자동으로 가져오기'] && recipe.sync) {
    const name = fullName(id);
    const s = recipe.sync;
    sync = finishRule({ id, label, kind: section.sync, ...s, from: name({ name: s.from }), ...(s.detail ? { detail: { ...s.detail, from: name({ name: s.detail.from }) } } : {}) }, section, id);
  }
  return { entry, sync };
}

function fromDocument(root, section, v, notes) {
  const { id, label } = common(section, v);
  const api = readApi(readFileIn(root, v['API 문서'], 'API 문서'));
  const got = chooseTools(api, { wanted: v['쓸 기능'], kind: section.sync || '' });
  if (got.missing.length) notes.push(`문서에 없는 기능 이름: ${got.missing.join(', ')}. align.cmd api ${path.basename(v['API 문서'])} 로 이름을 봐요.`);
  const { tools } = got;
  if (!tools.length) return { lack: '쓸 기능(문서에서 자동으로 고를 만한 읽기 기능이 없어요)' };
  if (got.left > 0 && !v['쓸 기능']) notes.push(`읽기 기능이 많아 ${tools.length}개만 골랐어요. 다른 것을 쓰려면 "쓸 기능"에 이름을 적어요.`);
  const given = Object.keys(v['고정 헤더']?.open || {}).concat(v['고정 헤더']?.secret || []).map((x) => x.toLowerCase());
  const ask = got.ask.filter((h) => !given.includes(h.toLowerCase()));
  if (ask.length) notes.push(`문서에 늘 보내라고 적힌 헤더가 있어요: ${ask.join(', ')}. 값을 물어 "고정 헤더"에 적어요.`);
  if (api.login.note) notes.push(api.login.note);
  const baseUrl = api.base(v.주소);
  if (!baseUrl) return { lack: '주소(문서에 적혀 있지 않아요)' };
  const { auth, lack } = authOf(v, { hint: api.login });
  if (lack) return { lack };
  const test = testPath(api);
  const entry = { id, label, baseUrl, ...(test ? { test } : {}), auth, headers: got.headers, secretHeaders: got.secretHeaders, tools };
  return { entry, sync: v['자동으로 가져오기'] && section.sync ? draftSync(got.picked, section, id, notes) : null };
}

// 문서의 응답 규격만으로 어느 칸이 무엇인지 짐작한다. 규격이 비어 있으면 앱에서 한 번 불러 보고 맞춘다(align.cmd fit).
function draftSync(picked, section, id, notes) {
  const later = `자동으로 가져올 칸은 앱에서 로그인한 뒤 align.cmd fit ${id} 로 맞춰요.`;
  const tools = picked.filter((x) => x.read).map((x) => ({ ...x.tool, risk: 'read' }));
  const how = plan(tools, section.sync);
  const sampleOf = (tool) => picked.find((x) => x.tool.name === tool?.name)?.sample;
  const listValue = how && sampleOf(how.list);
  if (!listValue) { notes.push(later); return null; }
  const { rule, missing } = buildRule({ id, label: section.label, kind: section.sync, nameOf: fullName(id), how, listValue, oneValue: sampleOf(how.one?.tool) });
  if (!rule || missing.length) { notes.push(later); return null; }
  notes.push('자동으로 가져올 칸은 문서만 보고 짐작했어요. 앱에서 로그인한 뒤 work.cmd try sync:' + id + ' 로 확인하고, 안 맞으면 align.cmd fit ' + id);
  return finishRule(rule, section, id);
}

function databaseOf(root, section, v, notes) {
  const id = section.id;
  const queries = readQueries(root, notes);
  if (!queries.length) return { lack: '조회문(align\\조회 폴더의 .sql 파일)' };
  if (v.파일) return { bucket: 'db', entry: { id, label: section.label, type: 'sqlite', file: v.파일, queries } };
  if (!v.서버 || !v.드라이버) return { lack: '드라이버와 서버' };
  if (!v.로그인) return { lack: '로그인 방식' };
  const oracle = /oracle/i.test(v.드라이버);
  const windows = v.로그인 === 'Windows';
  const parts = [`Driver={${v.드라이버}}`, `${oracle ? 'Dbq' : 'Server'}=${v.서버}`, ...(v.데이터베이스 && !oracle ? [`Database=${v.데이터베이스}`] : []), ...(windows && !oracle ? ['Trusted_Connection=yes'] : [])];
  return { bucket: 'db', entry: { id, label: section.label, type: 'odbc', connection: parts.join(';'), ...(windows ? {} : { secretConnection: ['UID', 'PWD'] }), queries } };
}

// align/조회/열린문의.sql → 조회 하나. 도구 이름은 영문이어야 해서 한글 이름이면 번호를 붙인다.
function readQueries(root, notes) {
  const dir = path.join(root, DIR, '조회');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /\.sql$/i.test(n)).sort(); } catch { return []; }
  return names.map((file, i) => {
    const sql = decode(fs.readFileSync(path.join(dir, file))).replace(/^\uFEFF/, '').trim().replace(/;\s*$/, '');
    const base = file.replace(/\.sql$/i, '');
    const about = /^--\s*(.+)/.exec(sql)?.[1].trim();
    if (!about) notes.push(`${file}: 첫 줄에 "-- 무엇을 찾는 조회인지"를 적으면 AI가 더 잘 골라 써요.`);
    const body = sql.replace(/^\s*--.*$/gm, '').replace(/'(?:[^']|'')*'/g, "''");
    const params = [...new Set([...body.matchAll(/(?<![:\w]):([A-Za-z_]\w*)/g)].map((m) => m[1]))];
    const name = /^[A-Za-z][\w-]{0,30}$/.test(base) ? base.toLowerCase() : `query_${i + 1}`;
    return { name, description: about || base, sql: sql.replace(/^\s*--.*\r?\n/gm, '').trim(), parameters: { type: 'object', properties: Object.fromEntries(params.map((p) => [p, { type: 'string' }])), ...(params.length ? { required: params } : {}) } };
  });
}

// 맞춤표의 고정 헤더를 앞세워 합친다. 같은 헤더를 두 번 보내지 않게 로그인에 쓰는 것은 뺀다.
function addHeaders(entry, mine = { open: {}, secret: [] }) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const has = (list, h) => list.some((x) => same(x, h));
  const sign = entry.auth?.header || (entry.auth?.type === 'none' ? '' : 'Authorization');
  const own = [...Object.keys(mine.open), ...mine.secret];
  const headers = { ...Object.fromEntries(Object.entries(entry.headers || {}).filter(([k]) => !has(own, k))), ...mine.open };
  const secret = [...new Set([...mine.secret, ...(entry.secretHeaders || []).filter((h) => !has(own, h))])].filter((h) => !same(h, sign) && !has(Object.keys(headers), h));
  delete entry.headers;
  delete entry.secretHeaders;
  if (Object.keys(headers).length) entry.headers = headers;
  if (secret.length) entry.secretHeaders = secret;
}

// 읽기와 바꾸기를 다른 연결로 나눈다(메일과 메일 보내기). 읽기 연결만 켜 두고 쓸 수 있고, 바꾸는 쪽은 답을 받은 뒤에만 생긴다.
function splitWrite(r, section, allowed, notes) {
  const outside = (r.entry.tools || []).filter?.((t) => t.risk !== 'read') || [];
  if (!section.write || !outside.length) return r;
  const read = r.entry.tools.filter((t) => t.risk === 'read');
  if (!allowed) notes.push(`${outside.map((t) => t.name).join(', ')} 기능은 [확인받은 것]의 "${section.write.ok}"에 답을 적은 뒤에 넣어요.`);
  const { test, ...rest } = r.entry;
  const write = allowed ? [{ bucket: 'api', entry: { ...structuredClone(rest), id: section.write.id, label: section.write.label, ...(test ? { test } : {}), tools: outside } }] : [];
  return { ...r, entry: read.length ? { ...r.entry, tools: read } : null, more: write };
}

// 웹 로그인의 쿠키는 그 사람의 권한을 통째로 갖는다. 그래서 읽기(GET)만 남긴다.
function onlyReads(entry, notes) {
  const reads = entry.tools.filter((t) => t.risk === 'read' && ['GET', 'HEAD', undefined].includes(t.method?.toUpperCase()));
  const left = entry.tools.filter((t) => !reads.includes(t));
  if (left.length) notes.push(`웹 로그인으로는 읽기만 할 수 있어 뺀 기능: ${left.map((t) => t.name).join(', ')}`);
  entry.tools = reads;
}

// 구역 하나 → { bucket, entry, sync, notes, more } 또는 { lack }. 잘못된 것은 고칠 말과 함께 던진다.
function linkOf(root, section, v, { writeOk = false } = {}) {
  const notes = [];
  const done = (r) => {
    if (r.lack) return { ...r, notes };
    const bucket = r.bucket || 'api';
    if (bucket !== 'db') addHeaders(r.entry, v['고정 헤더']);
    if (bucket === 'api' && v['확인 경로']) r.entry.test = v['확인 경로'];
    if (r.entry.auth?.type === 'web') {
      if (!r.entry.test) return { lack: '확인 경로(로그인하면 자료를 주는 GET 경로. 예: /api/me)', notes };
      onlyReads(r.entry, notes);
    }
    const out = { bucket, sync: null, more: [], ...splitWrite(r, section, writeOk, notes), notes };
    for (const x of out.more) if (x.entry.for === 'vision') addHeaders(x.entry, v['고정 헤더']);
    for (const x of [out, ...out.more]) if (x.entry) normalize(x.entry, x.bucket, 'team', section.name, false);
    return out;
  };
  if (section.database) return done(databaseOf(root, section, v, notes));
  if (section.own && !v['영문 이름']) return { lack: '영문 이름', notes };
  if (section.ledger) {
    if (!v.주소) return { lack: '주소', notes };
    const { auth, lack } = authOf(v, { ledger: true });
    return done(lack ? { lack } : { entry: { id: section.id, label: section.label, for: 'ledger', baseUrl: v.주소, timeoutSec: 30, auth, tools: LEDGER } });
  }
  if (section.llm) {
    if (!v.주소 || !v.모델) return { lack: v.주소 ? '모델' : '주소', notes };
    const { auth, lack } = authOf(v, {});
    const more = [];
    const image = v['이미지 모델'] && { ...(v['그림 보내는 모양'] && v['그림 보내는 모양'] !== '자동' ? { imageStyle: v['그림 보내는 모양'] } : {}) };
    const apart = image && v['이미지 모델 주소']; // 주소가 다르면 연결을 하나 더 만든다
    if (apart) more.push({ bucket: 'api', entry: { id: 'vision', label: '사내 이미지 모델', for: 'vision', baseUrl: apart, model: v['이미지 모델'], ...image, ...(v['1분 횟수'] ? { perMinute: v['1분 횟수'] } : {}), auth: structuredClone(auth) } });
    return done(lack ? { lack } : { more, entry: { id: section.id, label: section.label, for: 'llm', baseUrl: v.주소, model: v.모델, ...(v['대화 경로'] ? { chatPath: v['대화 경로'] } : {}), ...(v['1분 횟수'] ? { perMinute: v['1분 횟수'] } : {}), ...(image && !apart ? { imageModel: v['이미지 모델'], ...image } : {}), auth } });
  }
  const { id, label } = common(section, v);
  const way = v.방식 || (v['API 문서'] ? 'API' : /\/mcp$/i.test(v.주소 || '') ? 'MCP' : '');
  if (way === 'API' && v['API 문서']) return done(fromDocument(root, section, v, notes));
  if (!v.주소) return { lack: '주소', notes };
  if (way === 'API' || !way) return { lack: way ? 'API 문서' : '방식이나 API 문서', notes };
  const { auth, lack } = authOf(v, { mcp: way === 'MCP' });
  if (lack) return { lack, notes };
  if (way === 'MCP') {
    if (!v['쓸 기능']) notes.push('읽기만 하는 도구 이름을 "쓸 기능"에 적으면 승인 없이 읽어요. 적지 않은 도구는 부를 때마다 물어봐요.');
    if (v['자동으로 가져오기'] && section.sync) notes.push(`자동으로 가져올 칸은 앱에서 로그인한 뒤 align.cmd fit ${id} 로 맞춰요.`);
    return done({ bucket: 'mcp', entry: { id, label, url: v.주소, auth, ...(v['쓸 기능'] ? { tools: Object.fromEntries(v['쓸 기능'].map((t) => [t, 'read'])) } : {}) } });
  }
  const recipe = recipeFor(way, section.sync);
  if (!recipe) return { lack: `${way} 본보기에는 "${section.label}"에 맞는 것이 없어요. 방식을 API로 하고 문서를 넣어요`, notes };
  const r = fromRecipe(recipe, section, v, notes);
  return done({ ...r, entry: { ...r.entry, auth } });
}
module.exports = { linkOf, readFileIn, EVERY };
