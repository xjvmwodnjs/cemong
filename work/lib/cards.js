'use strict';
// 작업 카드(work/cards)와 진행 상태(work/state.json)를 읽는다.
const fs = require('node:fs');
const path = require('node:path');
const { checkScenario } = require('./scenario');
const { fieldAt } = require('../../scripts/align/fields');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'work', 'cards');
const STATE = path.join(ROOT, 'work', 'state.json');
const KINDS = { feature: '기능', connect: '사내 연결', improve: '다듬기' };
const FIELDS = ['id', 'title', 'kind', 'feature', 'size', 'order', 'needs', 'human', 'align', 'why', 'result', 'files', 'read', 'steps', 'make', 'commands', 'rules', 'tests', 'verify', 'more'];

function checkCardFile(c, name) {
  const bad = [];
  const list = (k) => { if (c[k] !== undefined && (!Array.isArray(c[k]) || !c[k].every((x) => typeof x === 'string'))) bad.push(`${k}는 글 목록이어야 해.`); };
  if (`${c.id}.json` !== name) bad.push('id가 파일 이름과 같아야 해.');
  for (const k of Object.keys(c)) if (!FIELDS.includes(k)) bad.push(`모르는 칸: ${k}`);
  for (const k of ['title', 'why', 'result']) if (!c[k]) bad.push(`${k}가 비어 있어.`);
  if (!Object.hasOwn(KINDS, c.kind)) bad.push(`kind는 ${Object.keys(KINDS).join(', ')} 중 하나야.`);
  for (const k of ['needs', 'human', 'files', 'read', 'steps', 'rules', 'verify', 'more']) list(k);
  // align은 human과 짝이다. 맞춤표의 어느 칸이 그 질문의 답인지 '사내 AI/모델'처럼 적는다(여럿이면 +로 잇고, 없으면 빈 글).
  if (c.align !== undefined) {
    list('align');
    if (c.align.length !== (c.human || []).length) bad.push('align은 human과 개수가 같아야 해.');
    for (const place of c.align.flatMap((x) => String(x).split('+').map((y) => y.trim()).filter(Boolean))) if (!fieldAt(place)) bad.push(`맞춤표에 없는 칸: ${place}`);
  }
  if (!c.files?.length && !c.feature) bad.push('files에 고칠 수 있는 파일을 적어 줘.');
  if (c.feature && !/^[a-z][a-z0-9-]{1,30}$/.test(c.feature)) bad.push('feature는 영문 소문자 폴더 이름이야.');
  if (c.make && !c.make.about) bad.push('make.about에 설정 화면에 보일 설명을 적어 줘.');
  for (const k of Object.keys(c.make?.box || {})) if (!/^[a-z][a-z0-9-]{0,30}$/.test(k)) bad.push(`make.box의 상자 이름 '${k}'은 영문 소문자로 적어 줘(예: noon-told).`);
  for (const s of c.tests || []) bad.push(...checkScenario(s).map((b) => `tests '${s.name}': ${b}`));
  return bad;
}

function readCards(dir = DIR) {
  const cards = [];
  const errors = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch { /* 카드가 없으면 빈 목록 */ }
  for (const name of names) {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      const bad = checkCardFile(c, name);
      if (bad.length) errors.push({ name, reason: bad.join(' ') }); else cards.push(c);
    } catch (e) { errors.push({ name, reason: `JSON을 읽지 못했어: ${e.message}` }); }
  }
  return { cards: cards.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.id.localeCompare(b.id)), errors };
}

const readState = () => { try { return { done: {}, current: null, ...JSON.parse(fs.readFileSync(STATE, 'utf8')) }; } catch { return { done: {}, current: null }; } };
const writeState = (s) => fs.writeFileSync(STATE, `${JSON.stringify(s, null, 2)}\n`);
const doneCards = () => { const s = readState(); return readCards().cards.filter((c) => s.done[c.id]); };
const waitingFor = (c, state) => (c.needs || []).filter((id) => !state.done[id]);
module.exports = { ROOT, DIR, KINDS, readCards, checkCardFile, readState, writeState, doneCards, waitingFor };
