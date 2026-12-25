/* 브라우저 미리보기용 모의 "외운 일" API */
(function (root) {
  'use strict';
  const mock = root.CEmongMock;
  if (!mock || !root.cemong) return;
  let items = [
    { name: '주간 비품 신청', team: false, windows: ['비품 신청'], steps: ['"품명"에 "복사용지" 적기', '"수량"에 (할 때마다 물어볼 값) 적기', '"임시 저장" 누르기'], fields: [{ label: '수량', last: '7', long: false }] },
    { name: '설비 점검표 열기', team: true, windows: ['점검표'], steps: ['엑셀 열기', '"점검표" 누르기'], fields: [] }
  ];
  const draft = { id: 'mock', steps: ['"품명"에 "장갑" 적기', '"기한"에 "그날 날짜" 적기', '"수량"에 "12" 적기', '"임시 저장" 누르기'],
    fields: [{ at: 0, label: '품명', value: '장갑', ask: false, must: false, why: '', today: false }, { at: 1, label: '기한', value: '2026-01-05', ask: false, must: false, why: '', today: true }, { at: 2, label: '수량', value: '12', ask: true, must: false, why: '네가 직접 말한 글이 아니라서', today: false }] };
  root.cemong.learned = {
    list: async () => ({ ok: true, items: mock.clone(items) }),
    draft: async () => ({ ok: true, item: mock.clone(draft) }),
    save: async (p) => {
      const name = String(p.name || '').trim();
      if (name.length < 2) return { ok: false, field: 'name', error: '이름은 한글, 영문, 숫자로 2~20자까지 적어 줘.' };
      if (items.some((x) => x.name === name) && !p.replace) return { ok: false, field: 'name', exists: true, error: '"' + name + '"은(는) 이미 외운 이름이야.' };
      const item = { name: name, team: false, windows: ['비품 신청'], steps: draft.steps, fields: [] };
      items = items.filter((x) => x.name !== name).concat(item); mock.emit('data:changed', { kind: 'learned' });
      return { ok: true, item: item };
    },
    remove: async (name) => { items = items.filter((x) => x.name !== name); mock.emit('data:changed', { kind: 'learned' }); return { ok: true }; },
    copy: async () => ({ ok: true })
  };
})(window);
