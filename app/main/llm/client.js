'use strict';
// 사내 LLM(OpenAI Chat Completions 호환) 클라이언트. GLM-5.3처럼 항상 추론하는 모델을 기본으로 가정한다.
const { createThinkFilter, parseTextTools, toTextToolMessages } = require('./textTools');
const { createVault } = require('../privacy/vault');

class LlmError extends Error {
  constructor(message, { status, retryable = false } = {}) { super(message); this.name = 'LlmError'; this.status = status; this.retryable = retryable; }
}

// 상태 코드를 사용자가 바로 행동할 수 있는 문장으로 바꾼다. 서버 원문은 키나 내부 정보가 섞일 수 있어 보여주지 않는다.
function friendlyStatus(status) {
  if (status === 401 || status === 403) return 'API 키가 안 맞는 것 같아. 설정에서 키를 다시 확인해 줘.';
  if (status === 404) return '사내 AI 주소나 모델 이름을 못 찾았어. 설정에서 확인해 줘.';
  if (status === 413) return '내용이 너무 길대. 조금 나눠서 다시 해볼까?';
  if (status === 429) return '지금 사내 AI가 붐벼. 잠깐 뒤에 다시 해볼게.';
  if (status >= 500) return '사내 AI 서버가 잠깐 아픈가 봐. 조금 뒤에 다시 해보자.';
  return `사내 AI가 요청을 거절했어(코드 ${status}).`;
}

// baseUrl은 '.../v1'까지 넣는 것이 원칙이지만 전체 주소를 붙여넣는 실수도 받아준다.
function endpoint(baseUrl) {
  const clean = String(baseUrl).trim().replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

// SSE 본문을 data 줄 단위로 꺼낸다. 한글이 조각 경계에서 잘려도 stream 디코더가 이어 붙인다.
async function* readSse(body) {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
  buffer += decoder.decode();
  if (buffer.trim().startsWith('data:')) yield buffer.trim().slice(5).trim();
}

// 서버가 요청의 키를 답에 되돌려 보내도 화면과 기록에 남지 않게 한다. 조각에 걸친 키도 잡으려고 끝부분을 잠깐 쥐고 있는다.
function createKeyMask(key, out) {
  if (!key || key.length < 6) return { push: out, end() {} };
  let held = '';
  return {
    push(text) {
      held = (held + text).split(key).join('[API 키]');
      let keep = Math.min(key.length - 1, held.length);
      while (keep && !key.startsWith(held.slice(-keep))) keep -= 1;
      out(held.slice(0, held.length - keep));
      held = held.slice(held.length - keep);
    },
    end() { out(held); held = ''; }
  };
}

function addToolDelta(calls, deltas) {
  for (const d of deltas || []) {
    // index를 안 주는 서버도 있다. id가 새로 오면 새 호출, 없으면 마지막 호출에 이어 붙인다.
    // 여러 호출이 열려 있는데 어느 것인지 표시가 없으면 잘못 조립될 수 있어 받지 않는다.
    if (!Number.isInteger(d.index) && !d.id && calls.length > 1) throw new LlmError('사내 AI의 도구 요청을 정확히 못 읽었어. 다시 해볼까?');
    let slot = Number.isInteger(d.index) ? calls.find((c) => c.index === d.index) : (d.id ? calls.find((c) => c.id === d.id) : calls.at(-1));
    if (!slot) { slot = { index: Number.isInteger(d.index) ? d.index : calls.length, id: '', name: '', arguments: '' }; calls.push(slot); }
    if (d.id) slot.id = d.id;
    if (d.function?.name && !slot.name) slot.name = d.function.name;
    const args = d.function?.arguments;
    if (typeof args === 'string') slot.arguments += args;
    else if (args && typeof args === 'object') slot.arguments = JSON.stringify(args);
  }
}

// 사내 AI로 나가는 글은 여기서 개인정보를 가린다(OpenCode 방식의 같은 자리는 opencode/engine.js의 askNow).
// getLink: 사내 연결로 만든 LLM API가 있으면 그것으로 보낸다(integrations/llmCall.js). 없으면 설정의 주소와 키를 쓴다.
function createClient({ fetch, getConfig, getApiKey, getLink = () => null, vault = createVault() }) {
  let nativeToolsRejected = ''; // tools를 거절한 주소+모델. 바뀌면 다시 시도한다.

  async function request({ messages, tools, signal, onEvent, onWait }, useText) {
    const cfg = getConfig().llm;
    const timeout = AbortSignal.timeout(cfg.timeoutSec * 1000);
    const link = getLink();
    if (link?.error) throw new LlmError(link.error);
    const apiKey = link ? '' : getApiKey();
    if (apiKey === null) throw new LlmError('사내 AI 주소가 바뀌었어. 설정에서 API 키를 다시 넣어줘.');
    const both = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const body = {
      ...link?.extra, model: link?.model || cfg.model, stream: true, temperature: cfg.temperature, max_tokens: cfg.maxTokens,
      messages: vault.hideMessages(useText ? toTextToolMessages(messages, tools) : messages)
    };
    if (tools?.length && !useText) { body.tools = tools; body.tool_choice = 'auto'; }

    let res;
    try {
      const text = JSON.stringify(body);
      res = link ? await link.send(text, { signal: both, onWait: (ms) => onWait?.(ms) }) : await fetch(endpoint(cfg.baseUrl), {
        method: 'POST', signal: both,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${apiKey}` },
        body: text
      });
      if (!res.ok) throw new LlmError(friendlyStatus(res.status), { status: res.status, retryable: res.status === 429 || res.status >= 500 });
      return await readResult(res, { useText, onEvent, keys: link ? link.keys() : [apiKey] });
    } catch (e) {
      if (signal?.aborted) throw e;
      if (timeout.aborted) throw new LlmError('사내 AI 답이 너무 오래 걸려서 멈췄어. 질문을 조금 줄여볼까?');
      if (link?.stopped()) throw new LlmError(link.stopped());
      if (e instanceof LlmError || e.name === 'NetBlockedError') throw e;
      if (e.say) throw new LlmError(e.say, { retryable: e.unreached });
      throw new LlmError('사내 AI에 연결이 안 돼. 사내망과 설정의 주소를 확인해 줘.', { retryable: !res });
    }
  }

  async function readResult(res, { useText, onEvent, keys }) {
    const calls = [];
    let content = '';
    let reasoning = '';
    let finishReason = null;
    let usage = null;
    const emitText = (text) => { if (text) { content += text; onEvent?.({ type: 'delta', text }); } };
    const emitReason = (text) => { if (text) { reasoning += text; onEvent?.({ type: 'reasoning', text }); } };
    const masks = keys.reduceRight((all, key) => [createKeyMask(key, all[0]?.push || emitText), ...all], []);
    const filter = createThinkFilter({ onText: (t) => (masks[0]?.push || emitText)(t), onThink: emitReason, hideToolBlocks: useText });

    const take = (choice, part) => {
      if (!part) return;
      emitReason(part.reasoning_content || part.reasoning || '');
      if (typeof part.content === 'string') filter.push(part.content);
      addToolDelta(calls, part.tool_calls);
      if (choice.finish_reason) finishReason = choice.finish_reason;
    };

    if (/application\/json/i.test(res.headers.get('content-type') || '')) {
      // stream을 무시하고 한 번에 주는 게이트웨이
      const json = await res.json();
      const choice = json.choices?.[0];
      if (!choice) throw new LlmError('사내 AI가 빈 답을 보냈어. 다시 해볼까?');
      take(choice, choice.message);
      usage = json.usage || null;
    } else {
      let finished = false;
      for await (const data of readSse(res.body)) {
        if (data === '[DONE]') { finished = true; break; }
        let json;
        try { json = JSON.parse(data); } catch { continue; }
        if (json.error) throw new LlmError('사내 AI가 답하다가 멈췄어. 다시 해볼까?', { retryable: false });
        if (json.usage) usage = json.usage;
        const choice = json.choices?.[0];
        if (choice) take(choice, choice.delta || choice.message);
      }
      // 중간에 끊긴 답을 완성된 답처럼 보여주면 안 된다.
      if (!finished && !finishReason) throw new LlmError('답을 받는 중에 연결이 끊겼어. 다시 해볼까?');
    }
    const raw = filter.end();
    masks.forEach((m) => m.end());
    let toolCalls = calls.filter((c) => c.name).map((c, i) => ({ id: c.id || `call_${Date.now()}_${i}`, name: c.name, arguments: c.arguments || '{}' }));
    if (useText) toolCalls = parseTextTools(raw);
    return { content: content.trim(), reasoning, toolCalls, finishReason, usage };
  }

  return {
    async chat(input) {
      const cfg = getConfig().llm;
      const link = getLink();
      if (!link && (!cfg.baseUrl || !cfg.model)) throw new LlmError('아직 사내 AI랑 연결이 안 됐어. 설정에서 주소와 모델 이름을 넣어줘.');
      const key = link?.key || `${cfg.baseUrl}|${cfg.model}`;
      const onWait = (ms) => input.onEvent?.({ type: 'waiting', message: `1분에 부를 수 있는 횟수를 다 써서 ${Math.ceil(ms / 1000)}초 뒤에 이어갈게.` });
      const hasTools = Boolean(input.tools?.length);
      let useText = hasTools && (input.asText === true || cfg.toolMode === 'text' || (cfg.toolMode === 'auto' && nativeToolsRejected === key));
      let retried = false;
      for (;;) {
        let emitted = false;
        const onEvent = (e) => { emitted = true; input.onEvent?.(e); };
        try {
          return await request({ ...input, onEvent, onWait }, useText);
        } catch (e) {
          if (hasTools && !useText && cfg.toolMode === 'auto' && (e.status === 400 || e.status === 422)) {
            useText = true;
            const result = await request(input, true); // 이것도 실패하면 tools 탓이 아니므로 기억하지 않는다
            nativeToolsRejected = key;
            return result;
          }
          // 이미 화면에 글이 나갔으면 다시 시도하지 않는다. 같은 말이 두 번 보인다.
          if (!e.retryable || retried || emitted || input.signal?.aborted) throw e;
          retried = true;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }
  };
}
module.exports = { createClient, LlmError, endpoint };
