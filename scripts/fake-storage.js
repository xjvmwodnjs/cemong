'use strict';
/* 사내 과제 장부 서버 흉내. specs/ledger-storage.json의 약속을 그대로 지키는 가장 작은 예라서, 진짜 서버를 만들 때 본보기로도 쓴다.
   node scripts/fake-storage.js [포트]  → 이 PC에서만 열리는 주소를 보여 준다(메모리에만 두고 끄면 사라짐). connections.example.json의 team_ledger가 이 모양이다. */
const http = require('node:http');
const { createHash } = require('node:crypto');

const NAME = /^[A-Za-z0-9_-]{1,64}\/\d{4}-(?:0[1-9]|1[0-2])\.jsonl$/;
const LIMIT = 2 * 1024 * 1024;
const WHOLE = 16 * 1024 * 1024 + 4096; // 파일을 통째로 바꾸는 요청

function createFakeStorage({ token = '', perPage = 200 } = {}) {
  const files = new Map(); // 이름 → Buffer
  let info = '';
  const calls = [];
  const tagOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const reply = (status, body) => ({ status, body });
  const bad = (status, error, more = {}) => reply(status, { error, ...more });

  const routes = {
    'GET /segments': ({ query }) => {
      const from = query.get('from') || '';
      const start = Number(query.get('page') || 0);
      const all = [...files].filter(([name]) => name.slice(-13, -6) >= from).sort(([a], [b]) => (a < b ? -1 : 1));
      const items = all.slice(start, start + perPage).map(([name, bytes]) => ({ name, size: bytes.length, tag: tagOf(bytes) }));
      return reply(200, { items, ...(start + perPage < all.length ? { next: String(start + perPage) } : {}) });
    },
    'GET /segment': ({ query }) => {
      const bytes = files.get(query.get('name'));
      if (!bytes) return bad(404, '없는 파일');
      const from = Number(query.get('from') || 0);
      let end = Math.min(bytes.length, from + Number(query.get('limit') || LIMIT));
      while (end < bytes.length && end > from && (bytes[end] & 0xc0) === 0x80) end -= 1; // 글자 가운데서 자르지 않는다
      return reply(200, { text: bytes.toString('utf8', from, end), size: bytes.length, tag: tagOf(bytes) });
    },
    'POST /segment/append': ({ body }) => {
      if (!NAME.test(body.name) || typeof body.text !== 'string') return bad(400, '값이 틀림');
      const old = files.get(body.name) || Buffer.alloc(0);
      if (old.length !== body.at) return bad(409, '크기가 다름', { size: old.length });
      const next = Buffer.concat([old, Buffer.from(body.text)]);
      files.set(body.name, next);
      return reply(200, { size: next.length, tag: tagOf(next) });
    },
    'POST /segment/replace': ({ body }) => {
      const old = files.get(body.name);
      if (!old || tagOf(old) !== body.tag) return bad(409, 'tag가 다름');
      const next = Buffer.from(body.text);
      files.set(body.name, next);
      return reply(200, { size: next.length, tag: tagOf(next) });
    },
    'GET /info': () => reply(200, { text: info }),
    'POST /info': ({ body }) => { info = String(body.text); return reply(200, { ok: true }); }
    // 동료 우편함(POST /mail)은 server/post.js, 팀 게시판(POST /board)은 server/board.js를 본다. 이 흉내에는 과제 장부의 여섯 가지만 있다.
  };

  const server = http.createServer((req, res) => {
    const parts = [];
    let size = 0;
    req.on('data', (part) => { size += part.length; if (size <= WHOLE) parts.push(part); });
    req.on('end', () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      calls.push(`${req.method} ${url.pathname}`);
      let out;
      try {
        if (size > (url.pathname === '/segment/replace' ? WHOLE : LIMIT)) out = bad(413, '너무 큼');
        else if (req.method === 'HEAD') out = reply(200, {});
        else if (token && req.headers.authorization !== `Bearer ${token}`) out = bad(401, '인증 필요');
        else out = (routes[`${req.method} ${url.pathname}`] || (() => bad(404, '없는 길')))({ query: url.searchParams, body: parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {} });
      } catch (error) { out = bad(400, error.message); }
      const bytes = Buffer.from(JSON.stringify(out.body));
      res.writeHead(out.status, { 'content-type': 'application/json; charset=utf-8', 'content-length': bytes.length });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    });
  });
  return { files, calls, server, start: (port = 0) => new Promise((resolve) => { server.listen(port, '127.0.0.1', () => resolve(server.address().port)); }), close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }) };
}

// 이 서버에 맞는 connections.json의 연결 하나. 주소와 인증만 바꾸면 진짜 서버에도 그대로 쓴다.
function ledgerConnection(baseUrl, auth = { type: 'none' }) {
  const string = { type: 'string' };
  const integer = { type: 'integer' };
  const tool = (name, description, risk, method, path, parameters, more = {}) => ({ name, description, risk, method, path, ...more, parameters: { type: 'object', properties: parameters } });
  const same = (keys) => Object.fromEntries(keys.map((k) => [k, `{${k}}`]));
  return {
    id: 'team_ledger', label: '과제 장부 저장소', for: 'ledger', baseUrl, timeoutSec: 30, auth,
    tools: [
      tool('segments', '파일 목록', 'read', 'GET', '/segments', { from: string, page: string }, { query: same(['from', 'page']) }),
      tool('read', '파일 읽기', 'read', 'GET', '/segment', { name: string, from: integer, limit: integer }, { query: same(['name', 'from', 'limit']) }),
      tool('append', '파일 끝에 붙이기', 'external', 'POST', '/segment/append', { name: string, at: integer, text: string }, { body: same(['name', 'at', 'text']) }),
      tool('replace', '파일 바꾸기', 'external', 'POST', '/segment/replace', { name: string, tag: string, text: string }, { body: same(['name', 'tag', 'text']) }),
      tool('info', '팀 설정 읽기', 'read', 'GET', '/info', {}),
      tool('save_info', '팀 설정 쓰기', 'external', 'POST', '/info', { text: string }, { body: same(['text']) }),
      tool('mail', '동료 우편함', 'external', 'POST', '/mail', { do: string, id: string, name: string, text: string }, { body: same(['do', 'id', 'name', 'text']) }),
      tool('board', '팀 게시판', 'external', 'POST', '/board', { do: string, shelf: string, name: string, text: string }, { body: same(['do', 'shelf', 'name', 'text']) }),
      tool('org', '조직별로 나눠 보기', 'external', 'POST', '/org', { do: string, id: string, name: string, text: string }, { body: same(['do', 'id', 'name', 'text']) })
    ]
  };
}

if (require.main === module) {
  createFakeStorage().start(Number(process.argv[2]) || 0).then((port) => {
    console.log(`과제 장부 서버 흉내가 켜졌어: http://127.0.0.1:${port}\n끄려면 Ctrl+C\n\nconnections.json의 api에 넣을 연결:\n${JSON.stringify(ledgerConnection(`http://127.0.0.1:${port}`), null, 2)}`);
  });
}
module.exports = { createFakeStorage, ledgerConnection };
