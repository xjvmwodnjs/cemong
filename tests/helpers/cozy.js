'use strict';
// 되돌리기, 옷장, 놀이, 시차, 습관, 엽서를 진짜 저장소에 이어 붙인 시험용 묶음. 시계만 손으로 돌린다.
const { openStore } = require('../../app/main/store/db');
const { createUndo } = require('../../app/main/care/undo');
const { createCozy } = require('../../app/main/care/cozy');
const { createGrowth } = require('../../app/main/care/growth');
const { createInstant } = require('../../app/main/agent/instant');
const { createBus } = require('../../app/main/bus');
const { DEFAULTS } = require('../../app/main/config');

function makeCozy({ at = new Date(2026, 11, 28, 10, 0), speech = 'banmal', visits = 0, locked = [], pet = null, riskOf } = {}) {
  let clock = new Date(at);
  const now = () => new Date(clock);
  const config = structuredClone(DEFAULTS);
  config.persona.speech = speech;
  config.pet.character = 'cat';
  const bus = createBus(); const said = []; const asked = []; const changed = []; const opened = [];
  const undo = createUndo({ now: () => +clock, riskOf, onChange: (kind) => changed.push(kind) });
  const store = undo.watch(openStore(':memory:', { now }));
  const care = createGrowth({ store, now });
  const set = (y, m, d, h = 10, min = 0) => { clock = new Date(y, m - 1, d, h, min); };
  for (let i = visits; i > 0; i -= 1) { clock = new Date(at); clock.setDate(clock.getDate() - i + 1); care.visit(); }
  clock = new Date(at);
  const cozy = createCozy({ store, undo, care, bus, now, getConfig: () => config, isLocked: (key) => locked.includes(key), applySettings: (p) => {
    for (const [box, values] of Object.entries(p)) Object.assign(config[box], values);
  },
    say: (m) => said.push(m), bubble: { get: () => null }, windows: { pet: () => pet, openPage: (name) => opened.push([name]), openWith: (name, _channel, at) => opened.push([name, at.id, at.word]) }, ask: (t) => asked.push(t), match: (t) => instant.match(t), selection: { warm() {} } });
  const instant = createInstant({ store, registry: { get: () => ({ name: 'todo_add' }) }, gate: {}, bus, getConfig: () => config, focus: {}, care, kits: cozy.kits, now, baseCtx: {} });
  // 말 한마디를 하고 마지막 답을 받는다. AI에게 갈 말이면 null.
  async function tell(text) {
    let last = null;
    const end = undo.begin();
    try { await instant.run({ text, send: (e) => { if (e.type === 'final' || e.type === 'error') last = e; } }); } finally { end(); }
    return last;
  }
  return { store, undo, cozy, care, instant, config, bus, said, asked, changed, opened, now, set, pass: (ms) => { clock = new Date(+clock + ms); }, tell };
}
module.exports = { makeCozy };
