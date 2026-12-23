'use strict';
// T-011 후속: 로그 가리기 강화 회귀 시험 — 비밀 계열 키, 렌더러 메시지, 오류 길이, 마지막 오류 요약.

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLog, maskText, dropUrlQueries, summarizeErrorLine } = require('../app/main/log');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('가리기: 비밀 계열 키의 값을 key=value·JSON·콜론 표기에서 모두 가린다', () => {
  const raw = [
    'login token=abc123 ok=true',
    'access_token=eyJhbGciOi.abc.def 끝',
    'refresh_token: xyz987,',
    '"id_token":"ijk456"',
    '"api_key": "sk-999888"',
    'password=hunter2',
    'client_secret=zz-top',
    'Cookie: session=deadbeef; path=/',
    'Authorization: Bearer eyJtoken.part2',
    'user=bob 친구=bob',
    'set-cookie: a=b; c=d'
  ].join(' | ');
  const masked = maskText(raw);
  for (const secret of ['abc123', 'eyJhbGciOi.abc.def', 'xyz987', 'ijk456', 'sk-999888', 'hunter2', 'zz-top', 'deadbeef', 'eyJtoken.part2']) {
    assert.ok(!masked.includes(secret), `${secret} 값이 로그에 새었다`);
  }
  // 비밀이 아닌 값은 그대로 남는다.
  assert.ok(masked.includes('user=bob'));
  assert.ok(masked.includes('친구=bob'));
  // 키 이름 자리에는 [비밀]이 남는다.
  assert.ok(masked.includes('[비밀]'));
});

test('가리기: URL의 쿼리와 #조각을 모두 지운다', () => {
  const masked = maskText('콜백 https://app.example.com/cb#access_token=qq&token_type=Bearer 그리고 https://app.example.com/cb?code=abc&state=xyz 끝');
  assert.ok(masked.includes('https://app.example.com/cb'));
  assert.ok(!masked.includes('access_token=qq'));
  assert.ok(!masked.includes('code=abc'));
  assert.ok(!masked.includes('qq'));
  assert.equal(dropUrlQueries('https://a.example.com/p#frag'), 'https://a.example.com/p');
});

test('로그: 렌더러 console-message는 내용 대신 등급·파일·줄만 기록한다', () => {
  const dir = makeTempDir('cemong-log-ren2-');
  try {
    const log = createLog({ dir, now: () => new Date(2026, 11, 23, 12, 0, 0) });
    const wc = new EventEmitter();
    log.captureWebContents(wc, 'chat');
    wc.emit('console-message', { level: 'warning', message: '경고 본문 아까바', lineNumber: 7, sourceId: 'file:///C:/app/chat.js' });
    wc.emit('console-message', { level: 'error', message: '화면에 적은 비밀 내용', lineNumber: 3, sourceId: 'file:///C:/app/chat.js' });
    const text = fs.readFileSync(log.file(), 'utf8');
    assert.ok(!text.includes('아까바'));
    assert.ok(!text.includes('화면에 적은 비밀 내용'));
    assert.ok(text.includes('warning file:///C:/app/chat.js:7'));
    assert.ok(text.includes('error file:///C:/app/chat.js:3'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('로그: 오류 메시지는 300자까지만 남긴다', () => {
  const dir = makeTempDir('cemong-log-trunc-');
  try {
    const log = createLog({ dir, now: () => new Date(2026, 11, 23, 12, 0, 0) });
    const err = new Error(`${'에'.repeat(400)} 긴 메시지`);
    log.error('[main]', err);
    const text = fs.readFileSync(log.file(), 'utf8');
    assert.ok(text.includes('에'.repeat(300)));
    assert.ok(!text.includes('에'.repeat(301)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('로그: 마지막 오류 요약은 시각·영역·오류 종류만 담는다', () => {
  const dir = makeTempDir('cemong-log-sum-');
  try {
    const log = createLog({ dir, now: () => new Date(2026, 11, 23, 12, 0, 0) });
    log.warn('[ipc]', '그냥 경고 본문');
    const e = Object.assign(new Error('아주 비밀스러운 자유 형식 password=abc123'), { code: 'EACCES' });
    log.error('[store]', e);
    const summary = log.lastErrorSummary();
    assert.ok(summary, '요약이 있어야 한다');
    assert.ok(summary.includes('[store]'));
    assert.ok(summary.includes('Error[EACCES]'));
    assert.ok(!summary.includes('비밀스러운'));
    assert.ok(!summary.includes('abc123'));
    assert.ok(!summary.includes('[ipc]'));

    // code= 표기로만 남은 줄도 종류를 알 수 있다.
    assert.ok(summarizeErrorLine('2026-12-23T12:00:00.000Z [ERROR] [test] {code=E500}').includes('E500'));
    assert.equal(summarizeErrorLine('형식이 다른 줄'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
