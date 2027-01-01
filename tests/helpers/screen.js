'use strict';
// 가짜 창과 가짜 도우미. 진짜 화면을 건드리지 않고 화면 대신 하기를 시험한다.
const { createScreenTasks } = require('../../app/main/computer/task');
const { createGate } = require('../../app/main/agent/gate');
const { createTurn } = require('../../app/main/agent/turn');
const { loadTools } = require('../../app/main/agent/registry');

const button = (name, more = {}) => ({ type: 'Button', name, code: '', help: '', enabled: true, password: false, value: null, state: null, rect: [10, 10, 60, 30], ...more });
const field = (name, value = '', more = {}) => button(name, { type: 'Edit', value, writable: true, ...more });

// 화면 하나를 흉내 낸다. on[이름]은 눌렀을 때 화면을 바꾸는 함수.
function fakeScreen({ title = '요청 등록', app = 'sample', site = null, items, text = ['아직 없음'], on = {}, windows, quiet = true, picture, point, enter }) {
  const model = { title, app, site, items, text, on, windows: [], calls: [], alive: true, closed: 0, focused: null, quiet, hang: null, picture, point, enter };
  let next = 0;
  const id = (i) => (i.id ??= (next += 1));
  const get = (n) => model.items.find((i) => id(i) === n);
  const act = (i) => { model.on[i.name]?.(model); };
  const capture = (m) => (typeof model.picture === 'function' ? model.picture(m) : model.picture) ?? { code: 'no_ocr' };
  const mark = (shot) => shot.fingerprint ?? JSON.stringify(shot.lines);
  const answer = {
    list: () => ({ code: 'ok', windows: windows ?? [{ handle: 7, title: model.title, app: model.app, floating: false }] }),
    bind: (m) => { model.bound = m; return { code: 'ok' }; },
    look: () => ({ title: model.title, site: model.site, windows: [...model.windows], items: model.items.map((i) => ({ ...i, id: id(i) })), text: [...model.text], more: false, rect: [0, 0, 100, 100] }),
    item: (m) => { const i = get(m.id); return i ? { code: 'ok', item: { ...i }, around: i.around ?? '' } : { code: 'missing' }; },
    focused: () => ({ code: 'ok', item: model.focused, around: model.focused?.around ?? '' }),
    ocr: (m) => {
      const code = m.forPoint ? model.enter?.() : null;
      if (code && code !== 'ok') return { code };
      const shot = capture(m);
      return { ...shot, fingerprint: mark(shot) };
    },
    fingerprint: (m) => { const shot = capture(m); return { code: shot.code, fingerprint: mark(shot) }; },
    point: (m) => model.point?.(m, model) ?? { code: 'ok' },
    act(m) {
      const i = get(m.id); if (!i) return { code: 'missing' }; if (!i.enabled) return { code: 'disabled' }; if (i.mouseOnly) return { code: 'mouse' };
      if (m.how === 'on' || m.how === 'off') i.state = m.how; else act(i);
      return { code: 'ok' };
    },
    text: (m) => ({ code: 'ok', text: get(m.id).password ? null : get(m.id).value }),
    set: (m) => { if (!model.quiet) return { code: 'mouse' }; get(m.id).value = get(m.id).mask?.(m.text) ?? m.text; return { code: 'ok' }; },
    choose: (m) => { const i = get(m.id); if (!i.options.includes(m.text)) return { code: 'none', options: i.options }; i.value = m.text; return { code: 'ok', options: i.options }; },
    scroll: () => ({ code: 'end' }),
    mouse: (m) => { const i = model.items.find((x) => x.rect[0] < m.x && x.rect[2] > m.x && x.rect[1] < m.y && x.rect[3] > m.y); if (i) act(i); return { code: 'ok' }; },
    type: (m) => { const i = get(m.id); i.value = m.clear ? m.text : i.value + m.text; return { code: 'ok' }; },
    ready: () => ({ code: 'ok' }),
    show: () => ({ code: 'ok' }),
    keys: () => ({ code: 'ok' })
  };
  model.helper = () => {
    let open = true; let fail = null;
    return {
      alive: () => open,
      close() { if (open) model.closed += 1; open = false; fail?.(new Error('도우미가 멈췄어')); },
      ask(m) {
        model.calls.push(m);
        if (!open) return Promise.reject(new Error('도우미가 멈췄어'));
        if (model.hang === m.op) return new Promise((_r, reject) => { fail = reject; });
        if (!model.alive && !['list', 'bind'].includes(m.op)) return Promise.resolve({ code: 'gone' });
        return Promise.resolve(answer[m.op](m));
      }
    };
  };
  return model;
}
function make(model, { computer = {}, ...more } = {}) {
  const shown = []; let clock = 0; let escape = null;
  const getConfig = () => ({ capabilities: { computer: true }, computer: { mode: 'drive', adapter: 'windows', urlHosts: [], apps: [], tasks: true, ...computer, ...model.settings } });
  const tasks = createScreenTasks({
    getConfig,
    createHelper: model.helper, now: () => clock, pause: async (ms) => { clock += ms; await null; },
    overlay: { show: async (o) => { shown.push(o.text); return { ok: more.point !== false }; }, hide() {} }, border: { show: async (o) => { shown.push('테두리', o.text); }, hide: () => shown.push('테두리 지움') },
    onEscape: (fn) => { if (more.noEscape) return null; escape = fn; return () => { escape = null; }; }, ...more
  });
  return { tasks, shown, getConfig, tick: (ms) => { clock += ms; }, escape: () => escape?.(), holding: () => Boolean(escape) };
}
async function taken(model, options) {
  const all = make(model, options);
  await all.tasks.begin(await all.tasks.prepare());
  return all;
}

function talk(model, options = {}) {
  const all = make(model, options);
  const cards = []; const tools = loadTools(); const controller = new AbortController();
  const gate = createGate({ ...options.gate, bus: { emit() {} }, send: (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(() => gate.respond(e.id, options.answer ?? 'once')); } } });
  const ctx = { session: 'main', signal: controller.signal, asked: options.asked ?? '이 창에 적어 줘', computer: { tasks: all.tasks }, getConfig: all.getConfig, unattended: options.unattended === true, tainted: options.tainted === true, screen: options.screen ?? null };
  const turn = createTurn({ registry: { get: (n) => tools.get(n) }, gate, bus: { emit() {} }, send() {}, ctx });
  return { ...all, cards, ctx, controller, call: (name, args) => turn.call({ id: name, name, arguments: JSON.stringify(args) }) };
}

module.exports = { button, field, fakeScreen, make, taken, talk };
