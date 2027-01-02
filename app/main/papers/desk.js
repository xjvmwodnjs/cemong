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
   find(말): 있는 문서의 자리 { file, given } 또는 { error }. given은 사람이 직접 놓은 파일. 허락된 곳인지는 그쪽(setup.js)이 안다
   placeFor({ where, near }): 새 문서를 둘 폴더. writable(폴더, given): 지금 거기에 적어도 되는지. 연 뒤에 권한이 바뀔 수 있어 저장하기 바로 앞에도 본다
   openSealed: 보안 문서를 사내 OpenCode로 여는 길(ingest/sealed.js). tainted: 이번에 맡은 폴더에서 보안 문서를 읽었는지 */
function createPaperDesk({ engine, find, placeFor, writable = async () => ({ ok: true }), openSealed = null, hasSeal = () => false, tainted = () => false, undo, onChange = () => {}, now = Date.now }) {
  const jobs = new Map(); // 대화 → 쓰는 문서
  const mine = new Set(); // 이번에 CE몽이 만든 파일. 이어 고칠 때는 사본을 또 만들지 않는다
  let front = '';         // 화면에 보일 대화
  const jobOf = (session) => jobs.get(session) || null;
  const need = (session) => jobOf(session) || (() => { throw oops('쓰고 있는 문서가 없다. doc_start로 먼저 시작할 것.'); })();
  const touch = (j, step) => { j.at = now(); j.step = step; j.left = false; front = j.session; onChange(); return j; };
  const old = (j) => j.origin === 'open'; // 있던 문서를 연 것인가. 새로 쓴 문서는 저장한 뒤에도 마크다운을 이어 쓴다

  const asText = (j) => !(j.bytes && EDITS.has(j.kind)); // 글을 그대로 들고 있는 문서(새로 쓰는 것, md·txt·csv·html)

  // 저장하지 않은 문서를 말없이 버리지 않는다. 쓰던 새 문서를 같은 이름으로 처음부터 다시 쓰는 것은 된다
  function room(session, drop, again = '') {
    const was = jobOf(session); if (!was?.dirty || (again && !old(was) && was.name === again && !was.left)) return '';
    if (drop !== true) throw oops(`저장하지 않은 "${was.name}" 문서가 있다. 먼저 doc_save로 저장하거나, 사용자가 버려도 된다고 했으면 drop을 true로 해서 다시 부를 것.`);
    return was.name;
  }
  function start({ session, name, text = '', drop = false }) {
    const clean = nameOf(name); const kind = extOf(clean);
    if (!clean) throw oops('문서 이름이 필요하다.');
    if (!engine.KINDS.includes(kind)) throw oops(`만들 수 있는 것은 ${engine.KINDS.join(', ')}이다. 이름 끝에 적을 것. 한글 문서가 필요하면 docx로 만들고 한글에서 열 수 있다고 말할 것.`);
    const lost = room(session, drop, clean);
    const j = { id: randomUUID(), session, origin: 'new', name: clean, kind, text: '', did: [], dirty: false, source: null, where: '', saved: '' };
    jobs.set(session, j); if (text) add(session, text); else touch(j, '시작했어');
    return { job: j, lost };
  }
  function add(session, text) {
    const j = need(session); if (old(j)) throw oops('있던 문서를 고치는 중이다. changes로 고칠 곳을 적을 것.');
    if (j.text.length + text.length > MOST_TEXT) throw oops('문서가 너무 길다. 나누어 만들 것.');
    j.text += `${j.text && !j.text.endsWith('\n') ? '\n' : ''}${text}`; j.dirty = true; j.saved = ''; j.mixed ||= tainted();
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

  async function open({ session, from, signal, drop = false }) {
    const lost = room(session, drop); const at = await find(from); if (!at.file) throw oops(at.error || '그 문서를 못 찾았다. 이름을 다시 물어볼 것.');
    const kind = extOf(at.file); const name = path.basename(at.file);
    if (!EDITS.has(kind) && !TEXTS.has(kind)) throw oops(['doc', 'xls', 'ppt', 'hwp'].includes(kind) ? '옛 형식(doc, xls, ppt, hwp)은 바로 못 고친다. 새 형식(docx, xlsx, pptx, hwpx)으로 저장해 달라고 할 것.' : '이 형식은 고칠 수 없다. 읽기만 하려면 folder_read나 files_read를 쓸 것.');
    if (fs.statSync(at.file).size > MOST) throw oops('문서가 60MB를 넘어 열 수 없다.');
    let bytes = null; let sealed = false; let shut = false; let plain = false;
    try { bytes = fs.readFileSync(at.file); } catch { shut = true; }
    const first = shut ? null : bytes; // 이때 읽은 것에서 고치기 시작한다. 저장할 때 디스크가 이것과 다르면 남이 바꾼 것이다
    // 회사 문서 보안이 걸린 문서. 보안을 풀지 않는다. 열 권한이 있는 사내 OpenCode에게 읽어 달라고 한다
    if (shut || (EDITS.has(kind) ? bytes.readUInt16BE(0) !== 0x504b : hasSeal(bytes))) {
      const got = openSealed ? await openSealed(at.file, { signal }) : { ok: false, error: '문서가 깨졌거나 보안이 걸려 있어 열 수 없다.' };
      if (!got.ok) throw oops(got.error); bytes = Buffer.from(got.bytes); sealed = true; plain = got.plain === true;
    }
    if (plain && EDITS.has(kind)) { // 글만 뽑아 주는 길로 열었다. 모양을 모르니 같은 이름의 새 문서로 이어 쓴다
      const fresh = engine.KINDS.includes(kind) ? name : `${name.slice(0, -kind.length - 1)}.docx`;
      jobs.set(session, { id: randomUUID(), session, origin: 'new', name: fresh, kind: extOf(fresh), text: bytes.toString('utf8').slice(0, MOST_TEXT), did: [], dirty: true, source: null, where: '', saved: '', sealed, plain, lost });
      return touch(jobOf(session), '글을 가져왔어');
    }
    const j = { id: randomUUID(), session, origin: 'open', name, kind, text: '', bytes, first, did: [], dirty: false, source: at.file, given: at.given === true, sealed, where: path.dirname(at.file), saved: '', lost };
    if (TEXTS.has(kind)) { const t = new TextDecoder('utf-8', { fatal: true }); try { j.text = t.decode(bytes); } catch { throw oops('글자 모양이 오래된 글 파일이라 여기서는 못 고친다. folder_edit을 쓸 것.'); }
      j.bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf; j.crlf = /\r\n/.test(j.text) && !/(?:^|[^\r])\n/.test(j.text); if (j.crlf) j.text = j.text.replaceAll('\r\n', '\n'); }
    jobs.set(session, j); return touch(j, '문서를 열었어');
  }

  function change(session, changes) {
    const j = need(session); if (!Array.isArray(changes) || !changes.length || changes.length > 60) throw oops('고칠 곳을 1~60개 적을 것.');
    const r = j.bytes && EDITS.has(j.kind) ? engine.edit(j.bytes, j.kind, changes) : reword(j, changes);
    if (r.error) throw oops(r.error);
    if (r.bytes) j.bytes = r.bytes;
    if (r.did.length) { j.dirty = true; j.saved = ''; j.mixed ||= tainted(); j.did.push(...r.did); }
    touch(j, r.did.at(-1) || '고칠 곳을 찾는 중'); return r;
  }

  // 새로 만든 문서에는 만든 시각이 들어간다. 다시 만들면 바이트가 달라지므로, 글이 그대로면 한 번 만든 것을 쓴다(카드에 보인 것 = 저장하는 것)
  function made(j) {
    const key = `${j.name}\n${j.text}`;
    if (j.made?.key !== key) j.made = { key, bytes: engine.make(j.kind, j.text, { title: j.name.slice(0, -j.kind.length - 1) }) };
    return j.made.bytes;
  }
  const bytesOf = (j) => (!asText(j) ? j.bytes : j.bytes ? Buffer.from(`${j.bom ? '\ufeff' : ''}${j.crlf ? j.text.replaceAll('\n', '\r\n') : j.text}`, 'utf8') : made(j));
  const blocksOf = (j, how) => (j.bytes ? engine.look(asText(j) ? Buffer.from(j.text, 'utf8') : j.bytes, j.kind, how) : engine.blocksOf(j.text, j.kind, how));

  /* 저장할 자리와 바이트를 정한다. 카드에 보인 것 그대로 저장한다.
     있던 문서는 원래 것을 두고 옆에 "(고친 것)"으로 만든다. 사용자가 원래 문서를 고쳐 달라고 했을 때만 덮어쓴다 */
  async function plan(session, { name, where, overwrite = false } = {}) {
    const j = need(session); if (!j.text.trim() && !j.bytes) throw oops('아직 적은 것이 없다.');
    if (!j.dirty && !name && !where) throw oops(j.saved ? '이미 저장했다. 바뀐 것이 없다.' : '아직 고친 것이 없다.');
    let as = name ? nameOf(name) : ''; if (as && extOf(as) !== j.kind) as += `.${j.kind}`;
    const own = mine.has(j.source); const may = j.source ? await writable(j.where, j.given) : { ok: false };
    let same = Boolean(j.source && j.first && !as && !where && (overwrite || own) && fs.existsSync(j.source));
    if (same && !may.ok) { if (!own) throw oops(`${may.why || ''} 원래 문서는 바꿀 수 없으니 overwrite를 빼고 새로 저장할 것.`.trim()); same = false; } // 이어 고치던 내 파일인데 그사이 권한을 거뒀으면 다른 곳에 새로 둔다
    let file; let was = null;
    if (same) {
      if (j.sealed && !openSealed?.canProtect?.()) throw oops('보안 문서를 덮어쓰면 원래 문서의 보안이 사라진다. 원래 문서는 두고 옆에 새로 저장할 것(overwrite를 빼고 다시).');
      file = j.source; was = j.first;
    } else {
      const to = await placeFor({ where, near: old(j) && may.ok ? j.where : '' }); if (!to.dir) throw oops(to.error);
      const stem = j.name.slice(0, -j.kind.length - 1);
      file = spare(to.dir, as || (old(j) ? `${stem} (고친 것).${j.kind}` : j.name));
    }
    const bytes = bytesOf(j); const guard = (j.sealed === true || j.guard === true || (j.mixed === true && !was)) && openSealed?.canProtect?.() === true;
    // 보안 없이 한 번 저장한 내용이라도, 다른 곳에 또 저장하면 보안 없는 파일이 하나 더 생긴다. 그때도 묻는다
    return { id: j.id, session, file, bytes, was, hash: sha(bytes), sealed: j.sealed === true || j.mixed === true || (j.wasSealed === true && !same && !guard), mixed: j.sealed !== true && j.mixed === true, guard, given: j.given === true && path.dirname(file) === j.where, did: [...j.did], name: path.basename(file), kind: j.kind };
  }
  // guard: 회사 방식으로 보안을 다시 걸 수 있는 문서. 원래 문서를 덮어쓴 것인데 다시 걸지 못했으면 원래대로 돌려놓는다
  async function keep(p) {
    const may = await writable(path.dirname(p.file), p.given); if (!may.ok) return { ok: false, error: `그 폴더에 저장할 수 없어서 멈췄어. ${may.why || ''}`.trim() };
    const j = jobOf(p.session); if (!j || j.id !== p.id || sha(bytesOf(j)) !== p.hash) return { ok: false, error: '카드를 보는 사이에 문서가 바뀌어서 멈췄어. 다시 저장할 것.' };
    const r = write(p); if (!r.ok) return r;
    let after = p.bytes; let locked = false;
    if (p.guard) { locked = await openSealed.protect(p.file); try { after = fs.readFileSync(p.file); } catch { /* 이제 회사 프로그램만 열 수 있다 */ after = null; }
      if (!locked && p.was) { stepOf({ ...p, bytes: after || p.bytes })?.back(); return { ok: false, error: '저장은 됐는데 보안을 다시 걸지 못해서, 원래 문서로 돌려놨어. 옆에 새로 저장할까?' }; } }
    if (after) undo?.add(stepOf({ ...p, bytes: after })); mine.add(p.file);
    Object.assign(j, { dirty: false, saved: p.file, source: p.file, where: path.dirname(p.file), given: p.given, name: p.name, first: after, did: [], sealed: false, mixed: false, wasSealed: j.wasSealed || p.sealed, guard: p.guard, plain: false });
    if (j.bytes) j.bytes = p.bytes;
    touch(j, '저장했어'); return { ok: true, file: p.file, name: p.name, locked };
  }
  const state = () => { const j = jobs.get(front); return j ? { on: true, id: j.id, name: j.name, kind: j.kind, step: j.step, running: j.running === true, dirty: j.dirty, saved: Boolean(j.saved), old: old(j), sealed: j.sealed === true || j.mixed === true } : { on: false }; };
  return {
    start, add, open, change, plan, keep, state,
    job: jobOf, outline: (session) => { const j = need(session); return asText(j) ? j.text : blocksOf(j, { whole: true }); }, // AI가 읽는 것은 끝까지(쪽을 나눠 본다). 글 문서는 적힌 그대로 주어야 고칠 곳이 맞는다
    view: () => { const j = jobs.get(front); if (!j) return { on: false }; let blocks = []; try { blocks = blocksOf(j); } catch { blocks = [{ type: 'p', text: '미리 보기를 그리지 못했어. 저장한 문서로 확인해 줘.' }]; } return { ...state(), did: j.did.slice(-30), blocks }; },
    // 답이 끝나면 줄의 "하는 중"을 거둔다
    settle(session) { const j = jobOf(session); if (j?.running) { j.running = false; onChange(); } },
    busy(session) { const j = jobOf(session); if (j) { j.running = true; } },
    // 다음 말에서 "결론만 다시 써 줘"라고 해도 이어 가게, 쓰던 문서가 있다고 알려 준다
    brief(session) { const j = jobOf(session); if (j?.left) return `# 저장하지 않은 문서\n앞 대화에서 쓰던 "${j.name}" 문서가 저장되지 않은 채 남아 있다. 사용자가 이 문서를 말하면 doc_write로 이어 쓴다. 다른 문서를 시작하려면 먼저 저장할지 버릴지 사용자에게 묻는다.`; return j ? `# 쓰고 있는 문서\n"${j.name}" 문서가 뒤에 열려 있다(${j.dirty ? '아직 저장 안 함' : j.saved ? '저장함' : '고친 것 없음'}). 이 문서를 더 고치거나 이어 쓰는 말이면 doc_write로 하고 doc_save로 저장한다. 지금 내용은 doc_write의 page=1로 본다.` : ''; },
    front: () => front, // 화면의 단추가 가리키는 대화
    unsaved: () => [...jobs.values()].some((j) => j.dirty), // 저장하지 않은 것이 있으면 새 버전으로 갈아타지 않고 기다린다
    savedFile: () => jobs.get(front)?.saved || '',
    // 새 대화를 시작했다. 저장했거나 고친 것이 없는 문서는 닫고, 저장하지 않은 것은 줄에 남겨 둔다
    leave(session) { const j = jobOf(session); if (j?.dirty) { j.left = true; j.running = false; onChange(); } else if (j) this.close(session); },
    close(session = front) { jobs.delete(session); if (front === session) front = [...jobs.keys()].at(-1) || ''; onChange(); return { ok: true }; },
    clear() { jobs.clear(); mine.clear(); front = ''; onChange(); }
  };
}
module.exports = { createPaperDesk, EDITS, TEXTS, oops };
