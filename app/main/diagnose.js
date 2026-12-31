'use strict';
// 자가 진단. AI를 절대 부르지 않고 각 점검마다 개별 제한 시간과 예외 차단을 둔다.
// Electron을 직접 require하지 않으므로 단위 테스트와 --doctor에서 똑같이 돌릴 수 있다.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { checkModel } = require('./opencode/settings');
const { createMcpServer } = require('./opencode/mcpServer');
const { maskText } = require('./log');
const { checkPrivacy } = require('./privacy/check');
const { loadPacks } = require('./packs');

const MB = 1024 * 1024;
const GB = 1024 * MB;
const STATUS_TAG = { ok: 'OK', warn: 'WARN', fail: 'FAIL', skip: 'SKIP' };

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '알 수 없음';
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  return `${Math.round(bytes / MB)} MB`;
}

// 개별 점검이 멈추거나 예외를 던져도 전체 진단이 끊기지 않게 감싼다.
async function runWithTimeout(id, label, ms, fn, fallbackFix) {
  let timer;
  try {
    const res = await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms);
      })
    ]);
    return {
      id,
      label,
      status: ['ok', 'warn', 'fail', 'skip'].includes(res?.status) ? res.status : 'fail',
      // 오류 메시지도 300자까지만 보여 준다.
      detail: String(res?.detail || '').slice(0, 300),
      fix: res?.status === 'ok' || res?.status === 'skip' ? '' : String(res?.fix || fallbackFix || '')
    };
  } catch (e) {
    const timedOut = e?.message === 'timeout';
    return {
      id,
      label,
      status: 'fail',
      detail: timedOut ? `확인 시간이 초과됐어(${Math.round(ms / 1000)}초).` : '확인하는 중에 오류가 났어.',
      fix: fallbackFix || '잠시 뒤 다시 진단해 보고, 계속 안 되면 로그 파일을 확인해 줘.'
    };
  } finally {
    clearTimeout(timer);
  }
}

// 임시 로컬 도구 서버(127.0.0.1)를 잠깐 띄워 ping 응답을 확인하고 바로 닫는다.
async function defaultProbeToolServer(timeoutMs = 4000) {
  const mcp = createMcpServer({ listTools: () => [], onCall: async () => ({}) });
  try {
    const { url, token } = await mcp.start();
    const target = new URL(url);
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const res = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          authorization: `Bearer ${token}`
        }
      }, (resp) => {
        let raw = '';
        resp.setEncoding('utf8');
        resp.on('data', (c) => { raw += c; });
        resp.on('end', () => resolve({ status: resp.statusCode, raw }));
      });
      req.on('timeout', () => { req.destroy(new Error('timeout')); });
      req.on('error', reject);
      req.end(body);
    });
    if (res.status !== 200) return { ok: false, error: `도구 서버가 예상과 다른 응답(${res.status})을 보냈어.` };
    const parsed = JSON.parse(res.raw);
    return parsed?.id === 1 && !parsed.error
      ? { ok: true }
      : { ok: false, error: '도구 서버 응답 형식이 맞지 않아.' };
  } catch (e) {
    return { ok: false, error: e.message === 'timeout' ? '127.0.0.1 응답 시간이 초과됐어.' : '127.0.0.1 로컬 도구 서버에 연결하지 못했어.' };
  } finally {
    try { await mcp.stop(); } catch { /* 무시 */ }
  }
}

function formatReport(items, nowDate, mask) {
  const counts = { ok: 0, warn: 0, fail: 0, skip: 0 };
  for (const item of items) counts[item.status] = (counts[item.status] || 0) + 1;
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${nowDate.getFullYear()}-${pad(nowDate.getMonth() + 1)}-${pad(nowDate.getDate())} ${pad(nowDate.getHours())}:${pad(nowDate.getMinutes())}:${pad(nowDate.getSeconds())}`;
  const lines = [
    `CE몽 자가 진단 결과 (${stamp})`,
    `요약: 정상 ${counts.ok} · 주의 ${counts.warn} · 실패 ${counts.fail} · 건너뜀 ${counts.skip}`,
    ''
  ];
  for (const item of items) {
    lines.push(`[${STATUS_TAG[item.status] || 'FAIL'}] ${item.label}: ${item.detail}`);
    if (item.fix) lines.push(`  -> 조치: ${item.fix}`);
  }
  return mask(lines.join('\n'));
}

// doctor.cmd 옆에 보고서를 먼저 써 보고, 읽기 전용이면 사용자 데이터 폴더에 저장한다.
function writeDoctorReport({ text, preferredDir, fallbackDir, fileName = 'doctor-report.txt' }) {
  const dirs = [preferredDir, fallbackDir].filter(Boolean);
  for (const dir of dirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, fileName);
      fs.writeFileSync(target, `${text}\n`, 'utf8');
      return { ok: true, path: target, fallback: dir !== preferredDir };
    } catch { /* 읽기 전용 등 쓰기 불가면 다음 경로 시도 */ }
  }
  return { ok: false, path: null, fallback: false };
}

// --doctor 종료 코드: 실패 항목이 하나라도 있거나 보고서 저장이 안 됐으면 1이다.
function doctorExitCode({ items, saved }) {
  const hasFail = Array.isArray(items) && items.some((i) => i?.status === 'fail');
  return hasFail || !saved?.ok ? 1 : 0;
}

function createDiagnose({
  appVersion = '',
  electronVersion = process.versions.electron || '',
  nodeVersion = process.versions.node || '',
  platform = process.platform,
  arch = process.arch,
  dataDir,
  config,
  packStatus,
  engine,
  computer,
  connections,
  log,
  isEncryptionAvailable = () => false,
  probeToolServer = defaultProbeToolServer,
  privacyState, ledgerState, teamState, peersState, updateState, sight, statfs = (p) => fsp.statfs(p), now = () => new Date(),
  userProfile = process.env.USERPROFILE || process.env.HOME || '',
  timeouts = {}
} = {}) {
  const ms = {
    fast: 4000,
    disk: 4000,
    opencode: 12000,
    models: 15000,
    toolServer: 5000,
    team: 6000,
    powershell: 25000,
    connections: 5000,
    ...timeouts
  };
  const mask = (s) => (log?.mask ? log.mask(s) : maskText(s, { userProfile, extraPatterns: config?.policy?.()?.redactPatterns || [] }));
  const getCfg = () => config?.get?.() || {};
  const getPol = () => config?.policy?.() || { broken: false, errors: [], loaded: [] };
  const getCfgStatus = () => config?.status?.() || {
    settingsNotice: null,
    saveBlocked: null,
    policyBroken: Boolean(getPol().broken),
    policyErrors: getPol().errors || [],
    policyWarnings: getPol().warnings || [],
    policyLoaded: getPol().loaded || []
  };

  async function run() {
    const cfg = getCfg();
    const pol = getPol();
    const cfgStatus = getCfgStatus();
    const useOpenCode = (cfg.engine?.kind || 'opencode') === 'opencode';

    // 점검끼리 기다릴 일이 없으므로 함께 돌린다. 느린 하나(공유 폴더, 로그인)가 나머지를 붙잡지 않는다.
    const jobs = [];

    // 1. 앱과 Electron 버전
    jobs.push(runWithTimeout('app', '앱 버전', ms.fast, () => {
      const parts = [
        `CE몽 ${appVersion || '알 수 없음'}`,
        electronVersion ? `Electron ${electronVersion}` : null,
        nodeVersion ? `Node ${nodeVersion}` : null,
        `${platform} ${arch}`
      ].filter(Boolean);
      return { status: 'ok', detail: parts.join(' · ') };
    }, '앱을 다시 설치해 줘.'));

    // 2. 데이터 폴더 쓰기 가능 여부와 디스크 여유 공간 (실제 DB는 건드리지 않는다)
    jobs.push(runWithTimeout('data_dir', '데이터 폴더', ms.disk, async () => {
      if (!dataDir) return { status: 'fail', detail: '데이터 폴더 경로가 비어 있어.', fix: 'CE몽을 다시 켜서 데이터 폴더를 확인해 줘.' };
      await fsp.mkdir(dataDir, { recursive: true });
      const probe = path.join(dataDir, `.cemong-diag-${randomUUID().slice(0, 8)}.tmp`);
      const token = `ok-${Date.now()}`;
      try {
        await fsp.writeFile(probe, token, 'utf8');
        const readBack = await fsp.readFile(probe, 'utf8');
        if (readBack !== token) return { status: 'fail', detail: '데이터 폴더 쓰기 검증에 실패했어.', fix: '데이터 폴더의 쓰기 권한과 디스크 상태를 확인해 줘.' };
      } finally {
        await fsp.rm(probe, { force: true }).catch(() => {});
      }
      let freeBytes = null;
      try {
        const info = await statfs(dataDir);
        const blocks = Number.isFinite(info?.bavail) ? info.bavail : info?.bfree;
        if (Number.isFinite(blocks) && Number.isFinite(info?.bsize)) freeBytes = blocks * info.bsize;
      } catch { /* statfs 미지원 환경은 여유 공간만 생략 */ }
      if (freeBytes !== null && freeBytes < 100 * MB) {
        return { status: 'fail', detail: `쓰기는 되지만 디스크 여유 공간이 부족해(${formatBytes(freeBytes)}).`, fix: '디스크 여유 공간을 최소 100MB 이상 비워 줘.' };
      }
      if (freeBytes !== null && freeBytes < 500 * MB) {
        return { status: 'warn', detail: `쓰기 가능 · 여유 공간이 적은 편이야(${formatBytes(freeBytes)}).`, fix: '안정적으로 쓰려면 디스크 공간을 조금 더 비워 줘.' };
      }
      return { status: 'ok', detail: `쓰기 가능${freeBytes !== null ? ` · 여유 공간 ${formatBytes(freeBytes)}` : ''}` };
    }, '사용자 데이터 폴더의 쓰기 권한을 확인해 줘.'));

    // 3. 설정과 정책 파일 유효성
    jobs.push(runWithTimeout('config', '설정 · 정책', ms.fast, () => {
      if (pol.broken || cfgStatus.policyBroken) {
        const reason = (pol.errors?.[0]?.reason || cfgStatus.policyErrors?.[0]?.reason || '형식이 잘못됐어.');
        return {
          status: 'fail',
          detail: `policy.json 파일에 오류가 있어 AI를 꺼 뒀어(${reason})`,
          fix: '앱 폴더 옆의 policy.json을 올바른 JSON으로 고치거나 지운 뒤 CE몽을 다시 켜줘.'
        };
      }
      if (cfgStatus.saveBlocked) {
        // 읽기 오류 등으로 이번 실행 동안 저장이 막혀 있으면 그 이유를 알려 준다.
        return {
          status: 'warn',
          detail: `설정 저장이 이번 실행엔 멈춰 있어. ${cfgStatus.saveBlocked}`,
          fix: '설정 파일을 다른 프로그램이 쓰고 있지 않은지 확인한 뒤 CE몽을 다시 켜줘.'
        };
      }
      if (cfgStatus.settingsNotice) {
        return {
          status: 'warn',
          detail: cfgStatus.settingsNotice.message,
          fix: '설정 화면에서 내 설정 값이 맞는지 한 번 확인해 줘.'
        };
      }
      const warnings = cfgStatus.policyWarnings || pol.warnings || [];
      if (warnings.length) {
        // 모르는 정책 항목은 막지 않고 여기서 경고로만 보여 준다.
        return {
          status: 'warn',
          detail: `policy.json에 모르는 항목이 있지만 무시하고 있어. ${warnings[0]?.reason || ''}`,
          fix: 'policy.json에서 모르는 항목을 정리하면 이 알림이 사라져.'
        };
      }
      const hasPolicy = (cfgStatus.policyLoaded || []).length > 0;
      return { status: 'ok', detail: hasPolicy ? '설정과 팀 정책 파일 정상' : '설정 파일 정상 (적용된 정책 파일 없음)' };
    }, '설정 파일과 policy.json을 확인해 줘.'));

    jobs.push(runWithTimeout('packs', '업무 묶음', ms.fast, () => {
      const enabled = cfg.packs?.enabled;
      const { active, issues } = packStatus ? packStatus() : loadPacks({ enabled }).status(enabled, config?.packReferences?.());
      const summary = active.length ? `사용 중 ${active.join(', ')}` : '사용 중인 묶음이 없어. 공통 기능만 켰어.';
      const reasons = issues.map(({ id, reason }) => `${id ? `${id} · ` : ''}${reason}`);
      return { status: issues.length ? 'warn' : 'ok', detail: [summary, ...reasons].join(' / '),
        fix: issues.length ? '앱에 들어 있는 묶음과 설정 또는 팀 정책을 확인하고 다시 켜줘.' : '' };
    }, '앱의 업무 묶음 폴더를 확인해 줘.'));

    // 4. OpenCode 설치와 버전 (주입된 engine.inspect 사용)
    let openCodeFound = false;
    const installed = runWithTimeout('opencode_bin', 'OpenCode 설치', ms.opencode, async () => {
      if (!useOpenCode) return { status: 'skip', detail: '직접 API 모드를 쓰고 있어서 건너뛰었어.' };
      if (!engine || typeof engine.inspect !== 'function') {
        return { status: 'fail', detail: 'OpenCode 점검 도구가 연결되지 않았어.', fix: 'CE몽을 다시 켜고 설정에서 OpenCode를 확인해 줘.' };
      }
      const r = await engine.inspect();
      if (!r?.ok) {
        return {
          status: 'fail',
          detail: r?.error || 'OpenCode를 찾지 못했어.',
          fix: 'OpenCode를 설치하거나 설정 화면에서 opencode.exe 위치를 직접 골라줘.'
        };
      }
      openCodeFound = true;
      return { status: 'ok', detail: `OpenCode v${r.version}${r.exe ? ` (${r.exe})` : ''}` };
    }, 'OpenCode가 설치되어 있는지 확인하고 설정에서 위치를 지정해 줘.');

    // 5. 모델 선택과 허용 제공자
    jobs.push(installed, runWithTimeout('model', 'AI 모델 · 정책', ms.fast, () => {
      if (pol.broken || cfgStatus.policyBroken) {
        return {
          status: 'fail',
          detail: '정책 파일 오류 때문에 AI 모델 사용이 잠겨 있어.',
          fix: 'policy.json을 고치거나 지운 뒤 CE몽을 다시 켜줘.'
        };
      }
      if (useOpenCode) {
        const m = checkModel(cfg.opencode || {});
        if (!m.ok) {
          const fix = !cfg.opencode?.model
            ? '설정 화면에서 사용할 AI 모델을 골라줘.'
            : '설정 화면에서 회사가 허용한 제공자의 모델을 골라줘.';
          // 아직 안 고른 것은 고장이 아니라 남은 준비 단계다.
          return { status: cfg.opencode?.model ? 'fail' : 'warn', detail: m.error, fix };
        }
        return { status: 'ok', detail: `${cfg.opencode.model} (허용 제공자 확인됨)` };
      }
      const link = connections?.llm?.link();
      if (link?.error) return { status: 'fail', detail: link.error, fix: '설정 → 사내 연결에서 이 연결을 확인해 줘.' };
      if (!link && (!cfg.llm?.baseUrl || !cfg.llm?.model)) return { status: 'fail', detail: '직접 API 주소나 모델 이름이 비어 있어.', fix: '설정 화면에서 사내 AI 주소와 모델 이름을 입력해 줘.' };
      return { status: 'ok', detail: `직접 API · ${link?.model || cfg.llm.model}` };
    }, '설정 화면에서 AI 모델과 허용 제공자를 확인해 줘.'));

    // 6. OpenCode 로그인과 모델 목록 (AI 호출 없음)
    jobs.push(installed.then(() => runWithTimeout('opencode_models', 'OpenCode 로그인', ms.models, async () => {
      if (!useOpenCode) return { status: 'skip', detail: '직접 API 모드를 쓰고 있어서 건너뛰었어.' };
      if (!openCodeFound) return { status: 'skip', detail: 'OpenCode를 찾은 뒤에 로그인 상태를 확인할 수 있어.' };
      if (typeof engine?.models !== 'function') return { status: 'skip', detail: '모델 목록 조회 기능이 연결되지 않았어.' };
      const r = await engine.models();
      if (!r?.ok || !Array.isArray(r.items) || !r.items.length) {
        return {
          status: 'fail',
          detail: r?.error || '사용 가능한 모델 목록을 불러오지 못했어.',
          fix: 'OpenCode를 열어 사내 계정으로 로그인한 뒤 다시 진단해 줘.'
        };
      }
      const chosen = cfg.opencode?.model;
      if (chosen && !r.items.includes(chosen)) {
        return {
          status: 'warn',
          detail: `로그인 확인됨(모델 ${r.items.length}개), 하지만 고른 모델(${chosen})이 목록에 없어.`,
          fix: '설정 화면에서 모델 목록을 새로 불러와 사용 가능한 모델을 다시 골라줘.'
        };
      }
      return { status: 'ok', detail: `로그인 확인됨 · 사용 가능한 모델 ${r.items.length}개` };
    }, 'OpenCode에서 다시 로그인한 뒤 모델 목록을 확인해 줘.')));

    // 7. 127.0.0.1 로컬 도구 서버 연결 확인
    jobs.push(runWithTimeout('tool_server', '도구 서버 (127.0.0.1)', ms.toolServer, async () => {
      const r = await probeToolServer(Math.max(1000, ms.toolServer - 500));
      if (!r?.ok) {
        return {
          status: 'fail',
          detail: r?.error || '127.0.0.1 로컬 도구 서버에 연결하지 못했어.',
          fix: '방화벽이나 보안 프로그램에서 127.0.0.1 로컬 통신을 허용해 줘.'
        };
      }
      return { status: 'ok', detail: '127.0.0.1 로컬 도구 서버 응답 정상' };
    }, '방화벽이나 보안 프로그램에서 127.0.0.1 로컬 연결을 허용해 줘.'));

    // 8. 팀 폴더 읽기/쓰기/삭제 테스트 (내 개인 폴더 안)
    jobs.push(runWithTimeout('team_folder', '팀 폴더', ms.team, async () => {
      const dir = cfg.team?.dir;
      if (!dir) return require('./ledger/health').checkBoard(teamState); // 이슈와 팀 지식을 저장 서버에 두는 팀
      let stat;
      try { stat = await fsp.stat(dir); } catch {
        return { status: 'fail', detail: '팀 폴더에 접근할 수 없어.', fix: '사내 네트워크 연결과 설정의 팀 폴더 경로를 확인해 줘.' };
      }
      if (!stat.isDirectory()) {
        return { status: 'fail', detail: '설정한 팀 경로가 폴더가 아니야.', fix: '설정 화면에서 올바른 팀 공유 폴더를 다시 골라줘.' };
      }
      await fsp.readdir(dir);
      const userId = cfg.user?.id || 'diag-probe';
      const ownDir = path.join(dir, 'issues', userId);
      const hadOwnDir = fs.existsSync(ownDir);
      const probe = path.join(ownDir, `.cemong-diag-${randomUUID().slice(0, 8)}.tmp`);
      const token = `diag-${Date.now()}`;
      try {
        await fsp.mkdir(ownDir, { recursive: true });
        await fsp.writeFile(probe, token, 'utf8');
        const readBack = await fsp.readFile(probe, 'utf8');
        await fsp.unlink(probe);
        if (readBack !== token) {
          return { status: 'fail', detail: '팀 폴더에 쓴 내용을 다시 읽지 못했어.', fix: '공유 폴더의 동기화 상태와 접근 권한을 확인해 줘.' };
        }
        return { status: 'ok', detail: '팀 폴더 읽기·쓰기·삭제 확인 완료' };
      } catch {
        await fsp.rm(probe, { force: true }).catch(() => {});
        return { status: 'fail', detail: '내 팀 폴더에 파일을 쓰거나 지우지 못했어.', fix: '팀 공유 폴더에 쓰기·삭제 권한이 있는지 확인해 줘.' };
      } finally {
        if (!hadOwnDir && userId === 'diag-probe') {
          await fsp.rmdir(ownDir).catch(() => {});
        }
      }
    }, '팀 공유 폴더 연결과 쓰기 권한을 확인해 줘.'));
    jobs.push(runWithTimeout('ledger', '팀 보관함', ms.team, () => require('./ledger/health').checkLedger({ cfg, state: ledgerState }), '팀 폴더나 사내 저장소에 연결되는지 확인해 줘.'));
    jobs.push(runWithTimeout('peers', '동료 우편함', ms.fast, async () => require('./peers/health').checkPeers({ cfg, state: peersState }), '팀 보관함의 연결을 확인해 줘.'));
    jobs.push(runWithTimeout('update', '자동 업데이트', ms.fast, async () => require('./update/health').checkUpdate(updateState?.()), 'CE몽을 다시 켜 줘.'));
    if (sight) jobs.push(runWithTimeout('pictures', '그림·스캔 문서 읽기', ms.powershell, () => sight.health(), 'Windows 도우미가 켜지는지 확인해 줘. 문서와 메일은 그대로 읽을 수 있어.'));

    // 9. PowerShell 도우미 (PC 기능이 켜져 있을 때만)
    jobs.push(runWithTimeout('powershell', 'PowerShell 도우미', ms.powershell, async () => {
      const pcOn = Boolean(
        cfg.capabilities?.window
        || cfg.capabilities?.computer
        || (cfg.computer?.mode && cfg.computer.mode !== 'off')
      );
      if (!pcOn) return { status: 'skip', detail: 'PC 제어·창 읽기 기능이 꺼져 있어서 건너뛰었어.' };
      if (!computer || typeof computer.status !== 'function') {
        return { status: 'fail', detail: 'PC 도우미 모듈이 연결되지 않았어.', fix: 'CE몽을 다시 켜서 PC 제어 설정을 확인해 줘.' };
      }
      const r = await computer.status();
      if (!r?.ok) {
        const why = await (computer.check?.() ?? {});
        return { status: 'fail', detail: why.error || r?.reason || 'PowerShell 도우미를 실행하지 못했어.', fix: why.fix || '보안 프로그램이 powershell.exe를 막는지 확인해 줘.' };
      }
      return { status: 'ok', detail: 'PowerShell 도우미 정상 작동' };
    }, 'Windows PowerShell 실행 정책과 보안 프로그램 차단 여부를 확인해 줘.'));

    // 10. 암호화 저장소 (safeStorage)
    jobs.push(runWithTimeout('safe_storage', '암호화 저장소', ms.fast, async () => {
      const ok = Boolean(typeof isEncryptionAvailable === 'function' ? await isEncryptionAvailable() : isEncryptionAvailable);
      if (ok) return { status: 'ok', detail: 'Windows 암호화 저장소(DPAPI) 사용 가능' };
      return {
        status: useOpenCode ? 'warn' : 'fail',
        detail: 'Windows 암호화 저장소를 사용할 수 없어 인증 키를 저장할 수 없어.',
        fix: 'Windows 사용자 계정 로그인 상태를 확인하고 필요하면 다시 로그인해 줘.'
      };
    }, 'Windows 사용자 계정의 암호화 저장소 상태를 확인해 줘.'));

    jobs.push(runWithTimeout('privacy', '개인정보 방어선', ms.disk, () => checkPrivacy(privacyState?.()), '임시 폴더(%TEMP%)에 쓸 수 있는지 확인해 줘.'));
    // 11. 외부 연결 (주입된 connections.list(), 아직 없을 수 있음)
    jobs.push(runWithTimeout('connections', '외부 연결', ms.connections, async () => {
      if (!connections || typeof connections.list !== 'function') {
        return { status: 'skip', detail: '외부 연결 기능이 아직 연결되지 않았어.' };
      }
      const r = await connections.list();
      if (!r?.ok) {
        return {
          status: 'fail',
          detail: r?.error || '외부 연결 목록을 불러오지 못했어.',
          fix: 'connections.json 파일 형식을 확인해 줘.'
        };
      }
      const errs = Array.isArray(r.errors) ? r.errors : [];
      if (errs.length) {
        return {
          status: 'fail',
          detail: `연결 설정 파일에 고칠 곳이 ${errs.length}건 있어: ${errs.slice(0, 5).join(' / ')}`,
          fix: 'connections.json 파일의 오류 내용을 고친 뒤 다시 불러와 줘.'
        };
      }
      const list = Array.isArray(r.items) ? r.items : [];
      const enabled = list.filter((x) => x.enabled);
      if (!enabled.length) {
        if (r.fileOnly) return { status: list.length ? 'ok' : 'skip', detail: list.length ? `연결 파일 형식 정상 · ${list.length}개 (접속 확인은 앱의 설정 → 진단에서)` : '등록된 외부 연결이 없어.' };
        return { status: 'skip', detail: list.length ? `등록된 연결 ${list.length}개 모두 꺼져 있어.` : '등록된 외부 연결이 없어.' };
      }
      const broken = enabled.filter((x) => x.status === 'error');
      if (broken.length) {
        return {
          status: 'fail',
          detail: `활성 연결 중 ${broken.length}개에 오류가 있어(${broken.map((x) => x.label || x.id).slice(0, 3).join(', ')}).`,
          fix: '설정 화면의 연결 탭에서 오류가 난 연결을 다시 테스트해 줘.'
        };
      }
      const needKey = enabled.filter((x) => x.needsSecret && !x.hasSecret);
      if (needKey.length) {
        return {
          status: 'warn',
          detail: `인증 키가 비어 있는 연결이 ${needKey.length}개 있어.`,
          fix: '설정 화면의 연결 탭에서 필요한 인증 키를 입력해 줘.'
        };
      }
      const needLogin = enabled.filter((x) => x.login?.needed);
      if (needLogin.length) {
        return {
          status: 'warn',
          detail: `회사 계정 로그인이 필요한 연결이 ${needLogin.length}개 있어(${needLogin.map((x) => x.label || x.id).slice(0, 3).join(', ')}).`,
          fix: '설정 화면의 사내 연결에서 해당 연결의 "로그인"을 눌러 줘.'
        };
      }
      return { status: 'ok', detail: `활성 연결 ${enabled.length}개 정상` };
    }, '설정 화면에서 외부 연결 상태를 확인해 줘.'));

    // 12. 최근 오류 기록: 시각·영역·오류 종류만 보여 줘 자유 형식 메시지가 새지 않게 한다.
    jobs.push(runWithTimeout('last_error', '최근 오류 기록', ms.fast, () => {
      const errSummary = log?.lastErrorSummary ? log.lastErrorSummary() : null;
      if (!errSummary) return { status: 'ok', detail: '최근 기록된 오류가 없어.' };
      return {
        status: 'warn',
        detail: errSummary,
        fix: '같은 오류가 반복되면 로그 폴더를 열어 최근 파일을 담당자에게 전달해 줘.'
      };
    }, '로그 폴더에서 최근 오류 파일을 확인해 줘.'));

    const maskedItems = (await Promise.all(jobs)).map((item) => ({
      ...item,
      detail: mask(item.detail),
      fix: item.fix ? mask(item.fix) : ''
    }));
    const text = formatReport(maskedItems, now(), mask);
    return { ok: true, items: maskedItems, text };
  }

  return { run };
}

module.exports = { createDiagnose, writeDoctorReport, doctorExitCode, defaultProbeToolServer };
