'use strict';
// "기억해 줘", "앞으로는 세 줄로 답해 줘", "나에 대해 뭐 기억해?", "… 잊어 줘"를 AI 없이 바로 한다. 사람이 직접 친 말만 온다(care/services.js). 기억은 이 PC에만 있다.
const GIVE = '(?:줘요?|주세요|둬요?|두세요|줄래|줄\\s*래요)';
const ASK = new RegExp('^(?:(?:나|저|내|제)(?:에|한테)?\\s*(?:대해서?|관해서?)?\\s*)?(?:뭐|뭘|무엇을|무슨\\s*걸|어떤\\s*걸)\\s*기억(?:해(?:요)?|하고\\s*있(?:어|어요|니|나요)|하니|했어|해\\s*뒀어)$');
const SHOW = /^(?:내|나의|나에\s*대한|제|저에\s*대한)\s*기억(?:을|은|들)?\s*(?:좀\s*)?(?:보여\s*(?:줘|주세요)|알려\s*(?:줘|주세요)|뭐야|뭐\s*있어|목록)$/;
const FIRST = new RegExp(`^(?:이거\\s*|이것\\s*)?(?:꼭\\s*)?기억해(?:\\s*${GIVE})?\\s*[:,]\\s*(.+)$`);
const LAST = new RegExp(`^(.+?)(?:\\s*(?:(?<!달)(?:이?라고)|이?라는\\s*(?:거|것|걸|점)(?:을|도)?|(?<=다)는\\s*(?:거|것|걸|점)(?:을|도)?|[,:]))?\\s*(?:꼭\\s*|잘\\s*)?기억해\\s*${GIVE}$`);
const DROP = new RegExp(`^(.+?)(?:에\\s*대한)?\\s*(?:기억(?:은|을|도)?\\s*(?:지워|잊어|없애)|(?:은|는|을|를|건|거)?\\s*잊어)\\s*(?:버려\\s*)?${GIVE}$`);
// "앞으로 일정 알려 줘"는 일정을 묻는 말이다. 계속 그렇게 해 달라는 말이 분명할 때만 기억한다
const ALWAYS = /^(앞으로|앞으로는|앞으로도|앞으로\s*계속|다음부터는?|항상|언제나)\s+(.{2,60}?(?:해|써|말해|답해|적어|정리해|요약해|줄여|불러|붙여|빼)\s*(?:줘요?|주세요)|.{2,60}?(?:하지|쓰지|말하지|붙이지|넣지|묻지)\s*(?:마요?|말아\s*(?:줘|주세요)|마세요))$/;
const NEVER = /지\s*(?:마요?|말아\s*(?:줘|주세요)|마세요)$/;
const TIMED = /\d\s*(?:시|분|일|주|개월|월)|아침|점심|저녁|매일|매주|마다|때마다|알림|예약/; // 때를 정하는 말은 예약이지 말투가 아니다
const VAGUE = /^(?:이|그|저|방금|아까|위|이런|그런)?\s*(?:거|것|걸|이거|그거|저거|이것|그것|이걸|그걸|내용|말|대화|순서|일|방법|절차|자료|파일|메일)?(?:을|를|도|은|는)?$|(?:순서|방법|절차)(?:를|을)?$/;
const LABEL = { preference: '취향', style: '말과 글', fact: '나와 내 일', skill: '일하는 순서' };
const short = (v, n = 60) => ([...v].length > n ? `${[...v].slice(0, n).join('')}...` : v);

// 적은 글만 보고 어느 묶음인지. 답하는 방식이면 늘 지킬 것, 좋고 싫음이면 취향, 나머지는 사실
const kindOf = (text) => (/^(?:앞으로|항상|언제나|다음부터)|(?:줄로|형식으로|말투로|존댓말|반말|짧게|길게|표로|결론부터|한국어로|영어로).{0,20}(?:써|답|말|적|정리|요약|보고)/.test(text) ? 'style' : /(?:좋아|싫어|선호|편해|불편)/.test(text) ? 'preference' : 'fact');

function createMemoryKit({ memory, getConfig, onChange = () => {} }) {
  const on = () => getConfig().capabilities.memory === true;
  // 지울 것을 찾는다. 적은 낱말이 모두 들어 있는 것만
  const hit = (word) => { const words = word.toLowerCase().split(/\s+/).filter((w) => w.length > 1); return words.length ? memory.list({ kinds: ['preference', 'style', 'fact', 'skill'] }).filter((m) => words.every((w) => `${m.title} ${m.text}`.toLowerCase().includes(w.replace(/(?:은|는|이|가|을|를)$/, '') || w))) : []; };

  function match(clean) {
    if (!on()) return null;
    if (ASK.test(clean) || SHOW.test(clean)) return { kind: 'memList' };
    const drop = clean.match(DROP);
    if (drop) { const items = hit(drop[1]); return items.length ? { kind: 'memDrop', word: drop[1], ids: items.map((m) => m.id) } : null; } // 없으면 AI가 무슨 말인지 본다
    const always = clean.match(ALWAYS);
    const lasting = always && (always[1] !== '앞으로' || NEVER.test(always[2]) || kindOf(always[2]) === 'style'); // "앞으로 남은 일 정리해 줘"는 지금 할 일이다
    if (lasting && !TIMED.test(always[2])) return { kind: 'memAdd', text: `앞으로는 ${always[2]}`, as: 'style' };
    const add = clean.match(FIRST) || clean.match(LAST);
    const text = add?.[1].trim();
    return text && [...text].length >= 4 && !VAGUE.test(text) ? { kind: 'memAdd', text, as: kindOf(text) } : null;
  }

  function run(intent, { say }) {
    if (intent.kind === 'memList') {
      const items = memory.list({ kinds: ['preference', 'style', 'fact', 'skill'], limit: 200 });
      if (!items.length) return { content: say('아직 기억해 둔 것이 없어. "내 담당 고객은 고객A야, 기억해 줘"처럼 말해 주면 기억할게. 이 PC에만 남아.', '아직 기억해 둔 것이 없어요. "내 담당 고객은 고객A야, 기억해 줘"처럼 말해 주시면 기억할게요. 이 PC에만 남아요.') };
      const parts = Object.entries(LABEL).map(([kind, label]) => [label, items.filter((m) => m.kind === kind)]).filter(([, rows]) => rows.length)
        .map(([label, rows]) => `**${label}**\n${rows.slice(0, 6).map((m) => `- ${short(m.title || m.text)}`).join('\n')}${rows.length > 6 ? `\n- 외 ${rows.length - 6}개` : ''}`);
      return { content: `${say('이렇게 기억하고 있어. 이 PC에만 있고 팀에는 가지 않아.', '이렇게 기억하고 있어요. 이 PC에만 있고 팀에는 가지 않아요.')}\n\n${parts.join('\n\n')}`, more: { chips: [{ label: '고치거나 지우기', say: '나에 대한 기억 설정 열어 줘' }] } };
    }
    if (intent.kind === 'memDrop') {
      if (intent.ids.length > 1) return { content: `${say('맞는 기억이 여러 개야. 설정에서 골라 지워 줘.', '맞는 기억이 여러 개예요. 설정에서 골라 지워 주세요.')}\n\n${intent.ids.slice(0, 6).map((id) => `- ${short(memory.get(id).title || memory.get(id).text)}`).join('\n')}`, more: { chips: [{ label: '골라서 지우기', say: '나에 대한 기억 설정 열어 줘' }] } };
      const item = memory.get(intent.ids[0]); memory.remove(item.id); onChange();
      return { content: say(`잊었어: "${short(item.title || item.text)}"`, `잊었어요: "${short(item.title || item.text)}"`) + say('\n\n잘못 지웠으면 "되돌려 줘"라고 해 줘.', '\n\n잘못 지우셨으면 "되돌려 줘"라고 해 주세요.') };
    }
    const r = memory.save({ kind: intent.as, text: intent.text });
    if (!r.ok) return { content: r.error };
    onChange();
    const what = `"${short(r.item.text)}"`;
    return { event: 'action_completed_verified', content: r.replaced ? say(`바꿔서 기억했어: ${what}\n\n전에는 "${short(r.replaced)}"였어.`, `바꿔서 기억했어요: ${what}\n\n전에는 "${short(r.replaced)}"였어요.`)
      : r.updated ? say(`이미 기억하고 있어: ${what}`, `이미 기억하고 있어요: ${what}`) : intent.as === 'style' ? say(`응, 그렇게 할게! 기억해 뒀어: ${what}`, `네, 그렇게 할게요! 기억해 뒀어요: ${what}`) : say(`기억했어: ${what}`, `기억했어요: ${what}`) };
  }
  return { kinds: ['memList', 'memAdd', 'memDrop'], match, run };
}
module.exports = { createMemoryKit, kindOf };
