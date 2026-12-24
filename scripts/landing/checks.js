'use strict';
// 착륙 점검의 공통 틀. 항목 하나가 실패하거나 멈춰도 나머지는 계속 본다.
const ok = (detail) => ({ status: 'ok', detail });
const warn = (detail, fix) => ({ status: 'warn', detail, fix });
const fail = (detail, fix) => ({ status: 'fail', detail, fix });
const skip = (detail) => ({ status: 'skip', detail });
const some = (list, n = 3) => list.slice(0, n).join(', ') + (list.length > n ? ` 외 ${list.length - n}개` : '');

function createChecks(onItem = () => {}) {
  const items = [];
  async function check(id, stage, label, fn, ms = 60000) {
    const started = Date.now();
    let timer;
    let r;
    try {
      r = await Promise.race([Promise.resolve().then(fn), new Promise((_, no) => { timer = setTimeout(() => no(new Error('시간 초과')), ms); })]);
    } catch (e) { r = fail(String(e.message || e).slice(0, 200)); } finally { clearTimeout(timer); }
    const item = { id, stage, label, status: r.status || 'ok', detail: r.detail || '', fix: r.fix || '', ms: Date.now() - started };
    items.push(item);
    onItem(item);
    return item.status === 'ok' || item.status === 'warn';
  }
  return { items, check };
}

module.exports = { createChecks, ok, warn, fail, skip, some };
