'use strict';
// 도우미가 "보통 PC"에서 정말 켜지는가. Windows의 처음 값은 파일로 된 스크립트를 막는다.
// 개발 도구(코딩 에이전트 등)는 그 제한을 풀어 둔 채 시험을 돌리는 일이 많아서, 여기서는 그 변수를 지우고 본다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawn, execFileSync } = require('node:child_process');
const { EXE, args, fileArgs, whyBlocked, BLOCKED } = require('../app/main/powershell');
const { createTaskHelper } = require('../app/main/computer/taskHelper');

const APP = path.join(__dirname, '..', 'app');
const windows = process.platform === 'win32';
const plain = () => { const env = { ...process.env }; for (const k of Object.keys(env)) if (/^PSExecutionPolicyPreference$/i.test(k)) delete env[k]; return env; };
const plainSpawn = (exe, list, options) => spawn(exe, list, { ...options, env: plain() });

test('PowerShell을 부르는 곳은 powershell.js 하나뿐이고, 제한을 모두 푸는 값은 어디에도 없다', () => {
  const files = fs.readdirSync(APP, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(APP, f));
  const callers = files.filter((f) => /WindowsPowerShell|['"]powershell\.exe['"]/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.basename(f));
  assert.deepEqual(callers, ['powershell.js']);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /ExecutionPolicy['", ]+(?:Bypass|Unrestricted)/i, f);
  assert.deepEqual(fileArgs('a.ps1', { mta: true }), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-Mta', '-File', 'a.ps1']);
});

test('클립보드는 나중에 답하므로 언제나 기다린다', () => {
  for (const f of fs.readdirSync(path.join(APP, 'main'), { recursive: true }).filter((x) => x.endsWith('.js'))) {
    for (const m of fs.readFileSync(path.join(APP, 'main', f), 'utf8').matchAll(/(.{0,8})\bclipboard\.(?:readText|writeText|read|write|has)\(/g)) assert.match(m[1], /await $/, f);
  }
});

test('제한이 처음 값인 PC에서도 창 도우미 둘이 진짜로 켜진다', { skip: !windows, timeout: 90000 }, async () => {
  for (const type of ['task', 'stay']) {
    const helper = createTaskHelper({ spawn: plainSpawn, type });
    try { await helper.ready; assert.equal(helper.started(), true, type); } finally { helper.close(); }
  }
});

test('나머지 스크립트 파일도 제한이 처음 값인 PC에서 읽힌다', { skip: !windows, timeout: 90000 }, () => {
  const scripts = fs.readdirSync(path.join(APP, 'main'), { recursive: true }).filter((f) => f.endsWith('.ps1')).map((f) => path.join(APP, 'main', f));
  assert.ok(scripts.length >= 4);
  // 돌리지는 않고, 정책이 그 파일을 읽게 해 주는지만 본다(ExternalScript의 내용은 막힌 파일이면 오류가 난다).
  const code = scripts.map((f) => `$null = (Get-Command '${f.replace(/'/g, "''")}').ScriptBlock; 'ok'`).join('; ');
  const out = execFileSync(EXE, args('-Command', code), { encoding: 'utf8', env: plain(), windowsHide: true });
  assert.equal(out.trim().split(/\s+/).filter((x) => x === 'ok').length, scripts.length);
});

test('켜지지 않으면 "멈췄다"가 아니라 켜지지 않았다고 말하고, 까닭과 할 일을 알려 준다', async () => {
  const broken = createTaskHelper({ spawn: () => { const c = new (require('node:events'))(); c.stdin = Object.assign(new (require('node:events'))(), { write() {}, end() {} }); c.stdout = Object.assign(new (require('node:events'))(), { setEncoding() {} }); c.kill = () => {}; setImmediate(() => c.emit('close', 1)); return c; } });
  await assert.rejects(broken.ask({ op: 'list' }), new RegExp(BLOCKED.slice(0, 20)));
  const why = (answer, isMarked = () => false) => whyBlocked({ ask: async () => answer, isMarked });
  assert.match((await why('', () => true)).fix, /차단 해제/);
  assert.match((await why('AllSigned|Undefined|FullLanguage')).detail, /회사 정책이.*AllSigned/);
  assert.match((await why('Undefined|Restricted|FullLanguage')).detail, /회사 정책이.*Restricted/);
  assert.match((await why('Undefined|Undefined|ConstrainedLanguage')).detail, /제한 모드/);
  assert.match((await why('')).detail, /PowerShell이 막혀/);
  assert.match((await why('Undefined|Undefined|FullLanguage')).detail, /켜지다가 멈췄어/);
  if (windows) assert.match((await whyBlocked()).detail, /켜지다가 멈췄어|회사 정책|제한 모드|표시가 남아/); // 진짜 물음도 답이 온다
});
