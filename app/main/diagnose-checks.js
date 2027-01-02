'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { checkPrivacy } = require('./privacy/check');

module.exports = function addChecks({ jobs, runWithTimeout, ms, cfg, log, sight, computer, connections,
  drive, isEncryptionAvailable, useOpenCode, privacyState, ledgerState, peersState, updateState }) {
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

    jobs.push(runWithTimeout('drive_encryption', 'Windows 드라이브 암호화', ms.powershell, () => drive, 'Windows에서 드라이브 암호화 상태를 확인해 주세요.'));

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

};
