'use strict';
// 새 판 내보내기 도구. 만들기 → 시험 → 서명 → 팀 공유 폴더나 저장 서버에 두기까지 한 번에 한다. 각자의 CE몽이 알아서 받아 갈아입는다. 안내서는 docs/UPDATE.md
const fs = require('node:fs');
const path = require('node:path');
const { KEY_FILE, home, hasKey, makeKey, openKey, askHidden, stop } = require('./release/key');
const { pack, nextNumber } = require('./release/pack');
const place = require('./release/place');
const { buildApp } = require('./package');
const { runTests } = require('./core/update');
const { validate } = require('./specs-validate');

const ROOT = path.resolve(__dirname, '..');
const HELP = `새 버전 내보내기
  release.cmd key             배포 열쇠를 만들어요. 처음 한 번만
  release.cmd to "폴더"       보낼 곳을 정해요(팀 공유 폴더, 또는 저장 서버의 저장 폴더)
  release.cmd go              만들고, 시험하고, 서명해서 내보내요
      --note="바뀐 것"        갈아입은 뒤 말풍선에 함께 보여 줄 한마디
      --share=10              열 명 가운데 한 명꼴로 먼저(0이면 "먼저 받아 보기"를 켠 사람만)
      --over=60               이만큼(분)에 걸쳐 나눠 받기
  release.cmd share 100       나눠 주는 몫을 늘려요
  release.cmd stop            나눠 주기를 멈춰요. 이미 갈아입은 사람은 그대로예요
  release.cmd start           멈춘 것을 다시 나눠 줘요
  release.cmd back            지금 판을 거둬들여요. 갈아입은 사람도 전 판으로 돌아가요
  release.cmd status          지금 무엇이 나와 있는지
비밀 열쇠의 암호는 사람이 직접 쳐요. 누가 어떤 판을 쓰는지는 모으지 않아요. 자세한 것은 docs/UPDATE.md`;

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { if (e.code === 'ENOENT') return undefined; throw stop(`${path.basename(file)}을 읽지 못했어요: ${String(e.message).slice(0, 120)}`); } };
const mb = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)}MB`);
const samePath = (a, b) => Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/* io.ask(질문) → 암호   io.say(글)   build, test는 시험에서 바꿔 끼운다 */
function createTool({ root = ROOT, dir = home(), say = console.log, ask = askHidden, build = buildApp, test = runTests, now = () => new Date() }) {
  const at = (...p) => path.join(root, ...p);
  const memo = path.join(dir, 'place.json');
  const target = () => readJson(memo)?.to || '';
  const pinned = () => readJson(at('policy.json'))?.locked?.update?.key || '';
  const schema = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'specs', name), 'utf8'));
  const unlock = async () => openKey(dir, await ask('배포 열쇠의 암호: '));
  const WHY = { none: '아직 내보낸 판이 없어요. release.cmd go로 내보내요.', unsigned: '손으로 둔 안내문(latest.json)만 있어요. release.cmd go로 내보내면 자동 업데이트가 시작돼요.', forged: '나와 있는 안내문의 서명이 이 PC의 열쇠와 달라요. 다른 담당자의 열쇠로 내보냈거나 누가 바꾼 것이에요.', shape: '나와 있는 안내문을 이 판이 읽지 못해요. 더 새 키트에서 내보낸 것이에요.' };
  const nextTurn = (card) => Math.max(+now(), (card?.turn || 0) + 1);

  // 틀린 정책이 나가면 모두의 AI가 한꺼번에 꺼진다. 내보내기 전에 앱과 같은 눈으로 본다
  function checkTeamFiles(publicKey) {
    const policy = readJson(at('policy.json'));
    if (!policy) throw stop('policy.json이 없어요. align.cmd apply로 먼저 만들어요.');
    const errors = validate(schema('policy.schema.json'), policy).map((e) => `policy.json ${e}`);
    const links = readJson(at('connections.json'));
    if (links) errors.push(...validate(schema('connections.schema.json'), links).map((e) => `connections.json ${e}`));
    const { createConfig } = require('../app/main/config');
    const seen = createConfig({ file: at('dist', '.none.json'), policyFiles: [at('policy.json')], readOnly: true }).policy();
    if (seen.broken) errors.push(...seen.errors.map((e) => `policy.json ${e.reason}`));
    if (errors.length) throw stop(`팀 설정에 틀린 곳이 있어 내보내지 않았어요.\n  ${errors.slice(0, 8).join('\n  ')}`);
    if (pinned() !== publicKey) throw stop('policy.json에 적힌 열쇠(locked.update.key)가 이 PC의 열쇠와 달라요. 이대로 내보내면 다음부터 아무도 새 판을 받지 못해요.\nrelease.cmd key --again을 하면 이 PC의 열쇠를 policy.json에 다시 적어요.');
  }
  function pin(key) {
    const policy = readJson(at('policy.json')) || {};
    policy.locked = { ...policy.locked, update: { ...policy.locked?.update, key } };
    fs.writeFileSync(at('policy.json'), `${JSON.stringify(policy, null, 2)}\n`);
  }

  const commands = {
    async key({ again }) {
      if (again) { const { publicKey } = await unlock(); pin(publicKey); say('이 PC의 열쇠를 policy.json(locked.update.key)에 적었어요.'); return; }
      if (hasKey(dir)) makeKey(dir, ''); // 이미 있다고 알려 준다
      say('새 판에 서명할 열쇠를 만들어요. 암호는 잊으면 되찾을 수 없으니 회사의 암호 보관함에 적어 두세요.');
      const pass = await ask('새 암호(10자 이상): ');
      if (await ask('한 번 더: ') !== pass) throw stop('두 번 친 암호가 달라요. 다시 해요.');
      pin(makeKey(dir, pass));
      say(`만들었어요.\n  비밀 열쇠  ${path.join(dir, KEY_FILE)}  ← 이 파일은 암호로 잠겨 있어요. 사본을 안전한 곳에 하나 더 두세요.\n  공개 열쇠  policy.json의 locked.update.key에 적었어요.\n이 policy.json이 든 배포본을 한 번 손으로 설치한 PC부터 자동으로 갈아입어요. 다음은 release.cmd to예요.`);
    },
    to({ rest: [to] }) {
      if (!to) { say(target() ? `보낼 곳: ${target()}` : '아직 정하지 않았어요. 예: release.cmd to "\\\\files.example.internal\\ce-team"'); return; }
      const full = path.resolve(to);
      place.checkPlace(full);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(memo, JSON.stringify({ to: full }));
      say(`보낼 곳을 정했어요: ${full}\n새 판은 이 안의 releases 폴더에 둬요. 다음은 release.cmd go예요.`);
    },
    async go({ note = '', share = 100, over = null, noTest, rest }) {
      if (rest.length) throw stop(`무슨 뜻인지 모르는 말이 있어서 내보내지 않았어요: ${rest[0]}\n몫은 --share=10처럼, 한마디는 --note="바뀐 것"처럼 적어요.`);
      const to = target();
      place.checkPlace(to);
      const key = await unlock(); // 암호부터 받는다. 오래 걸리는 일이 끝나기를 사람이 기다리지 않게
      checkTeamFiles(key.publicKey);
      const live = place.current(to, key.publicKey);
      if (live.why === 'forged' || live.why === 'shape') throw stop(WHY[live.why]);
      if (noTest) say('시험을 건너뛰어요.');
      else {
        say('시험하는 중이에요(1분쯤)...');
        const r = test(root);
        if (!r.ok) throw stop(`시험이 실패해서 내보내지 않았어요.\n  ${r.failed.slice(0, 8).join('\n  ')}`);
        say(`시험 ${r.pass}개 모두 통과.`);
      }
      const release = nextNumber(live.card?.release, now());
      say('배포본을 만드는 중이에요...');
      const app = build({ root, release, keepSigned: at('dist', '.signed') });
      const { version } = readJson(path.join(app, 'manifest.json'));
      say('파일을 줄이는 중이에요...');
      const out = at('dist', 'releases');
      const packed = await pack({ app, out, version, release, notes: note.slice(0, 300), share, over, bad: (live.card?.bad || []).slice(-50), turn: nextTurn(live.card), there: (sha) => place.sizeOf(place.blob(to, sha)) >= 0 });
      const team = readJson(at('policy.json')); // 모두가 닿는 팀 공유 폴더면 처음 까는 사람이 열 폴더도 함께 둔다
      const shared = [team.locked?.team?.dir, team.defaults?.team?.dir].some((d) => samePath(d, to));
      say(`올리는 중이에요. 새 파일 ${mb(packed.fresh)}...`);
      const folder = shared ? place.putFolder(to, app, packed.card) : undefined;
      await place.put({ to, from: out, packed, seal: key.seal, folder });
      const cleaned = place.tidy(to);
      place.announce(path.dirname(out), packed.card, key.seal, folder); // dist/releases를 그대로 서버에 복사해도 되게 안내문도 둔다
      say(`내보냈어요! ${version} (번호 ${release})\n  받을 사람   ${share === 100 ? '모두' : share === 0 ? '"먼저 받아 보기"를 켠 사람만' : `${share}% (판마다 다른 사람이 뽑혀요)`}\n  새로 받을 양 ${live.card ? `바뀐 파일만 ${mb(packed.fresh)}` : `처음이라 파일 전부(${mb(packed.fresh)})를 올렸어요. 저마다 자기 것과 다른 파일만 받아요`}\n  받는 때     저마다 한 시간 안에 알아채고, ${packed.card.over}분에 걸쳐 나눠 받아요. 자리를 비웠을 때 갈아입어요.${cleaned ? `\n  옛 파일 ${cleaned}개를 치웠어요.` : ''}${folder ? `\n  처음 까는 사람  releases\\${folder}\\install.cmd` : `\n  처음 까는 사람에게는 ${path.relative(root, app)} 폴더를 줘요.`}\n문제가 보이면 release.cmd stop(멈추기)이나 release.cmd back(되돌리기)을 해요.`);
    },
    share: ({ rest: [n] }) => change((card) => { card.share = percent(n); return `나눠 주는 몫을 ${card.share}%로 바꿨어요.`; }),
    stop: () => change((card) => { card.hold = true; return '나눠 주기를 멈췄어요. 이미 갈아입은 사람은 그대로 써요. 다시 하려면 release.cmd start'; }),
    start: () => change((card) => { card.hold = false; return card.bad.includes(card.release) ? '이 판은 거둬들인 것이라 다시 나눠 주지 않아요. 고친 뒤 release.cmd go로 새로 내보내요.' : '다시 나눠 줘요.'; }),
    back: () => change((card) => { if (!card.bad.includes(card.release)) card.bad.push(card.release); return `${card.version}(번호 ${card.release})을 거둬들였어요. 이미 갈아입은 PC는 한 시간쯤 안에 알아채고, 자리를 비웠을 때 전 판으로 돌아가요. 고친 뒤 release.cmd go로 새로 내보내면 모두 그것으로 갈아입어요.`; }),
    status() {
      const to = target();
      say(`배포 열쇠   ${hasKey(dir) ? path.join(dir, KEY_FILE) : '없음 (release.cmd key)'}\n보낼 곳     ${to || '정하지 않음 (release.cmd to)'}\n정책의 열쇠 ${pinned() ? '적혀 있음' : '없음'}`);
      if (!to || !pinned()) return;
      const live = place.current(to, pinned());
      if (!live.card) { say(`나와 있는 판 ${WHY[live.why]}`); return; }
      const { card } = live;
      const lost = place.missing(to, card);
      say(`나와 있는 판 ${card.version} (번호 ${card.release})\n  나눠 주기   ${card.bad.includes(card.release) ? '거둬들임' : card.hold ? '멈춤' : card.share === 100 ? '모두에게' : `${card.share}%에게`}\n  파일        ${lost === 0 ? '모두 있음' : lost < 0 ? '목록을 읽지 못함. release.cmd go를 다시 해요' : `${lost}개가 없음. release.cmd go를 다시 해요`}${card.notes ? `\n  바뀐 것     ${card.notes}` : ''}`);
    }
  };
  async function change(edit) {
    const to = target();
    place.checkPlace(to);
    const key = await unlock();
    const live = place.current(to, key.publicKey);
    if (!live.card) throw stop(WHY[live.why]);
    const said = edit(live.card);
    live.card.turn = nextTurn(live.card);
    place.announce(to, live.card, key.seal, live.plain.path);
    say(said);
  }
  return commands;
}
function percent(v) { const n = Number(v); if (!/^\d{1,3}$/.test(String(v)) || n > 100) throw stop('몫은 0에서 100 사이의 숫자예요. 예: release.cmd share 50'); return n; }

function readArgs(argv) {
  const o = { rest: [] };
  for (const a of argv) {
    const [, name, value] = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(a) || [];
    if (!name && !/^[-/–—]/.test(a)) o.rest.push(a);
    else if (name === 'note' && value) o.note = value;
    else if (name === 'share') o.share = percent(value);
    else if (name === 'over' && /^\d{1,4}$/.test(value || '') && Number(value) <= 1440) o.over = Number(value);
    else if (name === 'no-test') o.noTest = true;
    else if (name === 'again') o.again = true;
    else throw stop(`모르는 옵션이에요: ${a}`);
  }
  return o;
}
async function main(argv, given = {}) {
  const say = given.say || console.log;
  const [name = 'help', ...rest] = argv;
  try {
    const commands = createTool(given);
    if (!Object.hasOwn(commands, name)) { say(HELP); return name === 'help' ? 0 : 1; }
    await commands[name](readArgs(rest));
    return 0;
  } catch (e) { if (!e.friendly) { if (!e.code) throw e; say(`하다가 막혔어요(${e.code}): ${path.basename(e.path || '')}`); return 1; } say(e.message); return 1; }
}
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
module.exports = { main };
