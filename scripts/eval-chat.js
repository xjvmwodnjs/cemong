'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { setTimeout: sleep } = require('node:timers/promises');
const { TEXT } = require('../app/main/opencode/errors');

const jsArg = (value) => JSON.stringify(value).replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
const checked = (result, label) => {
  if (!result?.ok) throw new Error(label + ' 단계에서 막혔어. 임시 설정과 문항 자료를 확인해 줘.');
  return result;
};

async function findPage(BrowserWindow, root, name, signal) {
  const url = pathToFileURL(path.join(root, 'app', 'renderer', name, 'index.html')).href;
  for (let i = 0; i < 200; i += 1) {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === url && !w.webContents.isLoading());
    if (win) return win;
    await sleep(100, undefined, { signal });
  }
  throw new Error(name + ' 창을 열지 못했어.');
}

async function openChat({ BrowserWindow, root, signal }) {
  const pet = await findPage(BrowserWindow, root, 'pet', signal);
  checked(await pet.webContents.executeJavaScript("cemong.app.open('chat')"), '대화창 열기');
  const chat = await findPage(BrowserWindow, root, 'chat', signal);
  chat.hide();
  return (code) => chat.webContents.executeJavaScript(code);
}

// 파일은 임시 폴더와 먹인 자료 양쪽에서 같은 내용을 볼 수 있게 준비한다.
async function seed(js, dirs, setup) {
  const call = async (method, value, label) => checked(await js('cemong.' + method + '(' + jsArg(value) + ')'), label);
  checked(await js('cemong.app.wipeData()'), '이전 문항 정리');
  for (const dir of [dirs.team, dirs.files]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
  }
  fs.mkdirSync(path.join(dirs.team, 'issues'));
  fs.writeFileSync(path.join(dirs.team, 'team.json'), JSON.stringify({
    name: '가상 평가 팀', schema: 1, customers: ['고객A', '고객B', '고객C'],
    categories: [...new Set(['기술문의', '일정', '품질', '요청', '기타', ...setup.issues.map((i) => i.category).filter(Boolean)])]
  }));
  for (const todo of setup.todos) await call('todo.add', todo, '할 일 준비');
  for (const item of setup.memories) await call('memory.add', item, '기억 준비');
  for (const issue of setup.issues) {
    const r = await call('team.preview', issue, '이슈 미리보기');
    const shared = await call('team.share', r.issue, '가상 이슈 준비');
    if (!shared.verified) throw new Error('가상 이슈를 저장했는지 확인하지 못했어.');
  }
  const projects = new Map();
  for (const p of setup.projects || []) projects.set(p.name, (await call('ledger.addProject', p, '과제 준비')).id);
  const records = (setup.records || []).map((r) => ({ ...r, project: projects.get(r.project) }));
  if (records.length && !(await call('ledger.add', records, '과제 기록 준비')).verified) throw new Error('가상 과제 기록을 저장했는지 확인하지 못했어.');
  for (const file of setup.files) {
    fs.writeFileSync(path.join(dirs.files, file.name), file.text, { flag: 'wx' });
    await call('feed.addText', { title: file.name, text: file.text, source: '가상 평가 자료', kind: file.kind }, '자료 준비');
  }
}

// 이 함수는 앱의 채팅 렌더러에서 실행된다. 승인도 기존 preload API로만 응답한다.
function rendererTurn({ text, session, approve }) {
  return new Promise((resolve) => {
    const calls = new Map();
    const approvals = new Set();
    let started = false;
    let closed = false;
    const timer = setTimeout(() => {
      void cemong.chat.stop();
      finish({ error: '답을 기다리는 시간이 너무 길어졌어.' });
    }, 45 * 60 * 1000);
    function finish(result) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      off();
      resolve({ answer: '', calls: [...calls.values()], approvals: approvals.size, ...result });
    }
    const off = cemong.on('chat:event', (e) => {
      if (e.type === 'start') started = e.session === session;
      if (e.type === 'error' && !started) return finish({ error: e.message });
      if (!started) return;
      if (e.type === 'tool') calls.set(e.callId, e.name);
      if (e.type === 'approval' && !approvals.has(e.id)) {
        approvals.add(e.id);
        cemong.approval.respond(e.id, approve).then((r) => {
          if (!r?.ok) finish({ harnessError: '승인 응답을 전달하지 못했어.' });
        }, () => finish({ harnessError: '승인 응답을 전달하지 못했어.' }));
      }
      if (e.type === 'final') finish({ answer: e.content });
      if (e.type === 'error') finish({ error: e.message });
      if (e.type === 'stopped') finish({ harnessError: '대화가 중간에 멈췄어.' });
    });
    cemong.chat.send({ text, session }).then((r) => {
      if (!r?.ok) finish({ harnessError: '질문을 대화창에 보내지 못했어.' });
    }, () => finish({ harnessError: '질문을 대화창에 보내지 못했어.' }));
  });
}

async function askTurn(js, request) {
  const turn = await js('(' + rendererTurn + ')(' + jsArg(request) + ')');
  if (turn.harnessError) throw new Error(turn.harnessError);
  for (let i = 0; i < 100; i += 1) {
    if (!(await js('cemong.chat.resume()')).busy) return turn;
    await sleep(50);
  }
  throw new Error('앱이 대화 종료를 확인하지 못했어.');
}

function limited(turn) {
  return typeof turn.error === 'string' && turn.error.startsWith(TEXT.limit);
}

module.exports = { openChat, seed, askTurn, limited };
