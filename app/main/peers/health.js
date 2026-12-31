'use strict';
// 자가 진단의 "동료 우편함" 한 줄. 켜져 있는 앱에서만 본다. 쪽지를 보내 보지는 않는다(그 시험은 동료 화면 내 프로필의 "시험해 보기").
const row = (status, detail, fix) => ({ status, detail, ...(fix ? { fix } : {}) });

function checkPeers({ cfg, state }) {
  const s = state?.();
  if (cfg.capabilities?.peers !== true && !s?.left) return row('skip', '동료 기능이 꺼져 있어.');
  if (!s) return row('skip', 'CE몽을 켜고 설정 → 진단에서 볼 수 있어.');
  if (s.left) return row('warn', '전에 쓰던 우편함에서 내 자료를 아직 거두지 못했어.', '그 팀 폴더나 저장 서버에 이어지면 저절로 거둬. 이미 없앤 곳이면 그대로 둬도 돼.');
  if (!s.on) return row(s.off ? 'skip' : 'warn', s.why || '우편함이 아직 없어.', s.off ? '' : '설정 → 팀 보관함에서 팀 폴더나 사내 저장소를 골라 줘.');
  if (s.conflict) return row('fail', '같은 번호를 다른 PC에서도 쓰고 있어서 멈춰 있어.', '팀 화면 → 동료에서 어느 PC로 쓸지 골라 줘.');
  if (s.error) return row('fail', `우편함에 연결하지 못했어: ${s.error}`, '팀 폴더나 사내 저장소의 연결과 쓰기·지우기 권한을 확인해 줘. 이어지면 밀린 것을 스스로 보내.');
  return row('ok', `${s.at ? '우편함과 맞춤' : '곧 처음으로 맞춰'}${s.waiting ? ` · 내 답을 기다리는 질문 ${s.waiting}개` : ''}${s.autostart ? '' : ' · PC를 켤 때 CE몽이 함께 켜지지 않아 그동안은 답하지 못해'}`);
}
module.exports = { checkPeers };
