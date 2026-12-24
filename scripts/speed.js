'use strict';
// 속도 재기(work.cmd speed). 오래 쓴 사람의 자료와 120명 팀 폴더를 임시로 만들어 기능마다 걸리는 시간을 잰다. AI는 부르지 않는다.
//   work.cmd speed           모두 재기      work.cmd speed 대화        그 구역만 보기
//   work.cmd speed --save    기준으로 남기기(work/speed.json). 다음부터 전과 견준다
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { measure } = require('./speed/sections');

const SIZE = { feeds: 3000, people: 120, issues: 5000, notes: 600, projects: 200, months: 6, each: 25 };
const SMALL = { feeds: 60, people: 4, issues: 20, notes: 8, projects: 6, months: 2, each: 4 };
const SAVED = path.join(__dirname, '..', 'work', 'speed.json');
const STUCK = 100; // 이보다 길게 멈추면 움직임이 끊겨 보인다
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const show = (ms) => (ms < 10 ? ms.toFixed(1) : String(Math.round(ms)));

// 화면이 멈춘 시간. 기능이 도는 동안 본체가 다른 일을 못 한 가장 긴 틈이다.
async function timed(fn) {
  let [worst, last] = [0, performance.now()];
  const beat = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; };
  const timer = setInterval(beat, 4);
  const from = performance.now();
  let error = '';
  try { const r = await fn(); if (r?.ok === false) error = r.error || r.summary || '못 함'; } catch (e) { error = e.message; }
  const ms = performance.now() - from;
  beat();
  clearInterval(timer);
  return { ms, stuck: Math.min(worst, ms), error };
}

async function speed({ size = SIZE, only = '', log = () => {}, times: base = 5 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-speed-'));
  const rows = [];
  async function at(area, name, limit, fn, { times = base } = {}) {
    const runs = [];
    for (let i = 0; i < times; i += 1) { runs.push(await timed(fn)); await new Promise((r) => { setImmediate(r); }); }
    const row = { area, name, limit, ms: middle(runs.map((r) => r.ms)), max: Math.max(...runs.map((r) => r.ms)), stuck: Math.max(...runs.map((r) => r.stuck)), error: runs.find((r) => r.error)?.error || '' };
    rows.push(row);
    if (!only || area === only) log(row);
  }
  try { await measure({ at, dir, size }); } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  return rows;
}

async function main(args) {
  const only = args.find((a) => !a.startsWith('--')) || '';
  const read = () => { try { return JSON.parse(fs.readFileSync(SAVED, 'utf8')); } catch { return {}; } };
  const before = read();
  console.log('연습 자료를 만드는 중… (자료 3,000건, 팀 이슈 5,000건, 과제 기록 18,000줄)\n');
  let area = '';
  const rows = await speed({ only, log(r) {
    if (r.area !== area) { area = r.area; console.log(`\n[${area}]`); }
    const was = before[`${r.area}/${r.name}`];
    console.log(`  ${r.ms > r.limit ? '느림' : ' ok '} ${show(r.ms).padStart(6)}ms  (가장 길 때 ${show(r.max)}, 멈춤 ${show(r.stuck)}, 기준 ${r.limit})${was ? `  전 ${show(was)}` : ''}  ${r.name}${r.error ? `  ※ ${r.error.slice(0, 60)}` : ''}`);
  } });
  if (args.includes('--save')) { fs.writeFileSync(SAVED, `${JSON.stringify(Object.fromEntries(rows.map((r) => [`${r.area}/${r.name}`, Math.round(r.ms * 10) / 10])), null, 1)}\n`); console.log('\n이번 결과를 work/speed.json에 기준으로 남겼어.'); }
  const slow = rows.filter((r) => r.ms > r.limit && (!only || r.area === only));
  console.log(slow.length ? `\n기준보다 느린 것 ${slow.length}개: ${slow.map((r) => r.name).join(', ')}` : '\n모두 기준 안이야.');
  // 켜는 동안은 아직 움직이는 것이 없으므로 뺀다.
  const stuck = rows.filter((r) => r.stuck > STUCK && r.area !== '켜기' && (!only || r.area === only));
  if (stuck.length) console.log(`캐릭터와 창이 ${STUCK}ms 넘게 멈춘 것 ${stuck.length}개: ${stuck.map((r) => r.name).join(', ')}\n  나눠서 하기(app/main/breath.js)나 따로 돌리기(app/main/ingest/worker.js)를 봐 줘.`);
}

module.exports = { speed, SMALL };
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(e); process.exitCode = 1; });
