'use strict';
const { glance } = require('../ingest/glance');
// 말풍선 버튼에 "어떤 자료에 대해 묻는지"를 함께 싣는다. 제목이나 "방금 먹인"이라는 말로 다시 찾으면 여러 개일 때 빠뜨린다.
const MAX = 10;
const askFeeds = (feeds, text, label) => ({ id: `ask_feed:${feeds.slice(0, MAX).map((f) => f.id).join(',')}|${text}`, label });
function splitAsk(value) {
  const at = String(value).indexOf('|');
  return at < 0 ? [[], String(value)] : [value.slice(0, at).split(',').filter(Boolean), value.slice(at + 1)];
}
// 자료를 막 먹었을 때의 말풍선
function fedNotice(results, lines) {
  const title = String(results[0].feed.title).slice(0, 30);
  const dup = results.length === 1 && results[0].duplicate;
  const seen = results.length === 1 && !dup ? glance(results[0].feed) : null; // 할 일이 보이면 그것부터 말해 준다. AI를 부르지 않는다
  return { event: 'feed_added', ttlMs: 15000, text: dup ? lines.duplicate(title) : lines.feed(), note: [seen && lines.glance(seen), lines.removed(results.reduce((n, r) => n + (r.removed || 0), 0)), lines.sealed(results), lines.unseen(results)].filter(Boolean).join(' '),
    actions: [...(seen?.todos.length ? [{ id: `feed_todos:${results[0].feed.id}`, label: `할 일 ${seen.todos.length}개 담기` }] : []), askFeeds(results.map((r) => r.feed), results.length > 1 ? '이 자료들을 각각 한 줄로 요약하고 내가 할 일을 뽑아줘' : '이 자료를 요약하고 내가 할 일을 뽑아줘', '요약해 줘'),
      ...(results.length > 1 || seen?.todos.length ? [] : [{ id: 'open_chat', label: '물어볼래' }])] };
}
module.exports = { askFeeds, splitAsk, fedNotice };
