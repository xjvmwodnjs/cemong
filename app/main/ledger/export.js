'use strict';
// 장부를 파일로 내보낸다: 엑셀, CSV, 마크다운, JSONL. 이미 개인정보를 뺀 글만 들어 있고, 숨겨진 기록은 넣지 않는다.
const { STAGES, KINDS } = require('./schema');
const { TONES } = require('./track');
const { localMinute } = require('../localTime');
const { writeXlsx } = require('./xlsx');
const { createBreath } = require('../breath');

const FORMATS = { xlsx: { label: '엑셀', ext: 'xlsx' }, csv: { label: 'CSV', ext: 'csv' }, md: { label: '글(마크다운)', ext: 'md' }, jsonl: { label: '줄 단위 JSON', ext: 'jsonl' } };
const col = (label, width, type) => ({ label, width, type });
const state = (r) => (KINDS[r.kind].track ? (r.status === 'done' ? '끝' : '열림') : '');
// 엑셀이 글을 수식으로 읽지 않게 한다. 다른 사람이 쓴 글이 그대로 들어가기 때문이다.
const plain = (v) => (/^[=+\-@\t\r]/.test(String(v ?? '')) ? `'${v}` : String(v ?? ''));

async function collect(ledger, ids) {
  const rest = createBreath();
  const list = [];
  for (const card of ledger.projects({ all: true })) {
    if (ids && !ids.includes(card.id)) continue;
    const opened = ledger.open(card.id, { limit: 100000, rows: true });
    if (opened) list.push({ card, ...opened }); // 사이에 숨긴 과제는 빠진다
    if (rest.due()) await rest();
  }
  return list;
}
function tables(list) {
  const records = list.flatMap(({ card, records: rs }) => rs.map((r) => ({ card, r })));
  return [
    { name: '과제', columns: [col('과제', 30), col('고객', 16), col('단계', 8), col('상태', 12), col('살펴볼 것', 44), col('목표', 44), col('기한', 12, 'date'), col('기록 수', 9, 'number'), col('마지막 기록', 12, 'date'), col('과제 번호', 38)],
      rows: list.map(({ card: p }) => [p.name, p.customer, STAGES[p.stage], TONES[p.signal.tone], p.signal.tone === 'green' ? '' : p.signal.reasons.join(', '), p.goal, p.due, p.count, p.lastDay, p.id]) },
    { name: '기록', columns: [col('날짜', 12, 'date'), col('과제', 26), col('종류', 9), col('제목', 40), col('내용', 70), col('기한', 12, 'date'), col('상태', 8), col('꼬리표', 18), col('남긴 사람', 14), col('기록 번호', 38)],
      rows: records.map(({ card, r }) => [r.day, card.name, KINDS[r.kind].label, r.title, r.text === r.title ? '' : r.text, r.due, state(r), r.tags.join(', '), r.by, r.id]) },
    { name: '열린 일', columns: [col('기한', 12, 'date'), col('과제', 26), col('종류', 9), col('제목', 44), col('내용', 70), col('남긴 날', 12, 'date')],
      rows: records.filter(({ r }) => r.status === 'open').sort((a, b) => (a.r.due || '9999').localeCompare(b.r.due || '9999')).map(({ card, r }) => [r.due, card.name, KINDS[r.kind].label, r.title, r.text === r.title ? '' : r.text, r.day]) },
    { name: '바뀐 내역', columns: [col('언제', 18), col('과제', 26), col('무엇', 40), col('어떻게', 60), col('한 사람', 14)],
      rows: list.flatMap(({ card, history }) => history.map((h) => [localMinute(h.at), card.name, h.title, h.text, h.by])) }
  ];
}
const csvCell = (v) => { const s = plain(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

async function buildExport(ledger, { format = 'xlsx', ids = null } = {}) {
  const list = await collect(ledger, ids);
  const records = list.reduce((n, p) => n + p.records.length, 0);
  const about = list.length === 1 ? list[0].card.name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) : '과제장부';
  const name = `${about}_${ledger.today()}.${FORMATS[format].ext}`;
  let bytes;
  if (format === 'xlsx') bytes = await writeXlsx(tables(list));
  else if (format === 'csv') { const { columns, rows } = tables(list)[1]; bytes = Buffer.from(`\uFEFF${[columns.map((c) => c.label), ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`); }
  else if (format === 'md') { const [pages, rest] = [[], createBreath()]; for (const { card } of list) { pages.push(ledger.brief(card.id)); if (rest.due()) await rest(); } bytes = Buffer.from(pages.join('\n---\n\n')); }
  else bytes = Buffer.from(list.flatMap(({ card, records: rs }) => rs.map((r) => JSON.stringify({ project: { id: card.id, name: card.name, customer: card.customer, stage: card.stage }, id: r.id, day: r.day, kind: r.kind, title: r.title, text: r.text, due: r.due, status: r.status, tags: r.tags, by: r.by, createdAt: r.createdAt, updatedAt: r.updatedAt }))).join('\n') + (records ? '\n' : ''));
  return { name, bytes, records, projects: list.length };
}
module.exports = { buildExport, tables, FORMATS };
