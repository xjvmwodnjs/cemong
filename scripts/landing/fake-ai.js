'use strict';
// 내 PC 안에서만 도는 가짜 AI. 사내 AI를 부르지 않고 OpenCode가 규격대로 움직이는지 볼 때 쓴다.
const http = require('node:http');

const PROVIDER = 'cemongcheck';
const MODEL = `${PROVIDER}/fake`;

// script(body, n) → {text} | {tool:{name,args}} | {tools:[…]} | {status} | {hang:true}
async function startFakeAi(script) {
  const calls = []; // {body, closedEarly}
  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { raw += d; });
    req.on('end', async () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* 빈 몸통 */ }
      const call = { body, url: req.url, finished: false, closedEarly: false };
      calls.push(call);
      res.on('close', () => { if (!call.finished) call.closedEarly = true; });
      const plan = await script(body, calls.length);
      if (plan.status) {
        call.finished = true;
        res.writeHead(plan.status, { 'content-type': 'application/json', ...(plan.status === 429 ? { 'retry-after': '1' } : {}) });
        res.end(JSON.stringify({ error: { message: plan.status === 429 ? 'Rate limit exceeded' : 'invalid api key' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'check', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (plan.hang) { send({ role: 'assistant', content: '천천히' }); return; }
      const tools = plan.tools || (plan.tool ? [plan.tool] : []);
      if (tools.length) {
        send({ role: 'assistant', tool_calls: tools.map((t, index) => ({ index, id: `call_${calls.length}_${index}`, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.args || {}) } })) });
        send({}, 'tool_calls');
      } else {
        for (const [i, piece] of (Array.isArray(plan.text) ? plan.text : [plan.text]).entries()) {
          send({ ...(i ? {} : { role: 'assistant' }), content: piece });
          if (plan.gapMs) await new Promise((r) => setTimeout(r, plan.gapMs));
        }
        send({}, 'stop');
      }
      call.finished = true;
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/v1`;
  return {
    url, calls,
    // CE몽이 띄운 OpenCode에만 잠깐 끼우는 가짜 제공자
    inline: { provider: { [PROVIDER]: { npm: '@ai-sdk/openai-compatible', name: 'CEmong check', options: { baseURL: url, apiKey: 'not-a-secret' }, models: { fake: { name: 'fake', tool_call: true, limit: { context: 100000, output: 8000 } } } } } },
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); })
  };
}
module.exports = { startFakeAi, PROVIDER, MODEL };
