'use strict';
// 연습 회사를 통째로 켠다. 모두 내 PC 안(127.0.0.1)에서만 돌고, 비밀값은 켤 때마다 새로 만든다.
const http = require('node:http');
const { json } = require('./kit');
const { createSso } = require('./sso');
const { createLlm } = require('./llm');
const { createMail, createWiki, createIssues, createPortal } = require('./systems');

const NAMES = ['sso', 'llm', 'mail', 'wiki', 'issues', 'portal'];
const FIRST_PORT = 43110;
const wayOf = (req) => (req.headers['x-api-key'] ? '키 헤더' : /^(\w+) /.exec(req.headers.authorization || '')?.[1] || (/portal_sid/.test(req.headers.cookie || '') ? '쿠키' : ''));

function open(port, handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(server); });
  });
}

// auto면 로그인 단추를 누르지 않아도 된다(혼자 확인할 때). ports가 'any'면 빈 포트를 쓴다.
async function startCompany({ auto = false, ports = 'fixed', perMinute, ttlSec } = {}) {
  const seen = []; // 받은 요청의 이름만. 비밀값과 본문은 남기지 않는다.
  const parts = {};
  const urls = {};
  const servers = [];
  const close = () => Promise.all(servers.map((s) => new Promise((done) => { s.closeAllConnections(); s.close(done); })));
  try {
    for (const [i, name] of NAMES.entries()) {
      const server = await open(ports === 'any' ? 0 : FIRST_PORT + i, async (req, res) => {
        const u = new URL(req.url, urls[name]);
        res.on('finish', () => seen.push({ server: name, method: req.method, path: u.pathname, status: res.statusCode, auth: wayOf(req) }));
        try { await parts[name].handle(req, res, u); } catch (e) { if (res.headersSent) res.end(); else json(res, e.status || 500, { error: e.status ? e.message : 'internal_error' }); }
      });
      servers.push(server);
      urls[name] = `http://127.0.0.1:${server.address().port}`;
    }
  } catch (e) {
    await close();
    if (e.code !== 'EADDRINUSE') throw e;
    return startCompany({ auto, ports: 'any', perMinute, ttlSec }); // 이미 켜 둔 연습 회사나 다른 프로그램이 쓰는 포트
  }
  parts.sso = createSso({ url: urls.sso, portal: () => urls.portal, auto: () => auto, ttlSec });
  const sso = { url: urls.sso, check: parts.sso.check, redeem: parts.sso.redeem };
  parts.llm = createLlm({ sso, perMinute });
  parts.mail = createMail({ url: urls.mail });
  parts.wiki = createWiki({ url: urls.wiki });
  parts.issues = createIssues({ url: urls.issues, sso });
  parts.portal = createPortal({ url: urls.portal, sso });
  const { service, app } = parts.sso;
  return { urls, seen, parts, close, app, model: parts.llm.model, imageModel: parts.llm.imageModel, secrets: { llmId: service.id, llmSecret: service.secret, mailKey: parts.mail.key, wikiKey: parts.wiki.key } };
}
module.exports = { startCompany, NAMES };
