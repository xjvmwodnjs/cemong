'use strict';
// 내 PC 자료의 보존 기간(설정 app.keepDays, 0이면 지우지 않음). 오래된 자료·대화·끝낸 할 일·업무 이력만 지운다.
// 아직 열려 있는 할 일과 내가 가르쳐 준 것(말투, 선호, 사실)은 오래돼도 남긴다.
function expire(run, now, days) {
  if (!(days > 0)) return 0;
  const before = new Date(now.getTime() - days * 86400000).toISOString();
  return run('DELETE FROM feeds WHERE createdAt < ?', before).changes
    + run('DELETE FROM chat WHERE createdAt < ?', before).changes
    + run("DELETE FROM todos WHERE status = 'done' AND COALESCE(doneAt, createdAt) < ?", before).changes
    + run("DELETE FROM memories WHERE category = 'work' AND createdAt < ?", before).changes;
}
module.exports = { expire };
