/* 동료 화면의 셈: 누구를 찾았는지, 방마다 무슨 말이 오갔는지. 그리지 않으므로 그대로 시험할 수 있다.
   방(room)은 저장하지 않는다. 내가 물은 것(sent)과 나에게 온 것(got)을 볼 때마다 사람별로 모은다. "모두에게" 물은 것은 방 하나에 모인다. */
(function (root) {
  'use strict';
  const ALL = 'all';
  const TINTS = 6;
  const { squash, wordsOf, has } = (typeof require === 'function' && require('../shared/seek')) || root.CEmongSeek;

  // 별명, 맡은 일과 조직, 알려 둔 것, 확인 번호에서 찾는다. 별명에 맞은 사람이 먼저
  function findPeople(people, query) {
    const words = wordsOf(query);
    if (!words.length) return people;
    const at = (p) => {
      const parts = [p.alias, [p.role, p.where].filter(Boolean).join(' '), [...(p.notes || []).flatMap((n) => [n.title, n.text]), p.number].join(' ')];
      return words.every((w) => has(parts[0], w)) ? 0 : words.every((w) => parts.slice(0, 2).some((t) => has(t, w))) ? 1 : words.every((w) => parts.some((t) => has(t, w))) ? 2 : 9;
    };
    return people.map((p) => ({ p, rank: at(p) })).filter((x) => x.rank < 9).sort((a, b) => a.rank - b.rank).map((x) => x.p);
  }

  const answered = (t) => Boolean(t.said || t.items?.length);
  // 방 목록. 말이 오간 방만, 마지막 말이 새것인 방부터
  function roomsOf({ people = [], sent = [], got = [] }) {
    const rooms = new Map();
    const room = (id, alias) => {
      if (!rooms.has(id)) { const p = people.find((x) => x.id === id) || null; rooms.set(id, { id, person: p, alias: p?.alias || alias, all: id === ALL, events: [], unread: 0 }); }
      return rooms.get(id);
    };
    for (const rec of sent) {
      const into = rec.wide ? [[room(ALL, '모두에게'), rec.to]] : rec.to.map((t) => [room(t.peer, t.alias), [t]]);
      for (const [r, to] of into) {
        r.events.push({ kind: 'ask', at: rec.at, id: rec.id, rec, t: rec.wide ? null : to[0] });
        for (const t of to) if (answered(t) || t.state === 'no') r.events.push({ kind: answered(t) ? 'answer' : 'no', at: t.when || rec.at, id: rec.id, rec, t });
        if (rec.fresh && to.some((t) => answered(t) || t.state === 'no')) r.unread += 1;
      }
    }
    for (const g of got) {
      const r = room(g.peer, g.alias);
      r.events.push({ kind: 'asked', at: g.at, id: g.id, g });
      if (g.state !== 'waiting') r.events.push({ kind: 'replied', at: g.done || g.at, id: g.id, g });
      else r.unread += 1;
    }
    const list = [...rooms.values()];
    for (const r of list) {
      r.events = r.events.map((e, i) => ({ e, i })).sort((a, b) => (a.e.at < b.e.at ? -1 : a.e.at > b.e.at ? 1 : a.i - b.i)).map((x) => x.e);
      // 답이 제 질문 바로 밑에 있지 않으면 무엇에 한 답인지 함께 보인다
      r.events.forEach((e, i) => { e.quote = !['ask', 'asked'].includes(e.kind) && r.events[i - 1]?.id !== e.id; });
      r.last = r.events.at(-1);
    }
    return list.sort((a, b) => (a.last.at < b.last.at ? 1 : a.last.at > b.last.at ? -1 : 0));
  }
  const oneLine = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  function lastText({ last, all }) {
    if (!last) return '';
    if (last.kind === 'answer') return `${all ? `${last.t.alias}: ` : ''}${oneLine(last.t.said) || `자료 · ${last.t.items[0].title}`}`;
    if (last.kind === 'no') return '지금은 알려 주기 어렵대.';
    if (last.kind === 'replied') return last.g.state === 'declined' ? '알려 주기 어렵다고 했어.' : `${last.g.by === 'person' ? '나' : 'CE몽'}: ${oneLine(last.g.said) || `자료 · ${(last.g.gave || [])[0] || ''}`}`;
    return `${last.kind === 'ask' ? '나: ' : ''}${oneLine(last.kind === 'ask' ? last.rec.q : last.g.q)}`;
  }
  const textOf = (e) => squash([e.rec?.q, e.g?.q, e.g?.said, ...(e.g?.gave || []), e.t?.said, ...(e.t?.items || []).flatMap((i) => [i.title, i.text])].filter(Boolean).join(' '));
  // 오간 말에서 찾는다. 방마다 가장 새로운 것 하나
  function findTalks(rooms, query) {
    const words = wordsOf(query);
    if (!words.length) return [];
    return rooms.map((room) => ({ room, event: room.events.findLast((e) => { const t = textOf(e); return words.every((w) => t.includes(w)); }) })).filter((x) => x.event);
  }

  const tintOf = (id) => [...String(id)].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 9973, 7) % TINTS; // 사람마다 늘 같은 색
  const lineOf = (p) => [p.where, p.role].filter(Boolean).join(' · ') || p.notes?.[0]?.title || '';

  const exported = { ALL, findPeople, roomsOf, lastText, findTalks, tintOf, lineOf, answered };
  if (root && typeof root === 'object') root.CEmongRooms = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
