'use strict';
// 대화에 쓰는 사내 LLM API(connections.json의 for: "llm")의 설정 검사. 로그인과 헤더는 다른 api 연결과 같은 칸을 쓴다.
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const OURS = ['model', 'messages', 'stream', 'tools', 'tool_choice']; // CE몽이 채우는 칸
const PER_MINUTE = [1, 600];

function llmConfig(raw, check, { validPath }) {
  check(typeof raw.model === 'string' && /^\S.{0,199}$/.test(raw.model), 'model', '이 API에서 쓸 모델 이름을 넣어줘');
  check(raw.chatPath === undefined || validPath(raw.chatPath, false), 'chatPath', '대화 주소의 경로를 슬래시로 시작해서 넣어줘');
  check(raw.perMinute === undefined || (Number.isInteger(raw.perMinute) && raw.perMinute >= PER_MINUTE[0] && raw.perMinute <= PER_MINUTE[1]), 'perMinute', `${PER_MINUTE[0]}에서 ${PER_MINUTE[1]} 사이의 횟수를 넣어줘`);
  check(raw.body === undefined || (object(raw.body) && JSON.stringify(raw.body).length <= 4000), 'body', '늘 함께 보낼 값을 객체로 넣어줘');
  const taken = Object.keys(raw.body || {}).filter((k) => OURS.includes(k));
  check(!taken.length, 'body', taken.join(', ') + '은(는) CE몽이 채우는 칸이라 적지 않아');
  return { model: raw.model.trim(), chatPath: raw.chatPath ?? (/\/chat\/completions\/?$/.test(raw.baseUrl) ? '/' : '/chat/completions'), ...(raw.perMinute ? { perMinute: raw.perMinute } : {}), ...(raw.body ? { body: raw.body } : {}) };
}

module.exports = { llmConfig, LLM_OURS: OURS, LLM_PER_MINUTE: PER_MINUTE };
