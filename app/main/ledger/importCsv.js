'use strict';
// 이미 쓰던 과제 목록(엑셀에서 CSV로 저장한 것)을 과제와 기록으로 읽는다. 짐작이 안 되는 값은 지어내지 않고 줄 번호와 까닭을 알려 준다.
// 제목이나 내용이 있는 줄은 기록, 없는 줄은 과제로 본다. 사람 이름 칸은 읽지 않는다.
const { createHash } = require('node:crypto');
const { decodeBytes } = require('../ingest/mime');
const { squash, guessKind } = require('./guess');
const { KINDS, STAGES, cut, isValidDate, LIMITS } = require('./schema');

const COLUMNS = {
  name: ['과제', '과제명', '과제이름', '프로젝트', '프로젝트명', 'project'], customer: ['고객', '고객명', '고객사', 'customer'], goal: ['목표', '목적', '개요', 'goal'],
  stage: ['단계', '진행단계', '진행상태', 'stage'], end: ['과제기한', '과제종료일', '종료일', '완료예정', '완료예정일', '목표일'], aliases: ['별명', '약칭', '다른이름'],
  kind: ['종류', '구분', '유형', 'kind'], title: ['제목', '한줄', 'title'], text: ['내용', '상세', '상세내용', '비고', 'text'], day: ['날짜', '일자', '기록일', '작성일', 'date'],
  due: ['기한', '마감', '마감일', 'due'], status: ['상태', 'status'], tags: ['꼬리표', '태그', 'tags']
};
const SEEN = new Set(['상태', '살펴볼것', '기록수', '마지막기록', '과제번호', '기록번호']); // CE몽이 내보낸 표의 칸. 다시 셈하므로 읽지 않아도 된다
const STAGE_WORDS = [['done', /^(?:끝|완료|종료|마감|종결|done|closed?)/i], ['hold', /^(?:멈춤|보류|중단|대기|hold)/i], ['ready', /^(?:준비|예정|계획|검토|ready|plan)/i], ['doing', /^(?:진행|수행|개발|doing|open|active)/i]];
const KIND_WORDS = [['risk', /^(?:위험|리스크|이슈|문제|risk|issue)/i], ['ask', /^(?:요청|문의|할\s?일|액션|ask|todo|action)/i], ['milestone', /^(?:마일스톤|일정|이정표|milestone)/i], ['decision', /^(?:결정|합의|decision)/i], ['result', /^(?:결과|완료|result)/i], ['meeting', /^(?:회의|미팅|meeting)/i], ['progress', /^(?:진행|현황|progress)/i], ['note', /^(?:메모|기타|참고|note)/i]];
const word = (table, v) => table.find(([, re]) => re.test(v))?.[0];

// 따옴표 안의 쉼표와 줄바꿈을 지키며 표로 나눈다. 나누는 글자는 첫 줄에서 가장 많은 것으로 본다.
function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0];
  const by = [',', '\t', ';'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = []; let cell = ''; let quoted = false; let line = 1; let started = 1;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); if (row.some((c) => c.trim())) rows.push({ line: started, cells: row }); row = []; started = line; };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\n') line += 1;
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; continue; }
    if (c === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (c === by) endCell(); else if (c === '\n') endRow(); else if (c !== '\r') cell += c;
  }
  if (cell || row.length) endRow();
  return { rows, open: quoted };
}

// 엑셀과 사내 시스템이 흔히 쓰는 날짜 적는 법. 해가 없는 날짜는 어느 해인지 몰라 읽지 않는다.
function dayOf(v) {
  const m = /^(20\d{2}|\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?=\D|$)/.exec(v) || /^(20\d{2})(\d{2})(\d{2})$/.exec(v);
  if (!m) return '';
  const day = `${m[1].length === 2 ? `20${m[1]}` : m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isValidDate(day) ? day : '';
}
const markOf = (...parts) => createHash('sha256').update(['import', ...parts].join('\n')).digest('hex').slice(0, 16);
const plain = (v) => String(v ?? '').replace(/^'(?=[=+\-@])/, '').trim(); // 내보낼 때 수식이 되지 않게 붙인 따옴표를 뗀다

function readTable(bytes, { today }) {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe; // 엑셀의 "유니코드 텍스트"
  const { rows, open } = parseCsv((wide ? bytes.toString('utf16le') : decodeBytes(bytes)).replace(/^\uFEFF/, ''));
  if (open) return { ok: false, error: '따옴표가 닫히지 않은 칸이 있어. 엑셀에서 열어 CSV(UTF-8)로 다시 저장해 줘.' };
  if (rows.length < 2) return { ok: false, error: '첫 줄에 칸 이름, 둘째 줄부터 내용이 있어야 해.' };
  const heads = rows[0].cells.map((h) => squash(h));
  const at = {};
  for (const [key, names] of Object.entries(COLUMNS)) { const i = heads.findIndex((h) => names.includes(h)); if (i >= 0) at[key] = i; }
  if (at.name === undefined) return { ok: false, error: `"과제" 칸을 찾지 못했어. 첫 줄의 칸 이름을 ${['과제', '고객', '목표', '단계', '종류', '제목', '내용', '날짜', '기한'].join(', ')}처럼 적어 줘.` };
  const unread = rows[0].cells.filter((h, i) => h.trim() && !Object.values(at).includes(i) && !SEEN.has(heads[i]));
  const projects = new Map();
  const records = [];
  const problems = [];
  let long = 0;
  for (const { line, cells } of rows.slice(1)) {
    const v = Object.fromEntries(Object.entries(at).map(([k, i]) => [k, plain(cells[i])]));
    const bad = (reason) => problems.push({ line, reason });
    if (!v.name) { bad('과제 이름이 비어 있어'); continue; }
    if (v.name.length > LIMITS.name) { bad(`과제 이름이 ${LIMITS.name}자를 넘어`); continue; }
    const isRecord = Boolean(v.title || v.text);
    const day = (key, label) => { const d = v[key] ? dayOf(v[key]) : ''; if (v[key] && !d) { bad(`${label}을(를) 읽지 못했어(2026-12-24처럼 적어 줘)`); return null; } return d; };
    const end = day('end', '과제 기한');
    const due = day('due', '기한');
    const when = day('day', '날짜');
    if (end === null || due === null || when === null) continue;
    const stage = v.stage ? word(STAGE_WORDS, v.stage) : '';
    if (v.stage && !stage) { bad(`단계는 ${Object.values(STAGES).join(', ')} 가운데 하나로 적어 줘`); continue; }
    const split = (s) => String(s || '').split(/[,;·]/).map((x) => x.trim()).filter(Boolean);
    const id = squash(v.name);
    const old = projects.get(id) || { name: v.name, customer: '', goal: '', stage: '', due: '', aliases: [], tags: [] };
    projects.set(id, { ...old, customer: old.customer || v.customer || '', goal: old.goal || v.goal || '', stage: old.stage || stage, due: old.due || end || (isRecord ? '' : due), aliases: old.aliases.length ? old.aliases : split(v.aliases), tags: old.tags.length || isRecord ? old.tags : split(v.tags) });
    if (!isRecord) continue;
    let kind = v.kind ? word(KIND_WORDS, v.kind) : guessKind(`${v.title} ${v.text}`);
    if (!kind) { bad(`종류는 ${Object.values(KINDS).map((k) => k.label).join(', ')} 가운데 하나로 적어 줘`); continue; }
    if (kind === 'milestone' && !due) { if (v.kind) { bad('마일스톤에는 기한이 있어야 해'); continue; } kind = 'progress'; }
    const whole = v.text && v.text !== v.title ? v.text : v.title.length > LIMITS.title ? v.title : ''; // 제목 칸에 다 들어가지 않으면 내용으로도 남긴다
    if (whole.length > LIMITS.text) long += 1;
    const record = { kind, title: v.title, text: cut(whole, LIMITS.text), day: when || today, due: KINDS[kind].track ? due || null : null, status: /^(?:끝|완료|종료|닫힘|해결|done|closed?)/i.test(v.status || '') ? 'done' : 'open', tags: split(v.tags), from: 'file' };
    records.push({ line, project: id, record: { ...record, mark: markOf(id, v.day ? when : '', kind, v.title, v.text) } });
  }
  return { ok: true, projects: [...projects].map(([key, p]) => ({ key, project: { ...p, stage: p.stage || 'doing', due: p.due || null } })), records, problems, unread, long };
}
module.exports = { parseCsv, readTable, dayOf };
