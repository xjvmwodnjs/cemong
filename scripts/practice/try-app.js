'use strict';
// 연습 회사에 맞춘 진짜 앱을 켜서, 사람이 할 일(비밀값 넣기, 로그인, 연결 확인, 물어보기)을 화면이 쓰는 기능으로 대신해 본다.
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { readLlm } = require('../../work/lib/try');
const { getFreePort, cdpEval, waitForTarget, launchApp, quitApp, delay } = require('../app-drive');
const { PERSON, PHONE } = require('./systems');

const QUESTIONS = [
  ['메일', '받은 메일 목록 보여줘', '샘플 출하 일정'], ['위키', '위키에서 샘플 출하 절차 찾아줘', '샘플 출하 절차'],
  ['이슈', '열려 있는 고객 이슈 찾아줘', '외관 이상'], ['포털', '포털 공지 보여줘', '연말 휴무']
];

function start(root, { cdpPort, auto, ...more }) {
  const appData = path.join(root, 'AppData');
  const data = path.join(appData, 'CEmong');
  fs.mkdirSync(data, { recursive: true });
  if (auto) fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ user: { id: 'practice', name: '연습이', nickname: '연습이' }, app: { firstRunDone: true }, proactive: { enabled: false } }), 'utf8');
  // 저절로 도는 연습에서는 브라우저를 띄우지 않고 로그인 주소를 직접 따라간다.
  const before = auto ? ["shell.openExternal = async (url) => { if (!/^http:\\/\\/127\\.0\\.0\\.1:/.test(url)) return false; await fetch(url); return true; };"] : [];
  return launchApp({ dir: root, appData, localAppData: path.join(root, 'LocalAppData'), cdpPort, before, ...more });
}

// 앱을 껐다가 창 없이 다시 켜서 사내 LLM API를 점검한다(work.cmd try llm, landing.cmd --ai가 하는 일). 비밀값이 남아 있는지도 여기서 드러난다.
async function tryAi(root, step, name = 'llm') {
  const { child, output } = start(root, { auto: true, args: ['--try'], more: { CEMONG_TRY: Buffer.from(JSON.stringify({ name, args: { raw: true } })).toString('base64url') } });
  const done = await Promise.race([once(child, 'close').then(() => true), delay(60000, false, { ref: false })]);
  if (!done) await quitApp(child);
  for (const i of readLlm(output())) step(`사내 LLM API 점검: ${i.label}`, i.status !== 'fail', i.detail);
}

// 한 가지를 물어보고 끝까지 기다린다. 승인 카드가 뜨면 거절하고, 떴다는 것을 함께 알려 준다.
async function ask(page, text) {
  await cdpEval(page, `window.__off?.(); window.__done = null; window.__card = '';
    window.__off = window.cemong.on('chat:event', (e) => {
      if (e.type === 'approval') { window.__card = e.title; window.cemong.approval.respond(e.id, 'deny'); }
      if (['final', 'error', 'stopped'].includes(e.type)) window.__done = e;
    }); 0`);
  const sent = await cdpEval(page, `window.cemong.chat.send({ text: ${JSON.stringify(text)}, session: 'main' })`);
  if (!sent?.ok) return { error: sent?.error || '보내지 못했어요' };
  for (let i = 0; i < 150; i += 1) {
    const { done: e, card } = await cdpEval(page, '({ done: window.__done, card: window.__card })');
    if (e) return e.type === 'final' ? { text: e.content || '', card } : { error: e.message || e.type, card };
    await delay(200);
  }
  return { error: '30초 안에 답이 오지 않았어요' };
}

async function tryApp(root, company, step) {
  const cdpPort = await getFreePort();
  const { child, errors } = start(root, { cdpPort, auto: true });
  try {
    const pet = await waitForTarget(cdpPort, (t) => t.url.includes('/pet/index.html'), 30000).catch(() => { throw new Error(`앱이 켜지지 않았어요. ${errors().trim().split('\n').at(-1) || ''}`); });
    await delay(1000);
    await cdpEval(pet.webSocketDebuggerUrl, "window.cemong.app.open('settings')");
    const settings = (await waitForTarget(cdpPort, (t) => t.url.includes('/settings/index.html'))).webSocketDebuggerUrl;
    const call = (what, ...args) => cdpEval(settings, `window.cemong.connections.${what}(${args.map((a) => JSON.stringify(a)).join(',')})`, 60000);
    const { llmId, llmSecret, mailKey, wikiKey } = company.secrets;
    const items = Object.fromEntries((await call('list')).items.map((x) => [x.id, x]));
    step('앱이 연결 다섯 개를 읽음', ['llm', 'mail', 'wiki', 'issue', 'portal'].every((id) => items[id]), Object.values(items).map((x) => x.label).join(', '));
    // 비밀 칸의 이름은 앱이 알려 준 것을 쓴다.
    const slots = { llm: [llmId, llmSecret], mail: [mailKey], wiki: [wikiKey] };
    for (const [id, values] of Object.entries(slots)) {
      const boxes = items[id].secrets;
      const done = [];
      for (const [i, box] of boxes.entries()) done.push((await call('setSecret', id, values[i], box.name))?.ok);
      step(`${items[id].label}: 비밀 칸 ${boxes.length}개 채우기`, done.length === values.length && done.every(Boolean), '값은 Windows가 암호화해 보관해요');
    }
    for (const id of ['issue', 'portal']) {
      let r = await call('login', id);
      if (r?.needsConsent && r.origin === company.urls.sso) r = await call('login', id, r.origin);
      step(`${items[id].label}: 로그인`, Boolean(r?.ok), r?.ok ? (id === 'issue' ? '회사 로그인(OAuth)' : '앱 안의 로그인 창') : r?.error);
    }
    for (const id of Object.keys(items)) { const r = await call('test', id); step(`${items[id].label}: 연결 확인`, Boolean(r?.ok), r?.ok ? r.message || '' : r?.error || r?.message); }
    await cdpEval(pet.webSocketDebuggerUrl, "window.cemong.app.open('chat')");
    const chat = (await waitForTarget(cdpPort, (t) => t.url.includes('/chat/index.html'))).webSocketDebuggerUrl;
    await delay(500);
    for (const [name, question, wants] of QUESTIONS) {
      const r = await ask(chat, question);
      step(`"${question}"`, Boolean(r.text?.includes(wants)), r.error || `${name}의 자료가 답에 나왔어요`);
    }
    const body = await ask(chat, '메일 M-1001 본문 읽어줘');
    const prompts = company.parts.llm.prompts.join('\n');
    step('"메일 M-1001 본문 읽어줘"', Boolean(body.text?.includes('금요일')), body.error || '본문을 읽었어요');
    step('AI에게 간 글에 개인정보가 없음', prompts.includes('금요일') && !prompts.includes(PHONE) && !prompts.includes(PERSON), '메일 본문의 이름과 전화번호를 가린 뒤에 보냈어요');
    const write = await ask(chat, '이슈 ISS-1에 의견 달아줘');
    step('"이슈 ISS-1에 의견 달아줘"', /add_comment/.test(write.card || '') && !company.parts.issues.comments.length, write.card ? '승인 카드가 떴고, 거절하니 아무것도 바뀌지 않았어요' : '승인 카드가 뜨지 않았어요');
  } finally { await quitApp(child); }
  await tryAi(root, step);
  await tryAi(root, step, 'image');
}
module.exports = { start, tryApp };
