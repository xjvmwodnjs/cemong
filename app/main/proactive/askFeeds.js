'use strict';
// 말풍선 버튼에 "어떤 자료에 대해 묻는지"를 함께 싣는다. 제목이나 "방금 먹인"이라는 말로 다시 찾으면 여러 개일 때 빠뜨린다.
const MAX = 10;
const askFeeds = (feeds, text, label) => ({ id: `ask_feed:${feeds.slice(0, MAX).map((f) => f.id).join(',')}|${text}`, label });
function splitAsk(value) {
  const at = String(value).indexOf('|');
  return at < 0 ? [[], String(value)] : [value.slice(0, at).split(',').filter(Boolean), value.slice(at + 1)];
}
module.exports = { askFeeds, splitAsk };
