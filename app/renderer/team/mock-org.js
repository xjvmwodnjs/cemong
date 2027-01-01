/* 진짜 preload가 없을 때(브라우저로 index.html만 열어 화면을 다듬을 때) 쓰는 가짜 조직. 주소에 ?org=를 붙여 본다:
   none(자리 없음) wait(확인 기다림) member(담당자) lead(그룹장) boss(중앙 담당자) bare(막 켠 중앙 담당자) off(안 켠 중앙 담당자). 없으면 조직 기능이 없는 팀 */
(function (root) {
  'use strict';
  if (!root.cemong || root.cemong.org) return;
  const how = new URLSearchParams(root.location?.search || '').get('org');
  const KIND = ['팀', '그룹', '파트'];
  const LEAD = ['팀장', '그룹장', '파트장'];
  let units = [['team', '공정팀', ''], ['g1', '1그룹', 'team'], ['pa', 'A파트', 'g1'], ['pb', 'B파트', 'g1'], ['g2', '2그룹', 'team'], ['pc', 'C파트', 'g2'], ['pd', 'D파트', 'g2']].map(([id, name, up]) => ({ id, name, up }));
  if (how === 'bare') units = units.slice(0, 1);
  const above = (id) => { const out = []; for (let u = units.find((x) => x.id === id); u; u = units.find((x) => x.id === u.up)) out.push(u); return out; };
  const label = (id) => { const line = above(id); return line.length > 2 ? `${line[1].name} ${line[0].name}` : line[0]?.name || ''; };
  const name = ({ unit, role }) => `${label(unit)} ${role === 'lead' ? LEAD[above(unit).length - 1] : role === 'staff' ? '스태프' : '담당자'}`;
  const boss = ['boss', 'bare', 'off'].includes(how);
  let seats = { member: [{ id: 's1', unit: 'pa', role: 'member' }], lead: [{ id: 's1', unit: 'g1', role: 'lead' }] }[how] || [];
  let asks = how === 'wait' ? [{ id: 'q0', unit: 'pa', role: 'member' }] : [];
  let waiting = how === 'boss' || how === 'lead' ? [{ id: 'q1', login: 'hong.gd', alias: '식각 담당', unit: 'pa', role: 'member', word: '이번 달에 옮겨 왔어요', also: false, now: [] }] : [];
  if (how === 'boss') waiting.push({ id: 'q2', login: 'kim.cs', alias: '품질 담당', unit: 'g2', role: 'lead', word: '', also: true, now: ['2그룹 C파트 담당자'] });
  let people = [['공정 담당', 'pa', 'lead'], ['설비 담당', 'pa', 'member'], ['수율 담당', 'pb', 'member'], ['', 'pb', 'member'], ['품질 담당', 'pc', 'member'], ['기획 담당', 'team', 'staff']].map(([alias, unit, role], i) => ({ id: `p${i}`, alias, unit, role }));
  if (how === 'bare') people = [];
  if (how === 'lead') people = people.filter((p) => p.role === 'member' && above(p.unit).some((u) => u.id === 'g1'));
  const ok = (more) => ({ ok: true, ...more });
  const places = {};
  const choices = () => { const out = new Map(); for (const s of seats) for (const u of [...above(s.unit), ...(s.role === 'member' ? [] : units.filter((x) => above(x.id).some((y) => y.id === s.unit)))]) out.set(u.id, u); return (out.size || !boss ? [...out.values()] : units).map((u) => ({ id: u.id, name: label(u.id), kind: KIND[above(u.id).length - 1] })); };
  root.cemong.org = {
    async view() {
      if (!how) return { ok: false, off: true, error: '조직별로 나눠 보기는 사내 Flask 서버의 새 판에서만 돼.' };
      if (how === 'off') return ok({ on: false, boss });
      return ok({ on: true, boss, units: units.map((u) => ({ ...u, kind: KIND[above(u.id).length - 1], lead: LEAD[above(u.id).length - 1] })), seats: seats.map((s) => ({ ...s, name: name(s) })), asks: asks.map((a) => ({ ...a, name: name(a) })),
        leads: seats.filter((s) => s.role === 'lead').map((s) => s.unit), waiting: waiting.length, choices: choices() });
    },
    async ask(p) { asks = [{ id: `q${Date.now()}`, unit: p.unit, role: p.role }]; return ok(); },
    async cancel(id) { asks = asks.filter((a) => a.id !== id); return ok(); },
    asks: async () => ok({ items: waiting.map((a) => ({ ...a, name: name(a) })) }),
    async answer(id, yes) { const a = waiting.find((x) => x.id === id); waiting = waiting.filter((x) => x !== a); if (yes) people.push({ id: `p${Date.now()}`, alias: a.alias, unit: a.unit, role: a.role }); return ok(); },
    people: async () => ok({ items: people.map((p) => ({ ...p, name: name(p) })) }),
    async remove(id) { people = people.filter((p) => p.id !== id); return ok(); },
    async units(list) { if (list.some((u) => !u.name.trim())) return { ok: false, error: '조직도를 저장하지 못했어. 이름이 비었거나 같은 곳에 같은 이름이 있는지 봐 줘.' }; units = list; return ok(); },
    async place(id) { return ok({ id, place: { ...this.placeOf(id), name: '' } }); },
    async move(id, to) { places[id] = to; return ok(); },
    placeOf: (id) => (!how || how === 'off' ? null : { id: places[id] || (seats[0]?.unit ?? (boss ? 'pa' : '')), can: id !== 'p2' }) // 가짜 과제 장부(mock-ledger.js)가 쓴다
  };
})(window);
