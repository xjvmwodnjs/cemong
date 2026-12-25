'use strict';
// OpenCode 연결을 누르기 한 번으로. 찾기, 모델 목록, 알맞은 것 고르기는 저절로 하고, 사람은 "이걸로 할까?"에만 답한다.
// 그 답이 "회사가 허락한 AI가 맞다"는 확인이다. 정책이 정해 둔 것이 있으면 정책을 따른다. 로그인 정보는 읽지 않는다.
const fs = require('node:fs');
const { spawn: nodeSpawn } = require('node:child_process');
const { parseModel } = require('./settings');
// 회사 밖의 서비스가 흔히 쓰는 이름. 사내에서 같은 이름을 쓸 수도 있어 막지 않고 한 번 더 보라고만 한다.
const PUBLIC = new Set(['anthropic', 'openai', 'google', 'google-vertex', 'opencode', 'opencode-go', 'openrouter', 'groq', 'xai', 'mistral', 'deepseek', 'github-copilot', 'github-models', 'amazon-bedrock', 'azure', 'together', 'togetherai', 'fireworks', 'fireworks-ai', 'perplexity', 'cohere', 'cerebras', 'zai', 'zhipuai', 'moonshotai', 'alibaba', 'huggingface', 'vercel', 'nvidia', 'deepinfra']);
const NOT_CHAT = /embed|rerank|whisper|tts|speech|image|ocr|guard|moderation/i;
const providerOf = (model) => parseModel(model)?.providerID || '';
const isPublic = (model) => PUBLIC.has(providerOf(model).toLowerCase());

function score(model) {
  const name = model.slice(model.indexOf('/') + 1);
  const version = Number(/(\d+(?:\.\d+)?)/.exec(name)?.[1] || 0);
  return (isPublic(model) ? 0 : 100) + (/glm/i.test(name) ? 50 : 0) + Math.min(version, 9) - (/flash|mini|lite|small|air|nano/i.test(name) ? 10 : 0) - (NOT_CHAT.test(name) ? 200 : 0);
}
// 알맞은 순서로 늘어놓는다. 허용 목록이 있으면 그 안에서만 고른다.
function rank(models, { allowed = [] } = {}) {
  const usable = models.filter((m) => parseModel(m) && (!allowed.length || allowed.includes(providerOf(m))));
  return usable.sort((a, b) => score(b) - score(a) || a.localeCompare(b, 'en'));
}

// 평소에 쓰는 OpenCode 창을 연다. 로그인은 사람이 거기서 한다. 빈 폴더에서 열어 다른 프로젝트의 지침이 섞이지 않게 한다.
function openConsole(exe, { cwd, spawn = nodeSpawn }) {
  if (/["%&|<>^]/.test(exe)) return { ok: false, error: '설치된 위치의 이름이 특이해서 창을 못 열어. OpenCode를 직접 켜서 로그인해 줘.' };
  fs.mkdirSync(cwd, { recursive: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn('cmd.exe', ['/d', '/s', '/c', `start "OpenCode" "${exe}"`], { cwd, env, windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore' }).on('error', () => {});
  return { ok: true };
}

function createEasy({ engine, getConfig, policy = () => ({}), apply, test, openLogin, demo = false }) {
  const locked = () => policy().locked || {};
  // 지금 상태와 권하는 모델. AI는 부르지 않는다.
  async function find() {
    const cfg = getConfig();
    if (policy().broken) return { ok: false, state: 'blocked', error: '팀 정책 파일에 오류가 있어 AI를 쓸 수 없어. 관리자에게 알려줘.' };
    if (demo) return { ok: true, state: 'demo' };
    if (cfg.engine.kind === 'api') return { ok: true, state: 'api' };
    const found = await engine.inspect();
    if (!found.ok) return { ok: true, state: 'missing', error: found.error };
    const list = await engine.models();
    const allowed = locked().opencode?.allowedProviders || [];
    const models = rank(list.items || [], { allowed });
    const at = { ok: true, version: found.version };
    if (!models.length) return list.items?.length ? { ...at, state: 'none', error: `OpenCode에 모델은 있는데 팀이 허락한 것(${allowed.join(', ')})이 안 보여. 그 계정으로 로그인했는지 봐 줘.` } : { ...at, state: 'login', error: '모델이 안 보여. OpenCode에 로그인이 필요한 것 같아.' };
    const fixed = locked().opencode?.model || '';
    const now = cfg.opencode.model;
    const pick = (m) => (m && models.includes(m) ? m : '');
    if (fixed && !pick(fixed)) return { ...at, state: 'none', error: `팀이 정한 모델(${fixed})이 이 PC에 안 보여. 그 계정으로 로그인했는지 봐 줘.` };
    const model = fixed || pick(now) || pick(policy().defaults?.opencode?.model) || models[0];
    const connected = cfg.engine.kind === 'opencode' && now === model && cfg.opencode.allowedProviders.includes(providerOf(model));
    return { ...at, state: connected ? 'ready' : 'choose', model, outside: isPublic(model) && !allowed.length, fixed: Boolean(fixed), others: fixed ? [] : models.filter((m) => m !== model).slice(0, 40).map((m) => ({ model: m, outside: isPublic(m) && !allowed.length })) };
  }
  return {
    find,
    // 사람이 "응"이라고 한 모델 하나로 맞추고 바로 말을 걸어 본다. 안 되면 까닭에 맞는 다음 할 일을 함께 돌려준다.
    async connect(model) {
      const m = parseModel(typeof model === 'string' ? model : '');
      if (!m) return { ok: false, error: '모델을 하나 골라줘.' };
      const allowed = locked().opencode?.allowedProviders || [];
      if (allowed.length && !allowed.includes(m.providerID)) return { ok: false, error: `팀이 허락한 AI(${allowed.join(', ')})가 아니야.` };
      const next = apply({ engine: { kind: 'opencode' }, opencode: { model, ...(allowed.length ? {} : { allowedProviders: [m.providerID] }) } });
      if (next.opencode.model !== model || next.engine.kind !== 'opencode') return { ok: false, error: '팀 정책이 다른 모델로 정해 두었어.' };
      const r = await test();
      return r.ok ? r : { ...r, next: /로그인/.test(r.error || '') ? 'login' : 'again' };
    },
    async login() { const found = await engine.inspect(); if (!found.ok) return found; return openLogin(found.exe); }
  };
}
module.exports = { createEasy, openConsole, rank, isPublic, providerOf };
