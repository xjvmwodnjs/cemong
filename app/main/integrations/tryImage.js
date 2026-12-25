'use strict';
// 이미지 모델이 정말 그림을 보는지 시험한다(work.cmd try image, landing.cmd --ai). 내 자료 대신 숫자와 도형이 든 시험 그림을 보낸다.
const WHERE = '맞춤표의 [연결 사내 LLM API]에 "이미지 모델"을 적거나(connections.json의 imageModel), OpenCode에 있는 것이면 [사내 AI]의 "이미지 모델"에 적어요. 비워 둬도 그림 속 글자는 이 PC에서 읽어요.';
const STYLE = { openai: 'OpenAI 모양(image_url 묶음)', 'openai-flat': 'OpenAI 모양(image_url 글자)', anthropic: 'Anthropic 모양', ollama: 'Ollama 모양', custom: 'imageBody에 적은 모양', opencode: 'OpenCode를 거쳐서' };

function fixOf(r) {
  if (r.code === 'none') return WHERE;
  if (r.code === 'blind') return r.sure ? 'AI 운영 담당에게 그림을 보는 모델의 정확한 이름을 물어봐요. 텍스트 모델에 그림을 보내면 못 본 것을 지어내요.' : `대화 모델이 그림을 못 보는 모델이에요. ${WHERE}`;
  if ([400, 415, 422].includes(r.status)) return `AI 운영 담당에게 "그림을 보내는 요청 예시(JSON) 하나"를 받아, 그 모양대로 imageBody에 적어요({image} {prompt} {model} 자리표). 적는 법은 docs/INTEGRATIONS.md의 "이미지 모델"에 있어요.`;
  if ([401, 403].includes(r.status)) return '키가 이미지 모델도 쓸 수 있는 키인지 AI 운영 담당에게 물어봐요.';
  if (r.status === 404) return '모델 이름과 주소를 다시 봐요. 이미지 모델의 주소가 다르면 "이미지 모델 주소"에 적어요.';
  if (r.status === 413) return '게이트웨이의 요청 크기 제한이 1MB보다 큰지 물어봐요. 보내는 그림은 보통 0.1~0.6MB예요.';
  return r.via === 'opencode' ? 'OpenCode에서 그 모델로 그림을 직접 물어봐요. 거기서도 안 되면 모델 이름이나 회사 설정을 확인해요.' : '설정 → 사내 연결에서 "연결 확인"을 눌러 주소와 로그인을 봐요.';
}
async function tryImage({ sight }) {
  const r = await sight.test();
  const where = r.model ? `${r.model} (${r.label})` : '';
  if (r.ok) return { id: 'image', label: '그림 보기', status: 'ok', detail: `${where} · 시험 그림의 숫자를 맞게 읽음 · ${STYLE[r.style] || r.style}` };
  return { id: 'image', label: '그림 보기', status: r.code === 'none' || (r.code === 'blind' && !r.sure) ? 'warn' : 'fail', detail: r.code === 'none' ? '그림을 보는 모델이 연결돼 있지 않아요' : `${where} · ${r.error}`, fix: fixOf(r) };
}
module.exports = { tryImage };
