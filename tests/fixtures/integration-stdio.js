'use strict';
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const readline = require('node:readline');

const mode = process.argv[2] || '';
const extraArg = process.argv[3] || '';
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');

// 테스트 모드에 따라 역압(drain), 환경 변수, 손자 프로세스 종료를 재현한다.
if (mode === 'block' || mode === 'slow-drain') {
  let buf = '';
  let initialized = false;
  const onData = (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') {
        send({ id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } } });
      } else if (msg.method === 'notifications/initialized' && !initialized) {
        initialized = true;
        process.stdin.pause();
        if (mode === 'slow-drain') setTimeout(() => process.stdin.resume(), 50);
      } else if (msg.method === 'tools/call') {
        send({ id: msg.id, result: { content: [{ type: 'text', text: 'len:' + String(msg.params?.arguments?.text || '').length }] } });
      }
    }
  };
  process.stdin.on('data', onData);
  setInterval(() => {}, 10000);
} else {
  let grandchild = null;
  if (mode === 'grandchild' && extraArg) {
    grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 10000)'], { stdio: 'ignore', windowsHide: true });
    fs.writeFileSync(extraArg, JSON.stringify({ parent: process.pid, grandchild: grandchild.pid }));
  }
  const input = readline.createInterface({ input: process.stdin });
  input.on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') send({ id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } } });
    if (msg.method === 'tools/list') send({ id: msg.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } });
    if (msg.method === 'tools/call') {
      if (mode === 'env-echo') {
        const picked = { MODE: process.env.MODE, A: process.env.A, B: process.env.B, SECRET_ONE: process.env.SECRET_ONE };
        send({ id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(picked) }] } });
      } else {
        send({ id: msg.id, result: { content: [{ type: 'text', text: msg.params.arguments.text }] } });
      }
    }
  });
}
