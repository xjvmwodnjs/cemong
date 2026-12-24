'use strict';
// 읽은 화면을 AI가 볼 글로 바꾼다. 처음에는 전부, 다음부터는 바뀐 것만 보여 줘서 빠르고 덜 헷갈리게 한다.
const KIND = { Button: '단추', SplitButton: '단추', Edit: '입력칸', Document: '글쓰는 곳', ComboBox: '고르는 칸', MenuItem: '메뉴', TabItem: '탭', CheckBox: '체크', Hyperlink: '링크', ListItem: '목록 항목', TreeItem: '폴더 항목', RadioButton: '하나 고르기', DataItem: '표 줄', Spinner: '숫자칸', Slider: '막대' };
const STATE = { on: '켜짐', selected: '선택됨', open: '펼쳐짐' };
const MAX_LINES = 130;
const MAX_TEXT = 3000;

function line(i) {
  const state = i.state === 'off' && i.type === 'CheckBox' ? '꺼짐' : STATE[i.state];
  const note = [state, !i.enabled && '못 누름', i.password && '비밀번호, 건드리지 않음'].filter(Boolean).join(', ');
  return `#${i.id} [${KIND[i.type] || '누를 수 있는 글'}] ${i.name || (i.code ? `(이름 없음: ${i.code})` : '(이름 없음)')}${i.value ? ` = ${i.value}` : ''}${note ? ` (${note})` : ''}`;
}
const clip = (list, max) => { const out = []; let used = 0; for (const t of list) { used += t.length + 3; if (used > max) { out.push('…'); break; } out.push(t); } return out; };

function full(s) {
  return [`창: ${s.title}`, s.windows?.length && `위에 뜬 창: ${s.windows.join(' / ')}`,
    ...s.items.slice(0, MAX_LINES).map(line), (s.more || s.items.length > MAX_LINES) && '(더 있음. scroll로 넘기거나 이름으로 찾을 것)',
    s.text.length && `보이는 글: ${clip(s.text, MAX_TEXT).join(' | ')}`].filter(Boolean).join('\n');
}
function describe(s, before) {
  if (!before) return full(s);
  const old = new Map(before.items.map((i) => [i.id, line(i)]));
  const changed = s.items.filter((i) => old.get(i.id) !== line(i));
  const here = new Set(s.items.map((i) => i.id));
  const gone = before.items.filter((i) => !here.has(i.id));
  if (changed.length + gone.length > 25 && changed.length + gone.length > s.items.length * 0.4) return full(s);
  const had = new Set(before.text); const has = new Set(s.text);
  const fresh = s.text.filter((t) => !had.has(t)); const left = before.text.filter((t) => !has.has(t));
  const out = [s.title !== before.title && `창 제목: ${s.title}`, s.windows?.length && `위에 뜬 창: ${s.windows.join(' / ')}`,
    changed.length && `바뀌었거나 새로 생긴 것:\n${changed.map(line).join('\n')}`,
    gone.length && `사라진 것: ${gone.slice(0, 30).map((i) => `#${i.id} ${i.name}`).join(', ')}`,
    fresh.length && `새로 보이는 글: ${clip(fresh, MAX_TEXT).join(' | ')}`,
    left.length && `안 보이게 된 글: ${clip(left, 600).join(' | ')}`].filter(Boolean);
  return out.length ? `${out.join('\n')}\n(나머지는 아까와 같음)` : '화면은 아까와 같음';
}
module.exports = { describe, line };
