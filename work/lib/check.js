'use strict';
// 카드 하나가 끝났는지 기계로 확인한다. 팀장이 옆에 없어도 여기를 지나면 합칠 수 있다.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadFeatures } = require('../../app/main/features/load');
const { runScenario } = require('./scenario');
const { comparePromise } = require('./skeleton');
const { changes, settings, scope, moved } = require('./snapshot');
const { missing } = require('./answers');
const { isCore } = require('../../scripts/core/owner');
const { covers } = require('../../scripts/core/fixes');

const ROOT = path.join(__dirname, '..', '..');

const GENERATED = /^specs\/(?:features\/)?[^/]+\.json$/;
const toPattern = (glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
// 틀에 있는 기능이 아니면 사내 폴더(site)에 만든다. 틀을 새로 바꿔 넣어도 남아 있게 하기 위해서다.
const homeOf = (feature, root = ROOT) => (fs.existsSync(path.join(root, 'app', 'features', feature)) ? `app/features/${feature}` : `site/features/${feature}`);
const filesOf = (card) => card.files || [`${homeOf(card.feature)}/**`];
const allows = (card, file) => GENERATED.test(file) || filesOf(card).some((g) => toPattern(g).test(file));
const run = (root, args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, maxBuffer: 50 * 1024 * 1024 });

// 끝낸 번호가 0일 때만 성공이다. 시작하지 못했거나 도중에 죽으면 번호가 없다(null).
const ran = (r) => r.status === 0;
const why = (r) => r.error?.message || (r.signal ? `도중에 멈췄어(${r.signal}).` : `${r.stdout || ''}\n${r.stderr || ''}`.trim()) || `끝낸 번호 ${r.status}`;

// 기능 코드가 ctx를 거치지 않으면 끄기, 하루 상한, 시계 바꾼 시험이 통하지 않는다.
const RULES = [
  [/\brequire\(\s*['"](?!\.\/)[^'"]*['"]\s*\)|\bimport\b[^\n]*\bfrom\b/, "기능은 자기 폴더의 파일(require('./...'))만 불러와. 나머지는 모두 ctx로 받아."],
  [/\bnew Date\(\s*\)|\bDate\.now\(/, '지금 시각은 ctx.now()로 얻어. 그래야 시계를 옮긴 시험이 맞아.'],
  [/\bfetch\s*\(|\bprocess\.|\bglobalThis\b|\bset(?:Timeout|Interval)\s*\(/, '통신, 프로세스, 타이머는 쓰지 않아. 사내 연결은 ctx.read, 시각은 rules의 when을 써.'],
  [/아직 만드는 중이야|\/\/ (?:TODO|할 일\s*\d)/, '뼈대의 안내 글이 남아 있어. 다 만들었으면 지워 줘.']
];
// CE몽이 바로 하는 말(ctx.speak)은 '반말|존댓말' 짝이고, 반말은 글말("~한다.")이 아니라 말하듯이 쓴다.
function lintSpeech(text) {
  const bad = [];
  for (const m of text.matchAll(/\bspeak\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g)) {
    const [casual, formal] = m[2].split('|');
    const line = text.slice(0, m.index).split('\n').length;
    if (formal === undefined) bad.push([line, "존댓말 짝이 없어. '반말|존댓말'로 적어 줘."]);
    else if (/[가-힣]다\./.test(casual)) bad.push([line, `반말은 말하듯이 써 줘("나뉜다." 대신 "나뉘어."): ${casual.slice(0, 60)}`]);
  }
  return bad;
}
function lintFeature(root, feature) {
  const home = homeOf(feature, root);
  const dir = path.join(root, home);
  const bad = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!name.endsWith('.js')) { bad.push(`${name}: 기능 폴더에는 .js 파일만 둬.`); continue; }
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    text.split('\n').forEach((line, i) => { for (const [rx, why] of RULES) if (rx.test(line)) bad.push(`${home}/${name}:${i + 1} ${why}`); });
    for (const [line, why] of lintSpeech(text)) bad.push(`${home}/${name}:${line} ${why}`);
    if (text.split('\n').length > 400) bad.push(`${name}: 400줄을 넘었어. 파일을 나눠 줘.`);
  }
  return bad;
}

async function checkCard(root, card, say) {
  const step = async (name, work) => {
    const bad = (await work()).filter(Boolean);
    say(`${bad.length ? '[고칠 것]' : '[통과]  '} ${name}`);
    for (const b of bad.slice(0, 6)) say(`    ${b.replace(/\n/g, '\n    ')}`);
    if (bad.length > 6) say(`    이 밖에 ${bad.length - 6}개`);
    return !bad.length;
  };
  if (card.human?.length && !await step('사람의 답', () => missing(card, root).map((q) => `아직 답이 없어: ${q}\n사람에게 물어보고 work/answers/${card.id}.md에 옮겨 적어 줘.`))) return false;
  const changed = changes(root);
  if (!changed) { say('시작한 기록이 없어. work.cmd start부터 해 줘.'); return false; }
  const files = scope(root) || filesOf(card);
  const code = changed.filter((c) => c.how !== '지움' && /\.js$/.test(c.file)).map((c) => c.file);
  const fixed = covers(root); // 까닭을 적어 둔 급한 틀 고침(core.cmd fix)은 카드 밖이어도 된다
  if (!await step('카드에 적힌 파일만 고쳤나', () => (changed.length ? changed.filter((c) => !allows({ files }, c.file) && !fixed.has(c.file) && !c.file.startsWith('site/fixes/')).map((c) => `${c.file} (${c.how}) 는 이 카드의 파일이 아니야. work.cmd undo ${c.file} 로 되돌려 줘.${isCore(c.file) ? ' 꼭 필요한 틀 고침이면 core.cmd fix "까닭"으로 적어 두면 돼.' : ''}`) : ['아직 바꾼 파일이 없어.']))) return false;
  const core = code.filter((f) => isCore(f) && !f.startsWith('tests/'));
  if (core.length && !card.feature) say(`[알림]   이 카드는 틀을 고쳤어(${core.slice(0, 3).join(', ')}). 새 틀을 넣으면 덮이니 core.cmd report로 밖에도 알려 줘(docs/SITE.md).`);
  if (moved(root)) say(`[알림]   카드를 하는 사이에 틀이 바뀌었어(${moved(root)}). 새 틀의 파일은 이 카드가 고친 것으로 세지 않아.`);
  for (const f of settings(root)) say(`[알림]   ${f}이 카드를 시작한 때와 달라졌어. 사람이 고친 것이 아니라면 사람에게 알리고 되돌려 줘.`);
  if (!await step('문법', () => code.map((f) => { const r = run(root, ['--check', f]); return ran(r) ? '' : `${f}\n${why(r).split('\n').slice(0, 5).join('\n')}`; }))) return false;
  if (card.feature) {
    if (!await step('기능 코드의 규칙', () => lintFeature(root, card.feature))) return false;
    // 고친 코드를 새로 읽어야 하므로 시험은 매번 새 프로세스(work.cmd)에서 돈다.
    const { features, errors } = loadFeatures();
    const mine = features.find((f) => f.id === card.feature);
    if (!await step('기능의 모양과 카드의 약속', () => (mine ? comparePromise(card, mine) : [errors.find((e) => e.id === card.feature)?.reason || `${homeOf(card.feature, root)}/feature.js가 없어.`]))) return false;
    let good = true;
    for (const s of card.tests || []) good = await step(`합격 시험: ${s.name}`, async () => (await runScenario([mine], s)).problems) && good;
    if (!good) return false;
  }
  if (!await step('규격 다시 만들기', () => { const r = run(root, ['scripts/specs.js']); return [ran(r) ? '' : why(r).slice(-800)]; })) return false;
  for (const command of card.commands || []) if (!await step(command.name, () => { const r = run(root, command.args); return [ran(r) ? '' : why(r).split('\n').slice(-12).join('\n')]; })) return false;
  return step('전체 시험(30초쯤)', () => {
    const all = (files) => run(root, ['--test', '--test-timeout=120000', '--test-reporter=tap', ...files]);
    let r = all(['tests/*.test.js', ...(fs.existsSync(path.join(root, 'site', 'tests')) ? ['site/tests/*.test.js'] : [])]);
    // PC가 바쁘면 시간에 기대는 시험이 가끔 어긋난다. 실패한 파일만 한 번 더 돌려 진짜 실패만 알린다.
    const again = !ran(r) && r.stdout ? [...new Set([...r.stdout.matchAll(/location: '.*?(site[\\/]+)?tests[\\/]+([\w.-]+\.test\.js):/g)].map((m) => `${m[1] ? 'site/' : ''}tests/${m[2]}`))] : [];
    if (again.length && again.length <= 5) r = all(again);
    if (ran(r)) return [];
    const out = (r.stdout || '').split('\n');
    const bad = out.map((l, i) => (/^\s*not ok/.test(l) ? `${l.trim()}\n${(out.slice(i, i + 30).find((x) => /error: /.test(x)) || '').trim().slice(0, 300)}` : '')).filter(Boolean).slice(0, 5);
    return bad.length ? bad : [`시험을 끝까지 돌리지 못했어.\n${why(r).slice(-500)}`];
  });
}
module.exports = { checkCard, filesOf, homeOf, allows, lintFeature };
