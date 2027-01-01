'use strict';
/* 자료 하나하나의 허락. CE몽이 먼저 묻거나("이거 다른 담당자들한테 보여도 될까?") 주인이 고른 것을 기억한다.
     yes  동료가 물으면 이 자료로 답해도 된다. 누구에게까지인지 함께 적는다
     no   안 된다고 했다. 다시 묻지 않고, 열어 둔 주제에 들어도 나가지 않는다
     ask  아직 답을 못 들었다. 나가지 않는다
   말하지 않을 낱말(hush)이 든 자료는 주제나 허락에 들어도 나가지 않는다. 주인이 그 자리에서 직접 골라 보내는 답만 예외다.
   누구에게까지: all 동료 기능을 켠 모두, to 고른 사람, unit 그 조직의 사람(조직은 서버가 알려 준 것, docs/ORG.md) */
const { randomUUID } = require('node:crypto');
const { tag } = require('../privacy/clean');
const { privateError } = require('../team/redact');
const { holds } = require('./papers');

const MOST = { yes: 200, ask: 30, no: 750, hush: 30, to: 300 }; // 셋을 더해 상자의 상한(features/box.js의 1000)보다 작아야 한다. 넘으면 상자가 오래된 "안 돼"부터 버린다
const NO_TEAM = { members: () => [], label: () => '' };

function createAllow({ box, papers, team = () => null, onChange = () => {} }) {
  const [items, hushed] = [box('papers'), box('hush')];
  const org = () => team() || NO_TEAM;
  // 허락할 때 본 글. 그 뒤에 바뀌면 다시 보고 허락할 때까지 멈춘다. 숫자가 이어지면 저장소가 전화번호로 볼 수 있어 글자로만 적는다
  const letters = (v) => tag(v).replace(/\d/g, (n) => 'ghijklmnop'[n]);
  const markOf = (d) => letters(`${d.title}\n${d.text}`);
  const reach = (a) => [...new Set([...(a.to || []), ...(a.unit ? org().members(a.unit) : [])])];
  const covers = (a, who) => a.all === true || reach(a).includes(who);
  // 조직에게만 연 것인가. 이런 것은 꺼져 있을 때 보라고 맡겨 두지 않는다. 조직에서 빠진 사람이 맡겨 둔 것을 계속 열 수 있기 때문이다
  const unitOnly = (a) => Boolean(a.unit) && !(a.to || []).length;
  const wordIn = (d) => hushed.list().find((h) => holds(d, h.word))?.word || '';
  const saved = (item) => { onChange(); return { ok: true, item }; };
  const write = (item) => saved(items.put({ ...item, turn: letters(randomUUID()) })); // turn: 적을 때마다 바뀌는 표시. stamp가 쓴다
  const inState = (state) => items.list({ where: (x) => x.state === state });
  // 자리가 모자라면 지워진 자료의 것부터, 아직 묻지 못한 것이면 오래된 것부터 잊는다.
  // "안 돼"는 저절로 잊지 않는다. 지운 자료를 되살리거나 주제에 들면 도로 나가기 때문이다. 주인이 tidy로 치운다
  function room(state) {
    const all = inState(state);
    if (all.length < MOST[state]) return true;
    const old = state === 'no' ? null : all.find((x) => !papers.get(x.id)) || (state === 'ask' ? all[0] : null);
    return old ? items.remove(old.id) : false;
  }
  const lost = () => inState('no').filter((x) => papers.gone(x.id));
  // 누구에게까지인지 읽는다. 아무도 없으면 error
  function audience({ all = false, to = [], unit = '' } = {}) {
    if (all === true) return { all: true, to: [], unit: '' };
    if (unit && !org().label(unit)) return { error: '그 조직을 찾지 못했어. 다시 골라 줘.' };
    return unit || to.length ? { all: false, to: to.slice(0, MOST.to).map(String), unit: String(unit) } : { error: '누구에게 알려 줄지 골라 줘.' };
  }

  const allow = {
    covers, audience, wordIn, unitOnly,
    of: (id) => items.get(id)?.state || '',
    // 목록에 보일 상태. 허락했지만 지금은 멈춰 있으면 stop
    shown(id) { const x = items.get(id); const d = x?.state === 'yes' ? papers.get(id) : null; return d && (x.mark !== markOf(d) || wordIn(d)) ? 'stop' : x?.state || ''; },
    // 지금의 글과 허락의 지문. 글이 바뀌거나 다른 곳에서 허락을 한 번이라도 고치면 달라진다. 띄워 둔 창, 카드, 말풍선이 나중의 "안 돼"를 덮지 못하게 한다
    stamp(id) { const d = papers.get(id); return d ? letters(JSON.stringify([items.get(id)?.turn || '', markOf(d)])) : ''; },
    // seen: 주인이 볼 때의 지문(stamp). 그 사이에 글이나 허락이 바뀌었으면 열지 않는다
    yes(id, who, { away = false, seen } = {}) {
      const a = audience(who);
      if (a.error) return { ok: false, error: a.error };
      const d = papers.get(id);
      if (!d) return { ok: false, error: '그 자료가 없어졌거나, 이 PC 밖으로 내보낼 수 없는 자료야.' };
      if (seen !== undefined && seen !== allow.stamp(id)) return { ok: false, changed: true, error: '그 사이에 글이나 고른 것이 바뀌었어. 지금 글을 다시 보고 골라 줘.' };
      const no = privateError(d.title, d.text);
      if (no) return { ok: false, error: '사적인 내용이라 동료에게 보여 주지 않을게.' };
      const word = wordIn(d);
      if (word) return { ok: false, error: `'${word}'은(는) 말하지 않기로 한 낱말이야. 먼저 그것을 풀어 줘.` };
      if (items.get(id)?.state !== 'yes' && !room('yes')) return { ok: false, error: `자료 하나씩 여는 것은 ${MOST.yes}개까지야. 낱말로 주제를 열어 보면 어때?` };
      return write({ id, title: d.title, state: 'yes', ...a, away: away === true && !unitOnly(a), mark: markOf(d) });
    },
    // 이 사람에게도 연다. 이미 열려 있으면 그대로 둔다. 그 뒤에 글이 바뀌어 멈춘 허락에는 잇지 않는다. 이으면 전에 허락한 사람에게도 바뀐 글이 열린다
    add(id, person) {
      const old = items.get(id);
      const now = old?.state === 'yes' && allow.still(old) ? old : null;
      return now && covers(now, person) ? { ok: true, item: now } : allow.yes(id, { to: [...(now?.to || []), person], unit: now?.unit || '' }, { away: now?.away === true });
    },
    no(id) {
      const d = papers.get(id);
      if (!d && !items.get(id)) return { ok: false, error: '그 자료를 찾지 못했어.' };
      if (items.get(id)?.state !== 'no' && !room('no')) {
        const open = items.get(id)?.state === 'yes';
        allow.drop(id); // 적지 못해도 열어 둔 것은 닫는다
        return { ok: false, part: true, error: `말하지 않기로 한 자료가 ${MOST.no}개라 더 적지 못했어. ${open ? '하나로 열어 둔 것은 닫았지만, ' : ''}열어 둔 주제에 들면 나갈 수 있어. 내 프로필의 "말하지 않을 것"에서 필요 없는 것을 풀거나, 낱말로 적어 줘.` };
      }
      return write({ id, title: d?.title || items.get(id)?.title || '', state: 'no', all: false, to: [], unit: '', away: false, mark: '' });
    },
    // 물어볼 것으로 적어 둔다. 이미 답을 들었거나 물어본 자료면 false
    ask(id) {
      const d = papers.get(id);
      if (!d || items.get(id) || wordIn(d)) return false;
      room('ask');
      return write({ id, title: d.title, state: 'ask', all: false, to: [], unit: '', away: false, mark: '' }).ok;
    },
    again(id) {
      const old = items.get(id);
      if (!old) return { ok: false, error: '그 자료를 찾지 못했어.' };
      if (old.state !== 'ask') room('ask');
      return write({ ...old, state: 'ask', all: false, to: [], unit: '', away: false, mark: '' });
    },
    drop(id) { const ok = items.remove(String(id)); onChange(); return { ok }; },
    // 지운 자료에 남은 "안 돼". 자리가 거의 찼을 때만 세어 보여 주고, 주인이 누르면 치운다
    lost: () => (inState('no').length > MOST.no - 50 ? lost().length : 0),
    tidy() { for (const x of lost()) items.remove(x.id); onChange(); return { ok: true }; },
    // 화면에 보일 목록. 지워진 자료는 뺀다(되살리면 다시 보인다)
    list: () => items.list().map((x) => { const d = papers.get(x.id); return d && { id: x.id, title: d.title, day: d.day, record: d.record === true, state: x.state, all: x.all, to: x.to, unit: x.unit, away: x.away, changed: x.state === 'yes' && x.mark !== markOf(d), word: wordIn(d), ...(x.state === 'ask' ? { mark: allow.stamp(x.id) } : {}) }; }).filter(Boolean),
    // 이 사람에게 줄 수 있는 자료. 허락한 뒤에 글이 바뀌었으면 빠진다
    docs: (who) => inState('yes').filter((x) => covers(x, who)).map((x) => ({ x, d: papers.get(x.id) })).filter(({ x, d }) => d && x.mark === markOf(d)).map(({ d }) => d),
    left: () => inState('yes').filter((x) => x.away), // 꺼져 있을 때 보라고 맡겨 둘 것
    still(x) { const d = papers.get(x.id); return d && x.mark === markOf(d) ? d : null; },

    hushed: () => hushed.list(),
    hush(words) {
      const have = new Set(hushed.list().map((h) => h.word.toLowerCase()));
      const fresh = words.filter((w) => !have.has(w.toLowerCase()));
      if (have.size + fresh.length > MOST.hush) return { ok: false, error: `말하지 않을 낱말은 ${MOST.hush}개까지야.` };
      for (const word of fresh) hushed.put({ id: randomUUID(), word });
      onChange();
      return { ok: true, words };
    },
    unhush(id) { const ok = hushed.remove(String(id)); onChange(); return { ok }; },
    // 나가지 않기로 한 자료의 번호. 목록에서 미리 빼려고 쓴다. 본문까지 읽은 뒤 wordIn으로 한 번 더 본다
    kept() {
      const out = new Set(inState('no').map((x) => x.id));
      const mine = hushed.list().length ? papers.records() : [];
      for (const { word } of hushed.list()) { for (const f of papers.feeds(word, 5000)) out.add(f.id); for (const r of mine) if (holds(r, word)) out.add(r.id); }
      return out;
    }
  };
  return allow;
}
module.exports = { createAllow, MOST };
