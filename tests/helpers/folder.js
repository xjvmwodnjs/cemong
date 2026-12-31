'use strict';
// 폴더 맡기기 시험의 준비물: 임시 폴더, 가림 장치, 승인 문지기와 도구 부르기
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS } = require('../../app/main/config');
const { createBus } = require('../../app/main/bus');
const { createGate } = require('../../app/main/agent/gate');
const { createRegistry } = require('../../app/main/agent/registry');
const { createTurn } = require('../../app/main/agent/turn');
const { createFolderWork } = require('../../app/main/folder');
const { createVault } = require('../../app/main/privacy/vault');
const { offerOf } = require('../../app/main/computer/direct');

function place(t, files = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-folder-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const root = path.join(base, '일감'); fs.mkdirSync(root);
  for (const [rel, body] of Object.entries(files)) { const at = path.join(root, rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, body); }
  return { base, root, at: (rel) => path.join(root, rel), text: (rel) => fs.readFileSync(path.join(root, rel), 'utf8') };
}

// answer: 카드가 뜰 때마다 부른다. 'once' | 'always' | 'deny'를 돌려준다
async function folderTalk(t, files, { answer = () => 'once', asked = '이 폴더 좀 고쳐 줘', open = true, change = () => {}, more = {}, folderWork = {} } = {}) {
  const p = place(t, files);
  const config = structuredClone(DEFAULTS); change(config);
  const getConfig = () => config;
  const vault = createVault({ getOptions: () => ({ own: [], me: '', patterns: [] }) });
  const steps = []; const trash = []; const clock = { at: Date.now() };
  const work = createFolderWork({ getConfig, vault, protectedBy: () => [], now: () => clock.at, undo: { add: (s) => steps.push(s) }, trash: async (f) => { trash.push(f); fs.rmSync(f, { recursive: true }); }, pickDir: async () => p.root, ...folderWork });
  if (open) await work.openAt(p.root);
  const bus = createBus(); const events = []; const cards = [];
  const send = (e) => { events.push(e); if (e.type === 'approval') { cards.push(e); setImmediate(async () => gate.respond(e.id, await answer(e, cards.length))); } };
  const gate = createGate({ bus, send, ...offerOf({ config: { get: getConfig, policy: () => ({}) }, folder: work, apply: () => null }) });
  const registry = createRegistry({ getConfig, integrations: { tools: () => [], get: () => null }, hot: (x) => x.capability === 'folder' && work.active() });
  const ctl = new AbortController();
  const ctx = { getConfig, vault, folder: work, asked, unattended: false, tainted: false, session: 'main', signal: ctl.signal, now: () => new Date(), careful: () => false, ...more };
  const turn = createTurn({ registry, gate, bus, send, ctx });
  let n = 0;
  return { ...p, config, work, registry, ctx, ctl, vault, steps, trash, clock, events, cards, turn, call: (name, args = {}) => turn.call({ id: `c${n += 1}`, name, arguments: JSON.stringify(args) }) };
}
module.exports = { place, folderTalk };
