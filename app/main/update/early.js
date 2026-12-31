'use strict';
/* 새 판이 켜지자마자(부품을 읽다가) 죽는 경우를 맡는다. 그대로 두면 Electron이 영어 오류 창을 띄운 채 멈춰서, 도우미가 3분을 다 기다린 뒤에야 전 판으로 되돌린다.
   main.js가 맨 먼저 부르고, 앱의 오류 보호(recovery.js)가 준비되면 돌려받은 함수를 불러 물러난다. */
module.exports = function early({ argv = process.argv, proc = process, exit = (code) => process.exit(code) } = {}) {
  if (!argv.includes('--updated')) return () => {};
  const stop = (e) => { console.error('[update]', e?.stack || e); exit(1); };
  proc.on('uncaughtException', stop);
  return () => proc.removeListener('uncaughtException', stop);
};
