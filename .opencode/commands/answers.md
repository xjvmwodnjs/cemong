---
description: 사람이 알려줘야 하는 것을 묻고 받아 적는다
agent: planner
---
`work.cmd people`을 돌리고, 아직 답이 없는 질문을 카드 순서대로 다섯 개까지만 쉬운 말로 물어봐 줘. 내가 답하면 `align/맞춤표.txt`에 맞는 칸이 있는 것은 거기에(없으면 `align.cmd show`가 맞춤표를 만들어), 나머지는 `work/answers/(카드 번호).md`의 "답:" 뒤에 그대로 옮겨 적어. 맞춤표를 고쳤으면 `align.cmd show`로 틀린 칸이 없는지 보고, 설정 파일로 만드는 것(`align.cmd apply`)은 나에게 물어봐. 모른다고 한 것은 비워 두고, 담당자에게 보낼 글이 필요하면 `align.cmd ask`로, 정식 신청서가 필요하면 `align.cmd forms`로 만들어 줘. 비밀번호와 키는 받지 마. 카드: $ARGUMENTS
