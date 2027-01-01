'use strict';
// 틀 관리 도구. 틀(밖에서 고침)과 사내 것(site)을 떼어 놓고, 고장을 회사 정보 없이 알리고, 새 틀만 바꿔 넣는다. 안내서는 docs/SITE.md
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, readManifest, compare, fingerprint } = require('./core/owner');
const { update, undo } = require('./core/update');
const fixes = require('./core/fixes');
const { build, leaks, WHERE } = require('./core/report');
const { brief } = require('./core/read');
const { shape, sample } = require('./core/shape');
const site = require('../app/main/site');

const say = (text = '') => console.log(text);
const HELP = ['틀 관리 도구', '  core.cmd status              틀이 받은 그대로인지, 사내 것이 제자리에 있는지', '  core.cmd report --where=화면  고장 신고서 만들기(회사 정보 없이)', `                               어디서: ${Object.keys(WHERE).join(', ')} / --often=늘, 가끔, "한 번"`,
  '  core.cmd shape 파일.json      자료의 모양만 뽑기(값과 칸 이름은 빠짐)', '  core.cmd fix "까닭"           급히 고친 틀을 적어 두기(새 틀을 넣어도 다시 얹음). 까닭 없이 하면 목록', '  core.cmd update 꾸러미.zip    새 틀에서 무엇이 바뀌는지와 지문 보기(아직 넣지 않음)', '  core.cmd update 꾸러미.zip 지문  새 틀 넣기(사내 것은 그대로, 시험이 실패하면 저절로 되돌림)', '  core.cmd undo                방금 넣은 틀 되돌리기', '',
  '회사 밖에서 쓰는 것', '  core.cmd read 신고서.txt      신고서에 코드를 붙여 틀을 고칠 AI에게 줄 글로', '  core.cmd sample 모양.json     모양대로 지어낸 자료 만들기'];
const need = (text) => { say(text); process.exitCode = 1; };
const option = (args, name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const listed = (title, list) => { if (list.length) { say(`${title} ${list.length}개`); list.slice(0, 12).forEach((f) => say(`  ${f}`)); if (list.length > 12) say(`  이 밖에 ${list.length - 12}개`); } };

const commands = {
  status() {
    const manifest = readManifest(ROOT);
    if (!manifest) say('틀의 표(kit-manifest.json)가 없어요. 회사 밖의 개발 저장소이거나 0.13.0 전의 키트예요.');
    else {
      const r = compare(ROOT, manifest);
      say(`틀 ${r.version} · 지문 ${fingerprint(manifest)} · 파일 ${Object.keys(manifest.core).length}개`);
      if (!r.changed.length && !r.missing.length) say('틀은 받은 그대로예요.');
      const kept = fixes.covers(ROOT);
      listed('사내에서 고치고 까닭을 적어 둔 틀 파일(새 틀을 넣어도 다시 얹어요)', r.changed.filter((f) => kept.has(f)));
      listed('사내에서 고친 틀 파일(새 틀을 넣으면 덮여요. 계속 쓰려면 core.cmd fix "고친 까닭")', r.changed.filter((f) => !kept.has(f)));
      listed('없어진 틀 파일', r.missing);
      listed('틀 자리에 새로 생긴 파일(site 폴더로 옮기면 틀을 바꿔도 안전해요)', r.added);
    }
    const { loadFeatures } = require('../app/main/features/load');
    const { loadPacks } = require('../app/main/packs');
    const own = fs.existsSync(site.sitePath('features')) ? fs.readdirSync(site.sitePath('features'), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => d.name) : [];
    const loaded = loadFeatures();
    say(`\n사내 것: 기능 ${own.length}개, 낱말 ${site.words().say.size + site.words().final.length + site.words().apps.size}개, 지시문 ${site.prompt().length}자`);
    const problems = [...loaded.errors.map((e) => `기능 ${e.id}: ${e.reason}`), ...loadPacks({ enabled: [] }).status([]).issues.map((e) => `묶음 ${e.id}: ${e.reason}`), ...site.words().problems, ...site.learned().problems, ...require('../app/main/ingest/sealed').readOwn().problems, ...require('../app/main/web/rules').teamPlaces().problems, ...(require('../app/main/crm/table').table().problems || [])];
    if (problems.length) need(problems.map((p) => `고칠 것  ${p}`).join('\n')); else say('모두 틀과 잘 맞아요.');
  },
  report(args) {
    const dataDir = path.resolve(option(args, 'data') || path.join(process.env.APPDATA || '', 'CEmong'));
    const where = option(args, 'where') || '';
    if (where && !WHERE[where]) return need(`--where는 ${Object.keys(WHERE).join(', ')} 가운데 골라 주세요.`);
    const { text, words, empty } = build({ root: ROOT, dataDir, where, often: option(args, 'often') || '' });
    const bad = leaks(text, words);
    if (bad.length) return need(`회사 것으로 보이는 글이 섞여서 만들지 않았어요: ${bad.join(', ')}\n이 도구의 고장이에요. 신고서 없이 "신고서가 막힘: ${bad.map((b) => b.replace(/\(.*/, '')).join(', ')}"이라고만 알려 주세요.`);
    const dir = path.resolve(option(args, 'out') || path.join(ROOT, '고장신고'));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `신고-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.txt`);
    fs.writeFileSync(file, `\ufeff${text.replace(/\n/g, '\r\n')}`);
    say(`${text}\n${'-'.repeat(60)}\n저장한 곳: ${path.relative(ROOT, file) || file}`);
    if (empty) say('오류 기록이 아직 없어요. 고장을 한 번 다시 낸 뒤 만들면 더 쓸모 있어요.');
    say('위에 보이는 것이 전부예요. 회사 것이 없는지 눈으로 읽어 보고, 회사의 반출 절차를 거쳐 가지고 나가세요. 짧으면 손으로 옮겨 적어도 돼요.');
  },
  shape([file, ...args]) {
    if (!file) return need('파일을 알려 주세요. 예: core.cmd shape 응답.json');
    const raw = fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '');
    let value; try { value = JSON.parse(raw); } catch { value = raw; }
    const out = JSON.stringify(shape(value), null, 1);
    if (option(args, 'out')) fs.writeFileSync(option(args, 'out'), out); 
    say(out);
  },
  sample([file]) { say(JSON.stringify(sample(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''))), null, 1)); },
  read([file]) { say(brief(ROOT, fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '').replace(/\r\n/g, '\n'))); },
  update(args) {
    const [from, print] = args.filter((a) => a && !a.startsWith('--'));
    if (!from) return need('새 틀 꾸러미(ZIP이나 푼 폴더)를 알려 주세요. 예: core.cmd update CEmong_Core_v0.13.1.zip');
    if (!update({ root: ROOT, from, print: print || null, say, keep: args.includes('--keep'), force: args.includes('--force'), replace: args.includes('--replace') }).ok) process.exitCode = 1;
  },
  fix([why, ...files]) {
    if (!why) { const all = fixes.list(ROOT); return say(all.length ? all.map((f) => `${f.id}  ${f.why}\n${Object.keys(f.files).map((rel) => `    ${rel}`).join('\n')}`).join('\n') : '적어 둔 임시 고침이 없어요. 틀을 급히 고쳤으면 core.cmd fix "고친 까닭"으로 적어 두세요.'); }
    const f = fixes.save(ROOT, why, files);
    say(`적어 두었어요: ${f.why}\n${Object.keys(f.files).map((rel) => `  ${rel}`).join('\n')}\n새 틀을 넣을 때 그 파일이 그대로면 다시 얹어요. 밖의 개발자에게도 알려 주면(core.cmd report) 다음 틀에 들어갈 수 있어요.`);
  },
  undo() { const r = undo(ROOT); say(`전 틀${r.from ? ` ${r.from}` : ''}로 되돌렸어요(파일 ${r.count}개). 사내 것은 그대로예요.`); }
};

try {
  const [name = 'help', ...args] = process.argv.slice(2);
  if (Object.hasOwn(commands, name)) commands[name](args); else { say(HELP.join('\n')); if (name !== 'help') process.exitCode = 1; }
} catch (e) { if (e.friendly || e.code === 'ENOENT') need(e.friendly ? e.message : `파일을 찾지 못했어요: ${path.basename(e.path || '')}`); else { console.error(e); process.exitCode = 1; } }
