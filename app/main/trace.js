'use strict';
// 흔적: 무엇이 어떤 순서로 됐고 막혔는지를 "종류"로만 남긴다. 화면의 글, 이름, 주소, 자료는 적지 않는다. 고장 신고서(core.cmd report)가 쓴다.
const fs = require('node:fs');
const path = require('node:path');

const MAX = 400;
// 칸마다 받아 주는 모양이 정해져 있다. 여기 없는 칸과 맞지 않는 값은 버린다. 값은 숫자, 참거짓, 틀이 정한 짧은 영문 표시뿐이다.
const WORD = /^[a-z][a-zA-Z0-9_:+-]{0,30}$/;
const FIELDS = { op: WORD, do: WORD, code: WORD, type: /^[A-Z][A-Za-z]{2,20}$/, tool: WORD, fix: WORD, via: WORD, app: WORD, name: /^(?:(?:한글|영문|숫자|빈칸|기호|기타|줄바꿈)\d{1,4} ?){0,7}$/, ok: 'boolean', ms: 'number', n: 'number', step: 'number' };

function clean(kind, data = {}) {
  const out = { t: kind };
  for (const [k, rule] of Object.entries(FIELDS)) {
    const v = data[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof rule === 'string' ? typeof v === rule && (rule !== 'number' || Number.isFinite(v)) : typeof v === 'string' && rule.test(v)) out[k] = rule === 'number' ? Math.round(v) : v;
  }
  return out;
}

function createTrace({ dir, now = Date.now } = {}) {
  const file = dir ? path.join(dir, 'trace.jsonl') : '';
  let lines = null;
  let timer = null;
  const load = () => { if (!lines) { try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-MAX); } catch { lines = []; } } return lines; };
  function flush() { clearTimeout(timer); timer = null; if (!file || !lines?.length) return; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, lines.length ? `${lines.join('\n')}\n` : ''); } catch { /* 흔적은 없어도 된다 */ } }
  return {
    note(kind, data) {
      if (!WORD.test(kind)) return;
      load().push(JSON.stringify({ at: Math.floor(now() / 1000), ...clean(kind, data) }));
      if (lines.length > MAX) lines = lines.slice(-MAX);
      if (!timer) { timer = setTimeout(flush, 3000); timer.unref?.(); }
    },
    flush, clear() { clearTimeout(timer); timer = null; lines = null; if (file) fs.rmSync(file, { force: true }); lines = []; }, list: () => load().map((l) => JSON.parse(l))
  };
}
// 앱에는 하나만 있다. 열기 전(시험, 도구)에는 아무 데도 적지 않는다.
let current = null;
const open = (options) => { current = createTrace(options); process.once('exit', () => current?.flush()); return current; };
const note = (kind, data) => { try { current?.note(kind, data); } catch { /* 흔적 때문에 일이 멈추면 안 된다 */ } };
const clearCurrent = () => current?.clear();
module.exports = { clearCurrent, createTrace, clean, open, note, WORD, MAX };
