'use strict';
// 맡은 폴더의 파일을 찾고, 읽고, 고친다. 고치기는 두 번에 나눈다: plan(무엇이 어떻게 바뀌는지, 카드에 보이는 것) → apply(그 사이 달라지지 않았을 때만).
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { locate, realpath, isSecret, isGit, isGuarded, SKIP } = require('./place');
const { decode, encode, diff, fit, MOST } = require('./text');
const { createBreath } = require('../breath');
const { aside, unseal } = require('../ingest/feed');
const { hasSeal } = require('../ingest/text');
const { STILL } = require('../ingest/sealed');

// 방금 만든 파일은 백신이나 동기화 프로그램이 잠깐 잡고 있을 때가 많다. 조금씩 기다렸다가 다시 한다
async function steady(work) { for (let i = 1; ; i += 1) { try { return await work(); } catch (e) { if (i > 6 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e; await new Promise((r) => { setTimeout(r, 20 * i); }); } } }

const PAGE = 9000;       // 한 번에 보여 줄 글자 수
const LOOK = 20000;      // 한 번에 훑을 파일 수
const [NAMES, LINES] = [80, 60];
const MANY = 50000;      // 옮기거나 버리기 전에 살필 폴더 속 개수
const HIDE_ALL = 300000; // 찾을 때 통째로 가려 볼 글의 길이
const UNDO_BYTES = 40 * 1024 * 1024;
// 눈에 안 보이거나 글의 방향을 바꾸는 글자. 카드에 보인 것과 파일에 든 것이 달라 보이게 한다. 그림 글자를 잇는 \u200d는 뺀다.
const UNSEEN = /[\u00ad\u034f\u115f\u1160\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0]/g;
const unseen = (text) => (text || '').match(UNSEEN)?.length || 0;
const PICTURE = /\.(?:png|jpe?g|gif|bmp|tiff?|webp|heic|ico)$/i;
const DOCUMENT = /\.(?:docx?|xlsx?|xlsm|xlsb|pptx?|hwpx?|pdf|rtf|msg|eml)$/i;
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const no = (summary) => ({ ok: false, verified: false, summary });
const SEALED_NO = '문서 보안(DRM)이 걸린 파일이라 그 자리에서 고치지 않아. 고친 내용을 옆에 새 파일로 만들 수 있어(보안이 없는 파일이 되니 사용자에게 알리고 folder_write나 doc_start로 할 것).';
const PAPER_NO = '워드·엑셀·파워포인트·한글 문서는 여기서 못 고쳐. doc_start의 from에 그 경로를 넣어 열고 고칠 것. 그 도구가 없으면 화면에서 대신 하거나(screen_start), 파이썬 스크립트를 만들어 folder_run으로 할 것.';
const SECRET_NO = '비밀번호나 열쇠를 적어 두는 파일이라 열지 않아.';
const headOf = async (file) => { const f = await fs.open(file, 'r'); try { const b = Buffer.alloc(4096); const { bytesRead } = await f.read(b, 0, b.length, 0); return b.subarray(0, bytesRead); } finally { await f.close(); } };
const glob = (shape) => new RegExp(`^${shape.toLowerCase().replaceAll('\\', '/').split('').map((c, i, a) => (c === '*' ? (a[i - 1] === '*' ? '' : a[i + 1] === '*' ? '.*' : '[^/]*') : c === '?' ? '[^/]' : c.replace(/[.+^${}()|[\]\\]/, '\\$&'))).join('')}$`);

// 글 파일이 아닌 것(워드·엑셀·한글·PDF·메일·압축 파일 등)은 먹인 자료와 같은 방법으로 읽는다. 따로 돌려서 화면이 멈추지 않고, 담지는 않는다.
async function readAsText(file, { signal, privacy = {}, open } = {}) {
  const job = { file, read: {}, privacy }; let made = await aside(job, signal);
  if (made.error && made.sealed) made = await unseal({ made, file, open, signal, again: (bytes, plain) => aside({ ...job, bytes, plain }, signal) });
  if (made.private) return { ok: false, error: '업무가 아닌 사적인 자료 같아서 읽지 않아.' };
  if (made.error) return { ok: false, error: made.error };
  const sealed = made.looks ? made.raw.sealed === true : made.feed.meta.sealed === true;
  if (!made.looks) return { ok: true, text: made.feed.text, sealed };
  // eslint-disable-next-line no-control-regex
  const text = made.raw.text.replace(/\u0001\d+\u0001/g, '(그림)').trim();
  return text ? { ok: true, sealed, text: `${text}\n(그림 속 글자는 빠졌음)` } : { ok: false, error: '글자가 그림으로만 들어 있는 문서야. 대화창에 끌어다 놓아 달라고 할 것.' };
}

function createFiles({ root, access = async () => ({ ok: true, deep: true, edit: true }), permissionKey = () => '', seal, hide = seal.hide, privacy = () => ({}), trash = async () => { throw new Error('no trash'); }, readDocument = readAsText, openSealed = null }) {
  let kept = 0; // 되돌리려고 메모리에 들고 있는 양
  async function at(given, { edit = false, tree = false } = {}) {
    const home = root();
    if (!home) return { ok: false, error: '먼저 폴더를 골라 줘.' };
    const r = await locate(home, given);
    if (!r.ok) return r;
    if (isSecret(r.rel)) return { ok: false, error: SECRET_NO };
    const dir = r.exists && (await fs.stat(r.file).catch(() => null))?.isDirectory();
    const p = await access(dir ? r.file : path.dirname(r.file), { edit, tree, missing: !r.exists });
    return p.ok && home === root() ? { ...r, deep: p.deep } : { ok: false, error: p.why || '맡은 폴더가 바뀌었어.' };
  }

  const stays = async (dir) => (await realpath(dir).catch(() => '')) === dir;
  async function* walk(dir, signal, state = { n: 0 }) {
    state.root ??= root();
    for (const e of (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name, 'ko'))) {
      signal?.throwIfAborted();
      if (state.root !== root()) return;
      if ((state.n += 1) > LOOK) { state.over = true; return; }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (state.deep !== false && !SKIP.has(e.name.toLowerCase()) && (await at(full)).ok) yield* walk(full, signal, state);
      } else if (e.isFile() && state.root) yield path.relative(state.root, full).split(path.sep).join('/');
    }
  }

  // name: 이름의 일부나 *.py 같은 모양. text: 파일 속 글자. 둘 다 없으면 폴더의 모습을 보여 준다.
  async function find({ name = '', text = '', where = '' }, signal) {
    const from = await at(where);
    if (!from.ok) return no(from.error);
    if (!from.exists || !(await fs.stat(from.file)).isDirectory()) return no('그런 폴더가 없어.');
    if (!name && !text) {
      const rows = (await fs.readdir(from.file, { withFileTypes: true })).filter((e) => e.isFile() || (e.isDirectory() && from.deep));
      const items = [];
      for (const e of rows.slice(0, 200)) {
        const p = await at(path.join(from.file, e.name));
        if (p.ok) items.push(e.isDirectory() ? `${e.name}/` : `${e.name} (${Math.ceil((await fs.stat(p.file).catch(() => ({ size: 0 }))).size / 1024)}KB)`);
      }
      return { ok: true, verified: true, outside: true, summary: `${from.rel || '맡은 폴더'}에서 ${items.length}개 봤어.`, data: { where: from.rel || '.', items } };
    }
    const shape = /[*?]/.test(name) ? glob(name) : null; const word = name.toLowerCase(); const want = text.toLowerCase();
    const fits = (rel) => !name || (shape ? shape.test(rel.toLowerCase()) || shape.test(path.posix.basename(rel).toLowerCase()) : rel.toLowerCase().includes(word));
    const hits = []; const state = { n: 0, deep: from.deep }; const rest = createBreath(); let files = 0; let more = false;
    for await (const rel of walk(from.file, signal, state)) {
      if (rest.due()) await rest();
      if (state.root !== root()) break;
      if (!fits(rel) || isSecret(rel)) continue;
      const p = await at(rel);
      if (!p.ok) continue;
      if (!text) { if (hits.length >= NAMES) { more = true; break; } hits.push(rel); continue; }
      const file = p.file;
      if ((await fs.stat(file).catch(() => ({ size: Infinity }))).size > MOST || DOCUMENT.test(rel)) continue;
      const got = decode(await fs.readFile(file).catch(() => Buffer.from([0])));
      if (!got.ok || !got.text.toLowerCase().includes(want)) continue;
      files += 1;
      // 글 전체를 가린 뒤에 줄을 고른다. 여러 줄짜리 열쇠의 가운데 줄은 그 줄만 봐서는 열쇠인지 알 수 없다. 줄 번호도 folder_read와 같아진다.
      const whole = got.text.length <= HIDE_ALL || got.text.includes('PRIVATE KEY'); const near = (line) => { const i = Math.max(0, line.toLowerCase().indexOf(want) - 120); return line.slice(i, i + 240).trim(); };
      // 고르기는 이름이 보이는 글에서 한다(사람 이름으로도 찾게). 보여 주는 것은 이름까지 가린 줄이다.
      const lines = (whole ? seal.hide(got.text) : got.text).split('\n'); const veiled = whole ? hide(got.text).split('\n') : [];
      lines.forEach((line, i) => { if (line.toLowerCase().includes(want)) { if (hits.length < LINES) hits.push(`${rel}:${i + 1}: ${near(veiled.length === lines.length ? veiled[i] : hide(line.slice(0, 20000)))}`); else more = true; } });
      if (more) break;
    }
    const note = `${more ? ' 더 있어. 이름이나 자리를 좁혀 다시 찾을 것.' : ''}${state.over ? ' 파일이 많아 앞부분만 봤어.' : ''}`;
    return { ok: true, verified: true, outside: true, summary: `${hits.length ? (text ? `파일 ${files}개에서 ${hits.length}줄 찾았어.` : `${hits.length}개 찾았어.`) : '못 찾았어.'}${note}`, data: hits };
  }

  async function read({ path: given, from = 1 }, signal) {
    const p = await at(given);
    if (!p.ok) return no(p.error);
    if (!p.exists) return no('그런 파일이 없어. folder_find로 이름을 확인할 것.');
    const s = await fs.stat(p.file);
    if (s.isDirectory()) return find({ where: p.rel }, signal);
    if (PICTURE.test(p.rel)) return no('그림은 여기서 못 읽어. 대화창에 끌어다 놓아 달라고 할 것.');
    let text; let edit = true; let sealed = false; let got = null; let buf = null;
    const known = DOCUMENT.test(p.rel); const large = s.size > MOST;
    if (!known && large && !(await headOf(p.file)).includes(0)) return no('파일이 너무 커(2MB 넘음). folder_run으로 필요한 줄만 뽑아 볼 것.');
    if (!known && !large) { buf = await fs.readFile(p.file); got = decode(buf); }
    // 글로 안 읽히는 파일은 확장자를 몰라도 속을 보고 읽어 본다(압축, 도면 정보, 옛 형식 등)
    if (known || large || (!got.ok && !hasSeal(buf))) {
      const doc = await readDocument(p.file, { signal, privacy: privacy(), open: openSealed }).catch((e) => ({ ok: false, error: e.message }));
      if (typeof doc?.text !== 'string' || doc.ok === false) return no(doc?.error || '이 문서는 읽지 못했어.');
      text = doc.text; edit = false; sealed = doc.sealed === true;
    } else {
      if (!got.ok && openSealed) { // 코드나 글 파일에도 문서 보안을 거는 회사가 있다
        const opened = await openSealed(p.file, { signal });
        if (!opened.ok) return no(opened.error);
        got = decode(opened.bytes); sealed = true; edit = false;
        if (!got.ok) return no(STILL);
      }
      if (!got.ok) return no(got.error);
      text = got.text;
    }
    const lines = hide(text).split('\n'); const start = Math.max(1, Math.trunc(from));
    if (start > lines.length) return no(`${lines.length}줄까지만 있어.`);
    let end = start - 1; let size = 0;
    while (end < lines.length && (end === start - 1 || size + lines[end].length + 1 <= PAGE)) { size += lines[end].length + 1; end += 1; }
    const body = lines.slice(start - 1, end).join('\n');
    return { ok: true, verified: true, outside: true, ...(sealed ? { sealed } : {}), summary: `${p.rel} ${start}~${end}줄을 봤어.${sealed ? ' 문서 보안이 걸린 파일이라 사내 OpenCode로 열었어. 이 내용으로 파일을 만들면 보안이 없는 파일이 되니, 만들기 전에 사용자에게 그렇게 알릴 것.' : ''}${end < lines.length ? ` 뒤가 더 있어. from=${end + 1}로 이어 볼 것.` : ''}${edit ? '' : ' 글자만 뽑아 읽었어. 워드·엑셀·파워포인트·한글 문서를 고치려면 doc_start의 from에 이 경로를 넣어 열 것.'}`,
      data: { path: p.rel, lines: `${start}-${end}/${lines.length}`, text: size > PAGE ? `${body.slice(0, PAGE)}...(이 줄은 길어서 잘렸음)` : body } };
  }

  // 고칠 수 있는 자리인지. guarded: 저절로 실행되거나 AI가 지시로 읽는 파일이라 고칠 때마다 묻는다.
  async function target(given) {
    const p = await at(given, { edit: true });
    if (!p.ok) return p;
    if (!p.rel) return { ok: false, error: '파일 이름을 적을 것.' };
    if (isGit(p.rel)) return { ok: false, error: '.git 안은 직접 고치지 않아. git 명령을 쓸 것.' };
    return { ...p, guarded: isGuarded(p.rel) };
  }
  async function current(p) {
    if (!p.exists) return { ok: true, buf: null, text: null, how: {} };
    if (!(await fs.stat(p.file)).isFile()) return { ok: false, error: '파일이 아니야.' };
    if (DOCUMENT.test(p.rel)) return { ok: false, error: PAPER_NO };
    const buf = await fs.readFile(p.file); const got = decode(buf);
    if (!got.ok) return hasSeal(buf) ? { ok: false, error: SEALED_NO } : got;
    // 읽은 글을 그대로 되써서 같은 파일이 나올 때만 고친다. 아니면 부탁받지 않은 곳의 글자가 말없이 바뀐다.
    const back = encode(got.text, got);
    return back.ok && back.buf.equals(buf) ? { ok: true, buf, text: got.text, how: got } : { ok: false, error: '깨진 글자나 섞인 줄 끝이 있는 파일이라, 고치면 다른 곳까지 바뀌어서 하지 않아.' };
  }
  const show = (p, d, how) => `${p.rel}${how}\n\n${d.lines.join('\n')}${d.more ? `\n...(${d.more}줄 더 바뀜)` : ''}`;
  function planned(p, now, text) {
    const made = encode(text, now.how);
    if (!made.ok) return made;
    if (now.buf?.equals(made.buf)) return { ok: false, error: '바뀌는 것이 없어.' };
    const d = diff(now.text, text); const shown = fit(d.lines); d.lines = shown.lines; const hidden = unseen(text) > unseen(now.text);
    return { ok: true, file: p.file, rel: p.rel, hidden, guarded: p.guarded || hidden, fresh: !p.exists, buf: made.buf, was: now.buf, wasHash: now.buf ? sha(now.buf) : '', hash: sha(made.buf), body: show(p, d, p.exists ? ` · ${d.added}줄 더하고 ${d.removed}줄 뺌` : ` · 새 파일 ${d.added}줄`), more: d.more, cut: shown.cut };
  }

  async function planEdit({ path: given, edits }) {
    const p = await target(given);
    if (!p.ok) return p;
    if (!p.exists) return { ok: false, error: '그런 파일이 없어. 새로 만들려면 folder_write를 쓸 것.' };
    const now = await current(p);
    if (!now.ok) return now;
    let text = now.text;
    if (!edits?.length || edits.length > 40) return { ok: false, error: '고칠 곳을 1~40개 적을 것.' };
    for (const [i, e] of edits.entries()) {
      const [old, fresh] = [seal.show(e.old), seal.show(e.new ?? '')].map((t) => (now.how.eol ? t.replace(/\r\n/g, '\n') : t));
      const nth = edits.length > 1 ? `${i + 1}번째: ` : '';
      const mask = seal.lost(old, now.text) || seal.lost(fresh, now.text);
      if (mask) return { ok: false, error: `${nth}${mask}은 가려진 값이라 그 줄은 고칠 수 없어. 그 부분을 빼고 고칠 것.` };
      if (!old) return { ok: false, error: `${nth}old가 비어 있어. 바꿀 곳의 글을 그대로 적을 것. 줄을 더하려면 앞줄을 old에 적고 new에 앞줄과 새 줄을 함께 적는다.` };
      const count = text.split(old).length - 1;
      if (!count) return { ok: false, error: `${nth}old에 적은 글이 파일에 없어. folder_read로 지금 내용을 보고 빈칸까지 똑같이 적을 것. 그래도 없다고 나오면 가려진 이름이나 번호가 없는 줄로 나누어 고칠 것.` };
      if (count > 1 && e.all !== true) return { ok: false, error: `${nth}old에 적은 글이 ${count}곳에 있어. 앞뒤 줄을 더 적어 한 곳으로 좁히거나 all을 true로 할 것.` };
      text = e.all === true ? text.split(old).join(fresh) : text.replace(old, () => fresh);
    }
    return planned(p, now, text);
  }
  async function planWrite({ path: given, content }) {
    const p = await target(given);
    if (!p.ok) return p;
    if (/\.(?:docx|xlsx|pptx)$/i.test(p.rel)) return { ok: false, error: '워드·엑셀·파워포인트 문서는 doc_start로 만들 것.' };
    if (/\.(?:doc|xls|xlsm|xlsb|ppt|hwpx?|pdf|png|jpe?g|gif|zip|exe|dll)$/i.test(p.rel)) return { ok: false, error: '글 파일이 아니라 이렇게 만들 수 없어. 파이썬 같은 스크립트를 만들어 folder_run으로 할 것.' };
    const now = await current(p);
    if (!now.ok) return now;
    if (now.text !== null && !seal.exact(now.text)) return { ok: false, error: '보일 때 뺀 글자가 있는 파일이라 통째로 바꾸면 그 부분이 사라져. folder_edit로 필요한 곳만 고칠 것.' };
    const text = seal.show(content);
    const mask = seal.lost(text, now.text || '');
    if (mask) return { ok: false, error: `${mask}은 가려진 값이라 그대로 쓰면 원래 값이 지워져. 그 줄을 빼거나 folder_edit로 다른 곳만 고칠 것.` };
    if (Buffer.byteLength(text) > MOST) return { ok: false, error: '2MB가 넘는 글은 만들지 않아.' };
    return planned(p, now, text);
  }

  // 카드에 보인 것 그대로 쓴다. 옆에 다 쓴 뒤 이름만 바꾸므로 중간에 꺼져도 반쪽 파일이 남지 않는다.
  async function apply(plan) {
    const again = await target(plan.rel);
    if (!again.ok) return no(again.error);
    if (again.file !== plan.file) return no('그사이 파일의 자리가 바뀌어서 멈췄어.');
    const now = again.exists ? await fs.readFile(plan.file) : null;
    if ((now ? sha(now) : '') !== plan.wasHash) return no('그사이 파일이 바뀌어서 멈췄어. 다시 읽고 할 것.');
    await fs.mkdir(path.dirname(plan.file), { recursive: true });
    if (!await stays(path.dirname(plan.file))) return no('그사이 폴더의 자리가 바뀌어서 멈췄어.');
    const permission = await target(plan.rel);
    if (!permission.ok || permission.file !== plan.file) return no(permission.error || '그사이 파일의 자리가 바뀌어서 멈췄어.');
    const beside = path.join(path.dirname(plan.file), `.${path.basename(plan.file)}.${randomUUID().slice(0, 8)}.tmp`);
    let held = false;
    try {
      await fs.writeFile(beside, plan.buf, { flag: 'wx' });
      if (plan.fresh) { await (await fs.open(plan.file, 'wx')).close(); held = true; } // 이름부터 잡는다. 같은 이름이 생겼으면 여기서 멈춘다(papers/disk.js의 place와 같은 까닭)
      await steady(() => fs.rename(beside, plan.file));
    } catch (e) {
      await fs.rm(beside, { force: true }).catch(() => {});
      if (held && !(await fs.stat(plan.file).catch(() => null))?.size) await fs.rm(plan.file, { force: true }).catch(() => {});
      return no(e.code === 'EEXIST' ? '그사이 같은 이름의 파일이 생겨서 멈췄어.' : ['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? '다른 프로그램이 쓰고 있거나 고칠 수 없는 파일이야.' : '파일을 쓰지 못했어.');
    }
    const same = sha(await fs.readFile(plan.file)) === plan.hash;
    return { ok: same, verified: same, summary: same ? `${plan.rel} ${plan.fresh ? '만들었어' : '고쳤어'}.` : '쓴 뒤에 보니 내용이 달라.', data: { path: plan.rel } };
  }
  // 되돌리기 한 단계(care/undo.js). 그 뒤에 또 바뀌었으면 건드리지 않는다. 원래 내용은 메모리에만 둔다.
  function stepOf(plan) {
    if ((plan.was?.length || 0) + kept > UNDO_BYTES) return null;
    kept += plan.was?.length || 0;
    const name = `파일 "${plan.rel}"`; // 이름 뒤에 토씨를 붙이지 않는다. 영어 이름은 받침을 알 수 없다
    const before = permissionKey();
    return { kind: 'file', verb: plan.fresh ? 'add' : 'edit', title: plan.rel, back() {
      try {
        if (before !== permissionKey()) return { skipped: `${name}: 폴더 설정이 바뀌어서 그대로 뒀어` };
        const up = path.dirname(plan.file);
        if (fsSync.existsSync(up) && fsSync.realpathSync.native(up) !== up) return { skipped: `${name}: 폴더가 다른 곳으로 이어져 있어서 그대로 뒀어` };
        const now = fsSync.existsSync(plan.file) ? sha(fsSync.readFileSync(plan.file)) : '';
        if (now !== plan.hash) return { skipped: `${name}: 그 뒤에 또 바뀌어서 그대로 뒀어` };
        if (plan.fresh) { fsSync.rmSync(plan.file); return { did: `${name} 지웠어` }; }
        const beside = `${plan.file}.${randomUUID().slice(0, 8)}.tmp`;
        fsSync.writeFileSync(beside, plan.was); fsSync.renameSync(beside, plan.file); kept -= plan.was.length;
        return { did: `${name} 원래대로 고쳤어` };
      } catch { return { skipped: `${name}: 다른 프로그램이 쓰고 있어서 못 되돌렸어` }; }
    } };
  }

  // 카드를 띄운 뒤에 달라졌는지 볼 표시. 폴더면 안에 든 것까지 본다(폴더 자신의 시각은 안쪽 파일을 고쳐도 그대로다).
  async function weigh(file, s) {
    const own = `${s.size}|${s.mtimeMs}`;
    if (!s.isDirectory()) return { stamp: own, count: '' };
    const hash = createHash('sha256'); let n = 0; let files = 0;
    const down = async (dir) => {
      for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => { hash.update('못 읽음'); return []; })) {
        if ((n += 1) > MANY) return;
        const full = path.join(dir, e.name); const t = await fs.lstat(full).catch(() => null);
        hash.update(`${path.relative(file, full)}|${t?.size}|${t?.mtimeMs}\n`);
        if (e.isDirectory()) await down(full); else files += 1;
      }
    };
    await down(file);
    return { stamp: `${own}|${hash.digest('hex')}`, count: ` (파일 ${files}개${n > MANY ? ' 넘음. 너무 많아서 이 카드를 보는 사이에 바뀐 것까지는 확인하지 못해' : ''})` };
  }
  async function planMove({ path: given, to }) {
    const p = await target(given);
    if (!p.ok) return p;
    if (!p.exists) return { ok: false, error: '그런 파일이 없어.' };
    const s = await fs.stat(p.file); const kind = s.isDirectory() ? '폴더' : '파일';
    const tree = s.isDirectory() ? await at(given, { edit: true, tree: true }) : p;
    if (!tree.ok) return tree;
    const { stamp, count } = await weigh(p.file, s);
    if (!to) return { ok: true, act: 'trash', file: p.file, rel: p.rel, stamp, body: `${kind}: ${p.rel}${count}\n휴지통으로 옮겨. 휴지통에서 되살릴 수 있어.` };
    const q = await target(to);
    if (!q.ok) return q;
    if (s.isDirectory()) {
      const dest = await access(q.file, { edit: true, tree: true, missing: !q.exists });
      if (!dest.ok) return { ok: false, error: dest.why };
    }
    if (q.exists) return { ok: false, error: '옮길 자리에 이미 같은 이름이 있어. 다른 이름으로 할 것.' };
    return { ok: true, act: 'move', file: p.file, rel: p.rel, dest: q.file, destRel: q.rel, stamp, body: `${kind}: ${p.rel}${count}\n      → ${q.rel}` };
  }
  async function applyMove(plan) {
    const before = permissionKey();
    const fresh = await planMove({ path: plan.rel, to: plan.destRel });
    if (!fresh.ok) return no(fresh.error);
    if (fresh.file !== plan.file || fresh.dest !== plan.dest || fresh.stamp !== plan.stamp) return no('그사이 파일이 바뀌어서 멈췄어.');
    const current = await target(plan.rel);
    if (!current.ok || current.file !== plan.file) return no(current.error || '그사이 파일의 자리가 바뀌어서 멈췄어.');
    if (before !== permissionKey()) return no('그사이 폴더 설정이 바뀌어서 멈췄어.');
    if (plan.act === 'trash') {
      try { await trash(plan.file); } catch { return no('휴지통으로 옮기지 못했어. 네트워크 폴더면 휴지통이 없을 수 있어. 직접 지워 달라고 할 것.'); }
      const gone = !fsSync.existsSync(plan.file);
      return { ok: gone, verified: gone, summary: gone ? `${plan.rel} 휴지통으로 옮겼어.` : '휴지통으로 옮기지 못했어.' };
    }
    const q = await target(plan.destRel);
    if (!q.ok || q.exists || q.file !== plan.dest) return no('옮길 자리가 그사이 바뀌어서 멈췄어.');
    await fs.mkdir(path.dirname(plan.dest), { recursive: true });
    await fs.rename(plan.file, plan.dest);
    const good = fsSync.existsSync(plan.dest) && !fsSync.existsSync(plan.file);
    return { ok: good, verified: good, summary: good ? `${plan.destRel}(으)로 옮겼어.` : '옮긴 뒤에 보니 파일이 없어.' };
  }
  return { find, read, check: at, target, planEdit, planWrite, apply, stepOf, planMove, applyMove, walk, clear: () => { kept = 0; } };
}
module.exports = { createFiles };
