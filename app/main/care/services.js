'use strict';

const { createFocus } = require('./focus');
const { createGrowth } = require('./growth');
const { createLines } = require('./lines');
const { createToday } = require('./today');
const { isStop } = require('../../renderer/shared/stop-word');
const { createVault } = require('../privacy/vault');
const { isPrivate, isPrivateDoc } = require('../privacy/intake');
const PRIVATE_PASTE = '업무가 아닌 사적인 자료(급여·인사·건강·가족 일) 같아서 읽지 않았어. AI에게 보내지도, 저장하지도 않았어.';

function createCareServices({ store, bus, getConfig, notify, onFocusDone = () => {}, now = () => new Date(), random = Math.random }) {
  const lines = createLines({ getConfig, now, random });
  const focus = createFocus({
    store, now,
    onChange: (item) => bus.emit('focus:changed', item),
    onComplete(item) {
      notify({ event: 'cheer', text: lines.focus(item.minutes), priority: true, actions: [{ id: 'breathe', label: '1분 같이 쉬자' }] });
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

function createChatService({ instant, direct, openCode, useOpenCode, isMock, policyBroken, policyError, smoke, vault = createVault(), onTalk = () => {}, aside = null, learned = null, undo = null, selection = null, invite = null, web = null, papers = null }) {
  let running = null;   // 지금 하는 대화의 표시. 끝난 대화가 다음 대화의 표시를 지우지 않게 서로 다른 값을 쓴다
  let background = null; // 사용자가 맡긴 예약처럼 보이지 않게 도는 대화
  let preparing = null;
  let quick = null;     // AI 없이 화면에서 바로 하는 일을 멈추는 손잡이
  // 기능 버튼이 대신 적은 말에는 메일 제목처럼 남이 쓴 글이 섞일 수 있다. 직접 친 말과 구분해, 뒤이은 저장은 한 번 확인받는다.
  const written = new Set();
  function fromButton(text) { written.add(String(text).trim()); if (written.size > 20) written.delete(written.values().next().value); }
  async function prepare() {
    if (smoke || policyBroken() || isMock() || !useOpenCode()) return;
    if (!preparing) preparing = Promise.resolve().then(() => openCode.prepare()).catch(() => {}).finally(() => { preparing = null; });
    await preparing;
  }
  function busy() { return Boolean(running) || direct.busy() || openCode.busy(); }
  function stop() {
    const stopped = Boolean(running);
    if (running) running.stopped = true;
    quick?.abort(new Error('stopped'));
    const directStopped = direct.stop();
    return openCode.stop() || directStopped || stopped;
  }
  function launch(given) {
    // 친 말 속의 개인정보는 여기서 번호표로 바꾼다. 뒤로는 저장도 AI도 번호표만 본다. 화면에 보일 때만 되돌린다(main.js의 chatEvent).
    const raw = String(given.text || '').trim();
    const typed = invite && !given.unattended && !written.has(raw) ? invite.take(raw) : raw; // 초대 코드와 들어오는 키는 여기서 뺀다. 뒤로는 아무도 보지 못한다
    const params = { ...given, text: vault.hide(typed), ...(written.has(typed) ? { outside: true } : {}) };
    if (policyBroken()) return { ok: false, error: policyError };
    if (isPrivateDoc(typed) || (params.clip && isPrivate({ text: params.clip }))) return { ok: false, private: true, error: PRIVATE_PASTE }; // 짧은 물음("급여 명세서 어디서 봐?")은 막지 않는다
    const yielding = background && !params.unattended ? background : null; // 사람이 먼저다
    if (busy() && isStop(typed)) { stop(); return { ok: true, stopped: true }; }
    if (busy() && !yielding) return { ok: false, busy: true, error: '아직 앞의 일을 하고 있어. 끝나면 바로 볼게!' };
    if (yielding) { background = null; stop(); }
    if (params.outside) written.delete(typed);
    const me = running = {};
    if (!params.unattended) {
      onTalk(given.typed && !params.outside ? params.text : ''); learned?.heard(params.outside ? '' : typed);
      // 화면에서 여러 단계를 했으면 답 아래에 "이 순서 외워 두기"를 붙인다.
      if (learned || undo) params.send = (e) => { undo?.saw(e); const keep = e.type === 'final' && !e.keep && !e.ask && learned?.fresh(); return given.send?.(keep ? { ...e, keep } : e); };
    }
    const settle = params.unattended ? null : undo?.begin(); // 이 말로 바뀐 것을 한 묶음으로 되돌릴 수 있게 한다
    const stopped = () => { params.send?.({ type: 'stopped' }); return { ok: true, stopped: true }; };
    const done = (async () => {
      if (yielding) await yielding;
      if (me.stopped) return stopped();
      if (aside) await aside.stop(); // 모델 맞추기를 하던 중이면 비켜 준다
      if (me.stopped) return stopped();
      // "고른 글 영어로 바꿔 줘": 다른 창에서 끌어 둔 글을 그때 가져와, 복사한 글을 붙인 것과 똑같이 다룬다.
      if (selection && !params.clip && !params.unattended && !params.outside && selection.wants(typed)) {
        quick = new AbortController(); let got; try { got = await selection.read(quick.signal); } finally { quick = null; }
        if (me.stopped) return stopped();
        const no = !got.ok ? got.error : isPrivateDoc(got.text) || isPrivate({ text: got.text }) ? PRIVATE_PASTE : '';
        if (no) { params.send?.({ type: 'error', message: no, private: true }); return { ok: false, error: no }; }
        params.clip = got.text;
      }
      const { feedIds, clip } = params;
      const plan = !clip && !params.unattended && !params.screen ? instant.match(params.text, feedIds) : null;
      // 남이 쓴 글이 섞였을 수 있는 말로는 화면이나 설정을 바로 바꾸지 않는다.
      const isInstant = plan && !(params.outside && /^(?:screen|learned|tune|mem|login)/.test(plan.kind));
      let result = null;
      if (isInstant) {
        quick = new AbortController();
        try { result = await instant.run({ text: params.text, session: params.session, send: params.send, feedIds, signal: quick.signal, restore: vault.restore }); } finally { quick = null; }
      }
      if (result) return result;
      if (me.stopped) return stopped();
      const out = await (useOpenCode() && !isMock() ? openCode : direct).run(params);
      if (!params.outside) web?.settled({ said: typed, ok: out?.ok === true && !out.stopped }); // 웹에서 한 일이면 그 길을 기억한다
      return out;
    })().catch(() => {
      if (me.stopped) return stopped();
      const error = '앗, 대화가 잠깐 엉켰어. 다시 말해줄래?';
      params.send?.({ type: 'error', message: error });
      return { ok: false, error };
    }).finally(() => { settle?.(); papers?.settle(given.session || 'main'); if (running === me) running = null; if (background === done) background = null; });
    if (params.unattended) background = done;
    return { ok: true, done };
  }
  // 예약한 일만 멈춘다. 그사이 사람이 말을 걸어 자리가 바뀌었으면 건드리지 않는다.
  function stopBackground(entry) { return background === entry.done && stop(); }
  return {
    prepare, busy, launch, fromButton, stopBackground,
    run(params) { const entry = launch(params); return entry.done || Promise.resolve(entry); },
    stop,
    forget: (session) => { papers?.leave(session); return openCode.forget(session); },
    forgetAll: () => openCode.forgetAll()
  };
}

module.exports = { createCareServices, createChatService };
