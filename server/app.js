'use strict';
// 과제 저장 서버의 길 여섯 개와 우편함(/mail), 팀 게시판(/board). 로그인을 확인하고, 쓸 수 있는 사람인지 본 뒤 store에 맡긴다. 기록의 내용은 접속 기록에 남기지 않는다.
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { NAME, FILE_MAX, fault } = require('./store');
const { createPost } = require('./post');
const { createBoard, NAME: ITEM } = require('./board');

const LIMIT = 2 * 1024 * 1024;
const WHOLE = 2 * FILE_MAX + 4096; // 파일을 통째로 바꾸는 요청. JSON으로 싸면 따옴표마다 한 바이트가 늘어난다
const PART = 1000000; // 한 번에 읽어 주는 바이트. 따옴표가 늘어나도 응답이 LIMIT을 넘지 않는다
const PER_MIN = 6000; // 처음 켠 PC는 모두의 파일을 한꺼번에 읽는다. 고장 난 프로그램만 막을 만큼 넉넉하게 둔다
const LOG_MONTHS = 12;
const whole = (v, max) => { if (!Number.isInteger(v) || v < 0 || v > max) throw fault(400, '숫자가 올바르지 않음'); return v; };
const asked = (v, max, base) => whole(v ? Number(v) : base, max);
const text = (v, max = LIMIT) => { if (typeof v !== 'string' || Buffer.byteLength(v) > max) throw fault(400, '글이 올바르지 않음'); return v; };
const nameOf = (v) => { const m = NAME.exec(String(v)); if (!m) throw fault(400, '파일 이름이 올바르지 않음'); return { name: m[0], id: m[1] }; };
const bare = (ip) => String(ip || '').replace(/^::ffff:/, '');

function createApp({ config, store, people, tokens, now = () => new Date() }) {
  let turn = Promise.resolve(); // 팀 설정은 확인과 쓰기를 한 사람씩 한다. 둘이 동시에 첫 관리자가 되지 않게
  const alone = (run) => { const mine = turn.then(run); turn = mine.catch(() => {}); return mine; };
  // 한 번호의 확인, 쓰기, 짝 풀기는 한 줄로 한다. 쓰지 못했으면 방금 지은 짝도 없던 일로 한다.
  const writing = (who, id, run, rule) => store.inLine(`id:${id}`, async () => {
    const fresh = await people.mayWrite(who, id, rule);
    try { return await run(); } catch (e) {
      // 거절한 것이면 아무것도 적지 않았다. 디스크 오류면 반쯤 적혔을 수 있어, 내용이 있으면 짝을 남겨 그 사람이 고치게 한다.
      if (fresh && (e.status || !(await store.holds(id).catch(() => true)))) people.undo(id);
      throw e;
    }
  });
  const post = createPost({ dir: config.dataDir, inLine: store.inLine, now });
  const board = createBoard({ dir: config.dataDir });
  const mine = (who) => ({ writing: (id, run) => writing(who, id, run, { own: true }), owns: (id) => people.ownerOf(id) === who });
  const routes = {
    'GET /segments': ({ query }) => { const from = query.get('from') || ''; if (from && !/^\d{4}-\d{2}$/.test(from)) throw fault(400, 'from은 YYYY-MM'); return store.list({ from, page: query.get('page') || '' }); },
    // 한 글자(최대 4바이트)보다 작게 달라고 해도 한 글자는 준다. 안 그러면 읽기가 끝나지 않는다.
    'GET /segment': ({ query }) => store.read(nameOf(query.get('name')).name, asked(query.get('from'), Number.MAX_SAFE_INTEGER, 0), Math.min(PART, Math.max(4, asked(query.get('limit'), Number.MAX_SAFE_INTEGER, PART)))),
    async 'POST /segment/append'({ body, who }) { const { name, id } = nameOf(body.name); whole(body.at, Number.MAX_SAFE_INTEGER); text(body.text); return writing(who, id, () => store.append(name, body.at, body.text)); },
    async 'POST /segment/replace'({ body, who }) { const { name, id } = nameOf(body.name); text(body.text, FILE_MAX); return writing(who, id, async () => { const r = await store.replace(name, String(body.tag), body.text); if (!r.size) await people.release(id); return r; }); },
    'GET /info': async () => ({ text: await store.readInfo() }),
    'POST /info': ({ body, who }) => { text(body.text, 65536); return alone(async () => { await people.mayManage(who, body.text); await store.writeInfo(body.text); return { ok: true }; }); },
    'POST /mail': ({ body, who }) => post.run(body, mine(who)),
    'POST /board': ({ body, who }) => board.run(body, mine(who))
  };

  // 로그인 확인. 프록시 방식은 그 프록시에서 온 요청의 헤더만 믿는다. 아니면 누구나 이름을 적어 보낼 수 있다.
  function whoIs(req) {
    const { type, header = 'x-remote-user', from = ['127.0.0.1', '::1'] } = config.auth;
    if (type === 'none') return people.mark('test');
    if (type === 'proxy') {
      if (!from.includes(bare(req.socket.remoteAddress))) throw fault(403, '정해진 곳을 거치지 않은 요청');
      const name = req.headers[header.toLowerCase()];
      // 쉼표는 같은 헤더가 두 번 온 것이다. 쓰는 사람이 적은 것과 프록시가 적은 것이 섞였을 수 있다.
      if (typeof name !== 'string' || !name.trim() || name.includes(',')) throw fault(401, '로그인 필요');
      return people.mark(name);
    }
    const id = tokens.find(/^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1] || '');
    if (!id) throw fault(401, '로그인 필요');
    return people.mark(`token:${id}`);
  }

  const seen = new Map();
  function pace(who) {
    const minute = Math.floor(+now() / 60000);
    const s = seen.get(who);
    if (s?.minute !== minute) { if (seen.size > 5000) seen.clear(); seen.set(who, { minute, n: 1 }); return; }
    s.n += 1;
    if (s.n > PER_MIN) throw fault(429, '잠시 뒤에 다시');
  }

  // 누가(섞은 값의 앞부분) 언제 무엇을 했는지만. 기록의 글과 로그인 이름은 적지 않는다.
  const logs = path.join(config.dataDir, 'access');
  let logMonth = '';
  let noting = Promise.resolve(); // 온 차례대로 적고, 끌 때는 다 적힌 뒤에 끈다
  function note(req, route, who, status, name) {
    // 읽기는 너무 잦아 실패만 남긴다. 우편함도 실패만 남긴다: 누가 언제 물어보는지는 적을 까닭이 없다.
    if (config.accessLog === false || (status < 400 && (req.method !== 'POST' || route === 'POST /mail' || (route === 'POST /board' && !name)))) return;
    const at = now().toISOString();
    if (at.slice(0, 7) !== logMonth) {
      logMonth = at.slice(0, 7);
      const oldest = new Date(Date.UTC(Number(at.slice(0, 4)), Number(at.slice(5, 7)) - 1 - LOG_MONTHS, 1)).toISOString().slice(0, 7);
      try { fs.mkdirSync(logs, { recursive: true }); for (const f of fs.readdirSync(logs)) if (/^\d{4}-\d{2}\.log$/.test(f) && f.slice(0, 7) < oldest) fs.rmSync(path.join(logs, f)); } catch { /* 다음 달에 다시 */ }
    }
    const [file, line] = [path.join(logs, `${logMonth}.log`), `${[at, (who || '-').slice(0, 12), route, status, name].join('\t')}\n`];
    noting = noting.then(() => fs.promises.appendFile(file, line)).catch(() => {});
  }

  async function body(req, limit) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw fault(415, 'JSON만 받음'); // 다른 웹 페이지가 로그인된 브라우저를 빌려 몰래 보내는 것도 막는다
    if (Number(req.headers['content-length']) > limit) throw fault(413, '너무 큼');
    const parts = [];
    let size = 0;
    for await (const part of req.iterator({ destroyOnReturn: false })) { size += part.length; if (size > limit) throw fault(413, '너무 큼'); parts.push(part); }
    let v;
    try { v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))); } catch { throw fault(400, 'JSON이 아님'); }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw fault(400, 'JSON 객체가 아님');
    return v;
  }

  async function handle(req, res) {
    let who = null;
    let route = req.method;
    let name = '';
    const send = (status, value, headers = {}) => {
      const bytes = Buffer.from(JSON.stringify(value));
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': bytes.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
      res.end(req.method === 'HEAD' ? undefined : bytes);
      note(req, route, who, status, name);
    };
    try {
      const url = URL.parse(req.url, 'http://server.invalid');
      if (!url) throw fault(400, '주소가 올바르지 않음');
      if (req.method === 'GET' && url.pathname === '/health') { send(200, { ok: true }); return; }
      const inside = url.pathname === config.basePath || url.pathname.startsWith(`${config.basePath}/`) ? url.pathname.slice(config.basePath.length) || '/' : null;
      const known = inside !== null && Object.hasOwn(routes, `${req.method} ${inside}`);
      route = known ? `${req.method} ${inside}` : `${req.method} (없는 길)`;
      who = whoIs(req);
      pace(who);
      if (req.method === 'HEAD' && inside !== null) { send(200, {}); return; }
      if (!known) throw fault(404, '없는 길');
      const value = req.method === 'POST' ? await body(req, inside === '/segment/replace' ? WHOLE : LIMIT) : {};
      name = inside === '/board' ? (['put', 'drop'].includes(value.do) && ITEM.test(value.name) ? value.name : '') : NAME.test(value.name) ? value.name : '';
      send(200, await routes[route]({ query: url.searchParams, body: value, who }));
    } catch (e) {
      if (!e.status && !req.destroyed) console.error(`[${now().toISOString()}] ${route}: ${e.code || e.name} ${e.syscall || ''}`); // 내용이 섞일 수 있는 메시지는 찍지 않는다
      if (res.headersSent) { res.destroy(); return; }
      req.resume(); // 남은 본문을 흘려보내야 보내던 쪽이 끊김이 아니라 이유를 받는다
      const more = { 401: config.auth.type === 'token' ? { 'www-authenticate': 'Bearer' } : {}, 429: { 'retry-after': '60' } };
      send(e.status || 500, { error: e.status ? e.message : '서버 오류', ...e.more }, more[e.status]);
    }
  }

  const server = config.tls ? https.createServer({ pfx: fs.readFileSync(config.tls.pfx), passphrase: process.env[config.tls.passphraseEnv || ''] }, handle) : http.createServer(handle);
  server.headersTimeout = 70000;
  server.requestTimeout = 120000;
  server.keepAliveTimeout = 65000; // 앱이나 프록시가 이어 쓰는 연결을 서버가 먼저 끊지 않게 한다
  return {
    server,
    listen: () => new Promise((resolve, reject) => { void board.tidy(); server.once('error', reject); server.listen(config.port, config.host, () => resolve(server.address().port)); }),
    close: async () => { await new Promise((resolve) => { server.close(resolve); server.closeIdleConnections(); setTimeout(() => server.closeAllConnections(), 3000).unref(); }); await noting; }
  };
}
module.exports = { createApp };
