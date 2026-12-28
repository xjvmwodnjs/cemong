'use strict';
// 작업 카드 진행 도구. 사람이든 코딩 에이전트든 같은 순서를 밟는다: 고르기 → 만들기 → 확인 → 끝내기.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, DIR, KINDS, readCards, readState, writeState, waitingFor } = require('../work/lib/cards');
const { checkCard, filesOf, homeOf } = require('../work/lib/check');
const { buildSkeleton } = require('../work/lib/skeleton');
const snapshot = require('../work/lib/snapshot');
const { tryConnection } = require('../work/lib/try');
const answers = require('../work/lib/answers');

const say = (text = '') => console.log(text);
const SIZE = { S: '작음', M: '보통', L: '큼' };
const HELP = ['작업 카드 도구', '  work.cmd list            카드 목록과 상태', '  work.cmd next            다음 카드를 골라 시작', '  work.cmd start F05       카드 하나를 시작(뼈대 파일이 생긴다)',
  '  work.cmd show F05        카드 내용 다시 보기', '  work.cmd check           다 됐는지 확인', '  work.cmd done            확인을 지난 카드를 끝냄', '  work.cmd undo [파일]     시작할 때로 되돌리기',
  '  work.cmd new "이름"      새 카드 초안 만들기', '  work.cmd people          사람이 알려줘야 하는 것 모아 보기(답을 적을 파일도 만든다)',
  '  work.cmd try 도구 [이름=값 …]  사내 연결 도구를 한 번 불러 결과의 모양만 보기', '  work.cmd try sync:id     자동 수집이 자료를 제대로 만드는지 보기', '  work.cmd try llm         사내 LLM API로 정말 대화와 도구가 되는지 보기(AI를 네 번 부름)', '  work.cmd try image       이미지 모델이 정말 그림을 보는지 시험 그림으로 보기(AI를 한두 번 부름)',
  '  work.cmd specs           규격(specs)을 코드에서 다시 만들기(여러 사람의 카드를 합친 뒤)', '  work.cmd speed [구역]    기능마다 걸리는 시간 재기(--save를 붙이면 다음에 견줄 기준으로 남긴다)'];
const kept = (r) => (r.kept ? `\n되돌리기 전 모습은 ${r.kept}에 남겨 뒀어. 사람이 만든 파일이 섞였으면 거기서 꺼내면 돼.` : '');
const need = (text) => { say(text); process.exitCode = 1; };

function statusOf(c, state) {
  if (state.done[c.id]) return '끝남';
  if (state.current === c.id) return '하는 중';
  if (waitingFor(c, state).length) return `기다림(${waitingFor(c, state).join(', ')} 먼저)`;
  return c.human?.length && answers.missing(c, ROOT).length ? '사람이 줄 것 있음' : '바로 시작 가능';
}

function show(c) {
  const list = (title, items) => { if (items?.length) { say(); say(title); items.forEach((x, i) => say(`  ${i + 1}. ${x}`)); } };
  say(`${'='.repeat(60)}\n${c.id}  ${c.title}  (${KINDS[c.kind]}, ${SIZE[c.size] || '보통'})\n${'='.repeat(60)}`);
  say(`왜: ${c.why}\n다 되면: ${c.result}`);
  if (c.human?.length) {
    const wait = answers.missing(c, ROOT);
    list(`사람에게 먼저 받을 것 (적는 곳: work/answers/${c.id}.md)`, answers.read(c, ROOT).map((x) => `${x.q}${x.a ? `\n     답: ${x.a.replace(/\n/g, '\n         ')}` : ''}`));
    if (wait.length) say('\n  ※ 답이 비어 있는 것부터 사람에게 한 번에 물어보고 그 파일에 옮겨 적는다. 짐작해서 채우지 않는다. 비밀번호, 키, 토큰은 받지 않는다(앱 설정의 비밀 칸에 사람이 직접 넣는다).');
  }
  list('먼저 읽을 것', [...(c.feature ? ['docs/FEATURES.md (기능을 만드는 데 필요한 것은 여기 다 있다)'] : []), ...(c.read || [])]);
  list('고칠 수 있는 파일 (이 밖은 고치지 않는다)', filesOf(c));
  list('순서', c.steps || (c.make ? ['뼈대 파일의 주석이 적은 대로 함수 안을 채운다. 이름, 권한, 때는 바꾸지 않는다.', '아래 합격 시험이 모두 통과할 때까지 고친다.'] : undefined));
  list('지킬 것', c.rules);
  if (c.tests?.length) {
    say(`\n합격 시험 (${c.tests.length}개. 적는 법은 docs/FEATURES.md의 "합격 시험")`);
    for (const t of c.tests) { say(`  - ${t.name}`); if (t.given) say(`      상황: ${JSON.stringify(t.given)}`); t.do.forEach((d, i) => say(`      ${i + 1}) ${JSON.stringify(d)}`)); }
  }
  list('사람이 마지막에 눈으로 볼 것', c.verify);
  list('더 하고 싶다면 (지금 하지 말고 새 카드로)', c.more);
  say('\n끝내는 법: work.cmd check 를 고칠 것이 없을 때까지 돌리고, work.cmd done 을 한다.');
}

function start(c, state) {
  if (state.current && state.current !== c.id) return need(`지금 ${state.current}를 하는 중이야. 끝내거나(work.cmd done) 되돌린 뒤(work.cmd undo) 시작해 줘.`);
  if (state.done[c.id]) return need(`${c.id}는 이미 끝났어. 고칠 것이 있으면 새 카드로 만들어 줘(work.cmd new).`);
  const wait = waitingFor(c, state);
  if (wait.length) return need(`${wait.join(', ')}를 먼저 끝내야 해.`);
  if (state.current !== c.id) {
    snapshot.take(ROOT, filesOf(c));
    answers.form(c, ROOT);
    writeState({ ...state, current: c.id, checked: null });
    const file = path.join(ROOT, homeOf(c.feature || '-'), 'feature.js');
    if (c.make && !fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buildSkeleton(c)); say(`뼈대를 만들었어: ${homeOf(c.feature)}/feature.js\n`); }
    else if (c.make) say(`이미 있는 기능에 더하는 카드야: ${homeOf(c.feature)}/feature.js를 이어서 고쳐 줘. 지금 되는 것은 그대로 되어야 해.\n`);
  }
  return show(c);
}

const commands = {
  list(cards, state) {
    const count = cards.filter((c) => state.done[c.id]).length;
    say(`카드 ${cards.length}장 가운데 ${count}장 끝남\n`);
    for (const [kind, name] of Object.entries(KINDS)) {
      const mine = cards.filter((c) => c.kind === kind);
      if (!mine.length) continue;
      say(`[${name}]`);
      for (const c of mine) say(`  ${c.id.padEnd(5)}${statusOf(c, state) === '끝남' ? '✔' : ' '} ${c.title}  -  ${statusOf(c, state)}`);
      say();
    }
  },
  next(cards, state) {
    if (state.current) { say(`하던 카드가 있어. 이어서 하자.\n`); return show(cards.find((c) => c.id === state.current)); }
    const c = cards.find((x) => statusOf(x, state) === '바로 시작 가능');
    if (c) return start(c, state);
    say('바로 할 수 있는 카드는 다 끝났어! 남은 카드는 사람이 알려줘야 할 것이 있어.\n');
    return commands.people(cards, state);
  },
  show: (cards, state, c) => show(c),
  start: (cards, state, c) => start(c, state),
  async check(cards, state) {
    const c = cards.find((x) => x.id === state.current);
    if (!c) return need('하는 중인 카드가 없어. work.cmd next 로 시작해 줘.');
    const good = await checkCard(ROOT, c, say);
    writeState({ ...readState(), checked: good ? snapshot.stamp(ROOT) : null });
    if (!good) return need('\n아직이야. [고칠 것] 아래에 적힌 것부터 고치고 다시 work.cmd check. 시험을 고쳐서 통과시키지 않는다.');
    say('\n모두 통과! work.cmd done 으로 끝내 줘.');
    if (c.verify?.length) { say('사람이 눈으로 볼 것:'); c.verify.forEach((v) => say(`  - ${v}`)); }
  },
  done(cards, state) {
    const c = cards.find((x) => x.id === state.current);
    if (!c) return need('하는 중인 카드가 없어.');
    if (!state.checked || state.checked !== snapshot.stamp(ROOT)) return need('확인을 지난 뒤에 끝낼 수 있어. work.cmd check 를 먼저 돌려 줘(확인한 뒤 또 고쳤어도 다시).');
    const files = snapshot.changes(ROOT).map((x) => `${x.file} (${x.how})`);
    const settings = snapshot.settings(ROOT);
    writeState({ done: { ...state.done, [c.id]: { at: new Date().toISOString().slice(0, 10), ...(settings.length ? { settings } : {}) } }, current: null });
    snapshot.clear(ROOT);
    const cardFile = /^N\d+$/.test(c.id) ? `, work/cards/${c.id}.json` : '';
    say(`${c.id} ${c.title} 끝!\n바뀐 파일:\n${files.map((f) => `  ${f}`).join('\n')}${settings.length ? `\n사람이 볼 것: 하는 동안 ${settings.join(', ')}도 바뀌었어. 직접 고친 것이 맞는지 봐 줘.` : ''}\n\ngit을 쓰고 있으면 이 파일들과 work/state.json${cardFile}을 커밋해 줘. work/answers/${c.id}.md를 적었으면 그 파일도 함께 넣어 줘. 제목: ${c.id} ${c.title}\n다음 카드: work.cmd next`);
  },
  undo(cards, state, _c, arg) {
    if (!state.current) return need('하는 중인 카드가 없어.');
    if (arg) { const f = arg.replace(/\\/g, '/'); const r = snapshot.restore(ROOT, (x) => x === f); return say(r.count ? `${f}를 되돌렸어.${kept(r)}` : '그 파일은 바뀐 것이 없어.'); }
    const r = snapshot.restore(ROOT);
    writeState({ done: state.done, current: null });
    snapshot.clear(ROOT);
    const cardFile = /^N\d+$/.test(c.id) ? `, work/cards/${c.id}.json` : '';
    say(`파일 ${r.count}개를 시작할 때로 되돌렸어. ${r.missed.length ? `큰 파일은 직접 되돌려 줘: ${r.missed.join(', ')}` : ''}${kept(r)}`);
  },
  people(cards, state) {
    const mine = cards.filter((c) => c.human?.length && !state.done[c.id]);
    if (!mine.length) return say('사람에게 받을 것이 없어!');
    for (const c of mine) { answers.form(c, ROOT); say(`${c.id} ${c.title}`); answers.read(c, ROOT).forEach((x) => say(`  ${x.a ? '✔' : '-'} ${x.q}`)); say(); }
    say('답은 work/answers/(카드 번호).md에 적어 줘. 다 적힌 카드는 work.cmd next가 알아서 시작해.');
  },
  specs() {
    const r = spawnSync(process.execPath, ['scripts/specs.js'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    if (r.status !== 0) return need(`규격을 만들지 못했어.\n${r.stderr || r.stdout || r.error?.message || ''}`);
    say('규격을 다시 만들었어. 이제 test.cmd를 한 번 돌려 줘.');
  },
  // 카드를 끝낸 뒤 느려진 것이 없는지 볼 때 쓴다. 연습 자료로만 재고 AI는 부르지 않는다.
  speed(_cards, _state, _c, arg, values) {
    const r = spawnSync(process.execPath, ['scripts/speed.js', ...(arg ? [arg] : []), ...values], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    if (r.status !== 0) need('재다가 멈췄어. 위의 글을 봐 줘.');
  },
  try: (_cards, _state, _c, name, values) => tryConnection(ROOT, name, values, say, need),
  new(cards, _state, _c, title) {
    if (!title) return need('이름을 함께 적어 줘. 예: work.cmd new "회의실 비면 알려주기"');
    const n = Math.max(0, ...cards.map((c) => (/^N(\d+)$/.exec(c.id) || [])[1] || 0)) + 1;
    const id = `N${String(n).padStart(2, '0')}`;
    const draft = { id, title: String(title).slice(0, 40), kind: 'feature', feature: `idea-${n}`, size: 'M', order: 500 + n, needs: [], why: '왜 필요한지 한 줄', result: '다 되면 사용자가 무엇을 보게 되는지 한 줄',
      make: { about: '설정 화면에 보일 설명', on: true, needs: [], cards: [{ id: 'main', order: 90, does: '무엇을 모아 어떤 카드를 돌려줄지' }], actions: { go: '버튼을 누르면 무엇을 하는지' } },
      rules: [], tests: [{ name: '보여줄 것이 없으면 카드를 그리지 않는다', do: [{ card: 'main', expect: { card: false } }] }] };
    const file = path.join(DIR, `${id}.json`);
    fs.writeFileSync(file, `${JSON.stringify(draft, null, 1)}\n`);
    say(`초안을 만들었어: work/cards/${id}.json\ndocs/FEATURES.md의 "새 카드 쓰는 법"대로 feature 이름, why, result, make, tests를 채운 뒤 work.cmd start ${id}`);
  }
};

async function main([name = 'help', arg, ...values]) {
  if (!Object.hasOwn(commands, name)) { say(HELP.join('\n')); if (name !== 'help') process.exitCode = 1; return; }
  const { cards, errors } = readCards();
  for (const e of errors) say(`읽지 못한 카드 ${e.name}: ${e.reason}`);
  const state = readState();
  const c = ['show', 'start'].includes(name) ? cards.find((x) => x.id.toLowerCase() === String(arg || state.current || '').toLowerCase()) : null;
  if (['show', 'start'].includes(name) && !c) { need('그런 카드가 없어. work.cmd list 로 번호를 봐 줘.'); return; }
  await commands[name](cards, state, c, arg, values);
}
main(process.argv.slice(2)).catch((e) => { console.error(e); process.exitCode = 1; });
