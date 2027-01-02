'use strict';
// 동료가 물었을 때 무엇까지 답해도 되는지를 대화로 정하는 도구. 여는 일은 무엇이 누구에게 열리는지 카드로 보여 주고 매번 승인받는다.
// 닫는 일(말하지 않기)은 밖으로 나가는 것이 없으므로 바로 한다. 실제로 지키는 곳은 peers/share.js와 peers/allow.js다.
const need = (ctx) => { const s = ctx.peers?.get(); if (!s) throw Object.assign(new Error(ctx.peers?.why() || '동료 기능이 꺼져 있어.'), { friendly: true }); return s; };
const stop = (message) => { throw Object.assign(new Error(message), { friendly: true }); };
const wrap = (title, body) => `<자료 제목="${title}">\n${String(body).replace(/<(\/?)자료/g, '($1자료')}\n</자료>`;
const ALL = /^(?:모두|전원|전부|다|다들|팀\s*전체|팀원\s*모두|동료\s*모두|담당자들?|다른\s*담당자들?|누구나|all)$/i;
const SHOW = 12;

const nameOf = (s, id) => s.people.one(id)?.alias || '지금은 안 보이는 사람';
const teamName = (ctx, unit) => ctx.peers.team?.()?.label(unit) || '없어진 조직';
const whoText = (ctx, s, a) => (a.all ? '동료 모두' : [a.unit ? `${teamName(ctx, a.unit)} 사람` : '', ...(a.to || []).map((id) => nameOf(s, id))].filter(Boolean).join(', '));
const asking = (ctx) => ctx.peers.status().reply === 'ask'; // 답하기 전에 매번 먼저 묻는 설정인가
const line = (x) => `- ${x.title}${x.record ? ' [과제 기록]' : ''}${x.day ? ` (${x.day})` : ''}`;

// 말로 부른 사람들. 하나로 정해지지 않으면 고르지 않고 되묻게 한다
function audience(ctx, s, text) {
  const said = String(text).trim();
  if (ALL.test(said)) return { all: true, to: [], unit: '' };
  const org = ctx.peers.team?.();
  const unit = org?.on() ? org.find(said) : null;
  if (unit) return { all: false, to: [], unit: unit.id };
  if (/^(?:우리|같은)\s*(?:팀|그룹|파트)/.test(said)) stop(org?.on() ? '사용자에게 아직 조직 자리가 없어서 "우리 파트"를 알 수 없다. 팀 보관함의 조직 탭에서 자리를 신청하라고 하거나, 동료 별명으로 고르게 할 것.' : '이 팀은 조직을 나눠 두지 않아서 파트로 고를 수 없다. 동료 모두인지, 어느 동료(별명)인지 사용자에게 물어볼 것.');
  const to = [];
  for (const name of said.split(/[,、]|\s+(?:그리고|및)\s+/).map((x) => x.trim()).filter(Boolean)) {
    const found = s.people.match(name);
    if (found.length !== 1) stop(found.length ? `'${name}'에 맞는 동료가 여럿이다: ${found.slice(0, 8).map((p) => (p.twin ? `${p.alias} (${p.number})` : p.alias)).join(', ')}. 누구인지 사용자에게 물어볼 것.` : `'${name}' 별명을 쓰는 동료가 없다. 누구에게 열지 사용자에게 물어볼 것.`);
    to.push(found[0].id);
  }
  return to.length ? { all: false, to, unit: '' } : stop('누구에게 열지 사용자에게 물어볼 것.');
}
// 자료 하나를 찾는다. 번호(id)가 있으면 그것, 없으면 제목으로
function paper(s, what) {
  const exact = s.share.papers.get(what);
  if (exact) return exact;
  const found = s.share.look(what, 8);
  const same = found.filter((x) => x.title.trim().toLowerCase() === what.trim().toLowerCase());
  const one = same.length === 1 ? same[0] : found.length === 1 ? found[0] : null;
  if (one) return s.share.papers.get(one.id);
  return stop(found.length ? `맞는 것이 여럿이다. 어느 것인지 사용자에게 물어볼 것:\n${found.map((x) => `${line(x)} id=${x.id}`).join('\n')}` : `'${what}'에 맞는 자료나 내가 적은 기록이 없다. 제목을 다시 물어볼 것.`);
}

module.exports = [
  {
    name: 'peer_shared', label: '동료에게 답해도 되는 것 보기', risk: 'read', pose: 'team', capability: 'peers',
    description: '동료의 CE몽이 물었을 때 내가 대신 답해도 되는 것이 무엇인지 본다. 열어 둔 주제와 자료, 말하지 않기로 한 것, 아직 사용자에게 물어보지 못한 자료가 나온다. "동료한테 뭐까지 보여?"라고 물으면 쓴다.',
    parameters: { type: 'object', properties: {} },
    async run(args, ctx) {
      const s = need(ctx);
      const { share } = s;
      const list = share.allow.list();
      const part = (title, rows) => (rows.length ? `${title}\n${rows.join('\n')}` : '');
      const body = [
        part('열어 둔 주제(이 낱말이 든 내 자료):', share.topics().map((t) => `- ${t.words.join(', ')} → ${whoText(ctx, s, t)}${t.on === false ? ' (잠시 멈춤)' : ''}`)),
        part('열어 둔 자료:', list.filter((x) => x.state === 'yes').map((x) => `${line(x)} → ${whoText(ctx, s, x)}${x.changed ? ' (그 뒤에 글이 바뀌어 멈춤)' : x.word ? ` (말하지 않을 낱말 '${x.word}'이 있어 멈춤)` : ''}`)),
        part('누구나 읽는, 미리 알려 둔 것:', share.notes().map((n) => `- ${n.title}`)),
        part('말하지 않을 낱말:', share.allow.hushed().map((h) => `- ${h.word}`)),
        part('말하지 않기로 한 자료:', list.filter((x) => x.state === 'no').slice(0, 20).map(line)),
        part('사용자에게 아직 못 물어본 자료(다른 담당자들에게 보여도 되는지):', list.filter((x) => x.state === 'ask').map((x) => `${line(x)} id=${x.id}`))
      ].filter(Boolean).join('\n\n');
      const ask = list.some((x) => x.state === 'ask') ? ' 아직 못 물어본 자료를 하나씩 물어보고, 좋다고 하면 peer_allow로 열 것.' : '';
      return { ok: true, verified: true, summary: body ? `지금 동료에게 답해도 되는 것을 모았어.${ask}` : '아직 아무것도 열지 않았다. 동료가 물으면 모두 사용자에게 먼저 물어본다.', data: body ? wrap('동료에게 답해도 되는 것', body.slice(0, 12000)) : undefined };
    }
  },
  {
    name: 'peer_allow', label: '동료에게 답해도 되는 것 정하기', risk: 'external', pose: 'team', capability: 'peers',
    description: '동료의 CE몽이 물었을 때 내가 대신 답해도 되는 것을 연다. "알파는 팀 전체에 알려 줘도 돼", "이건 우리 파트만 보여 줘"라고 하면 쓴다. 대화하다가 팀 모두가 알아도 될 공지·안내·표준으로 보이는 자료가 있으면 이 도구로 물어봐도 된다(카드가 사용자에게 묻는다). 고객이나 과제의 자료는 사용자가 먼저 말했을 때만 쓴다. 한 번에 하나만.',
    parameters: { type: 'object', required: ['what', 'by', 'to'], properties: {
      what: { type: 'string', description: 'by가 word면 자료에 나오는 과제나 제품 이름(쉼표로 5개까지). item이면 자료의 제목이나 id' },
      by: { type: 'string', enum: ['word', 'item'], description: 'word: 그 낱말이 든 자료 모두, 앞으로 생기는 것도. item: 그 자료 하나만' },
      to: { type: 'string', description: '사용자가 말한 그대로. "모두", "우리 파트", "우리 그룹", 조직 이름, 동료 별명(쉼표로 여럿)' },
      away: { type: 'boolean', description: '내 PC가 꺼져 있어도 답하게 하라고 했으면 true' }
    } },
    async preview(args, ctx) {
      const s = need(ctx);
      if (!s.people.readAt()) await s.tick();
      const who = audience(ctx, s, args.to);
      const label = whoText(ctx, s, who);
      const away = args.away === true && !s.share.allow.unitOnly(who);
      const rest = `\n\n${asking(ctx) ? '지금은 답하기 전에 매번 나에게 먼저 묻는 설정이라, 열어 둬도 먼저 물어봐. ' : away ? '내 PC가 꺼져 있어도 답해. ' : args.away === true ? '조직에게 연 것은 내 PC가 켜져 있을 때만 답해. ' : ''}이름과 연락처는 빼고, 물어본 것에 맞는 부분만 나가.`;
      const title = who.all ? '이거 다른 담당자들한테 보여도 될까?' : `이거 ${label}에게 보여도 될까?`;
      const org = ctx.peers.team?.();
      const count = who.unit ? org.members(who.unit).filter((id) => s.people.one(id)).length : 0;
      const head = `누구에게: ${label}${who.unit ? ` (지금 동료 기능을 켠 사람 ${count}명)` : ''}`;
      if (args.by === 'item') {
        const d = paper(s, args.what);
        const out = s.share.peek(d.id);
        if (!out) stop('사적인 내용이라 동료에게 보여 줄 수 없는 자료다. 그렇게 말할 것.');
        const word = s.share.allow.wordIn(d);
        if (word) stop(`이 자료에는 말하지 않기로 한 낱말 '${word}'이 들어 있다. 그것부터 풀지 사용자에게 물어볼 것.`);
        const was = s.share.allow.list().find((x) => x.id === d.id);
        const now = was?.state === 'yes' ? `\n지금은 ${whoText(ctx, s, was)}에게 열려 있고, 이것으로 바뀌어.` : was?.state === 'no' ? '\n전에 말하지 않기로 했던 자료야.' : '';
        return { title, must: true, body: `${head}\n자료 하나: ${d.title}${d.record ? ' (내가 적은 과제 기록)' : ''}${now}\n\n나가는 글:\n${out.text.slice(0, 1500)}${out.text.length > 1500 ? `…\n\n긴 자료라 앞부분만 보여 줬어(전체 ${out.more ? '아주 긺' : `${out.text.length.toLocaleString('ko-KR')}자`}). 뒤쪽도 물어본 것에 맞으면 나가. 전부 보려면 팀 보관함의 동료 탭, 내 프로필에서 골라 줘.` : ''}${rest}`, confirmLabel: '보여도 돼', bind: { place: ctx.peers.place(), item: d.id, seen: out.mark, who, label, away } };
      }
      let look = s.share.preview({ words: args.what, records: true });
      if (!look.words.length) stop('과제나 제품 이름처럼 자료에 나오는 낱말이 필요하다. 사용자에게 물어볼 것.');
      // 말하지 않을 낱말은 누구에게나 막는 것이다. 한 사람에게 열려고 풀면 다른 사람에게 열어 둔 것까지 나가므로 여기서 풀지 않고, 그 낱말은 빼고 연다
      const quiet = look.words.filter((w) => s.share.allow.hushed().some((h) => w.toLowerCase().includes(h.word.toLowerCase())));
      if (quiet.length === look.words.length) stop(`'${quiet.join("', '")}'은(는) 누구에게도 말하지 않기로 한 낱말이라 열어도 나가지 않는다. 풀면 다른 사람에게 열어 둔 주제에서도 그 자료가 나갈 수 있다. 그래도 열려면 팀 보관함의 동료 탭, 내 프로필의 "말하지 않을 것"에서 먼저 직접 풀어야 한다고 사용자에게 말할 것.`);
      if (quiet.length) look = s.share.preview({ words: look.words.filter((w) => !quiet.includes(w)), records: true });
      const same = (t) => t.words.map((w) => w.toLowerCase()).sort().join() === look.words.map((w) => w.toLowerCase()).sort().join();
      const old = s.share.topics().find(same);
      const hidden = old?.hidden || [];
      const items = look.items.filter((i) => !hidden.includes(i.id));
      const list = items.length ? `지금 들어가는 것 ${items.length}개${look.more ? '(새것만)' : ''}:\n${items.slice(0, SHOW).map(line).join('\n')}${items.length > SHOW ? `\n- 그 밖에 ${items.length - SHOW}개` : ''}` : '지금은 맞는 자료가 없고, 앞으로 생기면 들어가.';
      return { title, must: true, body: [`${head}\n'${look.words.join("', '")}'이(가) 든 내 자료와 내가 적은 과제 기록. 앞으로 생기는 것도 들어가.`, old ? `지금은 ${whoText(ctx, s, old)}에게 열려 있고, 이것으로 바뀌어.` : '', quiet.length ? `'${quiet.join("', '")}'은(는) 말하지 않기로 한 낱말이라 빼고 열어.` : '', `${list}${rest}`].filter(Boolean).join('\n\n'),
        confirmLabel: '보여도 돼', bind: { place: ctx.peers.place(), topic: old?.id || '', words: look.words, since: look.since, hidden, who, label, away } };
    },
    async run(args, ctx) {
      const s = need(ctx);
      const a = ctx.approved;
      if (a.place !== ctx.peers.place()) return { ok: false, verified: false, summary: '그 사이에 우편함이 바뀌어서 열지 않았어. 다시 말해 줘.' };
      const { share } = s;
      let r;
      if (a.item) {
        r = share.allow.yes(a.item, a.who, { away: a.away, seen: a.seen });
        if (r.changed || !share.papers.get(a.item)) return { ok: false, verified: false, summary: '카드를 보는 사이에 자료나 허락이 바뀌어서 열지 않았어. 다시 확인할 것.' };
      } else {
        r = share.putTopic({ id: a.topic, words: a.words.join(','), ...a.who, away: a.away, hidden: a.hidden, since: a.since, records: true });
      }
      const ask = asking(ctx) ? ' 지금은 답하기 전에 매번 사용자에게 먼저 묻는 설정이라고 덧붙일 것.' : '';
      return r.ok ? { ok: true, verified: true, summary: `이제 ${a.label}에게 이걸로 대신 답할게. 팀 보관함의 동료 탭, 내 프로필에서 언제든 닫을 수 있어.${ask}` } : { ok: false, verified: false, summary: r.error };
    }
  },
  {
    name: 'peer_hide', label: '동료에게 말하지 않을 것 정하기', risk: 'personal', pose: 'team', capability: 'peers',
    description: '동료가 물어도 CE몽이 대신 말하지 않을 것을 정한다. "감마는 말하지 마", "그 자료는 보여 주지 마"라고 하거나, 다른 담당자들에게 보여도 되는지 물었는데 안 된다고 하면 쓴다.',
    parameters: { type: 'object', required: ['what', 'by'], properties: {
      what: { type: 'string', description: 'by가 word면 과제나 제품 이름 같은 낱말. item이면 자료의 제목이나 id' },
      by: { type: 'string', enum: ['word', 'item'], description: 'word: 그 낱말이 든 자료 모두. item: 그 자료 하나만' }
    } },
    async run(args, ctx) {
      const { share } = need(ctx);
      if (args.by === 'item') { const d = paper(need(ctx), args.what); const r = share.allow.no(d.id); return !r.ok ? { ok: false, verified: false, summary: r.error } : { ok: true, verified: share.allow.of(d.id) === 'no', summary: `"${d.title}"은(는) 이제 동료가 물어도 말하지 않을게.` }; }
      const r = share.hush(args.what);
      if (!r.ok) return { ok: false, verified: false, summary: r.error };
      const topics = share.topics().filter((t) => t.on !== false && t.words.every((w) => r.words.some((x) => x.toLowerCase() === w.toLowerCase())));
      for (const t of topics) share.putTopic({ ...t, words: t.words.join(','), on: false });
      return { ok: true, verified: true, summary: `'${r.words.join("', '")}'이(가) 든 자료는 이제 동료가 물어도 말하지 않을게.${topics.length ? ' 같은 이름으로 열어 둔 주제도 멈췄어.' : ''}${r.notes.length ? ` 단, 미리 알려 둔 글 "${r.notes.join('", "')}"에는 그 낱말이 있다. 지울지 물어볼 것.` : ''}` };
    }
  }
];
