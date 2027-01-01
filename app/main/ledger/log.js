'use strict';
// 저장소에 적히는 사건 한 줄의 모양. 줄마다 앞줄과 이어지는 표시(sum)가 있어, 앱 밖에서 고치거나 지우면 알아챈다.
// 내용을 지울 때는 줄을 남기고 내용(set)만 없앤다. 표시는 내용의 지문(body)으로 이어져 있어 지운 뒤에도 사슬이 끊기지 않는다.
const { createHash, randomBytes } = require('node:crypto');
const { OPS, isValidId, isTimestamp } = require('./schema');

const VERSION = 1;
const MAX_LINE = 64 * 1024;
// 조직별로 나눠 보는 서버에서는 달 뒤에 ~과제 번호가 붙는다(docs/ORG.md). 서버가 이름만 보고 내줄지 정한다
const NAME = /^([A-Za-z0-9_-]{1,64})\/(\d{4}-(?:0[1-9]|1[0-2]))(?:~([A-Za-z0-9_-]{1,64}))?\.jsonl$/;
const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 32);

const segmentName = (author, at, project = '') => `${author}/${String(at).slice(0, 7)}${project ? `~${project}` : ''}.jsonl`;
const projectOf = (e) => (e.op.startsWith('project.') ? e.on : e.in); // 이 사건이 어느 과제의 것인지
function parseName(name) {
  const m = NAME.exec(String(name));
  return m ? { author: m[1], month: m[2], project: m[3] || '' } : null;
}

// 칸 순서가 달라도 같은 글이 되게 한다.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}
const newSalt = () => randomBytes(9).toString('base64url');
const bodyOf = (salt, set) => hash(`${salt}\n${canonical(set)}`);
const seed = (name) => hash(`cemong-ledger\n${name}`);
const sumOf = (prev, e) => hash([prev, e.id, e.clock, e.at, e.op, e.on, e.in || '', e.body].join('\n'));

// 사건을 줄로. prev는 같은 파일 앞줄의 sum(첫 줄이면 seed(파일 이름)).
function encode(event, prev) {
  const e = { v: VERSION, id: event.id, clock: event.clock, at: event.at, op: event.op, on: event.on };
  if (event.in) e.in = event.in;
  if (event.set) { e.by = event.by || ''; e.set = event.set; e.salt = event.salt; e.body = bodyOf(event.salt, event.set); } else { e.gone = event.gone || true; e.body = event.body; }
  e.sum = sumOf(prev, e);
  return { line: JSON.stringify(e) + '\n', sum: e.sum, body: e.body };
}

// 줄을 사건으로. {event} | {newer} 더 새 버전이 쓴 줄 | {broken}
function decode(line) {
  if (line.length > MAX_LINE) return { broken: true };
  let e;
  try { e = JSON.parse(line); } catch { return { broken: true }; }
  if (!e || typeof e !== 'object' || !Number.isInteger(e.v)) return { broken: true };
  if (e.v > VERSION || (typeof e.op === 'string' && !Object.hasOwn(OPS, e.op))) return { newer: true, sum: e.sum };
  if (!isValidId(e.id) || !Number.isInteger(e.clock) || e.clock < 1 || e.clock > 1e15 || !isTimestamp(e.at) || !isValidId(e.on)
    || (e.in !== undefined && !isValidId(e.in)) || typeof e.body !== 'string' || typeof e.sum !== 'string') return { broken: true };
  const gone = e.set === undefined || e.set === null;
  if (!gone && (typeof e.set !== 'object' || Array.isArray(e.set) || bodyOf(e.salt, e.set) !== e.body)) return { broken: true }; // 내용이 앱 밖에서 바뀜
  return { event: { id: e.id, clock: e.clock, at: e.at, by: gone ? '' : String(e.by || '').slice(0, 40), op: e.op, on: e.on, in: e.in || '', set: gone ? null : e.set, over: !gone || !e.over ? '' : isValidId(e.over) ? e.over : '1', salt: e.salt || '', body: e.body, sum: e.sum } };
}

// 파일의 한 토막을 차례로 읽는다. 끝에 줄바꿈이 없는 토막은 아직 쓰는 중이므로 남겨 둔다.
function readLines(bytes, { name, prev = seed(name) } = {}) {
  const end = bytes.lastIndexOf(10) + 1;
  const out = { events: [], broken: 0, newer: 0, cut: 0, used: end, sum: prev, last: null };
  let at = 0;
  while (at < end) {
    const stop = bytes.indexOf(10, at);
    const raw = bytes.toString('utf8', at, stop);
    out.last = { size: stop + 1 - at, hash: hash(raw) };
    at = stop + 1;
    if (!raw.trim()) continue;
    const r = decode(raw);
    if (r.broken) { out.broken += 1; continue; }
    if (r.newer) { out.newer += 1; out.sum = typeof r.sum === 'string' ? r.sum : out.sum; continue; }
    if (sumOf(out.sum, r.event) !== r.event.sum) out.cut += 1; // 사이의 줄이 빠졌거나 바뀜
    out.sum = r.event.sum;
    out.events.push(r.event);
  }
  return out;
}

// 쓰다 끊긴 반쪽 줄인지. 다 적힌 줄은 내용이 이상해도(앱 밖에서 고침, 더 새 버전) 글자 모양은 맞다.
function isTorn(raw) { try { JSON.parse(raw); return false; } catch { return true; } }

// 준 번호의 내용만 지운 새 파일을 만든다. 줄 수와 사슬은 그대로다. 길이가 우연히 같으면 다른 PC가 못 알아채므로 한 칸 늘린다.
// over에 든 번호는 기간이 다 돼 지운 것이라고 함께 적는다. 신고 줄이면 어느 글을 보고 한 신고였는지(번호)를 남긴다. 고쳐 쓰려고 옛 줄을 지운 것과 헷갈리면 남의 글까지 따라 지우게 된다.
function eraseIn(bytes, ids, day, over = new Map()) {
  let count = 0;
  const text = bytes.toString('utf8');
  const lines = text.split('\n').map((raw) => {
    if (!raw.trim()) return raw;
    if (isTorn(raw)) { count += 1; return ''; } // 반쪽 줄에도 지울 글이 들어 있을 수 있다
    const { event } = decode(raw);
    if (!event || !event.set || !ids.has(event.id)) return raw;
    count += 1;
    const made = JSON.stringify({ v: VERSION, id: event.id, clock: event.clock, at: event.at, op: event.op, on: event.on, ...(event.in ? { in: event.in } : {}), gone: day, ...(over.get(event.id) ? { over: over.get(event.id) === '1' ? true : over.get(event.id) } : {}), body: event.body, sum: event.sum });
    return Buffer.byteLength(made) === Buffer.byteLength(raw) ? `${made} ` : made;
  });
  return { bytes: Buffer.from(lines.join('\n')), count };
}

module.exports = { VERSION, segmentName, parseName, projectOf, canonical, newSalt, bodyOf, seed, sumOf, encode, decode, readLines, eraseIn, isTorn, hash };
