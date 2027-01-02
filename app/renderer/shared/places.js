/* 설정의 자리 목록. 첫 화면, 설정 안에서 찾기, 대화창의 "모두 찾기"와 "… 설정 열어 줘"가 함께 쓴다.
   label은 처음 보는 사람도 아는 말로, desc는 거기서 무엇을 하는지 한 줄로 적는다.
   words: 그 자리에 있는 것의 다른 이름(전에 쓰던 이름도). 사람이 떠올릴 말로 적는다. */
(function (root) {
  'use strict';

  const GROUPS = [
    { label: '나에게 맞추기', items: [
      { id: 'profile', icon: 'user', label: '이름과 말투', desc: '나를 부를 이름, 반말이나 존댓말', words: '나와 말투 이름 별명 호칭 반말 존댓말 말투' },
      { id: 'memory', icon: 'heart', label: '나에 대한 기억', desc: '무엇을 기억하는지 보고, 고치고, 잊게 하기', words: '기억 메모리 개인화 취향 맞춤 외우기 잊기 지우기 내 정보 선호 말투 형식' },
      { id: 'pet', icon: 'paw', label: '캐릭터', desc: '같이 지낼 친구, 모자, 크기', words: '친구 새싹 고양이 곰 로봇 모자 옷 옷장 크기 숨기기 보이기 항상 위 저전력 움직임 꽃 키우기 방해 금지' },
      { id: 'look', icon: 'sun', label: '화면과 글자', desc: '글자 크기, 밝게 어둡게, 단축키', words: '글씨 글자 크기 크게 작게 어둡게 밝게 다크모드 다크 모드 테마 화면 색 자동 시작 부팅 빠른 창 단축키 키보드' },
      { id: 'proactive', icon: 'bell', label: '알림과 인사', desc: '언제 말을 걸지, 언제 조용히 할지', words: '먼저 말 걸기 아침 인사 퇴근 인사 조용한 시간 방해 금지 횟수 습관 되풀이' }
    ] },
    { label: '할 수 있는 일 늘리기', items: [
      { id: 'llm', icon: 'sparkles', label: '사내 AI', desc: '내 말에 답하는 AI와 잇기', words: 'OpenCode 오픈코드 모델 GLM 연결 로그인 API 주소 키 그림 이미지 모델 토큰 속도' },
      { id: 'connections', icon: 'link', label: '사내 연결', desc: '메일, 과제 같은 회사 시스템과 잇기', words: 'MCP API SSO 로그인 비밀값 토큰 시스템 데이터베이스 DB 자동으로 가져오기' },
      { id: 'team', icon: 'team', label: '팀 보관함', desc: '과제 기록을 팀과 함께 쌓고, 동료에게 묻기', words: '공유 폴더 서버 과제 기록 저장소 동료 별명 묻기 답하기 맞추는 간격' },
      { id: 'web', icon: 'globe', label: '웹 대신 보기', desc: '사이트를 뒤에서 열어 찾아오기, 로그인 기억하기', words: '로그인 아이디 비밀번호 비번 SSO 사내 계정 자동 로그인 브라우저 엣지 크롬 사이트 주소 URL 포털 웹메일 인터넷 백그라운드 가 본 곳 기억한 길 외운 길 로그인 창 보기' },
      { id: 'mail', icon: 'mail', label: '메일 폴더', desc: 'PC에 저장한 메일 읽기', words: '메일 아웃룩 eml msg 폴더 가져오기' },
      { id: 'features', icon: 'calendar', label: '비서 기능', desc: '아침 정리, 마감 챙기기 같은 도우미', words: '기능 카드 소식 요약 하루 AI 횟수' },
      { id: 'packs', icon: 'briefcase', label: '업무 묶음', desc: '내 일에 맞는 말과 양식 고르기', words: 'CE 일반 사무 묶음 용어 양식 업무 종류' }
    ] },
    { label: '허락과 안전', items: [
      { id: 'approval', icon: 'shield', label: '물어보는 정도', desc: '시킨 일을 할 때 언제 먼저 물어볼지', words: '승인 묻기 바꾸는 일마다 매번 중요한 것만 알아서 그만 물어봐' },
      { id: 'computer', icon: 'screen', label: '화면 대신 하기', desc: '창에서 대신 누르고 적게 할지', words: '마우스 키보드 클릭 입력 화면 제어 앱 열기 Esc 외운 일' },
      { id: 'folder', icon: 'folder', label: '내 PC 폴더', desc: '어떤 폴더를 열고 고쳐도 될지', words: '허용한 폴더 파일 찾기 읽기 저장 폴더 맡기기 폴더 권한 아래 폴더 명령 돌리기 묻지 않고 고치기' },
      { id: 'capabilities', icon: 'shield', label: '허락한 것', desc: '무엇을 봐도 되는지 하나씩', words: '볼 수 있는 것 권한 허용 클립보드 복사한 글 창 글자 기억 동료 절전' },
      { id: 'data', icon: 'box', label: '내 데이터', desc: '따로 저장하기, 지난 대화, 모두 지우기', words: '백업 내보내기 삭제 지우기 보관 기간 지난 대화 남기기 개인정보' }
    ] },
    { label: '도움', items: [
      { id: 'update', icon: 'download', label: '새 버전', desc: '새 버전과 바뀐 것 보기', words: '업데이트 버전 최신 자동 릴리즈 노트 릴리스 변경 소식' },
      { id: 'diagnose', icon: 'help', label: '안 될 때 (진단)', desc: '무엇이 막혔는지 찾아 주기', words: '오류 고장 안 돼 문제 해결 점검 기록 로그' }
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

  // "설정에서 …해 줘"라고 말하는 글이 어느 자리를 말하는지. 막힌 사람이 찾아다니지 않게 그 옆에 단추를 놓는다(ui.fixButton).
  // 자리 이름이 그대로 적혀 있으면 그 자리, 아니면 아래에서 먼저 맞는 것. Windows 설정 이야기는 아니다.
  const TOPICS = [[/폴더 맡기기|폴더 권한|내 PC 폴더/, 'folder'], [/권한/, 'capabilities'], [/화면 대신/, 'computer'], [/캐릭터|친구|모자/, 'pet'], [/진단/, 'diagnose'], [/팀 (?:공유 )?폴더|공유 폴더/, 'team'],
    [/이 연결의|비밀값|비밀 칸/, 'connections'], [/메일/, 'mail'], [/AI|OpenCode|모델|API|연결 방식|어댑터/, 'llm']];
  function forProblem(text) {
    const s = String(text || '');
    const from = s.search(/설정(?:의|에서|\s*→)/);
    if (from < 0 || /Windows\s*설정|설정\s*→\s*시간/.test(s) || /열었어/.test(s)) return null;
    const after = s.slice(from);
    const named = ALL.filter((p) => after.includes(p.label)).sort((a, b) => after.indexOf(a.label) - after.indexOf(b.label))[0];
    const topic = named || [after, s].map((t) => TOPICS.find(([re]) => re.test(t))).find(Boolean);
    return Array.isArray(topic) ? ALL.find((p) => p.id === topic[1]) : topic || { id: '', label: '설정' };
  }

  const exported = { GROUPS: GROUPS, forProblem: forProblem, ALL: ALL, find: find, of: (id) => ALL.find((p) => p.id === id) || null };
  if (root && typeof root === 'object') root.CEmongPlaces = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
