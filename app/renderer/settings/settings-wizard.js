/* 첫 실행 안내: 친구 고르기 -> 이름과 말투 -> AI 연결 -> 나를 부르는 법.
   꼭 필요한 세 가지만 묻는다. 회사 시스템, 팀, 화면 대신 하기는 설정 첫 화면의 "시작 준비"(settings-ready.js)가 하나씩 권한다. */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const easy = root.CEmongSettingsAi;
  const cast = root.CEmongSettingsCast;
  const conn = root.CEmongSettingsConnections;

  const STEPS = [
    {
      key: 'pet',
      title: '친구 고르기',
      hero: '누구랑 같이 지낼래?',
      desc: '바탕화면에서 매일 만날 친구야. 하는 일은 모두 똑같으니까 마음 가는 친구로 골라줘.'
    },
    {
      key: 'name',
      title: '이름과 말투',
      hero: '반가워! 나는 {이름}{이야/야}.',
      desc: '뭐라고 부를지, 어떤 말투가 편한지 알려 줘.',
      state: 'greet'
    },
    {
      key: 'ai',
      title: 'AI 연결',
      hero: '이제 사내 AI랑 연결해 볼까?',
      desc: '내가 알아서 찾아볼게. 맞는지만 봐 줘.',
      state: 'guide'
    }
  ];
  // 다 마치고 보여 주는 것: 나를 부르는 세 가지 길
  const keyName = (k) => String(k || '').replace('Control', 'Ctrl').split('+').join(' + ');
  const WAYS = [
    { icon: 'paw', label: '바탕화면의 나를 눌러', desc: '대화창이 열려. 다시 누르면 닫혀.' },
    { icon: 'pencil', label: (s) => keyName(f.getPath(s, 'shortcut.quick', 'Control+Alt+M')), desc: '어느 화면에서나 작은 창이 떠서 바로 물어볼 수 있어.', has: (s) => f.getPath(s, 'shortcut.enabled', true) !== false },
    { icon: 'file', label: '파일은 내 위에 놓아 줘', desc: '문서, 메일, 사진을 읽고 물어보는 것에 답해.' }
  ];

  // 팀이 사내 LLM API로 대화하기로 정했을 때의 3단계
  const AI_LINK = {
    hero: '이제 사내 AI랑 연결해 볼까?',
    desc: '담당자에게 받은 값을 넣고 "연결 확인"을 눌러줘. 값은 이 PC에만 암호화해서 보관해.'
  };
  const waits = (x) => x.enabled && (Boolean(x.login && !x.login.signedIn) || (x.secrets || []).some((s) => !s.set));

  // 연결 몇 개만 골라 설정 화면과 같은 카드로 보여 준다. 저장하거나 로그인하면 이 칸만 다시 그린다.
  function linkBox(ctx, ids) {
    const box = ui.el('div', { className: 'conn-list' });
    async function refresh() {
      const res = await ctx.connections.list();
      const items = ((res && res.items) || []).filter((x) => ids.includes(x.id));
      ui.clear(box);
      for (const item of items) box.appendChild(conn.connItem(ctx, item, refresh));
    }
    conn.setRefresh(refresh);
    refresh();
    return box;
  }

  // 첫 실행 온보딩 화면을 그리고 완료 콜백을 연결한다.
  function renderWizard(container, ctx, onDone) {
    let step = 0;
    let mascotCtrl = null;
    let aiLink = '';

    function drawBar() {
      const bar = ui.el('div', { className: 'wizard-steps', role: 'list', 'aria-label': '초기 설정 단계' });
      STEPS.forEach((m, idx) => {
        const cls = idx === step ? 'step-pill is-current' : idx < step ? 'step-pill is-done' : 'step-pill';
        bar.appendChild(ui.el('div', { className: cls, role: 'listitem', text: (idx + 1) + '. ' + m.title }));
      });
      return bar;
    }

    // 팀이 사내 LLM API로 정했는지 본다. 첫 단계를 보는 동안 끝난다.
    Promise.resolve(ctx.connections && ctx.connections.list()).then((res) => {
      const items = (res && res.items) || [];
      const link = items.find((x) => x.purpose === 'llm' && x.enabled);
      aiLink = link && f.getPath(ctx.settings, 'engine.kind', 'opencode') === 'api' ? link.id : '';
    }).catch(() => {});

    // 현재 단계에 맞는 마법사 본문을 다시 그린다.
    function drawStep() {
      if (mascotCtrl) {
        mascotCtrl.destroy();
        mascotCtrl = null;
      }
      cast.release();
      ui.clear(container);

      const meta = STEPS[step].key === 'ai' && aiLink ? Object.assign({}, STEPS[step], AI_LINK) : STEPS[step];
      const canvas = ui.el('canvas', { className: 'wizard-pet', 'aria-hidden': 'true' });

      const body = ui.el('div', { className: 'field-list' });
      const wizardCtx = Object.assign({}, ctx, { keySuffix: 'wizard' });

      if (meta.key === 'pet') {
        body.appendChild(cast.buildCastPicker(wizardCtx));
      } else if (meta.key === 'name') {
        body.appendChild(f.textField(wizardCtx, {
          path: 'user.nickname',
          label: '뭐라고 부를까?',
          placeholder: '예: 길동',
          help: '비워 둬도 돼. 나중에 설정의 "이름과 말투"에서 바꿀 수 있어.'
        }));
        body.appendChild(f.radioCardsField(wizardCtx, {
          path: 'persona.speech',
          label: ui.petText('{이름} 말투'),
          options: [
            { value: 'banmal', label: '친근한 반말', desc: '"왔어?! 오늘도 같이 해보자!"' },
            { value: 'jondaemal', label: '부드러운 존댓말', desc: '"오셨어요? 오늘도 같이 해봐요!"' }
          ]
        }));
      } else {
        if (aiLink) {
          body.appendChild(linkBox(Object.assign({ hideTest: true }, wizardCtx), [aiLink])); // 아래 단추가 실제로 대화까지 해 본다
          body.appendChild(f.llmTestControl(wizardCtx));
        } else body.appendChild(easy.buildEasyAi(wizardCtx));
        body.appendChild(ui.el('p', {
          className: 'field-help',
          text: ui.petText('지금 안 해도 돼. 그동안 {이름}{은/는} 연습으로 정해진 말만 하고, 설정에서 언제든 연결할 수 있어.')
        }));
      }

      const skipBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        text: '안내 건너뛰기',
        onClick: async () => { await finish(); onDone(); }
      });

      const rightBtns = ui.el('div', { className: 'wizard-footer-right' });
      if (step > 0) {
        rightBtns.appendChild(ui.el('button', {
          type: 'button',
          className: 'btn',
          text: '이전',
          onClick: () => {
            step -= 1;
            drawStep();
          }
        }));
      }

      if (step < STEPS.length - 1) {
        rightBtns.appendChild(ui.el('button', {
          type: 'button',
          className: 'btn btn-primary',
          text: '다음으로',
          onClick: () => {
            step += 1;
            drawStep();
          }
        }));
      } else {
        rightBtns.appendChild(ui.el('button', {
          type: 'button',
          className: 'btn btn-primary',
          text: ui.petText('{이름}{이랑/랑} 시작하기'),
          onClick: async () => { await finish(); drawEnd(); }
        }));
      }
      show(meta, canvas, drawBar(), body, ui.el('div', { className: 'wizard-footer' }, skipBtn, rightBtns));
    }

    // 여기까지 왔으면 창을 그냥 닫아도 마친 것이다. 대화창의 "첫걸음" 카드도 이때부터 나온다.
    async function finish() {
      if (ctx.guide) await ctx.guide.mark('first:on');
      await ctx.savePatch({ app: { firstRunDone: true } });
    }

    function drawEnd() {
      if (mascotCtrl) { mascotCtrl.destroy(); mascotCtrl = null; }
      ui.clear(container);
      const ways = ui.el('ul', { className: 'way-list' });
      for (const w of WAYS.filter((x) => !x.has || x.has(ctx.settings))) {
        ways.appendChild(ui.el('li', { className: 'way-row' },
          ui.el('span', { className: 'way-icon', 'aria-hidden': 'true' }, ui.icon(w.icon, 20)),
          ui.el('span', null,
            ui.el('strong', { className: 'way-label', text: typeof w.label === 'function' ? w.label(ctx.settings) : w.label }),
            ui.el('span', { className: 'way-desc', text: w.desc }))));
      }
      show({ state: 'cheer', hero: '준비 끝! 나는 이렇게 불러 줘', desc: '하고 싶은 일을 평소 말하듯이 적으면 돼.' }, ui.el('canvas', { className: 'wizard-pet', 'aria-hidden': 'true' }), ways,
        ui.el('div', { className: 'wizard-footer' },
          ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '설정 더 보기', onClick: () => onDone() }),
          ui.el('div', { className: 'wizard-footer-right' },
            ui.el('button', { type: 'button', className: 'btn btn-primary', text: ui.petText('{이름}{이랑/랑} 첫 대화 하기'), onClick: () => onDone('chat') }))));
    }

    function show(meta, canvas, ...rest) {
      container.appendChild(ui.el(
        'section',
        { className: 'wizard-card' },
        ui.el('div', { className: 'wizard-hero' },
          meta.state ? canvas : null,
          ui.el('div', null,
            ui.el('h1', { className: 'wizard-hero-title', text: ui.petText(meta.hero) }),
            ui.el('p', { className: 'wizard-hero-desc', text: meta.desc })
          )
        ),
        ...rest
      ));
      if (!meta.state) return;
      mascotCtrl = ui.createMascotController(canvas, {
        state: meta.state,
        size: 96,
        lowPower: Boolean(f.getPath(ctx.settings, 'pet.lowPower', false))
      });
    }

    drawStep();
    return {
      destroy: () => {
        if (mascotCtrl) {
          mascotCtrl.destroy();
          mascotCtrl = null;
        }
        cast.release();
      }
    };
  }

  root.CEmongSettingsWizard = { renderWizard: renderWizard, linkBox: linkBox, waits: waits };
})(window);
