'use strict';
// 맞춤표(align/맞춤표.txt)를 만들고 읽는다. 메모장으로 채우는 글이라 따옴표나 쉼표 규칙이 없다. 틀린 곳은 줄 번호로 알려 준다.
const fs = require('node:fs');
const path = require('node:path');
const { SECTIONS, CONNECT_FIELDS, OWN_ID, sectionOf } = require('./fields');
const { isSecretName } = require('../../app/main/integrations/schema');
const { validPath } = require('../../app/main/integrations/apiTools');

const DIR = 'align';
const FILE = path.join(DIR, '맞춤표.txt');
const HEAD = `# CE몽 맞춤표
#
# "=" 뒤에 사내 값을 적고 저장한 뒤 align.cmd를 실행해요. 모르는 칸은 비워 둬도 돼요. 채운 것만 적용돼요.
# "#"로 시작하는 줄은 설명이에요. 여러 개를 적을 때는 쉼표로 나눠요.
# 비밀번호, 키, 토큰은 절대 적지 않아요. 그런 값은 각자 앱의 설정 화면에 넣어요. 사람 이름도 적지 않아요.
# 담당자에게 물어볼 글이 필요하면 align.cmd ask 를 실행해요.`;

const tight = (s) => String(s).replace(/\s+/g, '').toLowerCase();
const pieces = (v) => v.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
const unique = (list) => [...new Set(list)];

// 키나 비밀번호처럼 생긴 값. 화면에 다시 찍지 않고 어디인지만 알린다.
const KEY_LIKE = /^(?:Bearer|Basic|Token)\s+\S|^(?:sk|pk|ghp|gho|glpat|xox[abp])[-_]\w|^eyJ[\w-]+\.|(?:password|passwd|pwd|secret|token|api[-_]?key)\s*[=:]\s*\S/i;
const RANDOM = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9+/_=-]{32,}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const secretLike = (v) => KEY_LIKE.test(v) || v.split(/[\s,]+/).some((x) => RANDOM.test(x) && !UUID.test(x) && !/[\\/]/.test(x));

function host(text) {
  const raw = text.trim().toLowerCase();
  if (/^https?:\/\//.test(raw)) { try { return new URL(raw).host; } catch { return ''; } }
  return /^[a-z0-9가-힣][a-z0-9가-힣.-]*(?::\d{1,5})?$/.test(raw) ? raw : '';
}

// '과제번호: PJT-0000' → { type, pattern }. 앞뒤가 다른 글자로 이어지면 다른 번호로 보고 건드리지 않는다.
function shapeRule(text) {
  const m = /^(?:([^:：]{1,20})[:：])?\s*(\S.*)$/.exec(text);
  const body = m?.[2].trim() || '';
  if (!/[@0*]/.test(body) || body.length < 3 || body.length > 60 || /^\*+$/.test(body)) return null;
  const pattern = body.replace(/@+|0+|\*+|[^@0*]+/g, (part) => {
    if (part[0] === '@') return `[A-Za-z]${part.length > 1 ? `{${part.length}}` : ''}`;
    if (part[0] === '0') return `\\d${part.length > 1 ? `{${part.length}}` : ''}`;
    if (part[0] === '*') return '[A-Za-z0-9]+';
    return part.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  });
  return { type: (m[1] || '사내코드').trim(), pattern: `(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])` };
}

const DATE = /(20\d{2})[-./]\s?(\d{1,2})[-./]\s?(\d{1,2})/;
// 칸마다 받는 모양. { value } 또는 { bad: 고치는 법 }.
const READ = {
  plain: (v) => ({ value: v }),
  file: (v) => ({ value: v.replace(/^"(.*)"$/, '$1') }),
  server: (v) => (/^[^\s;={}()]+$/.test(v) ? { value: v } : { bad: '서버 이름만 적어요. 포트는 "서버,1433"처럼' }),
  // 'X-System-Id: cemong, X-Tenant-Key' → 값이 있는 것은 그대로, 이름만 적은 것은 비밀 칸으로.
  headers(v) {
    const all = pieces(v).map((x) => /^([!#$%&'*+.^_`|~0-9A-Za-z-]+)\s*(?:[:：]\s*(\S.*))?$/.exec(x));
    if (!all.every(Boolean)) return { bad: '"X-System-Id: 값"처럼 적어요. 여러 개는 쉼표로 나눠요' };
    const wrong = all.find((m) => m[2] && isSecretName(m[1]));
    return wrong ? { bad: `${wrong[1]}는 비밀값으로 보여요. 값을 지우고 이름만 적으면 앱 설정에 비밀 칸이 생겨요` } : { value: { open: Object.fromEntries(all.filter((m) => m[2]).map((m) => [m[1], m[2]])), secret: all.filter((m) => !m[2]).map((m) => m[1]) } };
  },
  id: (v) => (/^[a-z][a-z0-9_-]{1,30}$/.test(v) ? { value: v } : { bad: '영문 소문자로 시작하고 소문자, 숫자, 밑줄, 하이픈만 써요' }),
  header: (v) => (/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(v) ? { value: v } : { bad: '헤더 이름만 적어요(예: X-Api-Key). 키 값은 적지 않아요' }),
  model: (v) => (/^[\w.-]+\/\S+$/.test(v) ? { value: v } : { bad: '"제공자/모델" 모양이어야 해요. 앱 설정에서 모델 불러오기를 누르면 보여요' }),
  share: (v) => (/^\\\\[^\\/]+\\[^\\/]+/.test(v) ? { value: v.replace(/[\\/]+$/, '') } : { bad: '\\\\서버\\폴더 모양으로 적어요. 드라이브 문자(Z:)는 사람마다 달라요' }),
  url(v) {
    let u;
    try { u = new URL(v); } catch { return { bad: 'https로 시작하는 주소를 적어요' }; }
    if (!/^https?:$/.test(u.protocol)) return { bad: 'https로 시작하는 주소를 적어요' };
    if (u.search || u.hash || u.username || u.password) return { bad: '주소에서 물음표(?) 뒤와 아이디·비밀번호를 빼요' };
    return { value: u.href.replace(/\/+$/, '') };
  },
  urls(v) { const all = pieces(v).map((x) => READ.url(x)); return all.find((x) => x.bad) || { value: unique(all.map((x) => x.value)) }; },
  back(v) {
    const m = /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d{4,5}))?\/callback$/i.exec(v);
    const port = Number(m?.[2] || 0);
    return m && (!m[2] || (port >= 1024 && port <= 65535)) ? { value: { host: m[1].toLowerCase(), port, url: v.toLowerCase() } } : { bad: '내 PC로 돌아오는 주소만 돼요. "http://127.0.0.1:43210/callback"처럼 적고 포트는 1024에서 65535 사이로 골라요' };
  },
  path: (v) => (validPath(v, false) ? { value: v } : { bad: '"/api/me"처럼 슬래시로 시작하는 길만 적어요. 물음표(?) 뒤는 빼요' }),
  list: (v) => ({ value: unique(pieces(v)) }),
  hosts: (v) => { const all = pieces(v); const bad = all.find((x) => !host(x)); return bad ? { bad: '주소의 앞부분만 쉼표로 나눠 적어요(예: portal.회사도메인)' } : { value: unique(all.map(host)) }; },
  exts: (v) => { const all = pieces(v).map((x) => `.${x.replace(/^\*?\.?/, '').toLowerCase()}`); return all.every((x) => /^\.[a-z0-9]{1,10}$/.test(x)) ? { value: unique(all) } : { bad: '확장자만 적어요(예: .eml, .msg)' }; },
  shapes: (v) => { const all = pieces(v).map(shapeRule); return all.every(Boolean) ? { value: all } : { bad: '"과제번호: PJT-0000"처럼 적어요. @는 영문, 0은 숫자, *는 여러 자. 셋 가운데 하나는 있어야 해요' }; },
  yesno: (v) => (/^(예|네|yes|y|true|o)$/i.test(v) ? { value: true } : /^(아니오|아니요|아뇨|no|n|false|x)$/i.test(v) ? { value: false } : { bad: '"예"나 "아니오"로 적어요' }),
  packs: (v, { packs }) => { const all = unique(pieces(v).map((x) => x.toLowerCase())); const bad = packs && all.find((x) => !packs.includes(x)); return bad ? { bad: `업무 묶음은 ${packs.join(', ')} 가운데 골라요` } : { value: all }; },
  features(v, { features }) {
    const all = pieces(v).map((x) => features?.find((f) => tight(f.id) === tight(x) || tight(f.title) === tight(x))?.id || (features ? null : x));
    return all.every(Boolean) ? { value: unique(all) } : { bad: '그런 기능이 없어요. 앱의 설정 → 기능에 보이는 이름 그대로 적어요' };
  },
  // 이름 대신 맡은 일과 날짜만 받는다. 누가 승인했는지는 사내 승인 기록에 있다.
  approval(v) {
    const m = DATE.exec(v);
    const ok = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDate() === Number(m[3]);
    return ok ? { value: { text: v.slice(0, 80), date: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` } } : { bad: '맡은 일과 날짜를 적어요(예: 보안 담당 2027-01-05)' };
  }
};
function readValue(type, text, context) {
  if (!Array.isArray(type)) return READ[type](text, context);
  const [name, a, b] = type;
  if (name === 'int') { const n = Number(text.replace(/\s*(번|회|개월|달|일|명)$/, '')); return Number.isInteger(n) && n >= a && n <= b ? { value: n } : { bad: `${a}에서 ${b} 사이의 숫자만 적어요` }; }
  const hit = a.find((x) => tight(x) === tight(text));
  return hit ? { value: hit } : { bad: `${a.join(' / ')} 가운데 하나를 적어요` };
}

// 비슷한 이름 찾기: 한쪽이 다른 쪽을 품거나, 글자의 절반 넘게 같은 자리에 있는 것.
const near = (word, all) => {
  const w = tight(word);
  const hits = all.map((x) => { const t = tight(x); const long = Math.max(t.length, w.length); return { x, score: t.includes(w) || w.includes(t) ? 1 : [...t].filter((c, i) => w[i] === c).length / long }; }).sort((a, b) => b.score - a.score);
  return hits[0]?.score >= 0.5 ? hits[0].x : '';
};

function decode(buffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { return new TextDecoder('euc-kr').decode(buffer); }
}

const OLD_NAMES = { 'PC 도와주기': '화면 대신 하기' }; // 전에 만든 맞춤표도 그대로 읽는다
// { raw: 적은 글 그대로, values: 읽은 값, sections: 값이 있는 구역 정의, problems: [{ line, text }] }
function parse(text, context = {}) {
  const raw = {};
  const values = {};
  const sections = new Map();
  const problems = [];
  const lines = {};
  let current = null;
  const say = (line, message) => problems.push({ line, text: message });
  String(text).replace(/^\uFEFF/, '').split(/\r?\n/).forEach((full, i) => {
    const line = i + 1;
    const s = full.trim();
    if (!s || s.startsWith('#')) return;
    const title = /^\[(.+)\]$/.exec(s);
    if (title) {
      const wanted = title[1].trim().replace(/\s+/g, ' ');
      const known = SECTIONS.find((x) => tight(x.name) === tight(wanted));
      const own = !known && /^연결\s+\S/.test(wanted) ? { name: wanted, connection: true, own: true, label: wanted.slice(3).trim(), sync: 'text', who: `${wanted.slice(3).trim()} 담당`, fields: [OWN_ID, ...CONNECT_FIELDS] } : null;
      current = known || own;
      if (!current) say(line, `모르는 구역이에요: [${wanted.slice(0, 30)}]. 있는 구역: ${SECTIONS.map((x) => x.name).join(', ')}`);
      else if (!sections.has(current.name)) { sections.set(current.name, current); raw[current.name] = {}; values[current.name] = {}; }
      return;
    }
    const m = /^([^=＝]+)[=＝]([\s\S]*)$/.exec(s);
    if (!m) { say(line, '"칸 이름 = 값" 모양이 아니에요. 값이 길어도 한 줄에 적어요'); return; }
    if (!current) { if (!problems.length) say(line, '구역 이름([사내 AI] 같은 줄) 아래에 적어요'); return; }
    const name = m[1].trim();
    const value = m[2].trim();
    const f = current.fields.find((x) => tight(x.key) === tight(OLD_NAMES[name] || name));
    if (!f && !value) return; // 옛 맞춤표에만 있던 빈칸
    if (!f) {
      const like = near(name, current.fields.map((x) => x.key));
      say(line, isSecretName(name) || /비밀번호|암호|토큰|비밀값/.test(name) ? '비밀값은 여기에 적지 않아요. 이 줄을 지우고, 앱의 설정 화면에 넣어요' : `[${current.name}]에 "${name.slice(0, 30)}" 칸은 없어요.${like ? ` "${like}"인가요?` : ''}`);
      return;
    }
    if (!value) return;
    const place = `${current.name}/${f.key}`;
    if (lines[place]) { say(line, `"${f.key}"를 두 번 적었어요(${lines[place]}번째 줄). 하나만 남겨요`); return; }
    lines[place] = line;
    if (secretLike(value)) { say(line, `"${f.key}"에 비밀값처럼 보이는 글자가 있어요. 지우고, 앱의 설정 화면에 넣어요`); return; }
    const got = readValue(f.type, value, context);
    raw[current.name][f.key] = value;
    if (got.bad) say(line, `"${f.key}": ${got.bad}`); else values[current.name][f.key] = got.value;
  });
  return { raw, values, sections: [...sections.values()], problems, lines };
}

// 빈 맞춤표. raw를 주면 이미 적은 값을 그대로 넣는다(새 버전에서 칸이 늘었을 때).
function render(raw = {}) {
  const out = [HEAD];
  const put = (s) => { for (const f of s.fields) { if (!s.connection || s.extra?.includes(f)) out.push(`# ${f.help}`); out.push(`${f.key} =${raw[s.name]?.[f.key] ? ` ${raw[s.name][f.key]}` : ''}`); } };
  let told = false;
  for (const s of SECTIONS) {
    if (s.connection && !told) {
      told = true;
      out.push('', '# ───── 사내 시스템 연결 ─────', '# 붙일 것만 채워요. 칸의 뜻은 모두 같아요.', ...CONNECT_FIELDS.map((f) => `#   ${f.key}: ${f.help}`),
        '# 다른 시스템을 더 붙이려면 [연결 회의실]처럼 구역을 새로 만들고 "영문 이름 = room"을 함께 적어요.');
    }
    out.push('', `[${s.name}]`);
    if (s.database) out.push('# 조회문은 align\\조회 폴더에 "이름.sql"로 하나씩 넣어요. 첫 줄은 "-- 무엇을 찾는 조회인지", 값 자리는 :이름');
    if (s.approvals) out.push('# 답을 받은 것만 "맡은 일 날짜"로 적어요. 예: 보안 담당 2027-01-05. 착륙 점검 보고서에 그대로 옮겨져요.');
    put(s);
  }
  for (const [name, values] of Object.entries(raw)) if (!sectionOf(name)) { out.push('', `[${name}]`); for (const f of [OWN_ID, ...CONNECT_FIELDS]) out.push(`${f.key} =${values[f.key] ? ` ${values[f.key]}` : ''}`); }
  return `\uFEFF${out.join('\n')}\n`.replace(/\n/g, '\r\n');
}

// 앱에 있는 업무 묶음과 기능 이름. 표에 적은 이름이 진짜 있는지 볼 때 쓴다.
function contextOf(root = path.resolve(__dirname, '..', '..')) {
  const dirs = (at) => { try { return fs.readdirSync(path.join(root, ...at), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => d.name); } catch { return []; } };
  const features = dirs(['app', 'features']).map((id) => { try { return { id, title: require(path.join(root, 'app', 'features', id, 'feature.js')).label || id }; } catch { return { id, title: id }; } });
  return { packs: dirs(['app', 'packs']), features };
}

// 없으면 null
function readSheet(root) {
  let buffer;
  try { buffer = fs.readFileSync(path.join(root, FILE)); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`맞춤표를 읽지 못했어요(${e.code}). 다른 프로그램이 열고 있으면 닫아요.`); }
  return parse(decode(buffer), contextOf());
}
module.exports = { parse, render, readSheet, decode, contextOf, shapeRule, secretLike, DIR, FILE };
