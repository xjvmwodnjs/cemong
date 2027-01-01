# 사내에서 만든 것을 두는 곳

이 폴더 안은 회사의 것입니다. 틀을 새 판으로 바꿔도(`core.cmd update`) 이 폴더는 그대로 있고, 회사 밖으로 나가는 고장 신고서(`core.cmd report`)에도 이 폴더의 내용은 들어가지 않습니다.

| 만들 것 | 두는 곳 |
|---|---|
| 새 기능 | `site/features/(이름)/feature.js` |
| 우리 팀 업무 묶음 | `site/packs/(이름)/pack.js` |
| 우리 팀 낱말(바로 답하는 말, 사람만 누르는 단추, 프로그램 별명, 빈칸 채우는 말) | `site/words.json` |
| 팀이 함께 쓸 외운 일(화면에서 하는 순서) | `site/learned.json` |
| 우리 팀 지시문 | `site/prompt.txt` |
| 업무 시스템(과제, VOC)에 올리는 맞춤표 | `site/crm.json`(`crm.cmd start`가 만들어 줌) |
| 자주 가는 사이트의 이름과 주소 | `site/web.json` |
| 업데이트할 때 함께 띄울 우리 팀 소식 | `site/news.json` |
| 넘겨줄 때 필요한, 사람만 아는 것 | `site/handover.json`(`handover.cmd note`가 적어 줌) |
| 급해서 고친 틀의 기록 | `site/fixes/`(`core.cmd fix "까닭"`이 적어 줌) |
| 새 파일 형식 읽기 | `site/connectors/(이름).js` |
| 위의 것들의 시험 | `site/tests/(이름).test.js` |

이 밖의 파일은 틀입니다. 먼저 위의 자리로 되는지 보고, 급해서 틀을 고쳤으면 `core.cmd fix "까닭"`으로 적어 둡니다. 자세한 약속은 `docs/SITE.md`에 있습니다.
