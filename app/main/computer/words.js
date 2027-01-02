'use strict';
// 창 맡기(task.js)가 쓰는 한도와 말.
const LIMIT = { ms: 5 * 60 * 1000, steps: 40, batch: 8, direct: { ms: 10 * 60 * 1000, steps: 100 } };
const DO = ['click', 'double', 'type', 'add', 'cells', 'choose', 'check', 'uncheck', 'key', 'scroll', 'wait'];
const SAY = { gone: '맡은 창이 닫혔어.', missing: '그사이 화면이 바뀌어서 그 자리를 찾을 수 없어.', busy: '네가 마우스나 키보드를 쓰고 있어서 기다리다 멈췄어.', covered: '다른 창에 가려져 있어서 누르지 못했어.',
  refused: 'Windows가 입력을 막았어. 관리자 권한으로 켠 프로그램일 수 있어.', nofocus: '그 칸을 고르지 못했어.', disabled: '지금은 누를 수 없게 꺼져 있어.', changed: '누르려는 사이에 화면이 바뀌어서 누르지 않았어.', oneline: '이 칸에는 줄바꿈을 대신 넣을 수 없어. 줄바꿈 없이 적거나 사용자가 직접 적을 것.', none: '목록에 그 이름이 없어.', many: '목록에 같은 이름이 여러 개야.', mouse: '이 자리는 대신 누를 수 없어.' };
Object.assign(SAY, {
  unfocused: '적을 칸이 골라지지 않아서 적지 않았어. 그 칸을 한 번 눌러 주거나 직접 적어 줘.',
  minimized: '창이 최소화되어 있어. 다시 띄워 줘.', window_changed: '그사이 창이 바뀌어서 멈췄어.',
  no_ocr: '이 PC에 글자 인식이 없어. Windows 언어 설정에서 한국어 OCR을 넣어 줘.',
  no_window: SAY.gone, blank: '이 창은 보안 설정 때문에 찍히지 않아. 필요한 글을 직접 복사해서 알려 줘.',
  helper_error: '화면 글자를 인식하지 못했어. 다시 시도해 줘.',
});
const DOING = { click: '누르는 중', double: '여는 중', type: '적는 중', add: '이어 적는 중', cells: '표를 채우는 중', choose: '고르는 중', check: '표시하는 중', uncheck: '표시를 지우는 중', key: '키를 누르는 중', scroll: '넘기는 중', wait: '기다리는 중' };
module.exports = { LIMIT, DO, SAY, DOING };
