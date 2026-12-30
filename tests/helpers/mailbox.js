'use strict';
// 손으로 멈추고 이을 수 있는 가짜 저장 서버 우편함과, 그것을 함께 쓰는 두 PC.
const assert = require('node:assert/strict');
const { makeOffice } = require('./peers');

const until = async (seen) => { for (let n = 0; n < 400; n += 1) { if (seen()) return; await new Promise((r) => { setTimeout(r, 5); }); } assert.fail('기다리던 일이 일어나지 않았다'); };
// 서버 우편함 흉내. hold(일)은 그 일을 붙들어 두고, 놓아주는 함수를 돌려준다
function mailbox() {
  const [cards, shelves, letters] = [new Map(), new Map(), new Map()];
  const held = new Map();
  const box = { key: 'box', cards, shelves, letters, down: false, most: Infinity, seen: [], hold(what) { let free; const wait = new Promise((r) => { free = r; }); held.set(what, wait); return () => { held.delete(what); free(); }; } };
  const fail = (status) => { throw Object.assign(new Error('서버가 받지 않음'), { status }); };
  const swap = (map, id, text) => { if (text) map.set(id, text); else map.delete(id); return { ok: true }; };
  const run = {
    cards: () => ({ items: [...cards].map(([id, text]) => ({ id, text })) }), card: ({ id, text }) => swap(cards, id, text), shelf: ({ id, text }) => swap(shelves, id, text), open: ({ id }) => ({ text: shelves.get(id) || '' }),
    put({ id, name, text }) { if (!cards.has(id)) fail(409); const mine = letters.get(id) || new Map(); if (mine.size >= box.most) fail(423); mine.set(name, text); letters.set(id, mine); return { ok: true }; },
    names: ({ id }) => ({ items: [...(letters.get(id) || new Map()).keys()] }), read: ({ id, name }) => ({ text: letters.get(id)?.get(name) || '' }), drop: ({ id, name }) => { letters.get(id)?.delete(name); return { ok: true }; }
  };
  box.info = () => ({ key: box.key, label: '저장 서버', ready: true });
  box.call = async (tool, args) => { assert.equal(tool, 'mail'); if (box.down) throw new Error('서버에 연결하지 못했어.'); box.seen.push(args.do); if (held.has(args.do)) await held.get(args.do); return run[args.do](args); };
  return box;
}
async function two(t) {
  const [office, box] = [makeOffice(t), mailbox()];
  const pc = (id, alias, more) => { const p = office.pc(id, { alias, teamDir: '', integrations: { ledger: box }, ...more }); p.config.ledger.store = 'api'; p.app.settingsChanged(); return p; };
  const [a, b] = [pc('ua00000001', '설계 담당'), pc('ub00000002', '공정 담당')];
  await b.tick(); await a.tick({ people: 0 }); await b.tick({ people: 0 });
  return { office, box, pc, a, b };
}
module.exports = { until, mailbox, two };
