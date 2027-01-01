'use strict';
// 인계서 한 장(인쇄할 수 있는 HTML). 개발을 모르는 사람이 먼저 읽는다. 명령과 파일 이름은 마지막에만 나온다.
const { NOTES } = require('./facts');
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const code = (v) => `<code>${esc(v)}</code>`;
const list = (items) => (items.length ? `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '');
const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const MARK = { bad: '먼저 할 것', warn: '챙길 것', hand: '눈으로 볼 것', ok: '됐음' };
const checks = (items) => `<div class="checks">${items.map((i) => `<div class="c ${esc(i.how)}"><b>${MARK[i.how] || ''}</b><div><strong>${esc(i.title)}</strong><p>${esc(i.text)}</p></div></div>`).join('')}</div>`;
const day = (d) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
const KIND = { api: 'API', mcp: 'MCP', db: 'DB' };

const WHEN = [
  ['새로 온 사람이 있어요', '설치 폴더의 install.cmd를 한 번 열게 해요. 그 사람이 CE몽에게 "우리 파트에 들어가고 싶어"라고 하면 파트장에게 신청이 가요.'],
  ['사람이 떠나요', '팀 보관함 → 관리에서 "후임에게 넘기기"를 해요. 기록은 그대로 남고 새 사람이 이어받아요.'],
  ['관리자가 아무도 없어요', `서버가 있는 곳에서 ${code('python serve.py admin code')}를 하면 관리자가 되는 코드가 나와요. 그 코드를 새 관리자의 CE몽 대화창에 붙여 넣어요.`],
  ['모두의 팀 보관함이 안 돼요', '서버가 꺼진 것일 때가 많아요. 아래 "서버를 껐다 켜는 법"대로 다시 켜요. 그사이 적은 것은 각자의 PC에 남아 있다가 저절로 올라가요.'],
  ['기록이 이상하거나 사라졌어요', `서버를 끄고 ${code('python serve.py restore')}를 하면 되돌릴 수 있는 날짜가 나와요. 과제 기록, 자리와 관리자 명단 모두 날마다 저절로 백업돼요.`],
  ['새 버전이 나간 뒤 이상해요', `${code('release.cmd back')}을 하면 갈아입은 사람도 전 버전으로 돌아가요. 급하면 ${code('release.cmd stop')}으로 먼저 멈춰요.`],
  ['AI가 답하지 않아요', '사내 AI가 바뀌었거나 멈춘 것일 수 있어요. CE몽의 설정 → AI에서 다른 모델을 골라요. 모델 이름은 그때그때 사내 목록에서 가져와요.'],
  ['연결한 회사 시스템이 바뀌었어요', `사내 AI에게 이 폴더를 열어 주고 "연결이 바뀌었어, 고쳐 줘"라고 해요. 손으로는 ${code('connections.json')}이나 서버의 ${code('systems.json')}을 고쳐요.`],
  ['고장이 났는데 어디인지 모르겠어요', `사내 AI에게 이 폴더를 열어 주고 증상을 말해요. 밖의 개발자에게 알리려면 ${code('core.cmd report')}가 회사 정보 없이 한 장을 만들어 줘요.`]
];
const FIRST = [
  '이 문서를 끝까지 읽고, 빈칸을 떠나는 사람과 함께 채웠다',
  '이 폴더(또는 사본)를 내 PC에서 열 수 있다',
  `${code('run.cmd')}로 CE몽을 켜 봤다`,
  `${code('test.cmd')}를 돌려 모두 통과하는 것을 봤다`,
  '서버를 직접 한 번 껐다 켜 봤다',
  '팀 보관함 → 관리가 보인다(내가 관리자다)',
  `${code('release.cmd key')}로 내 열쇠를 만들고, 전 담당자가 믿도록 더해 줬다`,
  `${code('release.cmd go --share=0')}으로 아무에게도 안 가는 새 버전을 내가 직접 내보내 봤다`,
  '사내 AI에게 이 폴더를 열어 주고 "이 폴더가 무엇인지 알려 줘"라고 물어봤다'
];

function page(f, { gaps, served = null }) {
  const { kit, own, team, links, server, release, memo } = f; const todo = [...gaps, ...(served || [])].filter((g) => g.how !== 'ok'); const good = [...gaps, ...(served || [])].filter((g) => g.how === 'ok');
  todo.sort((a, b) => ['bad', 'warn', 'hand'].indexOf(a.how) - ['bad', 'warn', 'hand'].indexOf(b.how));
  const where = [
    ['CE몽 개발 키트', code(f.root), '틀과 사내에서 만든 것. 이 문서를 만든 폴더'],
    ['키트의 사본', memo.copy ? `${code(memo.copy.to)}<br>${esc(memo.copy.at.slice(0, 10))}, ${esc(memo.copy.version)}` : '<em>아직 없음</em>', '이 PC가 없어져도 이어 갈 수 있게'],
    ['함께 보는 과제 기록', team.store === 'api' ? `저장 서버${team.server ? ` ${code(team.server)}` : ''}` : team.dir ? `공유 폴더 ${code(team.dir)}` : '<em>안 정함</em>', '모두의 팀 보관함이 여기에 쌓임'],
    ...(server ? [['서버의 저장 폴더', code(server.dataDir || '안 정함'), `${esc(server.kind)}, 들어오는 방법: ${({ token: '사람마다 키', proxy: '회사 로그인', app: '서버 앱의 로그인', none: '확인하지 않음' })[server.login] || esc(server.login)}`], ['기록의 백업', server.backupDir ? code(server.backupDir) : '<em>안 정함</em>', '날마다 저절로']] : []),
    ['새 버전을 보내는 곳', release.to ? code(release.to) : '<em>안 정함</em>', release.live ? `지금 나와 있는 것 ${esc(release.live.version)} (번호 ${esc(release.live.number)})` : '아직 내보낸 것을 보지 못함'],
    ['새 버전에 서명하는 열쇠', release.keys ? `${release.keys}개: ${esc(release.labels.join(', '))}` : '<em>없음</em>', `이 PC에는 ${release.mine ? '있음' : '없음'}. 비밀 열쇠는 각 담당자의 PC에만 있고 암호로 잠겨 있음`]
  ];
  const made = [
    own.features.length && `사내 기능 ${own.features.length}개: ${own.features.map((x) => esc(x.label)).join(', ')}`, own.packs.length && `업무 묶음 ${own.packs.length}개: ${own.packs.map(esc).join(', ')}`, own.crm && `업무 시스템 연결: ${esc(own.crm)}`,
    own.words && `우리 팀 낱말 ${own.words}개`, own.jobs && `팀이 함께 쓰는 외운 일 ${own.jobs}개`, own.places && `팀이 자주 가는 웹 ${own.places}곳`, own.cards && `사내에서 만든 작업 카드 ${own.cards}장`
  ].filter(Boolean);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>CE몽 인계서 ${day(f.now)}</title><style>
:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f3f4f7;color:#22252b;font:15px/1.65 "Malgun Gothic","맑은 고딕",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:900px;margin:24px auto;background:#fff;padding:48px 56px;border-radius:14px}h1{font-size:30px;margin:0 0 6px}h2{font-size:20px;margin:44px 0 10px;padding-top:18px;border-top:1px solid #e3e5ea}h3{font-size:16px;margin:24px 0 6px}p{margin:6px 0}.sub{color:#666b76}
table{width:100%;border-collapse:collapse;margin:10px 0}th,td{text-align:left;vertical-align:top;padding:9px 10px;border-bottom:1px solid #e6e8ed}th{font-size:13px;color:#666b76;font-weight:600}code{font:13px/1.5 Consolas,"D2Coding",monospace;background:#f1f2f5;padding:1px 5px;border-radius:5px}em{color:#b3261e;font-style:normal}
.lead{background:#f6f4ff;border-radius:12px;padding:16px 20px;margin:18px 0}.checks{display:grid;gap:8px}.c{display:grid;grid-template-columns:88px 1fr;gap:12px;padding:12px 14px;border-radius:10px;background:#f7f8fa}.c p{margin:2px 0 0;color:#4b505b;font-size:14px}.c b{font-size:13px;padding-top:2px}.bad{background:#fdeeed}.bad b{color:#b3261e}.warn{background:#fff6e0}.warn b{color:#8a5a00}.ok b{color:#1d7a46}.hand b{color:#4b505b}
.blank{min-height:34px;border-bottom:1px solid #9aa0ad}.boxes{list-style:none;padding:0}.boxes li{padding:7px 0 7px 32px;position:relative;border-bottom:1px solid #eef0f4}.boxes li::before{content:"";position:absolute;left:2px;top:11px;width:16px;height:16px;border:1.5px solid #7d8390;border-radius:4px}
@media print{body{background:#fff;font-size:12.5px}main{margin:0;padding:0;max-width:none}h2{break-after:avoid}tr,.c,li{break-inside:avoid}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
</style></head><body><main>
<h1>CE몽 인계서</h1><p class="sub">${day(f.now)}에 저절로 만듦 · CE몽 ${esc(kit.version)}${kit.print ? ` · 틀의 지문 ${esc(kit.print)}` : ''}</p>
<div class="lead"><strong>CE몽은 팀원 저마다의 PC에서 도는 AI 비서예요.</strong> 과제와 이슈 기록은 모두가 함께 보는 저장소에 글로 쌓이고, 조직(과제담당자, 파트, 그룹, 팀)에 따라 볼 수 있는 만큼 보여요. 평소에는 손댈 일이 거의 없어요. 이 문서에는 <strong>무엇이 어디에 있고, 무슨 일이 생기면 무엇을 하면 되는지</strong>만 적혀 있어요.</div>
<p class="sub">비밀번호와 열쇠, 과제 내용은 이 문서에 없어요. 사람 이름도 적지 않아요. 사정이 바뀌면 <code>handover.cmd</code>를 다시 열어 새로 만들어요.</p>
<h2>1. 지금 챙길 것</h2>${todo.length ? checks(todo) : '<p>비어 있는 곳이 없어요. 지금 넘겨도 돼요.</p>'}${served ? '' : '<p class="sub">조직장과 관리자 자리는 CE몽의 팀 보관함 → 관리에 있는 "내가 없어도 돌아갈까?"에서 봐요.</p>'}${good.length ? `<h3>잘되어 있는 것</h3>${list(good.map((g) => `${esc(g.title)} <span class="sub">${esc(g.text)}</span>`))}` : ''}
<h2>2. 무엇이 어디에 있나</h2>${table(['무엇', '어디', '설명'], where.map(([a, b, c]) => [esc(a), b, c]))}
<h3>이어 둔 회사 시스템</h3>${links.length || server?.systems.length ? table(['이름', '방식', '들어가는 열쇠'], [...links.map((l) => [`${esc(l.label)}${l.target ? `<br><span class="sub">${esc(l.target)}</span>` : ''}`, KIND[l.kind] || esc(l.kind), l.each ? '사람마다 자기 것을 설정에 넣음' : '따로 없음']), ...(server?.systems || []).map((s) => [esc(s), '서버에서 이어 줌', '서버에 하나. 사람마다 넣지 않음'])]) : '<p>아직 없어요.</p>'}
<h3>사내에서 만든 것</h3>${list(made) || '<p>아직 없어요. 틀만 쓰고 있어요.</p>'}${kit.fixes.length ? `<h3>사내에서 급히 고친 틀</h3><p class="sub">새 틀을 넣어도 저절로 다시 얹어요.</p>${list(kit.fixes.map((x) => `${esc(x.why)} <span class="sub">${x.files.map(esc).join(', ')}</span>`))}` : ''}
<p>쓰는 AI: ${esc(f.policy.ai)}</p>
<h2>3. 사람만 아는 것</h2>${table(['무엇', '내용'], NOTES.map(([k, hint]) => [`<strong>${esc(k)}</strong><br><span class="sub">${esc(hint)}</span>`, memo.notes[k] ? esc(memo.notes[k]) : '<div class="blank"></div>']))}
<h2>4. 이런 일이 생기면</h2>${table(['일', '할 것'], WHEN.map(([a, b]) => [`<strong>${esc(a)}</strong>`, b]))}
<h2>5. 이어받는 사람의 첫날</h2><p>아홉 가지를 직접 해 보면 혼자서도 돌볼 수 있어요. 떠나는 사람이 아직 있을 때 함께 하는 것이 가장 좋아요.</p><ul class="boxes">${FIRST.map((x) => `<li>${x}</li>`).join('')}</ul>
<h2>6. 더 알고 싶을 때</h2>${list([`떠나는 사람이 할 일, 밖의 개발자가 없을 때, 열쇠를 잃었을 때: ${code('docs/HANDOVER.md')}`, `새 버전 내보내기: ${code('docs/UPDATE.md')}`, `서버: ${code(server?.dir === 'server' ? 'docs/SERVER.md' : 'docs/FLASK.md')}`, `조직과 관리자: ${code('docs/ORG.md')}`, `사내에서 기능 더하기: ${code('docs/SITE.md')}, ${code('docs/WORKER.md')}`])}
</main></body></html>\n`;
}
module.exports = { page, WHEN, FIRST };
