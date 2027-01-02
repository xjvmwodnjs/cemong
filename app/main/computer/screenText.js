'use strict';
// 읽은 화면을 AI가 볼 글로 바꾼다. 처음에는 전부, 다음부터는 바뀐 것만 보여 줘서 빠르고 덜 헷갈리게 한다.
const KIND = { Button: '단추', SplitButton: '단추', Edit: '입력칸', Document: '글쓰는 곳', ComboBox: '고르는 칸', MenuItem: '메뉴', TabItem: '탭', CheckBox: '체크', Hyperlink: '링크', ListItem: '목록 항목', TreeItem: '폴더 항목', RadioButton: '하나 고르기', DataItem: '표 줄', Spinner: '숫자칸', Slider: '막대' };
const STATE = { on: '켜짐', selected: '선택됨', open: '펼쳐짐' };
const { tables } = require('./tables');
const MAX_LINES = 130;
const MAX_TEXT = 3000;

function line(i) {
  const state = i.state === 'off' && i.type === 'CheckBox' ? '꺼짐' : STATE[i.state];
  const note = [state, !i.enabled && '못 누름', i.password && '비밀번호, 건드리지 않음'].filter(Boolean).join(', ');
  return `#${i.id} [${i.seen ? '보이는 글' : KIND[i.type] || '누를 수 있는 글'}] ${i.name || (i.code ? `(이름 없음: ${i.code})` : '(이름 없음)')}${i.value ? ` = ${i.value}` : ''}${note ? ` (${note})` : ''}`;
}
const clip = (list, max) => { const out = []; let used = 0; for (const t of list) { used += t.length + 3; if (used > max) { out.push('…'); break; } out.push(t); } return out; };

// 도구 모음은 이름만 한 줄로. 오피스의 위쪽 메뉴 백여 개가 정작 볼 것을 밀어내지 않게 한다.
const bars = (s) => [...new Map(s.items.filter((i) => i.bar && i.name && i.enabled && !/^(?:추가 옵션|More Options?)$/.test(i.name)).map((i) => [i.name, i])).values()].map((i) => `${i.name} #${i.id}`);
const crowded = (s) => s.items.filter((i) => i.bar).length > 25;
const own = (s) => { const few = !crowded(s); return s.items.filter((i) => !i.grid && (!i.bar || few)); };
// 한 줄에 나란히 놓인 글은 한 줄로. 표로 만들지 않고 모양만 맞춘 화면도 읽을 수 있다.
function rows(s, list = s.text) {
  if (!s.spots?.length || list !== s.text) return clip(list, MAX_TEXT).join(' | ');
  const out = []; let last = null;
  list.forEach((t, n) => { const r = s.spots[n]; const mid = (r[1] + r[3]) / 2; if (last && mid > last[1] && mid < last[3] && r[0] >= last[2] - 2) out[out.length - 1] += ` | ${t}`; else out.push(t); last = r; });
  return `\n${clip(out, MAX_TEXT).join('\n')}`;
}
const drawn = (s) => tables(s).map((t) => `${t.title}\n${t.lines.join('\n')}`);

function full(s) {
  const items = own(s); const tools = crowded(s) ? bars(s) : [];
  return [`창: ${s.title}`, s.windows?.length && `위에 뜬 창: ${s.windows.join(' / ')}`,
    ...drawn(s), ...items.slice(0, MAX_LINES).map(line), (s.more || items.length > MAX_LINES) && '(더 있음. scroll로 넘기거나 이름으로 찾을 것)',
    tools.length && `도구 모음: ${clip(tools, 800).join(', ')}`,
    s.text.length && `보이는 글: ${rows(s)}`].filter(Boolean).join('\n');
}
function describe(s, before) {
  if (s.seen) {
    const seen = s.items.filter((i) => i.seen);
    return [`창: ${s.title}`, '글자 인식으로 읽은 화면이라 칸과 단추를 가려내지 못했어. 적을 때는 칸의 이름을 target으로 써 줘.',
      ...seen.slice(0, MAX_LINES).map(line), seen.length > MAX_LINES && '(더 있음. scroll로 넘기거나 이름으로 찾을 것)'].filter(Boolean).join('\n');
  }
  if (before?.seen) return full(s);
  if (!before) return full(s);
  const [items, was] = [own(s), own(before)];
  const old = new Map(was.map((i) => [i.id, line(i)]));
  const changed = items.filter((i) => old.get(i.id) !== line(i));
  const here = new Set(items.map((i) => i.id));
  const gone = was.filter((i) => !here.has(i.id));
  if (changed.length + gone.length > 25 && changed.length + gone.length > items.length * 0.4) return full(s);
  const oldLines = new Set(tables(before).flatMap((t) => t.lines));
  const grids = tables(s).map((t) => ({ ...t, fresh: t.lines.slice(1).filter((l) => !oldLines.has(l)) })).filter((t) => t.fresh.length || !oldLines.has(t.lines[0]));
  const had = new Set(before.text); const has = new Set(s.text);
  const fresh = s.text.filter((t) => !had.has(t)); const left = before.text.filter((t) => !has.has(t));
  const out = [s.title !== before.title && `창 제목: ${s.title}`, s.windows?.length && `위에 뜬 창: ${s.windows.join(' / ')}`,
    changed.length && `바뀌었거나 새로 생긴 것:\n${changed.map(line).join('\n')}`,
    gone.length && `사라진 것: ${gone.slice(0, 30).map((i) => `#${i.id} ${i.name}`).join(', ')}`,
    ...grids.map((t) => `${t.title}에서 바뀐 줄\n${[t.lines[0], ...t.fresh].join('\n')}`),
    fresh.length && `새로 보이는 글: ${clip(fresh, MAX_TEXT).join(' | ')}`,
    left.length && `안 보이게 된 글: ${clip(left, 600).join(' | ')}`].filter(Boolean);
  return out.length ? `${out.join('\n')}\n(나머지는 아까와 같음)` : '화면은 아까와 같음';
}
module.exports = { describe, line };
