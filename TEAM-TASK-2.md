# T-011 후속 수정 — 자료를 절대 잃지 않게
이 폴더의 코드를 이어서 고친다. 원칙: **원본이 안전하게 보관된 것이 확인되기 전에는 아무것도 지우거나 덮어쓰지 않는다. 애매하면 멈추고 알린다.** 새 npm 의존성 금지, CommonJS, 사용자 문구는 친근한 한국어 반말. 항목마다 회귀 시험을 추가한다(시험은 임시 폴더만 사용).

1. store/open.js moveCorruptAside: 옮기기/복사 실패를 숨기지 말고 던진다(복사 부분은 이미 일부 고쳐 둠). DB·WAL·SHM이 모두 보존되기 전에는 삭제·복원·빈 DB 생성으로 넘어가지 않는다. 일부만 옮긴 뒤 실패하면 옮긴 것을 원래 자리로 되돌린다.
2. 백업 복구: isCorruptionError인 후보만 건너뛴다. 잠금·권한·더 새 버전·복사/rename 오류는 그대로 던진다. 빈 DB는 후보가 없거나 모두 진짜 손상일 때만. 던질 때는 보관했던 원본을 제자리로 되돌려 다음 실행에서 다시 시도할 수 있게 한다.
3. listBackups: ENOENT만 빈 목록. 다른 오류는 복구 경로에서 던진다(정리용 호출에서는 무시해도 됨).
4. 복구 임시 파일(*.restore-*.tmp)은 finally에서 지우고, "내 데이터 전부 삭제"에서도 지운다.
5. config.js: 읽기 오류(EBUSY/EACCES/EPERM 등)와 JSON 손상을 구분. 읽기 오류는 짧게 몇 번 재시도한 뒤에도 안 되면 이번 실행 동안 기본값을 메모리에서만 쓰고 settings.json에 저장하지 않으며, 저장을 시도하면 이유를 알려 준다(상태 안내에도 표시). JSON 손상인데 사본 생성에 실패했으면 역시 저장하지 않는다. 사용자 ID 생성 저장 경로도 포함.
6. config.js 정책: defaults/locked/나머지 알려진 정책 필드의 형식·열거값·배열 원소를 엄격히 검사. 하나라도 틀리면 policy.broken=true와 어떤 항목인지 설명. 모르는 이름의 항목은 막지 말고 경고로만(진단에 표시). 정책 파일 읽기 오류(파일은 있는데 못 읽음)도 broken.
7. log.js/diagnose.js: token, access_token, refresh_token, id_token, authorization, api_key, password, secret, cookie 계열을 key=value, JSON, URL 쿼리·#조각에서 모두 가린다. 렌더러 console-message는 내용 대신 등급·파일·줄만 기록. 오류 메시지는 길이 300자로 자른다. 진단의 마지막 오류에는 시각·영역·오류 종류(name/code)만 넣고 자유 형식 메시지는 넣지 않는다.
8. main.js --doctor: 보고서를 못 저장하면 종료 코드 1. stdout 쓰기가 끝난 뒤 종료.

확인: `npm test` 전부 통과, `npx electron . --demo --smoke`가 SMOKE OK. TEAM-HANDOFF.md에 바뀐 동작을 적는다. 끝나면 이 브랜치에 커밋한다.
