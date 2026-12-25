'use strict';
// 먼저 말 걸기. 도움이 되는 순간에만, 정해진 횟수 안에서만 말한다. 방해 금지·조용한 시간에는 말하지 않는다.
const { createLines } = require('../care/lines');
const { urgentTodo } = require('../care/today');
const { askFeeds } = require('./askFeeds');
const { createLimiter, isQuiet, minutes } = require('./limiter');
const { isWorkday } = require('../holidays');
const site = require('../site');
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

function createScheduler({ getConfig, store, connectors, say, jobs = [], isBusy = () => false, isFocused = () => false,
  now = () => new Date(), lines = createLines({ getConfig, now }), limiter = createLimiter({ getConfig, isBusy, isFocused }), features = null, nudge = () => null }) {
  let timer = null;
  let firstTick = null;
  let lastPoll = 0;
  let polling = null;
  let shownError = '';

  // 정해진 시각이 지났고 90분 안이며 오늘 아직 안 했으면 한 번만. 늦게 켠 날 저녁에 아침 인사를 하지 않도록.
  function dueOnce(key, at, d) {
    const late = d.getHours() * 60 + d.getMinutes() - minutes(at);
    if (late < 0 || late > 90 || store.kv.get(key, '') === dayKey(d)) return false;
    store.kv.set(key, dayKey(d));
    return true;
  }

  async function tick() {
    await remind();
    // 기능의 정해진 시각. AI를 기다리는 일이 있어 여기서 끝나기를 기다리지 않는다.
    features?.tick().catch((e) => console.error('[feature]', e.message));
  }
  async function remind() {
    const c = getConfig();
    const d = now();
    await pollMail(c, d);
    if (c.pet.dnd || isBusy()) return;

    // 사용자가 직접 맡긴 알림은 조용한 시간과 횟수 제한에 걸리지 않는다.
    if (c.capabilities.todo) {
      const due = store.todos.dueForReminder(d.toISOString());
      if (due.length) {
        const one = due[0];
        for (const t of due) store.todos.update(t.id, { remindedAt: d.toISOString() });
        say({ event: 'reminder', text: lines.due(one.title, due.length - 1), ttlMs: 60000,
          actions: due.length === 1 ? [{ id: `todo_done:${one.id}`, label: '다 했어' }, { id: `todo_later:${one.id}`, label: '10분 뒤에' }] : [{ id: 'open_chat', label: '볼래' }] });
        return;
      }
    }
    if (!limiter.allow(d)) return;
    const weekday = isWorkday(d, site.words().holidays); // 공휴일에는 아침 인사로 일 이야기를 꺼내지 않는다
    const open = c.capabilities.todo ? store.todos.list({ status: 'open' }) : [];
    if (weekday && dueOnce('said_morning', c.proactive.morning, d)) {
      limiter.spoke(d);
      const title = urgentTodo(open)?.title;
      say({ event: 'morning', text: lines.greeting({ date: d, title, morning: true }), ttlMs: 30000, actions: open.length ? [{ id: 'ask:오늘 할 일을 중요한 순서로 짧게 정리해 줘', label: '볼래' }] : [] });
      return;
    }
    if (weekday && dueOnce('said_evening', c.proactive.evening, d)) {
      limiter.spoke(d);
      say({ event: 'greeting', text: lines.greeting({ date: d }), ttlMs: 30000, actions: open.length ? [{ id: 'ask:남은 할 일을 정리하고 내일 먼저 할 것을 골라줘', label: '정리해 줘' }] : [] });
      return;
    }
    const job = weekday && jobs.find(({ key, at }) => dueOnce(key, at, d));
    if (job) {
      limiter.spoke(d);
      say({ event: 'news', text: job.text, ttlMs: 30000, actions: [] });
      return;
    }
    // 할 말이 없을 때만: 옷장 선물, 되풀이하던 일 권하기(care/cozy.js)
    const extra = nudge(d);
    if (extra) { limiter.spoke(d); say(extra); }
  }

  async function pollMail(c, d) {
    const folders = d - lastPoll >= c.mail.everyMin * 60000;
    if (polling || !c.capabilities.feed || !(folders || connectors.syncDue?.(d))) return;
    if (folders) lastPoll = +d;
    polling = new AbortController();
    try {
      const { added, errors } = await connectors.pollAll({ signal: polling.signal, folders });
      const error = errors[0] || '';
      const quiet = polling.signal.aborted || !limiter.allow(now(), { counted: false });
      if (added.length && !quiet) say({ event: 'news', text: lines.arrived(added), ttlMs: 20000, actions: [askFeeds(added, '새로 들어온 메일에서 내가 할 일만 뽑아줘. 할 일로 넣을 만한 건 넣어줘', '할 일 뽑아줘')] });
      else if (error && error !== shownError && !quiet) say({ event: 'task_failed', text: String(error).slice(0, 100), ttlMs: 15000, actions: [] });
      shownError = error;
    } catch (e) { console.error('[mail]', e.message); } finally { polling = null; }
  }

  return {
    start() { timer = setInterval(() => tick().catch((e) => console.error('[scheduler]', e)), 30000); firstTick = setTimeout(() => tick().catch(() => {}), 4000); },
    stop() { clearInterval(timer); clearTimeout(firstTick); polling?.abort(); },
    tick
  };
}
module.exports = { createScheduler, isQuiet };
