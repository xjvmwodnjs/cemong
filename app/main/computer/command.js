'use strict';
// "메모장 열어 줘", "'제목' 칸에 '회의록' 적고 저장해 줘"처럼 뜻이 하나인 말은 AI를 부르지 않고 바로 한다.
// 문장 전부를 알아들었을 때만 한다. 한 군데라도 모르면 null을 돌려주고 AI에게 넘긴다. 하면 안 되는 일은 여기서도 guard.js가 막는다.
const direct = require('./direct');

const Q = `["'“‘「]([^"'“”‘’「」]{1,300})["'”’」]`; // 따옴표 안의 글
const END = '(?:\\s*(?:줘|주세요|줄래|줘요|주라|봐)?\\s*[.!?]*$|\\s*[,.]?\\s+(?:그리고|그다음(?:에)?|그\\s*다음(?:에)?)\\s+)';
const AND = '(?:고\\s*(?:나서\\s*)?[,]?\\s+)';
const verb = (now, and) => `(?:(?:${now})${END}|(?:${and})${AND})`; // "적어 줘" 또는 "적고 …"
const WHO = '([가-힣A-Za-z0-9][가-힣A-Za-z0-9 ._-]{0,30}?)';
const EUL = '\\s*(?:을|를|은|는|만)?\\s*';
const rx = (s) => new RegExp(`^${s}`, 'i');
// 차례로 맞춰 본다. window가 있으면 그 창부터 맡는다.
const RULES = [
  [rx(`${WHO}\\s*(?:창|프로그램|앱)?${EUL}(?:새로\\s*)?${verb('열어|켜|실행해|띄워', '열|켜|실행하|띄우')}`), (m) => ({ open: m[1] })],
  [rx(`${WHO}\\s*(?:창|화면)?\\s*(?:으로|로)\\s*${verb('가|이동해|넘어가|바꿔|전환해', '가|이동하|넘어가|바꾸|전환하')}`), (m) => ({ go: m[1] })],
  // "엑셀 B3에 15 적어 줘", "C3을 '완료'로 바꿔 줘". 따옴표가 없으면 숫자만 받는다. "B3에 합계 적어 줘"는 계산해 달라는 말이다.
  ...['()', `${WHO}\\s*(?:창|화면)?\\s*(?:에서|에|의)?\\s+`].map((who) => [rx(`${who}([A-Z]{1,3}[1-9]\\d{0,5})\\s*(?:칸|셀)?\\s*(?:에다가|에다|에|을|를)\\s*(?:${Q}|(-?\\d[\\d,.]*%?))\\s*(?:이라고|라고|으로|로|을|를)?\\s*${verb('적어|입력해|써|써넣어|넣어|바꿔|고쳐', '적|입력하|쓰|써넣|넣|바꾸|고치')}`), (m) => ({ window: m[1] || undefined, do: 'type', target: m[2].toUpperCase(), text: m[3] ?? m[4] })]),
  [rx(`(?:${WHO}\\s*(?:창|화면)?\\s*(?:에서|에|의)\\s+)?${Q}\\s*(?:칸|란|항목)?\\s*(?:에|에다|에다가)\\s*${Q}\\s*(?:을|를|이라고|라고)?\\s*${verb('적어|입력해|써|써넣어|넣어', '적|입력하|쓰|써넣|넣')}`), (m) => ({ window: m[1], do: 'type', target: m[2], text: m[3] })],
  [rx(`(?:${WHO}\\s*(?:창|화면)?\\s*(?:에|에다|에다가)\\s*)?${Q}\\s*(?:을|를|이라고|라고)?\\s*${verb('적어|입력해|써|써넣어', '적|입력하|쓰|써넣')}`), (m) => ({ window: m[1], do: 'add', body: true, text: m[2] })],
  [rx(`(?:${WHO}\\s*(?:창|화면)?\\s*(?:에서|의)\\s+)?${Q}\\s*(?:칸|란|항목)?\\s*(?:에서|을|를)\\s*${Q}\\s*(?:을|를|으로|로)?\\s*${verb('골라|선택해', '고르|선택하')}`), (m) => ({ window: m[1], do: 'choose', target: m[2], text: m[3] })],
  [rx(`(?:${WHO}\\s*(?:창|화면)?\\s*(?:에서|의)\\s+)?${Q}\\s*(?:단추|버튼|메뉴|탭|링크|아이콘)?${EUL}${verb('눌러|클릭해|선택해', '누르|클릭하|선택하')}`), (m) => ({ window: m[1], do: 'click', target: m[2] })],
  [rx(`${WHO}\\s*(?:창|파일|문서)?${EUL}${verb('저장해', '저장하')}`), (m) => ({ window: m[1], do: 'key', text: 'ctrl+s' })],
  [rx(`(?:${WHO}\\s*(?:창|화면)?${EUL}\\s+)?(아래|밑|위)(?:으로|로|쪽으로)\\s*(?:조금|한\\s*번|더)?\\s*${verb('내려|올려|스크롤해|넘겨', '내리|올리|스크롤하|넘기')}`), (m) => ({ window: m[1], do: 'scroll', text: m[2] === '위' ? '-1' : '1' })]
];
const HERE = /^(?:(?:이|지금|현재)\s*)?(?:창|화면)?$/;
const TITLED = /^\s*(?:창|화면)/; // "경비 시스템 창에서 …". 모르는 이름이라도 창이라고 말했으면 열려 있는 창의 제목에서 찾는다
const FOLLOW = /^(?:저장해|저장하)/; // "…적고 저장해 줘". 앞에서 하던 창에

// 말 → [{ open }, { go }, { do, target, text, window }]. 하나라도 모르면 null.
function parse(text) {
  if (typeof text !== 'string' || text.length > 400 || /[\r\n]/.test(text)) return null;
  let rest = text.trim(); const out = [];
  while (rest) {
    if (out.length >= 6) return null;
    let took = null;
    if (out.length && FOLLOW.test(rest)) { const m = rx(verb('저장해', '저장하')).exec(rest); if (m) took = [{ do: 'key', text: 'ctrl+s' }, m]; }
    for (const [pattern, make] of took ? [] : RULES) { const m = pattern.exec(rest); if (m) { const step = make(m); if (known(step, out.length > 0, TITLED.test(m[0].slice((m[1] || '').length)))) { took = [step, m]; break; } } }
    if (!took) return null;
    out.push(took[0]); rest = rest.slice(took[1][0].length).trim();
  }
  return out.length ? out : null;
}
// 창 이름은 아는 프로그램이거나 "이 창", 또는 "○○ 창"일 때만. "보고서 열어 줘", "김대리에게 적어 줘"는 AI의 일이다.
function known(step, later, titled) {
  const name = step.open ?? step.go ?? step.window;
  const byTitle = () => { if (!titled || direct.norm(name).length < 2) return false; step.titled = true; return true; };
  if (step.open !== undefined) return Boolean(direct.programOf(name));
  if (step.go !== undefined) return Boolean(direct.programOf(name)) || (!HERE.test(name.trim()) && byTitle());
  if (name === undefined) return step.do === 'scroll' || later || step.do !== 'add'; // "'안녕'이라고 써 줘"만으로는 어디에 쓰라는지 모른다
  if (HERE.test(name.trim())) { step.window = undefined; return true; }
  return Boolean(direct.programOf(name)) || byTitle();
}

// 사람에게 할 말만 남긴다. 일꾼(AI)에게 하는 안내는 "~할 것."으로 끝난다.
const forPerson = (message) => String(message || '').split(/(?<=[.!?])\s+/).filter((s) => !/것\.$/.test(s)).join(' ').trim() || '여기서 막혔어.';

// 한 일 한 줄에서 확인 표시와 일꾼에게 하는 말을 뺀다.
const lineFor = (line) => line.replace(/ \((?:확인함|화면이 바뀐 것을 봄)\)$/, '').replace(/ ?새 창이 열렸을 수도 있어\(.*\)$/, '').replace(/ 화면에 보이는 데까지만 적었어\. 남은 (\d+)줄.*$/, ' 화면에 보이는 데까지만 적었어(남은 $1줄)');

function createCommands({ tasks, getConfig }) {
  function match(text) {
    const config = getConfig();
    if (config.capabilities?.computer === false && config.computer?.mode !== 'off') return null;
    const steps = parse(text);
    if (!steps) return null;
    if (!direct.usable(config)) return config.computer?.tasks === false ? null : { kind: 'screenOff' };
    // "물어보고"에서는 창을 열고 옮겨 가는 것까지만 바로 한다. 무엇을 적고 누르는 일은 카드를 거친다.
    if (!direct.isDirect(config) && steps.some((s) => s.do)) return null;
    return { kind: 'screen', steps };
  }
  const isOf = (app) => (w) => String(w.app).toLowerCase() === app || direct.names(w.app)[0] === direct.names(app)[0];
  // 제목으로 부른 창은 꼭 하나일 때만. 없거나 여럿이면 짐작하지 않는다.
  async function byTitle(name) {
    const said = direct.norm(name);
    const found = (await tasks.windows({ small: true })).filter((w) => direct.norm(w.title).includes(said));
    if (found.length !== 1) throw Object.assign(new Error(found.length ? `제목에 "${name}"이(가) 있는 창이 여러 개야.` : `제목에 "${name}"이(가) 있는 창이 없어.`), { friendly: true });
    return found[0];
  }
  async function windowOf(name, { signal, open, titled }) {
    if (!name) return null;
    if (titled) return byTitle(name);
    const app = direct.programOf(name);
    const found = (await tasks.windows({ small: true })).filter(isOf(app));
    return found[0] ?? (open ? tasks.openApp(app, { signal }) : null);
  }

  // { ok, done: [한 일], problem }. 아무것도 하지 않은 채 막혔으면 null을 돌려줘 AI가 이어받게 한다.
  // restore: 사용자가 적은 이름이나 연락처는 번호표로 바뀌어 온다. 이 PC의 화면에 적을 때는 되돌린다.
  async function run(steps, { signal, session, restore = (t) => t }) {
    const done = [];
    let last = null; // 마지막으로 다룬 창
    try {
      for (let i = 0; i < steps.length; i += 1) {
        const s = steps[i];
        if (s.titled && s.go !== undefined) { last = await byTitle(s.go); await tasks.show(last.handle); done.push(`${s.go} 창 앞으로 가져오기`); continue; }
        if (s.open !== undefined || s.go !== undefined) {
          const app = direct.programOf(s.open ?? s.go); const label = direct.names(app)[0];
          const had = (await tasks.windows({ small: true })).find(isOf(app));
          last = had ?? await tasks.openApp(app, { signal });
          if (had) await tasks.show(had.handle);
          done.push(`${label} ${had ? '앞으로 가져오기' : '열기'}`);
          continue;
        }
        const w = await windowOf(s.window, { signal, open: true, titled: s.titled }) ?? last ?? undefined;
        const bound = await tasks.prepare(w, { signal });
        if (!tasks.active(session) || tasks.state().handle !== bound.handle) await tasks.begin(bound, { signal, session, direct: true });
        last = bound;
        // 같은 창에서 이어지는 것은 모아서 한다.
        const batch = [s]; while (steps[i + 1]?.do && !steps[i + 1].window && batch.length < 8) batch.push(steps[i += 1]);
        const r = await tasks.run(batch.map(({ window: _w, titled: _t, body, ...step }) => ({ ...step, ...(step.text ? { text: restore(step.text) } : {}), ...(body ? { target: tasks.body() } : step.target ? { target: restore(step.target) } : {}) })));
        done.push(...r.lines);
        if (!r.ok) return done.length ? { ok: false, done, problem: forPerson(r.problem) } : r.refused ? { ok: false, done, problem: forPerson(r.problem) } : null;
        if (!r.verified) return { ok: false, done, problem: '마지막 것은 됐는지 확인하지 못했어. 화면을 한번 봐 줘.' };
      }
      return { ok: true, done };
    } catch (e) {
      if (signal?.aborted) throw e;
      if (!e.friendly) console.error('[screen]', e);
      return done.length || e.final ? { ok: false, done, problem: forPerson(e.message) } : null; // final: AI에게 넘겨도 똑같이 막히는 일
    } finally { tasks.done(); }
  }
  return { match, run };
}
module.exports = { createCommands, parse, forPerson, lineFor };
