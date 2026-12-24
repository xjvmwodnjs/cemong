'use strict';
// 누가 어느 파일에 쓸 수 있는지. 로그인 이름은 그대로 두지 않고 이 서버만 아는 열쇠로 섞은 값으로 둔다.
// 사람 번호(앱이 무작위로 만든 값)는 처음 쓴 로그인과 짝지어진다. 그 뒤로는 그 로그인과 관리자만 쓸 수 있다.
const fs = require('node:fs');
const path = require('node:path');
const { createHmac, createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { fault } = require('./store');

const MAX_IDS = 10; // 한 사람이 PC를 바꾸며 갖게 되는 번호의 수
const SEALED = 'sealed';
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sha = (v) => createHash('sha256').update(v).digest('hex');

function readJson(file, base) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return base(); throw e; }
  // 깨진 파일을 빈 것으로 보면 모두의 짝이 풀린다. 고칠 때까지 켜지 않는다.
  try { return JSON.parse(text); } catch { throw new Error(`${path.basename(file)}이 깨져 있어요. 백업에서 되돌린 뒤 다시 해요.`); }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 1)}\n`, { mode: 0o600 });
  for (let n = 0; ; n += 1) {
    try { fs.renameSync(temp, file); return; } catch (e) {
      if (n === 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(temp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (n + 1)); // 백신이 잠깐 잡고 있을 때
    }
  }
}

// 들어올 때 쓰는 키. 서버를 끄지 않고도 만들고 없앨 수 있게 파일을 따로 두고, 바뀌면 다시 읽는다. 섞은 값만 두어 파일이 새어도 쓸 수 없다.
function createTokens({ dir }) {
  const file = path.join(dir, 'tokens.json');
  let seen = '';
  let list = [];
  const load = () => {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    const mark = stat ? `${stat.mtimeMs}-${stat.size}` : 'none';
    if (mark !== seen) { list = readJson(file, () => []); seen = mark; }
    return list;
  };
  const save = (next) => { writeJson(file, next); seen = ''; };
  return {
    find(token) { const h = sha(token); return load().find((t) => same(t.hash, h))?.id || null; },
    add(label) { const token = `cml_${randomBytes(24).toString('base64url')}`; const id = randomBytes(4).toString('hex'); save([...load(), { id, label: String(label).slice(0, 40), hash: sha(token), at: new Date().toISOString().slice(0, 10) }]); return { id, token }; },
    drop(id) { const old = load(); const next = old.filter((t) => t.id !== id); if (next.length === old.length) return false; save(next); return true; },
    list: () => load().map(({ id, label, at }) => ({ id, label, at }))
  };
}

function createPeople({ dir, managers = [], store }) {
  const file = path.join(dir, 'people.json');
  let data = null;
  const save = () => writeJson(file, data);
  const load = () => { if (!data) { data = readJson(file, () => null); if (!data) { data = { schema: 1, key: randomBytes(32).toString('hex'), ids: {} }; save(); } } return data; };
  const mark = (login) => createHmac('sha256', load().key).update(String(login).trim().toLowerCase()).digest('hex').slice(0, 32);
  const ownerOf = (id) => (Object.hasOwn(load().ids, id) ? load().ids[id] : null);
  const idsOf = (who) => Object.keys(load().ids).filter((id) => load().ids[id] === who);
  const isListed = (who) => managers.some((m) => mark(m) === who);
  async function team() { // 앱이 적은 팀 설정의 관리자 번호. 예전 관리자의 번호로 한 일도 앱이 인정하므로 함께 지킨다
    let info = {};
    try { info = JSON.parse(await store.readInfo() || '{}') || {}; } catch { /* 깨진 설정은 관리자가 다시 저장해 고친다 */ }
    const list = (v) => (Array.isArray(v) ? v.map(String) : []);
    return { bosses: list(info.managers), kept: [...list(info.managers), ...list(info.former)] };
  }
  const isBoss = (who, bosses) => isListed(who) || idsOf(who).some((id) => bosses.includes(id));
  function pair(id, who) {
    const old = ownerOf(id);
    load().ids[id] = who;
    try { save(); } catch (e) { if (old) data.ids[id] = old; else delete data.ids[id]; throw e; }
  }

  return {
    mark, load, idsOf,
    // 이 사람이 이 번호의 파일에 써도 되는지. 처음 쓰는 번호면 짝짓는다.
    async mayWrite(who, id) {
      if (ownerOf(id) === who || isListed(who)) return; // 서버 설정에 적힌 관리자는 남의 파일을 되살리는 일을 하므로 짝짓지 않는다
      const { bosses, kept } = await team();
      const owner = ownerOf(id); // 위에서 기다리는 사이에 다른 사람이 먼저 짝지었을 수 있어 여기서 본다
      if (owner === who) return;
      const boss = isBoss(who, bosses);
      if (owner) { if (boss) return; throw fault(403, '다른 사람의 파일'); }
      if (boss) return;
      if (kept.includes(id)) throw fault(403, '팀 보관함 관리자의 번호. 서버 담당이 server.cmd pair로 짝지어 줘야 함');
      if (idsOf(who).length >= MAX_IDS) throw fault(403, '한 사람이 쓸 수 있는 번호가 다 참. 서버 담당이 server.cmd pair로 정리해 줘야 함');
      pair(id, who);
    },
    // 내용이 모두 비워진 번호는 짝을 푼다(저장소 시험이 남긴 것). 관리자의 번호는 풀면 남이 차지할 수 있어 그대로 둔다.
    async release(id) {
      if (!ownerOf(id) || await store.holds(id) || (await team()).kept.includes(id)) return;
      delete load().ids[id];
      save();
    },
    async mayManage(who, text) {
      if (isListed(who)) return;
      const { bosses } = await team();
      if (bosses.length ? !isBoss(who, bosses) : managers.length) throw fault(403, '팀 보관함 관리자만 바꿀 수 있음');
      if (bosses.length || idsOf(who).length) return;
      // 기록을 남기기 전에 팀 설정부터 저장한 첫 관리자. 그 자리에서 짝지어 다른 사람이 관리자 번호를 차지하지 못하게 한다.
      let next = [];
      try { next = JSON.parse(text || '{}')?.managers || []; } catch { /* 모양 검사는 앱이 한다 */ }
      if (Array.isArray(next) && next.length === 1 && ID.test(next[0]) && !ownerOf(next[0])) pair(next[0], who);
    },
    // 서버 담당이 쓰는 것
    pair(id, login) { if (!ID.test(id)) throw new Error('사람 번호가 올바르지 않아요.'); if (login) pair(id, mark(login)); else { delete load().ids[id]; save(); } },
    async seal() { // 옮겨 담은 뒤 끝내 아무도 짝짓지 않은 번호(떠난 사람)를 잠근다
      const left = new Set();
      for await (const f of store.all()) { const id = f.name.split('/')[0]; if (f.size && !ownerOf(id)) left.add(id); }
      for (const id of left) load().ids[id] = SEALED;
      if (left.size) save();
      return left.size;
    },
    count() { const all = Object.values(load().ids); const sealed = all.filter((w) => w === SEALED).length; return { paired: all.length - sealed, sealed }; }
  };
}
module.exports = { createPeople, createTokens };
