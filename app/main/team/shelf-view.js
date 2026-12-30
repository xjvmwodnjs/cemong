'use strict';
// 선반의 자리(공유 폴더, 저장 서버)와 상관없이 같은 것: 읽은 것을 늘어놓고 고르기, 고치는 일을 한 줄로 세우기.
const yieldLoop = () => new Promise((resolve) => setImmediate(resolve)); // 대량 처리 도중 이벤트 루프를 양보해 메인 화면이 멈추지 않게 한다

// 호출부에서 바로 표시할 수 있게 성공 여부와 확인 결과를 함께 반환한다.
const failure = (error) => ({ ok: false, verified: false, error });
const newestFirst = (a, b) => (b.updatedAtMs - a.updatedAtMs) || a.item.id.localeCompare(b.item.id) || a.item.authorId.localeCompare(b.item.authorId);

function createView({ snapshot, writeFailed }) {
  let pending = Promise.resolve();
  return {
    // 한 선반의 동시 수정은 앞 작업의 저장을 확인한 다음 처리한다.
    mutate(run, message = writeFailed) {
      const result = pending.then(async () => { try { return await run(); } catch { return failure(message); } });
      pending = result;
      return result;
    },
    // 연결 실패도 화면에서 안내할 수 있는 값으로 돌려준다.
    async status() { const { records: _records, ...state } = await snapshot(); return state; },
    // 맞는 것만 골라 사본으로 준다. 받은 쪽이 고쳐도 읽어 둔 것은 그대로다.
    async pick(fits, copy, { limit, offset } = {}) {
      const { records } = await snapshot();
      const matched = [];
      for (let i = 0; i < records.length; i += 1) {
        if (fits(records[i].item, records[i].searchText)) matched.push(records[i].item);
        if (i % 1000 === 999) await yieldLoop();
      }
      const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
      const slice = matched.slice(start, Number.isInteger(limit) && limit >= 0 ? start + limit : matched.length);
      for (let i = 0; i < slice.length; i += 1) { slice[i] = copy(slice[i]); if (i % 1000 === 999) await yieldLoop(); }
      return slice;
    }
  };
}
module.exports = { createView, newestFirst, failure, yieldLoop };
