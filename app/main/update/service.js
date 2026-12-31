'use strict';
/* 새 판을 스스로 받아 갈아입는 일의 차례. 보기 → (차례 기다리기) → 받기 → 옆에 만들어 두기 → 안 쓸 때 도우미를 불러 갈아입기.
   누가 어느 판을 쓰는지는 어디에도 보내지 않는다. 조금씩 나눠 주는 것도 이 PC가 스스로 뽑은 번호로 정한다. */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { openRelease, readList } = require('./envelope');
const { fetchFile } = require('./fetch');
const { changedFiles, buildNext, buildBack } = require('./stage');
const { RESULT } = require('./helper');

const HOUR = 3600000;
const EVERY = HOUR; // 새 판이 있는지 보는 사이
const AGAIN = 10 * 60000; // 받다가 끊겼을 때 다시 해 보는 사이
const TRIES = 3; // 같은 판을 넣다가 이만큼 막히면 그 판은 그만둔다. 막힌 뒤에는 한 시간 쉬고 다시 한다
const READY_MS = 10 * 60000; // 도우미가 베끼고 확인하는 데 주는 시간
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

/* dir: 상태를 적어 두는 폴더   install: { to, prev, next }   own: { release, version }   sources(): 새 판을 볼 곳들
   key(): 정책에 적힌 공개 열쇠   may(): 지금 앱을 껐다 켜도 되는가   launch(job) → { said: Promise<'ready'|'no'>, answer(go) }
   leave(): 앱 끄기   tell(무엇, 새 판): 말풍선 */
function createUpdater({ dir, dataDir, install, own, sources, key, getConfig, may, launch, leave, tell = () => {}, onChange = () => {}, now = () => Date.now(), pid = process.pid, args = [], every = EVERY }) {
  const file = path.join(dir, 'state.json');
  const blobs = path.join(dir, 'files');
  const state = { seed: randomUUID(), turn: 0, first: null, tries: null, gaveUp: null, ready: null, came: null, saidAt: 0, ...readJson(file) };
  let live = null; // 지금 나와 있는 판(서명을 확인한 것)
  let doing = '';
  let progress = 0;
  let problem = '';
  let busy = null;
  let leaving = false;
  let closed = false;
  let timer = null;
  let checkedAt = 0;

  const save = () => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(state)); fs.renameSync(`${file}.tmp`, file); } catch (e) { console.error('[update]', e.code || e.message); } };
  // 이 PC가 이 판에서 뽑은 번호(0~1). 판마다 달라져서 늘 같은 사람이 먼저 받지는 않는다
  const draw = (release, what) => createHash('sha256').update(`${state.seed} ${release} ${what}`).digest().readUInt32BE(0) / 2 ** 32;
  const on = () => Boolean(key()) && getConfig().update.auto === true;
  const going = () => !closed && on();
  const step = (what, n = 0) => { if (what === doing && n === progress) return; doing = what; progress = n; onChange(); };
  const drop = async () => { state.ready = null; save(); await fsp.rm(install.next, { recursive: true, force: true }).catch(() => {}); };

  async function newest() {
    let best = null;
    const why = [];
    for (const source of sources()) {
      try {
        const r = openRelease(await source.latest(), key());
        if (!r.ok) { if (r.why !== 'none') why.push(r.why); continue; }
        if (!best || r.release.turn > best.release.turn) best = { source, release: r.release };
      } catch (e) { why.push(e.message); }
    }
    problem = best ? '' : why.includes('forged') ? '새 판의 서명이 우리 팀 것과 달라서 받지 않았어.' : why.includes('unsigned') || !why.length ? '' : why[0] === 'shape' ? '이 판이 모르는 모양의 안내문이야.' : why[0];
    if (best && best.release.turn < state.turn) { problem = '전에 본 것보다 오래된 안내문이라 따르지 않았어.'; return null; } // 옛 안내문을 다시 내미는 것
    return best;
  }
  // 이 판을 넣어도 되는 판인가
  const wanted = (r) => !r.hold && r.release > own.release && !r.bad.includes(r.release) && state.gaveUp !== r.release;
  const myTurn = (r) => getConfig().update.early === true || draw(r.release, 'share') * 100 < r.share;
  function dueAt(r) { // 모두가 한꺼번에 받지 않게 저마다 다른 때에 시작한다
    if (state.first?.release !== r.release) { state.first = { release: r.release, at: now() }; save(); }
    return getConfig().update.early === true ? 0 : state.first.at + draw(r.release, 'when') * r.over * 60000;
  }

  async function prepare({ source, release: r }) {
    step('get');
    const list = await fetchFile({ source, ...r.list, into: blobs, going });
    const files = readList(await fsp.readFile(list, 'utf8'));
    const changed = await changedFiles(install.to, files);
    const total = changed.reduce((n, rel) => n + files[rel].size, 0) || 1;
    let got = 0;
    for (const rel of changed) {
      await fetchFile({ source, ...files[rel], into: blobs, going });
      got += files[rel].size;
      step('get', Math.floor(got / total * 100));
    }
    step('build', 100);
    await buildNext({ installed: install.to, next: install.next, files, changed, have: (sha) => path.join(blobs, sha), going });
    if (readJson(path.join(install.next, 'manifest.json'))?.release !== r.release) throw new Error('새 판의 번호가 안내문과 달라.');
    ready({ release: r.release, version: r.version, notes: r.notes });
    await fsp.rm(blobs, { recursive: true, force: true }).catch(() => {});
  }
  function ready(what) { state.ready = { ...what, at: now() }; state.tries = null; save(); }

  // 내가 쓰는 판을 담당이 거둬들였다. 보관해 둔 전 판이 괜찮은 판이면 그것으로 돌아간다
  async function goBack(r) {
    const prev = readJson(path.join(install.prev, 'manifest.json'));
    const release = prev?.release || 0;
    if (!prev || release === own.release || release === state.gaveUp || r.bad.includes(release)) return false;
    step('build');
    await buildBack(install);
    ready({ release, version: String(prev.version), notes: '', back: true });
    return true;
  }

  async function look(manual) {
    checkedAt = now();
    const best = await newest();
    if (!best) { if (manual) live = null; return; }
    live = best.release;
    if (live.turn > state.turn) { state.turn = live.turn; save(); }
    const recalled = live.bad.includes(own.release);
    const good = wanted(live);
    const keep = state.ready && (good ? state.ready.release === live.release : state.ready.back && recalled);
    if (keep && fs.existsSync(path.join(install.next, 'manifest.json'))) return;
    if (state.ready) await drop(); // 멈췄거나 더 새 판이 나왔다
    if (!good) { if (recalled) await goBack(live); return; }
    if (!recalled && (!myTurn(live) || (!manual && now() < dueAt(live)))) return; // 거둬들인 판을 쓰고 있으면 차례를 기다리지 않는다
    await prepare(best);
  }
  function check({ manual = false } = {}) {
    if (busy) return busy;
    if (!going() || leaving) return Promise.resolve();
    busy = look(manual).catch((e) => {
      if (e.stopped) return;
      problem = e.message;
      console.error('[update]', e.message);
    }).finally(() => { busy = null; step(''); if (!closed) schedule(); });
    return busy;
  }
  function schedule() {
    clearTimeout(timer);
    const soon = live && wanted(live) && myTurn(live) && !state.ready ? (problem ? AGAIN : Math.max(5000, dueAt(live) - now())) : every;
    timer = setTimeout(() => void check(), Math.min(every, soon) * (0.9 + Math.random() * 0.2));
    timer.unref?.();
  }

  // 만들어 둔 새 판으로 갈아입는다. force는 사람이 "지금"을 누른 것이라 자리를 비웠는지 보지 않는다
  async function change({ force = false } = {}) {
    const what = state.ready;
    if (!what || leaving || busy || closed) return { ok: false, error: '아직 준비된 새 판이 없어.' };
    if (!force && (!on() || !may())) return { ok: false };
    const tried = state.tries?.release === what.release ? state.tries : { n: 0, at: 0 };
    if (!force && tried.n && now() - tried.at < HOUR) return { ok: false };
    if (tried.n >= TRIES) { await giveUp(what, '도우미가 끝까지 돌지 못함'); return { ok: false, error: '새 판으로 갈아입지 못했어. 팀의 CE몽 담당에게 알려 줘.' }; }
    leaving = true;
    state.tries = { release: what.release, n: tried.n + 1, at: now() };
    save();
    step('leave');
    const helper = launch({ from: install.next, to: install.to, dataDir, stateDir: dir, pid, release: what.release, version: what.version, args });
    let late = null;
    const said = await Promise.race([helper.said, new Promise((r) => { late = setTimeout(() => r('no'), READY_MS); })]);
    clearTimeout(late);
    const go = said === 'ready' && !closed && (force || may()); // 준비하는 사이에 다시 쓰기 시작했으면 다음에 한다
    helper.answer(go);
    if (go) { leave(); return { ok: true }; }
    let error = '지금은 쓰고 있어서 조금 뒤에 할게.';
    if (said === 'ready') { state.tries = tried.n ? { ...tried, release: what.release } : null; save(); } // 막힌 것이 아니라 미룬 것이다
    else {
      const r = readJson(path.join(dir, RESULT)); // 앱이 켜져 있는 채로 멈췄으면 까닭이 여기 있다
      problem = r?.error || '새 판을 넣는 도우미가 돌지 못했어. 회사 보안 프로그램이 막았을 수 있어.';
      error = problem;
      await fsp.rm(path.join(dir, RESULT), { force: true }).catch(() => {});
      if (r?.stage === 'data_compat') await giveUp(what, r.stage);
    }
    leaving = false;
    step('');
    return { ok: false, error };
  }
  async function giveUp(what, why) {
    console.error('[update]', `${what.version}(${what.release}) 넣기를 그만둡니다.`, why);
    state.gaveUp = what.release; state.tries = null;
    await drop();
    tell('failed', what);
  }

  // 켜질 때, 그리고 1분마다. 지난번에 갈아입은 결과를 보고 알려 준다
  async function settle() {
    if (leaving) return;
    if (state.ready && state.ready.release === own.release) { state.came = state.ready; state.ready = null; state.tries = null; save(); }
    const result = readJson(path.join(dir, RESULT));
    if (result) {
      await fsp.rm(path.join(dir, RESULT), { force: true }).catch(() => {});
      if (result.ok && result.release === own.release) { const came = state.came?.release === own.release ? state.came : null; state.came = null; save(); tell(came?.back ? 'back' : 'changed', { ...came, version: own.version }); }
      else if (!result.ok) {
        problem = result.error || '';
        console.error('[update]', result.stage, result.error);
        if (['start', 'stuck', 'data_compat'].includes(result.stage)) await giveUp(result, result.stage);
      }
    }
  }
  // 갈아입고 남은 폴더. 도우미가 아직 쓰고 있으면 지워지지 않으므로 다음에 한다
  async function tidy() {
    const parent = path.dirname(install.to);
    const base = path.basename(install.to);
    const left = (n) => n.startsWith(base) && /^\.(?:new|prev-old|rollback-old)-\d+-[0-9a-f]{6}$/.test(n.slice(base.length));
    const names = (await fsp.readdir(parent).catch(() => [])).filter(left).map((n) => path.join(parent, n));
    if (!leaving) for (const p of [...names, ...(state.ready || busy ? [] : [install.next, blobs])]) await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
  }

  return {
    check, change, settle, tidy,
    start(first = 40000 + Math.random() * 60000) { timer = setTimeout(() => void check(), first); timer.unref?.(); },
    // 1분마다 부른다. 새 판이 하루 넘게 기다리면 한 번씩 물어본다
    async tick() {
      if (!state.ready || busy || leaving) return;
      const r = await change();
      if (!r.ok && state.ready && now() - Math.max(state.ready.at, state.saidAt) > 24 * HOUR && tell('waiting', state.ready) !== false) { state.saidAt = now(); save(); }
    },
    settingsChanged() { if (!on() && state.ready) void drop(); else if (on() && !busy && !state.ready) { clearTimeout(timer); timer = setTimeout(() => void check(), 3000); timer.unref?.(); } onChange(); },
    status() {
      const next = state.ready || (live && live.release > own.release ? { release: live.release, version: live.version, notes: live.notes } : null);
      const wait = live && !state.ready && live.release > own.release ? (state.gaveUp === live.release ? 'gaveUp' : live.hold || live.bad.includes(live.release) ? 'hold' : myTurn(live) ? 'soon' : 'share') : '';
      return { on: on(), hasKey: Boolean(key()), auto: getConfig().update.auto, early: getConfig().update.early, version: own.version, release: own.release, phase: leaving ? 'leave' : doing || (state.ready ? 'ready' : wait || 'latest'), percent: progress, next, problem, checkedAt };
    },
    close() { closed = true; clearTimeout(timer); }
  };
}
module.exports = { createUpdater, readJson, TRIES };
