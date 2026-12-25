'use strict';
// 고른 글 바로 쓰기. 복사하지 않아도, 다른 창에서 마우스로 끌어 둔 글을 가져온다.
// 사람이 단추를 누르거나 "고른 글 영어로 바꿔 줘"라고 말한 그때만, 바로 뒤의 창 하나에서, 골라 둔 글만 읽는다.
const { refuseWindow } = require('./guard');
const { names } = require('./direct');
const MAX = 20000;
const USED = 'picked.used'; // 한 번이라도 써 본 사람에게만 도우미를 미리 켠다
const NOT = /^(?:절대\s*)?(?:읽|보|가져오|가져가|건드리|쓰|보내|저장하|기억하)지\s*(?:마|말|않)|^(?:기능|단추|버튼)|^왜\s*(?:안|못)\s*(?:읽|가져|보)|^어떻게\s*(?:써|쓰|가져)/; // 읽지 말라는 말, 기능을 묻는 말
const ASK = /^(?:내가\s*|지금\s*)?(?:고른|골라\s*둔|선택한|드래그한|블록\s*(?:잡은|씌운))\s*(?:글|문장|문단|내용|부분|거|것|말)(?:을|를|은|는|에서|에|으로|로|의)?\s*(\S[\s\S]{0,300})$/;

// locked(): 회사 정책이 창 읽기를 잠갔는가
function createSelection({ adapter, getConfig, store, locked = () => false }) {
  const allow = (w) => (refuseWindow({ ...w, site: '' }, { apps: getConfig().computer.apps }) ? '명령창, 시스템 설정, 비밀번호 관리 프로그램에서는 글을 읽지 않아.' : '');
  const wants = (text) => { const m = locked() ? null : String(text).trim().match(ASK); return Boolean(m) && !NOT.test(m[1]); };
  async function read(signal) {
    if (locked()) return { ok: false, code: 'locked', error: '회사 설정이 다른 창의 글 읽기를 잠가 뒀어.' };
    let r;
    try { r = await adapter.readSelection({ allow, signal }); } catch { r = { ok: false, code: 'unavailable' }; }
    if (!r.ok) return { ok: false, code: r.code, error: r.error || '고른 글을 못 찾았어. 다른 창에서 글을 마우스로 끌어 고른 다음 다시 눌러 줘.' };
    if (store.kv.get(USED, false) !== true) store.kv.set(USED, true);
    const text = r.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffc]/g, '').trim();
    if (!text) return { ok: false, code: 'none', error: '고른 글이 비어 있어.' };
    return { ok: true, text: text.slice(0, MAX), truncated: text.length > MAX, app: names(r.app)[0] || r.app };
  }
  return { read, wants, warm() { if (!locked() && store.kv.get(USED, false) === true) adapter.warm(); } };
}
module.exports = { createSelection, ASK };
