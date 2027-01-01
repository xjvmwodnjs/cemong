'use strict';
/* 대화창에 붙여 넣은 초대장을 알아본다. 초대 코드(CE-…)와 서버에 들어오는 키(cml_…)는 AI에게 보내지 않고 대화 기록에도 남기지 않는다(docs/ORG.md 5절).
   take가 친 말에서 그것을 빼 메모리에만 잠깐 들고 있고, 나머지는 바로 답하기(agent/instant.js)의 한 가지로 이어진다. */
const DASH = '[-\\u2010-\\u2015]';
const X5 = '[2-9A-HJKMNP-Z]{5}'; // 0과 O, 1과 I와 L은 안 쓴다(admins.py의 LETTERS)
const CODE = new RegExp(`(?<![A-Za-z0-9])CE${DASH}${X5}${DASH}${X5}(?![A-Za-z0-9])`, 'i');
const KEY = /(?<![A-Za-z0-9_-])cml_[A-Za-z0-9_-]{20,64}(?![A-Za-z0-9_-])/;
const KEEP_MS = 10 * 60000;
const SAID = { code: '초대 코드 넣기', key: '들어오는 키 넣기' };
const YES = { '이 초대 받을래': { how: 'code' }, '이 초대 받고 지금 자리도 둘래': { how: 'code', also: true }, '이 키로 들어갈래': { how: 'key' } };
const read = (text) => { const key = KEY.exec(text); if (key) return { how: 'key', value: key[0] }; const code = CODE.exec(text); return code ? { how: 'code', value: code[0] } : null; };

function createInvite({ ledger, integrations, now = () => Date.now() }) {
  let held = null;
  const holding = (how) => (held?.how === how && now() - held.at < KEEP_MS ? held.value : '');
  const NO_ORG = (say) => say('팀 보관함이 아직 안 이어져 있어서 초대를 받을 수 없어. 설정의 팀 보관함에서 먼저 이어 줘.', '팀 보관함이 아직 안 이어져 있어서 초대를 받을 수 없어요. 설정의 팀 보관함에서 먼저 이어 주세요.');

  async function code({ say }) {
    const org = ledger.org();
    const value = holding('code');
    if (!org) return { ok: false, content: NO_ORG(say) };
    if (!value) return { ok: false, content: say('초대 코드를 그대로 붙여 넣어 줘. CE-로 시작하는 글이야.', '초대 코드를 그대로 붙여 넣어 주세요. CE-로 시작하는 글이에요.') };
    const r = await org.lead.peek(value);
    if (!r.ok) { held = null; return { ok: false, content: r.error }; }
    if (r.admin) return { ok: true, content: say('**관리자**가 되는 코드야. 받으면 팀의 모든 과제가 보이고, 조직장과 다른 관리자를 정할 수 있어. 받을래?', '**관리자**가 되는 코드예요. 받으면 팀의 모든 과제가 보이고, 조직장과 다른 관리자를 정할 수 있어요. 받으실래요?'), more: { chips: [{ label: '받을래', say: '이 초대 받을래' }] } };
    if (r.here) { held = null; return { ok: true, content: say(`이미 **${r.name}**에 있어. 더 할 일은 없어!`, `이미 **${r.name}**에 계세요. 더 하실 일은 없어요!`) }; }
    const tail = say('들어가면 그곳의 과제가 나에게 보이고, 아직 나만 보던 내 과제도 그곳에 보여.', '들어가면 그곳의 과제가 보이고, 아직 혼자 보시던 과제도 그곳에 보여요.');
    return r.seated
      ? { ok: true, content: say(`**${r.name}** 초대야. ${tail} 지금 자리는 어떻게 할까?`, `**${r.name}** 초대예요. ${tail} 지금 자리는 어떻게 할까요?`), more: { chips: [{ label: '이곳으로 옮길래', say: '이 초대 받을래' }, { label: '지금 자리도 둘래', say: '이 초대 받고 지금 자리도 둘래' }] } }
      : { ok: true, content: say(`**${r.name}** 초대야. ${tail} 들어갈까?`, `**${r.name}** 초대예요. ${tail} 들어갈까요?`), more: { chips: [{ label: '들어갈래', say: '이 초대 받을래' }] } };
  }
  async function join({ say, also }) {
    const org = ledger.org();
    const value = holding('code');
    if (!org || !value) return code({ say });
    const r = await org.lead.join({ code: value, also });
    if (!r.ok) return { ok: false, content: r.error };
    held = null;
    void ledger.sync().catch(() => {}); // 새로 보이게 된 과제를 바로 받아 온다
    return { ok: true, event: 'cheer', content: r.admin ? say('이제 **관리자**야! 팀 보관함의 "관리" 탭에서 할 수 있어.', '이제 **관리자**세요! 팀 보관함의 "관리" 탭에서 하실 수 있어요.')
      : say(`들어왔어! 이제 **${r.name}**의 과제가 보여.`, `들어왔어요! 이제 **${r.name}**의 과제가 보여요.`), more: { chips: [{ label: '팀 보관함 열기', say: '팀 보관함 열어 줘' }] } };
  }
  function key({ say }) {
    const info = integrations.ledger.info();
    if (!info) return { ok: false, content: say('이 키를 넣을 팀 보관함 연결이 아직 없어. 연결 파일을 먼저 넣고 다시 붙여 넣어 줘. 키는 AI에게 보내지 않았어.', '이 키를 넣을 팀 보관함 연결이 아직 없어요. 연결 파일을 먼저 넣고 다시 붙여 넣어 주세요. 키는 AI에게 보내지 않았어요.') };
    if (!holding('key')) return { ok: false, content: say('들어오는 키를 그대로 붙여 넣어 줘. cml_로 시작하는 글이야.', '들어오는 키를 그대로 붙여 넣어 주세요. cml_로 시작하는 글이에요.') };
    return { ok: true, content: say(`팀 서버에 들어오는 키야. AI에게 보내지 않았고, 대화에도 남기지 않아. **${info.label}** 연결에 넣을까?`, `팀 서버에 들어오는 키예요. AI에게 보내지 않았고, 대화에도 남기지 않아요. **${info.label}** 연결에 넣을까요?`), more: { chips: [{ label: '넣어 줘', say: '이 키로 들어갈래' }] } };
  }
  async function enter({ say }) {
    const info = integrations.ledger.info();
    const value = holding('key');
    if (!info || !value) return key({ say });
    const saved = await integrations.setSecret(info.id, value);
    if (!saved.ok) return { ok: false, content: saved.error || saved.message || say('키를 넣지 못했어.', '키를 넣지 못했어요.') };
    held = null;
    const r = await ledger.sync().catch(() => null);
    if (!r?.ok) return { ok: false, content: say(`키는 넣었는데 서버에 이어지지 않았어. ${r?.error || ''}`.trim(), `키는 넣었는데 서버에 이어지지 않았어요. ${r?.error || ''}`.trim()) };
    const seats = ledger.org()?.view().seats || [];
    return { ok: true, event: 'cheer', content: seats.length ? say(`이어졌어! 이제 **${seats[0].name}**야.`, `이어졌어요! 이제 **${seats[0].name}** 자리예요.`) : say('팀 서버에 이어졌어!', '팀 서버에 이어졌어요!'), more: { chips: [{ label: '팀 보관함 열기', say: '팀 보관함 열어 줘' }] } };
  }
  return {
    // 친 말에 초대 코드나 키가 있으면 따로 들고, 그것이 없는 말을 돌려준다
    take(text) { const got = read(text); if (!got) return text; held = { ...got, at: now() }; return SAID[got.how]; },
    kinds: ['invite'],
    match(text) {
      if (YES[text]) return { kind: 'invite', yes: true, ...YES[text] };
      const how = Object.keys(SAID).find((k) => SAID[k] === text) || (/^초대\s*(?:코드|장)(?:를|을)?\s*(?:넣을래|받았어|있어|입력)$/.test(text) ? 'code' : '');
      return how ? { kind: 'invite', how } : null;
    },
    run: (intent, { say }) => (intent.how === 'key' ? (intent.yes ? enter({ say }) : key({ say })) : intent.yes ? join({ say, also: intent.also }) : code({ say }))
  };
}
module.exports = { createInvite, read };
