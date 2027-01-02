'use strict';
// 폴더 맡기기. 사람이 고른 폴더 하나에서 파일을 찾고, 읽고, 고치고, 명령을 돌린다. 사내 OpenCode가 하던 일을 CE몽의 승인과 가림 장치를 지나 한다(docs/FOLDER.md).
// 맡은 폴더와 "고치기는 묻지 않기"는 메모리에만 있다. 앱을 끄거나, 화면이 잠기거나, 오래 쓰지 않으면 풀린다.
const path = require('node:path');
const { checkRoot, protectedDirs, realpath } = require('./place');
const { createReach, contains, READ_ONLY, SHALLOW, OUTSIDE } = require('./reach');
const { createSeal } = require('./seal');
const { createFiles } = require('./files');
const { guideOf, contextOf } = require('./guide');
const runner = require('./run');

const TRUST_MS = 60 * 60000; // 이만큼 쓰지 않으면 고칠 때 다시 묻는다
const NONE = '맡은 폴더가 없어. folder_open으로 사용자에게 폴더를 고르게 할 것.';

function createFolderWork({ getConfig, privacy = () => ({}), vault, pickDir = async () => '', trash, openCode = async () => ({ ok: false, error: '사내 OpenCode를 못 찾았어.' }), bus, undo, now = Date.now, guarded = [], protectedBy = protectedDirs, homeDirs, exec = runner.run, openSealed = null }) {
  let open = null;   // { root, name, at } root: 진짜 자리  at: 사람이 고른 자리(Z:\일감처럼 이어진 드라이브면 명령은 이쪽에서 돌려야 한다)
  let trusted = 0;   // "고치기는 묻지 않기"를 마지막으로 쓴 때. 0이면 묻는다
  let picking = null;
  let sealed = false; // 이 폴더에서 문서 보안이 걸린 파일을 읽었다. 그 글이 말없이 보안 없는 파일로 옮겨지지 않게, 그 뒤로는 고칠 때마다 묻는다
  let turn = 0;      // 폴더를 바꾸거나, 화면이 잠기거나, "다시 묻기"를 누를 때마다 오른다. 그전에 띄운 카드로는 묻지 않기를 켤 수 없다
  const quiet = [];  // 묻지 않고 고친 파일을 고친 차례대로. 다음 명령이 그 파일을 돌릴 수 있어서 명령 카드에 적는다
  const told = new Set(); // 그 가운데 이미 한 번 알린 것
  let halt = new AbortController(); // 폴더를 그만 맡기면 돌던 명령도 멈춘다
  const seal = createSeal({ getOptions: privacy, vault });
  // 이름·메일·전화까지 가린 뒤에 자르거나 줄인다. 반쯤 잘린 메일 주소는 나중에 봐서는 주소인지 알 수 없다.
  const hide = (text) => (vault ? vault.hide(seal.hide(text)) : seal.hide(text));
  const protect = (env) => protectedBy(env, guarded);
  const reach = createReach({ getConfig, protectedBy: protect, homeDirs });
  const permissionKey = () => JSON.stringify([getConfig().capabilities.folder, getConfig().folder.scope, getConfig().folder.places]);
  const files = createFiles({ root: () => open?.root, access, permissionKey, seal, hide, privacy, trash, openSealed });
  const allowed = () => getConfig().capabilities.folder === true;
  const mayRun = () => Boolean(open?.run) && getConfig().folder.run === true;
  const mayTrust = () => getConfig().folder.trust === true;
  const changed = () => bus?.emit('data', { kind: 'folder' });
  const trust = () => Boolean(open) && trusted > 0 && mayTrust() && now() - trusted < TRUST_MS;

  async function access(dir, { edit = false, tree = false, missing = false } = {}) {
    const at = open;
    if (!at || !allowed() || !contains(at.root, dir)) return { ok: false, why: OUTSIDE };
    const before = permissionKey();
    const state = await reach.snapshot();
    const options = { manual: at.manual };
    const baseCheck = await reach.inspect(at.root, options, state);
    const base = baseCheck.access;
    const p = dir === at.root ? base : await reach.may(dir, { ...options, missing }, state);
    if (open !== at || before !== permissionKey()) return { ok: false, why: OUTSIDE };
    if (!base.ok) return base;
    if (baseCheck.root !== at.root) return { ok: false, why: OUTSIDE };
    if (!base.deep && dir !== at.root) return { ok: false, why: SHALLOW };
    if (!p.ok) return p;
    if (edit && (!base.edit || !p.edit || (tree && state.rules.some((r) => !r.edit && contains(dir, r.root))))) return { ok: false, why: READ_ONLY };
    if (tree && (!p.deep || (!at.manual && state.scope !== 'pick' && state.rules.some((r) => !r.deep && contains(dir, r.root))))) return { ok: false, why: SHALLOW };
    return p;
  }
  async function runError() {
    if (!getConfig().folder.run) return '설정에서 명령 돌리기를 막아 두었어.';
    return open ? (await access(open.root, { edit: true, tree: true })).why : OUTSIDE;
  }

  function close() { const was = Boolean(open); open = null; trusted = 0; sealed = false; turn += 1; quiet.length = 0; told.clear(); halt.abort(); halt = new AbortController(); seal.clear(); files.clear(); if (was) changed(); return { ok: true }; }
  async function openAt(dir, manual = true, signal) {
    if (!allowed()) return { ok: false, error: '팀 설정이나 내 설정에서 폴더 맡기기가 꺼져 있어.' };
    const before = permissionKey();
    const r = await checkRoot(dir, protect(process.env));
    if (!r.ok) return r;
    const p = await reach.may(r.root, { manual });
    signal?.throwIfAborted();
    if (before !== permissionKey() || !p.ok) return { ok: false, error: p.why || OUTSIDE };
    if (open?.root !== r.root || open.manual !== manual) {
      close();
      open = { root: r.root, name: path.basename(r.root), at: /^[a-z]:/i.test(dir) ? path.resolve(dir) : r.root, manual, ...p, run: p.deep && p.edit };
      changed();
    }
    return { ok: true, name: open.name };
  }
  // 폴더 고르는 창은 한 번에 하나만 띄운다.
  function pick(owner, start, signal) {
    if (!allowed()) return Promise.resolve({ ok: false, error: '팀 설정이나 내 설정에서 폴더 맡기기가 꺼져 있어.' });
    picking ||= Promise.resolve(pickDir(owner, start)).then((dir) => (dir ? openAt(dir, true, signal) : { ok: false, canceled: true, error: '폴더를 고르지 않았어.' })).finally(() => { picking = null; });
    return picking;
  }
  const status = () => ({ on: allowed(), open: Boolean(open) && allowed(), name: open?.name || '', path: open?.root || '', run: mayRun(), trust: trust(), edit: open?.edit, deep: open?.deep });

  // 대화에 붙일 글. full은 새로 시작하는 대화에, brief는 이어 가는 대화에 붙인다. 남이 쓴 안내가 들어 있으면 outside로 알린다.
  async function context() {
    if (!open || !allowed()) return null;
    const at = open; const p = await access(at.root);
    if (!p.ok) return null;
    const guide = await guideOf(at.root, files.check);
    if (open !== at) return null;
    const text = (full) => seal.hide(contextOf({ name: at.name, run: mayRun(), edit: p.edit, deep: p.deep, full }, guide));
    return { root: at.root, full: text(true), brief: text(false), outside: Boolean(guide.text || guide.skills.length) };
  }
  return {
    NONE, status, pick, openAt, close, context, files, seal, reach, access,
    active: () => Boolean(open) && allowed(),
    root: () => (allowed() ? open?.root || '' : ''),
    mayRun, runError, trust, quiet, told,
    // 카드의 "이 폴더에서는 묻지 않고 고치기"
    canTrust: () => Boolean(open?.edit) && mayTrust() && !sealed && !trust(),
    mustAsk: () => sealed || !mayTrust(), // 물어보는 정도를 낮춰도 고칠 때마다 묻는 폴더
    sealed: () => sealed,
    allowSealed() { if (sealed) { sealed = false; changed(); } }, // 카드에서 보안 없는 파일이 된다는 것을 보고 허락했다
    sawSealed() { sealed = true; turn += 1; if (trusted) { trusted = 0; changed(); } },
    offerFor: () => turn,
    setTrust(on, from = turn) { if (on && (!open?.edit || !mayTrust() || sealed || from !== turn)) return false; if (!on) turn += 1; trusted = on ? now() : 0; changed(); return trust() === on; },
    used() { if (trusted) trusted = now(); },
    remember(step) { if (step) undo?.add(step); },
    review: (command, shell) => runner.review(command, { shell, roots: open ? [open.root, open.at] : [] }),
    // cmd는 \\\\서버\\폴더에서 열리지 않고 말없이 Windows 폴더에서 돈다. 그런 자리는 PowerShell만 쓴다.
    network: () => Boolean(open) && open.at.startsWith('\\\\'),
    async run(p) {
      const current = open;
      if (!current) return { started: false };
      const { root, at } = current;
      const error = await runError();
      if (error) return { started: false, error };
      if ((await realpath(at).catch(() => '')) !== root || open !== current || (p.shell !== 'powershell' && at.startsWith('\\\\'))) return { started: false };
      return exec({ hide, ...p, cwd: at, signal: AbortSignal.any([p.signal, halt.signal].filter(Boolean)) });
    },
    async openCode() {
      if (!open || !allowed()) return { ok: false, error: '먼저 폴더를 골라 줘.' };
      const current = open;
      const p = await access(current.root, { edit: true, tree: true });
      if (!p.ok || open !== current) return { ok: false, error: p.why || OUTSIDE };
      if (open.at.startsWith('\\\\')) return { ok: false, error: '네트워크 주소로 고른 폴더는 바로 못 열어. 드라이브(Z: 등)로 연결해서 다시 골라 줘.' };
      if (await realpath(current.at).catch(() => '') !== current.root || open !== current) return { ok: false, error: OUTSIDE };
      return openCode(current.at);
    },
    locked() { turn += 1; if (trusted) { trusted = 0; changed(); } },
    async settingsChanged() {
      if (open && !allowed()) return close();
      if (trusted && !mayTrust()) { trusted = 0; changed(); }
      const at = open;
      if (!at) return;
      const before = permissionKey();
      const p = await reach.may(at.root, { manual: at.manual });
      if (open !== at || before !== permissionKey()) return;
      if (!at.manual && !p.ok) return close();
      if (at.edit !== p.edit || at.deep !== p.deep) {
        Object.assign(at, p, { run: p.deep && p.edit });
        trusted = 0; turn += 1; changed();
      }
      if (await runError() && open === at && before === permissionKey()) {
        halt.abort();
        halt = new AbortController();
      }
    }
  };
}
function registerFolderIpc(on, { folder, BrowserWindow }) {
  on('folder:status', () => ({ ok: true, item: folder.status() }));
  on('folder:pick', async (_p, event) => { const r = await folder.pick(BrowserWindow.fromWebContents(event.sender)); return r.ok ? { ok: true, item: folder.status() } : r; });
  on('folder:close', () => folder.close());
  on('folder:ask', () => { folder.setTrust(false); return { ok: true, item: folder.status() }; }); // 화면에서는 "다시 묻기"로만 바꿀 수 있다. 묻지 않기는 카드에서만 고른다
  on('folder:openCode', () => folder.openCode());
}
module.exports = { createFolderWork, registerFolderIpc };
