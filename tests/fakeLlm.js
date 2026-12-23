'use strict';
// 사내 LLM 흉내 서버. 네트워크 없이 스트리밍, 추론, 도구 호출, 오류를 시험한다.
const http = require('node:http');
async function startFake(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { const body = raw ? JSON.parse(raw) : null; requests.push({ body, headers: req.headers, url: req.url }); handler({ body, res, n: requests.length, req }); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, requests, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
function sse(res, deltas, finish = 'stop') {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const d of deltas) res.write(`data: ${JSON.stringify({ choices: [{ delta: d, finish_reason: null }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`);
  res.end('data: [DONE]\n\n');
}
module.exports = { startFake, sse };
