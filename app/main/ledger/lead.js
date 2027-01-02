'use strict';
/* 조직장과 관리자가 하는 일의 앱 쪽(docs/ORG.md 5, 6절): 초대 코드, 자리 옮기기와 후임 추천, 관리자 정하기, 넘기기, "내가 없어도 돌아갈까?" 점검표, 키.
   누가 무엇을 할 수 있는지는 모두 서버가 정한다. 여기서는 전하고, 사람이 읽을 말로 바꾼다. */
const OLD = '이 일은 서버를 새 판으로 바꿔야 할 수 있어. 서버를 맡은 분께 알려 줘.';
const ONE = '관리자가 한 명뿐이라 내려놓을 수 없어. 먼저 다른 사람을 관리자로 정해 줘.';
const CHECK_MS = 20 * 3600000; // 점검표를 저절로 다시 보는 사이
const SAY_DAYS = 30; // 빈 곳을 관리자에게 먼저 말해 주는 사이
const STALE_DAYS = 180; // "확인했어" 표시를 믿는 동안
// 서버가 거절한 까닭을 사람의 말로
const WHY = {
  join: { 404: '그런 초대 코드가 없거나 기한이 지났어. 초대한 분께 새 코드를 부탁해 줘.', 429: '틀린 코드를 너무 많이 넣었어. 10분 뒤에 다시 해 줘.' },
  code: { 400: '그 조직이 바뀌었어. 다시 골라 줘.', 403: '그 조직의 조직장이나 관리자만 초대할 수 있어.', 429: '살아 있는 초대 코드가 너무 많아. 안 쓰는 것을 지우고 다시 해 줘.' },
  uncode: { 404: '그 초대 코드는 이미 없어.' },
  place: { 400: '그 조직이나 역할로는 옮길 수 없어.', 403: '조직장과 스태프 자리는 관리자만 정할 수 있어.', 404: '그 자리가 이미 바뀌었어. 다시 봐 줘.' },
  next: { 400: '그 조직이 바뀌었어. 다시 골라 줘.', 404: '그 사람은 추천할 수 없어. 내 조직에 자리가 있는 사람만 돼.', 429: '기다리는 신청이 너무 많아. 잠시 뒤에 다시 해 줘.' },
  admin: { 404: '그 사람을 찾지 못했어. CE몽을 켜서 이 서버에 한 번 이어진 사람만 정할 수 있어.' },
  unadmin: { 404: '이미 관리자가 아니야.', 409: ONE },
  handover: { 404: '이어받을 사람의 자리를 찾지 못했어. 다시 골라 줘.', 409: ONE },
  keys: { 409: '이 서버는 키로 들어오지 않아.' },
  key: { 400: '누구의 키인지 이름표를 적고, 조직을 다시 골라 줘.' },
  unkey: { 404: '그 키가 이미 없어.', 409: '지금 쓰는 내 키이거나 하나뿐인 관리자의 키라서 없앨 수 없어.' }
};
for (const what of ['admins', 'admin', 'unadmin', 'handover', 'state', 'done', 'log', 'keys', 'key', 'unkey']) WHY[what] = { 403: '관리자만 할 수 있는 일이야.', ...WHY[what] };
const DID = { yes: '신청을 확인했어', no: '신청을 거절했어', leave: '자리에서 내려왔어', remove: '자리를 거뒀어', join: '초대 코드로 들어왔어', code: '초대 코드를 만들었어', place: '자리를 정했어',
  admin: '관리자로 정했어', unadmin: '관리자에서 내려왔어', 'admin.code': '서버에서 만든 코드로 관리자가 됐어', handover: '자리를 넘겼어', units: '조직도를 고쳤어', key: '들어오는 키를 만들었어', unkey: '들어오는 키를 없앴어', enter: 'CE몽을 쓸 수 있게 허용했어', 'enter-no': '들어오겠다는 요청을 거절했어', 'enter-drop': '쓸 수 있는 명단에서 뺐어' };
// 사람이 눈으로 보고 표시하는 것
const BY_HAND = [
  { id: 'paper', title: '인계서를 만들어 팀이 아는 곳에 뒀어', text: '개발 키트 폴더에서 handover.cmd를 열면 지금 사정에 맞춰 저절로 만들어 줘.' },
  { id: 'server', title: '서버를 켜고 끄는 법을 두 사람이 알아', text: '다른 사람이 직접 한 번 껐다 켜 보면 확실해.' },
  { id: 'key', title: '새 버전에 서명하는 열쇠를 두 사람이 맡았어', text: '열쇠가 하나뿐이면 그 사람이 떠난 뒤에 새 버전을 내보낼 수 없어. release.cmd trust로 한 사람을 더해.' },
  { id: 'kit', title: '개발 키트와 소스의 사본이 팀 저장소에 있어', text: '한 사람의 PC에만 있으면 그 PC와 함께 사라져. handover.cmd keep이 한 번에 둬 줘.' }
];
const days = (from, now) => Math.floor((Date.parse(now.toISOString().slice(0, 10)) - Date.parse(from)) / 86400000);

// "내가 없어도 돌아갈까?" 서버의 사정을 사람이 읽을 점검표로 바꾼다. how: ok(됐음) warn(챙길 것) bad(먼저 할 것) hand(눈으로 볼 것)
function gaps(s, { label = (id) => id, version = '', now = new Date() } = {}) {
  const out = [];
  const add = (id, how, title, text, go) => out.push({ id, how, title, text, ...(go ? { go } : {}) });
  if (s.admins > 1) add('admins', 'ok', `관리자가 ${s.admins}명이야`, '한 분이 자리를 비워도 다른 분이 이어서 해.');
  else add('admins', 'bad', '관리자가 한 명뿐이야', '그 한 명이 자리를 비우면 조직장을 정하거나 신청에 답할 사람이 없어. 한 명 더 정해 줘.', 'admin');
  if (Array.isArray(s.empty)) {
    const names = s.empty.map(label).filter(Boolean);
    if (names.length) add('heads', 'warn', `장이 없는 조직이 ${names.length}곳이야`, `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` 말고도 ${names.length - 4}곳` : ''}. 그곳의 신청은 위의 장이나 관리자에게 가.`, 'org');
    else add('heads', 'ok', '조직마다 장이 있어', '신청을 가까운 장이 바로 확인해.');
  }
  if (s.old > 0) add('asks', 'warn', `사흘 넘게 기다리는 신청이 ${s.old}건이야`, '답이 없으면 그 사람은 아무 과제도 못 봐.', 'org');
  if (s.loose > 0) add('loose', 'warn', `보이는 곳을 안 정한 과제가 ${s.loose}개야`, '떠난 사람이 만들었거나 아직 자리가 없는 사람의 과제야. 지금은 만든 사람과 관리자에게만 보여.', 'projects');
  const b = s.backup || {};
  if (b.small) add('small', 'ok', '자리와 관리자 명단을 날마다 백업해', `마지막 백업은 ${b.small}이야. 서버가 저절로 해.`);
  else add('small', 'warn', '아직 백업이 하나도 없어', '다음에 누가 기록을 적을 때 저절로 만들어져. 내일도 그대로면 서버의 저장 폴더를 확인해 줘.');
  const full = b.full?.at ? days(b.full.at, now) : null;
  if (!b.set) add('full', 'bad', '과제 기록의 백업 자리를 안 정했어', '저장 폴더가 통째로 사라지면 기록을 되살릴 수 없어. 서버의 config.json에 backupDir(다른 디스크의 폴더)를 적고 다시 켜 줘.');
  else if (b.full && b.full.ok === false) add('full', 'bad', '마지막 전체 백업이 안 됐어', '백업 폴더가 꽉 찼거나 떨어졌을 수 있어. 서버를 맡은 분이 확인해 줘.');
  else if (full === null) add('full', 'warn', '아직 전체 백업이 없어', '다음에 누가 기록을 적을 때 저절로 만들어져.');
  else if (full > 7) add('full', 'warn', `전체 백업이 ${full}일 전 것이야`, '그사이 아무도 기록을 안 적었다면 괜찮아. 아니면 서버를 확인해 줘.');
  else add('full', 'ok', '과제 기록을 날마다 통째로 백업해', `마지막 백업은 ${b.full.at}이야.`);
  if (typeof s.free === 'number' && s.free < 5) add('free', s.free < 1 ? 'bad' : 'warn', `서버의 남은 공간이 ${s.free}GB야`, '꽉 차면 아무도 기록을 적지 못해.');
  if (s.systems?.bad) add('systems', 'warn', `서버에서 이은 연결에 고칠 것이 ${s.systems.bad}개 있어`, '서버에서 python serve.py systems를 하면 무엇을 고칠지 알려 줘.');
  else if (s.systems?.count) add('systems', 'ok', `회사 시스템 ${s.systems.count}곳을 서버에서 이어 모두가 쓰고 있어`, '사람마다 열쇠를 넣지 않아도 돼.');
  const [mine, theirs] = [version, String(s.version || '')].map((v) => v.split('.').slice(0, 2).join('.'));
  if (mine && theirs && mine !== theirs) add('version', 'warn', `서버는 ${s.version}, 이 CE몽은 ${version}이야`, '둘을 같은 판으로 맞추면 새 기능을 모두 쓸 수 있어.');
  for (const h of BY_HAND) {
    const d = s.done?.[h.id];
    const old = d?.at ? days(d.at, now) : 0;
    if (!d) add(h.id, 'hand', h.title, h.text);
    else if (old > STALE_DAYS) add(h.id, 'hand', h.title, `${d.at}에 확인했어. 반년이 지났으니 한 번 더 봐 줘.`);
    else out.push({ id: h.id, how: 'ok', title: h.title, text: `${d.at}${d.by ? ` · ${d.by}` : ''}`, hand: true });
  }
  return out;
}

const until = (day) => { const [, m, d] = String(day).split('-').map(Number); return `${m}월 ${d}일`; };
const inviteText = ({ name, code, last, left }) => `[CE몽 초대장] ${name}\nCE몽의 대화창에 이 글을 그대로 붙여 넣으면 들어올 수 있어요.\n초대 코드: ${code}\n${until(last)}까지, ${left}명까지 쓸 수 있어요.`;
const keyText = ({ label, name, token }) => `[CE몽 초대장] ${label}${name ? ` · ${name}` : ''}\nCE몽의 대화창에 이 글을 그대로 붙여 넣으면 이어져요. 본인만 보게 해 주세요.\n들어오는 키: ${token}`;

// run과 act, state 따위는 org.js의 것이다
function createLead({ run, act, cache, alias, refresh, state, label, seatText, version = '', say = () => {} }) {
  const modern = () => state().v >= 2;
  const on = (fn) => async (...args) => { if (!modern()) await refresh(); return modern() ? fn(...args) : { ok: false, old: true, error: OLD }; };
  const text = (v) => ({ text: JSON.stringify(v) });
  const id = (v) => ({ id: String(v ?? '') });
  const rows = (r, each) => (r.ok === false ? r : { ok: true, items: (r.items || []).map(each) });
  async function look() {
    const r = await run('state');
    return r.ok === false ? r : { ok: true, auth: r.auth, items: gaps(r, { label, version }) };
  }
  return {
    // ── 초대 ──
    peek: on(async (code) => { const r = await run('join', text({ code: String(code), look: true })); return r.ok === false ? r : { ok: true, admin: r.admin === true, here: r.here === true, seated: r.seated === true, name: r.unit ? label(r.unit) : '' }; }),
    join: on(async ({ code, also }) => { const r = await act('join', text({ code: String(code), alias: alias(), also: also === true })); return r.ok ? { ok: true, admin: r.admin === true, name: r.unit ? label(r.unit) : '' } : r; }),
    codes: on(async () => {
      const r = await run('codes');
      if (r.ok === false) return r;
      const had = cache.meta('orgCodes', {}); // 코드의 원문은 만든 PC에만 있다. 서버는 섞은 값만 갖는다
      const kept = Object.fromEntries((r.items || []).filter((c) => had[c.id]).map((c) => [c.id, had[c.id]]));
      if (Object.keys(kept).length !== Object.keys(had).length) cache.setMeta('orgCodes', kept);
      return rows(r, (c) => ({ ...c, name: label(c.unit), last: until(c.until), ...(kept[c.id] ? { code: kept[c.id], text: inviteText({ name: label(c.unit), code: kept[c.id], last: c.until, left: c.left }) } : {}) }));
    }),
    code: on(async ({ unit, many, days: n }) => {
      const r = await run('code', text({ unit: String(unit), ...(Number.isInteger(many) ? { many } : {}), ...(Number.isInteger(n) ? { days: n } : {}) }));
      if (r.ok === false) return r;
      cache.setMeta('orgCodes', { ...cache.meta('orgCodes', {}), [r.id]: r.code });
      return { ok: true, id: r.id, code: r.code, name: label(unit), last: until(r.until), left: r.left, text: inviteText({ name: label(unit), code: r.code, last: r.until, left: r.left }) };
    }),
    uncode: on((x) => run('uncode', id(x))),
    // ── 자리 ──
    place: on(({ id: seat, unit, role }) => act('place', { ...id(seat), ...text({ unit: String(unit), role: String(role) }) })),
    next: on(({ id: seat, unit, word = '' }) => act('ask', text({ unit: String(unit), role: 'lead', for: String(seat), word: String(word).slice(0, 200) }), 'next')),
    // ── 관리자 ──
    admins: on(async () => rows(await run('admins'), (a) => a)),
    admin: on(({ id: who, name = '' }) => act('admin', { ...id(who), name: String(name).slice(0, 40) })),
    unadmin: on((x) => act('unadmin', id(x))),
    handover: on(({ id: who, leave }) => act('handover', { ...id(who), ...text({ leave: leave === true }) })),
    state: on(look),
    check: on(async ({ id: what, yes }) => { const r = await run('done', { ...id(what), text: yes === true ? 'yes' : '' }); return r.ok === false ? r : look(); }),
    log: on(async () => rows(await run('log'), (x) => ({ at: x.at, by: x.by || '', who: x.who || '', did: DID[x.do] || '바꿨어', place: [x.unit, x.role && x.role !== 'member' ? { lead: '조직장', staff: '스태프' }[x.role] : ''].filter(Boolean).join(' ') }))),
    // ── 키 ──
    keys: on(async () => rows(await run('keys'), (k) => k)),
    key: on(async ({ label: who, unit = '' }) => {
      const r = await act('key', text({ label: String(who || '').trim().slice(0, 40), unit: String(unit) }));
      return r.ok ? { ok: true, id: r.id, text: keyText({ label: String(who).trim(), name: unit ? label(unit) : '', token: r.token }) } : r;
    }),
    unkey: on((x) => act('unkey', id(x))),

    // 관리자에게 먼저 말해 줄 것. 하루에 한 번 보고, 말은 한 달에 한 번만 한다
    async nudge(now = new Date()) {
      const had = cache.meta('leadLook', {});
      if (!state().boss || !modern() || (had.at && now - Date.parse(had.at) < CHECK_MS)) return;
      if (!had.at) { cache.setMeta('leadLook', { at: now.toISOString() }); return; } // 막 관리자가 된 날에는 조르지 않는다
      const r = await look();
      if (!r.ok) return;
      const bad = r.items.find((x) => x.how === 'bad');
      const due = bad && (!had.said || days(had.said.slice(0, 10), now) >= SAY_DAYS);
      const told = due && say({ text: `${bad.title}. 자리를 비워도 괜찮게 같이 챙겨 둘까?`, open: 'manage' }) !== false;
      cache.setMeta('leadLook', { at: now.toISOString(), said: told ? now.toISOString() : had.said });
    },
    // 바뀐 것을 알리는 말. 내가 방금 한 일(mine)이면 말하지 않는다
    tell(before, next, mine) {
      if (!(next.v >= 2)) return;
      if (next.boss && before.v >= 2 && !before.boss && !mine) say({ event: 'cheer', text: '이제 관리자야! 팀 보관함에 "관리" 탭이 생겼어.', open: 'manage' });
      if (!before.on || !next.on) return;
      const known = new Set((before.came || []).map(([x]) => x));
      const came = before.came ? (next.came || []).filter(([x]) => !known.has(x)) : [];
      if (came.length) say({ text: came.length > 1 ? `초대 코드로 ${came.length}명이 들어왔어. 아는 분들인지 봐 줄래?` : `${came[0][1] || '새 사람'}님이 초대 코드로 ${label(came[0][2])}에 들어왔어.`, open: 'org' });
      if (mine || !(before.v >= 2)) return;
      const same = (a) => (b) => a.unit === b.unit && a.role === b.role;
      const asked = (s) => (before.asks || []).some(same(s));
      const got = (next.seats || []).filter((s) => !(before.seats || []).some(same(s)) && !asked(s));
      const lost = (before.seats || []).filter((s) => !(next.seats || []).some(same(s)));
      if (got.length) say({ event: 'news', text: `내 자리가 정해졌어. 이제 ${seatText(got[0])}야.`, open: 'org' });
      else if (lost.length && !(next.seats || []).length) say({ text: `${label(lost[0].unit) || '조직'} 자리가 거둬졌어. 지금은 내가 만든 과제만 보여.`, open: 'org' });
    }
  };
}
module.exports = { createLead, gaps, WHY, OLD };
