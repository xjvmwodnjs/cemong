'use strict';

const { openScreen } = require('../computer/direct');
const { webAhead } = require('./webAhead');
const { run: readFeed } = require('./tools/feed').find((tool) => tool.name === 'feed_read');
const recentReference = /방금\s*(?:먹인|준|넣은|들어온)|아까\s*(?:먹인|준|넣은)|(?:^|\s)(?:이\s*자료|첨부(?:한|된)?\s*자료|첨부(?:파일|를|는|가|의)?)(?=$|[\s,.?!]|[를는가의])/;
const MAX_FEEDS = 10;
const generic = new Set(['자료', '문서', '첨부', '파일', '보고서', '메일', '회의', '정리', '요약', '내용', '계획', '회의록', '업무', '일정', '텍스트']);
const words = (text) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
const particle = /^(?:은|는|이|가|을|를|의|도|만|에|에서|으로|로|하고|와|과|부터|까지)$/;

// "일정.eml"처럼 파일 이름을 그대로 말했으면 짧거나 흔한 낱말이어도 그 자료다. "월간일정.eml"의 뒷부분은 아니다.
const fileNames = /[\p{L}\p{N}_()[\]-]+\.[a-z0-9]{1,5}(?![a-z0-9])/giu;
function named(title, text) {
  if (!/\.[a-z0-9]{1,5}$/i.test(title)) return false;
  const [name, said] = [title.toLowerCase(), text.toLowerCase()];
  for (let at = said.indexOf(name); at >= 0; at = said.indexOf(name, at + 1)) {
    if (!/[\p{L}\p{N}_-]$/u.test(said.slice(0, at)) && !/^[a-z0-9]/.test(said.slice(at + name.length))) return true;
  }
  return false;
}

function titleScore(title, question) {
  const titleWords = words(title.replace(/\.[a-z0-9]{1,5}$/i, ''));
  const equal = (word, term) => word === term || (word.startsWith(term) && particle.test(word.slice(term.length)));
  const terms = [...new Set(titleWords.filter((term) => term.length >= 2 && !generic.has(term) && /\p{L}/u.test(term)))];
  if (!terms.length) return 0;
  const first = question.findIndex((word, i) => titleWords.every((term, j) => {
    const part = question[i + j] || '';
    return j === titleWords.length - 1 ? equal(part, term) : part === term;
  }));
  if (first >= 0 && (titleWords.length > 1 || terms[0].length >= 3)) return 100 + titleWords.length;
  const matches = terms.filter((term) => question.some((word) => equal(word, term))).length;
  return matches >= 2 && matches * 2 >= terms.length ? matches : 0;
}

function selectIds(feeds, text, feedIds) {
  if (Array.isArray(feedIds) && feedIds.length) return [...new Set(feedIds.slice(0, MAX_FEEDS).filter((id) => typeof id === 'string' && id))];
  if (recentReference.test(text)) return feeds.list({ limit: /들을|들에|들의|들은|각각|모두|전부/.test(text) ? 3 : 1, brief: true }).map((f) => f.id);
  const said = text.slice(0, 4000);
  const question = words(said);
  if (!question.length) return [];
  const candidates = new Map(feeds.list({ limit: 50, brief: true }).map((f) => [f.id, f]));
  const searches = [...new Set(question.filter((term) => term.length >= 3 && !generic.has(term)))].slice(0, 6);
  for (const term of [...new Set(said.match(fileNames) || [])].slice(0, 6).concat(searches)) {
    for (const f of feeds.list({ query: term, limit: 10, brief: true })) candidates.set(f.id, f);
  }
  return [...candidates.values()].map((f) => ({ id: f.id, score: named(f.title, said) ? 200 : titleScore(f.title, question) }))
    .filter((f) => f.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map((f) => f.id);
}

async function part(feed, text) {
  // feed_read를 통해 같은 태그 이스케이프를 적용한다.
  const { data } = await readFeed({ id: feed.id }, { store: { feeds: { get: () => ({ ...feed, text }) } } });
  return data.slice(0, data.lastIndexOf('\n'));
}

async function packFeed(feed, budget) {
  const blocks = [];
  const frame = (await part(feed, '')).length;
  const marker = (offset) => '\n뒤가 더 있음, feed_read offset=' + offset;
  let offset = 0;
  do {
    const overhead = frame + (blocks.length ? 1 : 0);
    const room = budget - overhead;
    if (room < 0) break;
    const remaining = feed.text.length - offset;
    let count = Math.min(8000, remaining, room);
    if (count < remaining) count = Math.min(count, room - marker(offset + count).length);
    // 닫는 태그와 이어 읽을 위치를 보존하면서 UTF-16 문자를 통째로 자른다.
    if (count > 0 && /[\uD800-\uDBFF]/.test(feed.text[offset + count - 1])) count -= 1;
    if (count <= 0 && remaining) break;
    const block = await part(feed, feed.text.slice(offset, offset + count));
    blocks.push(block);
    budget -= overhead + count;
    offset += count;
  } while (offset < feed.text.length);
  return blocks.length ? blocks.join('\n') + (offset < feed.text.length ? marker(offset) : '') : '';
}

// 복사하거나 고른 글(clip)은 저장하지 않고 이번 말에만 붙인다. 남이 쓴 글일 수 있어 자료와 똑같이 감싼다.
async function clipBlock(clip, budget) {
  const title = '복사하거나 고른 글';
  const frame = (await part({ id: 'clipboard', title }, '')).length + 30;
  const room = budget - frame;
  if (!clip || room <= 0) return '';
  let used = '';
  for (let at = 0; at < Math.min(room, clip.length); at += 8000) used += `${used && '\n'}${await part({ id: 'clipboard', title }, clip.slice(at, Math.min(room, at + 8000)))}`;
  return clip.length > room ? `${used}\n(뒤는 길어서 잘렸음)` : used;
}

async function gather({ store, config, text, feedIds, clip = '' }) {
  const feeds = store.feeds;
  let budget = Math.min(24000, Math.floor(config.llm.maxContextChars * 0.4));
  const pasted = await clipBlock(clip, budget);
  budget -= pasted.length;
  if (clip || config.capabilities?.feed !== true || !feeds || !(budget > 0)) return { context: pasted, pasted, sources: [] };
  const selected = selectIds(feeds, text, feedIds).map((id) => feeds.get(id)).filter(Boolean);
  const blocks = [];
  const sources = [];
  for (const [index, feed] of selected.entries()) {
    const block = await packFeed(feed, Math.floor(budget / (selected.length - index)));
    if (!block) continue;
    blocks.push(block);
    sources.push({ id: feed.id, title: feed.title });
    budget -= block.length + 2;
  }
  return { context: blocks.join('\n\n'), pasted: '', sources };
}

// 자료와 함께, 말에 나온 창도 미리 읽어 싣는다(computer/direct.js). 전에 해낸 웹 일이면 그 페이지까지 가서 읽어 온다(webAhead.js).
// guide는 우리가 적는 안내라 "남이 쓴 글"로 세지 않는다.
async function prefetch(p) {
  const [got, seen, web] = await Promise.all([gather(p), openScreen({ ctx: p.ctx, config: p.config, computer: p.ctx?.computer, text: p.text }), p.clip ? { context: '', guide: '' } : webAhead(p.ctx)]);
  const join = (a) => [a, seen, web.context].filter(Boolean).join('\n\n');
  return { ...got, ...(web.guide && { guide: web.guide }), ...(seen || web.context ? { context: join(got.context), pasted: join(got.pasted) } : {}) };
}

module.exports = { prefetch };
