'use strict';
// 회사에 앉히는 일이 어디까지 됐는지 파일만 보고 안다. AI도 회사 서버도 부르지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { DIR, readSheet } = require('../align/sheet');
const { GATES } = require('../landing');
const { findElectron } = require('../app-drive');

const MARKS = path.join(DIR, '.setup.json');
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const readMarks = (root) => { const m = json(path.join(root, MARKS)); return { done: m?.done || {}, later: m?.later || [] }; };
function writeMarks(root, marks) { fs.mkdirSync(path.join(root, DIR), { recursive: true }); fs.writeFileSync(path.join(root, MARKS), `${JSON.stringify(marks, null, 1)}\n`); }
// 다른 도구가 "이것은 됐다"고 적어 둔다(practice.js).
function mark(root, id, now = new Date()) { const m = readMarks(root); m.done[id] = now.toISOString().slice(0, 10); m.later = m.later.filter((x) => x !== id); writeMarks(root, m); }

function look(root, { electron = findElectron() } = {}) {
  const has = (...p) => fs.existsSync(path.join(root, ...p));
  let sheet = null;
  let sheetError = '';
  try { sheet = readSheet(root); if (sheet?.problems.length) sheetError = String(sheet.problems[0].text || sheet.problems[0]); } catch (e) { sheetError = e.message; }
  const v = sheet?.values || {};
  const policy = json(path.join(root, 'policy.json')) || {};
  const links = json(path.join(root, 'connections.json')) || {};
  const report = json(path.join(root, 'landing-report.json'));
  const bad = (gate) => (report?.items || []).filter((i) => i.status === 'fail' && (!gate || i.stage === GATES[gate][0]));
  const marks = readMarks(root);
  const aiOk = Boolean(report?.gates?.includes('ai') && !bad('ai').length && !bad('opencode').length);
  const allOk = Boolean(report?.ready && ['kit', 'pc', 'files', 'opencode', 'team', 'links'].every((g) => report.gates.includes(g)));
  return {
    root, marks, v, sheet: Boolean(sheet), sheetError,
    electron: Boolean(electron), scouted: has(DIR, '둘러본것.txt'), forms: has(DIR, '신청서'),
    answered: ['실행 파일과 데이터 흐름', 'OpenCode 불러 쓰기'].every((k) => v['확인받은 것']?.[k]),
    model: policy.defaults?.opencode?.model || '', wantedModel: v['사내 AI']?.모델 || '',
    aiOk, allOk, blocked: bad()[0] || null,
    links: ['servers', 'apis', 'databases'].reduce((n, k) => n + (Array.isArray(links[k]) ? links[k].length : 0), 0),
    team: Boolean(policy.defaults?.team?.dir || v['연결 팀 보관함']?.주소)
  };
}
module.exports = { look, mark, readMarks, writeMarks, MARKS };
