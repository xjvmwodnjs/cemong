'use strict';
// 장시간 안정성(Soak) 시험. 진짜 Electron 앱을 임시 appData와 가짜 AI로 띄워
// 대화·할 일·창 열고 닫기를 반복하며 메모리·핸들·자식 프로세스 수·기록 크기를 측정한다.
// 실제 %APPDATA%\CEmong은 절대 건드리지 않는다.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const ROOT = path.join(__dirname, '..');

function parseArgs(argv) {
  const opts = { minutes: 30, intervalSec: 20, keepTemp: false, reportPath: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--minutes' && argv[i + 1]) opts.minutes = Number(argv[++i]);
    else if (arg.startsWith('--minutes=')) opts.minutes = Number(arg.slice(10));
    else if (arg === '--interval-sec' && argv[i + 1]) opts.intervalSec = Number(argv[++i]);
    else if (arg.startsWith('--interval-sec=')) opts.intervalSec = Number(arg.slice(15));
    else if (arg === '--keep-temp') opts.keepTemp = true;
    else if (arg === '--report' && argv[i + 1]) opts.reportPath = argv[++i];
  }
  if (!Number.isFinite(opts.minutes) || opts.minutes <= 0) opts.minutes = 30;
  if (!Number.isFinite(opts.intervalSec) || opts.intervalSec < 2) opts.intervalSec = 20;
  return opts;
}

function findElectron(root = ROOT) {
  return [
    path.join(root, 'runtime', 'electron.exe'),
    path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
  ].find((p) => fs.existsSync(p));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// 127.0.0.1 전용 가짜 사내 AI(OpenAI SSE 호환) 서버. 일반 답변과 할 일 도구 호출을 번갈아 응답한다.
async function startFakeAiServer() {
  let requests = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      requests += 1;
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { /* 무시 */ }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const last = messages.at(-1) || {};
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const sendDelta = (delta, finish = null) => {
        res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`);
      };
      if (last.role === 'tool') {
        sendDelta({ content: '할 일 처리까지 확인했어!' });
        sendDelta({}, 'stop');
      } else if (requests % 3 === 1) {
        sendDelta({
          tool_calls: [{
            index: 0,
            id: `soak_call_${requests}`,
            type: 'function',
            function: { name: 'todo_list', arguments: '{}' }
          }]
        });
        sendDelta({}, 'tool_calls');
      } else {
        sendDelta({ reasoning_content: '확인 중...' });
        sendDelta({ content: `소크 테스트 응답 #${requests} 정상 완료!` });
        sendDelta({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  const port = server.address().port;
  return {
    port,
    url: `http://127.0.0.1:${port}/v1`,
    getRequests: () => requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); })
  };
}

function fetchJson(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('CDP HTTP timeout')));
    req.on('error', reject);
  });
}

// Node 내장 WebSocket으로 대상 Electron 창의 window.cemong API를 실행한다.
function cdpEval(wsUrl, expression, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* 무시 */ }
      if (err) reject(err); else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error('CDP evaluate timeout')), timeoutMs);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true }
      }));
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id !== 1) return;
      if (msg.error) return finish(new Error(msg.error.message || 'CDP error'));
      if (msg.result?.exceptionDetails) {
        return finish(new Error(msg.result.exceptionDetails.text || 'Renderer exception'));
      }
      finish(null, msg.result?.result?.value);
    });
    ws.addEventListener('error', () => finish(new Error('CDP socket error')));
    ws.addEventListener('close', () => finish(new Error('CDP socket closed before reply')));
  });
}

// Windows 프로세스 트리(루트 + 모든 자식 프로세스)의 메모리·핸들·개수를 한 번에 조회한다.
function sampleProcessTree(rootPid) {
  return new Promise((resolve, reject) => {
    const ps = [
      `$root = [int]${Number(rootPid)};`,
      '$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,HandleCount,CommandLine;',
      '$byParent = @{};',
      '$byId = @{};',
      'foreach ($p in $all) {',
      '  $id = [int]$p.ProcessId; $ppid = [int]$p.ParentProcessId;',
      '  $byId[$id] = $p;',
      '  if (-not $byParent.ContainsKey($ppid)) { $byParent[$ppid] = New-Object System.Collections.ArrayList }',
      '  [void]$byParent[$ppid].Add($p);',
      '}',
      '$seen = New-Object System.Collections.Generic.HashSet[int];',
      '$q = New-Object System.Collections.Generic.Queue[int];',
      'if ($byId.ContainsKey($root)) { $q.Enqueue($root); [void]$seen.Add($root) }',
      '$tree = New-Object System.Collections.ArrayList;',
      'while ($q.Count -gt 0) {',
      '  $cur = $q.Dequeue(); [void]$tree.Add($byId[$cur]);',
      '  if ($byParent.ContainsKey($cur)) {',
      '    foreach ($ch in $byParent[$cur]) { $cid = [int]$ch.ProcessId; if ($seen.Add($cid)) { $q.Enqueue($cid) } }',
      '  }',
      '}',
      '$ws = ($tree | Measure-Object -Property WorkingSetSize -Sum).Sum;',
      '$hc = ($tree | Measure-Object -Property HandleCount -Sum).Sum;',
      '$procs = @($tree | ForEach-Object { @{ pid=[int]$_.ProcessId; name=$_.Name; wsMb=[math]::Round(($_.WorkingSetSize/1MB),1); handles=[int]$_.HandleCount; role=$(if ($_.CommandLine -match "--type=([^\\s]+)") { $matches[1] } else { "main" }) } });',
      '@{ alive=$byId.ContainsKey($root); totalProcs=$tree.Count; childCount=[math]::Max(0,$tree.Count-1); memoryMb=[math]::Round(([double]$ws/1MB),2); handles=[int]$hc; procs=$procs } | ConvertTo-Json -Compress -Depth 4'
    ].join(' ');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 10000 }, (err, stdout) => {
      if (err) return reject(err);
      try { resolve(JSON.parse(stdout.trim())); } catch (e) { reject(e); }
    });
  });
}

function sumDirBytes(dir) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += sumDirBytes(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch { /* 폴더가 아직 없을 수 있음 */ }
  return total;
}

function sumDbBytes(dataDir) {
  let total = 0;
  for (const name of ['cemong.db', 'cemong.db-wal', 'cemong.db-shm']) {
    try { total += fs.statSync(path.join(dataDir, name)).size; } catch { /* 무시 */ }
  }
  return total;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// 최소자승법으로 분당 증가 기울기를 계산해 일시적 변동이 아닌 지속 증가(누수)를 판별한다.
function linearSlopePerMin(points) {
  if (points.length < 2) return 0;
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (const p of points) { sumX += p.tMin; sumY += p.y; }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    const dx = p.tMin - meanX;
    num += dx * (p.y - meanY);
    den += dx * dx;
  }
  return den === 0 ? 0 : num / den;
}

// 시계열 샘플을 분석해 메모리·핸들·자식 프로세스·기록 크기가 계속 늘면 실패로 판정한다.
function analyzeSamples(samples, options = {}) {
  const cfg = {
    warmupRatio: 0.2,
    memoryDeltaMb: 35,
    memoryGrowthRatio: 0.15,
    memorySlopeMbPerMin: 1.5,
    handlesDelta: 250,
    handlesGrowthRatio: 0.15,
    handlesSlopePerMin: 10,
    childDelta: 2,
    logDeltaBytes: 100 * 1024,
    logSlopeBytesPerMin: 2048,
    maxCycleErrors: 3,
    ...options
  };
  const reasons = [];
  if (!Array.isArray(samples) || samples.length < 3) {
    return { ok: false, reasons: ['표본 수가 너무 적어 안정성을 판정할 수 없어(최소 3회 필요).'], summary: null };
  }
  const warmup = Math.min(samples.length - 2, Math.max(1, Math.floor(samples.length * cfg.warmupRatio)));
  const steady = samples.slice(warmup);
  const bucket = steady.length >= 8 ? Math.max(2, Math.floor(steady.length / 4)) : Math.max(1, Math.floor(steady.length / 2));
  const early = steady.slice(0, bucket);
  const late = steady.slice(steady.length - bucket);

  const metricStats = (key) => {
    const earlyMed = median(early.map((s) => s[key]));
    const lateMed = median(late.map((s) => s[key]));
    const min = Math.min(...steady.map((s) => s[key]));
    const max = Math.max(...steady.map((s) => s[key]));
    const slopePerMin = linearSlopePerMin(steady.map((s) => ({ tMin: s.tSec / 60, y: s[key] })));
    const delta = lateMed - earlyMed;
    const ratio = delta / Math.max(1, earlyMed);
    return {
      first: samples[0][key],
      earlyMedian: Number(earlyMed.toFixed(2)),
      lateMedian: Number(lateMed.toFixed(2)),
      last: samples.at(-1)[key],
      min: Number(min.toFixed(2)),
      max: Number(max.toFixed(2)),
      delta: Number(delta.toFixed(2)),
      slopePerMin: Number(slopePerMin.toFixed(2)),
      growthPct: Number((ratio * 100).toFixed(1))
    };
  };

  const memory = metricStats('memoryMb');
  const handles = metricStats('handles');
  const childCount = metricStats('childCount');
  const logBytes = metricStats('logBytes');
  const dbBytes = metricStats('dbBytes');

  if (memory.delta > cfg.memoryDeltaMb
    && (memory.delta / Math.max(1, memory.earlyMedian)) > cfg.memoryGrowthRatio
    && memory.slopePerMin > cfg.memorySlopeMbPerMin) {
    reasons.push(`메모리가 계속 증가했어 (${memory.earlyMedian}MB → ${memory.lateMedian}MB, +${memory.delta}MB, 기울기 +${memory.slopePerMin}MB/분).`);
  }
  if (handles.delta > cfg.handlesDelta
    && (handles.delta / Math.max(1, handles.earlyMedian)) > cfg.handlesGrowthRatio
    && handles.slopePerMin > cfg.handlesSlopePerMin) {
    reasons.push(`핸들 수가 계속 증가했어 (${handles.earlyMedian} → ${handles.lateMedian}, +${handles.delta}, 기울기 +${handles.slopePerMin}/분).`);
  }
  if (childCount.lateMedian - childCount.earlyMedian >= cfg.childDelta
    && childCount.slopePerMin > 0.05) {
    reasons.push(`자식 프로세스 수가 계속 증가했어 (${childCount.earlyMedian} → ${childCount.lateMedian}, 최대 ${childCount.max}).`);
  }
  if ((samples.at(-1).logBytes - steady[0].logBytes) > cfg.logDeltaBytes
    && logBytes.slopePerMin > cfg.logSlopeBytesPerMin) {
    reasons.push(`기록(로그) 크기가 계속 증가했어 (${steady[0].logBytes}B → ${samples.at(-1).logBytes}B, 기울기 +${logBytes.slopePerMin}B/분).`);
  }
  if (options.cycleErrors > cfg.maxCycleErrors) {
    reasons.push(`반복 작업 중 오류가 ${options.cycleErrors}회 발생했어.`);
  }
  if (options.unexpectedExit) {
    reasons.push('실행 중 CE몽 앱이 예기치 않게 종료됐어.');
  }
  if (options.lingeringProcs > 0) {
    reasons.push(`종료 후에도 자식 프로세스 ${options.lingeringProcs}개가 남아 있어.`);
  }
  if (typeof options.minAiRequests === 'number' && (options.aiRequests || 0) < options.minAiRequests) {
    reasons.push(`가짜 AI 호출이 충분하지 않아(${options.aiRequests || 0}회). 설정 격리나 연결을 확인해 줘.`);
  }

  return {
    ok: reasons.length === 0,
    reasons,
    summary: { sampleCount: samples.length, warmupSkipped: warmup, memory, handles, childCount, logBytes, dbBytes }
  };
}

async function waitForTarget(cdpPort, matchFn, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchJson(`http://127.0.0.1:${cdpPort}/json`);
      const found = Array.isArray(list) && list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && matchFn(t));
      if (found) return found;
    } catch { /* 앱 기동 대기 */ }
    await delay(250);
  }
  throw new Error('대상 창을 찾지 못했어.');
}

async function waitForWindowClosed(cdpPort, matchFn, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchJson(`http://127.0.0.1:${cdpPort}/json`);
      if (Array.isArray(list) && !list.some((t) => t.type === 'page' && matchFn(t))) return true;
    } catch { return true; }
    await delay(200);
  }
  return false;
}

async function runSoak(rawOpts = {}) {
  const opts = { minutes: 30, intervalSec: 20, keepTemp: false, reportPath: '', ...rawOpts };
  const electronExe = findElectron();
  if (!electronExe) throw new Error('Electron 실행기를 찾지 못했어(runtime/electron.exe 또는 node_modules/electron/dist/electron.exe).');

  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'cemong-soak-'));
  const appData = path.join(tmpRoot, 'AppData');
  const localAppData = path.join(tmpRoot, 'LocalAppData');
  const dataDir = path.join(appData, 'CEmong');
  const logsDir = path.join(dataDir, 'logs');
  const teamDir = path.join(tmpRoot, 'team');
  await fsp.mkdir(dataDir, { recursive: true });
  await fsp.mkdir(path.join(teamDir, 'issues'), { recursive: true });

  const fakeAi = await startFakeAiServer();
  const cdpPort = await getFreePort();
  await fsp.writeFile(path.join(teamDir, 'team.json'), JSON.stringify({
    schema: 1, name: '소크 팀', categories: ['기술문의', '일정', '품질', '요청', '기타'], customers: ['고객A', '고객B']
  }), 'utf8');
  await fsp.writeFile(path.join(dataDir, 'settings.json'), JSON.stringify({
    user: { id: 'soak-user', name: '소크테스터', nickname: '소크' },
    engine: { kind: 'api' },
    llm: { baseUrl: fakeAi.url, model: 'fake-soak-model', timeoutSec: 30 },
    team: { dir: teamDir },
    app: { firstRunDone: true },
    proactive: { enabled: false },
    pet: { visible: true, dnd: false, lowPower: false }
  }, null, 2), 'utf8');

  // Windows에서 Electron의 app.getPath('appData')는 APPDATA 환경 변수를 무시하므로
  // 임시 부트스트랩에서 app.setPath('appData', ...)를 먼저 호출해 실제 %APPDATA%\CEmong을 절대 건드리지 않는다.
  const bootScript = path.join(tmpRoot, 'soak-boot.js');
  await fsp.writeFile(bootScript, [
    "'use strict';",
    "const { app } = require('electron');",
    "app.setPath('appData', process.env.CEMONG_SOAK_APPDATA);",
    "process.on('message', (msg) => { if (msg === 'soak-quit') app.quit(); });",
    "require(process.env.CEMONG_SOAK_MAIN);"
  ].join('\n') + '\n', 'utf8');

  const env = {
    ...process.env,
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    CEMONG_SOAK_APPDATA: appData,
    CEMONG_SOAK_MAIN: path.join(ROOT, 'app', 'main', 'main.js')
  };
  delete env.ELECTRON_RUN_AS_NODE;

  let unexpectedExit = false;
  let shuttingDown = false;
  const child = spawn(electronExe, [bootScript, `--remote-debugging-port=${cdpPort}`, '--remote-debugging-address=127.0.0.1'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  let stderrTail = '';
  child.stderr.on('data', (c) => { stderrTail = (stderrTail + c).slice(-1000); });
  child.on('exit', () => { if (!shuttingDown) unexpectedExit = true; });

  const samples = [];
  let cycle = 0;
  let cycleErrors = 0;
  let lingeringProcs = 0;
  const startedAt = Date.now();
  const durationMs = Math.round(opts.minutes * 60 * 1000);
  const sampleEveryMs = Math.min(opts.intervalSec * 1000, Math.max(4000, Math.floor(durationMs / 10)));

  try {
    console.log(`[soak] 시작: ${opts.minutes}분 (표본 간격 ${Math.round(sampleEveryMs / 1000)}초), 임시 appData=${appData}`);
    const pet = await waitForTarget(cdpPort, (t) => t.url.includes('/pet/index.html'), 20000);
    await delay(1500); // 초기 렌더 안정화 대기

    const recordSample = async () => {
      const tree = await sampleProcessTree(child.pid);
      const tSec = Number(((Date.now() - startedAt) / 1000).toFixed(1));
      const sample = {
        tSec,
        cycle,
        memoryMb: tree.memoryMb,
        handles: tree.handles,
        childCount: tree.childCount,
        logBytes: sumDirBytes(logsDir),
        dbBytes: sumDbBytes(dataDir),
        procs: tree.procs
      };
      samples.push(sample);
      console.log(
        `[soak] t=${tSec}s cycle=${cycle} mem=${sample.memoryMb}MB handles=${sample.handles} `
        + `children=${sample.childCount} log=${sample.logBytes}B db=${sample.dbBytes}B aiReq=${fakeAi.getRequests()}`
      );
    };

    await recordSample();
    let lastSampleAt = Date.now();
    const deadline = startedAt + durationMs;

    while (Date.now() < deadline && !unexpectedExit) {
      cycle += 1;
      try {
        // 1. 대화창 열기 → 가짜 AI와 실제 대화 1회 → 주기적 대화 비우기
        await cdpEval(pet.webSocketDebuggerUrl, "window.cemong.app.open('chat')");
        const chat = await waitForTarget(cdpPort, (t) => t.url.includes('/chat/index.html'), 10000);
        await delay(300);
        const sent = await cdpEval(
          chat.webSocketDebuggerUrl,
          `window.cemong.chat.send({ text: '소크 테스트 메시지 #${cycle}', session: 'main' })`
        );
        if (!sent?.ok) throw new Error(sent?.error || 'chat.send 실패');
        const waitEnd = Date.now() + 15000;
        while (Date.now() < waitEnd) {
          const st = await cdpEval(chat.webSocketDebuggerUrl, 'window.cemong.chat.resume()');
          if (st?.ok && !st.busy) break;
          await delay(200);
        }
        if (cycle % 8 === 0) {
          await cdpEval(chat.webSocketDebuggerUrl, "window.cemong.chat.clear('main')");
        }

        // 2. 할 일 추가 → 목록 조회 → 완료 처리 → 삭제
        const added = await cdpEval(
          chat.webSocketDebuggerUrl,
          `window.cemong.todo.add({ title: '소크 할 일 #${cycle}', customer: '고객A' })`
        );
        if (!added?.ok || !added.item?.id) throw new Error('todo.add 실패');
        const todoId = added.item.id;
        await cdpEval(chat.webSocketDebuggerUrl, "window.cemong.todo.list({ status: 'open' })");
        await cdpEval(chat.webSocketDebuggerUrl, `window.cemong.todo.update(${JSON.stringify(todoId)}, { status: 'done' })`);
        await cdpEval(chat.webSocketDebuggerUrl, `window.cemong.todo.remove(${JSON.stringify(todoId)})`);

        // 3. 팀 창·설정 창·대화 창 열고 닫기 반복
        for (const pageName of ['team', 'settings']) {
          await cdpEval(pet.webSocketDebuggerUrl, `window.cemong.app.open('${pageName}')`);
          const win = await waitForTarget(cdpPort, (t) => t.url.includes(`/${pageName}/index.html`), 10000);
          await delay(400);
          await cdpEval(win.webSocketDebuggerUrl, 'window.cemong.app.close()').catch(() => {});
          await waitForWindowClosed(cdpPort, (t) => t.url.includes(`/${pageName}/index.html`), 5000);
        }
        await cdpEval(chat.webSocketDebuggerUrl, 'window.cemong.app.close()').catch(() => {});
        await waitForWindowClosed(cdpPort, (t) => t.url.includes('/chat/index.html'), 5000);
        await delay(500);
      } catch (err) {
        cycleErrors += 1;
        console.warn(`[soak] cycle ${cycle} 오류:`, err.message);
      }

      if (Date.now() - lastSampleAt >= sampleEveryMs) {
        await recordSample();
        lastSampleAt = Date.now();
      }
    }

    if (!unexpectedExit) await recordSample();
  } finally {
    shuttingDown = true;
    // 먼저 정상 종료(app.quit)를 보내 before-quit 정리 경로가 모두 실행되게 한다.
    try { if (child.connected) child.send('soak-quit'); } catch { /* 무시 */ }
    const gracefulWait = Date.now() + 6000;
    while (child.exitCode === null && Date.now() < gracefulWait) await delay(200);
    if (child.exitCode === null) {
      try { child.kill(); } catch { /* 무시 */ }
      const forceWait = Date.now() + 3000;
      while (child.exitCode === null && Date.now() < forceWait) await delay(200);
    }
    // 종료 후에도 자식 프로세스가 남아 있는지 확인한다.
    try {
      const after = await sampleProcessTree(child.pid);
      lingeringProcs = after.totalProcs;
      if (lingeringProcs > 0) {
        for (const p of after.procs || []) {
          try { process.kill(p.pid); } catch { /* 무시 */ }
        }
      }
    } catch { /* 무시 */ }
    await fakeAi.close();
    if (!opts.keepTemp) {
      await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  const analysis = analyzeSamples(samples, {
    cycleErrors,
    unexpectedExit,
    lingeringProcs,
    aiRequests: fakeAi.getRequests(),
    minAiRequests: Math.max(1, Math.min(3, cycle))
  });
  const report = {
    ok: analysis.ok,
    minutes: opts.minutes,
    elapsedSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    cycles: cycle,
    aiRequests: fakeAi.getRequests(),
    cycleErrors,
    unexpectedExit,
    lingeringProcs,
    reasons: analysis.reasons,
    summary: analysis.summary,
    samples
  };
  if (opts.reportPath) {
    fs.mkdirSync(path.dirname(path.resolve(opts.reportPath)), { recursive: true });
    fs.writeFileSync(opts.reportPath, JSON.stringify(report, null, 2), 'utf8');
  }
  console.log('\n=== CE몽 Soak 시험 결과 ===');
  console.log(`판정: ${report.ok ? 'SOAK OK' : 'SOAK FAIL'}`);
  console.log(`경과: ${report.elapsedSec}초 · 반복: ${report.cycles}회 · 가짜 AI 호출: ${report.aiRequests}회 · 오류: ${report.cycleErrors}회`);
  if (report.summary) {
    const { memory, handles, childCount, logBytes, dbBytes } = report.summary;
    console.log(`메모리(MB): 초기중앙 ${memory.earlyMedian} → 후반중앙 ${memory.lateMedian} (변화 ${memory.delta >= 0 ? '+' : ''}${memory.delta}MB, 기울기 ${memory.slopePerMin}MB/분, 최대 ${memory.max}MB)`);
    console.log(`핸들 수:    초기중앙 ${handles.earlyMedian} → 후반중앙 ${handles.lateMedian} (변화 ${handles.delta >= 0 ? '+' : ''}${handles.delta}, 기울기 ${handles.slopePerMin}/분, 최대 ${handles.max})`);
    console.log(`자식 수:    초기중앙 ${childCount.earlyMedian} → 후반중앙 ${childCount.lateMedian} (최소 ${childCount.min}, 최대 ${childCount.max})`);
    console.log(`기록 크기:  ${logBytes.first}B → ${logBytes.last}B (DB: ${dbBytes.first}B → ${dbBytes.last}B)`);
  }
  if (!report.ok) {
    for (const r of report.reasons) console.error('실패 사유:', r);
  }
  return report;
}

if (require.main === module) {
  runSoak(parseArgs(process.argv.slice(2)))
    .then((r) => process.exit(r.ok ? 0 : 1))
    .catch((err) => {
      console.error('[soak] 실행 실패:', err?.stack || err);
      process.exit(1);
    });
}

module.exports = { parseArgs, analyzeSamples, startFakeAiServer, linearSlopePerMin, runSoak };
