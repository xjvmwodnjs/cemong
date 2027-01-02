'use strict';
// 들어온 글 하나를 저장할 모양으로 다듬는다. 계산만 하고 저장은 feed.js가 한다. 큰 파일은 같은 코드를 worker.js가 따로 돌린다.
const { extractText } = require('./text');
const { clean } = require('../privacy/clean');
const { isPrivate, cleanMeta, fingerprint, sourceName } = require('../privacy/intake');

const KEEP = 200000; // 저장하는 본문의 길이. store/db.js도 여기서 자른다

/* 순서: 사적인 자료면 안 받는다 → 메일 머리글의 이름을 배운다 → 개인정보를 뺀다 → 글자만 남긴다.
   원본 파일, 첨부, 받는 사람, 메일 주소, 파일이 있던 자리는 남기지 않는다. */
function digest({ text, title, source, kind, meta = {}, sealed = false }, privacy = {}) {
  if (isPrivate({ title, text })) return { private: true };
  const options = { ...privacy, own: [] };
  const known = clean([meta.from, meta.to, meta.cc].filter(Boolean).join('\n'), { ...options, label: true }).names;
  // 제목과 본문을 함께 봐야 같은 사람이 같은 표시([이름A])가 된다.
  const head = String(title).replace(/\s*[\r\n]+\s*/g, ' ');
  const both = clean(`${head}\n${text}`, { ...options, known });
  const cut = both.text.indexOf('\n');
  const body = both.text.slice(cut + 1).trim();
  const about = cleanMeta(meta, { name: options.me, options });
  // 자동으로 가져온 것은 원본 번호까지 본다. "확인했습니다"처럼 본문이 같은 다른 메일을 하나로 여기지 않기 위해서다.
  // 문서 보안을 거쳐 읽은 것은 따로 센다. 나중에 보안을 푼 파일을 주면 표시 없는 자료로 담긴다.
  const hash = fingerprint(about, body, both.text.slice(0, cut)) + (sealed ? '-sealed' : '');
  // 거르기는 글 전체로 끝냈으므로(뒤쪽에서 알아본 이름도 앞에서 가린다) 저장할 만큼만 넘긴다.
  return { hits: both.hits, feed: { text: body.slice(0, KEEP), title: both.text.slice(0, cut), source: clean(sourceName(source), options).text, kind, meta: { ...about, hash, ...(sealed ? { sealed: true } : {}) } } };
}

// work: { file, read, privacy } 또는 { input, privacy }. bytes는 회사의 길로 대신 읽어 준 파일(sealed.js), plain이면 그 파일에서 글만 뽑은 것
function work({ file, bytes, plain = false, read, input, privacy }) {
  if (input) return digest(input, privacy);
  const result = extractText(file, bytes ? { ...read, bytes, plain } : read);
  if (!result.ok) return { error: result.error, ...(result.sealed ? { sealed: true } : {}), ...(result.unsure ? { unsure: true } : {}) };
  const found = { title: result.title, kind: result.kind, meta: result.meta, text: result.text.trim(), source: file, ...(bytes ? { sealed: true } : {}) };
  // 그림을 마저 읽어야 하면 저장하지 않고 돌려준다. 사적인 자료는 그림을 보기 전에 거른다.
  if (!result.looks) return digest(found, privacy);
  return isPrivate(found) ? { private: true } : { looks: result.looks, raw: found };
}
module.exports = { work };
