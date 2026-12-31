'use strict';
// 새 판을 받아 오는 곳. 팀 공유 폴더의 releases나, 팀 보관함으로 쓰는 저장 서버. 둘 다 같은 두 가지만 한다: 안내문 읽기, 파일을 조각으로 읽기.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createBoardCall } = require('../team/shelf-api');
const { SHA, TEXT_MAX } = require('./envelope');

const PART = 700000; // 한 조각. base64로 늘어나도 서버와 약속한 응답 크기(2MB) 안이다
const LATE = '새 판이 아직 다 올라오지 않았어.';
const gone = (e) => ['ENOENT', 'ENOTDIR'].includes(e.code);

function folderSource(dir) {
  const base = path.join(dir, 'releases');
  return {
    id: `folder:${path.resolve(dir).toLowerCase()}`,
    async latest() {
      try {
        const file = path.join(base, 'latest.json');
        return (await fsp.stat(file)).size <= TEXT_MAX ? await fsp.readFile(file, 'utf8') : '';
      } catch (e) { if (gone(e)) return ''; throw e; }
    },
    async part(sha, at) {
      if (!SHA.test(sha)) throw new Error(LATE);
      let file;
      try { file = await fsp.open(path.join(base, 'files', `${sha}.gz`), 'r'); } catch (e) { throw gone(e) ? new Error(LATE) : e; }
      try {
        const { size } = await file.stat();
        const buf = Buffer.alloc(Math.min(PART, Math.max(0, size - at)));
        const { bytesRead } = buf.length ? await file.read(buf, 0, buf.length, at) : { bytesRead: 0 };
        return { size, data: buf.subarray(0, bytesRead) };
      } finally { await file.close(); }
    }
  };
}

function serverSource(call, key) {
  const board = createBoardCall(call);
  return {
    id: `server:${key}`,
    latest: async () => String((await board('about')).release || ''),
    async part(sha, at) {
      let r;
      try { r = await board('part', { name: sha, text: String(at) }); } catch (e) { throw e.status === 400 ? new Error('저장 서버가 옛 판이라 새 판을 나눠 주지 못해. 서버 담당에게 알려 줘.') : e; }
      if (typeof r.data !== 'string' || !Number.isSafeInteger(r.size)) throw new Error('저장 서버가 약속한 모양으로 답하지 않았어.');
      if (!r.size) throw new Error(LATE); // 압축한 파일은 비어 있을 수 없다
      return { size: r.size, data: Buffer.from(r.data, 'base64') };
    }
  };
}
module.exports = { folderSource, serverSource, PART, LATE };
