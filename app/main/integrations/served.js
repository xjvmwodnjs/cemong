'use strict';
// 서버가 이어 둔 연결의 목록을 읽어 연결 모양으로 바꾼다(relay.js가 받아 둔 파일). 어디로 보낼지와 무엇을 붙일지는 서버 말을 듣지 않는다.
const fs = require('node:fs');
const base = (entry) => entry.baseUrl.replace(/\/+$/, '') + '/relay';

// 저장해 둔 목록을 연결 모양으로 바꾼다(schema.js가 여느 연결과 똑같이 검사한다). 주소는 서버 말을 듣지 않고 여기서 정하고, 로그인이나 쓰임은 받지 않는다.
function servedRaw(file, lender) {
  if (!file || !lender) return [];
  let saved; try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  if (saved?.from !== lender.binding || !Array.isArray(saved.systems)) return [];
  return saved.systems.filter((s) => s && /^[a-z0-9_-]{1,40}$/.test(s.id) && ['api', 'mcp'].includes(s.kind)).slice(0, 40).map((s) => ({
    kind: s.kind, raw: { id: s.id, label: String(s.label || s.id).slice(0, 60), timeoutSec: s.timeoutSec, tools: s.tools, ...(s.test ? { test: s.test } : {}), [s.kind === 'mcp' ? 'url' : 'baseUrl']: `${base(lender)}/${s.id}` }
  }));
}

module.exports = { base, servedRaw };
