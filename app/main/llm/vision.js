'use strict';
// 그림을 사내 이미지 모델에게 보여 주고 글로 받는다. 어디로 보낼지 고르는 순서:
// 1) 이미지 모델 연결(for: "vision")  2) 사내 LLM API의 imageModel  3) OpenCode의 이미지 모델  4) 대화 모델 자신.
// 4)는 그림을 보는 모델인지 알 수 없으므로, 숫자가 적힌 시험 그림을 한 번 보여 주고 맞게 읽을 때만 쓴다. 그림을 못 보는 모델은 지어낸다.
const { randomInt, createHash } = require('node:crypto');

const LIMIT = 2 * 1024 * 1024;
const TIMEOUT_MS = 180000;
const AGAIN_MS = 7 * 86400000; // 못 본다고 나온 모델은 일주일 뒤에 다시 본다
const TRY = ['openai', 'openai-flat', 'anthropic', 'ollama'];
const REFUSED = new Set([400, 415, 422]); // 모양이 안 맞을 때 오는 코드. 다른 모양으로 한 번 더 해 볼 만하다
const ASK = '이 그림에 적힌 네 자리 숫자를 그대로 적고, 아래에 있는 도형 두 개의 색을 말해 줘. 그림이 안 보이면 "안 보임"이라고만 답해.';
const fail = (message, status) => Object.assign(new Error(message), { status });

const fill = (value, map) => (typeof value === 'string' ? value.replace(/\{(image|dataUrl|prompt|model)\}/g, (_, k) => map[k])
  : Array.isArray(value) ? value.map((v) => fill(v, map)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, map)])) : value);

function bodyFor(style, { model, prompt, image, extra = {}, shape }) {
  const dataUrl = `data:image/jpeg;base64,${image}`;
  const text = { type: 'text', text: prompt };
  const of = (content, more = {}) => ({ max_tokens: 2000, temperature: 0.1, stream: false, ...extra, model, messages: [{ role: 'user', content, ...more }] });
  if (style === 'custom') return fill(shape, { image, dataUrl, prompt, model });
  if (style === 'openai-flat') return of([text, { type: 'image_url', image_url: dataUrl }]);
  if (style === 'anthropic') return of([{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, text]);
  if (style === 'ollama') { const { max_tokens: _, temperature: __, ...rest } = of(prompt, { images: [image] }); return rest; }
  return of([text, { type: 'image_url', image_url: { url: dataUrl } }]);
}

const joined = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('') : '');
// 답의 자리는 서버마다 다르다. 적어 둔 자리가 있으면 거기만, 없으면 흔한 자리를 차례로 본다.
function answerOf(json, at) {
  if (at) return joined(at.split('.').reduce((v, k) => v?.[k], json));
  const c = json?.choices?.[0];
  return [c?.message?.content, c?.delta?.content, c?.text, json?.message?.content, json?.content, json?.output_text, json?.output?.flatMap?.((o) => o?.content || []), json?.response, json?.answer, json?.result?.content, json?.result, json?.text].map(joined).find((s) => s.trim()) || '';
}
function readAnswer(type, text, at) {
  if (!/event-stream/i.test(type) && !/^\s*data:/.test(text)) {
    try { return answerOf(JSON.parse(text), at); } catch { /* 줄마다 JSON이 오는 서버가 있다 */ }
    if (!/^\s*\{/.test(text)) return at ? '' : text;
  }
  return text.split('\n').map((l) => l.replace(/^data:\s*/, '').trim()).filter((l) => l.startsWith('{')).map((l) => { try { return answerOf(JSON.parse(l), at); } catch { return ''; } }).join('');
}
const plain = (text) => text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();

async function readBody(res) {
  let size = 0; const parts = [];
  for await (const chunk of res.body || []) { size += chunk.length; if (size > LIMIT) throw fail('이미지 모델의 답이 너무 길어서 멈췄어.'); parts.push(chunk); }
  return Buffer.concat(parts).toString('utf8');
}

/* eye(): 사내 연결에서 그림을 보낼 곳(integrations/llmCall.js)이나 null, openCode(): 내 PC의 OpenCode, useOpenCode(): 지금 두뇌가 그것인가,
   off(): 그림을 보여 주면 안 되는가, kv: 되는 모양과 시력 검사 결과를 기억하는 곳 */
function createVision({ eye, openCode, useOpenCode, off = () => false, kv, now = Date.now }) {
  const tag = (key) => `vision:${createHash('sha256').update(key).digest('hex').slice(0, 24)}`;
  const recall = (key) => kv?.get(tag(key), null) || {};
  const remember = (key, more) => kv?.set(tag(key), { ...recall(key), ...more });

  async function once(e, style, given, signal, onWait) {
    const res = await e.send(JSON.stringify(bodyFor(style, { ...given, model: e.model, extra: e.extra, shape: e.shape })), { signal, onWait, accept: 'application/json, text/event-stream' });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      const why = [401, 403].includes(res.status) ? '키나 권한을 확인해 줘.' : res.status === 404 ? '주소나 모델 이름을 못 찾았어.' : res.status === 413 ? '그림이 너무 크대.' : res.status === 429 ? '지금 붐벼. 잠깐 뒤에 다시 해 줘.' : res.status >= 500 ? '서버에 문제가 생겼어.' : `그림을 받지 않았어(코드 ${res.status}).`;
      throw fail(`${e.label}(${e.model}): ${why}`, res.status);
    }
    const answer = plain(readAnswer(res.headers.get('content-type') || '', await readBody(res), e.answer));
    if (!answer) throw fail(`${e.label}(${e.model}): 빈 답이 왔어.${e.answer ? ' 답의 자리(imageAnswer)를 확인해 줘.' : ''}`, 'empty');
    return e.keys().filter((k) => k?.length >= 6).reduce((text, key) => text.split(key).join('[API 키]'), answer);
  }
  async function viaApi(e, { signal, onWait, ...given }) {
    if (e.error) throw fail(e.error);
    const limit = AbortSignal.timeout(TIMEOUT_MS);
    const both = signal ? AbortSignal.any([signal, limit]) : limit;
    const known = recall(e.key).style;
    let first = null;
    for (const style of e.style !== 'auto' ? [e.style] : known ? [known] : TRY) {
      try {
        const answer = await once(e, style, given, both, onWait);
        if (e.style === 'auto' && known !== style) remember(e.key, { style });
        return { answer, style };
      } catch (error) {
        if (signal?.aborted) throw error;
        if (limit.aborted) throw fail(`${e.label}(${e.model}): 답이 너무 오래 걸려서 멈췄어.`);
        first ||= error;
        if (!REFUSED.has(error.status)) throw error.say ? fail(error.say) : error;
      }
    }
    if (known) remember(e.key, { style: '' }); // 되던 모양이 안 되면 다음에 처음부터 다시 찾는다
    throw first;
  }

  // 지금 그림을 보낼 곳. 없으면 null
  async function target() {
    const e = eye();
    const api = e && { key: e.key, label: e.label, model: e.model, sure: e.sure, via: 'api', ask: (given) => viaApi(e, given) };
    if (api?.sure || !useOpenCode()) return api || null;
    const model = await openCode().imageModel();
    if (!model) return api || null; // 사내 API의 대화 모델이 그림도 보는지 재 볼 만하다
    return { key: `opencode|${model}`, label: 'OpenCode', model, sure: openCode().imageModelSet(), via: 'opencode', ask: async (given) => ({ answer: plain(await openCode().see({ ...given, model })), style: 'opencode' }) };
  }
  // 시력 검사. 우연히 맞힐 확률은 만 번에 한 번이다.
  async function check(t, sample, signal) {
    const number = String(randomInt(1000, 10000));
    const image = await sample(`확인 ${number}`);
    const { answer, style } = await t.ask({ image, prompt: ASK, signal });
    const sees = answer.replace(/[\s,.-]/g, '').includes(number);
    remember(t.key, { sees, at: now() });
    return { sees, answer, style, number };
  }

  return {
    // 그림 읽기(ingest/eyes.js)가 파일마다 한 번 묻는다. sample은 시험 그림을 그려 주는 함수다.
    async look({ sample, signal, onCheck } = {}) {
      if (off()) return null;
      const t = await target();
      if (!t) return null;
      if (!t.sure) {
        const past = recall(t.key);
        if (past.sees === undefined || (!past.sees && now() - past.at > AGAIN_MS)) { onCheck?.(); if (!(await check(t, sample, signal)).sees) return null; } else if (!past.sees) return null;
      }
      return { label: t.label, model: t.model, see: async (given) => (await t.ask(given)).answer };
    },
    // 설정의 "그림 시험"과 work.cmd try image. 정말 불러 보고, 무엇이 됐는지 알려 준다.
    async test({ sample, signal }) {
      const t = await target();
      if (!t) return { ok: false, code: 'none', error: '그림을 볼 모델이 연결돼 있지 않아.' };
      try {
        const r = await check(t, sample, signal);
        return { ok: r.sees, code: r.sees ? 'ok' : 'blind', label: t.label, model: t.model, via: t.via, style: r.style, sure: t.sure, answer: r.answer.slice(0, 200), number: r.number, ...(r.sees ? {} : { error: `${t.model}이 답은 했는데 그림 속 숫자를 못 읽었어. 그림을 보는 모델인지 확인해 줘.` }) };
      } catch (e) { return { ok: false, code: 'failed', label: t.label, model: t.model, via: t.via, sure: t.sure, status: e.status, error: e.message }; }
    },
    // 화면에 적을 지금 상태. AI를 부르지 않는다.
    async status() {
      const t = await target().catch((e) => ({ error: e.message }));
      if (!t || t.error) return { on: !off(), model: '', error: t?.error || '' };
      const past = recall(t.key);
      return { on: !off(), model: t.model, label: t.label, via: t.via, sure: t.sure, sees: past.sees ?? null, style: past.style || '' };
    }
  };
}
module.exports = { createVision, bodyFor, readAnswer, answerOf };
