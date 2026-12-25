'use strict';
// 엑셀처럼 칸마다 이름(B3)이 있는 표에 여러 칸을 한 번에 적는다. 무엇을 어디에 적을지 여기서 모두 정하고 나서 적기 시작한다.
const { ADDRESS } = require('./tables');
const guard = require('./guard');
const MAX = 400;

const toNumber = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const toLetters = (n) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

// → { cells: [{ item, text }], next: 화면 밖이라 남은 첫 칸, left: 남은 줄 수 } 또는 { problem, refused }
function plan(screen, target, text) {
  const start = String(target ?? '').trim().toUpperCase();
  if (!ADDRESS.test(start)) return { problem: 'cells의 target은 시작할 칸의 이름(예: A2)이어야 해. 이런 표가 아니면 type으로 한 칸씩 적을 것.' };
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(start); const [col, row] = [toNumber(letters), Number(digits)];
  const rows = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map((l) => l.split('\t').map((c) => c.trim()));
  if (rows.reduce((n, r) => n + r.length, 0) > MAX) return { problem: `한 번에 ${MAX}칸까지만 채울 수 있어. 나눠서 할 것.` };
  const here = new Map(screen.items.filter((i) => i.cell).map((i) => [i.name, i]));
  const cells = []; const taken = [];
  for (const [r, line] of rows.entries()) {
    const spots = line.map((t, c) => ({ name: `${toLetters(col + c)}${row + r}`, text: t })).filter((s) => s.text);
    if (spots.some((s) => !here.has(s.name))) {
      if (!cells.length) return { problem: `지금 화면에 ${spots.find((s) => !here.has(s.name)).name} 칸이 없어. scroll로 보이게 한 다음 다시 할 것.` };
      return done({ cells, taken, next: `${letters}${row + r}`, left: rows.length - r });
    }
    for (const s of spots) {
      const item = here.get(s.name); const no = guard.refuseWrite(item, s.text);
      if (no) return { problem: `${s.name}: ${no}`, refused: true };
      if (item.value && item.value !== s.text) taken.push(`${s.name}("${item.value.slice(0, 20)}")`);
      if (item.value !== s.text) cells.push({ item, text: s.text });
    }
  }
  return done({ cells, taken, next: '', left: 0 });
}
const done = ({ taken, ...rest }) => (taken.length ? { problem: `이미 글이 있는 칸이 있어서 아무것도 적지 않았어: ${taken.slice(0, 8).join(', ')}${taken.length > 8 ? ` 외 ${taken.length - 8}칸` : ''}. 덮어써도 되는지 사용자에게 물어보고, 된다고 하면 그 칸은 type으로 적을 것.` } : rest);
module.exports = { plan };
