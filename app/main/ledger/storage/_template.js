'use strict';
// 새 저장소의 뼈대. 이 파일을 복사해 이름을 바꾸고 함수 안만 채운 뒤, storage/index.js의 openStorage에 한 줄을 더한다.
// 맞게 채웠는지는 work.cmd check가 storage/contract.js의 합격 시험으로 확인한다. 약속의 뜻은 storage/index.js 맨 위에 있다.
function createTemplateStorage({ where }) {
  const todo = (what) => { throw new Error(`아직 만들지 않았어: ${what}`); };
  return {
    id: 'template', where,
    async check() { return { ok: false, error: '아직 만들지 않은 저장소야.' }; },
    async list({ from = '' } = {}) { return todo(`${from} 달부터의 파일 목록 [{name, size, tag}]`); },
    async read(name, from = 0) { return todo(`${name}의 ${from} 바이트부터 끝까지 Buffer`); },
    async append(name, bytes, at) { return todo(`${name}의 크기가 ${at}일 때만 ${bytes.length} 바이트 붙이기`); },
    async replace(name, bytes, tag) { return todo(`${name}의 표시가 ${tag}일 때만 ${bytes.length} 바이트로 바꾸기`); },
    async readInfo() { return todo('팀 설정 읽기'); },
    async writeInfo(text) { return todo(`팀 설정 ${text.length}자 쓰기`); }
  };
}
module.exports = { createTemplateStorage };
