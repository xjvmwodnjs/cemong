# CE몽 (CEmong) 캐릭터 애셋 팩 v1.0
CE(Customer Engineer) + 말랑한 꿈을 뜻하는 '몽'. 민트빛 몸, 새싹 귀, 볼터치, CE 배지가 특징인 독창적인 캐릭터입니다.

## 구성
- preview.html: 인터넷 없이 브라우저에서 동작을 확인하는 미리보기. 9가지 상태, 재생/일시정지, 그림자 전환 및 PNG 저장.
- src/cemong.js: 2D Canvas 렌더러 및 애니메이션 컨트롤러. 외부 라이브러리 없음.
- animations/*.webp: 상태별 256×256 투명 배경 반복 애니메이션, 10fps, 무손실.
- sprites/<state>.png: 상태의 첫 프레임, 투명 배경.
- sprites/<state>_sheet.png: 256×256 프레임 8열 스프라이트 시트, 행 우선. 마지막 행 빈 칸 제외.
- manifest.json: 상태별 프레임 수, 크기, 경로, 프레임 시간.
- integration.html: 최소 HTML 연결 예제.

## 상태
| ID | 의미 | 반복 주기 |
|---|---|---|
| idle | 대기, 눈 깜빡임과 호흡 | 3.6s |
| greet | 인사, 손 흔들기 | 2.4s |
| listen | 듣기, 귀 기울이기 | 2.4s |
| think | 생각하기, 고개 갸우뚱 | 3.2s |
| work | 업무, 미니 태블릿 | 2.4s |
| guide | 방향 가리키기 | 2.4s |
| success | 완료, 점프 | 2.2s |
| error | 막힘, 당황 | 3s |
| sleep | 휴식, 담요 | 4.2s |

## 가장 쉬운 연결: 이미지 파일 교체
Electron/React/HTML 환경에서 image 태그의 src를 `animations/idle.webp`로 지정하고, 상태 이벤트에 따라 파일명을 바꾸면 됩니다. 애니메이션 WebP 지원이 없는 구형 환경에서는 PNG 스프라이트와 manifest의 프레임 정보를 사용하세요.

## 지연 없는 Canvas 연결
```html
<canvas id="assistant" width="256" height="256"></canvas>
<script src="src/cemong.js"></script>
<script>
  const pet = new CEmong.Mascot(document.getElementById("assistant"), {
    state: "idle",
    shadow: false
  });
  pet.setState("greet");
  // 실제 작업이 시작되면:
  pet.setState("work");
  // 작업 결과가 확인된 후 success, 에러가 확인된 후 error.
  // 해제 시 pet.destroy();
</script>
```
React의 ref로 canvas를 전달하고 useEffect에서 생성/cleanup 하면 됩니다. 화면에 보이지만 않았을 때는 setPaused(true)로 렌더링 연산을 멈추세요.

## LLM/Agent 연결 권장
사용자 입력 대기 idle / 음성 캡처 활성 및 동의 listen / 추론 중 think / 실제 Tool 실행 work / UI 안내 guide / 결과 검증 후 success / 실패 error / 휴식 sleep.
캐릭터 상태는 프로그램의 실행 이벤트가 변경하며, LLM이 완료 여부를 확정하지 않도록 하는 것을 권장합니다.
사용자와의 대화는 친근한 반말 또는 친근한 존댓말, 고객 문서 산출물은 전문적인 문체로 별도 설정하세요.

## 사내 적용
이 팩은 외부 API, 사운드, OS 권한, 사용자 추적, 화면 캡처, 데이터 송신을 전혀 구현하지 않습니다. 캐릭터/애니메이션만 포함합니다. 실제 에이전트, 오버레이 창, 사내 LLM 연동은 별도로 개발 및 승인해야 합니다. WebP는 현대 Chromium/Electron 환경에서 사용하기 좋으며 실제 사내 실행 환경은 검증해야 합니다.
