'use strict';
/* CE몽이 먼저 묻기: "이거 다른 담당자들한테 보여도 될까?"
   새로 들어온 자료가 팀 모두가 알아도 될 공지·안내·표준처럼 보이면 물어보고, 허락한 것만 동료에게 답할 때 쓴다. 답을 듣기 전에는 나가지 않는다.
   AI가 아니라 낱말로 고른다. 고객이나 과제의 자료, 대외비 표시가 있는 글은 묻지도 않는다. 너무 자주 묻지 않게 모아서 말한다. */
const { privateError } = require('../team/redact');

const WAIT = 20000; // 자료를 먹었을 때의 첫 말("요약해 줄까?")이 지나간 뒤에 묻는다
const GAP = 30 * 60000; // 이 사이에 한 번만 묻는다
const TITLE = /공지|안내|알립니다|알림\s?[:\]]|전파|가이드|매뉴얼|지침|절차|표준|양식|템플릿|서식|교육\s?자료|사용\s?법|이용\s?방법|FAQ|자주\s?묻는|세미나|워크숍|설명회|점검\s?일정|변경\s?사항|notice|guide|manual|template/i;
const EVERYONE = /(?:팀|부서|그룹|센터|사업부|담당자|임직원|구성원|인원)\s?(?:전체|전원|모두|여러분|분들)|전\s?(?:직원|인원|담당자|부서|구성원)|모든\s?(?:팀원|담당자|직원|부서|구성원|과제)|(?:dear|hi|to)\s+(?:all|everyone|team)|team-?wide/i;
const NEVER = /대외비|대외\s?비밀|극비|기밀|비밀\s?유지|보안\s?등급|confidential|restricted|internal\s?use|\bNDA\b|(?:공유|전파|회람|배포|유출)\s?(?:금지|불가|하지)|본인만|면담|인사\s?(?:평가|발령|고과)|고과|연봉|급여|성과급|징계/i;

// 팀 모두가 알아도 될 글로 보이는가. names: 과제와 고객의 이름. 하나라도 나오면 그 일을 하는 사람들의 자료로 본다
function looksWide({ title, text, record }, names = []) {
  const [head, body] = [String(title || ''), String(text || '').slice(0, 20000)];
  if ([...body.trim()].length < 20 || NEVER.test(`${head}\n${body}`) || privateError(head, body)) return false;
  const everyone = EVERYONE.test(`${head}\n${body.slice(0, 1500)}`);
  if (record) return everyone; // 과제 기록은 모두를 부른 말이 있을 때만. 제목의 "절차"나 "표준"은 그 과제의 이야기일 때가 많다
  const low = `${head}\n${body}`.toLowerCase();
  return (TITLE.test(head) || everyone) && !names.some((n) => [...n].length > 1 && low.includes(n.toLowerCase()));
}

// share: 지금 우편함의 허락(share.js). 없으면 null   team: 조직(ledger/org.js). 없으면 null
function createOffers({ share, team = () => null, ledger = () => null, getConfig, notify, quiet = () => false, now = () => new Date(), wait = WAIT }) {
  let fresh = [];
  let timer = null;
  let last = 0;
  let early = false; // 방금 들어왔다. 우편함을 볼 때마다 tell을 부르므로, 안 막으면 자료를 먹었을 때의 첫 말을 밀어낸다
  const names = () => { const all = ledger()?.projects({ all: true }) || []; return [...new Set(all.flatMap((p) => [p.name, p.customer, ...(p.aliases || [])]).filter(Boolean))]; };
  const home = () => { const h = team()?.home?.(); return h && h.kind !== '팀' ? h : null; };
  const short = (v) => { const s = [...String(v).replace(/\s+/g, ' ').trim()]; return s.length > 28 ? `${s.slice(0, 28).join('')}…` : s.join(''); };
  const fits = (s, doc) => looksWide(doc, doc.record ? [] : names()) && !s.openToAll(doc) && !s.allow.wordIn(doc);
  const arm = (ms) => { if (!timer) timer = setTimeout(() => { timer = null; early = false; tell(); }, ms); };

  // 단추에는 그때의 글과 답의 지문(stamp)을 함께 적는다. 말풍선이 떠 있는 사이에 글이나 답이 바뀌었으면 누른 것을 받지 않는다. 자료 번호에는 :이 있을 수 있어 맨 뒤에 둔다
  const button = (s, what, id, label, unit = '') => ({ id: `peer_paper:${what}:${s.allow.stamp(id)}:${unit}:${id}`, label });

  function tell() {
    const s = share();
    fresh = s ? fresh.filter((id) => s.allow.of(id) === 'ask') : [];
    if (!fresh.length || quiet()) return; // 조용히 해 달라고 했으면 돌아왔을 때 묻는다
    const wait2 = last + GAP - now();
    if (wait2 > 0) { arm(wait2); return; }
    // 적어 둔 뒤에 글이 바뀌었을 수 있다. 지금 글로 다시 보고, 이제 물을 만한 것이 아니면 없던 일로 한다
    const docs = fresh.map((id) => s.papers.get(id)).filter(Boolean).filter((d) => fits(s, d) || (s.allow.drop(d.id), false));
    fresh = [];
    if (!docs.length) return;
    last = +now();
    if (docs.length > 1) notify({ event: 'news', ttlMs: 40000, text: `팀 모두가 알아도 될 것 같은 자료가 ${docs.length}개 있어. 다른 담당자들한테 보여도 될까?`, actions: [{ id: 'open_peers:me:', label: '골라 볼래' }] });
    else notify({ event: 'news', ttlMs: 40000, text: `"${short(docs[0].title)}" 이거 다른 담당자들한테 보여도 될까?`, actions: [button(s, 'yes', docs[0].id, '보여도 돼'), button(s, 'no', docs[0].id, '안 돼')] });
  }
  return {
    // 새로 들어온 자료나 새로 적은 내 기록 하나를 본다
    see(id) {
      const s = share();
      if (!s || getConfig().peers.offer !== true) return false;
      const doc = s.papers.get(id);
      if (!doc || (doc.record && !team()?.on?.())) return false; // 조직을 나누지 않은 팀은 과제 기록을 이미 모두가 본다
      if (!fits(s, doc) || !s.allow.ask(id)) return false;
      fresh.push(id);
      early = true;
      arm(wait);
      return true;
    },
    tell() { if (!early) tell(); },
    // 말풍선의 단추. value: '할 일:지문:조직:자료 번호'. 할 일은 yes(모두에게) unit(그 조직만) no undo
    press(value) {
      const [what, stamp, unit, ...rest] = String(value).split(':');
      const [id, s, h] = [rest.join(':'), share(), home()];
      if (!s || !['yes', 'unit', 'no', 'undo'].includes(what)) return;
      const say = (text, actions = []) => notify({ event: 'news', ttlMs: 14000, text, actions });
      const back = () => button(s, 'undo', id, '되돌리기');
      // "안 돼"는 언제 눌러도 받는다. 여는 것과 되돌리는 것은 말풍선을 띄웠을 때 그대로일 때만 받는다
      if (what !== 'no' && (!stamp || stamp !== s.allow.stamp(id) || (what === 'unit' && h?.id !== unit))) {
        say('그 사이에 글이나 고른 것이 바뀌어서 그대로 뒀어. 내 프로필에서 지금 글을 보고 골라 줘.', [{ id: 'open_peers:me:', label: '볼래' }]);
        return;
      }
      if (what === 'undo') { s.allow.again(id); say('없던 일로 했어. 팀 보관함의 동료 탭, 내 프로필에서 다시 고를 수 있어.'); return; }
      const r = what === 'no' ? s.allow.no(id) : s.allow.yes(id, what === 'unit' ? { unit } : { all: true });
      if (!r.ok) { notify({ event: 'task_failed', ttlMs: 10000, text: r.error }); return; }
      if (what === 'no') say('알겠어. 이건 동료가 물어도 말하지 않을게.', [back()]);
      else if (what === 'unit') say(`알겠어! ${h.name} 사람이 물을 때만 이걸로 답할게.`, [back()]);
      else say('고마워! 동료가 물으면 이걸로 답할게. 이름과 연락처는 빼고 보내.', [...(h ? [button(s, 'unit', id, `우리 ${h.kind}만`, h.id)] : []), back()]);
    },
    close() { clearTimeout(timer); timer = null; }
  };
}
module.exports = { createOffers, looksWide };
