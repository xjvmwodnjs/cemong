'use strict';
// 눈: 그림을 읽는 일(ingest/eyes.js)과 사내 이미지 모델(llm/vision.js)을 잇고, 오래 걸리면 캐릭터가 어디까지 했는지 말한다.
const { createEyes } = require('./ingest/eyes');
const { createVision } = require('./llm/vision');
const { choose } = require('./features/speak');

const NONE = '그림을 볼 모델이 아직 없어. 그래도 그림 속 글자는 이 PC에서 읽어. 게이트웨이에 이미지 모델이 있으면 사내 연결의 imageModel에 이름을 적어 줘.|그림을 볼 모델이 아직 없어요. 그래도 그림 속 글자는 이 PC에서 읽어요. 게이트웨이에 이미지 모델이 있으면 사내 연결의 imageModel에 이름을 적어 주세요.';

function createSight({ getConfig, integrations, openCode, useOpenCode, blocked = () => false, kv, say = () => {}, spawn, now = Date.now }) {
  const words = (pair) => choose(getConfig(), pair);
  let told = 0;
  const vision = createVision({ eye: () => integrations().llm.eye(), openCode, useOpenCode, kv, off: () => blocked() || getConfig().pictures.show !== true });
  const eyes = createEyes({ look: vision.look, ...(spawn ? { spawn } : {}), onStep({ page, total, checking, waiting }) {
    const text = checking ? '지금 쓰는 AI가 그림도 볼 수 있는지 처음 한 번만 확인하고 있어.|지금 쓰는 AI가 그림도 볼 수 있는지 처음 한 번만 확인하고 있어요.'
      : waiting ? `이미지 모델 차례를 기다리고 있어. (${Math.ceil(waiting / 1000)}초)|이미지 모델 차례를 기다리고 있어요. (${Math.ceil(waiting / 1000)}초)` : total > 2 ? `그림 ${total}장 중 ${page}장째 읽는 중이야.|그림 ${total}장 중 ${page}장째 읽는 중이에요.` : '';
    if (!text || (now() - told < 1500 && !checking)) return;
    told = now();
    say({ event: 'reasoning_started', text: words(text), ttlMs: 9000 });
  } });
  return {
    eyes,
    status: () => vision.status(),
    // 진단: 이 PC가 그림 속 글자를 읽을 수 있는지. 시험 그림을 이 PC 안에서만 그리고 읽는다. AI는 부르지 않는다.
    async health(signal) {
      const local = createEyes(spawn ? { spawn } : {});
      try {
        const bytes = Buffer.from(await local.sample('확인 2580', signal), 'base64');
        const r = await local.read({ looks: [{ kind: 'picture', name: '시험 그림', bytes }], signal });
        if (r.error) return { status: 'warn', detail: r.error, fix: '문서와 메일은 그대로 읽을 수 있어. 그림과 스캔 문서만 못 읽어.' };
        const s = await vision.status();
        const eye = !s.on ? '이미지 모델에는 보여 주지 않음' : s.model ? `이미지 모델 ${s.model}${s.sees === false ? '(그림을 못 봄)' : s.sees || s.style ? '(확인됨)' : '(아직 안 써 봄)'}` : '이미지 모델은 없음';
        return r.parts.some((p) => p.text.replace(/\D/g, '').includes('2580')) ? { status: 'ok', detail: `그림 속 글자를 읽을 수 있어 · ${eye}` } : { status: 'warn', detail: '그림은 열리는데 글자를 잘 못 읽어.', fix: 'Windows 설정 → 시간 및 언어 → 언어에 한국어가 있는지 봐 줘.' };
      } catch { return { status: 'warn', detail: '그림을 읽는 Windows 도우미가 켜지지 않아.', fix: '아래 PowerShell 도우미 항목의 까닭을 봐 줘. 문서와 메일은 그대로 읽을 수 있어.' }; } finally { local.close(); }
    },
    async test(signal) {
      if (blocked()) return { ok: false, error: words('지금은 연습 모드라 그림을 보내지 않아.|지금은 연습 모드라 그림을 보내지 않아요.') };
      try {
        const r = await vision.test({ sample: (text) => eyes.sample(text, signal), signal });
        return r.ok ? { ...r, message: words(`시험 그림을 제대로 읽었어! 이제 그래프와 사진도 볼 수 있어. (${r.model})|시험 그림을 제대로 읽었어요! 이제 그래프와 사진도 볼 수 있어요. (${r.model})`) } : { ...r, error: r.code === 'none' ? words(NONE) : r.error };
      } catch { return { ok: false, error: words('시험 그림을 그리지 못했어. 설정 → 진단에서 Windows 도우미가 켜지는지 봐 줘.|시험 그림을 그리지 못했어요. 설정 → 진단에서 Windows 도우미가 켜지는지 봐 주세요.') }; }
    },
    close: () => eyes.close()
  };
}
module.exports = { createSight };
