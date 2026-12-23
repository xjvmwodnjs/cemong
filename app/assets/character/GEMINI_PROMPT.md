# Gemini에게 전달할 작업 지시문

너는 Windows 기반 사내 업무 Agent의 프론트엔드 및 애니메이션 개발자다.
첨부 ZIP은 CE(Customer Engineer)팀을 위한 독창적 캐릭터 CE몽(CEmong)의 애셋, Canvas 애니메이션 엔진, 오프라인 미리보기, 스프라이트 및 팀용 연동 명세를 포함한다.

## 목표
기존 또는 신규 사내 LLM Agent 앱(추후 OpenDive 계열 Electron 기반 Computer Use Agent 연동 예정)에 CE몽을 자연스럽게 통합한다. 실제 사내 프로젝트가 제공되지 않았다면 기존 파일을 바꾸지 말고 독립적인 integration demo와 변경 계획을 먼저 제시한다.

## 작업 순서
1. ZIP을 풀어 START_HERE.md, README.md, CHARACTER_SOUL.md, manifest.json, src/cemong.js를 먼저 읽는다.
2. preview.html, character_sheet.png 및 각 WebP의 캐릭터 스타일과 동작을 확인한다.
3. 기존 캐릭터의 민트 색감, 새싹 귀, CE 배지, 부드러운 형태와 얼굴을 유지한다. 불필요한 이미지 재생성은 하지 않는다.
4. 기존 앱의 스택을 확인한다. Electron/React라면 canvas ref와 라이프사이클(useEffect/cleanup)로 연동한다. HTML이면 integration.html을 사용한다. 단순 이미지 전환만 필요하면 animations/*.webp 사용을 우선한다.
5. 투명한 오버레이 위에 캐릭터를 배치하도록 설계하고, 드래그로 위치 변경, 숨기기, 방해 금지/저전력 모드 및 기본 위치 복구를 지원한다. 캐릭터가 사용자 업무 입력을 막지 않도록 한다. 실제 오버레이 권한은 승인된 환경에서만 구현한다.
6. Agent 이벤트를 애니메이션에 매핑한다. 한 이벤트에 애니메이션을 무한 추가하지 말고 한 인스턴스에서 상태를 전환한다.
7. CHARACTER_SOUL.md를 대화 성격의 기초로 활용한다. 친구처럼 친근하되, 실제 고객 메일 및 보고서는 전문적인 어조를 유지하도록 별도 처리한다.
8. 모든 기능은 외부 CDN/추적/외부 AI 호출 없이 오프라인으로 동작하도록 한다. API 연결이 필요할 경우 별도 사내 승인된 Provider Adapter만 사용한다. 실제 사내 주소와 인증정보는 코드에 하드코딩하지 않는다.
9. 사용자 확인이 필요한 작업(메일 발송, 파일 변경, 이슈 등록 등)은 실제 승인 후 실행한다. 승인이나 실행 결과가 확인되지 않았다면 완료 상태를 표시하지 않는다.
10. 상태 전환, 투명 배경, 저전력 모드, 해상도/DPI, 시작·종료 및 리소스 해제, 네트워크 차단 환경을 검증한다. 불가능한 테스트는 명시한다.

## 이벤트 계약

| Runtime event | Character state |
|---|---|
| app_ready / idle | idle |
| greeting | greet |
| voice_listening | listen |
| reasoning_started | think |
| tool_started / tool_running | work |
| guidance_started | guide |
| action_completed_verified | success |
| task_failed | error |
| rest / do_not_disturb | sleep |

승인 대기는 UI의 명시적인 확인 카드로 보여주며, 캐릭터는 think 또는 idle로 대기한다.
실패 시 error, 정상 종료 후 일정 시간 뒤 idle로 복귀한다.

## 예시 API

```javascript
const pet = new CEmong.Mascot(canvas, {
  state: "idle",
  shadow: false
});
pet.setState("think");
pet.setState("work");
// 실행 결과 확인 후에만
pet.setState("success");
pet.destroy(); // 화면 제거 시
```

## 요청 산출물

- 기존 프로젝트의 변경 범위 및 통합 설계
- 앱에 바로 삽입 가능한 CE몽 UI 컴포넌트 및 상태 연결 코드
- 기존 9개 애니메이션을 그대로 활용하는 데모
- 친근한 한국어 성격 프롬프트 설정
- 사내 환경 설치/개발 가이드 및 검증 체크리스트
- 실제 테스트 결과와 확인되지 않은 사항

먼저 첨부 ZIP 구조를 확인하고 작업을 시작해 줘. 기존 프로젝트가 없거나 사내 LLM 사양이 확인되지 않으면 가상의 API를 실제 API로 단정하지 말고 독립형 모듈까지만 작성해 줘.
