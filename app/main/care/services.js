'use strict';

const { createFocus } = require('./focus');
const { createGrowth } = require('./growth');
const { createLines } = require('./lines');
const { createToday } = require('./today');

function createCareServices({ store, bus, getConfig, notify, onFocusDone = () => {}, now = () => new Date(), random = Math.random }) {
  const lines = createLines({ getConfig, now, random });
  const focus = createFocus({
    store, now,
    onChange: (item) => bus.emit('focus:changed', item),
    onComplete(item) {
      notify({ event: 'cheer', text: lines.focus(item.minutes), priority: true });
      care.award('focus');
      onFocusDone(item);
    }
  });
  const care = createGrowth({
    store, now,
    onChange(item, advanced) {
      bus.emit('care:changed', item);
      if (advanced && getConfig().care.enabled) notify({ event: 'gift', text: lines.stage(item.stageLabel) }, true);
    }
  });
  function pat() {
    const item = care.award('pat');
    if (getConfig().pet.reactions && random() < 1 / 3) notify({ event: 'petted', text: lines.pat() });
    else bus.emit('petted');
    return item;
  }
  function reset() {
    focus.destroy();
    bus.emit('focus:changed', focus.get());
    bus.emit('care:changed', care.get());
  }
  return { lines, care, focus, pat, reset, today: createToday({ store, getConfig, focus, care, lines, now }) };
}

function createChatService({ instant, direct, openCode, useOpenCode, isMock, policyBroken, policyError, smoke, onTalk = () => {} }) {
  let running = null;   // 지금 하는 대화의 표시. 끝난 대화가 다음 대화의 표시를 지우지 않게 서로 다른 값을 쓴다
  let background = null; // 사용자가 맡긴 예약처럼 보이지 않게 도는 대화
  let preparing = null;
  async function prepare() {
    if (smoke || policyBroken() || isMock() || !useOpenCode()) return;
    if (!preparing) preparing = Promise.resolve().then(() => openCode.prepare()).catch(() => {}).finally(() => { preparing = null; });
    await preparing;
  }
  function busy() { return Boolean(running) || direct.busy() || openCode.busy(); }
  function stop() { const stopped = direct.stop(); return openCode.stop() || stopped; }
  function launch(params) {
    if (policyBroken()) return { ok: false, error: policyError };
    const yielding = background && !params.unattended ? background : null; // 사람이 먼저다
    if (busy() && !yielding) return { ok: false, busy: true, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' };
    if (yielding) { background = null; stop(); }
    const me = running = {};
    if (!params.unattended) onTalk();
    const done = (async () => {
      if (yielding) await yielding;
      const { feedIds, clip } = params;
      const isInstant = !clip && !params.unattended && instant.match(params.text, feedIds);
      const result = isInstant
        ? await instant.run({ text: params.text, session: params.session, send: params.send, feedIds })
        : await (useOpenCode() && !isMock() ? openCode : direct).run(params);
      return result;
    })().catch(() => {
      const error = '앗, 대화가 잠깐 엉켰어. 다시 말해줄래?';
      params.send?.({ type: 'error', message: error });
      return { ok: false, error };
    }).finally(() => { if (running === me) running = null; if (background === done) background = null; });
    if (params.unattended) background = done;
    return { ok: true, done };
  }
  return {
    prepare, busy, launch,
    run(params) { const entry = launch(params); return entry.done || Promise.resolve(entry); },
    stop,
    forget: (session) => openCode.forget(session),
    forgetAll: () => openCode.forgetAll()
  };
}

module.exports = { createCareServices, createChatService };
