'use strict';
/* 인계서에 적을 지금 사정을 모은다. 파일만 읽고 아무것도 고치지 않는다.
   비밀값, 사람 이름과 로그인 이름, 과제 내용은 읽지 않거나 개수만 센다. 안내서는 docs/HANDOVER.md */
const fs = require('node:fs');
const path = require('node:path');
const { readManifest, compare, fingerprint } = require('../core/owner');
const fixes = require('../core/fixes');
const { createConfig } = require('../../app/main/config');
const { loadConnections } = require('../../app/main/integrations/schema');
const { trustedOf } = require('../../app/main/update/envelope');
const { hasKey } = require('../release/key');
const place = require('../release/place');

// 사람만 아는 것. handover.cmd note로 한 번 적어 두면 인계서를 다시 만들어도 남는다(site/handover.json)
const NOTES = [
  ['서버가 있는 곳', '어느 PC나 시스템에서 도는지. 예: 3층 서버실의 과제 서버, 서비스 이름 cemong'],
  ['서버를 껐다 켜는 법', '예: 서비스 관리자에서 cemong을 다시 시작'],
  ['서버를 맡은 자리', '사람 이름 말고 자리나 팀 메일. 예: 인프라 담당(팀 공용 메일)'],
  ['새 버전을 맡은 자리', '두 자리를 적는 것이 좋아요. 예: 1파트 개발 담당, 서버 담당'],
  ['코드를 둔 곳', '사내 저장소나 폴더. 밖에서 받은 키트와 site 폴더가 함께 있는 곳'],
  ['암호를 적어 둔 곳', '암호를 적지 말고, 어느 보관함에 있는지만'],
  ['사내 AI와 연결의 문의처', '사내 AI, 로그인, API가 안 될 때 물어볼 부서'],
  ['밖의 개발자', '틀을 받은 주소와, 고쳐 주는 사람이 있으면 알리는 방법. 없으면 "없음"']
];
const MEMO = ['site', 'handover.json'];
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const names = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => d.name); } catch { return []; } };
const memo = (root) => { const v = readJson(path.join(root, ...MEMO)); return { notes: {}, ...(v && typeof v === 'object' ? v : {}) }; };
function remember(root, change) {
  const file = path.join(root, ...MEMO); const next = { ...memo(root), ...change };
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

function kit(root) {
  const pkg = readJson(path.join(root, 'package.json')) || {}; const manifest = readManifest(root);
  const diff = manifest && compare(root, manifest); const kept = fixes.covers(root);
  return { version: pkg.version || '', print: manifest ? fingerprint(manifest) : '', outside: !manifest, fixes: fixes.list(root).map((f) => ({ why: f.why, files: Object.keys(f.files) })), loose: diff ? diff.changed.filter((f) => !kept.has(f)) : [], lost: diff ? diff.missing : [] };
}
function own(root) {
  const at = (...p) => path.join(root, 'site', ...p); const words = readJson(at('words.json')) || {}; const crm = readJson(at('crm.json'));
  const title = (id) => { try { return /label:\s*(['"`])([^'"`]{1,60})\1/.exec(fs.readFileSync(at('features', id, 'feature.js'), 'utf8'))?.[2] || id; } catch { return id; } };
  const features = names(at('features')).map((id) => ({ id, label: title(id) }));
  return { features, packs: names(at('packs')), words: Object.entries(words).filter(([k]) => !k.startsWith('_')).reduce((n, [, v]) => n + (Array.isArray(v) ? v.length : Object.keys(v || {}).length), 0),
    jobs: (readJson(at('learned.json'))?.jobs || []).length, places: (readJson(at('web.json'))?.places || []).length, crm: crm ? String(crm.name || '업무 시스템') : '',
    cards: (() => { try { return fs.readdirSync(path.join(root, 'work', 'cards')).filter((f) => /^N\d+\.json$/.test(f)).length; } catch { return 0; } })() };
}
// 서버는 다른 PC에 있을 수 있다. 이 폴더에 설정이 있을 때만 적고, 관리자의 로그인 이름은 세기만 한다
function server(root) {
  for (const [dir, kind] of [['server-flask', 'Flask 저장 서버'], ['server', '저장 서버']]) {
    const c = readJson(path.join(root, dir, 'config.json')); if (!c) continue;
    const systems = readJson(path.join(root, dir, 'systems.json'));
    return { kind, dir, dataDir: String(c.dataDir || ''), backupDir: String(c.backupDir || ''), port: c.port, login: c.auth?.type || '', managers: Array.isArray(c.managers) ? c.managers.length : 0, systems: Array.isArray(systems?.systems) ? systems.systems.map((s) => String(s.label || s.id)) : [] };
  }
  return null;
}
function release(update, releaseDir) {
  const keys = trustedOf(update); const to = readJson(path.join(releaseDir, 'place.json'))?.to || '';
  let live = null; try { live = to ? place.current(to, keys) : null; } catch { live = { why: 'far' }; }
  return { keys: keys.length, labels: ['처음', ...(update?.keys || []).map((k) => k.split(':')[0])].slice(0, keys.length), mine: hasKey(releaseDir), to, far: Boolean(to) && !fs.existsSync(to), live: live?.card ? { version: live.card.version, number: live.card.release } : null };
}

function gather({ root, dataDir, releaseDir, now = new Date() }) {
  const config = createConfig({ file: path.join(dataDir, 'settings.json'), policyFiles: [path.join(root, 'policy.json')], readOnly: true });
  const cfg = config.get(); const policy = readJson(path.join(root, 'policy.json'));
  const { entries, errors } = loadConnections([path.join(root, 'connections.json')], path.join(dataDir, 'none.json'));
  const links = [...entries.values()].map((e) => ({ label: e.label || e.id, kind: e.kind, target: e.target || '', purpose: e.purpose || '', each: Boolean(e.requiresSecret) }));
  const store = links.find((l) => l.purpose === 'ledger');
  return { now, root, kit: kit(root), own: own(root), policy: { there: Boolean(policy), broken: Boolean(config.policy().broken), ai: cfg.engine.kind === 'api' ? '사내 LLM API' : `사내 OpenCode(${cfg.opencode.allowedProviders.join(', ') || '제공자를 안 정함'})` },
    team: { store: cfg.ledger.store, dir: cfg.team.dir || '', server: store?.target || '' }, links, linkErrors: errors.length, server: server(root), release: release(policy?.locked?.update, releaseDir), memo: memo(root) };
}

// 이 PC에서 볼 수 있는 챙길 것. how: bad(먼저 할 것) warn(챙길 것) ok
function gaps(f) {
  const out = []; const add = (how, title, text) => out.push({ how, title, text });
  if (!f.policy.there) add('bad', '팀 설정(policy.json)이 이 폴더에 없어요', '지금 쓰는 키트 폴더에서 해야 해요. 처음이라면 align.cmd로 맞춤표부터 채워요.');
  else if (f.policy.broken) add('bad', '팀 설정(policy.json)에 오류가 있어요', 'landing.cmd --only=files가 고칠 곳을 알려 줘요.');
  const r = f.release;
  if (!r.keys) add('warn', '새 버전을 저절로 나눠 주지 않고 있어요', '모두 손으로 설치해야 해요. release.cmd key부터 하면 그다음부터는 저절로 갈아입어요(docs/UPDATE.md).');
  else if (r.keys === 1) add('bad', '새 버전에 서명하는 열쇠가 하나뿐이에요', '그 열쇠를 가진 사람이 떠나면 새 버전을 내보낼 수 없어요. 떠나기 전에 한 사람을 더해요: 그 사람의 PC에서 release.cmd key → 지금 담당자가 release.cmd trust와 go.');
  else add('ok', `새 버전에 서명하는 열쇠가 ${r.keys}개예요`, r.labels.join(', '));
  if (r.keys && r.far) add('warn', '새 버전을 보낼 곳에 지금 닿지 않아요', r.to);
  const copy = f.memo.copy; const age = copy ? Math.floor((f.now - Date.parse(copy.at)) / 86400000) : 0;
  if (!copy) add('bad', '개발 키트의 사본이 없어요', '이 PC가 고장 나거나 바뀌면 사내에서 만든 것까지 사라져요. handover.cmd keep "팀이 함께 쓰는 폴더"를 해요.');
  else if (copy.version !== f.kit.version || age > 90) add('warn', `키트 사본이 옛것이에요(${copy.version}, ${age}일 전)`, `handover.cmd keep을 하면 같은 곳에 새로 둬요: ${copy.to}`);
  else add('ok', '개발 키트의 사본이 있어요', `${copy.to} · ${copy.at.slice(0, 10)}`);
  if (f.kit.loose.length) add('warn', `까닭을 적지 않고 고친 틀 파일이 ${f.kit.loose.length}개 있어요`, `${f.kit.loose.slice(0, 4).join(', ')}. 새 틀을 넣으면 덮여요. 계속 쓸 것이면 core.cmd fix "고친 까닭"을 해요.`);
  if (f.server && !f.server.backupDir && f.server.dir === 'server-flask') add('bad', '과제 기록의 백업 자리를 안 정했어요', 'server-flask/config.json의 backupDir에 다른 디스크의 폴더를 적고 서버를 다시 켜요(docs/FLASK.md).');
  else if (f.server?.backupDir) add('ok', '과제 기록을 날마다 백업해요', f.server.backupDir);
  const blank = NOTES.filter(([k]) => !String(f.memo.notes[k] || '').trim()).map(([k]) => k);
  if (blank.length) add('warn', `사람만 아는 것 ${blank.length}칸이 비어 있어요`, `${blank.join(', ')}. handover.cmd note로 적거나 인쇄해서 손으로 채워요.`);
  return out;
}
module.exports = { NOTES, gather, gaps, memo, remember, readJson };
