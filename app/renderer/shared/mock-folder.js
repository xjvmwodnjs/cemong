/* 브라우저 미리보기용 모의 API: 폴더 맡기기. ?folder=open|trust|off 로 모습을 바꿔 본다 */
(function (root) {
  'use strict';
  if (!root.CEmongMock || !root.cemong || root.cemong.folder) return;
  const want = new URLSearchParams(root.location.search).get('folder') || '';
  const item = { on: want !== 'off', open: ['open', 'trust'].includes(want), name: '주간 보고 스크립트', path: 'C:\\일감\\주간 보고 스크립트', run: true, trust: want === 'trust' };
  const now = () => ({ ok: true, item: Object.assign({}, item) });
  root.cemong.folder = { status: async () => now(), pick: async () => { item.open = true; return now(); }, close: async () => { item.open = false; item.trust = false; return { ok: true }; }, ask: async () => { item.trust = false; return now(); }, openCode: async () => ({ ok: true }) };
})(window);
