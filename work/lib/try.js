'use strict';
// work.cmd try: 비밀값은 앱만 열 수 있으므로 앱을 잠깐 켜서 읽기 도구를 한 번 부른다.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const LIMIT_MS = 90000;
const HOW = '도구 이름을 적어 줘. 예: work.cmd try api_mail_list, 값이 있으면 work.cmd try api_mail_list limit=1 status=open, 자동 수집은 work.cmd try sync:mail, 사내 LLM API는 work.cmd try llm, 이미지 모델은 work.cmd try image';
const LLM_MS = 420000; // 네 번 부른다. 1분 횟수가 적으면 사이사이 기다린다

// 값은 "이름=값"을 빈칸으로 나눠 여러 개 적는다. &로 이으면 명령창이 다른 명령으로 읽어 뒤가 사라진다.
function readArgs(input, root) {
  const list = (Array.isArray(input) ? input : [input]).filter(Boolean);
  if (list.length > 1) return Object.assign({}, ...list.map((x) => pair(x)));
  const value = list[0];
  if (!value) return {};
  // 고객 번호처럼 남기면 안 되는 값은 파일로 받는다. 명령줄에 적으면 기록에 남는다.
  const text = value.startsWith('@') ? fs.readFileSync(path.resolve(root, value.slice(1)), 'utf8').replace(/^\uFEFF/, '').trim() : value.trim();
  if (text.startsWith('{')) return JSON.parse(text);
  return Object.assign({}, ...text.split('&').map((p) => pair(p)));
}
function pair(text) {
  const [k, ...v] = text.split('=');
  if (!k || !v.length) throw new Error('이름=값 모양이 아니야');
  const t = v.join('=');
  return { [k]: /^-?\d{1,15}$/.test(t) && String(Number(t)) === t ? Number(t) : t === 'true' ? true : t === 'false' ? false : t };
}

async function tryConnection(root, name, values, say, need) {
  if (name === 'llm') { say('사내 LLM API를 네 번 불러 볼게. 1분쯤 걸려.'); return runInApp(root, { name }, say, { limitMs: LLM_MS }); }
  if (name === 'image') { say('숫자와 도형이 든 시험 그림을 이미지 모델에 보내 볼게. 내 자료는 보내지 않아.'); return runInApp(root, { name }, say, { limitMs: LLM_MS }); }
  if (!name || !/^(?:sync:[a-z0-9-]+|(?:api|db|mcp)_[\w-]+)$/.test(name)) return need(HOW);
  let args;
  try { args = readArgs(values, root); } catch { return need('값은 limit=1 status=open처럼 빈칸으로 나눠 적거나(빈칸이 든 값은 "word=샘플 일정"), 파일에 적고 "@tmp\\값.json"처럼 알려 줘.'); }
  return runInApp(root, { name, args }, say);
}

// 앱을 창 없이 잠깐 켜서 일 하나를 시키고 결과 글을 보여 준다. ledger.cmd도 함께 쓴다.
async function runInApp(root, spec, say, { limitMs = LIMIT_MS } = {}) {
  // 값은 앱의 명령줄이 아니라 환경 값으로 넘긴다. 앱은 읽자마자 지운다.
  const env = { ...process.env, CEMONG_TRY: Buffer.from(JSON.stringify(spec)).toString('base64url') };
  delete env.ELECTRON_RUN_AS_NODE;
  const places = ['runtime', 'node_modules/electron/dist'].map((d) => path.join(root, d, 'electron.exe'));
  const exe = process.versions.electron ? process.execPath : places.find((p) => fs.existsSync(p)) || places[0];
  if (!fs.existsSync(exe)) { say('앱 실행기가 없어. docs/RUNTIME.txt대로 넣은 뒤에 다시 해 줘.'); process.exitCode = 1; return; }
  let out = '';
  const code = await new Promise((done) => {
    const child = spawn(exe, [root, '--try'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    // 앱이 켠 프로그램까지 함께 정리한다.
    const timer = setTimeout(() => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); done('timeout'); }, limitMs);
    child.stdout.setEncoding('utf8').on('data', (t) => { out += t; });
    child.on('error', () => { clearTimeout(timer); done('error'); });
    child.on('close', (c) => { clearTimeout(timer); done(c); });
  });
  say(out.trim() || (code === 'timeout' ? `${Math.round(limitMs / 1000)}초 안에 끝나지 않아 멈췄어.` : '앱이 켜지지 않았어. run.cmd가 되는지 먼저 봐 줘.'));
  if (code !== 0) process.exitCode = 1;
}

// 착륙 점검이 쓴다. 앱이 켜지지 않았으면 그 까닭을 항목 하나로 돌려준다.
async function askLlm(root, name = 'llm') {
  const before = process.exitCode;
  let text = '';
  await runInApp(root, { name, args: { raw: true } }, (t) => { text += `${t}\n`; }, { limitMs: LLM_MS });
  process.exitCode = before;
  return readLlm(text);
}
function readLlm(text) {
  const line = String(text).split('\n').find((l) => l.startsWith('LLM ['));
  try { return JSON.parse(line.slice(4)); } catch { return [{ id: 'llm_hello', label: '짧은 답', status: 'fail', detail: String(text).trim().split('\n').at(-1).slice(0, 200) || '앱이 답하지 않았어요', fix: 'CE몽이 켜져 있으면 끄고 다시 해요. 그래도 안 되면 run.cmd로 앱이 켜지는지 봐요.' }]; }
}
module.exports = { tryConnection, runInApp, readArgs, askLlm, readLlm };
