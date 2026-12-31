/* 모양 견본: 여러 내용을 넣어 보고 화면이 어떤 모양을 고르는지 본다. 새 모양을 의심할 때 여기에 자료를 하나 더 넣어 확인한다. */
(function () {
  'use strict';

  const ui = window.CEmongUI;
  const day = (n) => { const d = new Date(Date.now() + n * 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const rows = (list, more) => Object.assign({ type: 'rows', title: '', rows: list, columns: [], group: '', as: '', rowButtons: [], total: list.length }, more);
  const states = ['접수', '진행', '완료', '지연'];
  const many = (n) => Array.from({ length: n }, (_, i) => ({ 번호: 'T-' + (100 + i), 제목: '점검 항목 ' + (i + 1), 고객: '고객' + 'ABC'[i % 3], 상태: states[i % 4], 담당: '담당' + (i % 5 + 1), 건수: (i * 37) % 90, 기한: day(i - 4), 비고: i % 6 ? '' : '전원 차단 시험을 다시 하고, 결과를 표로 정리해서 다음 회의 전에 함께 봐야 하는 항목이에요. 원인은 아직 확인 중이에요.' }));

  const samples = [
    ['한 건', '한 줄뿐이면 자세히 풀어 보여 줍니다', [rows([{ 제목: '야간 재부팅 원인 확인', 고객: '고객A', 상태: '진행', 기한: day(2), 내용: '펌웨어 적용 뒤 배치 직후에 간헐적으로 다시 시작됩니다. 로그를 받아 비교하는 중입니다.' }])]],
    ['짧은 목록', '제목과 상태로 다 말할 수 있으면 목록', [rows([{ 제목: '온도 센서 보정', 상태: '완료' }, { 제목: '로그 회신', 상태: '진행' }, { 제목: '부품 신청', 상태: '반려' }])]],
    ['기한이 있는 목록', '때에 따라 묶습니다', [rows([{ 제목: '로그 회신', 담당: '담당1', 기한: day(-1) }, { 제목: '주간 공유', 담당: '담당2', 기한: day(0) }, { 제목: '정기 점검', 담당: '담당1', 기한: day(9) }], { rowButtons: [{ id: 'todo', label: '할 일로', value: '제목' }] })]],
    ['진행률', '비율이 있으면 막대', [rows([{ 과제: '알파', 진행률: 82 }, { 과제: '베타', 진행률: 45 }, { 과제: '감마', 진행률: 100 }])]],
    ['칸이 많은 목록', '견줘 보게 표로. 머리글을 누르면 차례가 바뀝니다', [rows(many(7))]],
    ['아주 많은 목록', '접고, 거르고, 골라 봅니다', [rows(many(48), { total: 1234 })]],
    ['묶어서', 'group을 적으면 그 칸으로 묶습니다', [rows([{ 제목: '점검 1', 고객: '고객A' }, { 제목: '점검 2', 고객: '고객A' }, { 제목: '점검 3', 고객: '고객B' }], { group: '고객' })]],
    ['하나 고르기', '누르면 바로 합니다', [{ type: 'pick', ask: '어느 과제에 올릴까?', options: [{ label: '알파', sub: '고객A', value: 'a' }, { label: '베타', sub: '고객B', value: 'b' }], many: false, button: { id: 'go', label: '올리기' } }]],
    ['여럿 고르기', '고른 뒤 단추', [{ type: 'pick', ask: '할 일로 넣을 것을 골라 줘', options: ['로그 다시 받기', '회신 초안 쓰기', '점검표 고치기'].map((v) => ({ label: v, sub: '', value: v })), many: true, button: { id: 'go', label: '할 일에 넣기' } }]],
    ['적는 칸', '빠진 것과 잘못 적은 것은 보내기 전에 알려 줍니다', [{ type: 'form', ask: '신청서를 채워 줘', fields: [{ id: 'title', label: '제목', kind: 'text', value: '', options: [], required: true, hint: '한 줄로' }, { id: 'kind', label: '종류', kind: 'choice', value: '점검', options: ['점검', '교체', '문의'], required: true, hint: '' }, { id: 'due', label: '기한', kind: 'date', value: day(3), options: [], required: false, hint: '' }, { id: 'why', label: '까닭', kind: 'long', value: '', options: [], required: false, hint: '' }, { id: 'hot', label: '급해요', kind: 'yesno', value: false, options: [], required: false, hint: '' }], button: { id: 'go', label: '신청 글 만들기' } }]],
    ['섞어서', '한 카드에 여섯 개까지', [{ type: 'text', text: '이번 주에 끝난 것과 남은 것이에요.\n\n지연된 것은 하나예요.' }, rows([{ 과제: '알파', 진행률: '82%' }, { 과제: '베타', 진행률: '45%' }])]],
    ['아무것도 없음', '빈 목록', [rows([])]]
  ];

  const holder = document.getElementById('gallery');
  for (const [name, why, blocks] of samples) {
    holder.appendChild(ui.el('section', { className: 'gal-item' }, ui.el('h2', { className: 'gal-name', text: name }), ui.el('p', { className: 'gal-why', text: why }),
      window.CEmongCard.render({ title: name, text: '', items: [], buttons: [], blocks: blocks }, { ui: ui, onPress: async (b) => ({ ok: true, text: '넘어간 값: ' + JSON.stringify(b.value) }), copy: async (t) => { await navigator.clipboard.writeText(t).catch(() => {}); return { ok: true }; } })));
  }
})();
