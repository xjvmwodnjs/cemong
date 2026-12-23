'use strict';

const { createFocus } = require('./focus');
const { createGrowth } = require('./growth');
const { createLines } = require('./lines');
const { createToday } = require('./today');

function createCareServices({ store, bus, getConfig, notify, now = () => new Date(), random = Math.random }) {
  const lines = createLines({ getConfig, now, random });
  const focus = createFocus({
    store, now,
    onChange: (item) => bus.emit('focus:changed', item),
    onComplete(item) {
      notify({ event: 'cheer', text: lines.focus(item.minutes), priority: true });
      care.award('focus');
    }
  });
  const care = createGrowth({
    store, now,
    onChange(item, advanced) {
      bus.emit('care:changed', item);
      if (advanced && getConfig().care.enabled) notify({ event: 'cheer', text: lines.stage(item.stageLabel) }, true);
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
    bus.emit('care:changed', care.peek());
  }
  return { lines, care, focus, pat, reset, today: createToday({ store, getConfig, focus, care, lines, now }) };
}

function createChatService({ instant, direct, openCode, useOpenCode, isMock, policyBroken, policyError, smoke }) {
  let running = false;
  let preparing = null;
  async function prepare() {
    if (smoke || policyBroken() || isMock() || !useOpenCode()) return;
    if (!preparing) preparing = Promise.resolve().then(() => openCode.prepare()).catch(() => {}).finally(() => { preparing = null; });
    await preparing;
  }
  function busy() { return running || direct.busy() || openCode.busy(); }
  function launch(params) {
    if (policyBroken()) return { ok: false, error: policyError };
    if (busy()) return { ok: false, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' };
    running = true;
    const done = (async () => {
      const isInstant = instant.match(params.text);
      const result = isInstant
        ? await instant.run({ text: params.text, session: params.session, send: params.send })
        : await (useOpenCode() && !isMock() ? openCode : direct).run(params);
      if (isInstant && result?.ok === false) params.send?.({ type: 'error', message: result.error || '지금은 바로 답하지 못했어.' });
      return result;
    })().catch(() => {
      const error = '앗, 대화가 잠깐 엉켰어. 다시 말해줄래?';
      params.send?.({ type: 'error', message: error });
      return { ok: false, error };
    }).finally(() => { running = false; });
    return { ok: true, done };
  }
  return {
    prepare, busy, launch,
    run(params) { const entry = launch(params); return entry.done || Promise.resolve(entry); },
    stop() { const stopped = direct.stop(); return openCode.stop() || stopped; },
    forget: (session) => openCode.forget(session)
  };
}

module.exports = { createCareServices, createChatService };
