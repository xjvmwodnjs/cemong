'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const { loadCases, score, fingerprint } = require('./eval-rules');
const { atomicWrite, plan, pending, checkBaseline, summarize, compare, markdown } = require('./eval-results');
const { openChat, seed, askTurn, limited } = require('./eval-chat');
const { createConfig } = require('../app/main/config');
const { checkModel } = require('../app/main/opencode/settings');
const { TEXT } = require('../app/main/opencode/errors');
const { maskText } = require('../app/main/log');

const root = path.resolve(__dirname, '..');
const results = path.join(root, 'eval', 'results');
const usage = 'npm run eval -- [--mock] [--settings JSON] [--model 제공자/모델] [--case ID] [--repeat N] [--packs ID,ID] [--baseline JSON] [--resume JSON]';
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function argumentsFor(args) {
  const options = { cases: [], repeat: 1 };
  const parsed = new Set();
  const flags = ['mock', 'help', 'model', 'case', 'repeat', 'packs', 'baseline', 'resume', 'settings'];
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i].slice(2);
    if (!args[i].startsWith('--') || !flags.includes(flag) || (parsed.has(flag) && flag !== 'case')) {
      throw new Error('실행 옵션을 확인해 줘. --help로 사용법을 볼 수 있어.');
    }
    parsed.add(flag);
    if (flag === 'mock' || flag === 'help') { options[flag] = true; continue; }
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Error('--' + flag + ' 뒤에 값을 적어 줘.');
    if (flag === 'case') options.cases.push(value);
    else if (flag === 'repeat') {
      options.repeat = Number(value);
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(options.repeat) || options.repeat > 100) {
        throw new Error('--repeat에는 1~100을 적어 줘.');
      }
    } else if (flag === 'packs') {
      options.packs = value.split(',');
      if (!options.packs.every((id) => /^[a-z][a-z0-9-]*$/.test(id))) throw new Error('묶음 ID를 확인해 줘.');
    } else options[flag] = value;
  }
  if (options.mock && options.model) throw new Error('--model은 실제 모델 평가에서 골라 줘.');
  options.cases = [...new Set(options.cases)];
  return options;
}

function openCodeSettings(options) {
  if (options.mock) return { model: '', allowedProviders: [] };
  const original = options.settings ? path.resolve(options.settings) : path.join(app.getPath('appData'), 'CEmong', 'settings.json');
  let opencode;
  try { opencode = readJson(original)?.opencode; }
  catch (e) {
    if (e.code !== 'ENOENT' || options.settings) throw new Error('설정에서 OpenCode 모델을 읽지 못했어. settings.json을 확인해 줘.');
  }
  return {
    model: options.model ?? (typeof opencode?.model === 'string' ? opencode.model : ''),
    allowedProviders: Array.isArray(opencode?.allowedProviders) ? opencode.allowedProviders.filter((p) => typeof p === 'string') : [],
    maxCallsPerMinute: Number.isInteger(opencode?.maxCallsPerMinute) && opencode.maxCallsPerMinute > 0 ? opencode.maxCallsPerMinute : 1
  };
}

function prepareProfile(temp, options, opencode) {
  const dirs = { team: path.join(temp, 'team'), files: path.join(temp, 'files') };
  const profile = path.join(temp, 'CEmong');
  fs.mkdirSync(profile);
  app.setPath('appData', temp);
  app.setAppPath(root);
  const settings = {
    opencode, engine: { kind: 'opencode' }, user: { id: 'eval-user', name: '평가용 사용자' },
    app: { firstRunDone: true }, pet: { visible: false }, proactive: { enabled: false },
    capabilities: { files: true, apps: false, clipboard: false, window: false, computer: false, connections: false },
    team: { dir: dirs.team }, files: { allowedDirs: [dirs.files] },
    ...(options.packs ? { packs: { enabled: options.packs } } : {})
  };
  const file = path.join(profile, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  const policyFiles = [path.join(root, 'policy.json'), path.join(path.dirname(app.getPath('exe')), 'policy.json')];
  const config = createConfig({ file, policyFiles, readOnly: true });
  const effective = config.get();
  assertProfile(effective, dirs, options);
  if (config.policy().broken) throw new Error('정책 파일에 오류가 있어 평가를 시작하지 못했어.');
  const team = config.policy();
  if (!options.mock && !options.model && (team.locked?.engine?.kind || team.defaults?.engine?.kind) === 'api') {
    throw new Error('팀이 사내 LLM API로 대화하는 설정이야. 채점은 아직 OpenCode로만 돼. 이 API가 되는지는 work.cmd try llm으로 보고, OpenCode로 재려면 --model 제공자/모델을 붙여 줘.');
  }
  if (options.packs && fingerprint(options.packs) !== fingerprint(effective.packs.enabled)) {
    throw new Error('고른 묶음을 임시 설정에 적용하지 못했어. 묶음과 정책을 확인해 줘.');
  }
  return { dirs, profile, effective, patterns: config.policy().redactPatterns };
}

function assertProfile(cfg, dirs, options) {
  if (cfg.engine.kind !== 'opencode' || cfg.app.autostart || cfg.proactive.enabled || cfg.mail.folder
      || ['apps', 'clipboard', 'window', 'computer', 'connections'].some((k) => cfg.capabilities[k])
      || cfg.computer.mode !== 'off' || cfg.team.dir !== dirs.team || cfg.files.allowedDirs.some((p) => p !== dirs.files)) {
    throw new Error('정책과 임시 평가 환경 설정이 맞지 않아. 평가를 시작하지 못했어.');
  }
  const modelOk = checkModel(cfg.opencode).ok;
  if (options.mock ? modelOk : (!modelOk || (options.model && options.model !== cfg.opencode.model))) {
    throw new Error(options.mock ? '정책에서 실제 모델을 켜서 연습 평가를 시작하지 못했어.'
      : '모델 또는 허용 제공자를 확인해 줘. 정책 잠금도 확인할 수 있어.');
  }
}

function checkpoint(options, manifest) {
  fs.mkdirSync(results, { recursive: true });
  if (options.resume) {
    const file = path.resolve(options.resume);
    if (path.dirname(file) !== results || path.extname(file) !== '.json' || !fs.lstatSync(file).isFile()) {
      throw new Error('eval/results에 있는 실행 JSON을 골라 줘.');
    }
    const report = readJson(file);
    pending(report, manifest);
    return { file, report };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const model = manifest.model.replace(/[^a-zA-Z0-9_.-]+/g, '-').slice(0, 80);
  const file = path.join(results, [stamp, model, randomUUID().slice(0, 8)].join('-') + '.json');
  return { file, report: { version: 1, manifest, rows: [] } };
}

const cancel = new AbortController();
let stopChat;
let temp;
let live = false;
const interrupt = () => {
  cancel.abort();
  stopChat?.('cemong.chat.stop()').catch(() => {});
};
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);

async function run() {
  const options = argumentsFor(process.argv.slice(2));
  if (options.help) { console.log(usage); return 0; }
  const cases = loadCases(path.join(root, 'eval', 'cases'), options.cases);
  const opencode = openCodeSettings(options);
  cleanOld(app.getPath('temp'));
  temp = fs.mkdtempSync(path.join(app.getPath('temp'), `cemong-eval-${process.pid}-`));
  const { dirs, profile, effective, patterns } = prepareProfile(temp, options, opencode);
  const mask = (s) => maskText(s, { extraPatterns: patterns }).split(temp).join('[임시 평가 폴더]');
  const manifest = {
    mode: options.mock ? 'mock' : 'live', model: options.mock ? 'mock' : mask(effective.opencode.model),
    jobs: plan(cases, options.repeat), packs: effective.packs.enabled,
    config: fingerprint({ ...effective, team: {}, files: {} }),
    baseline: null
  };
  let baseline;
  if (options.baseline) {
    baseline = readJson(path.resolve(options.baseline));
    checkBaseline(baseline, manifest);
    manifest.baseline = fingerprint(baseline);
  }
  const { file, report } = checkpoint(options, manifest);
  const save = () => {
    report.summary = summarize(report.rows);
    report.complete = report.rows.length === manifest.jobs.length;
    if (report.complete && baseline) report.comparison = compare(report.rows, baseline);
    atomicWrite(file, JSON.stringify(report, null, 2) + '\n');
  };
  save();
  console.log('결과와 이어 하기 파일 ' + path.relative(root, file));
  const jobs = pending(report);
  if (jobs.length) {
    cancel.signal.throwIfAborted();
    if (options.resume && !options.mock && effective.opencode.maxCallsPerMinute > 0) {
      console.log('이전 실행의 마지막 호출을 고려해서 60초 뒤 이어갈게.');
      await sleep(60500, undefined, { signal: cancel.signal });
    }
    // 앱과 같은 진입점을 거쳐 실제 창, 도구, 승인 장치를 사용한다.
    live = true;
    require('../app/main/main.js');
    await app.whenReady();
    const js = await openChat({ BrowserWindow, root, signal: cancel.signal });
    stopChat = js;
    const info = await js('cemong.app.info()');
    if (!info.ok || info.dataDir !== profile || info.mock !== Boolean(options.mock)) throw new Error('임시 앱 환경을 확인하지 못했어.');
    const settings = await js('cemong.settings.get()');
    assertProfile(settings.item, dirs, options);
    if (fingerprint(settings.packs.active) !== fingerprint(manifest.packs)) {
      throw new Error('설정에 지정한 묶음이 모두 켜지지 않았어. 묶음 오류를 확인해 줘.');
    }
    const byId = new Map(cases.map((c) => [c.id, c]));
    for (const job of jobs) {
      const c = byId.get(job.id);
      const result = await runCase(js, dirs, c);
      report.rows.push({
        ...job, ...result, answer: mask(result.answer), reasons: result.reasons.map(mask)
      });
      save();
      console.log(job.id + ' (' + job.attempt + '회) ' + (result.passed ? '통과' : '실패'));
    }
  }
  atomicWrite(file.replace(/\.json$/, '.md'), markdown(report));
  console.log((options.mock ? 'EVAL MOCK OK' : '평가 완료') + ' · ' + report.summary.passed + '/' + report.summary.total + ' 통과');
  if (report.comparison?.regressed) console.log('기준보다 나빠진 결과가 있어. 비교 보고서를 확인해 줘.');
  return report.comparison?.regressed ? 1 : 0;
}

async function runCase(js, dirs, c) {
  for (let retries = 0; ; retries += 1) {
    cancel.signal.throwIfAborted();
    await seed(js, dirs, c.setup);
    const session = 'eval-' + randomUUID();
    const start = performance.now();
    const turns = [];
    let ms;
    try {
      for (const text of c.ask) {
        cancel.signal.throwIfAborted();
        const turn = await askTurn(js, { text, session, approve: c.approve });
        turns.push(turn);
        if (turn.error) break;
      }
      ms = Math.round(performance.now() - start);
    } finally {
      await js('cemong.chat.clear(' + JSON.stringify(session) + ')');
    }
    cancel.signal.throwIfAborted();
    const last = turns.at(-1);
    if (limited(last)) {
      if (retries >= 3) throw new Error('호출 한도가 계속 걸려서 멈췄어. 한도가 풀리면 저장한 JSON으로 이어서 해 줘.');
      console.log(c.id + ' 문항이 호출 한도에 걸렸어. 60초 쉬고 문항을 다시 시작할게.');
      await sleep(60500, undefined, { signal: cancel.signal });
      continue;
    }
    if ([TEXT.auth, TEXT.model, TEXT.config].includes(last.error)) throw new Error(last.error);
    const result = score(c.expect, turns);
    if (last.error) {
      result.passed = false;
      result.reasons.unshift(last.error);
    }
    return { ...result, ms };
  }
}

// 문항에는 업무 자료가 들어갈 수 있다. 앱이 잡고 있는 캐시가 있어도 나머지 파일은 하나씩 모두 지운다.
function removeFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) removeFiles(file);
    else try { fs.unlinkSync(file); } catch { /* 실행기가 잡은 캐시는 다음 실행 때 지운다 */ }
  }
}

// 끝난 평가가 남긴 폴더를 치운다. 지금 돌고 있는 다른 평가의 폴더는 건드리지 않는다.
function cleanOld(root) {
  for (const name of fs.readdirSync(root)) {
    const pid = /^cemong-eval-(\d+)-/.exec(name)?.[1];
    if (!pid) continue;
    try { process.kill(Number(pid), 0); } catch (e) {
      if (e.code === 'ESRCH') try { fs.rmSync(path.join(root, name), { recursive: true, force: true }); } catch { /* 다음에 */ }
    }
  }
}

function finish(code) {
  const clean = () => {
    if (temp) {
      try { removeFiles(temp); } catch { /* 아래에서 한 번 더 지운다 */ }
      try { fs.rmSync(temp, { recursive: true, force: true }); } catch {
        if (fs.existsSync(path.join(temp, 'CEmong', 'cemong.db'))) console.error('임시 평가 자료를 다 지우지 못했어. 다음 평가를 시작할 때 다시 지울게: ' + temp);
      }
    }
  };
  process.exitCode = code;
  if (live) {
    app.once('quit', clean);
    app.once('will-quit', (event) => {
      event.preventDefault();
      app.exit(code);
    });
    app.quit();
  } else {
    clean();
    app.exit(code);
  }
}

run().then(finish, (e) => {
  const message = cancel.signal.aborted ? '평가를 멈췄어. 끝난 문항은 저장했어.' : e.message;
  console.error(maskText(message));
  finish(cancel.signal.aborted ? 130 : 2);
});
