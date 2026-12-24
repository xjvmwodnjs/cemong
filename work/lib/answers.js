'use strict';
// 사람만 아는 값(주소, 담당자 답변, 승인)을 카드마다 한 파일에 받는다. 다 채워지면 카드가 열린다.
// 맞춤표(align/맞춤표.txt)에 이미 적은 것은 다시 묻지 않는다. 카드의 align이 어느 칸인지 알려 준다.
const fs = require('node:fs');
const path = require('node:path');
const { readSheet, FILE } = require('../../scripts/align/sheet');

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
  const sheet = card.align ? sheetOf(root) : null;
  return (card.human || []).map((q, i) => ({ q, a: parts.get(i + 1) || (sheet ? fromSheet(sheet, card.align[i]) : '') }));
}

function sheetOf(root) { try { return readSheet(root); } catch { return null; } }
// 앞의 칸이 채워져 있어야 답으로 친다. 뒤의 칸들은 있으면 함께 보여 준다. 읽지 못한 값(고칠 것)은 답이 아니다.
function fromSheet(sheet, places) {
  const cells = String(places || '').split('+').map((x) => x.trim()).filter(Boolean).map((p) => { const i = p.lastIndexOf('/'); const [name, key] = [p.slice(0, i), p.slice(i + 1)]; return { key, text: sheet.values[name]?.[key] === undefined ? '' : sheet.raw[name][key] }; });
  if (!cells.length || !cells[0].text) return '';
  return `${cells.filter((c) => c.text).map((c) => (cells.length > 1 ? `${c.key}: ${c.text}` : c.text)).join(', ')} (${FILE.replace(/\\/g, '/')})`;
}
const missing = (card, root) => read(card, root).filter((x) => !x.a).map((x) => x.q);
module.exports = { form, read, missing, fileOf };
