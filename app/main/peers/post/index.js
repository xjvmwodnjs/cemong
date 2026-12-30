'use strict';
/* 우편함의 약속. 공유 폴더(folder.js)와 과제 저장 서버(api.js)가 이 일들을 채운다. 글은 모두 봉한 것(seal.js)이라 우편함은 내용을 모른다.
     check() -> {ok, error}          연결되는지. 던지지 않는다
     cards() -> [{id, text}]         모두의 명함
     putCard(id, text)               내 명함을 두거나 바꾼다. text가 빈 글이면 거둔다
     put(to, name, text, still)      받는 사람의 칸에 쪽지 하나를 둔다. 같은 이름이 이미 있으면 그대로 둔다.
                                     뒀으면 true, 받는 사람이 우편함을 거뒀으면(명함이 없으면) false, 칸이 가득 차 나중에 다시 해야 하면 'full'
                                     still(): 놓기 바로 앞에 한 번 더 묻는다. 거짓이면(그 사이에 허락을 거뒀으면) 놓지 않고 'later'
     names(id) -> [name]             내 칸에 온 쪽지의 이름
     read(id, name) -> 글 또는 null
     drop(id, name)                  읽은 쪽지나, 내가 보낸 오래된 쪽지를 치운다
     putShelf(id, text)              내 PC가 꺼져 있을 때 읽을 묶음을 두거나 바꾼다. text가 빈 글이면 거둔다
     shelf(id) -> 글 또는 null        그 사람이 맡겨 둔 묶음
   쪽지 이름은 `<보낸 사람 번호>.<쪽지 번호>.json`. 연결이 끊기면 던진다. 끊긴 것을 "쪽지 없음"으로 돌려주면 안 된다. */
const { isValidId } = require('../../ledger/schema');
const { createFolderPost } = require('./folder');
const { createApiPost } = require('./api');

const LETTER = /^([A-Za-z0-9_-]{1,64})\.([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.json$/;
const LIMITS = { card: 32 * 1024, letter: 64 * 1024, shelf: 1024 * 1024 }; // 글의 바이트
const letterName = (from, id) => `${from}.${id}.json`;
const parseLetter = (name) => { const m = LETTER.exec(String(name)); return m && isValidId(m[1]) ? { from: m[1], id: m[2] } : null; };
const small = (text, max) => { if (typeof text !== 'string' || Buffer.byteLength(text) > max) throw new Error('쪽지가 너무 커.'); return text; };
const whom = (id) => { if (!isValidId(id)) throw new Error('사람 번호가 올바르지 않아.'); return id; };
const known = (name) => { if (!parseLetter(name)) throw new Error('쪽지 이름이 올바르지 않아.'); return name; };

function guarded(post) {
  return {
    id: post.id, where: post.where, check: () => post.check(),
    async cards() { return (await post.cards()).filter((c) => isValidId(c?.id) && typeof c.text === 'string' && Buffer.byteLength(c.text) <= LIMITS.card); },
    putCard: (id, text) => post.putCard(whom(id), small(text, LIMITS.card)),
    put: (to, name, text, still = () => true) => post.put(whom(to), known(name), small(text, LIMITS.letter), still),
    async names(id) { return (await post.names(whom(id))).filter(parseLetter); }, // 자르지 않는다. 아직 못 여는 쪽지가 앞에 많으면 뒤의 것이 영영 안 보인다
    read: (id, name) => post.read(whom(id), known(name)),
    drop: (id, name) => post.drop(whom(id), known(name)),
    putShelf: (id, text) => post.putShelf(whom(id), small(text, LIMITS.shelf)),
    shelf: (id) => post.shelf(whom(id))
  };
}
function openPost({ kind, dir, call, where }) {
  if (kind === 'api') return call ? guarded(createApiPost({ call, where })) : null;
  return dir ? guarded(createFolderPost({ dir, limits: LIMITS })) : null;
}
module.exports = { openPost, guarded, letterName, parseLetter, LIMITS };
