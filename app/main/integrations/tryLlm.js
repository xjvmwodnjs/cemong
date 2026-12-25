'use strict';
// 사내 LLM API로 정말 대화가 되는지 네 번 불러 본다(work.cmd try llm, landing.cmd --ai).
// 앱의 진짜 연결과 로그인을 그대로 쓴다. 내 자료는 보내지 않고, 도구는 이름만 빌린 시험용이라 실행되지 않는다.
const TASK = '착륙 시험';
const TOOL = { type: 'function', function: { name: 'todo_add', description: '할 일을 추가한다', parameters: { type: 'object', properties: { title: { type: 'string', description: '할 일 제목' } }, required: ['title'] } } };
const SYSTEM = { role: 'system', content: '너는 업무 도우미다. 할 일을 추가해 달라고 하면 todo_add 도구를 부른다. 도구 결과를 받으면 한 문장으로 알려 준다.' };
const seconds = (ms) => `${(ms / 1000).toFixed(1)}초`;

async function tryLlm({ llm, now = Date.now }) {
  const items = [];
  const add = (id, label, status, detail, fix = '') => items.push({ id, label, status, detail, ...(fix ? { fix } : {}) });

  // 1분 횟수를 다 써서 기다렸으면 걸린 시간은 AI의 빠르기가 아니다.
  async function ask(messages, more = {}) {
    const started = now();
    const seen = { first: 0, waited: false, pieces: 0 };
    const reply = await llm.chat({ messages: [SYSTEM, ...messages], ...more, onEvent: (e) => {
      if (e.type === 'waiting') seen.waited = true;
      if (e.type === 'delta' || e.type === 'reasoning') { seen.first ||= now(); seen.pieces += 1; }
      more.onEvent?.(e);
    } });
    return { reply, took: seen.waited ? '1분 횟수를 다 써서 기다림' : `첫 글자 ${seconds((seen.first || now()) - started)}, 끝 ${seconds(now() - started)}`, pieces: seen.pieces };
  }

  try {
    const r = await ask([{ role: 'user', content: '연결 확인이야. 도구 없이 "안녕"이라고만 답해줘.' }]);
    if (r.reply.content) add('llm_hello', '짧은 답', 'ok', r.took);
    else { add('llm_hello', '짧은 답', 'fail', '빈 답이 왔어요', 'AI 운영 담당에게 모델 이름과 최대 길이(max_tokens)를 확인해요. 생각하는 데 길이를 다 쓰는 모델일 수 있어요.'); return items; }
  } catch (e) {
    add('llm_hello', '짧은 답', 'fail', e.message, '설정 → 사내 연결의 "사내 LLM API"에서 "연결 확인"을 눌러 주소, 로그인, 모델 이름을 봐요.');
    return items;
  }

  const question = { role: 'user', content: `할 일에 "${TASK}"을 추가해줘.` };
  let call;
  let first;
  try {
    first = (await ask([question], { tools: [TOOL] })).reply;
    call = first.toolCalls.find((c) => c.name === 'todo_add');
    let title = '';
    try { title = String(JSON.parse(call?.arguments || '{}').title || ''); } catch { /* 아래에서 알린다 */ }
    if (!call) add('llm_tool', '도구 부르기', 'fail', '말로만 답하고 도구를 부르지 않았어요', '모델이 도구 호출(function calling)을 지원하는지 AI 운영 담당에게 물어봐요. 안 되면 메일이나 할 일을 다루지 못해요.');
    else if (!title.includes(TASK)) { add('llm_tool', '도구 부르기', 'warn', '도구는 불렀는데 제목이 달라요', '한 번 더 돌려 보고, 계속 그러면 다른 모델을 써 봐요.'); } else add('llm_tool', '도구 부르기', 'ok', '알맞은 도구를 알맞은 값으로 부름');
  } catch (e) { add('llm_tool', '도구 부르기', 'fail', e.message, '짧은 답은 되는데 여기서 막히면, 서버가 tools를 받는지 AI 운영 담당에게 물어봐요.'); }

  if (call) {
    try {
      const asked = { role: 'assistant', content: first.content || '', tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }], ...(first.reasoning ? { reasoning_content: first.reasoning } : {}) };
      const { reply } = await ask([question, asked, { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, verified: true, title: TASK }) }], { tools: [TOOL] });
      if (/착륙\s*시험/.test(reply.content)) add('llm_after', '도구 결과를 받고 이어 말하기', 'ok', '결과를 읽고 답함');
      else add('llm_after', '도구 결과를 받고 이어 말하기', 'warn', reply.toolCalls.length ? '같은 도구를 또 불렀어요' : '다른 답이 나왔어요', '한 번 더 돌려 보고, 계속 그러면 다른 모델을 써 봐요.');
    } catch (e) { add('llm_after', '도구 결과를 받고 이어 말하기', 'fail', e.message, '서버가 도구 결과(role: tool)를 받는지 AI 운영 담당에게 물어봐요.'); }
  }

  const stop = new AbortController();
  let stopped = 0;
  try {
    const r = await ask([{ role: 'user', content: '도구 없이 1부터 300까지 한 줄에 하나씩 모두 써줘.' }], { signal: stop.signal, onEvent: (e) => { if (!stopped && ['delta', 'reasoning'].includes(e.type)) { stopped = now(); stop.abort(); } } });
    add('llm_stop', '긴 답 멈추기', 'warn', r.pieces <= 1 ? '답이 조금씩 오지 않고 한꺼번에 와요' : '멈추기 전에 답이 끝났어요', r.pieces <= 1 ? '서버가 stream을 지원하는지 물어봐요. 안 돼도 쓸 수는 있지만 답이 다 될 때까지 기다려야 해요.' : '');
  } catch (e) {
    if (stopped) add('llm_stop', '긴 답 멈추기', 'ok', `${now() - stopped}ms 만에 멈춤`);
    else add('llm_stop', '긴 답 멈추기', 'fail', e.message);
  }
  return items;
}

const WORDS = { ok: '됨  ', warn: '주의', fail: '막힘' };
const llmLines = (items) => items.flatMap((i) => [`[${WORDS[i.status]}] ${i.label}: ${i.detail}`, ...(i.fix ? [`       → ${i.fix}`] : [])]);
module.exports = { tryLlm, llmLines };
