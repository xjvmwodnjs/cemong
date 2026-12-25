'use strict';
// 연습 회사의 업무 시스템 넷. 로그인 방식이 저마다 다르다. 자료는 모두 지어낸 것이다.
const { token, json, go, bearer, day, read, page } = require('./kit');

const PERSON = '김가온'; // 개인정보가 걸러지는지 볼 수 있게 일부러 넣은 가짜 사람
const PHONE = '010-0000-0000';

// 메일: 키 헤더(X-Api-Key), Swagger 문서 있음, 답이 한 겹 싸여 있는 오래된 모양.
function createMail({ url }) {
  const key = token('mail');
  const sent = [];
  const mails = [
    ['샘플 출하 일정 확인 부탁드립니다', '고객A 담당', 0, `고객A 샘플 출하를 이번 주 금요일까지 확정해 주세요. 문의는 ${PERSON} ${PHONE}으로 부탁드립니다.`],
    ['평가 결과 공유', '품질 담당', 0, '85도 평가에서 이상이 없었습니다. 다음은 90도 평가입니다.'],
    ['회의록: 고객B 정기 회의', '사업 담당', -1, '결정: 다음 회의는 다음 주 화요일. 할 일: 견적 자료 준비.'],
    ['장비 점검 안내', '설비 담당', -2, '이번 주말에 장비 점검이 있습니다. 급한 시료는 미리 넣어 주세요.']
  ].map(([subject, sender, d, body], i) => ({ mailId: `M-${1001 + i}`, subject, sender, receivedAt: day(d, `0${9 - i}:10:00`), body, attachments: i === 1 ? ['평가결과.xlsx'] : [] }));
  const ok = (data) => ({ resultCode: '0000', resultMsg: '정상', data });
  const text = (description, more = {}) => ({ type: 'string', description, ...more });
  const query = (name, description, schema = { type: 'string' }, required = false) => ({ name, in: 'query', description, required, schema });
  const reply = (data) => ({ 200: { description: '정상', content: { 'application/json': { schema: { type: 'object', properties: { resultCode: text('0000이면 정상'), resultMsg: text('안내'), data } } } } } });
  const short = { type: 'object', properties: { mailId: text('메일 번호'), subject: text('제목'), sender: text('보낸 사람'), receivedAt: text('받은 시각', { format: 'date-time' }) } };
  const whole = { type: 'object', properties: { ...short.properties, body: text('본문'), attachments: { type: 'array', items: text('첨부 이름') } } };
  const id = { name: 'mailId', in: 'path', required: true, description: '메일 번호', schema: { type: 'string' } };
  const doc = {
    openapi: '3.0.1', info: { title: '연습용 메일 API', version: '1.0' }, servers: [{ url: `${url}/mail/v1` }],
    components: { securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'X-Api-Key' } } }, security: [{ key: [] }],
    paths: {
      '/messages': {
        get: { operationId: 'getMailList', summary: '받은 메일 목록 조회', parameters: [query('from', '이 시각 뒤에 받은 메일', { type: 'string', format: 'date-time' }), query('word', '제목에서 찾을 말'), query('page', '쪽 번호(1부터)', { type: 'integer' }), query('size', '한 쪽의 개수', { type: 'integer', maximum: 50 })], responses: reply({ type: 'object', properties: { total: { type: 'integer' }, list: { type: 'array', items: short } } }) },
        post: { operationId: 'sendMail', summary: '메일 발송', requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['to', 'subject', 'body'], properties: { to: text('받는 사람'), subject: text('제목'), body: text('본문') } } } } }, responses: reply({ type: 'object' }) }
      },
      '/messages/{mailId}': { get: { operationId: 'getMail', summary: '메일 한 통 조회', parameters: [id], responses: reply(whole) } }
    }
  };
  async function handle(req, res, u) {
    if (u.pathname === '/v3/api-docs') return json(res, 200, doc);
    if (u.pathname === '/swagger-ui/index.html') return page(res, '메일 API 문서', '<script>window.config = { url: "/v3/api-docs" }</script><p>개발 문서가 있는 화면을 흉내 냈어요.</p>');
    if (!u.pathname.startsWith('/mail/v1/')) return u.pathname === '/' ? page(res, '연습용 메일 API', '<p>API 문서는 <a href="/swagger-ui/index.html">여기</a>에 있어요.</p>') : json(res, 404, { resultCode: '4040', resultMsg: '없는 주소' });
    if (req.headers['x-api-key'] !== key) return json(res, 401, { resultCode: '4010', resultMsg: 'X-Api-Key가 없거나 달라요' });
    const one = /^\/mail\/v1\/messages\/([\w-]+)$/.exec(u.pathname)?.[1];
    if (one) { const m = mails.find((x) => x.mailId === one); return m ? json(res, 200, ok(m)) : json(res, 404, { resultCode: '4040', resultMsg: '없는 메일' }); }
    if (u.pathname !== '/mail/v1/messages') return json(res, 404, { resultCode: '4040', resultMsg: '없는 주소' });
    if (req.method === 'POST') { const b = await read(req); if (!b.to || !b.subject) return json(res, 400, { resultCode: '4000', resultMsg: 'to와 subject가 있어야 해요' }); sent.push(b); return json(res, 200, ok({ mailId: `S-${sent.length}` })); }
    const q = u.searchParams;
    const from = q.get('from') ? Date.parse(q.get('from')) : 0;
    if (Number.isNaN(from)) return json(res, 400, { resultCode: '4000', resultMsg: 'from의 모양이 달라요' });
    const hit = mails.filter((m) => Date.parse(m.receivedAt) >= from && m.subject.includes(q.get('word') || ''));
    const size = Math.min(50, Number(q.get('size')) || 20);
    const start = ((Number(q.get('page')) || 1) - 1) * size;
    return json(res, 200, ok({ total: hit.length, list: hit.slice(start, start + size).map(({ body, attachments, ...m }) => m) }));
  }
  return { handle, key, sent };
}

// 위키: Confluence처럼 하위 경로에 깔려 있고 개인용 액세스 토큰으로 부른다.
function createWiki({ url }) {
  const key = token('wiki');
  const mark = { 'x-confluence-request-time': '1' };
  const pages = [['101', '샘플 출하 절차', '1. 과제 번호를 확인한다. 2. 품질 승인을 받는다. 3. 출하 요청서를 올린다.'], ['102', '샘플 평가 기준', '평가 온도는 85도에서 시작하고 이상이 없으면 90도로 올린다.'], ['103', '새로 온 사람 안내', '첫 주에는 용어집을 먼저 읽는다.']];
  const show = ([id, title, body], full) => ({ id, type: 'page', title, space: { key: 'TEAM', name: '팀 위키' }, version: { number: 3 }, ...(full ? { body: { view: { value: `<p>${body}</p>`, representation: 'view' } } } : {}), _links: { webui: `/pages/viewpage.action?pageId=${id}` } });
  function handle(req, res, u) {
    const at = u.pathname.replace(/^\/confluence/, '');
    if (!u.pathname.startsWith('/confluence')) return u.pathname === '/' ? go(res, '/confluence/') : json(res, 404, {});
    if (!at.startsWith('/rest/')) return page(res, '연습용 위키', '<p>오른쪽 위 프로필에서 개인용 액세스 토큰을 만들 수 있어요(연습에서는 이미 만들어 뒀어요).</p>', { headers: mark, head: `<meta name="confluence-base-url" content="${url}/confluence">` });
    if (bearer(req) !== key) return json(res, 401, { message: '로그인이 필요해요' }, mark);
    if (at === '/rest/api/user/current') return json(res, 200, { type: 'known', displayName: '연습 사용자' }, mark);
    if (at === '/rest/api/space') return json(res, 200, { results: [{ key: 'TEAM', name: '팀 위키' }], _links: {} }, mark);
    if (at === '/rest/api/content/search') { const word = /text ~ "([^"]*)"/.exec(u.searchParams.get('cql') || '')?.[1] || ''; const hit = pages.filter((p) => p.join(' ').includes(word)); return json(res, 200, { results: hit.map((p) => show(p)), size: hit.length, _links: {} }, mark); }
    const p = pages.find(([id]) => at === `/rest/api/content/${id}`);
    return p ? json(res, 200, show(p, true), mark) : json(res, 404, { message: '없는 문서' }, mark);
  }
  return { handle, key };
}

// 이슈: MCP 서버. 회사 로그인(OAuth)으로 받은 토큰이 있어야 한다.
function createIssues({ url, sso }) {
  const comments = [];
  const issues = [['ISS-1', '고객A 샘플 외관 이상', '진행 중', '모서리에 얼룩이 보인다는 문의. 현미경 사진을 요청함.'], ['ISS-2', '고객B 문서 양식 요청', '대기', '평가 성적서의 영문 양식이 필요함.']].map(([key, title, status, text], i) => ({ key, title, status, text, updated: day(-i) }));
  const text = (description) => ({ type: 'string', description });
  const tools = [
    { name: 'find_issues', description: '고객 이슈를 찾는다', inputSchema: { type: 'object', properties: { word: text('찾을 말. 비우면 모두') } }, annotations: { readOnlyHint: true } },
    { name: 'get_issue', description: '이슈 하나를 본다', inputSchema: { type: 'object', properties: { key: text('이슈 번호') }, required: ['key'] }, annotations: { readOnlyHint: true } },
    { name: 'add_comment', description: '이슈에 의견을 단다', inputSchema: { type: 'object', properties: { key: text('이슈 번호'), text: text('의견') }, required: ['key', 'text'] } }
  ];
  function call(name, a = {}) {
    const one = issues.find((x) => x.key === a.key);
    if (name === 'find_issues') return { issues: issues.filter((x) => `${x.title} ${x.text}`.includes(a.word || '')) };
    if (name === 'get_issue') return one || null;
    if (name === 'add_comment' && one) { comments.push(a); return { ok: true, key: a.key }; }
    return null;
  }
  async function handle(req, res, u) {
    if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(res, 200, { resource: `${url}/mcp`, authorization_servers: [sso.url], scopes_supported: ['issues'] });
    if (u.pathname !== '/mcp') return json(res, 404, { error: 'not_found' });
    if (!sso.check(bearer(req), 'issues')) return json(res, 401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource/mcp", scope="issues"` });
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); return res.end(); }
    const m = await read(req);
    if (m.id === undefined) { res.writeHead(202); return res.end(); }
    const say = (result) => json(res, 200, { jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return say({ protocolVersion: m.params?.protocolVersion || '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'practice-issues', version: '1' } });
    if (m.method === 'ping') return say({});
    if (m.method === 'tools/list') return say({ tools });
    if (m.method === 'tools/call') { const out = call(m.params?.name, m.params?.arguments); return say({ content: [{ type: 'text', text: out ? JSON.stringify(out) : '그런 이슈나 도구가 없어요' }], ...(out ? {} : { isError: true }) }); }
    return json(res, 200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
  }
  return { handle, comments };
}

// 포털: 브라우저 화면으로만 로그인되는 옛 시스템. 문서도 없고, 로그인이 풀리면 자료를 달라고 해도 로그인 화면으로 보낸다.
function createPortal({ url, sso }) {
  const sessions = new Set();
  const written = [];
  const notices = [['7', '연말 휴무 안내', '연말 휴무 기간에는 출하가 없습니다.'], ['6', '샘플실 이전', '샘플실이 다음 달에 3층으로 옮깁니다.']].map(([id, title, text], i) => ({ id, title, text, date: day(-i).slice(0, 10) }));
  const inside = (req) => [...(req.headers.cookie || '').matchAll(/portal_sid=([\w-]+)/g)].some((m) => sessions.has(m[1]));
  async function handle(req, res, u) {
    if (req.method === 'POST' && u.pathname === '/acs') {
      if (!sso.redeem((await read(req)).ticket)) return page(res, '들어올 수 없어요', '<p>로그인을 다시 해 주세요.</p>', { status: 403 });
      const sid = token('sid');
      sessions.add(sid);
      return go(res, '/', { 'set-cookie': `portal_sid=${sid}; HttpOnly; SameSite=Lax; Path=/` });
    }
    if (!inside(req)) return go(res, `${sso.url}/screen?return=${encodeURIComponent(url)}`);
    if (u.pathname === '/') return page(res, '연습용 사내 포털', `<ul>${notices.map((n) => `<li>${n.date} ${n.title}</li>`).join('')}</ul>`);
    if (u.pathname === '/api/me') return json(res, 200, { name: '연습 사용자' });
    if (req.method === 'GET' && u.pathname === '/api/notices') { const word = u.searchParams.get('word') || ''; return json(res, 200, { list: notices.filter((n) => n.title.includes(word)).map(({ text, ...n }) => n) }); }
    const id = /^\/api\/notices\/(\d+)$/.exec(u.pathname)?.[1];
    const one = notices.find((n) => n.id === id);
    if (req.method === 'GET' && one) return json(res, 200, one);
    if (req.method === 'POST' && u.pathname === '/api/notices/read') { written.push(await read(req)); return json(res, 200, { ok: true }); }
    return json(res, 404, { error: 'not_found' });
  }
  return { handle, written, expire: () => sessions.clear() };
}
module.exports = { createMail, createWiki, createIssues, createPortal, PERSON, PHONE };
