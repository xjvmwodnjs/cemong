'use strict';
// 채운 맞춤표를 policy.json, connections.json, team.json의 내용으로 바꾼다. 파일은 쓰지 않고 무엇이 달라지는지만 셈한다.
// 손으로 고친 것을 덮지 않으려고, 지난번에 맞춤표가 쓴 값(last)과 지금 값이 같을 때만 바꾸거나 지운다.
const { createHash } = require('node:crypto');
const { linkOf } = require('./links');

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 24);
const SAMPLE = /example\.internal|허용할-제공자|모델-이름|PJT-\[A-Z0-9\]/;
const get = (o, place) => place.split('.').reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), o);
function put(o, place, value) {
  const keys = place.split('.');
  const last = keys.pop();
  let at = o;
  for (const k of keys) at = at[k] && typeof at[k] === 'object' ? at[k] : (at[k] = {});
  at[last] = value;
}
function drop(o, place) {
  const keys = place.split('.');
  const parent = keys.length > 1 ? get(o, keys.slice(0, -1).join('.')) : o;
  if (!parent) return;
  delete parent[keys.at(-1)];
  if (keys.length > 1 && !Object.keys(parent).length) drop(o, keys.slice(0, -1).join('.'));
}

// 정책에 쓸 값. add는 이미 있는 목록에 더하는 것이다.
function wantedPolicy(v, todo) {
  const ai = v['사내 AI'] || {};
  const team = v.팀 || {};
  const screen = v['파일과 화면'] || {};
  const ok = v['확인받은 것'] || {};
  const set = {};
  const add = {};
  if (ai.모델) { set['defaults.opencode.model'] = ai.모델; add['locked.opencode.allowedProviders'] = [...new Set([ai.모델, ai['이미지 모델']].filter(Boolean).map((m) => m.split('/')[0]))]; }
  if (ai['이미지 모델']) set['defaults.opencode.imageModel'] = ai['이미지 모델'];
  if (ai['1분 횟수']) set['defaults.opencode.maxCallsPerMinute'] = ai['1분 횟수'];
  if (ai['모델 맞춤']) set['defaults.engine.level'] = { 자동: 'auto', 그대로: 'full', 간단히: 'simple', 글로: 'text' }[ai['모델 맞춤']];
  if (ai['OpenCode 위치']) set['defaults.opencode.path'] = ai['OpenCode 위치'];
  if (team['업무 묶음']) set['defaults.packs.enabled'] = team['업무 묶음'];
  if (team['공유 폴더']) set['defaults.team.dir'] = team['공유 폴더'];
  if (team['PC 자료 보관 일'] !== undefined) set['defaults.app.keepDays'] = team['PC 자료 보관 일'];
  if (screen['메일 확장자']) set['defaults.mail.extensions'] = [...new Set(['.eml', ...screen['메일 확장자']])];
  if (screen['꺼 둘 기능']) set['defaults.features.off'] = screen['꺼 둘 기능'];
  if (screen['화면 대신 하기']) {
    const drive = screen['화면 대신 하기'] === '대신 누르기';
    if (drive && !ok['대신 누르기']) todo.push('화면 대신 하기: [확인받은 것]의 "대신 누르기"에 답을 적을 때까지는 보여주기만 해요.');
    set['locked.computer.mode'] = { 끔: 'off', 보여주기: 'guide', '대신 누르기': ok['대신 누르기'] ? 'drive' : 'guide' }[screen['화면 대신 하기']];
  }
  if (screen['바로 하기'] === false) set['locked.computer.direct'] = false; // "예"는 막지 않는다는 뜻이고, 켜는 것은 각자 고른다
  if (screen['폴더 맡기기'] === '끔') set['locked.capabilities.folder'] = false;
  if (screen['폴더 맡기기'] === '파일만') set['locked.folder.run'] = false;
  if (screen['보안 문서']) set['locked.documents.sealed'] = { 끔: 'off', '내 PC에만': 'mine', 팀까지: 'team' }[screen['보안 문서']];
  if (screen['내 PC 폴더']) set['locked.folder.scope'] = { 그때그때: 'pick', '정해 둔 폴더만': 'list', 모두: 'all' }[screen['내 PC 폴더']];
  if (['바꾸는 일마다', '중요한 것만'].includes(screen['물어보는 정도'])) set['locked.approval.mode'] = screen['물어보는 정도'] === '중요한 것만' ? 'smart' : 'ask';
  if (screen['로그인 기억하기'] === '막음') set['locked.web.logins'] = false;
  if (screen['지난 대화']) set['locked.chat.keepPast'] = screen['지난 대화'] === '남김';
  if (screen['도와줄 주소']) add['locked.computer.urlHosts'] = screen['도와줄 주소'];
  if (screen['도와줄 프로그램']) add['locked.computer.apps'] = screen['도와줄 프로그램'];
  if (v['연결 공통']?.['더 허용할 주소']) add['locked.connections.allowedHosts'] = v['연결 공통']['더 허용할 주소'];
  return { set, add };
}

function mergePolicy(current, { set, add }, last = {}) {
  const policy = structuredClone(current || {});
  const changes = [];
  const kept = [];
  const wrote = {};
  const show = (x) => (x === undefined ? '(없음)' : JSON.stringify(x));
  const change = (place, before, after) => { if (!same(before, after)) changes.push(`${place}: ${show(before)} → ${show(after)}`); };
  for (const [place, value] of Object.entries(set)) { const before = get(policy, place); change(place, before, value); put(policy, place, value); wrote[place] = value; }
  for (const [place, values] of Object.entries(add)) {
    const before = get(policy, place);
    const own = last.add?.[place] || [];
    const after = [...new Set([...(Array.isArray(before) ? before.filter((x) => !own.includes(x) && !SAMPLE.test(x)) : []), ...values])];
    change(place, before, after);
    put(policy, place, after);
  }
  // 지난번에는 적었는데 지금은 비운 칸. 그 뒤에 손으로 고쳤으면 그대로 둔다.
  for (const [place, value] of Object.entries(last.set || {})) {
    if (place in set || get(policy, place) === undefined) continue;
    if (same(get(policy, place), value)) { change(place, value, undefined); drop(policy, place); } else kept.push(`${place}: 손으로 고친 값이라 그대로 뒀어요.`);
  }
  for (const [place, own] of Object.entries(last.add || {})) {
    const before = get(policy, place);
    if (place in add || !Array.isArray(before)) continue;
    const after = before.filter((x) => !own.includes(x));
    if (after.length) put(policy, place, after); else drop(policy, place);
    change(place, before, after.length ? after : undefined);
  }
  return { policy, changes, kept, last: { set: wrote, add } };
}

function mergePatterns(policy, v, last = []) {
  const hide = v['가릴 것'] || {};
  const mine = [...(hide['내 PC에서도'] || []).map((x) => ({ ...x, everywhere: true })), ...(hide['팀에 올릴 때'] || [])];
  const wanted = mine.filter((x, i) => mine.findIndex((y) => y.pattern === x.pattern) === i);
  const before = policy.redactPatterns || [];
  const others = before.filter((x) => !last.some((y) => same(x, y)) && !SAMPLE.test(x.pattern) && !wanted.some((y) => y.pattern === x.pattern));
  const after = [...others, ...wanted];
  if (after.length) policy.redactPatterns = after; else delete policy.redactPatterns;
  return { wanted, changes: same(before, after) ? [] : [`redactPatterns: ${after.length ? after.map((x) => x.type).join(', ') : '(없음)'}`] };
}

const BUCKETS = ['mcp', 'api', 'db'];
const idOf = (e) => String(e?.id || '').toLowerCase();

// 목록에서 id가 같은 항목 하나를 맞춘다. mark는 지난번에 쓴 값의 표시다. 지금 값과 다르면 그 사이 손으로 고친 것이라 두고, 사람이 고르게 한다.
function settle(list, id, value, mark, force) {
  const i = list.findIndex((x) => idOf(x) === id);
  if (i < 0) {
    if (!value) return { how: 'none' };
    if (mark && !force) return { how: 'gone', mark };
    list.push(value);
    return { how: 'new', mark: digest(value) };
  }
  if (value && same(list[i], value)) return { how: 'same', mark: digest(value) };
  const touched = digest(list[i]) !== mark && !force;
  if (!value) { if (touched) return { how: 'none' }; list.splice(i, 1); return { how: 'removed' }; }
  if (touched) return { how: 'kept', mark };
  list[i] = value;
  return { how: 'changed', mark: digest(value) };
}
const DONE = { new: '새로 넣음', changed: '바꿈', removed: '지움' };
const KEPT = { gone: '손으로 지운 것이라 다시 넣지 않았어요. 넣으려면', kept: '손으로 고쳤거나 원래 있던 것이라 그대로 뒀어요. 맞춤표 값으로 바꾸려면' };

function mergeLinks(current, links, last = {}, again = []) {
  const out = { schema: 1, ...structuredClone(current || {}) };
  for (const k of [...BUCKETS, 'sync']) if (!Array.isArray(out[k])) out[k] = [];
  const changes = [];
  const kept = [];
  const wrote = {};
  const note = (title, id, r) => { if (DONE[r.how]) changes.push(`${title}: ${DONE[r.how]}`); if (KEPT[r.how]) kept.push(`${title}: ${KEPT[r.how]} align.cmd apply --again=${id}`); return r.mark; };
  for (const id of new Set([...Object.keys(last), ...links.map((l) => idOf(l.entry))])) {
    const link = links.find((l) => idOf(l.entry) === id);
    const was = last[id] || {};
    const force = again.includes(id);
    const title = link?.entry.label || id;
    // API였다가 MCP로 바뀐 것처럼 자리가 달라지면 옛 자리에서 먼저 뺀다.
    const old = BUCKETS.find((b) => out[b].some((x) => idOf(x) === id));
    let bucket = old || link?.bucket || 'api';
    if (old && link && old !== link.bucket) { const r = settle(out[old], id, undefined, was.entry, force); if (r.how === 'removed') bucket = link.bucket; }
    const moved = bucket !== old && old;
    const entry = note(title, id, bucket === link?.bucket || !link ? settle(out[bucket], id, link?.entry, moved ? undefined : was.entry, force) : { how: 'kept', mark: was.entry });
    // 앱에서 맞춘 칸(fit)과, 아직 초안이 없는 것은 건드리지 않는다.
    const leave = link?.wantsSync && (!link.sync || was.fit) && !force;
    const sync = leave ? was.sync : note(`${title} 자동으로 가져오기`, id, settle(out.sync, id, link?.sync || undefined, was.sync, force));
    if (entry || sync) wrote[id] = { ...(entry ? { entry } : {}), ...(sync ? { sync } : {}), ...(leave && was.fit ? { fit: true } : {}) };
  }
  for (const k of [...BUCKETS, 'sync']) if (!out[k].length && !current?.[k]) delete out[k];
  return { connections: out, changes, kept, last: wrote };
}

// 로그인하러 가는 서버도 허용 주소에 있어야 로그인이 된다.
const hostsOf = (e) => [e.baseUrl, e.url, e.auth?.authServer, e.auth?.tokenUrl, ...(e.auth?.loginServers || [])].filter(Boolean).map((u) => new URL(u).host);
function linkHosts(connections) {
  const out = [];
  for (const b of BUCKETS) for (const e of Array.isArray(connections[b]) ? connections[b] : []) {
    try { out.push(...hostsOf(e)); } catch { /* 모양이 틀린 것은 점검이 알려 준다 */ }
    const server = /(?:^|;)\s*(?:server|dbq|data source|host)\s*=\s*(?:tcp:)?([^;,\\/:]+)/i.exec(e.connection || '');
    if (server) out.push(server[1].trim().toLowerCase());
  }
  return [...new Set(out)];
}

function teamFile(v) {
  const t = v.팀 || {};
  if (!t.고객 && !t['이슈 분류'] && !t['팀 이름']) return null;
  return { schema: 1, name: t['팀 이름'] || '우리 팀', customers: t.고객 || [], categories: t['이슈 분류'] || ['기술문의', '일정', '품질', '요청', '기타'] };
}

const FIRST = { '연결 메일': '메일 읽기', '연결 업무 DB': 'DB 조회' };

function build({ sheet, root, policy, connections, last = {}, again = [] }) {
  const v = sheet.values;
  const ok = v['확인받은 것'] || {};
  const todo = [];
  const notes = [];
  const problems = [];
  const links = [];
  for (const section of sheet.sections.filter((s) => s.connection || s.database)) {
    const own = v[section.name];
    if (!Object.keys(own).length || own.방식 === '안 씀') continue;
    if (section.name === '연결 메신저' && !(v['연결 공통']?.['메신저 읽기 허용'] === true && ok['메신저 읽기'])) { todo.push('[연결 메신저] 팀의 허락이 먼저예요. [연결 공통]의 "메신저 읽기 허용"과 [확인받은 것]의 "메신저 읽기"를 채우면 넣어요.'); continue; }
    try {
      const r = linkOf(root, section, own, { writeOk: Boolean(ok[section.write?.ok]) });
      const fitted = r.entry && last.links?.[idOf(r.entry)]?.fit; // 이미 align.cmd fit으로 맞췄으면 다시 맞추라고 하지 않는다
      notes.push(...r.notes.filter((n) => !(fitted && n.startsWith('자동으로 가져올 칸은'))).map((n) => `[${section.name}] ${n}`));
      if (r.lack) todo.push(`[${section.name}] 더 필요한 것: ${r.lack}`);
      // 팀 연결은 넣는 순간 모두의 앱에서 켜진다. 허락이 먼저인 것은 틀린 칸만 알려 주고, 답을 받기 전에는 넣지 않는다.
      const first = r.entry?.auth?.type === 'web' && !ok['웹 로그인'] ? '웹 로그인' : FIRST[section.name];
      if (first && !ok[first]) todo.push(`[${section.name}] 허락이 먼저예요. 답을 받아 [확인받은 것]의 "${first}"를 채우면 넣어요.`);
      else if (!r.lack) for (const x of [r, ...r.more].filter((y) => y.entry)) {
        if (links.some((l) => idOf(l.entry) === idOf(x.entry))) problems.push(`[${section.name}] 영문 이름 "${x.entry.id}"를 다른 연결이 쓰고 있어요.`);
        else links.push({ ...x, wantsSync: x === r && Boolean(section.sync) && own['자동으로 가져오기'] === true });
      }
    } catch (e) { problems.push(`[${section.name}] ${e.message}`); }
  }

  const linked = mergeLinks(connections, links, last.links, again);
  const wanted = wantedPolicy(v, todo);
  if (links.some((l) => l.entry.id === 'chat')) wanted.set['locked.sync.chat'] = true;
  if (links.some((l) => l.entry.for === 'ledger')) wanted.set['defaults.ledger.store'] = 'api';
  if (links.some((l) => l.entry.for === 'llm') && v['연결 사내 LLM API']['이 AI로 대화하기']) wanted.set['defaults.engine.kind'] = 'api';
  const hosts = [...new Set([...(wanted.add['locked.connections.allowedHosts'] || []), ...linkHosts(linked.connections)])];
  if (hosts.length) wanted.add['locked.connections.allowedHosts'] = hosts;
  const merged = mergePolicy(policy, wanted, last.policy);
  const patterns = mergePatterns(merged.policy, v, last.patterns);
  const anyLink = links.length || connections || Object.keys(last.links || {}).length;
  return {
    policy: Object.keys(merged.policy).length ? merged.policy : null, connections: anyLink ? linked.connections : null, team: teamFile(v), links,
    changes: { policy: [...merged.changes, ...patterns.changes], connections: linked.changes }, kept: [...merged.kept, ...linked.kept], todo, notes, problems,
    last: { policy: merged.last, patterns: patterns.wanted, links: linked.last }
  };
}
module.exports = { build, digest, linkHosts };
