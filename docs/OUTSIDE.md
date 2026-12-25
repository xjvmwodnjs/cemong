# 회사 밖에서 틀 고치기

사내 AI가 고치기 어려운 틀의 고장을, 회사 밖의 PC에서 외부 AI(Claude 등)로 고치는 순서입니다. 밖으로 나온 것은 신고서 한 장뿐이고, 안으로 들어가는 것은 틀 파일뿐입니다.

```
회사 안                                     회사 밖
core.cmd report  → 신고서 한 장  →  core.cmd read 신고서.txt → 외부 AI가 고침 → 시험
core.cmd update  ← 틀 꾸러미+지문 ←  node scripts/package.js --core
```

## 밖에 두지 않는 것

이 저장소에는 회사 이름, 주소, 자료, 화면 사진, 사내 코드(`site/`), 맞춤표가 들어오지 않습니다. 외부 AI에게 주어도 되는 것은 이 저장소와 신고서뿐입니다. 더 알아야 할 것이 있으면 회사 안에서 `core.cmd shape`로 뽑은 자료의 모양이나, "세 번 중 두 번 난다" 같은 말로만 받습니다.

신고서와 모양도 회사의 반출 절차를 거친 것만 씁니다.

## 순서

1. 신고서의 판과 같은 커밋인지 봅니다. `core.cmd read 신고서.txt` 의 첫 줄이 알려 줍니다.
2. `core.cmd read 신고서.txt > tmp\할일.md` 로 적힌 자리의 코드가 붙은 글을 만듭니다.
3. 이 저장소에서 Claude Code를 열고 이렇게 말합니다.

   > tmp\할일.md를 읽고 고쳐 줘. 먼저 같은 고장을 내는 시험을 만들고, 실패하는 것을 본 다음 고쳐.

4. 고친 뒤 확인합니다. `test.cmd`가 모두 통과해야 하고, `tests/site.test.js`(사내 것과의 약속)를 고쳤다면 되돌리고 다른 길을 찾습니다.
5. 판 번호(`package.json`의 `version`)를 올리고 `docs/CHANGES.md`에 한 줄을 적습니다.
6. 바뀐 파일만 담은 꾸러미를 만듭니다. 전에 보낸 키트의 `kit-manifest.json`을 하나 가지고 있어야 합니다.

   ```
   node scripts/package.js --core --since=(그 키트의 kit-manifest.json)
   ```

   `dist\CEmong_Core` 폴더와 담긴 파일 이름, 지문이 나옵니다. 회사에서 눈으로 살펴볼 것은 이 파일들뿐입니다. 지난 판이 무엇인지 모르면 `--since` 없이 틀 전체를 만듭니다.
7. 지문은 꾸러미와 다른 길로 알려 줍니다(종이에 적거나 따로 말하기). 회사 안에서는 `core.cmd update (꾸러미.zip) (지문)` 처럼 지문을 함께 적어야 들어가고, 다르면 들어가지 않습니다.

## 신고서만으로 모자랄 때

- 틀의 줄 번호가 있으면 대개 그것으로 충분합니다.
- 내 PC에서는 되는데 회사에서만 안 된다면 PC의 처음 값부터 맞춰 봅니다. 개발 도구가 시험을 돌리면서 제한을 풀어 두기도 합니다. Claude Code의 셸에는 `PSExecutionPolicyPreference=Bypass`가 켜져 있어, 보통 PC에서 막히는 PowerShell 파일이 그 안에서는 됩니다. 그 변수를 지우고 시험을 돌립니다.
- "흔적"은 마지막 동작의 순서입니다. `screen do=type ok=false code=missing`이면 적으려던 칸을 다시 찾지 못한 것입니다. `code`의 뜻은 `app/main/computer/task.js`의 `SAY`에 있습니다.
- 사내 응답을 못 읽은 것이면 모양을 받아 `core.cmd sample 모양.json`으로 지어낸 자료를 만들고, 그것으로 시험을 만듭니다.
- 사내 코드 줄이 "(사내 코드)"로 끼어 있으면 틀이 사내 코드에 준 값이 약속(`docs/SITE.md`, `docs/FEATURES.md`)과 같은지부터 봅니다. 같다면 사내 쪽 일이므로 그렇게 알려 줍니다.
