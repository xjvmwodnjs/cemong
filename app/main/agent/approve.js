'use strict';
/* 물어보는 정도(설정 approval.mode, docs/SECURITY.md). 사람이 고른 만큼만 카드를 건너뛴다.
     ask    지금까지처럼 바꾸는 일마다 묻는다
     smart  중요한 것만 묻는다. 이 PC 안에서 끝나고 되돌릴 수 있는 일(파일 고치기·저장, 클립보드, 창 읽기)은 바로 한다
     auto   알아서 한다. 팀에 올리기, 명령, 창 맡기도 바로 한다
   어느 것이든 그대로 묻는 것(must): 버리기, 위험 표시가 붙은 명령, 저절로 실행되는 파일 고치기, 꺼 둔 기능 켜기, 동료에게 보여도 되는지, 웹에서 마지막 단추.
   남이 쓴 글(메일, 웹, 창)을 읽은 뒤에는 그 글이 시킨 일일 수 있어, 밖으로 나가거나 명령을 돌리는 일은 auto여도 묻는다.
   다만 읽은 곳과 같은 자리에서 이어 하는 일(맡은 폴더를 읽고 거기서 명령, 그 사이트를 읽고 그 사이트에 등록)은 이어서 한다.
   보내기, 결재, 삭제 단추는 여기까지 오지도 않는다. 사람이 직접 누른다(computer/guard.js, web/steps.js). */
const LIGHT = new Set(['read', 'personal', 'sensitive', 'write']);

// 남의 글을 어디서 읽었는지 적어 둔다: folder(맡은 폴더), web:주소(그 사이트), 그 밖의 도구 갈래. 모르면 '?'이고 어디와도 같지 않다
function readOutside(ctx, from = '?') {
  ctx.readFrom ||= new Set(ctx.tainted ? ['?'] : []);
  ctx.readFrom.add(from);
  ctx.tainted = true;
}
const readMarks = (ctx) => (ctx.tainted ? { tainted: true, from: [...(ctx.readFrom || ['?'])] } : {});

function freely(mode, tool, view, ctx) {
  if (!['smart', 'auto'].includes(mode) || ctx.unattended || !ctx.asked || view.must === true) return false;
  if (ctx.tainted && (ctx.opened === true || ctx.careful?.() === true)) return false;
  const own = !ctx.tainted || [...(ctx.readFrom || ['?'])].every((from) => from !== '?' && from === (view.home ?? tool.capability));
  if (LIGHT.has(tool.risk) && !tool.source) return own || tool.confirmAfterReading !== true;
  return mode === 'auto' && own;
}
module.exports = { freely, readOutside, readMarks };
