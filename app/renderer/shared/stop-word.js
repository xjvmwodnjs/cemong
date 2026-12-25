/* "멈춰", "그만해", "잠깐만" — 하는 중에 이렇게 치면 다음 말로 줄 세우지 않고 바로 멈춘다. 메인과 화면이 함께 쓴다. */
(function (root) {
  'use strict';
  const STOP = /^(?:(?:이제|야|좀|지금|일단|아니|어|빨리)[\s,!]*)*(?:멈춰|멈추|그만|중지|중단|정지|스톱|스탑|stop|잠깐|잠시|취소)(?:만)?(?:\s*(?:해|하자|둬|둘래|줘|줘요|주세요|봐|요))*[\s.,!~]*$/i;
  const isStop = (text) => String(text || '').length <= 20 && STOP.test(String(text || '').trim());
  if (root && typeof root === 'object') root.CEmongStopWord = { isStop: isStop };
  if (typeof module !== 'undefined' && module.exports) module.exports = { isStop: isStop };
})(typeof window !== 'undefined' ? window : globalThis);
