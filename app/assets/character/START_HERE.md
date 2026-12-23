# CE몽 — Gemini / 사내 개발 인수인계

## 이 ZIP만 있으면 됩니다

CE팀 업무 비서의 오리지널 마스코트 **CE몽(CEmong)** 애셋 및 연결 소스입니다.
캐릭터는 민트색 말랑한 몸, 새싹 귀, CE 사원증을 특징으로 합니다.
이 패키지 자체에는 회사 기밀, 사내 API 주소, API 키, 사용자 데이터가 없습니다.

1. ZIP 압축을 풉니다.
2. `preview.html`을 브라우저에서 열어 9가지 상태와 움직임을 확인합니다.
3. Gemini에게 `GEMINI_PROMPT.md`의 작업 지시를 전달하고, 이 ZIP 전체를 함께 첨부합니다.
4. 가장 간단한 연동은 `animations/*.webp` 파일을 앱의 애니메이션 상태에 따라 교체하는 것입니다.
5. 실시간 제어가 필요하면 `src/cemong.js`를 사용합니다. `integration.html`은 최소 연동 예제입니다.
6. 사내 반입은 회사에서 승인한 파일 반입 절차를 이용합니다. 회사 시스템/LLM/고객 데이터를 외부 Gemini에 업로드하지 않습니다.

## 파일 구성

| 경로 | 용도 |
|---|---|
| START_HERE.md | 패키지 안내 |
| GEMINI_PROMPT.md | Gemini 개발 작업 지시서 |
| README.md | 기존 애셋 사용 설명서 |
| CHARACTER_SOUL.md | CE몽 성격 및 대화 예시 |
| character_sheet.png | 9개 상태 캐릭터 시안 |
| preview.html | 의존성 없는 오프라인 미리보기 |
| integration.html | Canvas 연동 예제 |
| src/cemong.js | 애니메이션 엔진 원본 |
| animations/*.webp | 투명 배경 256×256 루프 애니메이션 |
| sprites/*.png | 정지 프레임 및 프레임 스프라이트 시트 |
| manifest.json | 상태별 메타데이터 |

## 현재 검증 범위
원본 Canvas 렌더러를 Node Canvas로 실행해 9개 상태 전부 렌더링, WebP 프레임 및 ZIP 무결성을 확인했습니다. HTML 스크립트 문법을 확인했습니다. 실제 Windows/Electron 및 사내 보안 환경에서 동작하는지는 검증하지 않았습니다. OpenDive 원본, LLM 서버, 업무 에이전트는 포함하지 않습니다.
