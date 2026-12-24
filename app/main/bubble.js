'use strict';
// 캐릭터 말풍선. 한 번에 하나만 보이고, 답변·승인 안내를 가벼운 말이 덮지 않는다.
const NOTE_MS = 6000; // 알리는 말을 읽을 시간
function createBubble({ bus, push, timers = { setTimeout, clearTimeout }, now = Date.now }) {
  const waiting = [];   // 지금 말이 끝나면 보여줄 알림(집중 끝, 새싹 성장)
  let bubble = null;
  let kind = '';
  let timer = null;
  let note = null; // 꼭 알아야 하는 한마디(개인정보를 뺐다). 읽기 전에 다른 말이 덮으면 그 말 앞에 붙인다.

  // 언제 사라질지는 여기서 정한다.
  function say({ event, text, actions = [], ttlMs = 8000, kind: next = '', note: mine = '' }) {
    timers.clearTimeout(timer);
    kind = next;
    const missed = !mine && note && now() < note.until ? note.text : '';
    if (mine) note = { text: mine, until: now() + NOTE_MS };
    bubble = { text: [missed, text, mine].filter(Boolean).join(' '), actions: actions.slice(0, 2), ttlMs };
    timer = timers.setTimeout(hush, ttlMs + 500);
    if (event) bus.emit(event); else push();
  }
  function hush() {
    timers.clearTimeout(timer);
    note = null;
    kind = '';
    bubble = null;
    if (waiting.length) say(waiting.shift()); else push();
  }
  // stage: 급하지 않은 축하라 지금 말이 끝나기를 기다린다. priority: 사용자가 맡긴 알림이라 승인 안내만 빼고 바로 말한다.
  function notify(msg, stage = false) {
    if (stage || msg.priority) {
      const notice = { ...msg, kind: 'notice' };
      if (msg.priority && kind === 'approval') waiting.unshift(notice);
      else if (stage && bubble) waiting.push(notice);
      else say(notice);
    } else if (!kind) say(msg);
    else if (msg.event) bus.emit(msg.event);
  }
  return { say, hush, notify, get: () => bubble, kind: () => kind, reset() { waiting.length = 0; hush(); }, close: () => timers.clearTimeout(timer) };
}
module.exports = { createBubble };
