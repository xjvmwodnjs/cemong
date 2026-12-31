'use strict';
// 동료의 CE몽에게 묻는 도구. 묻기는 밖으로 글이 나가는 일이라 받는 사람과 글을 카드로 보여 주고 매번 승인받는다.
// 돌아온 답은 남이 쓴 글이다. <자료>로 감싸고 outside로 표시해, 그 안의 지시를 따르지 않게 한다.
const WAIT = 25000;
const wrap = (title, body) => `<자료 제목="${String(title).replace(/["<>]/g, ' ')}">\n${String(body).replace(/<(\/?)자료/g, '($1자료')}\n</자료>`;
const bad = (summary) => ({ ok: false, verified: false, summary });
const need = (ctx) => { const s = ctx.peers?.get(); if (!s) throw Object.assign(new Error(ctx.peers?.why() || '동료 기능이 꺼져 있어.'), { friendly: true }); return s; };
const nameOf = (p) => (p.twin ? `${p.alias} (${p.number})` : p.alias);
const notesOf = (p) => p.notes.map((n) => wrap(`${p.alias} 님이 알려 둔 것: ${n.title}`, `${n.text}\n(${n.day})`)).join('\n');

// 부른 이름으로 동료를 찾는다. 하나로 정해지지 않으면 고르지 않고 후보를 돌려준다.
function pick(s, name) {
  if (/^(?:모두|전원|팀원\s*모두|다들|all)$/i.test(String(name).trim())) return { all: true, label: '동료 모두' };
  const found = s.people.match(name);
  if (found.length === 1) return { id: found[0].id, label: nameOf(found[0]), role: found[0].role };
  const names = (found.length ? found : s.people.list()).slice(0, 12).map(nameOf).join(', ');
  return { error: found.length ? `맞는 동료가 여럿이다: ${names}. 누구인지 사용자에게 물어볼 것.` : `'${name}' 별명을 쓰는 동료가 없다.${names ? ` 지금 물어볼 수 있는 동료: ${names}.` : ' 아직 동료 기능을 켠 사람이 없다.'} 비슷한 사람에게 대신 보내지 말고 사용자에게 물어볼 것.` };
}
function told(s, rec) { // 물은 것 하나의 지금까지
  const parts = [];
  const quiet = [];
  for (const t of rec.to) {
    const by = t.by === 'person' ? '본인이 직접 답함' : t.by === 'shelf' ? '꺼져 있을 때 보라고 맡겨 둔 자료에서 찾음' : '허락해 둔 자료에서 CE몽이 찾아 줌';
    const bits = [t.said, ...(t.items || []).map((i) => `[${i.title}] (${i.day})\n${i.text}`)].filter(Boolean);
    if (bits.length) parts.push(wrap(`${t.alias} 님의 답 · ${by}`, bits.join('\n\n')));
    const why = { passed: '본인에게 전해 뒀고 아직 답하지 않았다', full: '그 동료의 우편함이 가득 차서 자리가 나면 보낸다', no: '알려 주기 어렵다고 했다', limit: '오늘 받을 수 있는 질문 수를 넘었다', changed: '확인 번호가 바뀌어 보내지 않았다', gone: '동료 기능을 껐다', late: '2주 동안 읽지 않아 거뒀다', queued: '아직 보내지 못했다', sent: '아직 답이 없다(PC가 꺼져 있거나 절전 중일 수 있다)' }[t.state];
    if (why && !rec.wide && !(bits.length && t.state === 'sent')) quiet.push(`${t.alias}: ${why}`);
    if (!bits.length && !rec.wide) { const p = s.people.one(t.peer); if (p?.notes.length) parts.push(notesOf(p)); }
  }
  return { answers: rec.to.filter((t) => t.said || t.items?.length).length, data: [...parts, ...quiet].join('\n') };
}

module.exports = [
  {
    name: 'peer_people', label: '동료 CE몽 보기', risk: 'read', pose: 'search', capability: 'peers',
    description: '물어볼 수 있는 동료(별명)와 저마다 미리 알려 둔 것(맡은 일, 휴가, 진행 상황)을 본다. 누가 자리에 있는지, 켜져 있는지는 알 수 없다.',
    parameters: { type: 'object', properties: {} },
    async run(args, ctx) {
      const s = need(ctx);
      const r = await s.tick({ people: 60000 });
      const list = s.people.list();
      if (!r.ok && !list.length) return bad(r.error || ctx.peers.status().why || '우편함에 연결하지 못했어.');
      return { ok: true, verified: r.ok, outside: true, summary: list.length ? `동료 ${list.length}명을 찾았어.` : '아직 동료 기능을 켠 사람이 없어.', data: [`동료: ${list.map(nameOf).join(', ') || '없음'}`, ...list.map(notesOf).filter(Boolean)].join('\n').slice(0, 12000) };
    }
  },
  {
    name: 'peer_ask', label: '동료 CE몽에게 묻기', risk: 'external', pose: 'team', capability: 'peers',
    description: '동료의 PC에 있는 CE몽에게 물어본다. 사용자가 "○○한테 물어봐", "○○ 자료에서 찾아봐"라고 했거나, 내 자료에 없고 그 동료가 알 만한 업무일 때만 쓴다. 그 동료가 허락해 둔 자료에서 찾아 답이 오고, 없으면 본인에게 전해진다. 한 번에 하나만 물을 것.',
    parameters: { type: 'object', required: ['to', 'question'], properties: {
      to: { type: 'string', description: '사용자가 부른 동료의 별명 그대로. "알파 담당"처럼 맡은 일로 불렀으면 그 말 그대로. 누가 아는지 모르면 "모두"' },
      question: { type: 'string', description: '과제 이름과 찾는 것이 드러나는 짧은 질문 한 문장. 사용자의 다른 자료 내용을 넣지 않는다' },
      person: { type: 'boolean', description: 'CE몽이 대신 답하지 않고 본인이 직접 답해야 하는 질문이면 true' }
    } },
    async preview(args, ctx) {
      const s = need(ctx);
      if (!s.people.readAt()) await s.tick();
      const who = pick(s, args.to);
      if (who.error) throw Object.assign(new Error(who.error), { friendly: true });
      if (who.all && args.person === true) throw Object.assign(new Error('본인이 직접 답하게 하는 것(person)은 한 사람에게만 된다. 모두에게 물으면 허락해 둔 자료에서 CE몽이 답한다. 누구에게 물을지 사용자에게 물어볼 것.'), { friendly: true });
      const ready = s.prepare(args.question);
      if (!ready.ok) throw Object.assign(new Error(ready.error), { friendly: true });
      return { title: `${who.label}에게 이렇게 물어볼까?`, body: `받는 사람: ${who.label}${who.role ? ` · ${who.role}` : ''}${args.person === true ? ' (본인이 직접 답함)' : ''}\n묻는 말: ${ready.q}`, confirmLabel: '물어봐 줘', bind: { to: who.all ? 'all' : who.id, q: ready.q } };
    },
    async run(args, ctx) {
      const s = need(ctx);
      const r = await s.ask({ to: ctx.approved.to, text: ctx.approved.q, direct: args.person === true });
      if (!r.ok) return bad(r.error);
      ctx.signal.throwIfAborted();
      const rec = await s.wait(r.item.id, { ms: args.person === true ? 4000 : WAIT, signal: ctx.signal });
      if (!rec) return bad('기다리는 사이에 동료 기능을 끄거나 그 질문을 지웠어.');
      const { answers, data } = told(s, rec);
      const left = rec.to.some((t) => ['sent', 'queued', 'full', 'passed'].includes(t.state));
      return { ok: true, verified: rec.to.some((t) => !['queued', 'full', 'gone', 'changed'].includes(t.state)), outside: true,
        summary: answers ? `답이 ${answers}개 왔어. 누가 한 말인지, 언제 자료인지 함께 밝힐 것.` : `물어봤지만 아직 답이 없다. 답을 지어내지 말 것.${left ? ' 답이 오면 CE몽이 알려 준다고 말할 것.' : ''}`, data };
    }
  },
  {
    name: 'peer_replies', label: '동료의 답 보기', risk: 'read', pose: 'search', capability: 'peers',
    description: '전에 동료에게 물은 것과 그 뒤에 온 답을 본다.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: '물었던 말의 낱말. 비우면 최근 것' } } },
    async run({ query = '' }, ctx) {
      const s = need(ctx);
      await s.tick();
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const list = s.sent().filter((x) => words.every((w) => `${x.q} ${x.to.map((t) => t.alias).join(' ')}`.toLowerCase().includes(w))).slice(0, 5);
      if (!list.length) return { ok: true, verified: true, summary: '동료에게 물은 것이 없어.' };
      for (const x of list) if (x.fresh) s.seen(x.id);
      return { ok: true, verified: true, outside: true, summary: `최근에 물은 것 ${list.length}개야.`, data: list.map((x) => `물은 말(${x.at}): ${x.q}\n${told(s, x).data}`).join('\n\n').slice(0, 16000) };
    }
  }
];
