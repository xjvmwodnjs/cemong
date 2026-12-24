'use strict';
// 회의 자료를 만들 때마다 이슈를 엑셀에 한 칸씩 옮겨 적는다.

const HEADER = ['고객', '제목', '상태', '급함', '다음 할 일', '기한', '만든 날'].join('\t');
const STATUS_LABEL = { open: '열림', waiting: '기다림', closed: '닫힘' };
const SEVERITY_LABEL = { high: '급함', mid: '보통', low: '낮음' };
const SEVERITY_RANK = { high: 0, mid: 1, low: 2 };

function cleanCell(value) {
  const text = String(value ?? '').replace(/\r\n|\r|\n|\t/g, ' ').trim();
  if (!text) return '';
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function sortIssues(list) {
  return [...list].sort((a, b) => {
    const sr = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (sr !== 0) return sr;
    return String(a.customer || '').localeCompare(String(b.customer || ''), 'ko');
  });
}

function buildTable(list, ctx) {
  const rows = sortIssues(list).map((i) => [
    cleanCell(i.customer),
    cleanCell(i.title),
    cleanCell(STATUS_LABEL[i.status] || i.status),
    cleanCell(SEVERITY_LABEL[i.severity] || i.severity),
    cleanCell(i.nextAction),
    cleanCell(i.due ? (ctx.days.key(i.due) || i.due) : ''),
    cleanCell(i.createdAt ? ctx.days.key(i.createdAt) : '')
  ].join('\t'));
  return [HEADER, ...rows].join('\n');
}

function mondayKey(ctx) {
  const wd = ctx.days.weekday();
  const offset = wd === 0 ? 6 : wd - 1;
  return ctx.days.add(-offset);
}

const BUTTONS = [
  { id: 'open', label: '열린 것' },
  { id: 'week', label: '이번 주' }
];

module.exports = {
  id: 'issue-table', label: '이슈를 표로 복사', on: true, needs: ['team'],
  about: '팀 이슈를 엑셀에 바로 붙여 넣을 수 있는 표로 복사해 줘.',
  cards: [
    {
      id: 'make', order: 95,
      async build(ctx) {
        const all = (await ctx.team.issues({})) || [];
        if (!all.length) return null;
        const openCount = all.filter((i) => i && i.status !== 'closed').length;
        return {
          title: '이슈 표',
          text: ctx.speak(
            '열린 이슈가 {n}건 있어. 필요한 표를 골라 복사해 봐.|열린 이슈가 {n}건 있어요. 필요한 표를 골라 복사해 보세요.',
            { n: openCount }
          ),
          buttons: BUTTONS
        };
      }
    }
  ],
  actions: {
    async open(ctx) {
      const all = (await ctx.team.issues({})) || [];
      const list = all.filter((i) => i && i.status !== 'closed');
      if (!list.length) {
        return { text: ctx.speak('열린 이슈가 없어.|열린 이슈가 없어요.') };
      }
      return {
        card: {
          title: '열린 이슈 표',
          text: ctx.speak(
            '열린 이슈 {n}건을 표로 만들었어. 복사해서 엑셀에 붙여 넣어 봐.|열린 이슈 {n}건을 표로 만들었어요. 복사해서 엑셀에 붙여 넣어 보세요.',
            { n: list.length }
          ),
          copy: buildTable(list, ctx),
          buttons: BUTTONS
        }
      };
    },
    async week(ctx) {
      const all = (await ctx.team.issues({})) || [];
      const since = mondayKey(ctx);
      const list = all.filter((i) => {
        if (!i) return false;
        const created = i.createdAt ? ctx.days.key(i.createdAt) : '';
        const updated = i.updatedAt ? ctx.days.key(i.updatedAt) : '';
        return (created && created >= since) || (updated && updated >= since);
      });
      if (!list.length) {
        return { text: ctx.speak('이번 주에 올라오거나 바뀐 이슈가 없어.|이번 주에 올라오거나 바뀐 이슈가 없어요.') };
      }
      return {
        card: {
          title: '이번 주 이슈 표',
          text: ctx.speak(
            '이번 주 이슈 {n}건을 표로 만들었어. 복사해서 엑셀에 붙여 넣어 봐.|이번 주 이슈 {n}건을 표로 만들었어요. 복사해서 엑셀에 붙여 넣어 보세요.',
            { n: list.length }
          ),
          copy: buildTable(list, ctx),
          buttons: BUTTONS
        }
      };
    }
  }
};
