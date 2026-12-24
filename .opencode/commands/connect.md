---
description: 사내 시스템 하나를 연결한다 (예: /connect C04)
agent: worker
---
사내 연결 카드를 해 줘. 카드 번호: $ARGUMENTS

`docs/ALIGN.md`를 먼저 읽는다. API 문서 파일이 있으면 `align.cmd api 문서.json`으로 기능을 보고, 답을 `align/맞춤표.txt`에 적은 뒤 `align.cmd show`로 바뀔 것을 나에게 보여주고 `align.cmd apply`를 한다. 말로 된 설명서뿐이면 `docs/INTEGRATIONS.md`를 읽고 `connections.json`에 직접 적는다. 코드는 고치지 않는다. 형식 확인이 끝나면 `work.cmd try (도구 이름) 이름=값 이름=값`으로 결과의 모양을 보고 맞춘다. 자동으로 가져오기는 `align.cmd fit (연결 이름)`이 칸을 맞춘다. 앱에서 연결을 켜고 로그인하는 일과 앱을 끄는 일은 나에게 부탁해 줘.
