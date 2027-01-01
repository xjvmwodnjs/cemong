'use strict';
// OpenCode의 모델에 관한 일: 무엇을 쓸 수 있는지 묻기, 연결 확인, 그림 보여 주기.
const { checkModel } = require('./settings');
const { EngineError, TEXT } = require('./errors');
const { toItem } = require('./choices');

// status(): { kind, list } 지금 연결된 방식과, 모델 목록을 받아 오는 함수
function createModelTools({ getConfig, inspect, run, chat, ensure }) {
  let sighted = { key: '', ids: [] }; // 그림을 볼 수 있다고 표시된 모델. OpenCode가 알려 준다
  async function canSee() {
    const t = await ensure();
    const key = JSON.stringify([getConfig().opencode, t.kind]);
    if (sighted.key !== key) sighted = { key, ids: (await t.models?.().catch(() => []) || []).filter((m) => m.capabilities?.input?.includes('image')).map((m) => `${m.providerID}/${m.modelID || m.id}`) };
    return { ids: sighted.ids, live: t.kind === 'server' };
  }
  return {
    // 로그인된 모델 이름만 묻는다. AI를 부르지 않는다.
    async models() {
      const found = await inspect();
      if (!found.ok) return found;
      const { out } = await run(found.exe, ['models', ...(found.major >= 2 ? ['--standalone'] : [])], { timeoutMs: 30000, quietMs: 400 });
      const items = [...new Set(out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.@-]+\/\S+$/.test(l)))].slice(0, 500);
      return items.length ? { ok: true, items } : { ok: false, error: '쓸 수 있는 모델이 안 보여. OpenCode에 로그인했는지 확인해 줘.' };
    },
    // 이름과 할 수 있는 일까지 있는 목록. 서버 방식이면 바로 묻고, 아니면 명령으로 이름만 묻는다. AI를 부르지 않는다
    async catalog() {
      const t = await ensure().catch(() => null);
      const got = t?.models ? (await t.models().catch(() => [])).map(toItem) : [];
      return got.length ? got : ((await this.models()).items || []).map((id) => ({ id, name: '', input: [], output: null }));
    },
    async test() {
      try {
        const r = await chat({ messages: [{ content: '연결 확인이야. "안녕"이라고만 답해줘.' }] });
        return r.content ? { ok: true, message: `연결됐어! ${getConfig().opencode.model} (${(await ensure()).kind === 'server' ? '실시간' : '명령줄'} 방식)` } : { ok: false, error: '연결은 됐는데 빈 답이 왔어. 모델을 확인해 줘.' };
      } catch (e) { return { ok: false, error: e.name === 'LlmError' ? e.message : TEXT.other }; }
    },
    // 그림을 볼 모델. 설정에 적은 것이 먼저고, 비어 있으면 대화 모델이 그림도 보는 모델일 때만 그것을 쓴다. 없으면 ''.
    async imageModel() {
      const { model, imageModel, allowedProviders } = getConfig().opencode;
      if (imageModel) { const ok = checkModel({ model: imageModel, allowedProviders }); if (!ok.ok) throw new EngineError(ok.error, 'setup'); return imageModel; }
      if (!checkModel({ model, allowedProviders }).ok) return '';
      try { const { ids, live } = await canSee(); return live && ids.includes(model) ? model : ''; } catch { return ''; }
    },
    imageModelSet: () => Boolean(getConfig().opencode.imageModel),
    async see({ image, prompt, model, signal }) {
      if ((await ensure()).kind !== 'server') throw new EngineError('이 OpenCode는 명령줄 방식이라 그림을 못 보내. OpenCode 2 이상이면 설정 → 사내 AI에서 연결 방식을 "자동"으로 바꿔 줘.', 'server');
      const r = await chat({ messages: [{ content: prompt }], signal, model, files: [{ uri: `data:image/jpeg;base64,${image}`, name: 'picture.jpg' }] });
      if (!r.content) throw new EngineError('이미지 모델이 빈 답을 줬어. 모델 이름을 확인해 줘.', 'model');
      return r.content;
    }
  };
}
module.exports = { createModelTools };
