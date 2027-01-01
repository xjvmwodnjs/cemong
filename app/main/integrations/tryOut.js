'use strict';
// 연결을 맞추는 동안 쓰는 점검(work.cmd try). 켜 둔 읽기 도구를 한 번 부르고, 값 대신 모양만 보여준다.
const { shape } = require('./shape');
const { allGone } = require('./transport');
const { fitSync } = require('./fit');
const { tryLlm, llmLines } = require('./tryLlm');
const { tryImage } = require('./tryImage');

const LIMIT_MS = 60000;

async function look({ integrations, sync, config, llm, sight, spec }) {
  const { name, args } = JSON.parse(Buffer.from(spec, 'base64url').toString('utf8'));
  if (name === 'lead') return lookLead(integrations);
  if (name.startsWith('ledger:')) return lookLedger({ integrations, config, name: name.slice(7), args });
  if (['llm', 'image'].includes(name)) {
    const items = name === 'llm' ? await tryLlm({ llm }) : [await tryImage({ sight })];
    return { ok: items.every((i) => i.status !== 'fail'), lines: args?.raw ? [`LLM ${JSON.stringify(items)}`] : llmLines(items) }; // landing.cmd는 이 줄을 읽는다
  }
  const signal = AbortSignal.timeout(LIMIT_MS);
  if (name.startsWith('fit:')) {
    const { ok, rule, lines } = await fitSync({ integrations, id: name.slice(4), ...args, signal });
    return { ok, lines: [...lines, ...(rule ? [`SYNC ${JSON.stringify(rule)}`] : [])] }; // align.cmd가 이 줄을 읽어 저장한다
  }
  if (name.startsWith('sync:')) {
    const r = await sync.preview(name.slice(5), signal);
    if (!r.fields) return { ok: false, lines: [`막힘: ${r.error}`] };
    return { ok: r.ok, lines: [`${r.label}: 목록 ${r.total}개, 살펴본 것 ${r.looked}개`, ...r.fields.map((f) => `  ${f.name.padEnd(8)} ${f.filled}개에 값이 있음`), r.total ? (r.ok ? '좋아! 설정 → 사내 연결에서 자동으로 가져오기를 켜면 돼.' : `막힘: ${r.error}`) : '목록이 비어 있어. 자료가 있는 때에 다시 해 봐.', ...(r.note ? [`알아 둘 것: ${r.note}`] : [])] };
  }
  const r = await integrations.readRaw(name, args || {}, { signal });
  if (!r.ok && r.status) return { ok: false, lines: [`막힘: ${r.error} (서버가 준 번호 ${r.status})`, `보낸 값의 이름: ${Object.keys(args || {}).join(', ') || '없음'}`, `이 도구의 값: ${r.values || '없음'}`,
    r.status === 404 ? '주소가 틀렸거나 그 번호의 자료가 없는 것일 수 있어. 목록에서 본 진짜 번호로 불러 봐.' : '값의 이름과 모양(날짜 적는 법, 최대 개수)을 API 문서와 견줘 봐.'] };
  if (!r.ok) return { ok: false, lines: [`막힘: ${r.error}`, ...(/꼭 필요한 값/.test(r.error) ? [`이렇게 불러: work.cmd try ${name} 이름=값 이름=값`] : [])] };
  // pick은 대화에서 AI가 볼 부분만 줄인다. 자동 수집과 기능은 여기 보이는 전체를 받는다.
  return { ok: true, lines: ['결과의 모양 (내용은 보여주지 않아)', ...shape(r.value).map((l) => `  ${l}`), ...(name.startsWith('api_') ? ['자동 수집(sync)의 items, map, page는 이 모양의 맨 위부터 적으면 돼.'] : [])] };
}

// 과제 장부가 사내 API에 있을 때 ledger.cmd가 부른다. 비밀값은 앱만 열 수 있어 앱 안에서 돈다.
async function lookLedger({ integrations, config, name, args }) {
  const { createLedgerAdmin } = require('../ledger/admin');
  const { openStorage } = require('../ledger/storage');
  const info = integrations.ledger.info();
  if (!info) return { ok: false, lines: ['막힘: 과제 장부로 쓰는 연결이 없어. connections.json에 for: "ledger"인 연결을 넣어 줘(보기: connections.example.json의 team_ledger).'] };
  if (!info.ready) return { ok: false, lines: [`막힘: ${info.error}`] };
  const call = (n, a) => integrations.ledger.call(n, a);
  const storage = openStorage({ kind: 'api', call, where: info.label });
  return createLedgerAdmin({ storage, getConfig: config.get, policy: config.policy, also: () => beside(call) }).run(name, args);
}

// handover.cmd가 부른다. 관리자에게만 서버가 답하는 "내가 없어도 돌아갈까?"의 표. 인계서가 이 줄을 읽는다
async function lookLead(integrations) {
  const info = integrations.ledger.info();
  if (!info?.ready) return { ok: false, lines: ['막힘: 저장 서버에 이어져 있지 않아.'] };
  const { gaps } = require('../ledger/lead');
  const ask = (what) => integrations.ledger.call('org', { do: what, id: '', name: '', text: '' });
  const [me, state] = [await ask('me'), await ask('state')];
  const names = new Map((me.units || []).map((u) => [u.id, u.name]));
  return { ok: true, lines: [`LEAD ${JSON.stringify(gaps(state, { label: (id) => names.get(id) || '' }).map(({ how, title, text }) => ({ how, title, text })))}`] };
}

// 과제 기록과 같은 서버에 두는 나머지. 없어도 과제 기록은 되므로 실패로 치지 않는다.
async function beside(call) {
  const { openPost } = require('../peers/post');
  const { createBoardCall } = require('../team/shelf-api');
  const post = await openPost({ kind: 'api', call }).check();
  const ask = (what, more) => createBoardCall(call)(what, more).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.status === 400 && what === 'part' ? '서버가 옛 판이야. 서버의 폴더를 새 판으로 바꾸고 다시 켜 줘.' : e.message }));
  const [board, part] = [await ask('about'), await ask('part', { name: '0'.repeat(64), text: '0' })];
  const org = await Promise.resolve().then(() => call('org', { do: 'me', id: '', name: '', text: '' })).then((r) => (r?.on ? `켜짐(조직 ${r.units?.length || 0}개). 각자 볼 수 있는 것만 서버가 내줘.` : '꺼짐. 모두가 모두의 기록을 봐.'), () => '안 됨. 모두가 모두의 기록을 봐. 나누려면 사내 Flask 서버의 새 판과 새로 만든 연결이 있어야 해.');
  return [...[['동료와 묻고 답하기(우편함)', post], ['이슈와 팀 지식(게시판)', board], ['새 버전 나눠 주기(자동 업데이트)', part]].map(([label, r]) => (r.ok ? `${label}: 됨` : `${label}: 아직 안 됨. ${r.error} 과제 기록은 이것 없이도 돼.`)), `조직별로 나눠 보기: ${org}`];
}

async function tryOut({ app, ...rest }) {
  let out;
  try { out = await look(rest); } catch (e) { out = { ok: false, lines: [`막힘: ${e.name === 'TimeoutError' ? '1분 안에 답이 없어.' : e.message}`] }; }
  console.log(out.lines.join('\n'));
  // app.exit는 정리 과정을 건너뛰므로, 켜 둔 실행형 MCP와 통신을 먼저 닫는다.
  try { rest.sync.close?.(); rest.integrations.close(); await Promise.race([allGone(), new Promise((r) => setTimeout(r, 3000))]); } catch { /* 끝내는 중이다 */ }
  app.exit(out.ok ? 0 : 1);
}
module.exports = { tryOut, look, beside };
