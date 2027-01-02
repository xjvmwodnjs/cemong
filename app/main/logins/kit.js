'use strict';
/* "포털 비번 기억해 줘", "사내 계정 비밀번호 바꿨어", "저장한 로그인 보여 줘", "포털 로그인 잊어 줘"를 AI 없이 바로 한다.
   대화에 비밀번호를 적으려 하면 말려서 적는 창으로 데려간다. 적은 값은 벌써 가려져 [비밀번호]로만 온다(privacy/) */
const rules = require('../web/rules');

const SECRET = '(?:비번|비밀번호|패스워드)';
const WHAT = `(?:로그인(?:\\s*(?:정보|아이디|계정|${SECRET}))?|(?:아이디|계정)(?:\\s*(?:랑|와|과|하고|,|/)?\\s*${SECRET})?|${SECRET})`;
const KEEP = new RegExp(`^(.{0,60}?)\\s*${WHAT}(?:을|를|도|은|는)?\\s*(?:좀\\s*)?(?:기억|저장|보관|등록|외워)(?:해|하)?\\s*(?:줘요?|둬요?|놔|주세요|두세요|줄래|둘래|놓아\\s*줘)$`);
const CHANGED = new RegExp(`^(.{0,60}?)\\s*${SECRET}(?:가|이|를|을)?\\s*(?:새로\\s*)?(?:바꿨|바뀌었|바꿧|변경했|변경됐|변경되었)(?:어|어요|습니다|는데|다)?$`);
const SHOW = new RegExp(`^(?:네가\\s*|너\\s*)?(?:기억(?:해\\s*(?:둔|놓은)|한|하는)|저장(?:해\\s*(?:둔|놓은)|한|된)|외운)\\s*(?:내\\s*)?${WHAT}(?:\\s*목록)?(?:은|는|을|를|이|가)?\\s*(?:좀\\s*)?(?:보여\\s*(?:줘|주세요)|알려\\s*(?:줘|주세요)|뭐\\s*(?:야|있어|예요|있어요))?$`);
const DROP = new RegExp(`^(.{0,60}?)\\s*${WHAT}(?:을|를|은|는|도)?\\s*(?:기억(?:은|을)?\\s*)?(?:지워|잊어|없애)\\s*(?:버려\\s*)?(?:줘요?|주세요)$`);
const TOLD = /\[비밀번호(?:\s*\d+)?\]/;
const ABOUT = /로그인|아이디|계정|포털|포탈|사번|sso|들어가|접속|기억|저장|비번|비밀번호/i;

// 말 속에서 어느 로그인인지. 주소가 있으면 그곳, 포털이면 포털, 회사 이야기면 사내 계정
function which(text) {
  const [url] = rules.addresses(text); const t = String(text || '');
  const kind = /포털|포탈|portal/i.test(t) ? 'portal' : /사내|회사|통합|윈도우|(?<![a-z])(?:sso|ad)(?![a-z])/i.test(t) ? 'company' : '';
  return { kind, origin: url ? new URL(url).origin : '' };
}

const PIN = /^(?:기억(?:해\s*(?:둔|놓은)|한)\s*)?(?:로그인|비밀번호|비번)(?:\s*기억하기)?(?:에|의)?\s*(?:pin|핀)(?:\s*번호)?(?:을|를|은|는)?\s*(?:좀\s*)?(걸|켜|설정|만들|바꾸|바꿔|변경|끄|꺼|풀어|없애)[가-힣\s]{0,12}$/i;

function createLoginKit({ logins, desk, now, openSettings, pin = () => ({ ok: false }) }) {
  const find = (at) => logins.list().filter((e) => (at.origin ? e.at.includes(at.origin) : at.kind ? e.kind === at.kind : true));
  function match(clean) {
    if (TOLD.test(clean) && ABOUT.test(clean.replace(TOLD, ' '))) return { kind: 'loginTold', at: which(clean) };
    const keep = clean.match(KEEP); if (keep && !/(?:^|\s)(?:방법|순서|기록)/.test(keep[1])) return { kind: 'loginKeep', at: which(keep[1]), name: keep[1] };
    const changed = clean.match(CHANGED); if (changed) { const at = which(changed[1]); const e = find(at); return e.length || at.kind ? { kind: 'loginKeep', at, id: e.length === 1 ? e[0].id : '', changed: true } : null; } // 모르는 비밀번호 이야기면 AI가 듣는다
    if (SHOW.test(clean)) return { kind: 'loginShow' };
    const lock = clean.match(PIN); if (lock) return { kind: 'loginPin', what: /끄|꺼|풀|없애/.test(lock[1]) ? 'off' : 'set' };
    const drop = clean.match(DROP); if (drop) { const e = find(which(drop[1])); return e.length ? { kind: 'loginDrop', all: e.map((x) => ({ id: x.id, name: x.name })) } : null; }
    return null;
  }
  function run(intent, { say }) {
    if (!logins.on()) return { content: say('로그인 기억하기가 꺼져 있어. 설정의 "웹 대신 보기"에서 켤 수 있어.', '로그인 기억하기가 꺼져 있어요. 설정의 "웹 대신 보기"에서 켤 수 있어요.') };
    if (!logins.canKeep() && intent.kind === 'loginKeep') return { content: say('이 PC에서는 잠가서 보관할 수가 없어. 로그인할 때마다 한 번씩 적어 줘.', '이 PC에서는 잠가서 보관할 수가 없어요. 로그인할 때마다 한 번씩 적어 주세요.') };
    if (intent.kind === 'loginTold') {
      if (!(now() || {}).ok) desk.open({ mode: 'keep', kind: intent.at.kind || (intent.at.origin ? logins.guess(intent.at.origin) : 'company'), origin: intent.at.origin });
      return { ok: true, content: say('비밀번호는 대화에 적지 말고, 방금 띄운 작은 창에 적어 줘. 대화에 적은 비밀번호는 가려서 남기지 않았어.', '비밀번호는 대화에 적지 마시고, 방금 띄운 작은 창에 적어 주세요. 대화에 적으신 비밀번호는 가려서 남기지 않았어요.') };
    }
    if (intent.kind === 'loginKeep') {
      const have = logins.list().find((e) => e.id === intent.id); const kind = have?.kind || intent.at.kind || (intent.at.origin ? logins.guess(intent.at.origin) : 'company');
      desk.open({ mode: 'keep', id: have?.id || '', kind, origin: intent.at.origin });
      return { ok: true, content: intent.changed ? say('작은 창을 띄웠어. 새 비밀번호를 적어 주면 그걸로 바꿔 둘게.', '작은 창을 띄웠어요. 새 비밀번호를 적어 주시면 그걸로 바꿔 둘게요.')
        : say('작은 창을 띄웠어. 거기 한 번만 적어 주면 이 PC에 잠가 두고, 다음부터는 내가 알아서 로그인할게.', '작은 창을 띄웠어요. 거기 한 번만 적어 주시면 이 PC에 잠가 두고, 다음부터는 제가 알아서 로그인할게요.') };
    }
    if (intent.kind === 'loginPin') {
      if (intent.what === 'off' && logins.canKeep() && !logins.pin.on()) return { content: say('지금은 PIN을 걸어 두지 않았어.', '지금은 PIN을 걸어 두지 않았어요.') };
      const r = pin(intent.what); return r.ok ? { ok: true, content: say('작은 창을 띄웠어. PIN은 대화에 적지 말고 거기에 적어 줘.', '작은 창을 띄웠어요. PIN은 대화에 적지 마시고 거기에 적어 주세요.') } : { content: say('이 PC에서는 잠가서 보관할 수가 없어.', '이 PC에서는 잠가서 보관할 수가 없어요.') };
    }
    if (intent.kind === 'loginShow') {
      const list = logins.list();
      if (!list.length) return { content: say('아직 기억해 둔 로그인이 없어. "포털 로그인 기억해 줘"라고 하면 적는 창을 띄울게.', '아직 기억해 둔 로그인이 없어요. "포털 로그인 기억해 줘"라고 하시면 적는 창을 띄울게요.') };
      const lines = list.map((e) => `- ${e.name} (${e.user})${e.at.length ? ` · ${e.at.slice(0, 2).map((o) => new URL(o).host).join(', ')}${e.at.length > 2 ? ` 외 ${e.at.length - 2}곳` : ''}` : ''}${e.wrong ? say(' · 안 맞아서 새로 적어야 해', ' · 안 맞아서 새로 적어야 해요') : ''}`);
      openSettings();
      return { content: [say('이렇게 기억하고 있어. 비밀번호는 나도 다시 보여 줄 수 없어.', '이렇게 기억하고 있어요. 비밀번호는 저도 다시 보여 드릴 수 없어요.'), ...lines, say('고치거나 지우는 자리를 열어 뒀어.', '고치거나 지우는 자리를 열어 뒀어요.')].join('\n') };
    }
    if (intent.all.length > 1) { openSettings(); return { content: say('기억해 둔 로그인이 여러 개야. 지울 자리를 열어 뒀으니 골라서 지워 줘.', '기억해 둔 로그인이 여러 개예요. 지울 자리를 열어 뒀으니 골라서 지워 주세요.') }; }
    const [e] = intent.all; logins.remove(e.id);
    return { ok: true, content: say(`${e.name} 로그인을 이 PC에서 지웠어.`, `${e.name} 로그인을 이 PC에서 지웠어요.`) };
  }
  return { kinds: ['loginTold', 'loginKeep', 'loginShow', 'loginDrop', 'loginPin'], match, run };
}
module.exports = { createLoginKit, which };
