/* 진짜 preload가 없을 때(브라우저로 index.html만 열어 화면을 다듬을 때) 쓰는 가짜 조직. 주소에 ?org=를 붙여 본다:
   none(자리 없음) wait(확인 기다림) member(담당자) lead(그룹장) boss(관리자) bare(막 켠 관리자) off(안 켠 관리자). 없으면 조직 기능이 없는 팀.
   &old를 붙이면 초대와 관리 탭이 없는 옛 서버, &keys를 붙이면 키로 들어오는 서버다 */
(function (root) {
  'use strict';
  if (!root.cemong || root.cemong.org) return;
  const params = new URLSearchParams(root.location?.search || '');
  const how = params.get('org');
  const modern = !params.has('old');
  const KIND = ['팀', '그룹', '파트'];
  const LEAD = ['팀장', '그룹장', '파트장'];
  let units = [['team', '공정팀', ''], ['g1', '1그룹', 'team'], ['pa', 'A파트', 'g1'], ['pb', 'B파트', 'g1'], ['g2', '2그룹', 'team'], ['pc', 'C파트', 'g2'], ['pd', 'D파트', 'g2']].map(([id, name, up]) => ({ id, name, up }));
  if (how === 'bare') units = units.slice(0, 1);
  const above = (id) => { const out = []; for (let u = units.find((x) => x.id === id); u; u = units.find((x) => x.id === u.up)) out.push(u); return out; };
  const label = (id) => { const line = above(id); return line.length > 2 ? `${line[1].name} ${line[0].name}` : line[0]?.name || ''; };
  const name = ({ unit, role }) => `${label(unit)} ${role === 'lead' ? LEAD[above(unit).length - 1] : role === 'staff' ? '스태프' : '담당자'}`;
  const boss = ['boss', 'bare', 'off'].includes(how);
  let seats = { member: [{ id: 's1', unit: 'pa', role: 'member' }], lead: [{ id: 's1', unit: 'g1', role: 'lead' }] }[how] || [];
  let asks = how === 'wait' ? [{ id: 'q0', unit: 'pa', role: 'member', to: 'pa' }] : [];
  let waiting = how === 'boss' || how === 'lead' ? [{ id: 'q1', login: 'hong.gd', alias: '식각 담당', unit: 'pa', role: 'member', word: '이번 달에 옮겨 왔어요', also: false, now: [] }] : [];
  if (how === 'boss') waiting.push({ id: 'q2', login: 'kim.cs', alias: '품질 담당', unit: 'g2', role: 'lead', word: '', also: true, now: ['2그룹 C파트 담당자'] }, { id: 'q3', login: 'lee.mj', alias: '계측 담당', unit: 'pa', role: 'member', word: '', also: false, now: [], due: false, by: '' });
  let people = [['공정 담당', 'pa', 'lead'], ['설비 담당', 'pa', 'member'], ['수율 담당', 'pb', 'member'], ['', 'pb', 'member'], ['품질 담당', 'pc', 'member'], ['기획 담당', 'team', 'staff']].map(([alias, unit, role], i) => ({ id: `p${i}`, alias, unit, role, boss: false, via: i === 2 ? 'code' : undefined }));
  if (how === 'bare') people = [];
  if (how === 'lead') people = people.filter((p) => p.role === 'member' && above(p.unit).some((u) => u.id === 'g1'));
  const ok = (more) => ({ ok: true, ...more });
  const heads = () => Object.fromEntries(units.map((u) => [u.id, people.filter((p) => p.unit === u.id && p.role === 'lead').map((p) => p.alias)]).filter(([, x]) => x.length));
  let admins = [{ id: 'a1', alias: '공정 담당', at: '', from: 'config', me: true }, ...(how === 'boss' ? [{ id: 'a2', alias: '기획 담당', at: '2027-01-02', from: 'app', me: false }] : [])];
  let codes = [], keys = [{ id: 'k1', label: '공정 담당', at: '2027-01-02T00:00:00Z', me: true }, { id: 'k2', label: '설비 담당', at: '2027-01-03T00:00:00Z', me: false }];
  const marks = { server: true };
  const places = how === 'boss' || how === 'lead' ? { p1: 'pa', p2: 'pb', p3: how === 'boss' ? 'pc' : 'g1', p4: 'pb' } : {};
  const choices = () => { const out = new Map(); for (const s of seats) for (const u of [...above(s.unit), ...(s.role === 'member' ? [] : units.filter((x) => above(x.id).some((y) => y.id === s.unit)))]) out.set(u.id, u); return (out.size || !boss ? [...out.values()] : units).map((u) => ({ id: u.id, name: label(u.id), kind: KIND[above(u.id).length - 1] })); };
  root.cemong.org = {
    async view() {
      if (!how) return { ok: false, off: true, error: '조직별로 나눠 보기는 사내 Flask 서버의 새 판에서만 돼.' };
      if (how === 'off') return ok({ on: false, boss, modern });
      return ok({ on: true, boss, modern, ...(modern ? { heads: heads(), bosses: admins.map((a) => a.alias) } : {}), units: units.map((u) => ({ ...u, kind: KIND[above(u.id).length - 1], lead: LEAD[above(u.id).length - 1] })), seats: seats.map((s) => ({ ...s, name: name(s) })), asks: asks.map((a) => ({ ...a, name: name(a), toName: a.to ? label(a.to) : '' })),
        leads: seats.filter((s) => s.role === 'lead').map((s) => s.unit), waiting: waiting.filter((a) => a.due !== false).length, choices: choices() });
    },
    async ask(p) { if (boss) { seats = [...(p.also ? seats : []), { id: `s${Date.now()}`, unit: p.unit, role: p.role }]; return ok({ done: true }); } asks = [{ id: `q${Date.now()}`, unit: p.unit, role: p.role, to: p.role === 'member' && heads()[p.unit] ? p.unit : '' }]; return ok({ done: false }); },
    async cancel(id) { asks = asks.filter((a) => a.id !== id); return ok(); },
    asks: async () => ok({ items: waiting.map((a) => ({ ...a, due: a.due !== false, name: name(a) })) }),
    async answer(id, yes) { const a = waiting.find((x) => x.id === id); waiting = waiting.filter((x) => x !== a); if (yes) people.push({ id: `p${Date.now()}`, alias: a.alias, unit: a.unit, role: a.role }); return ok(); },
    people: async () => ok({ items: people.map((p) => ({ ...p, name: name(p) })) }),
    async remove(id) { people = people.filter((p) => p.id !== id); seats = seats.filter((s) => s.id !== id); return ok(); },
    async units(list) { if (list.some((u) => !u.name.trim())) return { ok: false, error: '조직도를 저장하지 못했어. 이름이 비었거나 같은 곳에 같은 이름이 있는지 봐 줘.' }; units = list; return ok(); },
    async place(id) { return ok({ id, place: { ...this.placeOf(id), name: '' } }); },
    async move(id, to) { places[id] = to; return ok(); },
    placeOf: (id) => (!how || how === 'off' ? null : { id: places[id] || (seats[0]?.unit ?? (boss ? 'pa' : '')), can: id !== 'p2' }) // 가짜 과제 장부(mock-ledger.js)가 쓴다
  };
  // 초대, 관리자, 넘기기(app/main/ledger/lead.js의 모양 그대로)
  const last = '1월 15일';
  const row = (id, tone, title, text, more) => ({ id, how: tone, title, text, ...more });
  root.cemong.lead = {
    async peek(code) { return /^CE-?(?!00000)/i.test(code) ? ok({ admin: false, here: false, seated: seats.length > 0, name: label('pa') }) : { ok: false, error: '그런 초대 코드가 없거나 기한이 지났어. 초대한 분께 새 코드를 부탁해 줘.' }; },
    async join({ also }) { seats = [...(also ? seats : []), { id: `s${Date.now()}`, unit: 'pa', role: 'member' }]; asks = []; return ok({ admin: false, name: label('pa') }); },
    codes: async () => ok({ items: codes.map((c) => ({ ...c, name: label(c.unit) })) }),
    async code({ unit, many }) { const c = { id: `c${codes.length}`, unit, code: 'CE-7KQ2M-W4XHP', last, left: many, me: true, by: '', text: `[CE몽 초대장] ${label(unit)}` }; codes.push(c); return ok({ ...c, name: label(unit) }); },
    async uncode(id) { codes = codes.filter((c) => c.id !== id); return ok(); },
    async place({ id, unit, role }) { Object.assign(people.find((p) => p.id === id), { unit, role }); return ok(); },
    async next() { return ok(); },
    admins: async () => ok({ items: admins }),
    async admin({ id, name: alias }) { const p = people.find((x) => x.id === id); if (p) p.boss = true; admins.push({ id: `a-${id}`, alias, at: '2027-01-05', from: 'app', me: false }); return ok(); },
    async unadmin(id) { admins = admins.filter((a) => a.id !== id); return ok(); },
    async handover({ id, leave }) { const p = people.find((x) => x.id === id); await this.admin({ id, name: p.alias }); if (leave) admins = admins.filter((a) => !a.me); return ok(); },
    async state() {
      const none = units.filter((u) => !heads()[u.id]).map((u) => label(u.id));
      const hand = [['paper', '인계서를 만들어 팀이 아는 곳에 뒀어', '서버의 폴더에서 handover.cmd를 열면 지금 사정에 맞춰 저절로 만들어 줘.'], ['server', '서버를 켜고 끄는 법을 두 사람이 알아', '다른 사람이 직접 한 번 껐다 켜 보면 확실해.'], ['key', '새 버전에 서명하는 열쇠를 두 사람이 맡았어', '열쇠가 하나뿐이면 그 사람이 떠난 뒤에 새 버전을 내보낼 수 없어. release.cmd trust로 한 사람을 더해.'], ['kit', '개발 키트와 소스의 사본이 팀 저장소에 있어', '한 사람의 PC에만 있으면 그 PC와 함께 사라져.']];
      return ok({ auth: params.has('keys') ? 'token' : 'proxy', items: [
        admins.length > 1 ? row('admins', 'ok', `관리자가 ${admins.length}명이야`, '한 분이 자리를 비워도 다른 분이 이어서 해.') : row('admins', 'bad', '관리자가 한 명뿐이야', '그 한 명이 자리를 비우면 조직장을 정하거나 신청에 답할 사람이 없어. 한 명 더 정해 줘.', { go: 'admin' }),
        ...(how === 'off' ? [] : none.length ? [row('heads', 'warn', `장이 없는 조직이 ${none.length}곳이야`, `${none.slice(0, 4).join(', ')}. 그곳의 신청은 위의 장이나 관리자에게 가.`, { go: 'org' })] : [row('heads', 'ok', '조직마다 장이 있어', '신청을 가까운 장이 바로 확인해.')]),
        row('small', 'ok', '자리와 관리자 명단을 날마다 백업해', '마지막 백업은 2027-01-05이야. 서버가 저절로 해.'), row('full', 'bad', '과제 기록의 백업 자리를 안 정했어', '저장 폴더가 통째로 사라지면 기록을 되살릴 수 없어. 서버의 config.json에 backupDir(다른 디스크의 폴더)를 적고 다시 켜 줘.'),
        ...hand.map(([id, title, text]) => (marks[id] ? row(id, 'ok', title, '2027-01-05 · 공정 담당', { hand: true }) : row(id, 'hand', title, text)))] });
    },
    async check(id, yes) { marks[id] = yes; return this.state(); },
    log: async () => ok({ items: [['admin', '관리자로 정했어', '기획 담당', ''], ['place', '자리를 정했어', '공정 담당', '1그룹 A파트 조직장'], ['code', '초대 코드를 만들었어', '', '1그룹 A파트'], ['join', '초대 코드로 들어왔어', '수율 담당', '1그룹 B파트']].map(([, did, who, place], i) => ({ at: `2027-01-0${5 - i}T0${i}:20Z`, by: i === 3 ? '' : '공정 담당', who, did, place })) }),
    keys: async () => ok({ items: keys }),
    async key({ label: who, unit }) { keys.push({ id: `k${keys.length + 1}`, label: who, at: '2027-01-05T00:00:00Z', me: false }); return ok({ text: `[CE몽 초대장] ${who}${unit ? ` · ${label(unit)}` : ''}` }); },
    async unkey(id) { keys = keys.filter((k) => k.id !== id); return ok(); }
  };
  if (!modern) delete root.cemong.lead;
})(window);
