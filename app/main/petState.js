'use strict';
// 사건 -> 캐릭터 상태. 상태는 항상 하나만 있고, 새 사건이 오면 바뀐다.
const EVENT_STATE = {
  app_ready: 'idle', idle: 'idle', greeting: 'greet', listening: 'listen',
  reasoning_started: 'think', approval_waiting: 'ask', tool_started: 'work', search_started: 'search',
  guidance_started: 'guide', action_completed_verified: 'success', task_failed: 'error',
  rest: 'sleep', dnd_on: 'sleep',
  feed_hover: 'hungry', feed_added: 'munch', drag_start: 'held', falling: 'fall', dropped: 'land', shaken: 'dizzy', petted: 'pat', cheer: 'cheer',
  reminder: 'alarm', news: 'mail', morning: 'coffee', gift: 'gift', todo_added: 'nod',
  dressed: 'show', trick_dance: 'dance', trick_heart: 'heart', trick_song: 'hum', breathe: 'breathe', breathed: 'stretch'
};
// 잠깐 보여주고 원래대로 돌아가는 상태(ms)
const TEMPORARY = { greet: 4800, success: 2200, error: 3000, guide: 7200, munch: 3600, pat: 2600, cheer: 3000,
  land: 1700, dizzy: 3400, wake: 3200, alarm: 8000, mail: 5000, coffee: 6000, gift: 4200, nod: 1200,
  show: 2800, dance: 5600, heart: 2600, hum: 4200, breathe: 60000, stretch: 3200 };
// 일하는 중인 상태. 그 사이에 쓰다듬거나 옮겨도 끝나면 다시 이 상태로 돌아온다.
const ACTIVITY = new Set(['think', 'work', 'search', 'ask']);
const RELEASE = { listening_end: ['listen', 'hungry', 'held'], feed_leave: ['listen', 'hungry', 'held'], breathe_end: ['breathe'] };

function createPetState({ bus, onChange, timers = { setTimeout, clearTimeout } }) {
  let state = 'idle';
  let resting = false;
  let focused = false;
  let activity = null;
  let timer = null;
  const base = () => activity || (focused ? 'focus' : resting ? 'sleep' : 'idle');

  function apply(next) {
    timers.clearTimeout(timer);
    timer = null;
    state = next;
    onChange(state);
    if (TEMPORARY[next]) timer = timers.setTimeout(() => apply(base()), TEMPORARY[next]);
  }

  const offs = Object.keys(EVENT_STATE).map((type) => bus.on(type, () => {
    const next = EVENT_STATE[type];
    if (type === 'dnd_on') resting = true;
    if (ACTIVITY.has(next)) activity = next;
    else if (['idle', 'action_completed_verified', 'task_failed'].includes(type)) activity = null;
    if (type === 'idle') {
      if (timer) return; // 완료·실패 표정이 idle 사건에 바로 덮이지 않게 한다
      return apply(base());
    }
    if (type === 'dnd_on' && focused) return;
    if (type === 'todo_added' && (focused || resting)) return; // 집중 시간·방해 금지 중에는 끄덕이지 않는다
    apply(next);
  }));
  offs.push(bus.on('dnd_off', () => { resting = false; apply(focused ? base() : 'wake'); }));
  offs.push(bus.on('focus:changed', (item) => {
    focused = item.active;
    if (['idle', 'sleep', 'focus'].includes(state)) apply(base());
  }));
  for (const [type, from] of Object.entries(RELEASE)) offs.push(bus.on(type, () => { if (from.includes(state)) apply(base()); }));

  return { get: () => state, destroy() { timers.clearTimeout(timer); offs.forEach((off) => off()); } };
}
module.exports = { createPetState, EVENT_STATE, TEMPORARY };
