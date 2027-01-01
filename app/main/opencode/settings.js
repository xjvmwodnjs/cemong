'use strict';
// OpenCode에 건네는 설정. 사용자의 OpenCode 설정 파일은 고치지 않고, CE몽이 띄운 프로세스에만 환경 변수로 준다.
const AGENT = 'cemong';
const TEXT_AGENT = 'cemong_text';

// 'provider/model' → {providerID, modelID}. 모델 이름 안에 /가 더 있을 수 있다.
function parseModel(model) {
  const i = String(model || '').indexOf('/');
  return i > 0 && i < model.length - 1 ? { providerID: model.slice(0, i), modelID: model.slice(i + 1) } : null;
}

// OpenCode에는 외부 모델도 섞여 있을 수 있다. 회사가 허용한 제공자가 아니면 시작조차 하지 않는다.
function checkModel({ model, allowedProviders = [] }) {
  const m = parseModel(model);
  if (!m) return { ok: false, error: '어떤 모델을 쓸지 아직 안 골랐어. 설정에서 골라줘.' };
  if (!allowedProviders.includes(m.providerID)) return { ok: false, error: `"${m.providerID}"는 회사가 허용한 AI인지 확인되지 않았어. 설정에서 확인해 줘.` };
  return { ok: true, ...m };
}

// 2.x에 들어 있는 기능 가운데 CE몽에 필요 없는 것. 개인 지침(AGENTS.md)과 스킬이 섞이거나, 몰래 AI를 더 부르는 것을 막는다.
// 사용자의 OpenCode에는 영향이 없다. 모르는 이름은 OpenCode가 무시한다.
const only = (action, name) => [{ action, resource: '*', effect: 'deny' }, ...(name ? [{ action, resource: name, effect: 'allow' }] : [])];
const POLICIES = [...only('mcp.use', 'cemong'), ...only('skill.use'), ...only('websearch.use')]; // 사용자의 다른 MCP를 덩달아 켜지 않는다
const OFF = ['config.instruction', 'config.reference', 'config.skill', 'skill', 'tool.*', 'config.worktree', 'warming', 'goal', 'plan', 'btw'].map((id) => `-opencode.${id}`);

function buildInlineConfig({ model, imageModel = '', allowedProviders, persona, mcp, tools = [], maxSteps = 8, major = 2 }) {
  const { providerID } = parseModel(model);
  const eye = parseModel(imageModel);
  return {
    share: 'disabled', autoupdate: false, snapshot: false, model, small_model: model,
    ...(major >= 2 ? { plugins: OFF, policies: POLICIES, compaction: { background: false } } : {}),
    enabled_providers: [...new Set([providerID, eye?.providerID, ...allowedProviders])].filter((p) => p && allowedProviders.includes(p)), // 모델을 바꿔도 다시 켜지 않게 허용된 곳은 모두
    // 사내 모델은 그림을 볼 수 있다는 표시가 빠져 있을 때가 많다. 그러면 OpenCode가 그림을 빼고 보내므로, 사람이 정한 이미지 모델에는 표시를 붙인다.
    ...(eye ? { provider: { [eye.providerID]: { models: { [eye.modelID]: { attachment: true, modalities: { input: ['text', 'image'], output: ['text'] } } } } } } : {}),
    // 명령 실행, 파일 수정, 웹 접속 같은 OpenCode 기본 도구는 전부 끈다. CE몽 도구만 승인 장치를 지나 실행된다.
    agent: {
      [AGENT]: { mode: 'primary', description: 'CE몽', model, prompt: persona, steps: tools.includes('folder_edit') || tools.includes('doc_write') ? 60 : tools.includes('screen_do') ? maxSteps * 3 : maxSteps, // 실제로 할 수 있는 횟수는 engine.js가 그때그때 정한다
        permission: { '*': 'deny', skill: 'deny', ...Object.fromEntries(tools.map((name) => [`cemong_${name}`, 'allow'])) } },
      // steps를 1로 두면 OpenCode가 첫 답부터 "단계를 다 썼으니 요약만 하라"고 끼워 넣는다. 도구가 없어 어차피 한 번에 끝난다.
      [TEXT_AGENT]: { mode: 'primary', description: 'CE몽 글 정리', model, prompt: '주어진 지시대로 결과만 출력한다.', steps: 3, permission: { '*': 'deny', skill: 'deny' } }
    },
    // 사람이 승인을 고민하는 동안 끊기지 않게 넉넉히 잡는다(gate의 제한 시간은 10분).
    mcp: { cemong: { type: 'remote', url: mcp.url, headers: { Authorization: `Bearer ${mcp.token}` }, oauth: false, enabled: true, timeout: 15 * 60 * 1000 } }
  };
}

function buildEnv(inline, extra = {}, base = process.env) {
  const env = { ...base, ...extra, OPENCODE_CONFIG_CONTENT: JSON.stringify(inline) };
  for (const k of ['PWD', 'ELECTRON_RUN_AS_NODE', 'OPENCODE_SERVER', 'OPENCODE_PERMISSION', 'OPENCODE_PASSWORD', 'OPENCODE_SERVER_PASSWORD', 'OPENCODE_SERVER_USERNAME']) delete env[k];
  // 다른 폴더의 설정과 지침이 섞이거나, 켤 때마다 밖에서 목록을 받아 오지 않게 한다. 이름은 버전마다 다르다.
  Object.assign(env, { OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_CONFIG_PROJECT_DISABLE: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_LSP_DOWNLOAD: '1' });
  if (!env.OPENCODE_MODELS_URL) env.OPENCODE_DISABLE_MODELS_FETCH = '1'; // 사내 목록 주소가 따로 있으면 그대로 둔다
  // 회사 프록시가 있어도 내 PC 안의 통신은 밖으로 돌지 않게 한다.
  const local = '127.0.0.1,localhost';
  for (const k of ['NO_PROXY', 'no_proxy']) env[k] = env[k] ? `${env[k]},${local}` : local;
  return env;
}
module.exports = { AGENT, TEXT_AGENT, parseModel, checkModel, buildInlineConfig, buildEnv };
