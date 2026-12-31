/* 설정의 자리 목록. 왼쪽 목록, 설정 안에서 찾기, 대화창의 "모두 찾기"가 함께 쓴다.
   words: 그 자리에 있는 것의 다른 이름. 사람이 떠올릴 말로 적는다. */
(function (root) {
  'use strict';

  const GROUPS = [
    { label: '친구와 알림', items: [
      { id: 'profile', label: '나와 말투', desc: '이름, 반말·존댓말, 화면 색, 단축키', words: '이름 별명 호칭 반말 존댓말 말투 어둡게 밝게 다크모드 다크 테마 화면 색 자동 시작 부팅 빠른 창 단축키 키보드' },
      { id: 'pet', label: '캐릭터', desc: '친구 고르기, 모자, 크기', words: '친구 새싹 고양이 곰 로봇 모자 옷 옷장 크기 숨기기 보이기 항상 위 저전력 움직임 꽃 키우기 방해 금지' },
      { id: 'proactive', label: '먼저 말 걸기', desc: '인사와 알림 시각, 조용한 시간', words: '알림 아침 인사 퇴근 인사 조용한 시간 방해 금지 횟수 습관 되풀이' }
    ] },
    { label: 'AI와 연결', items: [
      { id: 'llm', label: '사내 AI', desc: 'OpenCode와 모델', words: 'OpenCode 오픈코드 모델 GLM 연결 로그인 API 주소 키 그림 이미지 모델 토큰 속도' },
      { id: 'connections', label: '사내 연결', desc: '회사 시스템과 도구', words: 'MCP API SSO 로그인 비밀값 토큰 시스템 데이터베이스 DB 자동으로 가져오기' },
      { id: 'mail', label: '메일 폴더', desc: '메일을 자료로 읽기', words: '메일 아웃룩 eml msg 폴더 가져오기' }
    ] },
    { label: '맡기는 일', items: [
      { id: 'computer', label: '화면 대신 하기', desc: '창에서 대신 누르고 적기', words: '마우스 키보드 클릭 입력 화면 제어 앱 열기 Esc 외운 일' },
      { id: 'capabilities', label: '볼 수 있는 것', desc: '파일·클립보드·폴더 권한', words: '권한 허용 폴더 파일 클립보드 복사한 글 창 글자 기억 폴더 맡기기 동료 절전' },
      { id: 'features', label: '비서 기능', desc: '아침 정리 같은 도우미 켜고 끄기', words: '기능 카드 소식 요약 하루 AI 횟수' },
      { id: 'packs', label: '업무 묶음', desc: '우리 일에 맞는 말과 양식', words: 'CE 일반 사무 묶음 용어 양식' }
    ] },
    { label: '팀', items: [
      { id: 'team', label: '팀 보관함', desc: '과제 기록을 함께 쌓는 곳과 동료', words: '공유 폴더 서버 과제 기록 저장소 동료 별명 묻기 답하기 맞추는 간격' }
    ] },
    { label: '돌보기', items: [
      { id: 'data', label: '내 데이터', desc: '내보내기, 지난 대화, 모두 지우기', words: '백업 내보내기 삭제 지우기 보관 기간 지난 대화 남기기 개인정보' },
      { id: 'update', label: '새 버전', desc: '업데이트', words: '업데이트 버전 최신 자동' },
      { id: 'diagnose', label: '진단', desc: '안 될 때 까닭 찾기', words: '오류 고장 안 돼 문제 해결 점검 기록 로그' }
    ] }
  ];
  const ALL = GROUPS.flatMap((g) => g.items);

  const seek = (typeof require === 'function' && require('./seek')) || root.CEmongSeek;
  // 적은 낱말이 모두 들어 있는 자리. 이름에 있으면 먼저.
  function find(query, limit) {
    if (!seek.wordsOf(query).length) return [];
    const inName = (p) => Number(seek.hits([p.label], query));
    return ALL.filter((p) => seek.hits([p.label + ' ' + p.desc + ' ' + p.words], query)).sort((a, b) => inName(b) - inName(a)).slice(0, limit || ALL.length);
  }

  const exported = { GROUPS: GROUPS, ALL: ALL, find: find };
  if (root && typeof root === 'object') root.CEmongPlaces = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
