/* 첫 실행 4단계 안내: 1) 친구 고르기 -> 2) 이름과 말투 -> 3) 사내 AI 연결과 확인 -> 4) 무엇을 봐도 되는지 고르기 */
(function (root) {
  'use strict';

  const ui = root.CEmongUI;
  const f = root.CEmongSettingsFields;
  const oc = root.CEmongSettingsOpenCode;
  const cast = root.CEmongSettingsCast;

  const STEP_META = [
    {
      title: '1. 친구 고르기',
      hero: '누구랑 같이 지낼래?',
      desc: '바탕화면에서 매일 만날 친구야. 하는 일은 모두 똑같으니까 마음 가는 친구로 골라줘.'
    },
    {
      title: '2. 이름과 말투',
      hero: '반가워! 나는 {이름}{이야/야}.',
      desc: '널 어떻게 부르면 좋을지, 어떤 말투가 편한지 알려줘.',
      state: 'greet'
    },
    {
      title: '3. AI 연결',
      hero: '이제 OpenCode랑 연결해 볼까?',
      desc: '설치하고 로그인해 둔 OpenCode를 통해 사내 AI를 써. 아직 설치 전이면 팀 안내서를 따라 먼저 설치해 줘.',
      state: 'guide'
    },
    {
      title: '4. 볼 수 있는 것',
      hero: '내가 먹인 것만 볼게! 원하는 것만 켜둬.',
      desc: '끄면 절대 건드리지 않아. 나가는 일은 늘 실행 전에 물어볼게.',
      state: 'listen'
    }
  ];

  // 첫 실행 온보딩 화면을 그리고 완료 콜백을 연결한다.
  function renderWizard(container, ctx, onDone) {
    let step = 0;
    let mascotCtrl = null;

    // 현재 단계에 맞는 마법사 본문을 다시 그린다.
    function drawStep() {
      if (mascotCtrl) {
        mascotCtrl.destroy();
        mascotCtrl = null;
      }
      cast.release();
      ui.clear(container);

      const meta = STEP_META[step];
      const canvas = ui.el('canvas', { className: 'wizard-pet', 'aria-hidden': 'true' });

      const stepBar = ui.el('div', { className: 'wizard-steps', role: 'list', 'aria-label': '초기 설정 단계' });
      STEP_META.forEach((m, idx) => {
        const cls = idx === step ? 'step-pill is-current' : idx < step ? 'step-pill is-done' : 'step-pill';
        stepBar.appendChild(ui.el('div', { className: cls, role: 'listitem', text: m.title }));
      });

      const body = ui.el('div', { className: 'field-list' });
      const wizardCtx = Object.assign({}, ctx, { keySuffix: 'wizard' });

      if (step === 0) {
        body.appendChild(cast.buildCastPicker(wizardCtx));
      } else if (step === 1) {
        body.appendChild(f.textField(wizardCtx, {
          path: 'user.name',
          label: '이름',
          placeholder: '예: 나'
        }));
        body.appendChild(f.textField(wizardCtx, {
          path: 'user.nickname',
          label: ui.petText('{이름}{이/가} 부를 이름 (별명)'),
          placeholder: '예: 동료A',
          help: '비워두면 이름으로 불러줄게.'
        }));
        body.appendChild(f.radioCardsField(wizardCtx, {
          path: 'persona.speech',
          label: ui.petText('{이름} 말투'),
          options: [
            { value: 'banmal', label: '친근한 반말', desc: '"왔어?! 오늘도 같이 해보자!"' },
            { value: 'jondaemal', label: '부드러운 존댓말', desc: '"오셨어요? 오늘도 같이 해봐요!"' }
          ]
        }));
      } else if (step === 2) {
        body.appendChild(oc.buildOpenCodeBlock(wizardCtx));
        body.appendChild(ui.el('p', {
          className: 'field-help',
          text: ui.petText('지금 건너뛰면 {이름}{은/는} 연습 모드(가상으로만 답하는)로 시작해! 나중에 설정의 "사내 AI"에서 언제든 다시 연결할 수 있어.')
        }));
      } else {
        for (const cap of f.CAPABILITY_ITEMS) {
          body.appendChild(f.toggleField(wizardCtx, {
            path: 'capabilities.' + cap.key,
            label: cap.label,
            desc: cap.desc
          }));
        }
        body.appendChild(ui.el('p', { className: 'field-label', text: '팀이 함께 쓰는 보관함은 이렇게 지켜' }));
        body.appendChild(root.CEmongSettingsTeam.promise());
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
          text: ui.petText('{이름}{이랑/랑} 시작하기'),
          onClick: async () => {
            await ctx.savePatch({ app: { firstRunDone: true } });
            ctx.toast(ui.petText('준비 끝! 이제 {이름}{이랑/랑} 같이 일해 보자.'));
            onDone();
          }
        }));
      }

      const card = ui.el(
        'section',
        { className: 'wizard-card' },
        ui.el('div', { className: 'wizard-hero' },
          meta.state ? canvas : null,
          ui.el('div', null,
            ui.el('h1', { className: 'wizard-hero-title', text: ui.petText(meta.hero) }),
            ui.el('p', { className: 'wizard-hero-desc', text: meta.desc })
          )
        ),
        stepBar,
        body,
        ui.el('div', { className: 'wizard-footer' }, skipBtn, rightBtns)
      );

      container.appendChild(card);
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

  root.CEmongSettingsWizard = { renderWizard: renderWizard };
})(window);
