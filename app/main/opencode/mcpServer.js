'use strict';
// CE몽 도구를 OpenCode에 내어 주는 작은 MCP 서버. 내 PC 안(127.0.0.1)에서, 암호표를 가진 상대에게만 열린다.
// 도구를 실행할지 정하는 것은 OpenCode가 아니라 onCall 뒤의 gate다.
const http = require('node:http');
const crypto = require('node:crypto');
const MAX_BODY = 1024 * 1024;
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

function createMcpServer({ listTools, onCall, keepAliveMs = 5000 }) {
  const token = crypto.randomBytes(32).toString('hex');
  let server = null;
  let url = '';

  // 승인을 기다리는 동안 연결이 끊긴 것으로 오해하지 않게 진행 중이라고 계속 알려준다.
  async function call(res, id, params) {
    const gone = new AbortController();
    const progressToken = params?._meta?.progressToken;
    const write = (msg) => { if (!res.destroyed) res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n\n`); };
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.on('close', () => { if (!res.writableEnded) gone.abort(new Error('closed')); });
    let n = 0;
    const timer = setInterval(() => {
      if (progressToken === undefined) { if (!res.destroyed) res.write(': wait\n\n'); return; }
      write({ method: 'notifications/progress', params: { progressToken, progress: (n += 1), message: '확인을 기다리는 중' } });
    }, keepAliveMs);
    let result;
    try {
      result = await onCall({ name: String(params?.name || ''), arguments: params?.arguments || {}, sessionId: params?._meta?.['ai.opencode/sessionID'], signal: gone.signal });
    } catch { result = { ok: false, verified: false, summary: '사용자가 멈췄다.' }; } finally { clearInterval(timer); }
    write({ id, result: { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }], isError: false } });
    res.end();
  }

  async function handle(req, res) {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(body ? JSON.stringify(body) : undefined); };
    // 웹 페이지가 내 PC의 주소로 몰래 요청하는 것을 막는다.
    if (req.headers.origin || req.headers.host !== new URL(url).host) return reply(403);
    if (!same(req.headers.authorization || '', `Bearer ${token}`)) return reply(401);
    if (req.method !== 'POST' || req.url !== '/mcp') return reply(405);
    let msg;
    try { msg = JSON.parse(await readBody(req)); } catch { return res.destroyed ? undefined : reply(400); }
    if (msg?.id === undefined || msg?.id === null) return reply(202);
    const ok = (result) => reply(200, { jsonrpc: '2.0', id: msg.id, result });
    if (msg.method === 'initialize') {
      const want = msg.params?.protocolVersion;
      return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: 'cemong', version: '1' } });
    }
    if (msg.method === 'ping') return ok({});
    if (msg.method === 'tools/list') return ok({ tools: listTools() });
    if (msg.method === 'tools/call') return call(res, msg.id, msg.params);
    return reply(200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
  }

  return {
    async start() {
      if (server) return { url, token };
      const s = http.createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }); });
      s.requestTimeout = 0;
      await new Promise((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve); });
      server = s;
      url = `http://127.0.0.1:${s.address().port}/mcp`;
      return { url, token };
    },
    async stop() { const s = server; server = null; if (s) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } }
  };
}
module.exports = { createMcpServer };
