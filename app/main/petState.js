'use strict';
// 사건 -> 캐릭터 상태. 상태는 항상 하나만 있고, 새 사건이 오면 바뀐다.
const EVENT_STATE = {
  app_ready: 'idle', idle: 'idle', greeting: 'greet', listening: 'listen',
  reasoning_started: 'think', approval_waiting: 'think', tool_started: 'work',
  guidance_started: 'guide', action_completed_verified: 'success', task_failed: 'error',
  rest: 'sleep', dnd_on: 'sleep'
};
// 잠깐 보여주고 원래대로 돌아가는 상태(ms)
const TEMPORARY = { greet: 4800, success: 2200, error: 3000, guide: 7200 };

function createPetState({ bus, onChange, timers = { setTimeout, clearTimeout } }) {
  let state = 'idle';
  let resting = false; // 방해 금지 중이면 쉬는 상태로 돌아간다
  let timer = null;
  const base = () => (resting ? 'sleep' : 'idle');

  function apply(next) {
    timers.clearTimeout(timer);
    timer = null;
    state = next;
    onChange(state);
    if (TEMPORARY[next]) timer = timers.setTimeout(() => apply(base()), TEMPORARY[next]);
  }

  const offs = Object.keys(EVENT_STATE).map((type) => bus.on(type, () => {
    if (type === 'dnd_on') resting = true;
    if (type === 'idle') {
      // 완료·실패 표정이 idle 사건에 바로 덮이지 않게 한다.
      if (TEMPORARY[state] && timer) return;
      return apply(base());
    }
    apply(EVENT_STATE[type]);
  }));
  offs.push(bus.on('dnd_off', () => { resting = false; apply('greet'); }));

  return { get: () => state, destroy() { timers.clearTimeout(timer); offs.forEach((off) => off()); } };
}
module.exports = { createPetState, EVENT_STATE, TEMPORARY };
