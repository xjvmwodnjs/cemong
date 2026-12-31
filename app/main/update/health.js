'use strict';
// 진단의 "자동 업데이트" 줄. 새로 확인하지 않고 이미 아는 것만 말한다.
function checkUpdate(s) {
  if (!s?.installed) return { status: 'skip', detail: '설치해서 쓰는 CE몽이 아니라 스스로 갈아입지 않아.' };
  if (!s.hasKey) return { status: 'skip', detail: '우리 팀은 아직 자동 업데이트를 쓰지 않아. 새 버전은 말풍선으로 알려 줘.' };
  if (!s.auto) return { status: 'skip', detail: `지금 버전 ${s.version}. 자동으로 갈아입기를 꺼 뒀어.` };
  if (s.phase === 'gaveUp') return { status: 'warn', detail: `새 버전 ${s.next?.version || ''}이 이 PC에서 켜지지 않아 쓰던 버전 ${s.version} 그대로야.`, fix: '팀의 CE몽 담당에게 이 결과를 보내 줘. 다음 새 버전은 다시 받아 봐.' };
  if (s.problem) return { status: 'warn', detail: s.problem, fix: '팀 폴더나 저장 서버에 연결되는지 봐 줘. 한 시간 안에 다시 해 봐.' };
  if (s.phase === 'ready') return { status: 'ok', detail: `새 버전 ${s.next.version} 준비 끝. 자리를 비우면 갈아입어.` };
  return { status: 'ok', detail: `지금 버전 ${s.version}. ${s.phase === 'latest' ? '새 버전이 나오면 스스로 갈아입어.' : `새 버전 ${s.next?.version || ''}을 받을 차례를 기다리는 중.`}` };
}
module.exports = { checkUpdate };
