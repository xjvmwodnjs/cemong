/* 브라우저 미리보기용 모의 API: 옷장, 되돌리기, 이어 쓰기 추천, 고른 글, 마음 엽서 */
(function (root) {
  'use strict';
  const mock = root.CEmongMock;
  if (!mock || !root.cemong) return;
  const api = root.cemong; const days = 9;
  const hats = () => root.CEmongCast.WARDROBE.map((h) => ({ id: h.id, name: h.name, days: h.days, open: h.days <= days }));
  const closet = () => { const items = hats(); const next = items.find((h) => !h.open); return { dress: mock.getSettings().pet.dress || 'auto', days: days, locked: false, season: '', items: items, next: next && { name: next.name, left: next.days - days } }; };
  api.wardrobe = {
    get: async () => ({ ok: true, item: closet() }),
    wear: async (id) => { await api.settings.set({ pet: { dress: id } }); return { ok: true, item: closet() }; }
  };
  api.undo = { run: async () => ({ ok: true, text: '할 일 "예시"를 다시 넣었어.' }) };
  api.chat.suggest = async () => ({ ok: true, jobs: ['주간 비품 신청'], often: ['오늘 할 일 보여줘'], places: ['고객A 본사'] });
  api.quick.picked = async () => (new URLSearchParams(root.location.search).get('picked') === '0' ? { ok: false, code: 'none' } : { ok: true, text: 'Could you share the reboot log by Friday?\nWe need it for the weekly review.', truncated: false, app: '메모장' });
  // 미리보기에서는 그림 파일을 글로 바꿔 건넨다(앱에서는 메인이 한다).
  const read = async (at) => { const blob = await (await fetch('../../assets/characters/' + at + '.webp')).blob(); return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); }); };
  api.postcard = {
    art: async (p) => { const props = {}; for (const name of p.props) props[name] = await read('props/' + name); return { ok: true, item: { friend: await read(p.character + '/' + p.pose), props: props } }; },
    copy: async () => ({ ok: true }), save: async () => ({ ok: true })
  };
})(window);
