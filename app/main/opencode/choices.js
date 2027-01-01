'use strict';
/* 고를 수 있는 모델과, 모델마다 이 PC에서 걸린 시간. 모델 이름은 어디에도 적어 두지 않는다. 로그인된 OpenCode가 알려 준 목록에서만 고른다.
   오류가 나거나 답이 늦으면 여기서 "이것으로 바꿔서 이어 할까?"의 후보를 붙인다. 바꾸는 것은 언제나 사람이 누른다 */
const { checkModel } = require('./settings');
const LIST = 'models:list'; const TIMES = 'models:times';
const FRESH = 10 * 60000;
const NOT_TALK = /embed|rerank|whisper|(?:^|[^a-z])(?:tts|stt|asr|ocr)(?:$|[^a-z])/i; // 대화하는 모델이 아니다
const DRAWS = /(?:^|[^a-z])(?:image|img|vision|vl)(?:$|[^a-z])/i;
const SWAPS = new Set(['limit', 'model', 'timeout', 'other', 'lost', 'empty']);
const near = (old, v) => (old ? Math.round(old * 0.7 + v * 0.3) : Math.round(v)); // 최근 것을 더 쳐 준다

function createChoices({ kv, getConfig, policy = () => ({}), load, now = Date.now }) {
  const cfg = () => getConfig().opencode;
  const locked = () => policy().locked?.opencode?.model !== undefined;
  const inUse = () => getConfig().engine.kind === 'opencode' && Boolean(cfg().model); // 사내 API로 바로 부르거나 아직 안 이어졌으면 바꿀 것이 없다
  let held = null; // 이번에 받은 목록. 저장소는 사람 이름 같은 모델 이름('Big ...')을 가리므로, 켜 있는 동안은 이것을 쓴다
  const known = () => { const v = held || kv.get(LIST, null); return v && Array.isArray(v.items) ? v : { at: 0, items: [] }; };
  const times = () => kv.get(TIMES, {});
  const label = (m) => (m.name && !/\[[^\]]+\]/.test(m.name) ? m.name : '') || m.id.slice(m.id.indexOf('/') + 1);
  const may = (m) => checkModel({ model: m.id, allowedProviders: cfg().allowedProviders }).ok;
  const picture = (m) => m.id === cfg().imageModel || (m.output && !m.output.includes('text')) || DRAWS.test(`${m.id} ${m.name}`);
  let loading = null;

  // OpenCode에 목록을 묻는다. AI는 부르지 않는다
  async function refresh(force = false) {
    if (!force && now() - known().at < FRESH) return known().items;
    loading ||= Promise.resolve().then(load).then((items) => { if (items?.length) { held = { at: now(), items: items.slice(0, 300) }; kv.set(LIST, held); } return known().items; }).catch(() => known().items).finally(() => { loading = null; });
    return loading;
  }
  const view = (m) => { const t = times()[m.id]; return { id: m.id, name: label(m), now: m.id === cfg().model, picture: picture(m), sees: m.input?.includes('image') === true, firstMs: t?.first || 0, totalMs: t?.total || 0, bad: Boolean(t?.badAt && now() - t.badAt < 15 * 60000) }; };
  const talks = () => known().items.filter((m) => may(m) && !NOT_TALK.test(`${m.id} ${m.name}`));
  // 바꿀 후보: 방금 막힌 것은 뒤로, 빨리 답하던 것을 앞으로
  function others() {
    if (locked() || !inUse()) return [];
    return talks().map(view).filter((m) => !m.now && !m.picture).sort((a, b) => a.bad - b.bad || (a.firstMs || 1e9) - (b.firstMs || 1e9)).slice(0, 3);
  }
  return {
    refresh, others, locked,
    async list(force) { await refresh(force); return { ok: true, on: inUse(), locked: locked(), now: cfg().model, items: talks().map(view) }; },
    usual: (id) => times()[id]?.first || 0,
    note({ model, ok, kind = '', firstMs = 0, totalMs = 0 }) {
      if (!model) return; const all = times(); const t = all[model] || { n: 0 };
      if (ok) Object.assign(t, { n: t.n + 1, first: firstMs ? near(t.first, firstMs) : t.first, total: near(t.total, totalMs), badAt: 0 }); else if (SWAPS.has(kind)) t.badAt = now();
      const keep = Object.entries({ ...all, [model]: t }).slice(-40); kv.set(TIMES, Object.fromEntries(keep));
    },
    // 오류나 "답이 늦네"에 바꿀 모델을 붙인다
    dress(e) {
      const ask = e.type === 'slow' || (e.type === 'error' && SWAPS.has(e.kind));
      const items = ask ? others() : [];
      if (e.type === 'slow' && !items.length) return null;
      return items.length ? { ...e, swap: items.map(({ id, name, firstMs }) => ({ id, name, firstMs })) } : e;
    },
    // 바꾼다. 목록에 있고 허용된 것만
    use(id) {
      if (locked()) return { ok: false, error: '회사에서 쓸 모델을 정해 두어서 바꿀 수 없어.' };
      const m = talks().find((x) => x.id === id);
      return m ? { ok: true, patch: { opencode: { model: id } }, name: label(m) } : { ok: false, error: '그 모델은 지금 목록에 없어. 설정에서 다시 불러와 줘.' };
    }
  };
}
const toItem = (m) => ({ id: `${m.providerID}/${m.modelID || m.id}`, name: String(m.name || '').slice(0, 60), input: m.capabilities?.input || [], output: m.capabilities?.output || null });
module.exports = { createChoices, toItem };
