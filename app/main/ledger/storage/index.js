'use strict';
/* 저장소의 약속. 새 저장소(DB, Git, 문서함 …)는 이 여덟 가지만 채우면 붙는다. 틀은 storage/_template.js, 합격 시험은 storage/contract.js.
   이름은 언제나 `<사람 번호>/<2026-12>.jsonl`, 내용은 UTF-8 글자뿐이다. 조직별로 나눠 보는 서버면 달 뒤에 `~과제 번호`가 붙고, 목록에 org(보이는 범위의 지문)가 달린다.
     id, where                          어떤 저장소이고 어디인지(화면에 보임)
     check() -> {ok, error}             연결되는지. 던지지 않는다
     list({from}) -> [{name, size, tag}]   from(2026-11) 달 이후의 파일 전부. size는 바이트, tag는 내용이 바뀌면 달라지는 글
     read(name, from) -> Buffer         from 바이트부터 끝까지
     append(name, bytes, at) -> {ok, size, tag} | {ok:false, moved:true, size}   지금 크기가 at일 때만 뒤에 붙인다
     replace(name, bytes, tag) -> {ok, size, tag} | {ok:false, moved:true}       tag가 그대로일 때만 통째로 바꾼다
     readInfo() -> 글 또는 null / writeInfo(글) -> {ok}    팀 전체 설정 한 장
   연결이 끊기면 던진다. 끊긴 것을 "비었음"으로 돌려주면 안 된다. */
const { parseName } = require('../log');
const { createFolderStorage } = require('./folder');
const { createApiStorage } = require('./api');

const METHODS = ['check', 'list', 'read', 'append', 'replace', 'readInfo', 'writeInfo'];

// 저장소가 약속과 다른 값을 주면 자료를 지키기 위해 멈춘다.
function guarded(storage) {
  for (const name of METHODS) if (typeof storage?.[name] !== 'function') throw new Error(`저장소에 ${name} 함수가 없어.`);
  const known = (name) => { if (!parseName(name)) throw new Error('저장소 파일 이름이 올바르지 않아.'); return name; };
  return {
    ...storage,
    async list(options) {
      const items = await storage.list(options);
      if (!Array.isArray(items)) throw new Error('저장소 목록이 올바르지 않아.');
      const out = items.filter((s) => s && parseName(s.name) && Number.isInteger(s.size) && s.size >= 0).map((s) => ({ name: s.name, size: s.size, tag: String(s.tag ?? '') }));
      return items.org ? Object.assign(out, { org: String(items.org) }) : out;
    },
    async read(name, from = 0) { const r = await storage.read(known(name), from); return Buffer.isBuffer(r) ? r : Buffer.from(r || []); },
    append: (name, bytes, at) => storage.append(known(name), bytes, at),
    replace: (name, bytes, tag) => storage.replace(known(name), bytes, tag)
  };
}

// 설정에 맞는 저장소를 고른다. 아직 정하지 않았으면 null.
function openStorage({ kind, dir, call, where }) {
  if (kind === 'api') return call ? guarded(createApiStorage({ call, where })) : null;
  return dir ? guarded(createFolderStorage({ dir })) : null;
}
module.exports = { openStorage, guarded, METHODS };
