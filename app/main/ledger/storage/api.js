'use strict';
// 사내 API 저장소. 주소·인증·값 이름은 connections.json의 연결 하나(for: "ledger")가 정하고, 여기서는 여섯 가지 일만 부른다.
// 서버가 지켜야 할 약속은 specs/ledger-storage.json과 docs/LEDGER.md에 있다. 이 도구들은 AI에게 보이지 않는다.
const PAGE = 1000000; // 한 번에 읽는 바이트. 연결 층의 응답 상한(2MB)보다 작게 둔다

function createApiStorage({ call, where = '사내 저장소' }) {
  const moved = (error) => { if (error?.status === 409) return { ok: false, moved: true, size: Number(error.size) || 0 }; throw error; };
  return {
    id: 'api', where,
    async check() { try { await call('segments', { from: '9999-12' }); return { ok: true }; } catch (error) { return { ok: false, error: error.message || '사내 저장소에 연결하지 못했어.' }; } },
    async list({ from = '' } = {}) {
      const out = [];
      let page = '';
      let org;
      for (let n = 0; n < 200; n += 1) {
        const r = await call('segments', { from: from || '0000-00', ...(page ? { page } : {}) });
        if (!Array.isArray(r?.items)) throw new Error('저장소가 목록을 약속한 모양(items)으로 주지 않았어.');
        out.push(...r.items);
        if (typeof r.org === 'string' && r.org) org = r.org;
        page = r.next || '';
        if (!page) return org ? Object.assign(out, { org }) : out;
      }
      throw new Error('저장소 목록의 쪽이 끝나지 않아.');
    },
    async read(name, from = 0) {
      let parts = [];
      let at = from;
      let seen = '';
      let again = 0;
      for (;;) {
        const r = await call('read', { name, from: at, limit: PAGE });
        if (typeof r?.text !== 'string' || !Number.isInteger(r.size)) throw new Error('저장소가 내용을 약속한 모양(text, size)으로 주지 않았어.');
        // 나눠 읽는 사이에 파일이 바뀌면 앞뒤가 섞인다. 서버가 tag를 함께 주면 알아보고 처음부터 다시 읽는다.
        const tag = String(r.tag ?? '');
        if (parts.length && tag !== seen) { if (again === 3) throw new Error('저장소의 파일이 계속 바뀌고 있어. 잠시 뒤에 다시 해 줘.'); again += 1; parts = []; at = from; seen = ''; continue; }
        seen = tag;
        const bytes = Buffer.from(r.text, 'utf8');
        parts.push(bytes);
        at += bytes.length;
        if (!bytes.length || at >= r.size) return Buffer.concat(parts);
      }
    },
    async append(name, bytes, at) {
      try { const r = await call('append', { name, at, text: bytes.toString('utf8') }); return { ok: r?.size === at + bytes.length, size: r?.size, tag: String(r?.tag ?? '') }; } catch (error) { return moved(error); }
    },
    async replace(name, bytes, tag) {
      try { const r = await call('replace', { name, tag, text: bytes.toString('utf8') }); return { ok: r?.size === bytes.length, size: r?.size, tag: String(r?.tag ?? '') }; } catch (error) { return moved(error); }
    },
    async readInfo() { const r = await call('info', {}); return typeof r?.text === 'string' && r.text ? r.text : null; },
    async writeInfo(text) { await call('save_info', { text }); return { ok: true }; }
  };
}
module.exports = { createApiStorage, PAGE };
