'use strict';
// 먼저 말 걸기. 도움이 되는 순간에만, 정해진 횟수 안에서만 말한다. 방해 금지·조용한 시간에는 말하지 않는다.
const { createLines } = require('../care/lines');
const { urgentTodo } = require('../care/today');
const { askFeeds } = require('./askFeeds');
const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

// 밤을 넘기는 구간(19:00~08:00)도 처리한다.
function isQuiet(now, start, end) {
  const t = now.getHours() * 60 + now.getMinutes();
  const a = minutes(start);
  const b = minutes(end);
  if (a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

function createScheduler({ getConfig, store, connectors, say, jobs = [], isBusy = () => false, isFocused = () => false,
  now = () => new Date(), lines = createLines({ getConfig, now }) }) {
  let timer = null;
  let firstTick = null;
  let spoken = []; // 최근 한 시간에 말한 시각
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
        say({ event: 'greeting', text: due.length === 1 ? `이거 할 시간이야! "${one.title}"` : `"${one.title}" 말고도 ${due.length - 1}개, 할 시간이야!`, ttlMs: 60000,
          actions: due.length === 1 ? [{ id: `todo_done:${one.id}`, label: '다 했어' }, { id: `todo_later:${one.id}`, label: '10분 뒤에' }] : [{ id: 'open_chat', label: '볼래' }] });
        return;
      }
    }
    if (isFocused() || !c.proactive.enabled || isQuiet(d, c.proactive.quietStart, c.proactive.quietEnd)) return;
    spoken = spoken.filter((t) => d - t < 3600000);
    if (spoken.length >= c.proactive.maxPerHour) return;
    const weekday = d.getDay() >= 1 && d.getDay() <= 5;
    const open = c.capabilities.todo ? store.todos.list({ status: 'open' }) : [];
    if (weekday && dueOnce('said_morning', c.proactive.morning, d)) {
      spoken.push(d);
      const title = urgentTodo(open)?.title;
      say({ event: 'greeting', text: lines.greeting({ date: d, title, morning: true }), ttlMs: 30000, actions: open.length ? [{ id: 'ask:오늘 할 일을 중요한 순서로 짧게 정리해 줘', label: '볼래' }] : [] });
    } else if (weekday && dueOnce('said_evening', c.proactive.evening, d)) {
      spoken.push(d);
      say({ event: 'greeting', text: lines.greeting({ date: d }), ttlMs: 30000, actions: open.length ? [{ id: 'ask:남은 할 일을 정리하고 내일 먼저 할 것을 골라줘', label: '정리해 줘' }] : [] });
    } else if (weekday) {
      const job = jobs.find(({ key, at }) => dueOnce(key, at, d));
      if (job) {
        spoken.push(d);
        say({ event: 'greeting', text: job.text, ttlMs: 30000, actions: [] });
      }
    }
  }

  async function pollMail(c, d) {
    if (polling || !c.capabilities.feed || d - lastPoll < c.mail.everyMin * 60000) return;
    lastPoll = +d;
    polling = new AbortController();
    try {
      const { added, errors } = await connectors.pollAll({ signal: polling.signal });
      const error = errors[0] || '';
      const current = getConfig();
      const quiet = polling.signal.aborted || current.pet.dnd || !current.proactive.enabled || isBusy() || isFocused() ||
        isQuiet(now(), current.proactive.quietStart, current.proactive.quietEnd);
      if (added.length && !quiet) say({ event: 'feed_added', text: `${lines.feed()} ${String(added[0].title).slice(0, 40)}`, ttlMs: 20000, actions: [askFeeds(added, '새로 들어온 메일에서 내가 할 일만 뽑아줘. 할 일로 넣을 만한 건 넣어줘', '할 일 뽑아줘')] });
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
