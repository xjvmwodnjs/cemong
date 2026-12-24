'use strict';
// 연습 모드. 사내 AI 없이도 화면·승인·도구 흐름을 그대로 볼 수 있게 정해진 규칙으로 답한다. AI인 척하지 않는다.
const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
});
const call = (name, args) => ({ content: '', reasoning: '', toolCalls: [{ id: `mock_${Date.now()}`, name, arguments: JSON.stringify(args) }], finishReason: 'tool_calls', usage: null });

function decide(messages, tools) {
  const last = messages.at(-1);
  if (last.role === 'tool') {
    let r = {};
    try { r = JSON.parse(last.content); } catch { /* 글로 온 결과 */ }
    if (r.denied) return '알았어, 그건 안 할게. 다른 걸로 도와줄까?';
    if (r.ok === false) return `앗, 여기서 막혔어. ${r.summary || ''}`;
    return `${r.summary || '확인했어.'} (연습 모드라서 정해진 말로 답하고 있어)`;
  }
  const text = String(last.content).split('\n<자료')[0];
  if (/이슈.*(공유|올려)/.test(text) && (!tools || tools.some((t) => t.function.name === 'team_share_issue'))) return call('team_share_issue', { title: '연습 이슈', summary: '연습 모드에서 만든 가상 이슈다. 문의: test@example.com', customer: '고객A', category: '요청', severity: 'mid', nextAction: '확인 후 회신' });
  if (/할 ?일.*(뭐|보여|알려|목록)|뭐 해야/.test(text)) return call('todo_list', {});
  if (/(할 ?일|챙겨|기억해|리마인드|알림)/.test(text)) return call('todo_add', { title: text.replace(/(할 ?일(에|로)?|추가|챙겨 ?줘|해줘|리마인드|알림)/g, '').trim().slice(0, 80) || '새 할 일' });
  const has = (name) => !tools || tools.some((t) => t.function.name === name);
  if (/과제.*(남겨|적어)/.test(text) && has('project_log')) return call('project_log', { project: '고객A 신규 샘플', records: [{ kind: 'ask', title: '평가 조건 회신 부탁', text: '연습 모드에서 만든 가상 기록이다. 문의: test@example.com' }] });
  if (/과제.*(뭐|보여|알려|목록|어때|챙길)/.test(text) && has('project_list')) return call('project_list', {});
  if (/(자료|찾아|검색|메일)/.test(text)) return call('feed_search', { query: text.replace(/(자료|에서|찾아 ?줘?|검색|해줘|메일)/g, '').trim().slice(0, 40) });
  if (/안녕|왔어|하이/.test(text)) return '왔어?! 오늘도 같이 해보자! 지금은 연습 모드야.';
  return '지금은 연습 모드라서 정해진 말만 할 수 있어. 설정에서 사내 AI를 연결하면 진짜로 도와줄게! "할 일 추가"나 "자료 찾아줘"는 지금도 돼.';
}

function createMockClient() {
  return {
    mock: true,
    async chat({ messages, tools, signal, onEvent }) {
      onEvent?.({ type: 'reasoning', text: '...' });
      await wait(700, signal);
      const result = decide(messages, tools);
      if (typeof result !== 'string') return result;
      for (const piece of result.match(/.{1,6}/gsu) || []) { await wait(30, signal); onEvent?.({ type: 'delta', text: piece }); }
      return { content: result, reasoning: '', toolCalls: [], finishReason: 'stop', usage: null };
    }
  };
}
module.exports = { createMockClient, decide };
