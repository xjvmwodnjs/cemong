'use strict';
// 문서 일(desk.js)을 앱의 부품에 잇는다. main.js는 createPapers 하나만 부른다.
const fs = require('node:fs');
const path = require('node:path');
const engine = require('./index');
const { hasSeal } = require('../ingest/text');
const { contains, READ_ONLY } = require('../folder/reach');
const { isSecret } = require('../folder/place');
const { createPaperDesk } = require('./desk');
// "쓰던 문서 보여 줘", "방금 만든 보고서 열어 줘". 쓰는 문서가 있을 때만 알아듣고, 없으면 AI가 듣는다
const THING = '(?:문서|보고서|발표\\s*자료|파일|엑셀|워드|피피티|ppt)(?:을|를|은|는)?';
const SHOW = new RegExp(`^(?:(?:지금|네가|너)\\s*)?(?:(?:쓰던|쓰는|쓰고\\s*있는|만들던|만드는|만들고\\s*있는|고치던|고치는)\\s*)?${THING}\\s*(?:어디까지\\s*(?:썼어|했어|됐어)|(?:좀\\s*)?(?:보여\\s*(?:줘|주세요)|볼래|보자)|미리\\s*보기)(?:요)?$`, 'i');
const SAVE = new RegExp(`^(?:(?:이거|그거|이제|지금)\\s*)?(?:(?:쓰던|쓴|만들던|만든|고치던|고친)\\s*)?(?:${THING}\\s*)?(?:이대로|그대로|이제)?\\s*저장\\s*(?:해\\s*)?(?:줘|주세요|둬|하자|해)(?:요)?$`, 'i');
const SEALED = '회사 문서 보안이 걸린 문서에서 온 내용이야. 여기서 저장하면 보안이 없는 파일이 돼. 그래도 되는 내용일 때만 저장해 줘.';
const LAUNCH = new RegExp(`^(?:방금\\s*)?(?:저장한|저장해\\s*준|만든|만들어\\s*준|고친|고쳐\\s*준)\\s*${THING}\\s*(?:좀\\s*)?열어\\s*(?:줘|주세요|봐)$`, 'i');
const RECENT = 30; // 이번에 대화창에 놓은 파일. 이름으로 다시 찾으려고 메모리에만 둔다. 자료에는 자리를 남기지 않는다

function createPapers({ folder, reach, documents, openSealed, undo, windows, shell, make = engine }) {
  const recent = new Map(); // 소문자 이름 → 전체 경로
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return ''; } };
  const there = (p) => { try { return Boolean(fs.lstatSync(p, { throwIfNoEntry: false })); } catch { return true; } };
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const home = () => path.join(documents(), 'CE몽');

  // 아직 없는 폴더는 있는 데까지 진짜 자리로 푼다. 이어진 폴더로 다른 곳에 닿으면 그 진짜 자리의 허락을 본다
  function settle(dir) {
    const rest = [];
    for (let at = path.resolve(dir); ; at = path.dirname(at)) {
      const found = real(at); if (found) return path.join(found, ...rest);
      if (at === path.dirname(at) || there(at)) return ''; // 가리키는 곳이 없는 바로 가기
      rest.unshift(path.basename(at));
    }
  }
  const atHome = (at) => { const mine = settle(home()); return Boolean(at && mine) && contains(mine, at); };
  // 이 폴더에서 해도 되는 일. 맡은 폴더 안이면 그 폴더의 약속(이 폴더만인지, 읽기만인지)을, 아니면 허락된 폴더의 약속을 본다
  async function rights(dir) {
    const at = settle(dir); if (!at) return { ok: false, edit: false, why: '그 폴더를 열 수 없어.' };
    const root = folder.root(); let why = '';
    if (root && contains(root, at)) {
      const p = await folder.access(at, { missing: true }); why = p.why;
      if (p.ok) return { ok: true, edit: (await folder.access(at, { edit: true, missing: true })).ok };
    }
    const p = await reach.may(at, { missing: true }); return p.ok ? p : { ...p, why: why || p.why };
  }
  // 지금 여기에 적어도 되는가. given: 사람이 대화창에 직접 놓은 파일의 자리
  async function writable(dir, given = false) {
    if (atHome(settle(dir))) return { ok: true };
    const p = await rights(dir); return p.ok ? { ok: p.edit !== false, why: READ_ONLY } : { ok: given === true, why: p.why };
  }

  // 사용자가 말한 문서. 방금 놓은 파일 → 맡은 폴더 → 허락된 폴더 차례로 본다
  async function find(said) {
    const word = String(said || '').trim().replace(/^["']|["']$/g, '');
    const low = path.basename(word).toLowerCase(); const dropped = recent.get(low) || [...recent].find(([n]) => n.startsWith(`${low}.`))?.[1];
    if (dropped && isFile(dropped) && (!path.isAbsolute(word) || real(word) === real(dropped))) return { file: real(dropped), given: true }; // 사람이 직접 놓은 것이다. 읽기만 하기로 한 폴더면 사본만 만든다(writable)
    const hidden = (file) => (isSecret(path.basename(file)) ? { error: '비밀번호나 열쇠를 적어 두는 이름의 파일이라 열지 않는다.' } : null);
    if (path.isAbsolute(word)) {
      const file = real(word); if (!file || !isFile(file)) return { error: '그 자리에 문서가 없다. 이름을 다시 확인할 것.' };
      if (atHome(file) || (await rights(path.dirname(file))).ok) return hidden(file) || { file };
      return { error: '허락받지 않은 폴더의 문서라 열 수 없다. 사용자에게 그 파일을 대화창에 끌어다 놓거나, 설정의 "내 PC 폴더"에서 그 폴더를 더해 달라고 할 것.' };
    }
    if (folder.root()) { const at = path.resolve(folder.root(), word); const file = real(at); if (file && contains(folder.root(), file) && isFile(file)) { const ok = await rights(path.dirname(file)); return ok.ok ? hidden(file) || { file } : { error: ok.why }; } }
    const mine = path.join(home(), path.basename(word)); if (isFile(mine)) return { file: real(mine) };
    const many = new Set();
    for (const dir of reach.roots()) { const file = real(path.join(dir, word)); if (file && isFile(file) && (await rights(path.dirname(file))).ok) many.add(file); }
    if (many.size === 1) { const [file] = many; return hidden(file) || { file }; }
    if (many.size) return { error: `여러 개가 있다: ${[...many].slice(0, 6).join(', ')}. 어느 것인지 사용자에게 물을 것.` };
    return { error: '그 문서를 못 찾았다. 사용자에게 파일을 대화창에 끌어다 놓아 달라고 할 것.' };
  }
  // 새 문서를 둘 폴더
  async function placeFor({ where, near }) {
    if (where) {
      const at = folder.root() && !path.isAbsolute(where) ? path.resolve(folder.root(), where) : ''; const inner = at && contains(folder.root(), at) ? await rights(at) : { ok: false };
      if (inner.ok && fs.existsSync(at)) return inner.edit ? { dir: at } : { error: `${READ_ONLY} where를 빼면 다른 곳에 둔다.` };
      const seen = await reach.find(where); const dirs = []; for (const dir of seen) { const ok = await rights(dir); if (ok.ok) dirs.push({ dir, edit: ok.edit !== false }); }
      if (dirs.length > 1) return { error: `그 이름의 폴더가 여러 개다: ${dirs.slice(0, 6).map((d) => d.dir).join(', ')}. 어느 것인지 사용자에게 물을 것.` };
      if (dirs.length) return dirs[0].edit ? { dir: dirs[0].dir } : { error: '고치지 않기로 한 폴더라 거기에는 저장할 수 없다. where를 빼면 내 문서의 CE몽 폴더에 둔다.' };
      if (!seen.length && inner.ok && inner.edit) return { dir: at }; // 맡은 폴더 안에 새 폴더를 만든다. "바탕화면"처럼 다른 데 있는 이름이면 만들지 않고 허락을 구한다
      return { error: '그 폴더를 못 찾았거나 허락받지 않은 곳이다. where를 빼면 내 문서의 CE몽 폴더에 둔다. 사용자가 꼭 그 폴더를 원하면 folder_open으로 고르게 할 것.' };
    }
    return { dir: near || (folder.root() && (await writable(folder.root())).ok ? folder.root() : home()) };
  }
  const desk = createPaperDesk({ engine: make, find, placeFor, writable, openSealed, hasSeal, tainted: () => folder.sealed?.() === true, undo, onChange: () => windows.send('papers:state', desk.state()) });
  const opened = () => desk.savedFile();
  const kit = { kinds: ['paperShow', 'paperLaunch', 'paperSave'],
    match: (clean) => (!desk.state().on ? null : SHOW.test(clean) ? { kind: 'paperShow' } : desk.state().dirty && SAVE.test(clean) ? { kind: 'paperSave' } : desk.state().saved && LAUNCH.test(clean) ? { kind: 'paperLaunch' } : null),
    async run(intent, { say }) {
      const { name } = desk.state();
      if (intent.kind === 'paperSave') {
        const r = await api.save();
        if (r.sealed) return { content: say(`${SEALED} 저장하려면 대화창 위 줄의 "저장"을 눌러 줘.`, `${SEALED.replace('내용이야.', '내용이에요.').replace('파일이 돼.', '파일이 돼요.').replace('저장해 줘.', '저장해 주세요.')} 저장하시려면 대화창 위 줄의 "저장"을 눌러 주세요.`) };
        return r.ok ? { ok: true, content: say(`저장했어. 여기 있어: ${r.file}`, `저장했어요. 여기 있어요: ${r.file}`) } : { content: say(r.error, r.error.replace(/어\./g, '어요.')) };
      }
      const r = intent.kind === 'paperShow' ? api.show() : await api.launch();
      if (!r.ok) return { content: say(r.error, r.error.replace(/어\.$/, '어요.')) };
      return { ok: true, content: intent.kind === 'paperShow' ? say(`"${name}"의 지금 모습을 띄웠어.`, `"${name}"의 지금 모습을 띄웠어요.`) : say(`"${name}"을(를) 열었어.`, `"${name}"을(를) 열었어요.`) };
    } };
  const api = Object.assign(desk, {
    kit,
    dropped(file) { const name = path.basename(String(file)).toLowerCase(); recent.delete(name); recent.set(name, String(file)); if (recent.size > RECENT) recent.delete(recent.keys().next().value); },
    // 사람이 직접 누르거나 말한 저장. 카드 대신 그 말이 허락이다. 보안 문서였으면 한 번 더 묻는다
    async save(sure = false) {
      const s = desk.state();
      if (!s.on) return { ok: false, error: '쓰고 있는 문서가 없어.' };
      if (s.running) return { ok: false, error: '아직 쓰는 중이야. 다 쓰면 저장할 수 있어.' };
      const end = undo?.begin?.();
      try {
        const p = await desk.plan(desk.front()); if (p.sealed && !p.guard && sure !== true) return { ok: false, sealed: true, error: SEALED };
        return await desk.keep(p);
      } catch (e) { if (!e.friendly) console.error('[papers]', e.name); return { ok: false, error: '지금은 저장하지 못했어. 대화창에 "저장해 줘"라고 말해 줘.' }; } finally { end?.(); }
    },
    show: () => { if (!desk.state().on) return { ok: false, error: '쓰고 있는 문서가 없어.' }; windows.openPage('paper'); return { ok: true }; },
    async launch() { const file = opened(); if (!file) return { ok: false, error: '아직 저장하지 않은 문서야.' }; if (!isFile(file)) return { ok: false, error: '그 파일이 그 자리에 없어. 옮기거나 지웠을 수 있어.' }; const bad = await shell.openPath(file); return bad ? { ok: false, error: '열지 못했어. 이 파일을 여는 프로그램이 없을 수 있어.' } : { ok: true }; },
    reveal() { const file = opened(); if (!file || !isFile(file)) return { ok: false, error: '그 파일을 찾지 못했어.' }; shell.showItemInFolder(file); return { ok: true }; },
    wipe() { recent.clear(); desk.clear(); }
  });
  return api;
}
function registerPapersIpc(on, { papers }) {
  on('papers:state', () => ({ ok: true, item: papers.state() }));
  on('papers:view', () => ({ ok: true, item: papers.view() }));
  on('papers:show', () => papers.show());
  on('papers:save', (p) => papers.save(p?.sure === true));
  on('papers:launch', () => papers.launch());
  on('papers:reveal', () => papers.reveal());
  on('papers:close', () => papers.close());
}
module.exports = { createPapers, registerPapersIpc };
