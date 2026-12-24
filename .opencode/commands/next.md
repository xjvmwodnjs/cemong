---
description: 다음 작업 카드를 끝까지 한다 (번호를 적으면 그 카드)
agent: worker
---
작업 카드 한 장을 끝까지 해 줘. 카드 번호: $ARGUMENTS

번호가 비어 있으면 `work.cmd next`, 있으면 `work.cmd start (번호)`로 시작한다. `work.cmd check`가 모두 통과한 뒤 `work.cmd done`까지 하고 멈춘다.
