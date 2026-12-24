/* CE몽 설정 화면 메인: 첫 실행 분기, 즉시 저장, 정책 반영, 좌측 탐색 */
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
  const btnBackToChat = document.getElementById('btnBackToChat');
  const sectionNav = document.getElementById('sectionNav');
  const sectionContent = document.getElementById('sectionContent');
  const toastSlot = document.getElementById('toastSlot');

  let state = {
    settings: {},
    policy: { defaults: {}, locked: {} },
    hasApiKey: false,
    activeNav: 'profile'
  };
  let headerMascot = null;
  let wizardCtrl = null;
  let saveFeedbackTimer = null;

  // 응답 래퍼({ok, item})와 순수 객체 모두에서 안전하게 본문을 꺼낸다.
  function unwrap(res) {
    if (!res || typeof res !== 'object') return {};
    if (res.item && typeof res.item === 'object') return res.item;
    if (res.settings && typeof res.settings === 'object') return res.settings;
    if (res.policy && typeof res.policy === 'object') return res.policy;
    return res;
  }

  // 상단 저장 상태 배지를 갱신한다.
  function setSaveBadge(mode, text) {
    clearTimeout(saveFeedbackTimer);
    saveStateBadge.className = 'save-badge' + (mode === 'saving' ? ' is-saving' : mode === 'error' ? ' is-error' : '');
    saveStateBadge.textContent = text;
    if (mode === 'saved') {
      saveFeedbackTimer = setTimeout(() => {
        saveStateBadge.textContent = '저장됨';
      }, 2400);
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
    setSaveBadge('saving', '저장하는 중...');
    const res = await api.settings.set(patch);
    if (res && res.ok === false) {
      setSaveBadge('error', '저장 못 함');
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
    setSaveBadge('saved', '저장됨');
    if (headerMascot) {
      headerMascot.updateLayout({ lowPower: Boolean(f.getPath(state.settings, 'pet.lowPower', false)) });
    }
    if (rerender) renderFull();
    return true;
  }

  // API 키를 별도 암호화 경로로 저장하고 화면엔 '저장돼 있어'만 남긴다.
  async function saveApiKey(key) {
    if (!api || !api.settings || !api.settings.setApiKey) return false;
    setSaveBadge('saving', '키 저장 중...');
    const res = await api.settings.setApiKey(key);
    if (res && res.ok === false) {
      setSaveBadge('error', '키 저장 실패');
      ui.showToast(toastSlot, res.error || 'API 키를 저장하지 못했어. 다시 입력해 봐.', 'error');
      return false;
    }
    state.hasApiKey = true;
    setSaveBadge('saved', '저장됨');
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
      settings: state.settings,
      packs: state.packs,
      policy: state.policy,
      privacy: state.privacy,
      hasApiKey: state.hasApiKey,
      savePatch: savePatch,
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
      toast: (msg, kind) => ui.showToast(toastSlot, msg, kind)
    };
  }

  // 좌측 탐색 메뉴를 그리고 클릭 시 해당 설정 카드로 스크롤한다.
  function renderNav() {
    ui.clear(sectionNav);
    for (const sec of sections.SECTION_LIST) {
      const btn = ui.el('button', {
        type: 'button',
        className: 'nav-item' + (state.activeNav === sec.id ? ' is-active' : ''),
        text: sec.label,
        onClick: () => {
          state.activeNav = sec.id;
          for (const b of sectionNav.querySelectorAll('.nav-item')) {
            b.classList.toggle('is-active', b === btn);
          }
          const target = document.getElementById('sec-' + sec.id);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      sectionNav.appendChild(btn);
    }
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
    renderNav();
    sections.renderAllSections(sectionContent, makeContext());
  }

  // 첫 실행 여부에 따라 3단계 안내 또는 전체 설정 화면을 연다.
  function renderCurrentView() {
    const done = Boolean(f.getPath(state.settings, 'app.firstRunDone', false));
    if (!done) {
      fullView.classList.add('hidden');
      wizardView.classList.remove('hidden');
      wizardCtrl = wizard.renderWizard(wizardView, makeContext(), () => {
        if (!state.settings.app) state.settings.app = {};
        state.settings.app.firstRunDone = true;
        renderFull();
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

    renderCurrentView();
  }

  btnBackToChat.addEventListener('click', () => {
    if (api && api.app && api.app.open) api.app.open('chat');
  });

  if (api && api.on) {
    api.on('settings:changed', (next) => {
      if (next && typeof next === 'object') {
        const kept = state.settings && state.settings.shortcut;
        state.settings = unwrap(next);
        if (kept && state.settings.shortcut) state.settings.shortcut = { ...state.settings.shortcut, registered: kept.registered };
      }
    });
    api.on('pet:state', (payload) => {
      if (headerMascot && payload && payload.state) {
        headerMascot.setState(payload.state);
      }
    });
  }

  boot();
})();
