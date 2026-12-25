'use strict';
// 회사에 앉히는 한 문. 지금 어디까지 됐는지 보고, 할 일 하나와 명령 하나만 보여 준다.
const path = require('node:path');
const readline = require('node:readline/promises');
const { spawn, spawnSync } = require('node:child_process');
const { FILE, readSheet, render } = require('./align/sheet');
const { writeSafe, keepCopy } = require('./align/files');
const { lookOpenCode } = require('./scout/pc');
const { rank, isPublic } = require('../app/main/opencode/easy');
const { look, mark, readMarks, writeMarks } = require('./setup/state');
const { STEPS, statusOf, current, commandOf } = require('./setup/steps');

const ROOT = path.resolve(__dirname, '..');
const HELP = `CE몽 놓기 도우미: 지금 할 일 하나만 알려 줘요
  setup.cmd          지금 할 일을 보고, Enter를 누르면 바로 해요
  setup.cmd ok       사람이 한 일을 "했어요"라고 알려요
  setup.cmd later    회사의 답을 기다리는 일이면 미루고 다음 것을 봐요
  setup.cmd all      처음부터 끝까지 순서를 봐요
  setup.cmd sheet    맞춤표를 열어 적고, 적은 것을 설정 파일로 옮겨요
  setup.cmd ai       사내 OpenCode의 모델을 골라요(번호를 붙이면 바로: setup.cmd ai 2)
  setup.cmd reset    미뤄 둔 것을 다시 꺼내요
회사 서버나 AI에 물어보는 일은 그 일을 시작할 때만 해요. 이 화면은 이 폴더의 파일만 봐요.`;

function show(s, say) {
  const step = current(s);
  const n = STEPS.filter((x) => statusOf(x, s) === 'done').length;
  say(`CE몽 놓기  ${'■'.repeat(n)}${'□'.repeat(STEPS.length - n)}  ${STEPS.length}걸음 가운데 ${n}걸음 끝`);
  if (s.sheetError) say(`\n맞춤표에 고칠 곳이 있어요: ${s.sheetError}\n${FILE}을 고친 뒤 다시 해요.`);
  if (!step) { say('\n모두 마쳤어요. 이제 기능을 늘릴 차례예요: work.cmd next (docs\\WORKER.md)'); return null; }
  say(`\n지금 할 일: ${step.title}`);
  step.tell(s).forEach((t) => say(`  ${t}`));
  const run = commandOf(step, s);
  if (run) say(`\n  명령: ${run.join(' ')}`);
  if (step.wait) say('  지금 못 하면: setup.cmd later');
  const waiting = STEPS.filter((x) => x !== step && statusOf(x, s) === 'later');
  if (waiting.length) say(`\n기다리는 중: ${waiting.map((x) => x.title).join(', ')} (답이 오면 setup.cmd reset)`);
  return step;
}

function all(s, say) {
  const now = current(s);
  STEPS.forEach((x, i) => { const at = statusOf(x, s); say(`  ${String(i + 1).padStart(2)}. ${at === 'done' ? '끝  ' : x === now ? '지금' : at === 'later' ? '대기' : '    '} ${x.title}`); });
  say('\n자세한 설명: docs\\START.md');
}

function writeModel(root, model) {
  const sheet = readSheet(root);
  if (sheet?.problems.length) throw new Error('맞춤표에 고칠 것이 있어 적지 않았어요. align.cmd로 먼저 봐요.');
  const raw = structuredClone(sheet?.raw || {});
  raw['사내 AI'] = { ...raw['사내 AI'], 모델: model };
  if (sheet) keepCopy(root, [FILE]);
  writeSafe(path.join(root, FILE), render(raw));
}

async function chooseAi(root, pick, { say, input, find, align }) {
  const wanted = readSheet(root)?.values['사내 AI']?.모델;
  if (wanted && !pick) return align(['apply']);
  say('이 PC의 OpenCode를 보고 있어요...');
  const found = await find();
  if (!found) { say('OpenCode를 찾지 못했어요. 사내 배포처에서 설치하고 한 번 로그인한 뒤 다시 해요. 다른 곳에 설치했으면 맞춤표의 [사내 AI] "OpenCode 위치"에 적어요.'); return 1; }
  const models = rank(found.models); // 업무에 쓸 만한 것이 앞에 온다. 고르는 것은 사람이다
  if (!models.length) { say(`OpenCode ${found.version}은 있는데 모델이 안 보여요. OpenCode를 한 번 열어 로그인한 뒤 다시 해요.`); return 1; }
  const shown = models.slice(0, 20);
  if (!pick) {
    shown.forEach((m, i) => say(`  ${String(i + 1).padStart(2)}. ${m}${isPublic(m) ? '   ← 회사 밖의 AI일 수 있어요' : ''}`));
    if (models.length > shown.length) say(`  … 그 밖에 ${models.length - shown.length}개는 맞춤표의 [사내 AI] "모델"에 이름을 그대로 적어요.`);
    if (!input) { say('\n회사가 허락한 것의 번호를 붙여 다시 해요. 예: setup.cmd ai 1'); return 0; }
  }
  const answer = pick || await input('\n회사가 허락한 모델의 번호(그만두려면 Enter): ');
  const model = /^\d+$/.test(answer) ? shown[Number(answer) - 1] : models.find((m) => m === answer);
  if (!model) { say(answer ? '그런 번호가 없어요.' : '그대로 뒀어요.'); return answer ? 1 : 0; }
  writeModel(root, model);
  say(`맞춤표에 적었어요: ${model}\n`);
  return align(['apply']);
}

// 맞춤표를 열어 주고, 다 적었다고 하면 바로 설정 파일로 옮긴다.
async function editSheet(root, { say, input, align, open }) {
  if (!readSheet(root)) writeSafe(path.join(root, FILE), render());
  if (!input) { say(`${FILE}을 열어 아는 칸만 적고 저장한 뒤 align.cmd apply 해요.`); return 0; }
  open(path.join(root, FILE));
  await input('맞춤표를 열었어요. 아는 칸만 적고 저장(Ctrl+S)한 뒤 여기로 돌아와 Enter를 눌러요: ');
  return align(['apply']);
}
const notepad = (file) => { try { spawn('notepad.exe', [file], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* 메모장이 없으면 직접 연다 */ } };

async function main(argv, { root = ROOT, say = console.log, input = null, run = null, open = notepad, find = lookOpenCode, electron, align = (args) => require('./align').main(args, { root, say }) } = {}) {
  const [name = 'show', value, ...rest] = argv;
  if (rest.length || !['show', 'ok', 'later', 'all', 'ai', 'sheet', 'reset'].includes(name) || (value !== undefined && name !== 'ai')) { say(HELP); return name === '--help' ? 0 : 2; }
  const see = () => look(root, electron === undefined ? {} : { electron });
  if (name === 'ai') return chooseAi(root, value, { say, input, find, align });
  if (name === 'sheet') return editSheet(root, { say, input, align, open });
  if (name === 'all') { all(see(), say); return 0; }
  if (name === 'reset') { writeMarks(root, { ...readMarks(root), later: [] }); show(see(), say); return 0; }
  if (name === 'ok' || name === 'later') {
    const s = see();
    const step = current(s);
    if (!step) { show(s, say); return 0; }
    if (name === 'ok' ? !step.confirm || commandOf(step, s)?.[0] === 'align.cmd' : !step.wait && !step.confirm) { say(name === 'ok' ? `"${step.title}"은 했는지 이 도구가 직접 봐요. 아래 명령을 먼저 해요.\n` : `"${step.title}"은 회사의 답 없이 지금 할 수 있어요.\n`); show(s, say); return 1; }
    if (name === 'ok') mark(root, step.id); else writeMarks(root, { ...s.marks, later: [...new Set([...s.marks.later, step.id])] });
    say(name === 'ok' ? `끝: ${step.title}\n` : `미뤘어요: ${step.title}\n`);
    show(see(), say);
    return 0;
  }
  for (;;) {
    const s = see();
    const step = show(s, say);
    const command = step && commandOf(step, s);
    if (!command || !input || !run) return 0;
    if (/^n|^ㅜ/i.test((await input('\nEnter를 누르면 바로 해요. 나중에 하려면 n: ')).trim())) return 0;
    say('');
    const code = await run(command);
    say('');
    if (current(see())?.id === step.id) { if (code) say('아직 끝나지 않았어요. 위에 나온 안내를 보고 다시 해요.'); return code || 0; } // 사람이 이어서 할 일이 있다
  }
}
module.exports = { main, HELP };

if (require.main === module) {
  const tty = process.stdin.isTTY && process.stdout.isTTY && !process.env.CEMONG_NO_PAUSE;
  const ask = async (q) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); try { return await rl.question(q); } finally { rl.close(); } };
  const env = { ...process.env, CEMONG_NO_PAUSE: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = async ([file, ...args]) => (file === 'setup.cmd' ? main(args, { input: ask }) : spawnSync('cmd.exe', ['/d', '/c', file, ...args], { cwd: ROOT, stdio: 'inherit', env }).status ?? 1);
  main(process.argv.slice(2), tty ? { input: ask, run } : {}).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 2; });
}
