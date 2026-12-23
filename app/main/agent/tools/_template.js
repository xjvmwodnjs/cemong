'use strict';
// 새 도구 견본. 이 파일을 복사해 이름에서 _를 빼면 앱을 다시 켤 때 자동 등록된다.
// 체크: risk를 솔직하게 정했나? 밖으로 나가거나 되돌릴 수 없으면 write/external/control 이다.
module.exports = [{
  name: 'example_action',
  label: '예시 작업',
  description: '모델이 읽는 설명. 언제 쓰고 언제 쓰지 않는지 적는다.',
  risk: 'external',
  capability: 'team', // config.js의 capabilities에 있는 이름. 새 이름이면 거기에도 추가한다.
  parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  // 실제로 실행될 값을 그대로 보여준다. 요약하거나 숨기지 않는다.
  preview: (args) => ({ title: '이대로 할까?', body: args.text, confirmLabel: '해줘' }),
  async run(args, ctx) {
    ctx.signal.throwIfAborted();
    // 실행한 뒤 결과를 다시 조회해 확인한 경우에만 verified: true
    return { ok: false, verified: false, summary: '아직 만들지 않은 기능이야.' };
  }
}];
