'use strict';
// 한 PC의 동료 화면. 진짜 우편함에 이어 두고 화면(app/renderer/team/peers*.js)만 작은 DOM에서 돌린다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMiniDom } = require('./minidom');
const { registerPeersIpc } = require('../../app/main/peers/ipc');

const TEAM = path.join(__dirname, '..', '..', 'app', 'renderer', 'team');
const FILES = [...fs.readFileSync(path.join(TEAM, 'index.html'), 'utf8').matchAll(/<script src="((?:\.\.\/shared\/seek|ledger-ui|peers[\w-]*)\.js)"/g)].map((m) => m[1]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, run) => { for (let i = 0; i < 150; i += 1) { const v = run(); if (v) return v; await wait(20); } return assert.fail(what); };

async function screen(pc, { person = true } = {}) {
  const { doc, ui } = createMiniDom();
  Object.assign(ui, { createMascotController: () => ({ setState() {}, destroy() {} }), showToast: (slot, text) => toasts.push(text) });
  const toasts = [];
  for (const [tag, id] of [['div', 'peers'], ['section', 'view-peers'], ['button', 'tab-peers'], ['div', 'toastSlot']]) doc.body.appendChild(ui.el(tag, { id }));
  doc.getElementById('view-peers').hidden = false;
  const on = new Map();
  const opened = [];
  registerPeersIpc((name, fn) => on.set(name, fn), { peers: pc.app, bus: pc.bus, ask: (text) => opened.push(['ask', text]), show: (at) => opened.push(['show', at]) });
  const call = (name) => async (p) => structuredClone(await on.get(`peers:${name}`)(structuredClone(p)));
  const peers = Object.fromEntries([...on.keys()].map((k) => [k.slice(6), call(k.slice(6))]));
  peers.accept = (id, number) => call('accept')({ id, number });
  const settings = { get: async () => ({ ok: true, item: structuredClone(pc.config) }), set: async (p) => { Object.assign(pc.config.team, p.team); pc.app.settingsChanged(); return { ok: true, item: structuredClone(pc.config) }; } };
  const window = { CEmongUI: ui, CEmongZoom: { rect: () => ({ right: 200, bottom: 40, top: 20 }), view: () => ({ width: 1100, height: 760 }) }, cemong: { peers, settings, ledger: {}, on() {}, app: {} }, addEventListener() {}, innerWidth: 1100, innerHeight: 760 };
  const context = vm.createContext({ window, document: doc, CSS: { escape: (x) => x }, setTimeout, clearTimeout, structuredClone, console });
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(TEAM, f), 'utf8'), context, { filename: f });
  const box = doc.getElementById('peers');
  await window.CEmongLedger.peers.show();
  const s = {
    box, toasts, opened, window, doc, text: () => box.textContent,
    rows: () => box.querySelectorAll('.pk-row').map((b) => b.querySelector('b').textContent),
    row: (name) => { const b = box.querySelectorAll('.pk-row').find((x) => x.querySelector('b').textContent.includes(name)); assert.ok(b, `"${name}" 줄이 없음: ${box.textContent}`); b.click(); },
    tab: (name) => box.querySelectorAll('.pk-tab').find((b) => b.textContent.startsWith(name)).click(),
    find: (word) => { const i = box.querySelector('.pk-find'); i.value = word; i.dispatch('input'); return i; },
    type: (text) => { const i = box.querySelector('.pk-input'); i.value = text; i.dispatch('input'); return i; },
    msgs: () => box.querySelectorAll('.pk-msg').map((m) => [m.classList.contains('is-mine') ? '나' : '상대', m.querySelector('.pk-bubble').textContent]),
    press: (label) => { const b = [...doc.body.querySelectorAll('button')].reverse().find((x) => x.textContent.startsWith(label)); assert.ok(b, `"${label}" 단추가 없음`); b.click(); },
    refresh: async () => { await window.CEmongPeers.reload(); }
  };
  if (person) s.tab('동료');
  return s;
}
module.exports = { screen, wait, until };
