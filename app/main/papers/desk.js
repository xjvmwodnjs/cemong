'use strict';
/* 뒤에서 하는 문서 일. 오피스 창을 띄우지 않고 메모리에서 쓰고 고치며, 저장할 때에만 디스크에 닿는다.
   대화마다 쓰는 문서는 하나다. 사용자는 대화창 위의 "보기"로 지금 모습을 언제든 본다(renderer/papers).
   새 문서는 마크다운(text)을 모으고, 있던 문서는 바이트(bytes)를 고친다. 만드는 법은 index.js의 엔진이 안다. */
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { write, stepOf, nameOf, spare, sha } = require('./disk');
const MOST = 60 * 1024 * 1024;
const MOST_TEXT = 1500000;
const oops = (message) => Object.assign(new Error(message), { friendly: true });
const extOf = (name) => path.extname(String(name || '')).slice(1).toLowerCase();
const EDITS = new Set(['docx', 'xlsx', 'pptx', 'hwpx']);
const TEXTS = new Set(['md', 'txt', 'csv', 'html']);

/* engine: papers/index.js의 { KINDS, make, edit, look, blocksOf }
   find(말): 있는 문서의 자리 { file, edit } 또는 { error, many }. 허락된 곳인지는 그쪽(folder/reach.js)이 안다
   placeFor(이름, where): 새 문서를 둘 폴더. openSealed: 보안 문서를 사내 OpenCode로 여는 길(ingest/sealed.js) */
function createPaperDesk({ engine, find, placeFor, openSealed = null, hasSeal = () => false, undo, onChange = () => {}, now = Date.now }) {
  const jobs = new Map(); // 대화 → 쓰는 문서
  const mine = new Set(); // 이번에 CE몽이 만든 파일. 이어 고칠 때는 사본을 또 만들지 않는다
  let front = '';         // 화면에 보일 대화
  const jobOf = (session) => jobs.get(session) || null;
  const need = (session) => jobOf(session) || (() => { throw oops('쓰고 있는 문서가 없다. doc_start로 먼저 시작할 것.'); })();
  const touch = (j, step) => { j.at = now(); j.step = step; front = j.session; onChange(); return j; };
  const old = (j) => j.origin === 'open'; // 있던 문서를 연 것인가. 새로 쓴 문서는 저장한 뒤에도 마크다운을 이어 쓴다

  function start({ session, name, text = '' }) {
    const clean = nameOf(name); const kind = extOf(clean);
    if (!clean) throw oops('문서 이름이 필요하다.');
    if (!engine.KINDS.includes(kind)) throw oops(`만들 수 있는 것은 ${engine.KINDS.join(', ')}이다. 이름 끝에 적을 것. 한글 문서가 필요하면 docx로 만들고 한글에서 열 수 있다고 말할 것.`);
    const was = jobOf(session); const lost = Boolean(was && was.dirty);
    const j = { id: randomUUID(), session, origin: 'new', name: clean, kind, text: '', did: [], dirty: false, source: null, where: '', saved: '' };
    jobs.set(session, j); if (text) add(session, text); else touch(j, '시작했어');
    return { job: j, lost: lost ? was.name : '' };
  }
  function add(session, text) {
    const j = need(session); if (old(j)) throw oops('있던 문서를 고치는 중이다. changes로 고칠 곳을 적을 것.');
    if (j.text.length + text.length > MOST_TEXT) throw oops('문서가 너무 길다. 나누어 만들 것.');
    j.text += `${j.text && !j.text.endsWith('\n') ? '\n' : ''}${text}`; j.dirty = true; j.saved = '';
    const head = (text.match(/^#{1,4} +(.+)$/gm) || []).at(-1)?.replace(/^#+ +/, '');
    return touch(j, head ? `"${head.slice(0, 40)}" 쓰는 중` : '내용을 쓰는 중');
  }
  // 새로 쓰던 글의 일부를 바꾼다. 보고서를 만들다가 "결론만 다시 써 줘"라고 할 때
  function reword(j, changes) {
    const did = []; const missed = [];
    changes.forEach((c, at) => {
      const count = c.find ? j.text.split(c.find).length - 1 : 0;
      if (c.end && c.add) { j.text += `\n${c.add}`; did.push('끝에 더했어'); } else if (!count) missed.push({ at, why: '그 글을 못 찾았어' });
      else if (count > 1 && !c.all) missed.push({ at, why: `${count}곳이라 어디인지 모르겠어` });
      else { j.text = j.text.split(c.find).join(c.replace ?? ''); did.push(`"${c.find.slice(0, 30)}"을(를) ${count}곳 바꿨어`); }
    });
    return { did, missed };
  }

  async function open({ session, from, signal }) {
    const at = await find(from); if (!at.file) throw oops(at.error || '그 문서를 못 찾았다. 이름을 다시 물어볼 것.');
    const kind = extOf(at.file); const name = path.basename(at.file);
    if (!EDITS.has(kind) && !TEXTS.has(kind)) throw oops(['doc', 'xls', 'ppt', 'hwp'].includes(kind) ? '옛 형식(doc, xls, ppt, hwp)은 바로 못 고친다. 새 형식(docx, xlsx, pptx, hwpx)으로 저장해 달라고 할 것.' : '이 형식은 고칠 수 없다. 읽기만 하려면 folder_read나 files_read를 쓸 것.');
    if (fs.statSync(at.file).size > MOST) throw oops('문서가 60MB를 넘어 열 수 없다.');
    let bytes = null; let sealed = false; let shut = false; let plain = false;
    try { bytes = fs.readFileSync(at.file); } catch { shut = true; }
    // 회사 문서 보안이 걸린 문서. 보안을 풀지 않는다. 열 권한이 있는 사내 OpenCode에게 읽어 달라고 한다
    if (shut || (EDITS.has(kind) ? bytes.readUInt16BE(0) !== 0x504b : hasSeal(bytes))) {
      const got = openSealed ? await openSealed(at.file, { signal }) : { ok: false, error: '문서가 깨졌거나 보안이 걸려 있어 열 수 없다.' };
      if (!got.ok) throw oops(got.error); bytes = Buffer.from(got.bytes); sealed = true; plain = got.plain === true;
    }
    if (plain && EDITS.has(kind)) { // 글만 뽑아 주는 길로 열었다. 모양을 모르니 같은 이름의 새 문서로 이어 쓴다
      const fresh = engine.KINDS.includes(kind) ? name : `${name.slice(0, -kind.length - 1)}.docx`;
      jobs.set(session, { id: randomUUID(), session, origin: 'new', name: fresh, kind: extOf(fresh), text: bytes.toString('utf8').slice(0, MOST_TEXT), did: [], dirty: true, source: null, where: '', saved: '', sealed, plain });
      return touch(jobOf(session), '글을 가져왔어');
    }
    const j = { id: randomUUID(), session, origin: 'open', name, kind, text: '', bytes, first: shut ? null : fs.readFileSync(at.file), did: [], dirty: false, source: at.file, canEdit: at.edit !== false, sealed, where: path.dirname(at.file), saved: '' };
    if (TEXTS.has(kind)) { const t = new TextDecoder('utf-8', { fatal: true }); try { j.text = t.decode(bytes); } catch { throw oops('글자 모양이 오래된 글 파일이라 여기서는 못 고친다. folder_edit을 쓸 것.'); } }
    jobs.set(session, j); return touch(j, '문서를 열었어');
  }

  function change(session, changes) {
    const j = need(session); if (!Array.isArray(changes) || !changes.length || changes.length > 60) throw oops('고칠 곳을 1~60개 적을 것.');
    const r = j.bytes && EDITS.has(j.kind) ? engine.edit(j.bytes, j.kind, changes) : reword(j, changes);
    if (r.error) throw oops(r.error);
    if (r.bytes) j.bytes = r.bytes;
    if (r.did.length) { j.dirty = true; j.saved = ''; j.did.push(...r.did); }
    touch(j, r.did.at(-1) || '고칠 곳을 찾는 중'); return r;
  }

  // 새로 만든 문서에는 만든 시각이 들어간다. 다시 만들면 바이트가 달라지므로, 글이 그대로면 한 번 만든 것을 쓴다(카드에 보인 것 = 저장하는 것)
  function made(j) {
    const key = `${j.name}\n${j.text}`;
    if (j.made?.key !== key) j.made = { key, bytes: engine.make(j.kind, j.text, { title: j.name.slice(0, -j.kind.length - 1) }) };
    return j.made.bytes;
  }
  const bytesOf = (j) => (j.bytes && EDITS.has(j.kind) ? j.bytes : j.bytes ? Buffer.from(j.text, 'utf8') : made(j));
  const blocksOf = (j, how) => (j.bytes && EDITS.has(j.kind) ? engine.look(j.bytes, j.kind, how) : engine.blocksOf(j.text, j.kind, how));

  /* 저장할 자리와 바이트를 정한다. 카드에 보인 것 그대로 저장한다.
     있던 문서는 원래 것을 두고 옆에 "(고친 것)"으로 만든다. 사용자가 원래 문서를 고쳐 달라고 했을 때만 덮어쓴다 */
  async function plan(session, { name, where, overwrite = false } = {}) {
    const j = need(session); if (!j.text.trim() && !j.bytes) throw oops('아직 적은 것이 없다.');
    if (!j.dirty && !name && !where) throw oops(j.saved ? '이미 저장했다. 바뀐 것이 없다.' : '아직 고친 것이 없다.');
    let as = name ? nameOf(name) : ''; if (as && extOf(as) !== j.kind) as += `.${j.kind}`;
    const same = Boolean(j.source && j.first && !as && !where && (overwrite || mine.has(j.source)) && fs.existsSync(j.source));
    let file; let was = null;
    if (same) {
      if (!j.canEdit) throw oops('읽기만 하기로 한 폴더라 원래 문서를 바꿀 수 없다. 다른 곳에 새로 저장할 것.');
      if (j.sealed && !openSealed?.canProtect?.()) throw oops('보안 문서를 덮어쓰면 원래 문서의 보안이 사라진다. 원래 문서는 두고 옆에 새로 저장할 것(overwrite를 빼고 다시).');
      file = j.source; was = j.first;
    } else {
      const to = await placeFor({ where, near: old(j) && j.canEdit ? j.where : '' }); if (!to.dir) throw oops(to.error);
      const stem = j.name.slice(0, -j.kind.length - 1);
      file = spare(to.dir, as || (old(j) ? `${stem} (고친 것).${j.kind}` : j.name));
    }
    const bytes = bytesOf(j);
    return { id: j.id, session, file, bytes, was, hash: sha(bytes), sealed: j.sealed === true, guard: (j.sealed === true || j.guard === true) && openSealed?.canProtect?.() === true, did: [...j.did], name: path.basename(file), kind: j.kind };
  }
  // guard: 회사 방식으로 보안을 다시 걸 수 있는 문서. 원래 문서를 덮어쓴 것인데 다시 걸지 못했으면 원래대로 돌려놓는다
  async function keep(p) {
    const j = jobOf(p.session); if (!j || j.id !== p.id || sha(bytesOf(j)) !== p.hash) return { ok: false, error: '카드를 보는 사이에 문서가 바뀌어서 멈췄어. 다시 저장할 것.' };
    const r = write(p); if (!r.ok) return r;
    let after = p.bytes; let locked = false;
    if (p.guard) { locked = await openSealed.protect(p.file); try { after = fs.readFileSync(p.file); } catch { /* 이제 회사 프로그램만 열 수 있다 */ after = null; }
      if (!locked && p.was) { stepOf({ ...p, bytes: after || p.bytes })?.back(); return { ok: false, error: '저장은 됐는데 보안을 다시 걸지 못해서, 원래 문서로 돌려놨어. 옆에 새로 저장할까?' }; } }
    if (after) undo?.add(stepOf({ ...p, bytes: after })); mine.add(p.file);
    Object.assign(j, { dirty: false, saved: p.file, source: p.file, where: path.dirname(p.file), canEdit: true, name: p.name, first: after, did: [], sealed: false, guard: p.guard, plain: false });
    if (j.bytes) j.bytes = p.bytes;
    touch(j, '저장했어'); return { ok: true, file: p.file, name: p.name, locked };
  }
  const state = () => { const j = jobs.get(front); return j ? { on: true, id: j.id, name: j.name, kind: j.kind, step: j.step, running: j.running === true, dirty: j.dirty, saved: Boolean(j.saved), old: old(j), sealed: j.sealed === true } : { on: false }; };
  return {
    start, add, open, change, plan, keep, state,
    job: jobOf, outline: (session) => blocksOf(need(session), { whole: true }), // AI가 읽는 것은 끝까지(쪽을 나눠 본다)
    view: () => { const j = jobs.get(front); if (!j) return { on: false }; let blocks = []; try { blocks = blocksOf(j); } catch { blocks = [{ type: 'p', text: '미리 보기를 그리지 못했어. 저장한 문서로 확인해 줘.' }]; } return { ...state(), did: j.did.slice(-30), blocks }; },
    // 답이 끝나면 줄의 "하는 중"을 거둔다
    settle(session) { const j = jobOf(session); if (j?.running) { j.running = false; onChange(); } },
    busy(session) { const j = jobOf(session); if (j) { j.running = true; } },
    // 다음 말에서 "결론만 다시 써 줘"라고 해도 이어 가게, 쓰던 문서가 있다고 알려 준다
    brief(session) { const j = jobOf(session); return j ? `# 쓰고 있는 문서\n"${j.name}" 문서가 뒤에 열려 있다(${j.dirty ? '아직 저장 안 함' : j.saved ? '저장함' : '고친 것 없음'}). 이 문서를 더 고치거나 이어 쓰는 말이면 doc_write로 하고 doc_save로 저장한다. 지금 내용은 doc_write의 page=1로 본다.` : ''; },
    front: () => front, // 화면의 단추가 가리키는 대화
    unsaved: () => [...jobs.values()].some((j) => j.dirty), // 저장하지 않은 것이 있으면 새 버전으로 갈아타지 않고 기다린다
    savedFile: () => jobs.get(front)?.saved || '',
    close(session = front) { jobs.delete(session); if (front === session) front = [...jobs.keys()].at(-1) || ''; onChange(); return { ok: true }; },
    clear() { jobs.clear(); mine.clear(); front = ''; onChange(); }
  };
}
module.exports = { createPaperDesk, EDITS, TEXTS, oops };
