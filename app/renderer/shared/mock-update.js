/* 브라우저 미리보기용 모의 API: 새 버전. ?update=ready|get|share|hold|gaveUp|off|none 으로 모습을 바꿔 본다 */
(function (root) {
  'use strict';
  if (!root.CEmongMock || !root.cemong || root.cemong.update) return;
  const want = new URLSearchParams(root.location.search).get('update') || 'latest';
  const state = () => ({ ok: true, installed: want !== 'none', hasKey: true, on: want !== 'off', auto: want !== 'off', early: false, version: '0.18.0', release: 202701051430, phase: ['off', 'none'].includes(want) ? 'latest' : want, percent: 42, checkedAt: 1, problem: '',
    next: ['latest', 'off', 'none'].includes(want) ? null : { version: '0.18.1', notes: '캐릭터가 더 부드럽게 움직여' } });
  root.cemong.update = { status: async () => state(), check: async () => state(), now: async () => ({ ok: true }) };
})(window);
