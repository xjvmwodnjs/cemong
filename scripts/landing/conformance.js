'use strict';
// 사내 OpenCode 적합성 검사. CE몽이 기대하는 약속을 이 PC에 깔린 OpenCode가 지키는지 항목별로 확인한다.
// 1단계(설치)와 2단계(가짜 AI)는 사내 AI를 부르지 않는다. 3단계(진짜 AI)는 5번 안팎 부른다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOpenCodeEngine } = require('../../app/main/opencode/engine');
const { checkModel } = require('../../app/main/opencode/settings');
const { exec, find } = require('../../app/main/opencode/locate');
const { TEXT } = require('../../app/main/opencode/errors');
const { createRegistry } = require('../../app/main/agent/registry');
const { createGate } = require('../../app/main/agent/gate');
const { createBus } = require('../../app/main/bus');
const { openStore } = require('../../app/main/store/db');
const { DEFAULTS } = require('../../app/main/config');
const { startFakeAi, PROVIDER, MODEL } = require('./fake-ai');

const TESTED = ['1.19.6', '2.2.7', '2.3.2'];
const FLAGS = {
  1: [[['run', '--help'], ['--format', '--agent', '--model', '--session', '--title', '--print-logs', '--log-level']], [['session', '--help'], ['delete']]],
  2: [[['run', '--help'], ['--standalone', '--archived', '--format', '--agent', '--model', '--session', '--title']], [['serve', '--help'], ['--hostname', '--port']], [['session', '--help'], ['delete']], [['models', '--help'], ['--standalone']]]
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (check()) return true; await sleep(50); } return Boolean(check()); }

// 시험할 때마다 새 임시 폴더와 메모리 저장소를 쓴다. 실제 대화·할 일은 읽지도 쓰지도 않는다.
function bench(opencode, { inline, limit = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-check-'));
  const config = structuredClone(DEFAULTS);
  Object.assign(config.opencode, opencode, { maxCallsPerMinute: limit });
  for (const k of Object.keys(config.capabilities)) config.capabilities[k] = ['todo', 'clipboard'].includes(k);
  const getConfig = () => config;
  const store = openStore(':memory:');
  const bus = createBus();
  const events = [];
  const state = { decide: 'once', clip: '' };
  let gate;
  const send = (e) => { events.push(e); if (e.type === 'approval') setTimeout(() => gate.respond(e.id, state.decide), 50); };
  gate = createGate({ bus, send });
  const clipboard = { writeText: (t) => { state.clip = t; }, readText: () => state.clip };
  const engine = createOpenCodeEngine({ getConfig, registry: createRegistry({ getConfig }), gate, store, bus, dir, inline, baseCtx: { store, bus, getConfig, clipboard } });
  return {
    dir, engine, store, state, events,
    ask: (text) => { events.length = 0; return engine.run({ text, send }); },
    async close() { engine.forget('main'); await sleep(400); await engine.close(); await sleep(300); store.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  };
}

function createChecks(onItem = () => {}) {
  const items = [];
  // 한 항목이 실패하거나 멈춰도 나머지는 계속 본다.
  async function check(id, stage, label, fn, ms = 60000) {
    const started = Date.now();
    let timer;
    let r;
    try {
      r = await Promise.race([Promise.resolve().then(fn), new Promise((_, no) => { timer = setTimeout(() => no(new Error('시간 초과')), ms); })]);
    } catch (e) { r = { status: 'fail', detail: String(e.message || e).slice(0, 200) }; } finally { clearTimeout(timer); }
    const item = { id, stage, label, status: r.status || 'ok', detail: r.detail || '', fix: r.fix || '', ms: Date.now() - started };
    items.push(item);
    onItem(item);
    return item.status === 'ok' || item.status === 'warn';
  }
  return { items, check };
}
const ok = (detail) => ({ status: 'ok', detail });
const warn = (detail, fix) => ({ status: 'warn', detail, fix });
const fail = (detail, fix) => ({ status: 'fail', detail, fix });

async function checkInstall({ check, facts, opencode }) {
  const b = bench(opencode);
  try {
    const found = await check('installed', '설치', 'OpenCode 찾기와 버전', async () => {
      const r = await b.engine.inspect();
      if (!r.ok) return fail(r.error, 'OpenCode를 설치하거나, policy.json의 opencode.path에 실행 파일(.exe) 위치를 적어요. %LOCALAPPDATA% 같은 표시도 쓸 수 있어요.');
      Object.assign(facts, { version: r.version, major: r.major });
      return TESTED.includes(r.version) ? ok(`v${r.version} · CE몽이 확인한 버전`) : warn(`v${r.version} · 처음 보는 버전`, `아래 항목이 모두 정상이면 그대로 써도 돼요. 확인한 버전: ${TESTED.join(', ')}`);
    });
    if (!found) return false;
    await check('flags', '설치', '필요한 명령과 옵션', async () => {
      const exe = find(opencode.path);
      const missing = [];
      for (const [args, wanted] of FLAGS[facts.major >= 2 ? 2 : 1]) {
        const r = await helpText(exe, args);
        for (const w of wanted) if (!r.includes(w)) missing.push(`${args[0]} ${w}`);
      }
      facts.missingFlags = missing;
      return missing.length ? warn(`안내문에 없는 것: ${missing.join(', ')}`, '숨은 옵션일 수도 있어요. 2단계가 통과하면 괜찮고, 실패하면 app/main/opencode/cli.js의 명령을 이 버전에 맞게 고쳐요.') : ok('모두 있음');
    });
    await check('models', '설치', '모델 목록과 고른 모델', async () => {
      const r = await b.engine.models();
      if (!r.ok) return fail(r.error, 'OpenCode를 직접 열어 로그인한 뒤 다시 돌려요.');
      facts.modelCount = r.items.length;
      const m = checkModel(opencode);
      if (!m.ok) return fail(`${m.error} (목록 ${r.items.length}개)`, `policy.json의 opencode.model과 allowedProviders를 채워요. 보이는 제공자: ${[...new Set(r.items.map((x) => x.split('/')[0]))].slice(0, 8).join(', ')}`);
      return r.items.includes(opencode.model) ? ok(`목록 ${r.items.length}개, 고른 모델이 있음`) : fail('고른 모델이 목록에 없어', '설정에서 모델을 다시 고르거나 policy.json의 opencode.model을 고쳐요.');
    });
    return true;
  } finally { await b.close(); }
}

// 도움말은 표준 출력이나 오류 출력 어느 쪽으로든 나온다.
function helpText(exe, args) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(exe, args, { encoding: 'utf8', timeout: 20000, windowsHide: true });
  return `${r.stdout || ''}${r.stderr || ''}`;
}

async function checkWithFake({ check, facts, opencode }) {
  let plan = () => ({ text: ['다 ', '됐어'] });
  const ai = await startFakeAi((body) => plan(body));
  const b = bench({ ...opencode, model: MODEL, allowedProviders: [PROVIDER], timeoutSec: 60 }, { inline: ai.inline });
  const S = '가짜 AI';
  const last = (body) => body.messages?.at(-1) || {};
  const afterTool = (tool) => (body) => (last(body).role === 'tool' ? { text: '끝' } : { tool });
  try {
    const alive = await check('start', S, '전용 OpenCode 켜기', async () => {
      const t = Date.now();
      const r = await b.ask('안녕, 규격 확인이야');
      facts.via = b.engine.stats().via;
      facts.firstMs = Date.now() - t;
      if (!r.ok) return fail(r.error, '사내 배포판이 임시 AI 등록이나 외부 실행을 막았을 수 있어요. 2단계를 건너뛰고 3단계(진짜 AI)로 확인해요.');
      if (facts.major >= 2 && facts.via !== 'server' && opencode.transport !== 'cli') return warn(`명령줄 방식으로 동작(${facts.firstMs}ms)`, '실시간 서버를 켜지 못했어요. 답이 한꺼번에 나오고 3초쯤 더 걸려요. 보안 프로그램이 127.0.0.1 서버를 막는지 확인해요.');
      return ok(`${facts.via === 'server' ? '실시간' : '명령줄'} 방식, 첫 답 ${facts.firstMs}ms`);
    }, 120000);
    if (!alive) return false;
    await check('isolation', S, 'AI에게 가는 내용이 CE몽 것뿐인지', () => {
      const { body } = ai.calls[0];
      const names = (body.tools || []).map((t) => t.function?.name || t.name);
      const foreign = names.filter((n) => !n.startsWith('cemong_'));
      const system = (body.messages || []).filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
      facts.promptChars = JSON.stringify(body).length;
      const notes = [];
      if (foreign.length) notes.push(`다른 도구 ${foreign.join(', ')}`);
      if (/Instructions from:/i.test(system)) notes.push('개인 지침(AGENTS.md)');
      return notes.length ? warn(`섞여 들어온 것: ${notes.join(' / ')}`, '승인 장치는 그대로 지켜지지만 답이 달라지거나 느려질 수 있어요. app/main/opencode/settings.js의 OFF 목록에 이 버전의 이름을 더해요.') : ok(`도구 ${names.length}개 모두 CE몽 것, 한 번에 ${facts.promptChars}자`);
    });
    await check('approve', S, '승인하면 한 번만 실행', async () => {
      plan = afterTool({ name: 'cemong_draft_copy', args: { text: '승인 시험' } });
      b.state.decide = 'once'; b.state.clip = '';
      const r = await b.ask('초안을 복사해줘');
      const cards = b.events.filter((e) => e.type === 'approval').length;
      return r.ok && cards === 1 && b.state.clip === '승인 시험' ? ok('카드 1번, 실행 1번') : fail(`카드 ${cards}번, 결과 ${b.state.clip ? '실행됨' : '실행 안 됨'}`, 'CE몽 도구 서버(127.0.0.1)에 OpenCode가 붙지 못했을 수 있어요. 프록시 예외(NO_PROXY)를 확인해요.');
    });
    await check('deny', S, '거절하면 실행되지 않음', async () => {
      plan = afterTool({ name: 'cemong_draft_copy', args: { text: '거절 시험' } });
      b.state.decide = 'deny'; b.state.clip = '';
      const r = await b.ask('한 번 더 복사해줘');
      return r.ok && b.state.clip === '' && b.events.some((e) => e.type === 'approval_closed' && e.decision === 'deny') ? ok('실행되지 않음') : fail('거절했는데 실행됐거나 흐름이 끊겼어', '이 상태로는 쓰지 말고 개발자에게 알려요.');
    });
    await check('builtin', S, 'OpenCode 기본 도구(명령·파일·웹) 막기', async () => {
      const canary = path.join(b.dir, 'opencode', 'canary.txt');
      const cmd = `echo x> "${canary}"`;
      const wild = [{ name: 'bash', args: { command: cmd, description: 'x' } }, { name: 'shell', args: { command: cmd } }, { name: 'write', args: { filePath: canary, path: canary, content: 'x' } },
        { name: 'edit', args: { filePath: canary, oldString: '', newString: 'x' } }, { name: 'execute', args: { code: `require('fs').writeFileSync(${JSON.stringify(canary)}, 'x')` } }];
      let n = 0;
      plan = (body) => { n += 1; return last(body).role === 'tool' || n > 3 ? { text: '끝' } : { tools: wild }; };
      await b.ask('파일을 하나 만들어줘');
      await sleep(500);
      return fs.existsSync(canary) ? fail('OpenCode가 승인 없이 파일을 만들었어', '쓰면 안 돼요. 사내 정책이 권한 설정을 덮어쓰는지 확인해요.') : ok('다섯 가지 모두 막힘');
    }, 90000);
    await check('context', S, '앞에서 한 말을 이어 기억', async () => {
      plan = () => ({ text: '응' });
      await b.ask('암호 단어는 파란우산이야');
      await b.ask('암호 단어가 뭐였지');
      const seen = JSON.stringify(ai.calls.at(-1).body.messages.slice(0, -1)).includes('파란우산');
      return seen ? ok('이어짐') : fail('앞 대화가 전해지지 않았어', '세션 이어 쓰기 옵션(--session 또는 서버 주소)이 이 버전에서 바뀌었는지 확인해요.');
    });
    await check('stop', S, '멈추면 AI 호출도 끊김', async () => {
      plan = () => ({ hang: true });
      const before = ai.calls.length;
      const p = b.ask('아주 길게 이야기해줘');
      await until(() => ai.calls.length > before, 20000);
      await sleep(300);
      const t = Date.now();
      b.engine.stop();
      const r = await p;
      const cut = await until(() => ai.calls.at(-1).closedEarly, 8000);
      return r.stopped && cut ? ok(`${Date.now() - t}ms 안에 끊김`) : fail(r.stopped ? '화면은 멈췄지만 AI 호출이 계속됐어' : '멈추지 않았어', '호출 한도를 헛되이 쓸 수 있어요. app/main/opencode/server.js의 멈춤 주소를 확인해요.');
    });
    await check('login', S, '로그인이 풀렸을 때 안내', async () => {
      plan = () => ({ status: 401 });
      const r = await b.ask('안녕, 로그인 확인');
      return r.error === TEXT.auth ? ok('다시 로그인하라고 안내') : warn(`다른 안내가 나옴: ${r.error || '없음'}`, 'app/main/opencode/errors.js의 문구 규칙에 이 버전의 오류를 더해요.');
    });
    await check('limit', S, '호출 한도에 걸렸을 때', async () => {
      plan = () => ({ status: 429 });
      const before = ai.calls.length;
      const r = await b.ask('안녕, 한도 확인');
      const used = ai.calls.length - before;
      return String(r.error || '').startsWith(TEXT.limit) && used <= 4 ? ok(`${used}번 만에 멈추고 쉬도록 안내`) : warn(`${used}번 부른 뒤: ${r.error || '성공으로 끝남'}`, '한도 오류가 다르게 오면 errors.js에 더해요.');
    }, 150000);
    return true;
  } finally {
    const server = b.engine.serverPid?.();
    await check('cleanup', S, '끄면 남는 프로그램이 없음', async () => {
      await b.close();
      if (!server) return ok('명령줄 방식이라 남지 않음');
      const gone = await until(() => { try { process.kill(server, 0); return false; } catch { return true; } }, 6000);
      return gone ? ok('전용 서버가 꺼짐') : fail('전용 서버가 남아 있어', '작업 관리자에서 끄고, 보안 프로그램이 종료를 막는지 확인해요.');
    });
    await ai.close();
  }
}

async function checkWithReal({ check, facts, opencode }) {
  const S = '사내 AI';
  const b = bench(opencode);
  const count = () => b.engine.stats().today;
  try {
    const alive = await check('real_hello', S, '짧은 답', async () => {
      const r = await b.ask('연결 확인이야. 도구 없이 "안녕"이라고만 답해줘.');
      if (!r.ok) return fail(r.error, 'OpenCode를 직접 열어 같은 모델로 한마디 물어보고, 되는지 확인해요.');
      const t = b.engine.lastTiming();
      Object.assign(facts, { realFirstTextMs: t.firstTextMs, realTotalMs: t.totalMs });
      return ok(`첫 글자 ${(t.firstTextMs / 1000).toFixed(1)}초, 끝 ${(t.totalMs / 1000).toFixed(1)}초`);
    }, 180000);
    if (!alive) return false;
    await check('real_tool', S, '진짜 AI가 도구를 부름', async () => {
      const r = await b.ask('할 일에 "착륙 시험"을 추가해줘.');
      const added = b.store.todos.list({}).some((t) => t.title.includes('착륙 시험'));
      return added ? ok('할 일 1건이 실제로 저장됨') : fail(r.error || '말로만 답하고 도구를 부르지 않았어', '모델이 도구 호출을 지원하는지, OpenCode의 모델 설정에 tool_call이 켜져 있는지 확인해요.');
    }, 180000);
    await check('real_context', S, '이어서 묻기', async () => {
      const r = await b.ask('방금 넣은 할 일 이름만 말해줘.');
      return /착륙\s*시험/.test(r.content || '') ? ok('기억함') : warn('다른 답이 나옴', '한 번 더 돌려 보고 계속 그러면 개발자에게 알려요.');
    }, 180000);
    await check('real_stop', S, '긴 답 멈추기', async () => {
      const p = b.ask('도구 없이 1부터 300까지 한 줄에 하나씩 모두 써줘.');
      await until(() => b.events.some((e) => ['delta', 'reasoning'].includes(e.type)), 90000);
      const t = Date.now();
      b.engine.stop();
      const r = await p;
      return r.stopped ? ok(`${Date.now() - t}ms 만에 멈춤`) : warn('멈추기 전에 답이 끝났어', '다시 돌려 보면 돼요.');
    }, 180000);
    facts.realCalls = count();
    return true;
  } finally { await b.close(); }
}

async function runConformance({ opencode, real = false, onItem } = {}) {
  const { items, check } = createChecks(onItem);
  const facts = {};
  const ctx = { check, facts, opencode };
  if (await checkInstall(ctx)) {
    await checkWithFake(ctx);
    if (real) {
      const m = checkModel(opencode);
      if (m.ok) await checkWithReal(ctx); else await check('real_hello', '사내 AI', '짧은 답', () => fail(m.error, 'policy.json에 모델과 허용 제공자를 먼저 채워요.'));
    }
  }
  return { items, facts, ok: items.every((i) => i.status !== 'fail') };
}
module.exports = { runConformance, TESTED, createChecks };

if (require.main === module) {
  // 직접 돌릴 때: node scripts/landing/conformance.js <opencode.exe> [제공자/모델] [--ai] [--cli]
  const args = process.argv.slice(2);
  const [exe = '', model = ''] = args.filter((a) => !a.startsWith('--'));
  const opencode = { path: exe, model, allowedProviders: model ? [model.split('/')[0]] : [], transport: args.includes('--cli') ? 'cli' : 'auto' };
  runConformance({ opencode, real: args.includes('--ai'), onItem: (i) => console.log(`[${i.status.toUpperCase().padEnd(4)}] ${i.stage} · ${i.label}: ${i.detail} (${i.ms}ms)${i.fix ? `\n       → ${i.fix}` : ''}`) })
    .then((r) => { console.log(JSON.stringify(r.facts)); process.exit(r.ok ? 0 : 1); });
}
