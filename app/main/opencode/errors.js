'use strict';
// OpenCode가 준 오류를 사람이 바로 행동할 수 있는 말로 바꾼다. 원문은 주소나 키가 섞일 수 있어 보여주지 않는다.
const { note } = require('../trace');
class EngineError extends Error {
  constructor(message, kind = 'other') { super(message); this.name = 'LlmError'; this.kind = kind; }
}
const TEXT = {
  limit: '지금 사내 AI 호출 한도에 닿았어. 조금 쉬었다가 다시 하자!',
  auth: 'OpenCode 로그인이 풀린 것 같아. OpenCode를 열어서 다시 로그인해 줘.',
  model: '고른 모델을 지금 쓸 수 없대. 설정에서 모델을 다시 골라줘.',
  config: 'OpenCode 설정 파일에 잘못된 곳이 있대. OpenCode를 직접 열어서 확인해 줘.',
  context: '이야기가 너무 길어졌어. 새 대화로 시작해 볼까?',
  other: 'OpenCode가 답하다가 막혔어. 다시 한번 해볼까?'
};
function classify(raw) {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw || {});
  if (/\b429\b|rate.?limit|too many requests|quota|usage limit|overloaded/i.test(text)) return 'limit';
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|invalid.{0,10}key|not logged in|credential|ProviderAuth/i.test(text)) return 'auth';
  if (/no-route|model.{0,20}(unavailable|not found)|unknown model|ModelNotFound/i.test(text)) return 'model';
  if (/configuration is invalid|ConfigInvalid|ConfigJson/i.test(text)) return 'config';
  if (/context.{0,20}(length|overflow|exceed)|too many tokens/i.test(text)) return 'context';
  return 'other';
}
const toError = (raw) => { const kind = classify(raw); note('engine', { code: kind }); return new EngineError(TEXT[kind], kind); };
module.exports = { EngineError, classify, toError, TEXT };
