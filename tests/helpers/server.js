'use strict';
// 과제 저장 서버 시험이 함께 쓰는 것: 임시 폴더, 켜기, 요청 보내기, 앱의 연결 층으로 열기.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { start } = require('../../server');
const { check } = require('../../server/config');
const { ledgerConnection } = require('../../scripts/fake-storage');
const { createApiStorage } = require('../../app/main/ledger/storage/api');
const { callApi } = require('../../app/main/integrations/httpApi');
const { startFlask } = require('./flask');

const A = 'u0a1/2026-12.jsonl';
const B = 'u0b2/2026-12.jsonl';
const LINE = '{"글":"샘플 출하 😀"}\n';
const SIZE = Buffer.byteLength(LINE);

const FLASK = process.env.CEMONG_SERVER === 'flask'; // 같은 시험을 Flask판 서버로도 돌린다(tests/server-flask.test.js)
const closers = new WeakMap(); // 켜 둔 서버를 끈 다음에 폴더를 지운다. 지우기가 먼저면 쓰는 중인 파일에 막힌다
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-server-'));
  t.after(async () => { for (const close of closers.get(t) || []) await close(); await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  return dir;
}
async function server(t, raw = {}, dir = tempDir(t)) {
  const config = check({ port: 0, dataDir: path.join(dir, 'data'), ...raw });
  const s = FLASK ? await startFlask(raw, dir) : await start(config, { say: () => {} });
  let open = true;
  const close = async () => { if (open) { open = false; await s.close(); } };
  closers.set(t, [...(closers.get(t) || []), close]);
  const url = `http://127.0.0.1:${s.port}`;
  // 요청 하나. 로그인 이름은 프록시가 넣는 헤더로 흉내 낸다
  const ask = async (login, route, body, headers = {}) => {
    const [method, where] = route.split(' ');
    const r = await fetch(`${url}/api/v1${where}`, { method, headers: { ...(login ? { 'x-remote-user': login } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, headers: r.headers, ...(method === 'HEAD' ? {} : await r.json()) };
  };
  const add = (login, name, at = 0, text = LINE) => ask(login, 'POST /segment/append', { name, at, text });
  return { ...s, url, dir, data: config.dataDir, ask, add, close };
}
const PROXY = { auth: { type: 'proxy' } };
// 앱이 쓰는 바로 그 연결 층으로 저장소를 연다
function client(url, headers) {
  const entry = { ...ledgerConnection(`${url}/api/v1`), purpose: 'ledger', headers };
  return createApiStorage({ call: async (name, args) => (await callApi({ fetch, entry, tool: entry.tools.find((x) => x.name === name), args })).value });
}
module.exports = { FLASK, A, B, LINE, SIZE, PROXY, tempDir, server, client };
