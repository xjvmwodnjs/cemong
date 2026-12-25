'use strict';
// 대화에 쓰는 사내 LLM API(connections.json의 for: "llm")와 그림을 보는 사내 이미지 모델(for: "vision", 또는 llm의 imageModel)의 설정 검사.
// 로그인과 헤더는 다른 api 연결과 같은 칸을 쓴다.
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const OURS = ['model', 'messages', 'stream', 'tools', 'tool_choice']; // CE몽이 채우는 칸
const PER_MINUTE = [1, 600];
// 그림을 보내는 모양. auto는 앞에서부터 하나씩 보내 보고 되는 것을 기억한다.
const STYLES = ['auto', 'openai', 'openai-flat', 'anthropic', 'ollama'];
const PATHS = { anthropic: '/messages', ollama: '/api/chat' };
const HOLDER = /\{(?:image|dataUrl)\}/;

function llmConfig(raw, check, { validPath }) {
  check(typeof raw.model === 'string' && /^\S.{0,199}$/.test(raw.model), 'model', '이 API에서 쓸 모델 이름을 넣어줘');
  check(raw.chatPath === undefined || validPath(raw.chatPath, false), 'chatPath', '대화 주소의 경로를 슬래시로 시작해서 넣어줘');
  check(raw.perMinute === undefined || (Number.isInteger(raw.perMinute) && raw.perMinute >= PER_MINUTE[0] && raw.perMinute <= PER_MINUTE[1]), 'perMinute', `${PER_MINUTE[0]}에서 ${PER_MINUTE[1]} 사이의 횟수를 넣어줘`);
  check(raw.body === undefined || (object(raw.body) && JSON.stringify(raw.body).length <= 4000), 'body', '늘 함께 보낼 값을 객체로 넣어줘');
  const taken = Object.keys(raw.body || {}).filter((k) => OURS.includes(k));
  check(!taken.length, 'body', taken.join(', ') + '은(는) CE몽이 채우는 칸이라 적지 않아');
  const own = raw.for === 'vision' && PATHS[raw.imageStyle];
  return { model: raw.model.trim(), chatPath: raw.chatPath ?? (/\/chat\/completions\/?$/.test(raw.baseUrl) ? '/' : own || '/chat/completions'), ...(raw.perMinute ? { perMinute: raw.perMinute } : {}), ...(raw.body ? { body: raw.body } : {}) };
}

// 그림을 보는 모델. 텍스트 모델과 이름이 같으면 멀티모달 모델이다. 안 적으면 null.
function imageConfig(raw, check, { validPath }, chat) {
  const separate = raw.for === 'vision';
  const model = separate ? chat.model : raw.imageModel;
  const more = ['imageStyle', 'imagePath', 'imageBody', 'imageAnswer'].filter((k) => raw[k] !== undefined);
  check(!separate || (raw.imageModel === undefined && raw.imagePath === undefined), 'imageModel', '이미지 모델 연결에는 model과 chatPath에 적어줘');
  if (model === undefined) { check(!more.length, more[0], 'imageModel(이미지 모델 이름)도 함께 넣어줘'); return null; }
  check(typeof model === 'string' && /^\S.{0,199}$/.test(model), 'imageModel', '이미지 모델 이름을 넣어줘');
  check(raw.imageStyle === undefined || STYLES.includes(raw.imageStyle), 'imageStyle', `${STYLES.join(', ')} 중 하나를 넣어줘`);
  check(raw.imagePath === undefined || validPath(raw.imagePath, false), 'imagePath', '그림을 보낼 경로를 슬래시로 시작해서 넣어줘');
  check(raw.imageBody === undefined || (object(raw.imageBody) && JSON.stringify(raw.imageBody).length <= 4000 && HOLDER.test(JSON.stringify(raw.imageBody))), 'imageBody', '보낼 내용을 객체로 넣고, 그림이 들어갈 자리에 {image}나 {dataUrl}을 적어줘');
  check(raw.imageAnswer === undefined || (typeof raw.imageAnswer === 'string' && /^[\w-]+(?:\.[\w-]+){0,9}$/.test(raw.imageAnswer)), 'imageAnswer', '답이 든 자리를 choices.0.message.content처럼 점으로 이어 넣어줘');
  return {
    model: model.trim(), path: raw.imagePath ?? (separate ? chat.chatPath : PATHS[raw.imageStyle] || chat.chatPath), style: raw.imageBody ? 'custom' : raw.imageStyle || 'auto',
    ...(raw.imageBody ? { shape: raw.imageBody } : {}), ...(raw.imageAnswer ? { answer: raw.imageAnswer } : {}),
    ...(chat.body && model.trim() === chat.model ? { extra: chat.body } : {})
  };
}

module.exports = { llmConfig, imageConfig, LLM_OURS: OURS, LLM_PER_MINUTE: PER_MINUTE, IMAGE_STYLES: STYLES };
