'use strict';

const vm = require('node:vm');
const { DEFAULTS } = require('../app/main/config');
const { isPackId } = require('../app/main/pack-id');
const { loadPacks } = require('../app/main/packs');
const { loadCommonTools } = require('../app/main/agent/registry');
const { loadFeatures, EVENTS } = require('../app/main/features/load');
const { LIMIT } = require('../app/main/features/card');
const { registerIpc } = require('../app/main/ipc');
const { createPetState, EVENT_STATE, TEMPORARY } = require('../app/main/petState');
const { source, json, sorted, captures, files, find, anchors } = require('./specs-source');

const mainScripts = () => files('app/main').filter((file) => file.endsWith('.js'));

function catalogs() {
  const ids = sorted(files('app/packs').filter((file) => /^app\/packs\/[^/]+\/pack\.js$/.test(file))
    .map((file) => file.split('/')[2]).filter(isPackId));
  const common = loadCommonTools();
  const packs = loadPacks({ enabled: ids, commonTools: common, site: null }); // 틀의 규격에는 틀의 것만 적는다
  const { issues } = packs.status();
  if (issues.length) throw new Error(issues.map(({ id, reason }) => id + ' · ' + reason).join('\n'));
  return { common, packs: packs.active };
}

function toolsSpec() {
  const { common, packs } = catalogs();
  const gate = 'app/main/agent/gate.js';
  const exempt = captures(find(gate, /NO_APPROVAL = new Set\(\[(.+?)\]\)/), /'([^']+)'/g);
  anchors(gate, ["tool.risk === 'sensitive' && !tool.askEveryTime", 'ctx.tainted === true && tool.confirmAfterReading === true']);
  const row = (tool) => {
    const always = tool.capability === 'settings';
    if (!always && !Object.hasOwn(DEFAULTS.capabilities, tool.capability)) throw new Error(tool.name + '의 도구 권한이 설정에 없어.');
    if (!tool.label || !/[가-힣]/.test(tool.label)) throw new Error(tool.name + '에 한국어 label을 적어 줘.');
    let approval = 'everyTime';
    if (exempt.includes(tool.risk)) approval = tool.confirmAfterReading ? 'afterReading' : 'none';
    else if (tool.risk === 'sensitive' && !tool.askEveryTime) approval = 'onceOrSession';
    else if (tool.name === 'settings_change') approval = 'bySettingChange';
    return {
      name: tool.name, label: tool.label, description: tool.description, risk: tool.risk,
      capability: always ? tool.capability : 'capabilities.' + tool.capability,
      confirmAfterReading: tool.confirmAfterReading === true,
      askEveryTime: approval === 'everyTime', approval,
      preview: typeof tool.preview === 'function', parameters: tool.parameters, ...(tool.view !== undefined ? { view: tool.view } : {})
    };
  };
  const dynamic = 'app/main/integrations/index.js';
  anchors(dynamic, ["capability: 'connections'", 'confirmAfterReading: true', 'preview: (args)', 'parameters: tool.parameters']);
  return {
    description: 'AI에 줄 수 있는 공통 도구, 업무 묶음 도구, 사내 연결 도구의 권한과 인자를 정리합니다.',
    common: [...common.values()].map(row),
    packs: packs.map((pack) => ({ id: pack.id, enabledByDefault: DEFAULTS.packs.enabled.includes(pack.id), tools: (pack.tools || []).map(row) })),
    dynamic: {
      source: dynamic, schema: 'connections.schema.json', name: '<kind>_<id>_<tool>', label: '<연결 이름> · <도구 이름>',
      capability: 'capabilities.connections', maxTools: Number(find(dynamic, /const MAX_TOOLS = (\d+);/)),
      risk: ['read', 'write', 'external'], defaultRisk: 'external', excludedRisk: 'off', confirmAfterReading: true,
      approval: { read: 'afterReading', write: 'everyTime', external: 'everyTime' },
      preview: true, parameters: 'REST의 parameters 또는 MCP 서버가 알려준 inputSchema'
    }
  };
}

// 기능(app/features)의 약속. 카드 하나를 끝낼 때마다 work.cmd check가 다시 만든다.
function featuresSpec() {
  const { common, packs } = catalogs();
  const taken = (name) => common.has(name) || packs.some((p) => (p.tools || []).some((t) => t.name === name));
  const { features, errors } = loadFeatures({ taken, site: null });
  if (errors.length) throw new Error(errors.map(({ id, reason }) => id + ' · ' + reason).join('\n'));
  return {
    description: '기능이 받는 사건과 카드의 크기를 정리합니다. 기능마다 더하는 도구, 규칙, 카드, 버튼은 specs/features 폴더에 하나씩 있습니다.',
    events: EVENTS, cardLimit: LIMIT,
    features: features.map((f) => ({
      id: f.id, label: f.label, about: f.about, on: f.on, needs: f.needs,
      ...(f.asks !== undefined ? { asks: f.asks } : {}), ...(f.menu !== undefined ? { menu: f.menu } : {}),
      tools: (f.tools || []).map((t) => ({ name: t.name, label: t.label, risk: t.risk, confirmAfterReading: t.confirmAfterReading === true, description: t.description, parameters: t.parameters, ...(t.view !== undefined ? { view: t.view } : {}) })),
      rules: (f.rules || []).map((r) => ({ id: r.id, when: r.when, ai: r.ai === true })),
      cards: (f.cards || []).map((c) => ({ id: c.id, order: c.order })), actions: Object.keys(f.actions || {})
    }))
  };
}

function paired(left, right, missingRight, missingLeft) {
  const a = left.filter((item) => !right.includes(item));
  const b = right.filter((item) => !left.includes(item));
  const errors = [...a.map((item) => item + ' ' + missingRight), ...b.map((item) => item + ' ' + missingLeft)];
  if (errors.length) throw new Error('bridge.json\n' + errors.join('\n'));
}

function bridgeSpec() {
  const file = 'app/preload/preload.js';
  let api;
  let apiName;
  const channels = new Set();
  const listening = new Set();
  const stubs = {
    contextBridge: { exposeInMainWorld: (name, value) => { apiName = name; api = value; } },
    ipcRenderer: {
      invoke: (channel) => { channels.add(channel); return Promise.resolve(); },
      on: (channel) => listening.add(channel), removeListener() {}
    },
    webUtils: { getPathForFile: () => '' }
  };
  const preload = source(file);
  vm.runInNewContext(preload, {
    require: (name) => {
      if (name !== 'electron') throw new Error(file + '에서 예상하지 못한 모듈 ' + name + '을 불러와.');
      return stubs;
    },
    navigator: { userActivation: { isActive: true } }
  }, { filename: file, timeout: 1000 });
  const handlers = new Set();
  registerIpc({ ipcMain: { handle: (channel) => {
    if (handlers.has(channel)) throw new Error(channel + '의 본체 처리기가 두 개야.');
    handlers.add(channel);
  } } });
  const methods = [];
  function walk(node, prefix) {
    for (const key of Object.keys(node).sort()) {
      const name = prefix + '.' + key;
      if (key === 'on' && node === api) continue;
      if (typeof node[key] === 'object' && node[key] !== null) { walk(node[key], name); continue; }
      channels.clear();
      node[key]();
      if (!channels.size) throw new Error(name + '의 호출 채널을 찾지 못했어. ' + file + '의 인자에서 채널을 고르는지 확인해 줘.');
      for (const channel of sorted(channels)) methods.push({ name, channel, handler: handlers.has(channel) });
    }
  }
  walk(api, 'window.' + apiName);
  paired(sorted(methods.map((m) => m.channel)), sorted(handlers), '본체 처리기가 필요해.', 'preload 호출이 필요해.');

  const senders = new Map();
  for (const main of mainScripts()) {
    for (const event of captures(source(main), /(?:(?:windows|webContents)\.send\(|openWith\('\w+',)\s*['"]([^'"]+)['"]/g)) {
      if (!senders.has(event)) senders.set(event, []);
      senders.get(event).push(main);
    }
  }
  const permitted = captures(find(file, /const EVENTS = new Set\(\[([\s\S]+?)\]\)/), /['"]([^'"]+)['"]/g);
  for (const event of permitted) api.on(event, () => {})();
  paired(sorted(permitted), sorted(listening), 'preload에서 구독할 수 있어야 해.', 'preload 구독 목록에 필요해.');
  paired(sorted(listening), sorted(senders.keys()), '본체에서 보내는 곳이 필요해.', 'preload 구독 목록에 추가해 줘.');
  return {
    description: '화면에서 호출하는 함수와 본체가 보내는 이벤트를 채널별로 정리합니다.',
    preload: file, handlerSource: 'app/main/ipc.js', methods,
    subscribe: 'window.' + apiName + '.on',
    events: sorted(senders.keys()).map((channel) => ({ channel, sentFrom: sorted(senders.get(channel)) }))
  };
}

function eventsSpec() {
  const listeners = new Set();
  createPetState({ bus: { on: (type) => { listeners.add(type); return () => {}; } } }).destroy();
  const bus = new Set(listeners);
  for (const file of [...mainScripts(), ...files('app/packs').filter((f) => f.endsWith('.js'))]) {
    const text = source(file);
    for (const part of captures(text, /\bbus\??\.emit\(([^;\n]+?)(?:,|\)\s*[;}])/g)) {
      for (const type of captures(part, /(?:^|[?:]\s*)['"]([^'"]+)['"]/g)) bus.add(type);
    }
    for (const type of captures(text, /\bbus\??\.on\(\s*['"]([^'"]+)['"]/g)) bus.add(type);
    for (const type of captures(text, /\b(?:say|notify)\(\s*\{\s*event:\s*['"]([^'"]+)['"]/g)) bus.add(type);
  }
  const chatFiles = [
    'agent/gate.js', 'agent/instant.js', 'agent/loop.js', 'agent/turn.js', 'care/services.js',
    'llm/client.js', 'llm/mock.js', 'opencode/engine.js'
  ];
  const chat = chatFiles.flatMap((file) => captures(source('app/main/' + file),
    /(?:\bsend\??\.?\(|\bonEvent\??\.?\(|\bconst card =|\?)[^{}\n]*\{\s*type: ['"]([^'"]+)['"]/g));
  // OpenCode는 delta를 전달하고, 다른 전송 계층 사건은 대화창에 보내지 않는다.
  anchors('app/main/opencode/engine.js', ["e.type === 'delta'"]);
  const asset = 'app/assets/characters/motion.js';
  const scope = {};
  vm.runInNewContext(source(asset), scope, { filename: asset, timeout: 1000 });
  const { states } = scope.CEmong;
  for (const state of [...Object.values(EVENT_STATE), ...Object.keys(TEMPORARY)]) {
    if (!Object.hasOwn(states, state)) throw new Error(state + ' 상태가 ' + asset + '에 없어.');
  }
  return {
    description: '본체 내부 사건과 대화창 사건, 캐릭터 상태 및 표시 시간을 정리합니다.',
    bus: sorted(bus), chatEvent: sorted(chat),
    pet: { eventToState: EVENT_STATE, subscribedEvents: sorted(listeners), temporaryMs: TEMPORARY, asset, states }
  };
}

function sbom() {
  const pkg = json('package.json');
  const lock = json('package-lock.json').packages['node_modules/electron'];
  let electron;
  try { electron = json('node_modules/electron/package.json'); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    electron = { name: 'electron', ...lock };
  }
  if (electron.name !== 'electron' || electron.version !== pkg.devDependencies.electron || electron.version !== lock.version) {
    throw new Error('Electron 버전이 설치 파일, package.json과 잠금 파일에서 서로 달라.');
  }
  const name = pkg.name + '@' + pkg.version;
  const runtime = 'electron@' + electron.version;
  const npm = sorted(Object.keys(pkg.dependencies || {}));
  if (npm.length) throw new Error('런타임 npm 의존성을 없애 줘. ' + npm.join(', '));
  return {
    metadata: {
      component: {
        description: 'CE몽의 런타임 구성입니다. Electron은 배포본에 동봉합니다.',
        type: 'application', 'bom-ref': name, name: pkg.name, version: pkg.version
      },
      properties: [{ name: 'cemong:runtime-npm-dependencies', value: String(npm.length) }]
    },
    bomFormat: 'CycloneDX', specVersion: '1.6', version: 1,
    components: [{
      type: 'framework', 'bom-ref': runtime, name: electron.name, version: electron.version,
      purl: 'pkg:npm/electron@' + electron.version, licenses: [{ license: { id: electron.license || lock.license } }],
      properties: [{ name: 'cemong:electron-npm-installer-node-range', value: electron.engines?.node || lock.engines.node }]
    }],
    dependencies: [{ ref: name, dependsOn: [runtime] }, { ref: runtime, dependsOn: [] }]
  };
}

module.exports = { catalogs, toolsSpec, featuresSpec, bridgeSpec, eventsSpec, sbom };
