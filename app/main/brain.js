'use strict';
// 지금 어떤 두뇌를 쓰는지 한곳에서 정한다: 연습 모드, 내 PC의 OpenCode, 사내 LLM API. 모델 실력에 맞추는 일(agent/fit.js)도 여기서 잇는다.
const { checkModel } = require('./opencode/settings');
const { createMockClient } = require('./llm/mock');
const { createTextClient } = require('./llm/textTools');
const { buildSystemPrompt } = require('./llm/persona');
const { createFit } = require('./agent/fit');
const MEASURE_STEPS = 4;
const known = (e) => ['LlmError', 'NetBlockedError'].includes(e.name);

function createBrain({ getConfig, broken, blocked, demo, real, link, openCode, registry, packs, kv, onChange }) {
  const mock = createMockClient();
  const blockedClient = { mock: true, chat: async () => { throw new Error(blocked); } };
  const useOpenCode = () => getConfig().engine.kind === 'opencode';
  const apiSet = () => Boolean(link() || (getConfig().llm.baseUrl && getConfig().llm.model));
  // 연결 전에는 연습 모드로 답한다. 정책 파일이 깨지면 안전하게 실패(fail-closed)해 AI를 끈다.
  const isMock = () => !broken() && (demo || (useOpenCode() ? !checkModel(getConfig().opencode).ok : !apiSet()));
  const viaText = createTextClient((input) => openCode().chat(input)); // OpenCode에서 도구를 바로 못 부르는 모델
  const getClient = () => (broken() ? blockedClient : isMock() ? mock : useOpenCode() ? viaText : real);

  // 재는 동안의 짧은 대화. 사용자의 자료나 대화는 넣지 않는다.
  async function ask({ text, turn, level, signal }) {
    if (useOpenCode() && level !== 'text') { const r = await openCode().chat({ messages: [{ content: text }], signal, turn }); return { text: r.content }; }
    const messages = [{ role: 'system', content: buildSystemPrompt({ config: getConfig(), packs, level }) }, { role: 'user', content: text }];
    for (let step = 0; step < MEASURE_STEPS; step += 1) {
      const r = await getClient().chat({ messages, tools: registry().specs(), signal, asText: level === 'text' });
      if (!r.toolCalls.length) return { text: r.content };
      const calls = r.toolCalls.slice(0, 4);
      messages.push({ role: 'assistant', content: r.content || '', tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })) });
      for (const c of calls) messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(await turn.call(c)) });
    }
    return { text: '' };
  }
  const fit = createFit({ kv, getConfig, registry, ask, onChange,
    key: () => (broken() || isMock() ? '' : useOpenCode() ? `opencode:${getConfig().opencode.model}` : `api:${link()?.model || getConfig().llm.model}`) });

  const brain = {
    isMock, getClient, fit,
    useOpenCode,
    byEngine: () => useOpenCode() && fit.level() !== 'text', // OpenCode가 도구까지 부르는 대화. 아니면 CE몽이 직접 돌린다
    // 연결되면 이어서 모델에 맞춘다. 화면은 기다리지 않는다.
    async test() {
      const r = await this.tryOnce();
      if (r.ok && fit.needed()) { void fit.measure(); return { ...r, fitting: true }; }
      return r;
    },
    async tryOnce() {
      if (broken()) return { ok: false, error: blocked };
      if (useOpenCode()) { const m = checkModel(getConfig().opencode); return m.ok ? openCode().test() : m; }
      if (!apiSet()) return { ok: false, error: '주소와 모델 이름을 먼저 넣어줘.' };
      try {
        const r = await real.chat({ messages: [{ role: 'user', content: '연결 확인이야. "안녕"이라고만 답해줘.' }] });
        return r.content || r.reasoning ? { ok: true, message: `연결됐어! ${link()?.model || getConfig().llm.model}가 답했어.` } : { ok: false, error: '연결은 됐는데 빈 답이 왔어. 모델 이름을 확인해 줘.' };
      } catch (e) { return { ok: false, error: known(e) ? e.message : '연결하지 못했어.' }; }
    }
  };
  brain.test = brain.test.bind(brain);
  return brain;
}
module.exports = { createBrain };
