'use strict';
// 옷장. 함께한 날이 쌓이면 모자가 하나씩 열린다. 한번 열린 것은 없어지지 않고, 남과 견주지 않는다. 목록과 자리는 assets/characters/catalog.js.
const { WARDROBE, hatOf, dressOf, nameOf } = require('../../assets/characters/catalog');
const { josa } = require('../josa');
const KEY = 'care.wardrobe'; // 어디까지 알려 줬는지(함께한 날 수)

function createWardrobe({ store, care, getConfig, applyPet, locked = () => false, now = () => new Date() }) {
  const days = () => care.get().days;
  const open = () => WARDROBE.filter((h) => h.days <= days());
  const wearing = () => getConfig().pet.dress || 'auto';
  function get() {
    const at = days(); const next = WARDROBE.find((h) => h.days > at) || null;
    return { dress: wearing(), days: at, locked: locked(), season: dressOf(now()), items: WARDROBE.map((h) => ({ id: h.id, name: h.name, days: h.days, open: h.days <= at })), next: next && { name: next.name, left: next.days - at } };
  }
  function wear(id) {
    if (locked()) return { ok: false, error: '회사 설정이 정해 둔 모습이라 바꿀 수 없어.' };
    if (id !== 'auto' && id !== 'none') { const hat = hatOf(id); if (!hat) return { ok: false, error: '그런 옷은 없어.' }; if (hat.days > days()) return { ok: false, code: 'closed', hat, error: `${hat.name}${josa(hat.name, '은', '는')} 함께한 지 ${hat.days}일째에 열려.` }; }
    applyPet({ dress: id });
    return { ok: true, item: get() };
  }
  // 새로 열린 것. 한 번만 알려 준다. 여러 개가 한꺼번에 열렸으면(판을 올렸을 때) 하나로 묶어 말한다.
  function news() {
    const seen = store.kv.get(KEY, 0); const fresh = open().filter((h) => h.days > seen);
    return fresh.length ? { hats: fresh, done: () => store.kv.set(KEY, fresh.at(-1).days) } : null;
  }

  const chips = (most = 4) => open().filter((h) => h.id !== wearing()).slice(-most).map((h) => ({ label: h.name, say: `${h.name} 써 줘` }));
  const names = WARDROBE.map((h) => h.name.replace(/ /g, '\\s*')).join('|');
  const put = new RegExp(`^(${names}|산타\\s*모자)(?:을|를|로|으로)?\\s*(?:써|쓰|씌워|달아|달|입어|갈아\\s*입어|바꿔)\\s*(?:봐|볼래|줘|주세요|보자|자|줄래)?$`);
  function match(clean) {
    const m = clean.match(put); if (m) return { kind: 'dress', id: WARDROBE.find((h) => h.name.replace(/ /g, '') === m[1].replace(/\s/g, ''))?.id || 'santa' };
    if (/^(?:모자|옷|리본)(?:을|를)?\s*벗(?:어|자|겨|을래|어라)\s*(?:줘|봐|주세요|볼래)?$/.test(clean)) return { kind: 'dress', id: 'none' };
    if (/^(?:옷장|모자|옷)(?:을|를|은|이)?\s*(?:열어|보여|바꿔|갈아\s*입어|골라|써|뭐\s*있어|뭐뭐\s*있어)\s*(?:줘|봐|주세요|볼래|보자)?$/.test(clean) || clean === '옷장') return { kind: 'wardrobe' };
    return null;
  }
  function run(intent, { say }) {
    const state = get(); const soon = state.next ? say(`다음은 ${state.next.name}, ${state.next.left}일 뒤에 열려.`, `다음은 ${state.next.name}, ${state.next.left}일 뒤에 열려요.`) : say('옷장이 다 열렸어!', '옷장이 다 열렸어요!');
    if (intent.kind === 'wardrobe') {
      const have = open(); const list = have.map((h) => h.name).join(', ');
      return { content: have.length ? `${say('옷장에 있는 건', '옷장에 있는 건')} ${list}${say(josa(list, '이야', '야'), josa(list, '이에요', '예요'))}. ${say('뭐 써 볼까?', '뭐 써 볼까요?')} ${soon}` : `${say('아직 옷장이 비어 있어.', '아직 옷장이 비어 있어요.')} ${soon}`,
        more: { chips: [...chips(9), ...(wearing() === 'none' ? [] : [{ label: '벗기', say: '모자 벗어' }])] } };
    }
    if (intent.id === 'santa') return dressOf(now()) === 'santa' ? done(wear('auto'), 'santa', say) : { ok: false, content: say('산타 모자는 12월 18일부터 25일까지만 꺼내 써.', '산타 모자는 12월 18일부터 25일까지만 꺼내 써요.'), more: { chips: chips() } };
    return done(wear(intent.id), intent.id, say);
  }
  function done(r, id, say) {
    if (r.ok) return { ok: true, event: id === 'none' ? 'todo_added' : 'dressed', content: id === 'none' ? say('벗었어! 머리가 시원하다.', '벗었어요! 머리가 시원해요.') : say('짠! 어때, 잘 어울려?', '짠! 어때요, 잘 어울려요?') };
    if (r.code === 'closed') { const left = r.hat.days - days(); return { ok: false, content: say(`${r.error} ${left}일만 더 기다려 줘!`, `${r.error.replace('열려.', '열려요.')} ${left}일만 더 기다려 주세요!`), more: { chips: chips() } }; }
    return { ok: false, content: say(r.error, r.error.replace('없어.', '없어요.')) };
  }
  return { get, wear, news, match, run, kinds: ['dress', 'wardrobe'], petName: () => nameOf(getConfig().pet) };
}
module.exports = { createWardrobe };
