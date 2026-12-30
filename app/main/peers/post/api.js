'use strict';
// 과제 저장 서버를 우편함으로 쓴다. 약속은 post/index.js. 팀 보관함 연결(connections.json의 for: "ledger")의 도구 mail 하나로 모두 한다.
const NO_TOOL = '사내 저장소 연결에 우편함(mail)이 없어. 서버를 새 판으로 바꾸고 align.cmd apply를 다시 해 줘.';

function createApiPost({ call, where = '사내 저장소' }) {
  const textOf = (r) => (typeof r.text === 'string' && r.text ? r.text : null);
  const mail = async (what, more = {}) => {
    let r;
    try { r = await call('mail', { do: what, id: '', name: '', text: '', ...more }); } catch (e) { throw e.status === 404 ? new Error(NO_TOOL) : e; } // 서버가 옛 판이면 그런 길이 없다
    if (r === null || typeof r !== 'object') throw new Error('저장소의 우편함이 약속한 모양으로 답하지 않았어.');
    return r;
  };
  const listOf = (r) => { if (!Array.isArray(r.items)) throw new Error('저장소의 우편함이 약속한 모양(items)으로 답하지 않았어.'); return r.items; };
  return {
    id: 'api', where,
    async check() { try { listOf(await mail('cards', { name: '~' })); return { ok: true }; } catch (e) { return { ok: false, error: e.message || NO_TOOL }; } },
    async cards() {
      const out = [];
      let after = '';
      for (let n = 0; n < 100; n += 1) { const r = await mail('cards', { name: after }); out.push(...listOf(r)); after = r.next || ''; if (!after) return out; }
      throw new Error('명함 목록이 끝나지 않아.');
    },
    async putCard(id, text) { await mail('card', { id, text }); },
    async put(to, name, text) { try { await mail('put', { id: to, name, text }); return true; } catch (e) { if (e.status === 409) return false; if (e.status === 423) return 'full'; throw e; } },
    async names(id) { return listOf(await mail('names', { id })).map(String); },
    async read(id, name) { return textOf(await mail('read', { id, name })); },
    async drop(id, name) { await mail('drop', { id, name }); },
    async putShelf(id, text) { await mail('shelf', { id, text }); },
    async shelf(id) { return textOf(await mail('open', { id })); }
  };
}
module.exports = { createApiPost, NO_TOOL };
