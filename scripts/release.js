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

const { trustedOf, keyOf, bare } = require('../app/main/update/envelope');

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
여러 사람이 맡기 (한 사람이 떠나도 새 판을 내보낼 수 있게)
  release.cmd key             함께 맡을 사람이 자기 PC에서 해요. 공개 열쇠 한 줄이 나와요
  release.cmd trust 이름표 공개열쇠  지금 맡은 사람이 그 열쇠를 믿게 해요. 그다음 go를 한 번 해야 모두가 알아요
  release.cmd untrust 이름표   더는 믿지 않게 해요. 처음 것을 뺄 때는 이름표를 "처음"으로
  release.cmd keys            지금 믿는 열쇠들
  release.cmd key --new       열쇠를 가진 사람이 아무도 없을 때 새로 시작해요. 모두 손으로 한 번 다시 설치해야 해요
비밀 열쇠의 암호는 사람이 직접 쳐요. 누가 어떤 판을 쓰는지는 모으지 않아요. 자세한 것은 docs/UPDATE.md`;

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { if (e.code === 'ENOENT') return undefined; throw stop(`${path.basename(file)}을 읽지 못했어요: ${String(e.message).slice(0, 120)}`); } };
const mb = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)}MB`);
const samePath = (a, b) => Boolean(a && b) && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/* io.ask(질문) → 암호   io.say(글)   build, test는 시험에서 바꿔 끼운다 */
function createTool({ root = ROOT, dir = home(), say = console.log, ask = askHidden, build = buildApp, test = runTests, now = () => new Date() }) {
  const at = (...p) => path.join(root, ...p);
  const memo = path.join(dir, 'place.json');
  const target = () => readJson(memo)?.to || '';
  const remember = (change) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(memo, JSON.stringify({ ...readJson(memo), ...change })); };
  const locked = () => readJson(at('policy.json'))?.locked?.update || {};
  const pinned = () => bare(locked().key);
  const trusted = () => trustedOf(locked());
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
    if (!trusted().includes(publicKey)) throw stop('policy.json에 적힌 열쇠(locked.update의 key와 keys)에 이 PC의 열쇠가 없어요. 이대로 내보내면 다음부터 아무도 새 판을 받지 못해요.\n함께 맡은 PC라면 지금 담당자가 release.cmd trust로 이 열쇠를 더해야 해요. 처음 담당자의 PC인데 policy.json을 새로 만든 것이면 release.cmd key --again으로 다시 적어요.');
  }
  // 사람들이 아직 모르는 열쇠로 서명하면 아무도 받지 못하고, 그다음 판도 못 받게 된다
  function known(to, live, mine) {
    if (!live.card) return;
    let keys; try { keys = trustedOf(JSON.parse(place.textIn(to, live.card, 'resources/app/policy.json')).locked.update); } catch { return; }
    if (!keys.includes(mine)) throw stop('지금 나와 있는 판은 이 PC의 열쇠를 아직 몰라요. 이대로 내보내면 아무도 받지 못해요.\n먼저 배포를 맡던 사람이 이 열쇠를 trust로 더한 뒤 release.cmd go로 한 번 내보내야 해요.\n그 사람이 이미 떠났다면 docs/HANDOVER.md의 "열쇠를 가진 사람이 없을 때"를 봐 주세요.');
  }
  const pin = (key) => write({ key });
  function write(change) {
    const policy = readJson(at('policy.json')) || {};
    policy.locked = { ...policy.locked, update: { ...policy.locked?.update, ...change } };
    if (!policy.locked.update.keys?.length) delete policy.locked.update.keys;
    fs.writeFileSync(at('policy.json'), `${JSON.stringify(policy, null, 2)}\n`);
  }

  // 열쇠를 가진 사람이 아무도 없을 때. 깔려 있는 CE몽은 옛 열쇠만 믿으므로 새 배포본을 손으로 한 번 깔아야 이어진다
  async function startOver() {
    say('열쇠를 가진 사람이 아무도 없을 때만 해요. 함께 맡은 사람이 있으면 그 사람이 release.cmd trust로 더하면 되고, 아무도 다시 설치하지 않아도 돼요.\n새로 시작하면 모두가 새 배포본을 손으로 한 번 설치해야 다시 스스로 갈아입어요. 할 일과 대화, 자료는 그대로예요.');
    if ((await ask('그래도 하려면 "새로 시작"이라고 쳐요: ')).trim() !== '새로 시작') throw stop('그만뒀어요. 바뀐 것은 없어요.');
    const pass = await ask('새 암호(10자 이상): ');
    if (await ask('한 번 더: ') !== pass) throw stop('두 번 친 암호가 달라요. 다시 해요.');
    const old = path.join(dir, KEY_FILE); const aside = path.join(dir, `release-key.old-${+now()}.json`);
    if (hasKey(dir)) fs.renameSync(old, aside);
    let mine; try { mine = makeKey(dir, pass); } catch (e) { if (fs.existsSync(aside)) fs.renameSync(aside, old); throw e; }
    write({ key: mine, keys: [] }); remember({ fresh: mine });
    say(`새 열쇠로 시작했어요. 옛 열쇠들은 더 믿지 않아요.\n다음 차례\n  1. release.cmd to "보낼 곳"   (이미 정했으면 건너뛰어요)\n  2. release.cmd go\n  3. 나온 배포본을 모두 손으로 한 번 설치하게 알려요(docs/UPDATE.md 1절의 5번)\n  4. 함께 맡을 사람을 release.cmd trust로 더해요. 다음에는 이런 일이 없게요.`);
  }

  const commands = {
    async key({ again, fresh }) {
      if (fresh) { await startOver(); return; }
      if (again) { const { publicKey } = await unlock(); pin(publicKey); say('이 PC의 열쇠를 policy.json(locked.update.key)에 적었어요.'); return; }
      if (hasKey(dir)) makeKey(dir, ''); // 이미 있다고 알려 준다
      say('새 판에 서명할 열쇠를 만들어요. 암호는 잊으면 되찾을 수 없으니 회사의 암호 보관함에 적어 두세요.');
      const pass = await ask('새 암호(10자 이상): ');
      if (await ask('한 번 더: ') !== pass) throw stop('두 번 친 암호가 달라요. 다시 해요.');
      const mine = makeKey(dir, pass);
      if (trusted().length) { // 이미 맡은 사람이 있다. 그 사람의 열쇠를 지우지 않고, 믿어 달라고 부탁하게 한다
        say(`내 열쇠를 만들었어요.\n  비밀 열쇠  ${path.join(dir, KEY_FILE)}  ← 사본을 안전한 곳에 하나 더 두세요.\n이미 배포를 맡은 사람이 있어요. 그 사람에게 아래 한 줄을 보내 주세요(공개 열쇠라 보여도 괜찮아요).\n\n  release.cmd trust 내이름표 ${mine}\n\n그 사람이 이것을 하고 release.cmd go로 한 번 내보내면, 그 뒤로는 여기서도 내보낼 수 있어요.`);
        return;
      }
      pin(mine);
      say(`만들었어요.\n  비밀 열쇠  ${path.join(dir, KEY_FILE)}  ← 이 파일은 암호로 잠겨 있어요. 사본을 안전한 곳에 하나 더 두세요.\n  공개 열쇠  policy.json의 locked.update.key에 적었어요.\n이 policy.json이 든 배포본을 한 번 손으로 설치한 PC부터 자동으로 갈아입어요. 다음은 release.cmd to예요.`);
    },
    trust({ rest: [label, key, more] }) {
      if (!label || !key || more) throw stop('이름표와 공개 열쇠를 한 칸 띄워 적어요. 함께 맡을 사람이 자기 PC에서 release.cmd key를 하면 그대로 복사할 한 줄이 나와요.');
      if (!keyOf(key)) throw stop('공개 열쇠가 아니에요. 한 줄을 통째로 복사했는지 봐 주세요.');
      if (!pinned()) throw stop('먼저 이 PC에서 release.cmd key로 처음 열쇠를 만들어요.');
      if (label.includes(':') || label === '처음') throw stop('이름표에는 :를 쓰지 않고, "처음"은 이미 쓰고 있어요.');
      const keys = (locked().keys || []).filter((k) => bare(k) !== key);
      if (key === pinned()) throw stop('처음 열쇠와 같은 것이에요. 이미 믿고 있어요.');
      if (keys.some((k) => k.startsWith(`${label}:`))) throw stop(`"${label}"이라는 이름표가 이미 있어요. 다른 이름표를 쓰거나 release.cmd untrust ${label}를 먼저 해요.`);
      if (keys.length >= 10) throw stop('열 명까지 믿을 수 있어요. 안 쓰는 것을 untrust로 빼 주세요.');
      write({ keys: [...keys, `${label}: ${key}`] });
      say(`"${label}"의 열쇠를 믿도록 policy.json에 적었어요.\n아직 사람들은 몰라요. release.cmd go로 한 번 내보내야 모두의 CE몽이 이 열쇠를 알게 돼요. 바뀐 policy.json은 그 사람의 키트에도 있어야 해요.`);
    },
    untrust({ rest: [label] }) {
      const keys = locked().keys || [];
      if (label === '처음') {
        if (!keys.length) throw stop('믿는 열쇠가 하나뿐이라 뺄 수 없어요. 먼저 release.cmd trust로 다른 사람을 더해요.');
        write({ key: bare(keys[0]), keys: keys.slice(1) }); say(`처음 열쇠를 뺐어요. 이제 "${keys[0].split(':')[0]}"의 열쇠가 처음 자리예요. release.cmd go로 내보내면 모두에게 적용돼요.`); return;
      }
      if (!label || !keys.some((k) => k.startsWith(`${label}:`))) throw stop('그런 이름표가 없어요. release.cmd keys로 봐요.');
      write({ keys: keys.filter((k) => !k.startsWith(`${label}:`)) }); say(`"${label}"의 열쇠를 뺐어요. release.cmd go로 내보내면 모두에게 적용돼요.`);
    },
    keys() {
      if (!pinned()) { say('아직 믿는 열쇠가 없어요. release.cmd key로 만들어요.'); return; }
      const keys = locked().keys || [];
      say(`믿는 열쇠 ${keys.length + 1}개\n  처음  ...${pinned().slice(-12)}${keys.map((k) => `\n  ${k.split(':')[0]}  ...${bare(k).slice(-12)}`).join('')}${keys.length ? '' : '\n하나뿐이에요. 그 사람이 떠나면 새 판을 내보낼 수 없어요. 함께 맡을 사람을 release.cmd trust로 더해 주세요.'}`);
    },
    to({ rest: [to] }) {
      if (!to) { say(target() ? `보낼 곳: ${target()}` : '아직 정하지 않았어요. 예: release.cmd to "\\\\files.example.internal\\ce-team"'); return; }
      const full = path.resolve(to);
      place.checkPlace(full);
      remember({ to: full });
      say(`보낼 곳을 정했어요: ${full}\n새 판은 이 안의 releases 폴더에 둬요. 다음은 release.cmd go예요.`);
    },
    async go({ note = '', share = 100, over = null, noTest, rest }) {
      if (rest.length) throw stop(`무슨 뜻인지 모르는 말이 있어서 내보내지 않았어요: ${rest[0]}\n몫은 --share=10처럼, 한마디는 --note="바뀐 것"처럼 적어요.`);
      const to = target();
      place.checkPlace(to);
      const key = await unlock(); // 암호부터 받는다. 오래 걸리는 일이 끝나기를 사람이 기다리지 않게
      checkTeamFiles(key.publicKey);
      const live = place.current(to, trusted());
      const again = live.why === 'forged' && readJson(memo)?.fresh === key.publicKey; // key --new로 새로 시작한 뒤 처음 내보내는 것
      if ((live.why === 'forged' && !again) || live.why === 'shape') throw stop(WHY[live.why]);
      known(to, live, key.publicKey);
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
      if (readJson(memo)?.fresh) remember({ fresh: undefined });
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
      const live = place.current(to, trusted());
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
    if (!trusted().includes(key.publicKey)) throw stop('이 PC의 열쇠는 아직 믿는 열쇠가 아니에요. release.cmd keys로 봐요.');
    const live = place.current(to, trusted());
    if (!live.card) throw stop(WHY[live.why]);
    known(to, live, key.publicKey);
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
    else if (name === 'new') o.fresh = true;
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
