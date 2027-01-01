/* 브라우저 미리보기용 모의 API: 뒤에서 하는 웹. ?web=busy|idle|login|press|shown 으로 모습을 바꿔 본다 */
(function (root) {
  'use strict';
  if (!root.CEmongMock || !root.cemong || root.cemong.web) return;
  const want = new URLSearchParams(root.location.search).get('web') || '';
  const base = { on: Boolean(want), title: '업무 포털', host: 'portal.example.internal', doing: '적는 중', running: want === 'busy' || want === 'login', shown: want === 'shown', need: null, browser: '엣지' };
  if (want === 'login') base.need = { why: 'login', text: 'portal.example.internal에 로그인해야 해. 창을 볼래?' };
  if (want === 'press') base.need = { why: 'press', text: '"상신"은 직접 눌러 줘. 창을 볼래?' };
  let routes = [{ id: 'r1', say: '포털에서 (검색어) 요청 찾아 줘', host: 'portal.example.internal', title: '요청 목록', count: 7, usedAt: new Date().toISOString(), missed: 0, steps: 4 }, { id: 'r2', say: '오늘 회의실 비었는지 봐 줘', host: 'room.example.internal', title: '회의실 예약', count: 2, usedAt: new Date(Date.now() - 86400000 * 3).toISOString(), missed: 1, steps: 3 }];
  let places = [{ name: '웹메일', url: 'https://mail.example.internal/', team: true, about: '받은 편지함' }, { name: '업무 포털', url: 'https://portal.example.internal/' }, { name: '회의실 예약', url: 'https://room.example.internal/' }];
  const ok = async () => ({ ok: true });
  root.cemong.web = {
    state: async () => ({ ok: true, item: base }), show: ok, hide: ok, resume: ok, stop: ok, list: async () => ({ ok: true, routes: routes, places: places, team: ['웹메일'] }),
    forget: async (p) => { routes = routes.filter((r) => r.id !== p.id); places = places.filter((x) => x.url !== p.place); return { ok: true }; },
    test: async (url) => (/fail/.test(url || '') ? { ok: false, error: '그 사이트가 답하지 않아. 잠깐 뒤에 다시 해 볼게.' } : { ok: true, browser: '엣지', kind: 'edge', ...(url ? { login: /login/.test(url), title: '업무 포털', lines: 24 } : {}) })
  };
})(typeof window !== 'undefined' ? window : globalThis);
