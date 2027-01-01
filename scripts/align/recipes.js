'use strict';
// 많이 쓰는 제품의 본보기 연결. 공개된 제품 문서를 보고 적은 것이라 사내에 깔린 판과 다를 수 있다. 붙인 뒤 work.cmd try로 꼭 확인한다.
// 주소와 로그인은 맞춤표에서 받는다. extra는 "쓸 기능"에 이름을 적었을 때만 넣는 것(부를 때마다 승인).
const text = (description, more = {}) => ({ type: 'string', description, ...more });
const count = (max) => ({ type: 'integer', description: `한 번에 받을 개수(최대 ${max})`, maximum: max });
const args = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const get = (name, description, path, query, parameters, more = {}) => ({ name, description, risk: 'read', method: 'GET', path, ...(query ? { query } : {}), parameters, ...more });
const WORD = '찾을 낱말. 따옴표 없이 적는다';

const MAIL_FIELDS = 'id,subject,from,receivedDateTime,webLink';
const GRAPH = {
  mail: {
    test: '/v1.0/me/messages', headers: { Prefer: 'outlook.body-content-type="text"' },
    tools: [
      get('list', '받은 메일 목록을 새것부터 본다', '/v1.0/me/messages', { $filter: 'receivedDateTime ge {since}', $orderby: 'receivedDateTime desc', $select: MAIL_FIELDS, $top: '{limit}', $skip: '{skip}' }, args({ since: text('이 시각 뒤에 받은 메일. 2026-01-05T09:00:00Z 모양'), limit: count(50), skip: { type: 'integer', description: '건너뛸 개수' } }, ['since']), { pick: 'value' }),
      get('search', '메일을 낱말로 찾는다', '/v1.0/me/messages', { $search: '"{word}"', $select: MAIL_FIELDS, $top: '{limit}' }, args({ word: text(WORD), limit: count(25) }, ['word']), { pick: 'value' }),
      get('read', '메일 한 통의 본문을 읽는다', '/v1.0/me/messages/{id}', { $select: `${MAIL_FIELDS},toRecipients,body` }, args({ id: text('목록에서 본 메일 id') }, ['id']))
    ],
    extra: [{ name: 'send', description: '메일을 보낸다', risk: 'external', method: 'POST', path: '/v1.0/me/sendMail', body: { message: { subject: '{subject}', body: { contentType: 'Text', content: '{text}' }, toRecipients: [{ emailAddress: { address: '{to}' } }] } }, parameters: args({ to: text('받는 사람의 메일 주소 하나'), subject: text('제목'), text: text('본문') }, ['to', 'subject', 'text']) }],
    sync: { from: 'list', args: { since: '{since}', limit: 20 }, items: 'value', map: { id: 'id', title: 'subject', from: 'from.emailAddress.name', at: 'receivedDateTime', url: 'webLink' }, detail: { from: 'read', args: { id: '{id}' }, map: { text: 'body.content' } }, page: { arg: 'skip', start: 0, step: 20 } }
  },
  event: {
    headers: { Prefer: 'outlook.timezone="Korea Standard Time"' },
    tools: [get('list', '기간 안의 내 일정을 본다', '/v1.0/me/calendarView', { startDateTime: '{from}', endDateTime: '{to}', $orderby: 'start/dateTime', $select: 'id,subject,start,end,location,attendees,webLink', $top: '{limit}' }, args({ from: text('시작 시각. 2026-01-05T00:00:00Z 모양'), to: text('끝 시각'), limit: count(100) }, ['from', 'to']), { pick: 'value' })],
    sync: { from: 'list', args: { from: '{todayIso}', to: '{nextweekIso}', limit: 100 }, items: 'value', map: { id: 'id', title: 'subject', start: 'start.dateTime', end: 'end.dateTime', place: 'location.displayName', url: 'webLink' } }
  }
};
const CONFLUENCE = {
  test: '/rest/api/user/current',
  tools: [
    get('search', '위키 문서를 낱말로 찾는다. 새로 고친 것부터', '/rest/api/content/search', { cql: 'type=page and text ~ "{word}" order by lastmodified desc', limit: '{limit}', expand: 'space,version' }, args({ word: text(WORD), limit: count(25) }, ['word']), { pick: 'results' }),
    get('read', '위키 문서 하나의 본문을 읽는다', '/rest/api/content/{id}', { expand: 'body.view,space,version' }, args({ id: text('search에서 본 문서 id') }, ['id']))
  ]
};
const ISSUE_FIELDS = 'summary,status,priority,assignee,updated,duedate';
const JIRA = {
  test: '/rest/api/2/myself',
  tools: [
    get('mine', '내가 맡은 끝나지 않은 이슈를 본다', '/rest/api/2/search', { jql: 'assignee = currentUser() and resolution = Unresolved order by updated desc', fields: ISSUE_FIELDS, maxResults: '{limit}' }, args({ limit: count(50) }), { pick: 'issues' }),
    get('search', '이슈를 낱말로 찾는다. 새로 고친 것부터', '/rest/api/2/search', { jql: 'text ~ "{word}" order by updated desc', fields: ISSUE_FIELDS, maxResults: '{limit}' }, args({ word: text(WORD), limit: count(50) }, ['word']), { pick: 'issues' }),
    get('changed', '내가 맡은 이슈 가운데 그날 뒤에 바뀐 것을 본다', '/rest/api/2/search', { jql: 'assignee = currentUser() and updated >= "{since}" order by updated desc', fields: `${ISSUE_FIELDS},description`, maxResults: '{limit}', startAt: '{start}' }, args({ since: text('날짜. 2026-01-05 모양'), limit: count(50), start: { type: 'integer', description: '건너뛸 개수' } }, ['since']), { pick: 'issues' }),
    get('read', '이슈 하나의 내용과 댓글을 읽는다', '/rest/api/2/issue/{key}', { fields: `${ISSUE_FIELDS},description,comment` }, args({ key: text('이슈 번호. ABC-123 모양') }, ['key']))
  ],
  extra: [{ name: 'comment', description: '이슈에 댓글을 단다', risk: 'external', method: 'POST', path: '/rest/api/2/issue/{key}/comment', body: { body: '{text}' }, parameters: args({ key: text('이슈 번호'), text: text('댓글 내용') }, ['key', 'text']), confirm: 'id' }],
  sync: { from: 'changed', args: { since: '{sinceDate}', limit: 20 }, items: 'issues', map: { id: 'key', title: 'fields.summary', text: 'fields.description', at: 'fields.updated' }, page: { arg: 'start', start: 0, step: 20 } }
};

// 방식과 구역의 종류로 본보기를 고른다. 없으면 null.
function recipeFor(way, kind) {
  if (way === 'Microsoft Graph') return GRAPH[kind] || null;
  return { Confluence: CONFLUENCE, Jira: JIRA }[way] || null;
}

// 과제 장부 저장소의 길은 정해져 있다(specs/ledger-storage.json). 서버가 이 모양을 따르면 주소만 바꾸면 된다.
const whole = { type: 'integer' };
const LEDGER = [
  { ...get('segments', '파일 목록', '/segments', { from: '{from}', page: '{page}' }, args({ from: { type: 'string' }, page: { type: 'string' } })) },
  { ...get('read', '파일 읽기', '/segment', { name: '{name}', from: '{from}', limit: '{limit}' }, args({ name: { type: 'string' }, from: whole, limit: whole })) },
  { name: 'append', description: '파일 끝에 붙이기', risk: 'external', method: 'POST', path: '/segment/append', body: { name: '{name}', at: '{at}', text: '{text}' }, parameters: args({ name: { type: 'string' }, at: whole, text: { type: 'string' } }) },
  { name: 'replace', description: '파일 바꾸기', risk: 'external', method: 'POST', path: '/segment/replace', body: { name: '{name}', tag: '{tag}', text: '{text}' }, parameters: args({ name: { type: 'string' }, tag: { type: 'string' }, text: { type: 'string' } }) },
  { ...get('info', '팀 설정 읽기', '/info', null, args({})) },
  { name: 'save_info', description: '팀 설정 쓰기', risk: 'external', method: 'POST', path: '/info', body: { text: '{text}' }, parameters: args({ text: { type: 'string' } }) },
  // 동료 CE몽끼리 묻고 답하는 우편함(mail), 팀 폴더 없이 이슈와 팀 지식을 두는 게시판(board), 조직별로 나눠 보기(org). 과제 장부만 쓸 때는 없어도 된다.
  { name: 'mail', description: '동료 우편함', risk: 'external', method: 'POST', path: '/mail', body: { do: '{do}', id: '{id}', name: '{name}', text: '{text}' }, parameters: args({ do: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' } }) },
  { name: 'board', description: '팀 게시판', risk: 'external', method: 'POST', path: '/board', body: { do: '{do}', shelf: '{shelf}', name: '{name}', text: '{text}' }, parameters: args({ do: { type: 'string' }, shelf: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' } }) },
  { name: 'org', description: '조직별로 나눠 보기', risk: 'external', method: 'POST', path: '/org', body: { do: '{do}', id: '{id}', name: '{name}', text: '{text}' }, parameters: args({ do: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, text: { type: 'string' } }) }
];
module.exports = { recipeFor, LEDGER };
