'use strict';
// 하루 단위 오류 기록. 7일 보관, 파일당 2MB 상한, 동기 쓰기, 절대 예외를 던지지 않는다.
// 대화·자료·프롬프트·도구 인자·비밀값은 남기지 않고, 경로와 주소의 민감한 부분은 모두 가린다.
const fs = require('node:fs');
const path = require('node:path');
const { redact } = require('./team/redact');

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_KEEP_DAYS = 7;
const FILE_RE = /^cemong-(\d{4}-\d{2}-\d{2})\.log$/;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function dayString(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// URL의 쿼리 문자열(?...)과 #조각, 자격 증명(user:pass@)을 제거해 토큰이나 검색어가 남지 않게 한다.
function dropUrlQueries(text) {
  return String(text)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s<>"'/@]+@/gi, '$1')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s<>"'?#)\]]+)(?:\?[^\s<>"'#)\]]*)?(?:#[^\s<>"')\]]*)?/gi, '$1');
}

// token, access_token, refresh_token, id_token, authorization, api_key, password, secret, cookie와
// 그 변형(my_token, client_secret, set-cookie 등) 키의 값을 key=value, JSON, 콜론 표기에서 모두 가린다.
const SECRET_KEY_RE = /(?<![A-Za-z0-9_-])["']?(?:[A-Za-z0-9]+[_-])?(?:token|authorization|api[_-]?key|apikey|password|passwd|pwd|secret|cookie)(?:[_-][A-Za-z0-9_-]+)?["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|Bearer[ \t]+[A-Za-z0-9._~+/=-]+|Basic[ \t]+[A-Za-z0-9._~+/=]+|[^\s"'{}\[\],;&]+)/gi;

function maskSecretKeyValues(text) {
  return String(text).replace(SECRET_KEY_RE, '[비밀]');
}

// Windows 사용자 폴더 경로(역슬래시, 슬래시, JSON 이스케이프, file URL 인코딩 포함)를 %USERPROFILE%로 바꾼다.
function replaceUserProfile(text, userProfile) {
  const raw = String(userProfile || '').trim().replace(/[\\/]+$/, '');
  if (raw.length < 4) return String(text);
  const slash = raw.replace(/\\/g, '/');
  const variants = new Set([
    raw,
    slash,
    raw.replace(/\\/g, '\\\\'),
    encodeURI(slash)
  ]);
  const pattern = [...variants]
    .filter((v) => v.length >= 4)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join('|');
  if (!pattern) return String(text);
  return String(text).replace(new RegExp(pattern, 'gi'), '%USERPROFILE%');
}


function maskPaths(text) {
  const hide = (raw) => {
    let value = raw.replace(/^file:\/{2,3}(?=[a-z]:)/i, '').replace(/^file:\/\//i, '\\\\');
    try { value = decodeURI(value); } catch { /* 인코딩이 깨졌으면 보이는 경로를 가린다 */ }
    value = value.replace(/[\\/]+/g, '\\').replace(/^\\\?\\(?:UNC\\)?/i, '').replace(/\\+$/, '');
    if (/^[a-z]:\\(?:Program Files(?: \(x86\))?|ProgramData|Windows)(?:\\|$)/i.test(value) && !/\\\.\.(?:\\|$)/.test(value)) return raw;
    const ours = /\\(app\\(?:main|renderer)\\[\w.\\-]+)$/.exec(value); if (ours) return `…\\${ours[1]}`; // 우리 소스의 자리는 남겨야 어디서 난 오류인지 안다
    const parts = value.split('\\').filter(Boolean);
    return '…\\' + (parts.length > 1 ? parts.at(-1) : '');
  };
  // 따옴표 안의 경로는 이름에 공백이 있어도 한 덩어리로 읽는다.
  return text.replace(/(["'])((?:file:\/\/|[a-z]:[\\/]|\\\\)[^"'\r\n]*?)\1|(?<![\w/\\])(?:file:\/\/(?:\/?[a-z]:[\\/]|\/)?|(?:\\\\\?\\)?[a-z]:[\\/]|\\\\(?:\?\\UNC\\)?)(?:[^\\/:*?"'<>\r\n|]+[\\/]+)*[^\\/:*?"'<>\s|,;()[\]]*/gi,
    (all, quote, quoted) => quote ? quote + hide(quoted) + quote : hide(all));
}

// 로그와 진단 보고서 모두 같은 가리기 규칙을 거친다.
function maskText(text, { userProfile = process.env.USERPROFILE || process.env.HOME || '', extraPatterns = [] } = {}) {
  try {
    let out = String(text ?? '');
    out = dropUrlQueries(out);
    out = maskSecretKeyValues(out);
    out = replaceUserProfile(maskPaths(out), userProfile);
    out = redact(out, { extraPatterns }).text;
    return out;
  } catch {
    return '[마스킹 오류]';
  }
}

// 에러나 인자에서 민감한 본문이 섞이지 않도록 안전한 메타 정보만 뽑아 한 줄로 만든다.
function formatArg(arg) {
  if (arg == null) return '';
  if (arg instanceof Error) {
    const code = arg.code ? `[${arg.code}]` : '';
    // 오류 메시지는 300자까지만 남겨 긴 본문이 통째로 새는 일을 막는다.
    const head = `${arg.name || 'Error'}${code}: ${String(arg.message || '').slice(0, 300)}`;
    const stack = typeof arg.stack === 'string'
      ? arg.stack.split(/\r?\n/).slice(1, 7).map((l) => l.trim()).filter(Boolean).join(' | ')
      : '';
    return stack ? `${head} (${stack.slice(0, 700)})` : head;
  }
  if (typeof arg === 'string') return arg.slice(0, 500);
  if (typeof arg === 'number' || typeof arg === 'boolean') return String(arg);
  if (Array.isArray(arg)) {
    return arg.slice(0, 10).map((x) => (typeof x === 'string' ? x.slice(0, 120) : typeof x)).join(', ');
  }
  if (typeof arg === 'object') {
    const parts = [];
    for (const k of ['name', 'code', 'status', 'kind', 'reason', 'message']) {
      if (typeof arg[k] === 'string' || typeof arg[k] === 'number') parts.push(`${k}=${String(arg[k]).slice(0, 120)}`);
    }
    return parts.length ? `{${parts.join(', ')}}` : '[Object]';
  }
  return '';
}

// 마스킹된 로그 줄에서 시각·영역·오류 종류(name/code)만 뽑는다. 본문 문장은 절대 넣지 않는다.
function summarizeErrorLine(maskedLine) {
  const m = String(maskedLine).match(/^(\S+)\s+\[ERROR\]\s+\[([^\]]*)\]\s*(.*)$/);
  if (!m) return null;
  const [, time, area, head] = m;
  const parts = [time, area ? `[${area}]` : ''].filter(Boolean);
  // 오류 종류는 JS 관례상 ...Error로 끝나는 이름과 [CODE] 또는 code=X 표기만 믿는다.
  const nameMatch = head.match(/^((?:[A-Za-z][A-Za-z0-9_.-]*)?Error)\b(?:\[([A-Z0-9_]+)\])?/);
  if (nameMatch) {
    parts.push(nameMatch[2] ? `${nameMatch[1]}[${nameMatch[2]}]` : nameMatch[1]);
  } else {
    const kv = head.match(/(?:^|[\s,([{])(?:code|errcode)=([A-Za-z0-9_-]{2,})/i);
    if (kv) parts.push(kv[1]);
  }
  return parts.join(' ').slice(0, 300);
}

function createLog({
  dir,
  now = () => new Date(),
  userProfile = process.env.USERPROFILE || process.env.HOME || '',
  maxBytes = DEFAULT_MAX_BYTES,
  keepDays = DEFAULT_KEEP_DAYS,
  extraPatterns = () => []
} = {}) {
  let activeDay = '';
  let currentBytes = 0;
  let capped = false;
  let prunedDay = '';

  const patterns = () => {
    try { return typeof extraPatterns === 'function' ? (extraPatterns() || []) : (extraPatterns || []); } catch { return []; }
  };
  const mask = (text) => maskText(text, { userProfile, extraPatterns: patterns() });
  const fileFor = (date = now()) => path.join(dir, `cemong-${dayString(date)}.log`);

  // 보관 일수(기본 7일)가 지난 로그 파일을 지운다. 날짜가 바뀔 때 한 번만 훑는다.
  function prune(todayDate) {
    const todayKey = dayString(todayDate);
    if (prunedDay === todayKey) return;
    prunedDay = todayKey;
    try {
      const todayMs = Date.UTC(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());
      const names = fs.readdirSync(dir);
      for (const name of names) {
        const m = name.match(FILE_RE);
        if (!m) continue;
        const [y, mo, d] = m[1].split('-').map(Number);
        const fileMs = Date.UTC(y, mo - 1, d);
        const ageDays = Math.floor((todayMs - fileMs) / 86400000);
        if (ageDays >= keepDays) {
          try { fs.unlinkSync(path.join(dir, name)); } catch { /* 사용 중이면 다음에 정리 */ }
        }
      }
    } catch { /* 폴더가 없거나 접근 불가면 무시 */ }
  }

  function syncDay(date) {
    const day = dayString(date);
    const target = path.join(dir, `cemong-${day}.log`);
    if (day !== activeDay) {
      activeDay = day;
      capped = false;
      try { currentBytes = fs.statSync(target).size; } catch { currentBytes = 0; }
      if (currentBytes >= maxBytes) capped = true;
    }
    return target;
  }

  function write(level, tag, ...args) {
    if (!dir) return false;
    try {
      const date = now();
      fs.mkdirSync(dir, { recursive: true });
      prune(date);
      const target = syncDay(date);
      if (capped) return false;
      const body = [tag, ...args].map(formatArg).filter(Boolean).join(' ').replace(/[\r\n]+/g, ' ');
      const line = `${date.toISOString()} [${String(level || 'INFO').toUpperCase()}] ${mask(body).slice(0, 1800)}\n`;
      const buf = Buffer.from(line, 'utf8');
      if (currentBytes + buf.length > maxBytes) {
        capped = true;
        const marker = Buffer.from(`${date.toISOString()} [WARN] [log] 오늘 기록 용량 한도에 도달해 이후 기록을 생략합니다.\n`, 'utf8');
        if (currentBytes + marker.length <= maxBytes) {
          fs.appendFileSync(target, marker);
          currentBytes += marker.length;
        }
        return false;
      }
      fs.appendFileSync(target, buf);
      currentBytes += buf.length;
      return true;
    } catch {
      return false;
    }
  }

  // console.error / console.warn을 가로채 파일에도 남긴다. 재귀 호출은 막는다.
  function captureConsole(con = console) {
    const origError = con.error.bind(con);
    const origWarn = con.warn.bind(con);
    let busy = false;
    con.error = (...args) => {
      if (!busy) {
        busy = true;
        try { write('ERROR', '[main]', ...args); } finally { busy = false; }
      }
      try { origError(...args); } catch { /* 닫힌 파이프 등 무시 */ }
    };
    con.warn = (...args) => {
      if (!busy) {
        busy = true;
        try { write('WARN', '[main]', ...args); } finally { busy = false; }
      }
      try { origWarn(...args); } catch { /* 무시 */ }
    };
    return () => { con.error = origError; con.warn = origWarn; };
  }

  // 렌더러 창에서 나는 오류·경고를 기록한다. 본문에는 사용자가 화면에 쓴 내용이 섞일 수 있어
  // 등급·파일·줄만 남기고 preload 오류·로드 실패도 함께 본다.
  function captureWebContents(wc, name = 'renderer') {
    if (!wc || typeof wc.on !== 'function') return;
    // Electron 35+는 인자 1개(이벤트 객체)를 권장한다. 매개변수가 1개여야 폐기 경고가 나지 않는다.
    wc.on('console-message', (ev) => {
      try {
        const level = ev?.level;
        const isError = level === 'error' || level === 3;
        const isWarn = level === 'warning' || level === 2;
        if (!isError && !isWarn) return;
        const source = String(ev?.sourceId || '').split(/[?#]/)[0]; // 물음표 뒤를 먼저 떼야 줄 번호가 함께 지워지지 않는다
        const line = Number.isFinite(ev?.lineNumber) ? ev.lineNumber : 0;
        write(isError ? 'ERROR' : 'WARN', `[renderer:${name}]`, `${isError ? 'error' : 'warning'} ${source}:${line}`);
      } catch { /* 무시 */ }
    });
    wc.on('preload-error', (_e, preloadPath, err) => {
      write('ERROR', `[renderer:${name}:preload]`, preloadPath || '', err);
    });
    wc.on('did-fail-load', (_e, code, desc, url) => {
      if (code === -3) return; // 정상 취소(ERR_ABORTED)는 제외
      write('ERROR', `[renderer:${name}:load]`, `code=${code}`, desc || '', url || '');
    });
  }

  // 최신 로그 파일부터 거꾸로 찾아 마지막 [ERROR] 줄을 그대로 돌려준다.
  function scanLastErrorLine() {
    if (!dir) return null;
    try {
      const files = fs.readdirSync(dir)
        .filter((n) => FILE_RE.test(n))
        .sort()
        .reverse();
      for (const name of files) {
        let text = '';
        try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
        const lines = text.split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          if (lines[i].includes(' [ERROR] ')) return lines[i];
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  // 자가 진단에서 최근 오류 한 줄을 보여주기 위해 찾은 마지막 [ERROR] 줄을 돌려준다.
  function lastError() {
    const line = scanLastErrorLine();
    return line ? mask(line).slice(0, 300) : null;
  }

  // 진단에 보여 줄 마지막 오류 요약: 시각·영역·오류 종류(name/code)만 담고
  // 자유 형식 메시지는 절대 넣지 않는다.
  function lastErrorSummary() {
    const line = scanLastErrorLine();
    if (!line) return null;
    return summarizeErrorLine(mask(line));
  }

  // "내 데이터 전부 삭제" 시 로그 파일도 깨끗이 지운다.
  function clearAll() {
    activeDay = '';
    currentBytes = 0;
    capped = false;
    prunedDay = '';
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }

  return {
    dir,
    file: fileFor,
    mask,
    write,
    info: (tag, ...args) => write('INFO', tag, ...args),
    warn: (tag, ...args) => write('WARN', tag, ...args),
    error: (tag, ...args) => write('ERROR', tag, ...args),
    captureConsole,
    captureWebContents,
    lastError,
    lastErrorSummary,
    clearAll
  };
}

module.exports = { createLog, maskText, dropUrlQueries, replaceUserProfile, formatArg, summarizeErrorLine };
