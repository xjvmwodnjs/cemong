(function (root) {
  'use strict';
  if (!root.CEmongMock || !root.cemong) return;
  const params = new URLSearchParams(root.location.search);
  const mode = params.get('news');
  const prompt = params.get('newsPrompt');
  if (prompt) root.addEventListener('load', () => root.CEmongMock.emit('chat:prefill', { text: prompt }), { once: true });
  const releases = [
    { id: 'core:0.23.0', version: '0.23.0', date: '2027-01-01', items: [
      { text: '새로 바뀐 일을 다시 볼 수 있어.', ask: '새로 바뀐 거 뭐야?' },
      { text: '웹에서 매일 확인하는 내용을 찾아올 수 있어.', ask: '열어 둔 게시판에서 오늘 공지를 찾아 줘' }
    ] },
    { id: 'site:0.23.0:2027-01-01', version: '0.23.0', date: '2027-01-01', site: true, items: [
      { text: '팀의 이번 주 일정과 맡은 일을 한 번에 볼 수 있어.', ask: '이번 주 팀 일정 알려 줘' }
    ] },
    { id: 'core:0.22.0', version: '0.22.0', date: '2027-01-01', items: [
      { text: '동료에게 알려 줘도 되는 자료를 정할 수 있어.', ask: '동료한테 뭐까지 보여?' }
    ] }
  ];
  const unread = new Set(['update', 'broken'].includes(mode) ? releases.map((r) => r.id) : []);
  root.cemong.update ||= {};
  Object.assign(root.cemong.update, {
    async news({ auto, withFeatures }) {
      const items = auto ? releases.filter((r) => unread.has(r.id)) : releases;
      const features = withFeatures && (!auto || items.length) ? (await root.cemong.features.news()).items.filter((n) => !auto || !n.seen) : [];
      return {
        ok: true, releases: items, unread: [...unread], features,
        problems: mode === 'broken' ? ['site/news.json의 2번째 소식: 판 번호, 날짜, 바뀐 일을 확인해 줘.'] : []
      };
    },
    async newsSeen(ids) { for (const id of ids) unread.delete(id); return { ok: true }; },
    async tryNote(text) {
      root.open('../chat/index.html?newsPrompt=' + encodeURIComponent(text), 'mock-release-chat');
    }
  });
})(window);
