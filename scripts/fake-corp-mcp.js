'use strict';
const crypto = require('node:crypto');
const { sendJson, readJsonBody } = require('./fake-corp-http');
const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

function createMcp({ state, checkBearer, checkOauth, getOrigin }) {
  const sessions = new Set();

  function mcpToolList() {
    return [
      {
        name: 'wiki_search',
        description: '연습 위키 문서에서 키워드로 검색한다',
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          properties: { keyword: { type: 'string', description: '검색어' } },
          required: ['keyword']
        }
      },
      {
        name: 'wiki_get',
        description: '문서 번호로 연습 위키 문서 본문을 읽는다',
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string', description: '문서 번호 (예: doc-1)' } },
          required: ['id']
        }
      },
      {
        name: 'memo_create',
        description: '연습 위키에 새 메모를 등록한다 (쓰기)',
        annotations: { readOnlyHint: false },
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '메모 제목' },
            body: { type: 'string', description: '메모 본문' }
          },
          required: ['title', 'body']
        }
      },
      {
        name: 'broken_schema_tool',
        description: '의도적으로 잘못된 스키마를 가진 도구 (CE몽이 건너뛰고 안내해야 함)',
        inputSchema: { type: 'string' }
      }
    ];
  }

  function callMcpTool(name, args) {
    const a = args && typeof args === 'object' ? args : {};
    if (name === 'wiki_search') {
      const q = String(a.keyword || '').trim().toLowerCase();
      const hits = state.wiki
        .filter((d) => !q || d.title.toLowerCase().includes(q) || d.body.toLowerCase().includes(q))
        .map(({ id, title }) => ({ id, title }));
      return { content: [{ type: 'text', text: JSON.stringify({ items: hits }) }] };
    }
    if (name === 'wiki_get') {
      const doc = state.wiki.find((d) => d.id === String(a.id || ''));
      if (!doc) return { isError: true, content: [{ type: 'text', text: '문서를 찾지 못했어.' }] };
      return { content: [{ type: 'text', text: JSON.stringify(doc) }] };
    }
    if (name === 'memo_create') {
      const title = typeof a.title === 'string' ? a.title.trim() : '';
      const body = typeof a.body === 'string' ? a.body.trim() : '';
      if (!title || !body) {
        return { isError: true, content: [{ type: 'text', text: '제목과 본문을 모두 넣어줘.' }] };
      }
      const doc = { id: 'doc-' + state.nextMemoSeq++, title, body };
      state.wiki.push(doc);
      return { content: [{ type: 'text', text: JSON.stringify({ created: doc }) }] };
    }
    return null;
  }

  return async function handleMcp(req, res, { useOauth = false } = {}) {
    if (useOauth) {
      if (!checkOauth(req)) {
        const metaUrl = getOrigin() + '/.well-known/oauth-protected-resource/mcp-oauth';
        return sendJson(res, 401, { error: 'unauthorized' }, {
          'WWW-Authenticate': 'Bearer resource_metadata="' + metaUrl + '", scope="mcp:read mcp:write"'
        });
      }
    } else if (!checkBearer(req)) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    if (req.method === 'GET') {
      res.writeHead(405, { Allow: 'POST, DELETE' }).end();
      return;
    }
    if (req.method === 'DELETE') {
      const sid = req.headers['mcp-session-id'];
      if (sid) sessions.delete(String(sid));
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE' }).end();
      return;
    }

    const msg = await readJsonBody(req);
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    }

    const hasId = Object.hasOwn(msg, 'id');
    if (msg.method === 'initialize') {
      const requested = msg.params?.protocolVersion;
      const negotiated = MCP_VERSIONS.includes(requested) ? requested : MCP_VERSIONS[0];
      const sid = 'fake-mcp-' + crypto.randomUUID();
      sessions.add(sid);
      return sendJson(
        res,
        200,
        {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: negotiated,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'fake-corp-mcp', version: '1.0.0' }
          }
        },
        { 'Mcp-Session-Id': sid }
      );
    }

    const sid = req.headers['mcp-session-id'];
    if (sid && !sessions.has(String(sid))) {
      return sendJson(res, 404, { error: 'session_not_found' });
    }

    // 알림 메시지는 202로 수락한다.
    if (!hasId) {
      res.writeHead(202).end();
      return;
    }

    if (msg.method === 'ping') {
      return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: {} });
    }
    if (msg.method === 'tools/list') {
      return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: { tools: mcpToolList() } });
    }
    if (msg.method === 'tools/call') {
      const result = callMcpTool(msg.params?.name, msg.params?.arguments);
      if (!result) {
        return sendJson(res, 200, {
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32602, message: 'Unknown tool' }
        });
      }
      return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result });
    }

    return sendJson(res, 200, {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: 'Method not found' }
    });
  };
}

module.exports = { createMcp };
