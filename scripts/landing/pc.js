'use strict';
// 받은 파일과 이 PC를 본다. 인터넷이나 AI에 접속하지 않는다.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { KIT_MANIFEST } = require('../package');
const { defaultProbeToolServer } = require('../../app/main/diagnose');
const { createTaskHelper } = require('../../app/main/computer/taskHelper');
const { whyBlocked } = require('../../app/main/powershell');
const { checkPrivacy } = require('../../app/main/privacy/check');
const { ok, warn, fail, skip, some } = require('./checks');

const GB = 1024 ** 3;

const run = (exe, args, ms = 15000) => new Promise((resolve) => {
  execFile(exe, args, { timeout: ms, windowsHide: true, encoding: 'utf8' }, (error, out) => resolve({ ok: !error, out: String(out || '').trim() }));
});

const sha256 = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
});

// 받은 그대로인지 본다. 앱 코드는 사내에서 고치며 쓰는 것이라 달라져도 괜찮고, 빠진 파일과 달라진 실행기만 막는다.
async function compareKit(root) {
  let manifest;
  try { manifest = JSON.parse(await fsp.readFile(path.join(root, KIT_MANIFEST), 'utf8')); } catch (e) {
    return e.code === 'ENOENT' ? null : { broken: true };
  }
  const missing = [];
  const changed = [];
  const later = manifest.later && !fs.existsSync(path.join(root, 'runtime', 'electron.exe')); // 가벼운 키트에 아직 실행기를 안 넣음
  const files = { ...manifest.files, ...(later ? {} : manifest.later) };
  for (const [file, want] of Object.entries(files)) {
    const full = path.join(root, file);
    const stat = await fsp.stat(full).catch(() => null);
    if (!stat) missing.push(file);
    else if (stat.size !== want.size || await sha256(full) !== want.sha256) changed.push(file);
  }
  return { version: manifest.version, total: Object.keys(files).length, missing, changed, later };
}

async function kitGate({ check, root }) {
  process.noAsar = true; // 실행기 안의 묶음 파일도 파일 하나로 본다
  await check('kit_files', '빠지거나 상한 파일', async () => {
    const kit = await compareKit(root);
    if (!kit) return skip('키트 목록이 없는 개발 저장소라 건너뜀');
    if (kit.broken) return fail(`${KIT_MANIFEST}을 읽지 못함`, 'ZIP을 새 폴더에 다시 풀어요.');
    if (kit.missing.length) return fail(`없는 파일 ${kit.missing.length}개: ${some(kit.missing)}`, 'ZIP을 새 폴더에 다시 풀어요. 계속 사라지면 보안 프로그램의 격리 기록을 확인해요.');
    const runtime = kit.changed.filter((f) => f.startsWith('runtime/'));
    if (runtime.length) return fail(`실행기 파일이 받은 것과 다름: ${some(runtime)}`, '쓰지 말고 ZIP을 새 폴더에 다시 풀어요. 서명을 새로 했다면 이 결과를 보안 담당자에게 보여줘요.');
    if (kit.later) return fail(`v${kit.version} · 실행기(runtime 폴더)가 아직 없음. 나머지 파일 ${kit.total}개는 있음`, 'docs/RUNTIME.txt대로 실행기를 반입해 넣어요. 그전에도 scout.cmd, align.cmd, work.cmd는 돼요.');
    return ok(`v${kit.version} · 파일 ${kit.total}개${kit.changed.length ? ` (사내에서 고친 파일 ${kit.changed.length}개)` : ' 모두 받은 그대로'}`);
  }, 180000);
  await check('kit_blocked', 'Windows 차단 표시', async () => {
    const files = [process.execPath, path.join(root, 'landing.cmd')];
    const blocked = files.filter((f) => { try { return fs.readFileSync(`${f}:Zone.Identifier`, 'utf8').includes('ZoneId=3'); } catch { return false; } });
    return blocked.length ? warn('인터넷에서 받은 파일로 표시돼 있음', 'ZIP 파일 → 속성 → "차단 해제"를 누르고 다시 풀면 경고 창이 사라져요.') : ok('차단 표시 없음');
  });
  await check('kit_path', '폴더 위치', () => {
    if (root.startsWith('\\\\')) return warn('네트워크 폴더에서 실행 중', '내 PC 폴더로 옮겨요. 공유 폴더에서는 느리고 여럿이 동시에 쓰면 엉켜요.');
    if (root.length > 120) return warn(`경로가 깊음(${root.length}자)`, 'C:\\tools\\CEmong처럼 짧은 곳으로 옮겨요. 경로가 260자를 넘으면 파일을 못 읽어요.');
    return ok(`${root.length}자`);
  });
}

async function pcGate({ check, dataDir, env = process.env }) {
  await check('pc_windows', 'Windows와 사양', () => {
    const memory = os.totalmem() / GB;
    const text = `${os.version()} ${os.release()} · ${process.arch} · 메모리 ${memory.toFixed(0)}GB · Electron ${process.versions.electron || '없음'}`;
    if (process.platform !== 'win32' || process.arch !== 'x64') return fail(text, 'Windows 10/11 64비트 PC에서 실행해요.');
    return memory < 7.5 ? warn(text, '돌아가지만 다른 프로그램과 함께 쓰면 느릴 수 있어요. 캐릭터 설정에서 절전을 켜요.') : ok(text);
  });
  await check('pc_data', '내 데이터 폴더 쓰기', async () => {
    const probe = path.join(dataDir, `.landing-${process.pid}.tmp`);
    const made = !fs.existsSync(dataDir);
    await fsp.mkdir(dataDir, { recursive: true });
    try { await fsp.writeFile(probe, 'ok'); } finally {
      await fsp.rm(probe, { force: true });
      if (made) await fsp.rmdir(dataDir).catch(() => {});
    }
    const info = await fsp.statfs(path.dirname(dataDir));
    const free = (info.bavail * info.bsize) / GB;
    return free < 1 ? warn(`남은 공간 ${free.toFixed(1)}GB`, '1GB 이상 비워 두면 안전해요.') : ok(`쓰기 가능 · 남은 공간 ${free.toFixed(0)}GB`);
  });
  await check('pc_privacy', '개인정보 방어선', () => {
    const r = checkPrivacy();
    return r.status === 'ok' ? ok(r.detail) : r.status === 'warn' ? warn(r.detail, '최근에 고친 규칙이나 redactPatterns가 너무 넓지 않은지 봐요.') : fail(r.detail, 'app/main/privacy 폴더와 app/main/store/guard.js를 받은 그대로 되돌려요. 그 전에는 나눠주지 않아요.');
  });
  await check('pc_loopback', '내 PC 안 통신(127.0.0.1)', async () => {
    const r = await defaultProbeToolServer(4000);
    return r.ok ? ok('정상') : fail(r.error, '보안 프로그램에서 이 폴더의 electron.exe가 127.0.0.1에 여는 연결을 허용해요. 밖에서 들어오는 연결은 필요 없어요.');
  });
  await check('pc_powershell', 'PowerShell 도우미', async () => {
    // 명령 한 줄이 아니라 진짜 도우미 파일을 켜 본다. 명령은 되는데 파일은 막는 PC가 많다(Windows의 처음 값이 그렇다). 창은 읽지 않는다.
    const helper = createTaskHelper({ type: 'stay' });
    try { await helper.ready; return ok('도우미가 켜짐'); } catch { const why = await whyBlocked(); return warn(why.detail, why.fix); } finally { helper.close(); }
  }, 45000);
  await check('pc_proxy', '회사 프록시', async () => {
    const names = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].filter((k) => env[k] || env[k.toLowerCase()]);
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const reg = (await run('reg.exe', ['query', key])).out;
    const system = /ProxyEnable\s+REG_DWORD\s+0x1/.test(reg) ? 'Windows 프록시 켜짐' : /AutoConfigURL\s+REG_SZ\s+\S/.test(reg) ? 'Windows 자동 구성(PAC)' : 'Windows 프록시 없음';
    // 앱의 화면 쪽 통신은 Windows 설정을 따르고, OpenCode는 환경 변수를 따른다. CE몽은 내 PC 안의 통신을 늘 예외로 둔다.
    return ok(`${system}${names.length ? ` · 환경 변수 ${names.join(', ')}` : ''} (앱은 Windows 설정, OpenCode는 환경 변수를 따름)`);
  });
  await check('pc_certs', '회사 인증서', () => {
    if (typeof tls.getCACertificates !== 'function') return skip('이 실행기에서는 확인할 수 없음');
    const count = tls.getCACertificates('system').length;
    return count ? ok(`Windows에 등록된 인증서 ${count}개를 함께 사용`) : warn('Windows 인증서 저장소를 읽지 못함', '사내 주소에서 인증서 오류가 나면 사내 루트 인증서가 설치됐는지 확인해요.');
  });
}

module.exports = { kitGate, pcGate, compareKit };
