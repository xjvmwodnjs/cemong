'use strict';
// 과제 저장 서버. 설치할 것이 없다. Node 22 이상이나 키트에 든 실행기로 켠다.
process.env.UV_THREADPOOL_SIZE ||= '16'; // 여러 사람의 파일을 함께 읽는다. 파일을 처음 만지기 전에 정해야 한다
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createStore, NAME, FILE_MAX } = require('./store');
const { createPeople, createTokens, teamOf } = require('./people');
const { createApp } = require('./app');
const { readConfig } = require('./config');
const board = require('./board');
const { createLease } = require('./lease');

const HELP = `과제 저장 서버
  server.cmd start                 서버 켜기 (끄기는 Ctrl+C)
  server.cmd status                파일 수와 크기
  server.cmd token add 이름표 …    들어올 때 쓸 키 만들기 (한 번만 보여 줘요. 여러 개도 돼요)
  server.cmd token list            만든 키의 번호와 이름표 보기
  server.cmd token drop 번호       키 없애기
서버를 끄고 하는 일
  server.cmd import 폴더           팀 공유 폴더나 ledger.cmd backup의 사본을 옮겨 담기 (빈 서버에만)
  server.cmd pair 사람번호 로그인  사람 번호의 주인을 정하기 (로그인을 비우면 풀기)
  server.cmd seal                  아직 주인이 없는 번호(떠난 사람)를 잠그기
  server.cmd who 로그인            접속 기록에서 이 사람을 찾을 때 쓰는 번호 보기
설정: server/config.json (다른 파일이면 --config=파일)   자세한 것: docs/SERVER.md`;

// 같은 폴더를 두 서버가 함께 쓰면 줄이 섞인다. 잠금 파일은 갑자기 꺼지면 남으므로, 꺼질 때 운영체제가 거두는 이름으로 잠근다.
function lock(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const name = `cemong-ledger-${createHash('sha256').update(fs.realpathSync.native(dir).toLowerCase()).digest('hex').slice(0, 24)}`;
  const at = { win32: `\\\\.\\pipe\\${name}`, linux: `\0${name}` }[process.platform];
  if (!at) return Promise.resolve(() => {});
  return new Promise((resolve, reject) => {
    const held = net.createServer((c) => c.destroy());
    held.once('error', (e) => reject(e.code === 'EADDRINUSE' ? new Error(`이 폴더를 쓰는 서버가 켜져 있어요. 먼저 꺼 주세요: ${dir}`) : e));
    held.listen(at, () => { held.unref(); resolve(() => new Promise((done) => { held.close(done); })); });
  });
}

function sourceOf(dir) {
  const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };
  const about = JSON.parse(read(path.join(dir, 'about.json')) || 'null');
  const base = [dir, path.join(dir, 'ledger')].find((d) => fs.existsSync(path.join(d, 'log')));
  if (!base && !board.SHELVES.some((s) => fs.existsSync(path.join(dir, s)))) throw new Error('옮길 것을 찾지 못했어요. 팀 공유 폴더나 ledger.cmd backup이 만든 cemong-ledger-… 폴더를 적어요.');
  return { log: base && path.join(base, 'log'), info: about ? about.info || '' : base ? read(path.join(base, 'ledger.json')) : '', sums: about?.files || null };
}
// 옮겨 담는 동안 두는 표시. 갑자기 꺼져 반만 옮겨졌으면 이것이 남고, 그대로는 서버가 켜지지 않는다.
const halfway = (store) => path.join(store.dir, 'import-unfinished');
async function wipe(store) {
  for await (const f of store.all()) await store.drop(f.name);
  await store.writeInfo('');
  await board.clear(store.dir);
  fs.rmSync(halfway(store), { force: true });
}
async function importFrom(store, dir) {
  const { log, info, sums } = sourceOf(path.resolve(dir));
  if (fs.existsSync(halfway(store))) await wipe(store);
  for await (const f of store.all()) if (f.size) throw new Error('서버에 이미 기록이 있어요. 섞이지 않게 빈 서버에만 옮겨 담아요.');
  if (await store.readInfo()) throw new Error('서버에 이미 팀 설정이 있어요. 빈 서버에만 옮겨 담아요.');
  if (!(await board.isEmpty(store.dir))) throw new Error('서버에 이미 이슈나 팀 지식이 있어요. 섞이지 않게 빈 서버에만 옮겨 담아요.');
  try { teamOf(info); } catch { throw new Error('팀 설정(ledger.json)이 깨져 있어 아무것도 옮기지 않았어요. 관리자 PC의 설정 → 팀 보관함에서 팀 설정을 다시 저장한 뒤에 해요.'); }
  // 먼저 모두 살펴본 뒤에 적는다. 하나라도 이상하면 아무것도 옮기지 않는다.
  const files = [];
  for (const d of log ? fs.readdirSync(log, { withFileTypes: true }) : []) {
    for (const f of d.isDirectory() ? fs.readdirSync(path.join(log, d.name)) : []) {
      const name = `${d.name}/${f}`;
      if (!NAME.test(name)) continue;
      const bytes = fs.readFileSync(path.join(log, d.name, f));
      if (!bytes.length) continue;
      if (bytes.length > FILE_MAX) throw new Error(`한 달치가 ${FILE_MAX / 1048576}MB를 넘는 파일이 있어 아무것도 옮기지 않았어요: ${name}`);
      if (!Buffer.from(bytes.toString('utf8')).equals(bytes) || (sums && sums[name]?.sha256 !== createHash('sha256').update(bytes).digest('hex'))) throw new Error(`상한 파일이 있어 아무것도 옮기지 않았어요: ${name}\nledger.cmd verify로 살펴봐요.`);
      files.push({ name, bytes });
    }
  }
  const lost = Object.keys(sums || {}).filter((n) => !files.some((f) => f.name === n));
  if (lost.length) throw new Error(`사본에 빠진 파일이 있어 아무것도 옮기지 않았어요: ${lost.slice(0, 5).join(', ')}`);
  const items = await board.gather(path.resolve(dir)); // 이슈, 팀 지식, 팀 이름과 분류표, 새 버전 소식
  fs.writeFileSync(halfway(store), '');
  try {
    for (const { name, bytes } of files) await store.append(name, 0, bytes.toString('utf8'));
    if (info) await store.writeInfo(info);
    await board.place(store.dir, items);
    fs.rmSync(halfway(store));
  } catch (e) { // 반만 옮겨진 채로 두지 않는다. 옮기기 전에는 비어 있던 서버다
    await wipe(store).catch(() => {}); // 못 되돌렸으면 표시가 남아 다음 import가 치운다
    throw new Error(`옮기다 멈춰서(${e.code || e.message}) 처음으로 되돌려요. 디스크 여유를 보고 다시 해요.`);
  }
  return { files: files.length, info: Boolean(info), items: items.filter((x) => x.at.length === 3).length };
}

function parts(config) {
  const store = createStore({ dir: config.dataDir });
  return { store, people: createPeople({ dir: config.dataDir, managers: config.managers, store }), tokens: createTokens({ dir: config.dataDir }) };
}
async function start(config, { say = console.log } = {}) {
  const unlockPipe = await lock(config.dataDir);
  const lease = createLease({ dir: config.dataDir });
  const unlock = async () => { await lease.release(); await unlockPipe(); };
  try {
    const { store, people, tokens } = parts(config);
    await store.open();
    if (fs.existsSync(halfway(store))) throw new Error('기록을 옮겨 담다가 멈춘 폴더예요. server.cmd import 폴더 를 다시 한 뒤에 켜요.');
    let running = null;
    await lease.take((v) => { console.error(`다른 서버(${v.host})가 이 저장 폴더를 맡아서 이 서버는 멈춰요. 한 대만 켜요.`); process.exitCode = 1; void running?.close(); });
    people.load();
    const sick = await store.readInfo().then((x) => { teamOf(x); return false; }).catch(() => true);
    const n = tokens.list().length;
    if (config.tls && !fs.existsSync(config.tls.pfx)) throw new Error(`인증서 파일이 없어요: ${config.tls.pfx}`);
    const app = createApp({ config, store, people, tokens });
    const port = await app.listen().catch((e) => { throw e.code === 'EADDRINUSE' ? new Error(`포트 ${config.port}을 다른 프로그램이 쓰고 있어요. config.json의 port를 바꿔요.`) : e; });
    say([`과제 저장 서버가 켜졌어요: ${config.tls ? 'https' : 'http'}://${config.host}:${port}${config.basePath}`, `저장하는 곳: ${config.dataDir}`,
      `로그인: ${{ token: `키 ${n}개${n ? '' : ' (server.cmd token add 이름표 로 만들어요. 서버는 켜 둔 채로 해도 돼요)'}`, proxy: `프록시가 넣는 ${config.auth.header || 'x-remote-user'} 헤더`, none: '없음(이 PC에서 시험할 때만)' }[config.auth.type]}`,
      ...(sick ? [`팀 설정 파일이 깨져 있어요. 새로 쓰기 시작하는 사람과 팀 설정 저장이 막혀요. 서버를 끄고 백업의 info.json으로 되돌려요.`] : []),
      ...(config.managers.length ? [] : ['managers가 비어 있어요. 팀 설정을 처음 저장하는 사람이 관리자가 돼요.'])].join('\n'));
    // 켜자마자 뒤에서 파일을 한 번씩 읽어 둔다. 서버를 다시 켠 뒤 처음 들어온 사람이 기다리지 않는다.
    let closing = false;
    const warm = (async () => { for await (const _f of store.all()) if (closing) return; })().catch(() => {});
    running = { port, store, people, tokens, warm, close: async () => { closing = true; await app.close(); await warm; await unlock(); } };
    return running;
  } catch (e) { await unlock(); throw e; }
}

async function main(argv, { say = console.log } = {}) {
  const option = argv.find((a) => a.startsWith('--config='));
  const file = path.resolve(option ? option.slice(9) : path.join(__dirname, 'config.json'));
  const [name, ...args] = argv.filter((a) => a !== option);
  const help = (code) => { say(HELP); return code; };
  if (!['start', 'token', 'pair', 'seal', 'import', 'status', 'who'].includes(name)) return help(!name || name === 'help' ? 0 : 1);
  if (!fs.existsSync(file)) {
    fs.copyFileSync(path.join(__dirname, 'config.example.json'), file, fs.constants.COPYFILE_EXCL);
    say(`설정 파일을 만들었어요: ${file}\n지금은 이 PC에서만 열리고, 사람마다 만든 키로 들어와요. docs/SERVER.md를 보고 맞게 고친 뒤 같은 명령을 다시 해요.`);
    return 1;
  }
  const config = readConfig(file);
  if (name === 'start') {
    const running = await start(config, { say });
    let going = false;
    for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(s, () => { if (going) return; going = true; running.close().then(() => process.exit(0)); });
    return null;
  }
  const { store, people, tokens } = parts(config);
  if (name === 'token') { // 켜진 서버도 바뀐 키를 바로 알아본다
    const [what, ...names] = args;
    if (what === 'add' && names.length) {
      for (const label of names) { const t = tokens.add(label); say(`${t.id}  ${label}\n  ${t.token}`); }
      say('키는 지금만 보여요. 쓰는 사람에게 안전한 방법으로 전하고, CE몽의 설정 → 사내 연결 → 과제 장부 저장소의 비밀 칸에 넣게 해요.');
      return 0;
    }
    if (what === 'list') { const list = tokens.list(); say(list.length ? list.map((t) => `${t.id}  ${t.at}  ${t.label}`).join('\n') : '아직 만든 키가 없어요.'); return 0; }
    if (what === 'drop' && names.length === 1) { const ok = tokens.drop(names[0]); say(ok ? '없앴어요. 이제 그 키로 들어올 수 없어요.' : '그런 번호는 없어요. server.cmd token list로 봐요.'); return ok ? 0 : 1; }
    return help(1);
  }
  if (name === 'status') {
    let [files, bytes] = [0, 0];
    if (fs.existsSync(path.join(config.dataDir, 'log'))) for await (const f of store.all()) if (f.size) { files += 1; bytes += f.size; }
    say(`파일 ${files}개, ${(bytes / 1048576).toFixed(1)}MB · 키 ${tokens.list().length}개\n저장하는 곳: ${config.dataDir}`);
    return 0;
  }
  // 켜진 서버는 사람의 짝을 메모리에 들고 있다. 옆에서 고치면 서로 덮어쓰므로 끈 다음에 한다.
  const unlock = await lock(config.dataDir);
  try {
    await store.open();
    if (name === 'pair') {
      if (!args[0] || args.length > 2) return help(1);
      people.pair(args[0], args[1] && config.auth.type === 'token' ? `token:${args[1].replace(/^token:/, '')}` : args[1]);
      say(args[1] ? '짝지었어요.' : '짝을 풀었어요. 다음에 처음 쓰는 사람과 짝지어져요.');
    } else if (name === 'who') {
      if (args.length !== 1) return help(1);
      const who = people.mark(config.auth.type === 'token' ? `token:${args[0].replace(/^token:/, '')}` : args[0]);
      say(`접속 기록의 번호: ${who.slice(0, 12)}\n짝지은 사람 번호: ${people.idsOf(who).join(', ') || '(없음)'}`);
    } else if (name === 'seal') {
      const n = await people.seal();
      say(n ? `주인이 없던 번호 ${n}개를 잠갔어요. 이제 관리자만 쓸 수 있어요. 아직 쓰는 사람이 있으면 server.cmd pair로 풀어요.` : '잠글 번호가 없어요.');
    } else {
      if (args.length !== 1) return help(1);
      const r = await importFrom(store, args[0]);
      const boss = (teamOf(await store.readInfo()).managers || []).filter((id) => !people.ownerOf(id));
      say([`옮겨 담았어요: ${[`기록 파일 ${r.files}개`, r.info && '팀 설정', r.items && `이슈와 팀 지식 ${r.items}개`].filter(Boolean).join(', ')}. 서버를 켜고, 팀원 PC에서 ledger.cmd verify로 확인해요.`,
        ...(boss.length ? ['켜기 전에 관리자 번호부터 짝지어요. 안 하면 그 사람의 쓰기가 막혀요(서버 설정의 managers에 적힌 사람은 안 해도 돼요).', ...boss.map((id) => `  server.cmd pair ${id} 로그인`)] : [])].join('\n'));
    }
    return 0;
  } finally { await unlock(); }
}
module.exports = { start, main, importFrom };

if (require.main === module) main(process.argv.slice(2)).then((code) => { if (code !== null) process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 2; });
