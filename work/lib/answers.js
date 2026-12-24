'use strict';
// 사람만 아는 값(주소, 담당자 답변, 승인)을 카드마다 한 파일에 받는다. 다 채워지면 카드가 열린다.
const fs = require('node:fs');
const path = require('node:path');

const fileOf = (card, root) => path.join(root, 'work', 'answers', `${card.id}.md`);

function form(card, root) {
  const file = fileOf(card, root);
  if (!card.human?.length || fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [`# ${card.id} ${card.title}`, '', '"답:" 뒤에 적어 주세요. 여러 줄도 됩니다. 해당 없으면 "없음"이라고 적어요.', '비밀번호, 키, 토큰은 적지 않습니다. 앱 설정의 비밀 칸에 직접 넣어 주세요.', '',
    ...card.human.flatMap((q, i) => [`## ${i + 1}. ${q}`, '답:', ''])].join('\n'));
}

function read(card, root) {
  let text = '';
  try { text = fs.readFileSync(fileOf(card, root), 'utf8').replace(/\r\n/g, '\n'); } catch { /* 아직 파일이 없으면 모두 빈칸 */ }
  const parts = new Map(text.split(/^## /m).slice(1).map((p) => { const m = /^(\d+)\.[^\n]*\n([\s\S]*)$/.exec(p); return m ? [Number(m[1]), m[2].replace(/^\s*답:/, '').trim()] : [0, '']; }));
  return (card.human || []).map((q, i) => ({ q, a: parts.get(i + 1) || '' }));
}
const missing = (card, root) => read(card, root).filter((x) => !x.a).map((x) => x.q);
module.exports = { form, read, missing, fileOf };
