'use strict';

const KEY = 'care.focus';
const EMPTY = { active: false, minutes: 0, label: '', startedAt: null, endsAt: null };

function createFocus({ store, now = () => new Date(), timers = { setTimeout, clearTimeout }, onChange = () => {}, onComplete = () => {} }) {
  let timer;
  const get = () => store.kv.get(KEY, null) || { ...EMPTY };
  function clear() {
    timers.clearTimeout(timer);
    timer = null;
  }
  function stop() {
    clear();
    const item = get();
    if (!item.active) return item;
    const next = { ...EMPTY };
    store.kv.set(KEY, next);
    onChange(next);
    return next;
  }
  function resume() {
    clear();
    const item = get();
    if (!item.active) return item;
    const delay = Date.parse(item.endsAt) - Number(now());
    if (delay > 0) timer = timers.setTimeout(resume, Math.min(delay, 180 * 60000));
    else {
      // 다시 깨거나 타이머가 겹쳐도 알림은 한 번만 보낸다.
      const next = stop();
      onComplete(item);
      return next;
    }
    return item;
  }
  function start({ minutes, label = '' } = {}) {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180 || typeof label !== 'string' || label.length > 120) {
      return { ok: false, error: '집중 시간은 1~180분, 이름은 120자까지 적어줘.' };
    }
    resume();
    const started = Number(now());
    const item = { active: true, minutes, label: label.trim(), startedAt: new Date(started).toISOString(), endsAt: new Date(started + minutes * 60000).toISOString() };
    store.kv.set(KEY, item);
    resume();
    onChange(item);
    return { ok: true, item };
  }
  return { start, stop, get: resume, active: () => get().active, resume, destroy: clear };
}

module.exports = { createFocus };
