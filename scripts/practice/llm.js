'use strict';
// 연습용 사내 LLM 게이트웨이. 진짜처럼 까다롭다: 토큰, 시스템 번호, 요청마다 다른 번호가 모두 있어야 하고 분당 횟수에 한도가 있다.
// 텍스트 모델과 이미지 모델이 나뉘어 있어서, 텍스트 모델에 그림을 보내면 거절한다.
// 답은 생각해서 하는 것이 아니다. 물어본 말에 맞는 도구를 한 번 부르고, 도구가 준 것을 그대로 옮긴다.
const { setTimeout: delay } = require('node:timers/promises');
const { json, bearer, read } = require('./kit');

const MODEL = 'practice-chat';
const IMAGE_MODEL = 'practice-vision';
const WORDS = [[/메일.*본문/, /^api_mail_getmail$/], [/메일/, /^api_mail_getmaillist$/], [/위키|문서/, /^api_wiki_search/], [/이슈.*의견/, /^mcp_issue_add_comment$/], [/이슈/, /^mcp_issue_find_issues$/], [/공지/, /^api_portal_/], [/할 ?일.*추가/, /^todo_add$/], [/할 ?일/, /^todo_list$/]];

const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => p.text || '').join('\n') : '');
// 꼭 있어야 하는 값만 채운다. 물어본 말에 번호(M-1001)나 따옴표로 묶은 말이 있으면 그것을, 없으면 "샘플"을 넣는다.
function fillArgs(schema = {}, question = '') {
  const id = /\b[A-Z]+-\d+\b/.exec(question)?.[0] || /"([^"]{1,40})"/.exec(question)?.[1] || '샘플';
  return Object.fromEntries((schema.required || []).map((k) => { const p = schema.properties?.[k] || {}; return [k, p.enum?.[0] ?? p.default ?? (/integer|number/.test(p.type) ? 1 : p.type === 'boolean' ? true : id)]; }));
}
function answer(body) {
  const messages = body.messages || [];
  const last = messages.at(-1) || {};
  if (last.role === 'tool') return { text: `연습용 AI의 답이에요. 도구가 준 내용: ${textOf(last.content).replace(/\s+/g, ' ').slice(0, 600)}` };
  const question = textOf(messages.filter((m) => m.role === 'user').at(-1)?.content).trim().split('\n').at(-1); // 앞줄은 앱이 붙이는 안내다
  const upTo = Number(/1부터 (\d{1,3})까지/.exec(question)?.[1] || 0);
  if (upTo) return { text: Array.from({ length: upTo }, (_, i) => i + 1).join('\n'), slowly: true }; // 긴 답을 멈춰 볼 때
  const want = WORDS.find(([word]) => word.test(question))?.[1];
  const tool = want && (body.tools || []).map((t) => t.function).find((f) => want.test(f?.name || ''));
  return tool ? { tool: { name: tool.name, args: fillArgs(tool.parameters, question) } } : { text: '연습용 AI예요. 메일, 위키, 이슈, 공지, 할 일 가운데 하나를 물어보면 그 도구를 불러 볼게요.' };
}

const imagesOf = (body) => (body.messages || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).map((p) => p?.image_url?.url || '').filter(Boolean);
// 이미지 모델 흉내. 그림을 보는 척하지 않고, 이 PC의 Windows 글자 인식으로 정말 읽어서 답한다.
async function lookAt(urls) {
  const { createEyes, weave } = require('../../app/main/ingest/eyes');
  const eyes = createEyes({});
  try {
    const looks = urls.map((u) => ({ kind: 'picture', name: '그림', bytes: Buffer.from(u.replace(/^data:image\/\w+;base64,/, ''), 'base64') }));
    return `연습용 이미지 모델의 답이에요. 그림에 보이는 글자: ${weave('', await eyes.read({ looks })) || '없음'}`;
  } finally { eyes.close(); }
}

function createLlm({ sso, perMinute = 60 }) {
  const seenIds = new Set();
  const prompts = []; // AI에게 간 글. 개인정보가 섞여 갔는지 볼 때만 쓰고 끄면 사라진다.
  const pictures = []; // 받은 그림의 수만 센다
  let calls = [];
  let count = 0;

  function gate(req, res) {
    const no = (status, message, headers) => { json(res, status, { error: { code: `GW-${status}`, message } }, headers); return false; };
    if (!sso.check(bearer(req), 'llm')) return no(401, '토큰이 없거나 만료됐습니다(scope: llm).', { 'www-authenticate': 'Bearer' });
    if (!req.headers['x-system-id']) return no(400, 'X-System-Id 헤더가 없습니다.');
    const id = req.headers['x-request-id'];
    if (!id) return no(400, 'X-Request-Id 헤더가 없습니다.');
    if (seenIds.has(id)) return no(409, '같은 X-Request-Id를 두 번 보냈습니다.');
    seenIds.add(id);
    return true;
  }
  async function chat(req, res) {
    const body = await read(req);
    calls = calls.filter((t) => t > Date.now() - 60000);
    if (calls.length >= perMinute) return json(res, 429, { error: { code: 'GW-429', message: '분당 호출 한도를 넘었습니다.' } }, { 'retry-after': '20' });
    calls.push(Date.now());
    if (![MODEL, IMAGE_MODEL].includes(body.model)) return json(res, 404, { error: { code: 'GW-404', message: `모델이 없습니다. 쓸 수 있는 모델: ${MODEL}, ${IMAGE_MODEL}` } });
    const images = imagesOf(body);
    if (images.length && body.model === MODEL) return json(res, 400, { error: { code: 'GW-400', message: '이 모델은 그림을 받지 않습니다.' } });
    prompts.push((body.messages || []).map((m) => textOf(m.content)).join('\n'));
    if (images.length) pictures.push(images.length);
    const plan = body.model === IMAGE_MODEL ? { text: images.length ? await lookAt(images) : '그림이 없어요.' } : answer(body);
    const id = `practice-${++count}`;
    const calling = plan.tool && [{ index: 0, id: `call_${count}`, type: 'function', function: { name: plan.tool.name, arguments: JSON.stringify(plan.tool.args) } }];
    const base = { id, created: Math.floor(Date.now() / 1000), model: body.model };
    if (!body.stream) return json(res, 200, { ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: plan.text || null, ...(calling ? { tool_calls: calling.map(({ index, ...c }) => c) } : {}) }, finish_reason: calling ? 'tool_calls' : 'stop' }] });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    if (calling) send({ role: 'assistant', tool_calls: calling }); else for (const piece of plan.text.match(/[\s\S]{1,12}/g)) { if (res.destroyed) return undefined; send({ content: piece }); if (plan.slowly) await delay(20); }
    send({}, calling ? 'tool_calls' : 'stop');
    return res.end('data: [DONE]\n\n');
  }
  async function handle(req, res, u) {
    if (!gate(req, res)) return undefined;
    if (req.method === 'GET' && u.pathname === '/v1/models') return json(res, 200, { object: 'list', data: [MODEL, IMAGE_MODEL].map((id) => ({ id, object: 'model' })) });
    if (req.method === 'POST' && u.pathname === '/v1/chat/completions') return chat(req, res);
    return json(res, 404, { error: { code: 'GW-404', message: '없는 주소입니다.' } });
  }
  return { handle, prompts, pictures, model: MODEL, imageModel: IMAGE_MODEL };
}
module.exports = { createLlm };
