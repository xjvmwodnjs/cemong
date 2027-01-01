/* 브라우저 미리보기용 모의 API: 모델 고르기. ?model=slow|error|one 으로 모습을 바꿔 본다 */
(function (root) {
  'use strict';
  if (!root.CEmongMock || !root.cemong || root.cemong.models) return;
  const want = new URLSearchParams(root.location.search).get('model') || '';
  let now = 'corp/max';
  const all = [{ id: 'corp/max', name: 'Max', firstMs: 6200 }, { id: 'corp/pro', name: 'Pro', firstMs: 3100 }, { id: 'corp/fast', name: 'Fast', firstMs: 900 }, { id: 'corp/image', name: 'Image', picture: true, sees: true }];
  const items = () => (want === 'one' ? all.slice(0, 1) : all).map((m) => ({ ...m, now: m.id === now, bad: false }));
  root.cemong.models = {
    list: async () => ({ ok: true, on: true, locked: false, now: now, items: items() }),
    use: async (id) => { now = id; return { ok: true, name: all.find((m) => m.id === id).name }; }
  };
  if (want !== 'slow' && want !== 'error') return;
  const swap = [{ id: 'corp/fast', name: 'Fast', firstMs: 900 }, { id: 'corp/pro', name: 'Pro', firstMs: 3100 }];
  let first = true; const real = root.cemong.chat.send;
  root.cemong.chat.send = async (req) => {
    if (!first) return real(req);
    first = false;
    root.CEmongMock.emit('chat:event', { type: 'start', session: 'main' });
    setTimeout(() => root.CEmongMock.emit('chat:event', want === 'slow' ? { type: 'slow', message: '평소보다 답이 늦네. 더 기다려도 되고, 다른 AI로 바꿔도 돼.', swap } : { type: 'error', kind: 'limit', message: '지금 사내 AI 호출 한도에 닿았어. 조금 쉬었다가 다시 하자!', swap }), 200);
    return { ok: true };
  };
  root.cemong.chat.stop = async () => { root.CEmongMock.emit('chat:event', { type: 'stopped' }); return { ok: true }; };
})(typeof window !== 'undefined' ? window : globalThis);
