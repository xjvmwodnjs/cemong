'use strict';
// 멈추기를 누르면 기다리던 일이 끝나지 않아도 바로 돌아온다. 원래 일은 뒤에서 끝난다.
function orAbort(promise, signal) {
  if (!signal) return promise;
  promise.catch(() => {});
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
module.exports = { orAbort };
