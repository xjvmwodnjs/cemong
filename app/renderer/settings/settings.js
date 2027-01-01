/* CE몽 설정 화면 메인: 첫 실행 분기, 즉시 저장, 정책 반영, 목록과 자리 오가기 */
(function () {
  'use strict';

  const ui = window.CEmongUI;
  const f = window.CEmongSettingsFields;
  const wizard = window.CEmongSettingsWizard;
  const sections = window.CEmongSettingsSections;
  const api = window.cemong;

  const wizardView = document.getElementById('wizardView');
  const fullView = document.getElementById('fullView');
  const settingsPetCanvas = document.getElementById('settingsPet');
  const appVersionText = document.getElementById('appVersionText');
  const saveStateBadge = document.getElementById('saveStateBadge');
  const saved = window.CEmongSettingsSaved.createSaved({ badge: saveStateBadge, button: document.getElementById('btnUndoSave'), restore: putBack });
  const btnBackToChat = document.getElementById('btnBackToChat');
  const btnHome = document.getElementById('btnSettingsHome');
  const headerTitle = document.getElementById('settingsTitle');
  const sectionContent = document.getElementById('sectionContent');
  const toastSlot = document.getElementById('toastSlot');

  let state = {
    settings: {},
    policy: { defaults: {}, locked: {} },
    hasApiKey: false,
    place: 'home' // 지금 보고 있는 자리(shared/places.js의 id). home은 목록
  };
  let fitListeners = []; // 모델 맞추기가 끝났을 때 지금 화면의 카드에 알린다
  let changeListeners = []; // 설정이 바뀌었을 때 첫 화면의 상태 글에 알린다
  let homeScroll = 0;
  let headerMascot = null;
  let wizardCtrl = null;
  let settingsSaveResult = null;
  let booted = null; // 처음 읽기가 끝나는 때

  // 응답 래퍼({ok, item})와 순수 객체 모두에서 안전하게 본문을 꺼낸다.
  function unwrap(res) {
    if (!res || typeof res !== 'object') return {};
    if (res.item && typeof res.item === 'object') return res.item;
    if (res.settings && typeof res.settings === 'object') return res.settings;
    if (res.policy && typeof res.policy === 'object') return res.policy;
    return res;
  }

  // 방금 바꾼 것을 처음 값으로. 화면도 다시 그려야 스위치와 칸이 돌아간 값으로 보인다.
  async function putBack(patch) {
    if (await savePatch(patch, true)) { saved.forget(); saved.show('done', '되돌렸어'); setTimeout(saved.hide, 2400); }
  }

  function showSaveResult(result, notify = true, changed = false) {
    settingsSaveResult = result;
    if (result?.ok === false) {
      const message = `이번에만 바뀌었어. 껐다 켜면 돌아와. ${result.reason}`;
      saved.show('error', '이번에만 적용됨');
      saveStateBadge.title = message;
      if (notify) ui.showToast(toastSlot, message, 'error');
    } else {
      saveStateBadge.title = '';
      if (changed) saved.show('saved', '바꿨어'); else saved.hide();
    }
  }

  // 단축키가 실제로 등록됐는지는 설정값이 아니라 응답의 shortcut 칸으로 온다. 실패 안내가 뜨도록 합친다.
  function withShortcutStatus(settings, res) {
    if (!settings || !res || !res.shortcut) return settings;
    return { ...settings, shortcut: { ...settings.shortcut, registered: res.shortcut.registered } };
  }

  // 변경된 설정 조각을 즉시 저장하고 필요하면 전체 섹션을 다시 그린다.
  async function savePatch(patch, rerender) {
    if (!api || !api.settings || !api.settings.set) return false;
    const changed = saved.note(state.settings, patch);
    const res = await api.settings.set(patch);
    if (res && res.ok === false) {
      saved.forget();
      saved.show('error', '저장 못 함');
      ui.showToast(toastSlot, res.error || '설정을 저장하지 못했어. 입력한 값을 다시 확인해 봐.', 'error');
      return false;
    }
    const updated = unwrap(res);
    if (updated && Object.keys(updated).length > 0 && !Object.prototype.hasOwnProperty.call(updated, 'ok')) {
      state.settings = withShortcutStatus(updated, res);
      state.packs = res.packs || state.packs;
    } else {
      const fresh = await api.settings.get();
      state.settings = withShortcutStatus(unwrap(fresh), fresh);
      state.packs = fresh.packs;
    }
    showSaveResult(res?.saveResult, true, changed);
    if (headerMascot) {
      headerMascot.updateLayout({ lowPower: Boolean(f.getPath(state.settings, 'pet.lowPower', false)) });
    }
    if (rerender) renderFull();
    return true;
  }

  // API 키를 별도 암호화 경로로 저장하고 화면엔 '저장돼 있어'만 남긴다.
  async function saveApiKey(key) {
    if (!api || !api.settings || !api.settings.setApiKey) return false;
    saved.show('saving', '키 저장 중...');
    const res = await api.settings.setApiKey(key);
    if (res && res.ok === false) {
      saved.show('error', '키 저장 실패');
      ui.showToast(toastSlot, res.error || 'API 키를 저장하지 못했어. 다시 입력해 봐.', 'error');
      return false;
    }
    state.hasApiKey = true;
    showSaveResult(settingsSaveResult, false);
    ui.showToast(toastSlot, 'API 키를 안전하게 저장했어.');
    return true;
  }

  // 공유 컨텍스트 객체를 만들어 마법사와 전체 설정 카드에 넘긴다.
  function makeContext() {
    // connections API가 아직 없는 실행에서도 친근한 실패 문구로 막히게 한다.
    const connFn = (name) => async (...args) => (api && api.connections && typeof api.connections[name] === 'function'
      ? api.connections[name](...args)
      : { ok: false, error: '이 실행에서는 사내 연결 기능이 아직 준비 안 됐어. 최신 배포본에서 쓸 수 있어!' });

    return {
      get settings() { return state.settings; }, // 저장하고 나면 바뀐 값이 보이게
      get packs() { return state.packs; },
      policy: state.policy,
      privacy: state.privacy,
      hasApiKey: state.hasApiKey,
      savePatch: savePatch,
      peekDress: (id) => { if (headerMascot) headerMascot.mascot.setDress(id); },
      saveApiKey: saveApiKey,
      testLlm: async () => (api && api.settings && api.settings.testLlm ? api.settings.testLlm() : { ok: false }),
      // OpenCode 설치 확인·모델 목록·사용량. 미리보기(모의 API)에는 없을 수 있어 감싼다.
      opencode: {
        inspect: async () => (api && api.opencode && api.opencode.inspect ? api.opencode.inspect() : { ok: false, error: '이 화면 미리보기에서는 OpenCode를 확인할 수 없어.' }),
        models: async () => (api && api.opencode && api.opencode.models ? api.opencode.models() : { ok: false, error: '이 화면 미리보기에서는 모델을 불러올 수 없어.' }),
        stats: async () => (api && api.opencode && api.opencode.stats ? api.opencode.stats() : { ok: false }),
        pick: async () => (api && api.opencode && api.opencode.pick ? api.opencode.pick() : { ok: false, error: '이 화면 미리보기에서는 위치를 고를 수 없어.' })
      },
      // 사내 연결. 백엔드가 아직 붙지 않은 실행(구버전 배포본)에서도 화면이 죽지 않게 감싼다.
      // 누르기 한 번으로 잇기(opencode/easy.js)와 모델에 맞추기(agent/fit.js)
      easy: {
        find: async () => (api && api.opencode && api.opencode.find ? api.opencode.find() : { ok: false, error: '이 실행에서는 AI를 찾아볼 수 없어.' }),
        connect: async (model) => {
          const res = await api.opencode.connect(model);
          const fresh = await api.settings.get(); // 고른 모델이 저장됐으니 화면이 가진 값도 새로 맞춘다
          Object.assign(state.settings, unwrap(fresh));
          for (const cb of changeListeners) cb();
          if (fresh?.saveResult) showSaveResult(fresh.saveResult);
          return res;
        },
        login: async () => (api && api.opencode && api.opencode.login ? api.opencode.login() : { ok: false, error: '이 실행에서는 창을 열 수 없어.' })
      },
      models: { list: async (force) => (api && api.models ? api.models.list(force) : { ok: false }) },
      sight: {
        status: async () => (api && api.sight ? api.sight.status() : { ok: false }),
        test: async () => (api && api.sight ? api.sight.test() : { ok: false, error: '이 실행에서는 시험할 수 없어.' })
      },
      fit: {
        status: async () => (api && api.fit ? api.fit.status() : { ok: false }),
        measure: async () => (api && api.fit ? api.fit.measure() : { ok: false, error: '이 실행에서는 잴 수 없어.' })
      },
      onFit: (cb) => { fitListeners.push(cb); },
      onChange: (cb) => { changeListeners.push(cb); },
      connections: {
        list: connFn('list'),
        setEnabled: connFn('setEnabled'),
        setSecret: connFn('setSecret'),
        test: connFn('test'),
        openFile: connFn('openFile'),
        reload: connFn('reload'),
        login: connFn('login'),
        logout: connFn('logout')
      },
      // 비서 기능 목록과 켜기/끄기.
      features: {
        list: async () => (api && api.features && api.features.list ? api.features.list() : { ok: false, error: '이 실행에서는 비서 기능을 불러올 수 없어.' }),
        setEnabled: async (id, value) => (api && api.features && api.features.setEnabled ? api.features.setEnabled(id, value) : { ok: false, error: '비서 기능을 바꿀 수 없어.' })
      },
      // 진단과 기록 폴더. 같은 이유로 감싼다.
      diagnose: async () => (api && api.app && api.app.diagnose ? api.app.diagnose() : { ok: false, error: '이 실행에서는 진단이 아직 준비 안 됐어. 최신 배포본에서 쓸 수 있어!' }),
      openLogs: async () => (api && api.app && api.app.openLogs ? api.app.openLogs() : { ok: false, error: '기록 폴더 열기는 최신 배포본에서 쓸 수 있어.' }),
      copyText: async (text) => (api && api.app && api.app.copy ? api.app.copy(text) : { ok: false, error: '복사를 하지 못했어. 결과를 직접 긁어서 보내줘.' }),
      pickFolder: async (purpose) => {
        if (!api || !api.settings || !api.settings.pickFolder) return '';
        const res = await api.settings.pickFolder(purpose);
        if (res && res.ok === false) {
          if (res.error) ui.showToast(toastSlot, res.error, 'error');
          return '';
        }
        return (res && (res.path || res.item)) || '';
      },
      loadTeamStatus: async () => (api && api.team && api.team.status ? api.team.status() : { ok: false }),
      openScreen: (name) => api && api.app && api.app.open && api.app.open(name),
      exportData: async () => {
        if (!api || !api.app || !api.app.exportData) return;
        const res = await api.app.exportData();
        if (res && res.ok === false) {
          ui.showToast(toastSlot, res.error || '데이터 내보내기가 안 됐어. 저장 경로 권한을 확인해 봐.', 'error');
        } else {
          const where = res && res.path ? ' (' + res.path + ')' : '';
          ui.showToast(toastSlot, '내 데이터를 내보냈어!' + where);
        }
      },
      wipeData: async () => {
        if (!api || !api.app || !api.app.wipeData) return false;
        const res = await api.app.wipeData();
        if (res && res.ok === false) {
          ui.showToast(toastSlot, res.error || '데이터를 지우지 못했어. 잠시 뒤 다시 해봐.', 'error');
          return false;
        }
        return true;
      },
      defaults: api.settings.defaults ? async () => { const r = await api.settings.defaults(); return r && r.ok ? r.item : null; } : null,
      goTo: goTo,
      // 이미 봤거나 안 보겠다고 한 안내
      guide: {
        has: (id) => (f.getPath(state.settings, 'guide.seen', []) || []).includes(id),
        mark: async (id) => {
          state.settings.guide = { seen: [...new Set([...(f.getPath(state.settings, 'guide.seen', []) || []), id])] };
          if (api.guide) await api.guide.seen(id);
        }
      },
      // 말로 바꾸기(care/tune.js). "글자 크게"처럼 적은 것을 알아듣고 바꾼다
      tune: api && api.tune ? { peek: async (text) => { const r = await api.tune.peek(text); return (r && r.item) || null; }, apply: api.tune.apply } : null,
      toastUndo: (text, id) => ui.toastUndo((msg, kind, action) => ui.showToast(toastSlot, msg, kind, action), text, id),
      screenCheck: () => (api.screen && api.screen.check ? api.screen.check() : Promise.resolve({ ok: true })),
      toast: (msg, kind) => ui.showToast(toastSlot, msg, kind)
    };
  }

  // 자리 하나만 보여 준다. word: 찾기에서 왔으면 그 말이 있는 칸까지 데려간다.
  function goTo(id, word) {
    if (state.place === 'home') homeScroll = window.scrollY;
    const from = state.place;
    state.place = id;
    renderContent();
    window.scrollTo(0, id === 'home' ? homeScroll : 0);
    if (id === 'home') sectionContent.querySelector('[data-place="' + from + '"]')?.focus({ preventScroll: true });
    else { btnHome.focus({ preventScroll: true }); if (word) reveal(word); }
  }

  function renderContent() {
    const same = sectionContent.dataset.place === state.place;
    const opened = same ? [...sectionContent.querySelectorAll('details')].map((d) => d.open) : [];
    fitListeners = [];
    changeListeners = [];
    sections.renderSection(sectionContent, makeContext(), state.place, goTo);
    sectionContent.dataset.place = state.place;
    // 값을 바꿔 다시 그려도 펼쳐 둔 칸은 펼친 채로 둔다
    const now = [...sectionContent.querySelectorAll('details')];
    if (now.length === opened.length) now.forEach((d, i) => { if (opened[i]) d.open = true; });
    const home = state.place === 'home';
    btnHome.classList.toggle('hidden', home);
    headerTitle.classList.toggle('hidden', !home);
  }

  // 찾은 말이 적힌 칸을 펼쳐서 보여 주고 잠깐 물들인다.
  function reveal(word) {
    const parts = word.toLowerCase().split(/\s+/).filter(Boolean);
    const at = [...sectionContent.querySelectorAll('.field-label, .radio-title, .adv-summary span, .home-title')].find((n) => parts.every((w) => n.textContent.toLowerCase().includes(w)));
    if (!at) return;
    for (let d = at.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    const box = at.closest('.field-row-inline, .field-row, .radio-card') || at;
    box.scrollIntoView({ block: 'center' });
    box.classList.add('is-found');
    setTimeout(() => box.classList.remove('is-found'), 2000);
  }

  // 전체 설정 화면을 표시한다.
  function renderFull() {
    if (wizardCtrl) {
      wizardCtrl.destroy();
      wizardCtrl = null;
    }
    wizardView.classList.add('hidden');
    fullView.classList.remove('hidden');

    if (!headerMascot) {
      headerMascot = ui.createMascotController(settingsPetCanvas, {
        state: 'idle',
        shadow: false,
        size: 44,
        lowPower: Boolean(f.getPath(state.settings, 'pet.lowPower', false))
      });
    }
    renderContent();
  }

  // 첫 실행 여부에 따라 3단계 안내 또는 전체 설정 화면을 연다.
  function renderCurrentView() {
    const done = Boolean(f.getPath(state.settings, 'app.firstRunDone', false));
    if (!done) {
      fullView.classList.add('hidden');
      wizardView.classList.remove('hidden');
      wizardCtrl = wizard.renderWizard(wizardView, makeContext(), async (next) => {
        if (!state.settings.app) state.settings.app = {};
        state.settings.app.firstRunDone = true;
        renderFull();
        if (next !== 'chat' || !api.app) return;
        await api.app.open('chat'); // 대화창을 먼저 띄우고 이 창은 치운다
        api.app.close();
      });
    } else {
      renderFull();
    }
  }

  // 설정, 정책, 앱 버전을 초기 로드한다.
  async function boot() {
    if (!api || !api.settings) return;
    const [setRes, polRes, infoRes] = await Promise.all([
      api.settings.get(),
      api.settings.policy ? api.settings.policy() : Promise.resolve({}),
      api.app && api.app.info ? api.app.info() : Promise.resolve({})
    ]);

    state.settings = withShortcutStatus(unwrap(setRes), setRes);
    state.packs = setRes?.packs;
    state.hasApiKey = Boolean(setRes && (setRes.hasApiKey || f.getPath(state.settings, 'llm.hasApiKey', false)));
    state.policy = unwrap(polRes);
    state.privacy = infoRes && infoRes.privacy;

    if (infoRes && infoRes.version) {
      appVersionText.textContent = 'CE몽 v' + infoRes.version + ' · 바꾸면 바로 저장돼.';
    }

    if (setRes?.saveResult?.ok === false) showSaveResult(setRes.saveResult);
    renderCurrentView();
  }

  btnBackToChat.addEventListener('click', () => {
    if (api && api.app && api.app.open) api.app.open('chat');
  });

  if (ui.fillIcons) ui.fillIcons(document);
  btnHome.addEventListener('click', () => goTo('home'));
  // Esc: 한 자리에서 목록으로. 글을 적는 중이거나 고르는 중이면 두고 본다.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || state.place === 'home' || fullView.classList.contains('hidden')) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && !/^(checkbox|radio|range)$/.test(e.target.type)) return;
    goTo('home');
  });

  if (api && api.on) {
    api.on('settings:changed', (next) => {
      if (next && typeof next === 'object') {
        const kept = state.settings && state.settings.shortcut;
        state.settings = unwrap(next);
        if (kept && state.settings.shortcut) state.settings.shortcut = { ...state.settings.shortcut, registered: kept.registered };
      }
      for (const cb of changeListeners) cb();
    });
    // 대화창의 찾기에서 고른 자리를 바로 연다
    api.on('settings:show', async (p) => {
      await booted;
      if (p && !fullView.classList.contains('hidden') && window.CEmongPlaces.ALL.some((x) => x.id === p.id)) goTo(p.id, p.word);
    });
    api.on('data:changed', (p) => { if (p && p.kind === 'fit') for (const cb of fitListeners) cb(); });
    api.on('pet:state', (payload) => {
      if (headerMascot && payload && payload.state) {
        headerMascot.setState(payload.state);
      }
    });
  }

  booted = boot();
})();
