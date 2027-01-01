/* 브라우저 미리보기용 모의 API: 뒤에서 하는 웹. ?web=busy|idle|login|offer|old|code|press|shown 으로 모습을 바꿔 본다 */
(function (root) {
  'use strict';
  if (!root.CEmongMock || !root.cemong || root.cemong.web) return;
  const want = new URLSearchParams(root.location.search).get('web') || '';
  const base = { on: Boolean(want), title: '업무 포털', host: 'portal.example.internal', doing: '적는 중', running: ['busy', 'login', 'offer', 'old', 'code'].includes(want), shown: want === 'shown', need: null, browser: '엣지' };
  if (want === 'login') base.need = { why: 'login', can: true, text: 'portal.example.internal에 로그인해야 해. 아이디와 비밀번호를 한 번만 적어 주면 내가 들어갈게. 원하면 잠가서 기억해 둘게.' };
  if (want === 'offer') base.need = { why: 'login', can: true, offer: '사내 계정', text: 'mail.example.internal에 로그인해야 해. 기억해 둔 사내 계정으로 들어갈까?' };
  if (want === 'old') base.need = { why: 'login', can: true, old: true, text: '기억해 둔 사내 포털 비밀번호로 portal.example.internal에 들어가지지 않았어. 비밀번호를 바꿨으면 새로 알려 줘. 계정이 잠기지 않게 한 번만 해 봤어.' };
  if (want === 'code') base.need = { why: 'login', text: 'portal.example.internal에서 인증번호를 물어봐. 그것만 창에서 직접 해 줘. 창을 볼래?' };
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
