/* 첫 실행 3단계 안내: 1) 이름과 말투 -> 2) 사내 AI 연결과 확인 -> 3) 무엇을 봐도 되는지 고르기 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;

  const STEP_META = [
    {
      title: '1. 이름과 말투',
      hero: '안녕! 나는 네 바탕화면 친구 CE몽이야.',
      desc: '어떻게 부르면 좋을지, 어떤 말투가 편한지 알려줘.',
      state: 'greet'
    },
    {
      title: '2. 사내 AI 연결',
      hero: '이제 사내 AI랑 연결해 볼까?',
      desc: '주소와 모델, 키를 넣고 연결 확인을 눌러봐. 나중에 설정에서 바꿔도 돼.',
      state: 'guide'
    },
    {
      title: '3. 볼 수 있는 것',
      hero: '내가 먹인 것만 볼게! 원하는 것만 켜둬.',
      desc: '끄면 절대 건드리지 않아. 나가는 일은 늘 실행 전에 물어볼게.',
      state: 'listen'
    }
  ];

  // 첫 실행 3단계 온보딩 화면을 그리고 완료 콜백을 연결한다.
  function renderWizard(container, ctx, onDone) {
    let step = 0;
    let mascotCtrl = null;

    // 현재 단계에 맞는 마법사 본문을 다시 그린다.
    function drawStep() {
      if (mascotCtrl) {
        mascotCtrl.destroy();
        mascotCtrl = null;
      }
      ui.clear(container);

      const meta = STEP_META[step];
      const canvas = ui.el('canvas', { className: 'header-pet', width: '64', height: '64', 'aria-hidden': 'true' });

      const stepBar = ui.el('div', { className: 'wizard-steps', role: 'list', 'aria-label': '초기 설정 단계' });
      STEP_META.forEach((m, idx) => {
        const cls = idx === step ? 'step-pill is-current' : idx < step ? 'step-pill is-done' : 'step-pill';
        stepBar.appendChild(ui.el('div', { className: cls, role: 'listitem', text: m.title }));
      });

      const body = ui.el('div', { className: 'field-list' });
      const wizardCtx = Object.assign({}, ctx, { keySuffix: 'wizard' });

      if (step === 0) {
        body.appendChild(f.textField(wizardCtx, {
          path: 'user.name',
          label: '이름',
          placeholder: '예: 나'
        }));
        body.appendChild(f.textField(wizardCtx, {
          path: 'user.nickname',
          label: 'CE몽이 부를 이름 (별명)',
          placeholder: '예: 동료A',
          help: '비워두면 이름으로 불러줄게.'
        }));
        body.appendChild(f.radioCardsField(wizardCtx, {
          path: 'persona.speech',
          label: 'CE몽 말투',
          options: [
            { value: 'banmal', label: '친근한 반말', desc: '"왔어?! 오늘도 같이 해보자!"' },
            { value: 'jondaemal', label: '부드러운 존댓말', desc: '"오셨어요? 오늘도 같이 해봐요!"' }
          ]
        }));
      } else if (step === 1) {
        body.appendChild(f.textField(wizardCtx, {
          path: 'llm.baseUrl',
          label: '사내 AI 주소',
          placeholder: 'https://llm.example.internal/v1',
          help: 'OpenAI 호환 사내 주소만 연결해. 외부 인터넷은 쓰지 않아.'
        }));
        body.appendChild(f.textField(wizardCtx, {
          path: 'llm.model',
          label: '모델 이름',
          placeholder: '예: internal-chat-v1'
        }));
        body.appendChild(f.apiKeyField(wizardCtx));
        body.appendChild(f.llmTestControl(wizardCtx));
      } else {
        for (const cap of f.CAPABILITY_ITEMS) {
          body.appendChild(f.toggleField(wizardCtx, {
            path: 'capabilities.' + cap.key,
            label: cap.label,
            desc: cap.desc
          }));
        }
      }

      const skipBtn = ui.el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        text: '전체 설정 바로 보기',
        onClick: async () => {
          await ctx.savePatch({ app: { firstRunDone: true } });
          onDone();
        }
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

      if (step < STEP_META.length - 1) {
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
          text: 'CE몽 시작하기',
          onClick: async () => {
            await ctx.savePatch({ app: { firstRunDone: true } });
            ctx.toast('준비 끝! 이제 CE몽을 쓸 수 있어.');
            onDone();
          }
        }));
      }

      const card = ui.el(
        'section',
        { className: 'wizard-card' },
        ui.el('div', { className: 'wizard-hero' },
          canvas,
          ui.el('div', null,
            ui.el('h1', { className: 'wizard-hero-title', text: meta.hero }),
            ui.el('p', { className: 'wizard-hero-desc', text: meta.desc })
          )
        ),
        stepBar,
        body,
        ui.el('div', { className: 'wizard-footer' }, skipBtn, rightBtns)
      );

      container.appendChild(card);
      mascotCtrl = ui.createMascotController(canvas, {
        state: meta.state,
        shadow: false,
        size: 64,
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
      }
    };
  }

  root.CEmongSettingsWizard = { renderWizard: renderWizard };
})(window);
