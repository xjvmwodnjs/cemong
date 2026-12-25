'use strict';
// 고장 신고서. 회사 밖에서 틀을 고칠 사람에게 줄 한 장짜리 글이다.
// 거르는 방식이 아니라 "정해 둔 것만 적는" 방식이다: 틀의 파일 이름과 줄 번호, 오류의 종류, 틀에 적힌 문장, 판 번호, 숫자.
// 그 밖의 글(화면 내용, 자료, 주소, 이름, 사내에서 만든 코드)은 담는 칸 자체가 없다. 다 쓴 뒤에 사내 낱말이 섞였는지 한 번 더 본다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isCore, readManifest, compare, fingerprint, walk } = require('./owner');
const { clean, WORD } = require('../../app/main/trace');

const WHERE = { 대화: '사내 AI와 대화', 화면: '화면 대신 하기', 연결: '사내 시스템 연결', 보관함: '팀 보관함', 설정: '설정과 첫 실행', 설치: '설치와 업데이트', 캐릭터: '캐릭터와 창', 개발: '카드와 개발 도구' };
const HEAD = 'CE몽 틀 고장 신고서 1';
const DAYS = 7;
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const json = (file) => { try { return JSON.parse(read(file).replace(/^\ufeff/, '')); } catch { return null; } };

// 틀의 코드 글. 오류 문장이 틀에 적힌 문장과 같을 때만 적으려고 쓴다.
function coreText(root) {
  const files = new Map();
  for (const rel of walk(root)) if (isCore(rel) && /^(?:app|scripts|work|server)\/.+\.js$/.test(rel)) files.set(rel, read(path.join(root, rel)));
  return { files, all: [...files.values()].join('\n') };
}
const ENGINE = [ // 자바스크립트와 Windows가 내는 정해진 문장. 괄호 안의 이름은 틀에 나오는 것만 적는다
  /^Cannot (?:read|set) propert(?:y|ies) of (?:undefined|null) \((?:reading|setting) '([\w$]+)'\)$/, /^([\w$.]+) is not (?:a function|defined|iterable|a constructor)$/, /^([\w$.]+)\(\.\.\.\) is not a function$/,
  /^Assignment to constant variable\.$/, /^Maximum call stack size exceeded$/, /^Invalid array length$/, /^(?:The operation was aborted|This operation was aborted|fetch failed|terminated|socket hang up)\.?$/, /^Unexpected end of JSON input$/
];
function sentence(message, core) {
  const m = message.trim();
  if (!m) return '';
  if (m.length >= 6 && !/[`$\\]/.test(m) && (core.all.includes(`'${m}'`) || core.all.includes(`"${m}"`) || core.all.includes(`\`${m}\``))) return m;
  for (const rx of ENGINE) { const hit = rx.exec(m); if (hit) return hit[1] && !hit[1].split('.').every((p) => core.all.includes(p)) ? m.replace(hit[1], '(이름)') : m; }
  if (/^Unexpected token/.test(m)) return 'Unexpected token (JSON이 아님)';
  if (/^spawn .* E[A-Z]+$/.test(m)) return `spawn (프로그램) ${m.split(' ').at(-1)}`;
  return `(문장은 뺌, ${m.length}자)`;
}

// 기록 한 줄에서 틀의 자리와 종류만 뽑는다.
function parseLine(line, core) {
  const m = /^(\d{4}-\d{2}-\d{2})T\S+ \[ERROR\] (.*)$/.exec(line);
  if (!m) return null;
  let rest = m[2];
  const tags = [];
  for (let t = /^\[([a-z][a-zA-Z:_-]{0,24})\]\s*/.exec(rest); t; t = /^\[([a-z][a-zA-Z:_-]{0,24})\]\s*/.exec(rest)) { rest = rest.slice(t[0].length); if (t[1] !== 'main') tags.push(/^renderer:/.test(t[1]) || core.all.includes(`[${t[1]}]`) ? t[1] : '(다른 곳)'); }
  const at = rest.search(/ \(at /);
  const head = at < 0 ? rest : rest.slice(0, at);
  // 오류 이름 앞에는 도구나 연결의 이름이 붙기도 한다: [tool] screen_do TypeError: …
  const kind = /(?:^|\s)((?:[A-Z][A-Za-z]*)?Error)(?:\[([A-Z][A-Z0-9_]{1,40})\])?:?\s*([\s\S]*)$/.exec(head);
  const name = kind ? head.slice(0, kind.index).trim() : '';
  if (name) tags.push(/^[a-z][\w-]{1,30}$/.test(name) && core.all.includes(`'${name}'`) ? name : '(사내)');
  const frames = [];
  for (const part of (at < 0 ? rest : rest.slice(at)).split(' | ')) {
    const place = /(?:^|[\\/])((?:app|scripts|work|server|site)[\\/][\w\-\\/.]+\.(?:js|html)):(\d+)(?::(\d+))?/.exec(part.replace(/%20/g, ' '));
    if (!place) continue;
    const rel = place[1].replace(/\\/g, '/').replace(/^.*?((?:app\/(?:main|renderer|preload|features|packs|assets)|scripts|work|server|site)\/)/, '$1');
    if (!core.files.has(rel)) { if (frames.at(-1) !== '(사내 코드)') frames.push('(사내 코드)'); continue; }
    const fn = /at (?:async )?(?:Object\.)?([\w$]+) /.exec(part)?.[1];
    frames.push(`${rel}:${place[2]}${place[3] ? `:${place[3]}` : ''}${fn && core.files.get(rel).includes(fn) ? ` ${fn}` : ''}`);
  }
  if (!kind && !frames.length) return null;
  const known = kind && (/^(?:Type|Reference|Syntax|Range|Abort|Timeout|URI|Eval)?Error$/.test(kind[1]) || core.all.includes(kind[1]));
  return { day: m[1], tags: tags.join(' '), kind: kind ? `${known ? kind[1] : 'Error'}${kind[2] ? ` ${kind[2]}` : ''}` : '', text: kind ? sentence(kind[3], core) : '', frames };
}
function errors(dataDir, core, now) {
  const since = new Date(now - DAYS * 86400000).toISOString().slice(0, 10);
  let names = [];
  try { names = fs.readdirSync(path.join(dataDir, 'logs')).filter((n) => /^cemong-\d{4}-\d{2}-\d{2}\.log$/.test(n) && n.slice(7, 17) >= since); } catch { /* 기록이 없다 */ }
  const seen = new Map();
  for (const line of names.flatMap((n) => read(path.join(dataDir, 'logs', n)).split('\n'))) {
    const e = parseLine(line, core);
    if (!e) continue;
    const key = [e.tags, e.kind, e.text, ...e.frames].join('|');
    const had = seen.get(key); if (had) had.count += 1; else seen.set(key, { ...e, count: 1 });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count).slice(0, 12);
}

// 이 회사와 이 PC에서만 쓰는 낱말. 다 쓴 신고서에 하나라도 있으면 만들지 않는다.
function privateWords(root, dataDir, core) {
  const out = new Set([os.hostname(), process.env.USERNAME, process.env.USERDOMAIN, process.env.USERDNSDOMAIN, ...String(process.env.USERDNSDOMAIN || '').split('.')]);
  const pull = (v) => { if (typeof v === 'string') { out.add(v); for (const p of v.split(/[\s/\\:?&=,;@"'()[\]{}|]+/)) out.add(p); } else if (v && typeof v === 'object') Object.values(v).forEach(pull); };
  for (const f of ['connections.json', 'policy.json', 'site/words.json']) pull(json(path.join(root, f)));
  for (const f of ['settings.json', 'connections.json']) pull(json(path.join(dataDir, f)));
  pull(json(path.join(String(json(path.join(dataDir, 'settings.json'))?.team?.dir || root), 'team.json')));
  for (const line of read(path.join(root, 'align', '맞춤표.txt')).split(/\r?\n/)) if (!/^\s*[#;[]/.test(line) && line.includes('=')) pull(line.slice(line.indexOf('=') + 1));
  for (const dir of ['features', 'packs']) { try { fs.readdirSync(path.join(root, 'site', dir)).forEach((n) => out.add(n)); } catch { /* 아직 없다 */ } }
  return [...out].filter((w) => w && w.trim().length >= 3 && !/^\d{1,4}$/.test(w) && !core.all.includes(w) && !HEAD.includes(w)).map((w) => w.trim());
}
const PATTERNS = [['주소', /\b[a-z][a-z0-9+.-]*:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b(?!\.)/i], ['메일 주소', /[^\s@]+@[^\s@]+\.[a-z]{2,}/i], ['전화번호', /\b0\d{1,2}[- ]\d{3,4}[- ]\d{4}\b/], ['폴더 위치', /[a-z]:[\\/]|\\\\[\w.-]+\\/i], ['긴 번호', /\d{7,}/]];
function leaks(text, words) {
  const low = text.toLowerCase();
  return [...PATTERNS.filter(([, rx]) => rx.test(text)).map(([name]) => name), ...words.filter((w) => low.includes(w.toLowerCase())).map((w) => `사내 낱말(${w.slice(0, 2)}…, ${w.length}자)`)];
}

function build({ root, dataDir, where = '', often = '', now = Date.now(), versions = process.versions }) {
  const core = coreText(root);
  const manifest = readManifest(root);
  const now0 = manifest ? compare(root, manifest) : null;
  const version = /^\d+(?:\.\d+){0,3}/.exec(String(manifest?.version || json(path.join(root, 'package.json'))?.version || ''))?.[0] || '?'; // 뒤에 붙인 글에 사람 이름이 있을 수 있다
  const touched = now0 ? [...now0.changed.map((f) => `고침 ${f}`), ...now0.missing.map((f) => `없음 ${f}`)].slice(0, 20) : [];
  const landing = json(path.join(root, 'landing-report.json')) || json(path.join(dataDir, 'landing-report.json'));
  const opencode = /(\d+\.\d+\.\d+)/.exec(String((landing?.items || []).find((i) => /version/.test(i.id || ''))?.detail || ''))?.[1];
  // 사내에서 만든 도구 이름이나 사내 프로그램 이름은 틀에 없는 낱말이다. 있었다는 것만 적는다.
  const ours = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'string' && k !== 'name' && !core.all.includes(`'${v}'`) && !core.all.includes(`${v}:`) ? '(사내)' : v]));
  const marks = read(path.join(dataDir, 'trace.jsonl')).split('\n').filter(Boolean).slice(-60).map((l) => { try { const { t, ...rest } = JSON.parse(l); return ours(clean(t, rest)); } catch { return null; } }).filter((x) => x && WORD.test(x.t));
  const found = errors(dataDir, core, now);
  const lines = [HEAD,
    `틀 ${version} · 지문 ${manifest ? fingerprint(manifest) : '없음(개발 저장소)'}`,
    `PC ${os.type()} ${os.release()} ${process.arch} · Electron ${versions.electron || '없음'} · Node ${versions.node}${opencode ? ` · OpenCode ${opencode}` : ''}`,
    `어디서: ${WHERE[where] || '적지 않음'}${/^(?:늘|가끔|한 번)$/.test(often) ? ` · 얼마나: ${often}` : ''}`, '',
    `[사내에서 고친 틀 파일 ${touched.length}개]`, ...touched, '',
    `[오류 ${found.length}가지, 최근 ${DAYS}일]`,
    ...found.flatMap((e, i) => [`${i + 1}) ${e.count}번 ${[e.tags && `[${e.tags}]`, e.kind, e.text].filter(Boolean).join(' · ')}`, ...e.frames.slice(0, 6).map((f) => `   ${f}`)]), '',
    '[착륙 점검에서 막힌 것]', ...((landing?.items || []).filter((i) => ['fail', 'warn'].includes(i.status) && /^[a-z][a-z0-9_]{1,40}$/.test(i.id || '') && core.all.includes(i.id)).slice(0, 20).map((i) => `${i.status === 'fail' ? '막힘' : '주의'} ${i.id}`)), '',
    `[흔적, 마지막 ${marks.length}개]`, ...marks.map(({ t, ...r }) => [t, ...Object.entries(r).map(([k, v]) => `${k}=${v}`)].join(' ')), ''];
  return { text: lines.join('\n'), words: privateWords(root, dataDir, core), empty: !found.length && !marks.length && !touched.length };
}
module.exports = { build, leaks, parseLine, coreText, privateWords, WHERE, HEAD };
