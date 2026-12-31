'use strict';
// 앱이 조용히 죽거나 무한 재시작에 빠지지 않게 보호한다. Electron을 직접 require하지 않고 인자로 받는다.

function createRecovery({
  log,
  say = () => {},
  relaunch = () => {},
  exit = () => {},
  showErrorBox = () => {},
  headless = false,
  proving = () => false, // 방금 새 판으로 바뀌어 지켜보는 중(update/proof.js). 창을 띄우거나 다시 켜지 않고 곧장 끝내야 도우미가 전 판으로 되돌린다
  now = () => Date.now(),
  proc = process,
  env = process.env,
  argv = process.argv,
  errorWindowMs = 60 * 1000,
  maxErrorsInWindow = 5,
  reloadWindowMs = 5 * 60 * 1000,
  maxReloadsInWindow = 3,
  retryMs = 60 * 1000,
  later = (fn, ms) => setTimeout(fn, ms).unref?.(),
  bubbleCooldownMs = 10 * 1000
} = {}) {
  const errorTimes = [];
  const reloadTimes = new Map();
  const waiting = new Set(); // 쉬었다가 다시 불러올 창
  const alreadyRelaunched = (Array.isArray(argv) && argv.includes('--relaunched')) || env?.CEMONG_RELAUNCHED === '1';
  let lastBubbleAt = -Infinity;
  let exiting = false;

  const logPathText = () => {
    try { return log?.file?.() || log?.dir || ''; } catch { return ''; }
  };

  function notifyOnce(text, ttlMs = 10000) {
    const t = now();
    if (t - lastBubbleAt < bubbleCooldownMs) return false;
    lastBubbleAt = t;
    try { say({ event: 'task_failed', text, ttlMs }); } catch { /* 창이 아직 없을 수 있다 */ }
    return true;
  }

  // uncaughtException / unhandledRejection: 기록하고 말풍선 하나로 알리며 계속 돈다.
  // 1분에 5회를 넘기면 딱 한 번만 재시작하고, 이미 재시작한 상태라면 루프를 막기 위해 종료한다.
  function handleError(kind, err) {
    try { log?.error?.('[crash]', kind, err); } catch { /* 무시 */ }
    if (exiting) return 'exiting';
    const t = now();
    while (errorTimes.length && t - errorTimes[0] > errorWindowMs) errorTimes.shift();
    errorTimes.push(t);
    if (errorTimes.length > maxErrorsInWindow) {
      exiting = true;
      if (!alreadyRelaunched && !proving()) {
        try { log?.error?.('[crash]', '1분 내 오류가 5회를 넘어 한 번 다시 시작합니다.'); } catch { /* 무시 */ }
        try { relaunch(); } catch { /* 무시 */ }
        exit(1);
        return 'relaunch';
      }
      try { log?.error?.('[crash]', '다시 시작한 뒤에도 오류가 반복되어 종료합니다.'); } catch { /* 무시 */ }
      if (!headless && !proving()) {
        const p = logPathText();
        try {
          showErrorBox('CE몽 오류', `오류가 계속 반복돼서 CE몽을 멈췄어.\n\n잠시 뒤 다시 켜보고, 계속 안 되면 아래 기록 파일을 담당자에게 전달해 줘.${p ? `\n\n기록 위치: ${p}` : ''}`);
        } catch { /* 무시 */ }
      }
      exit(1);
      return 'exit';
    }
    notifyOnce('앗, 잠깐 오류가 났어. 계속 쓸 수 있지만 반복되면 CE몽을 다시 켜줘.');
    return 'continue';
  }

  // 창 렌더러가 죽거나 응답이 없으면 5분 안에 최대 3번까지 바로 다시 불러온다. 그래도 죽어 있으면 1분씩 쉬며 해 본다. 그대로 두면 캐릭터가 영영 안 보인다.
  function tryReload(win, key, reason) {
    const t = now();
    const list = reloadTimes.get(key) || [];
    while (list.length && t - list[0] > reloadWindowMs) list.shift();
    if (list.length >= maxReloadsInWindow) {
      reloadTimes.set(key, list);
      try { log?.error?.('[renderer]', key, `5분 내 ${maxReloadsInWindow}회 이상(${reason}) 멈춰 잠시 쉬었다가 다시 불러옵니다.`); } catch { /* 무시 */ }
      notifyOnce('화면이 계속 멈춰서 잠시 그대로 뒀어. 창을 닫고 다시 열어볼래?', 12000);
      if (!waiting.has(key)) {
        waiting.add(key);
        later(() => {
          waiting.delete(key);
          if (win.isDestroyed?.() || !win.webContents?.isCrashed?.()) return;
          reloadTimes.delete(key);
          tryReload(win, key, 'retry');
        }, retryMs);
      }
      return false;
    }
    list.push(t);
    reloadTimes.set(key, list);
    try {
      if (win && !win.isDestroyed?.() && win.webContents && !win.webContents.isDestroyed?.()) {
        win.webContents.reload();
        return true;
      }
    } catch (e) {
      try { log?.error?.('[renderer:reload]', key, e); } catch { /* 무시 */ }
    }
    return false;
  }

  function attachWindow(win, name = 'window') {
    if (!win) return;
    const key = String(name || 'window');
    if (win.webContents) {
      try { log?.captureWebContents?.(win.webContents, key); } catch { /* 무시 */ }
      win.webContents.on('render-process-gone', (_e, details) => {
        if (details?.reason === 'clean-exit') return;
        try { log?.error?.('[renderer:gone]', key, details?.reason || 'unknown', details?.exitCode ?? ''); } catch { /* 무시 */ }
        tryReload(win, key, 'render-process-gone');
      });
    }
    if (typeof win.on === 'function') {
      win.on('unresponsive', () => {
        try { log?.warn?.('[renderer:unresponsive]', key); } catch { /* 무시 */ }
        tryReload(win, key, 'unresponsive');
      });
    }
  }

  // start() 자체가 실패하면 친근한 한국어와 기록 위치를 안내하고 종료한다(--smoke/--doctor 제외).
  function handleStartupError(err) {
    try { log?.error?.('[startup]', err); } catch { /* 무시 */ }
    if (!headless && !proving()) {
      const p = logPathText();
      try {
        showErrorBox('CE몽을 켜지 못했어', `CE몽을 시작하는 중에 문제가 생겼어.\n\n잠시 뒤 다시 켜보고, 계속 안 되면 아래 기록 파일을 담당자에게 전달해 줘.${p ? `\n\n기록 위치: ${p}` : ''}`);
      } catch { /* 무시 */ }
    }
    exit(1);
  }

  function install() {
    const onUncaught = (err) => handleError('uncaughtException', err);
    const onRejection = (reason) => handleError('unhandledRejection', reason instanceof Error ? reason : new Error(String(reason || 'rejected')));
    proc.on('uncaughtException', onUncaught);
    proc.on('unhandledRejection', onRejection);
    return () => {
      proc.removeListener('uncaughtException', onUncaught);
      proc.removeListener('unhandledRejection', onRejection);
    };
  }

  return { install, handleError, attachWindow, handleStartupError };
}

module.exports = { createRecovery };
