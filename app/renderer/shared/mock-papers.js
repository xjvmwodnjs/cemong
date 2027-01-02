/* 브라우저 미리보기용 모의 API: 뒤에서 쓰는 문서. ?paper=busy|dirty|saved|old|sealed|sheet|slide|empty 로 모습을 바꿔 본다 */
(function (root) {
  'use strict';
  if (root.cemong && root.cemong.papers) return;
  if (!root.CEmongMock && root.cemong) return;
  const want = new URLSearchParams(root.location.search).get('paper') || '';
  const memo = [
    { type: 'h', level: 1, text: '고객A 주간 보고' }, { type: 'p', text: '이번 주에는 수율이 2주 연속 올랐고, 남은 걱정은 식각 챔버 편차 하나예요.' },
    { type: 'h', level: 2, text: '수율 현황' }, { type: 'table', head: true, rows: [['공정', '지난주', '이번 주'], ['노광', '96.1%', '97.3%'], ['식각', '94.8%', '95.2%'], ['세정', '98.0%', '98.1%']] },
    { type: 'h', level: 2, text: '다음 주 할 일' }, { type: 'li', level: 0, ordered: true, text: '챔버 3번 편차 원인 확인', runs: [{ text: '챔버 3번', b: true }, { text: ' 편차 원인 확인' }] }, { type: 'li', level: 1, ordered: false, text: '설비팀과 수요일에 점검' }, { type: 'li', level: 0, ordered: true, text: '고객 답변 초안 보내기' }
  ];
  const sheets = [{ type: 'sheet', name: '수율', rows: [['날짜', '로트', '수율', '비고'], ...Array.from({ length: 24 }, (_, i) => ['1월 ' + (i + 1) + '일', 'L-' + (100 + i), (95 + (i % 5) * 0.4).toFixed(1) + '%', i % 7 === 0 ? '재측정' : ''])] }, { type: 'sheet', name: '요약', rows: [['평균', '96.2%'], ['최저', '95.0%']], cut: true }];
  const slides = [{ type: 'slide', n: 1, title: '수율 개선 진행 상황', blocks: [{ type: 'p', text: '고객A 정기 회의' }] }, { type: 'slide', n: 2, title: '이번 달에 한 일', blocks: [{ type: 'li', level: 0, text: '노광 조건 두 번 조정' }, { type: 'li', level: 0, text: '식각 챔버 편차 절반으로' }, { type: 'note', text: '발표할 때 챔버 그림을 함께 보여 준다.' }] }];
  const kind = want === 'sheet' ? 'xlsx' : want === 'slide' ? 'pptx' : 'docx';
  const base = { on: Boolean(want), id: 'd1', name: { xlsx: '수율 정리.xlsx', pptx: '정기 회의 발표.pptx', docx: '고객A 주간 보고.docx' }[kind], kind: kind, step: '"다음 주 할 일" 쓰는 중', running: ['busy', 'empty'].includes(want), dirty: ['busy', 'dirty', 'sealed', 'sheet', 'slide'].includes(want), saved: want === 'saved', old: ['old', 'sealed'].includes(want), sealed: want === 'sealed' };
  const ok = async () => ({ ok: true });
  const papers = {
    state: async () => ({ ok: true, item: base }), view: async () => ({ ok: true, item: { ...base, did: base.old || want === 'dirty' ? ['"지난주"을(를) 2곳 바꿨어', '"다음 주 할 일" 뒤에 더했어'] : [], blocks: want === 'empty' ? [] : kind === 'xlsx' ? sheets : kind === 'pptx' ? slides : memo } }),
    save: async (sure) => (base.sealed && !sure ? { ok: false, sealed: true, error: '원래 문서에는 회사 문서 보안이 걸려 있어. 여기서 저장하면 보안이 없는 파일이 돼. 그래도 되는 내용일 때만 저장해 줘.' } : { ok: true, file: 'C:\\문서\\CE몽\\' + base.name }), show: ok, launch: ok, reveal: ok, close: ok
  };
  root.cemong = Object.assign(root.cemong || { on: () => () => {} }, { papers: papers });
})(typeof window !== 'undefined' ? window : globalThis);
