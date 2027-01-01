'use strict';
// 업무 시스템(crm/)이 연결 하나를 이름으로 골라 부르는 길. AI의 도구 부르기와 달리, 부를 도구와 값은 site/crm.json의 맞춤표가 정한다.
// 읽기(find, get)는 바로, 쓰기(create, update, note)는 사람이 카드에서 확인을 누른 뒤에만 crm/service.js가 write: true로 부른다.
const { friendly } = require('./httpApi');
const jsonOr = (v) => { if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return v; try { return JSON.parse(v); } catch { return v; } };

function createWorkCaller({ states, enabled, ready, refresh, build }) {
  const fail = (error, more) => ({ ok: false, error, ...more });
  const find = (id) => [...states().values()].find((s) => s.entry.id === id && !s.entry.purpose && s.entry.kind !== 'db') || null;
  function why(id) {
    const s = find(id);
    if (!s) return `connections.json에 '${id}' 연결이 없어.`;
    return ready(s.entry) ? '' : s.error || (enabled(s.entry) ? `'${s.entry.label}'에 아직 로그인하지 않았어.` : `설정 → 사내 연결에서 '${s.entry.label}'을(를) 켜 줘.`);
  }
  async function toolOf(id, name) {
    const s = find(id);
    if (s?.entry.kind === 'mcp' && !s.list.some((t) => t.name === name)) await refresh(s).catch(() => {});
    return s?.list.find((t) => t.name === name);
  }
  return {
    why,
    // 맞춤표를 점검할 때 쓴다. 부르지 않고 도구가 있는지와 위험 분류만 본다
    async look(id, name) { const stop = why(id); if (stop) return fail(stop); const t = await toolOf(id, name); return t ? { ok: true, risk: t.risk, required: t.parameters?.required || [] } : fail(`그 연결에 '${name}' 도구가 없어.`); },
    async call(id, name, args, { write = false, signal } = {}) {
      const stop = why(id);
      if (stop) return fail(stop, { off: true });
      const tool = await toolOf(id, name);
      if (!tool || tool.risk === 'off') return fail(`'${id}' 연결에 '${name}' 도구가 없거나 꺼져 있어.`);
      if (!write && tool.risk !== 'read') return fail(`'${name}'은(는) 읽기 도구가 아니야. connections.json에서 risk를 read로 적어 줘.`);
      const missing = (tool.parameters?.required || []).filter((k) => args?.[k] === undefined || args[k] === null || args[k] === '');
      if (missing.length) return fail(`'${name}'에 꼭 필요한 값이 빠졌어: ${missing.join(', ')}`);
      try { return { ok: true, value: jsonOr(await build(find(id), tool, `work_${name}`).run(args, { raw: true, signal })) }; } catch (e) {
        const error = friendly(e);
        return fail(error, { status: e?.status, unsure: write && !(e?.status >= 400 && e.status < 500) && !/로그인|켜 줘|꺼져/.test(error) }); // 보냈는데 답을 못 들은 쓰기는 됐는지 모른다
      }
    }
  };
}
module.exports = { createWorkCaller };
