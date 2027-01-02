'use strict';
/* 기억해 둔 로그인. 아이디와 비밀번호를 이 PC의 Windows 계정으로 잠가(DPAPI) 파일 하나에 둔다. 다른 PC나 다른 Windows 계정으로 옮기면 풀리지 않는다.
   사용자가 PIN을 걸면 아이디와 비밀번호는 한 겹 더 잠긴다(pin.js). 꺼내는 길은 open() 하나뿐이고, 적어도 된다고 사용자가 정한 주소(at)와 똑같은 곳일 때만 내준다. 목록, 백업, 기록, AI에게 가는 글에는 비밀번호가 없다. 설명은 docs/LOGIN.md */
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const pins = require('./pin');

const KINDS = { company: '사내 계정', portal: '사내 포털', site: '' }; // company와 portal은 하나씩, site는 여럿
const MOST = 60;
const MISSES = { free: 5, ms: 60000, most: 15 * 60000 }; // 다섯 번까지는 바로, 그 뒤로는 틀릴 때마다 두 배씩 기다린다
const oops = (text) => Object.assign(new Error(text), { friendly: true });
const originOf = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; } };
const half = (user) => { const t = String(user || ''); return t.length <= 2 ? '••' : `${t.slice(0, 2)}${'•'.repeat(Math.min(6, t.length - 2))}`; };

function createLoginStore({ file, safe, now = () => new Date() }) {
  const ready = () => safe.isEncryptionAvailable() && safe.getSelectedStorageBackend?.() !== 'basic_text';
  let rec = null; let key = null; let misses = 0; let until = 0; // rec: 파일에 적힌 PIN의 자물쇠, key: PIN을 맞힌 뒤 앱을 끌 때까지만 메모리에 두는 열쇠
  function read() {
    let raw; try { raw = fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') { rec = null; key = null; return []; } throw e; }
    if (!ready()) return []; // 잠금을 지금 쓸 수 없을 뿐이다. 파일은 그대로 둔다
    try { const v = JSON.parse(safe.decryptString(raw)); rec = v?.pin?.box && Array.isArray(v.list) ? v.pin : null; if (!rec) key = null; return rec ? v.list : Array.isArray(v) ? v : []; } catch { // Windows 계정이 바뀌었거나 파일이 깨졌다. 풀 수 없는 것은 쓸모도 없으므로 지우고 새로 시작한다
      fs.rmSync(file, { force: true }); rec = null; key = null; return [];
    }
  }
  function write(list) {
    if (!list.length && !rec) { fs.rmSync(file, { force: true }); return; }
    if (!ready()) throw Object.assign(new Error('이 PC에서는 잠가서 보관할 수 없어서 기억하지 않았어.'), { friendly: true }); // 잠그지 못하면 적지 않는다
    const tmp = `${file}.tmp`;
    try { fs.writeFileSync(tmp, safe.encryptString(JSON.stringify(rec ? { pin: rec, list } : list)), { mode: 0o600 }); fs.renameSync(tmp, file); } finally { fs.rmSync(tmp, { force: true }); }
  }
  const hide = (text) => (rec ? pins.wrap(rec, text) : text); const plain = (v) => (typeof v === 'string' ? v : pins.unwrap(key, v));
  const show = (e) => ({ id: e.id, kind: e.kind, name: e.name, user: e.half || half(e.user), at: [...e.at], savedAt: e.savedAt, usedAt: e.usedAt || '', wrong: e.wrong === true });
  function change(id, fn) { const list = read(); const e = list.find((x) => x.id === id); if (!e) return null; fn(e); write(list); return show(e); }

  /* PIN을 걸고, 풀고, 끈다. 걸거나 끌 때는 기억해 둔 것을 모두 새로 잠근다 */
  async function unlock(word) {
    read(); if (!rec) return; const t = now().getTime(); const mine = rec;
    if (t < until) throw oops(`여러 번 틀려서 잠깐 쉬어야 해. ${Math.ceil((until - t) / 1000)}초 뒤에 다시 적어 줘.`);
    const got = await pins.unlock(mine, word); read(); if (rec?.box !== mine.box) throw oops('그사이 바뀌었어. 다시 해 줘.');
    if (!got) { misses += 1; if (misses >= MISSES.free) until = now().getTime() + Math.min(MISSES.most, MISSES.ms * 2 ** (misses - MISSES.free)); throw oops('PIN이 맞지 않아. 다시 적어 줘.'); }
    key = got; misses = 0; until = 0;
  }
  function relock(next, nextKey) { const open = read().map((e) => ({ e, user: plain(e.user), password: plain(e.password) })); const was = [rec, key]; rec = next; key = nextKey; try { write(open.map(({ e, user, password }) => { const { half: _was, ...rest } = e; return { ...rest, user: hide(user), password: hide(password), ...(rec ? { half: half(user) } : {}) }; })); } catch (e) { [rec, key] = was; throw e; } }
  const pin = {
    on() { read(); return Boolean(rec); }, locked() { read(); return Boolean(rec) && !key; }, lock() { key = null; }, unlock,
    async set(word, old = '') { const bad = pins.weak(word); if (bad) throw oops(bad); if (!ready()) throw oops('이 PC에서는 잠가서 보관할 수가 없어.'); if (pin.on()) await unlock(old); const made = await pins.make(word); if (pin.locked()) throw oops('그사이 바뀌었어. 다시 해 줘.'); relock(made.rec, made.key); },
    async off(old) { await unlock(old); relock(null, null); }
  };

  return {
    ready, originOf,
    list: () => read().map(show),
    at: (origin) => { const e = read().find((x) => x.at.includes(origin)); return e ? show(e) : null; },
    // 로그인 칸에 적기 바로 앞에서만 부른다. 정해 둔 주소가 아니면 아무것도 내주지 않는다
    open(id, origin) { const e = read().find((x) => x.id === id); if (!e || !origin || !e.at.includes(origin) || (rec && !key)) return null; try { return { user: plain(e.user), password: plain(e.password) }; } catch { return null; } },
    pin,
    /* 새로 적거나 고친다. 사내 계정과 포털은 하나뿐이라 있던 것을 고친다. 한 주소는 한 로그인에만 묶인다 */
    save({ id = '', kind = 'site', name = '', user, password, origin = '' }) {
      const list = read(); const seen = (v, e) => (rec ? { half: v ? half(v) : e.half || half(e.user) } : {}); const type = Object.hasOwn(KINDS, kind) ? kind : 'site'; const at = originOf(origin);
      const was = list.find((x) => x.id === id); const who = user || was?.user; // 비밀번호만 바꿀 때는 아이디를 다시 적지 않아도 된다
      if (!who || !password) throw Object.assign(new Error('아이디와 비밀번호를 모두 적어 줘.'), { friendly: true });
      if (type === 'site' && !at && !id) throw Object.assign(new Error('어느 사이트의 로그인인지 주소를 적어 줘.'), { friendly: true });
      const given = was; let e = type !== 'site' ? list.find((x) => x.kind === type) || given : given || list.find((x) => x.kind === 'site' && x.at.includes(at));
      if (given && e !== given) { e.at.push(...given.at); list.splice(list.indexOf(given), 1); } // 사이트로 적어 둔 것이 알고 보니 사내 계정이었다
      if (!e) { if (list.length >= MOST) throw Object.assign(new Error(`${MOST}개까지만 기억할 수 있어. 안 쓰는 것을 지워 줘.`), { friendly: true }); e = { id: randomUUID().slice(0, 8), at: [] }; list.push(e); }
      const inside = user ? hide(user) : was.user; const shown = seen(user, was);
      for (const x of list) if (x !== e && at) x.at = x.at.filter((o) => o !== at);
      Object.assign(e, { kind: type, name: String(KINDS[type] || name || e.name || (at && new URL(at).host)).slice(0, 40), user: inside, ...shown, password: hide(password), at: [...new Set([...e.at, at].filter(Boolean))].slice(0, 30), savedAt: now().toISOString(), wrong: false });
      write(list.filter((x) => x === e || x.kind !== 'site' || x.at.length)); // 주소를 모두 내준 사이트는 쓸 곳이 없다
      return show(e);
    },
    // 기억해 둔 로그인을 이 주소에서도 쓴다. 사용자가 그러라고 누른 때만
    join(id, origin) { const at = originOf(origin); if (!at) return null; const list = read(); const e = list.find((x) => x.id === id); if (!e) return null; for (const x of list) x.at = x.at.filter((o) => o !== at); e.at.push(at); write(list.filter((x) => x === e || x.kind !== 'site' || x.at.length)); return show(e); },
    leave: (id, origin) => change(id, (e) => { e.at = e.at.filter((o) => o !== origin); }),
    wrong: (id) => change(id, (e) => { e.wrong = true; }), // 다시 적어 줄 때까지 저절로 쓰지 않는다. 여러 번 틀리면 회사 계정이 잠긴다
    used: (id) => change(id, (e) => { e.usedAt = now().toISOString(); e.wrong = false; }),
    remove(id) { const list = read(); const left = list.filter((x) => x.id !== id); write(left); return left.length < list.length; },
    clear() { rec = null; key = null; misses = 0; until = 0; for (const f of [file, `${file}.tmp`]) fs.rmSync(f, { force: true }); }
  };
}
module.exports = { createLoginStore, KINDS, originOf };
