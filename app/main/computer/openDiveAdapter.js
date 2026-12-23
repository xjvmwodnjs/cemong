'use strict';

const { validateAction } = require('./modes');
const reason = 'OpenDive에 연결할 공식 통로가 없어. 설정에서 Windows 어댑터를 골라 줘.';

// 공통 동작만 변환하며 창 전환에는 별도의 연결 계약이 필요하다.
function convert(raw) {
  const { ok, action, error } = validateAction(raw);
  if (!ok) throw new TypeError(error);
  if (action.type === 'focus') throw new TypeError('창 전환은 OpenDive 공통 동작으로 바꿀 수 없어.');
  delete action.expectWindow;
  delete action.expect;
  return action;
}

// CE몽의 로컬 창 제목 조건은 OpenDive 메시지에 싣지 않는다.
function toOpenDive(action) {
  return convert(action);
}

// 외부 메시지가 로컬 창 제목 조건을 지정하지 못하게 한다.
function fromOpenDive(action) {
  return convert(action);
}

// 전송 통로가 생길 때까지 실패를 명시한다.
function createOpenDiveAdapter() {
  // 상태 확인에서 연결에 필요한 조치를 알려준다.
  async function available() {
    return { ok: false, reason };
  }

  // 창 조회 실패를 실제 빈 창 목록처럼 보이지 않게 한다.
  async function unavailable() {
    throw new Error(reason);
  }

  // 실행하지 않은 동작을 완료로 나타내지 않는다.
  async function perform() {
    return { ok: false, verified: false, summary: reason };
  }

  // 연결이 없어 중단할 프로세스도 없다.
  async function stop() {}

  return { id: 'opendive', available, listWindows: unavailable, readActiveWindow: unavailable, findElements: unavailable, perform, stop };
}

module.exports = { createOpenDiveAdapter, toOpenDive, fromOpenDive };
