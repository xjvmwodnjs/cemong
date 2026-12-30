'use strict';
// 장부 관리 도구(ledger.cmd)가 하는 일. 저장소를 처음부터 다 읽어 메모리에 펼쳐 보고, 바꾸는 일은 yes가 있을 때만 한다.
// 사람별로 세거나 줄 세우지 않고, 걸린 개인정보의 값은 보여 주지 않는다. 파일이 깨졌을 때만 고칠 파일의 이름을 알려 준다.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { redact, privateError } = require('../team/redact');
const { VERSION: GUARD } = require('../store/guard');
const { openCache } = require('./cache');
const { createLedger, dayKey } = require('./service');
const { openStorage } = require('./storage');
const { checkStorage, checkReading } = require('./storage/contract');
const { readLines, parseName } = require('./log');
const { expired, REPORT_DAYS } = require('./keep');
const { buildExport, FORMATS } = require('./export');
const { readTable } = require('./importCsv');
const { STAGES, KINDS } = require('./schema');
const { squash } = require('./guess');

const PART = 900000; // 한 번에 되살리는 바이트. 사내 API가 받는 크기보다 작게 둔다
const FILE_MAX = 1600000; // 사내 API가 한 번에 바꿀 수 있는 크기보다 내 파일이 커지면 나중에 내용을 지울 수 없다
const MARK = 'cemong-ledger-backup';
const YES = '이대로 하려면 끝에 --yes를 붙여 다시 실행해 줘.';
const size = (n) => (n < 1024 ? `${n}바이트` : n < 1048576 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1048576).toFixed(1)}MB`);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const count = (map, key, n = 1) => map.set(key, (map.get(key) || 0) + n);
const some = (list, n = 10) => [...list.slice(0, n), ...(list.length > n ? [`  … 외 ${list.length - n}개`] : [])];
const memoryKv = () => { const map = new Map(); return { get: (k, d) => (map.has(k) ? map.get(k) : d), set: (k, v) => { map.set(k, v); } }; };

function createLedgerAdmin({ storage, getConfig, policy = () => ({}), now = () => new Date(), also = async () => [] }) { // also: 같은 서버에 함께 두는 것(우편함, 게시판)이 되는지 보고 할 말
  const today = () => dayKey(now());
  const myId = () => getConfig().user.id;
  // 저장소 전체를 메모리에 펼친다. 보기만 할 때는 누구의 것도 아닌 번호로 열어, 뒷정리 같은 일이 저절로 일어나지 않게 한다.
  async function open(run, { me = false } = {}) {
    const cache = openCache(':memory:');
    const as = me ? getConfig : () => ({ ...getConfig(), user: { id: 'ledger-admin', name: '', nickname: '' } });
    cache.setMeta('guard', GUARD); cache.setMeta('keptDay', today());
    const ledger = createLedger({ cache, getStorage: () => storage, getConfig: as, policy, kv: memoryKv(), now, waitMs: 300000 });
    try {
      const r = await ledger.sync({ full: true });
      if (!r.ok) throw new Error(r.error || '저장소를 읽지 못했어.');
      return await run(ledger, cache);
    } finally { ledger.close(); }
  }
  const done = (lines, ok = true) => ({ ok, lines });
  const needMe = () => { if (!myId()) throw new Error('이 PC에서 CE몽을 한 번 켠 뒤에 다시 해 줘. 내 번호가 아직 없어.'); };
  const needBoss = (ledger) => {
    const { managers } = ledger.info();
    if (!managers.length) throw new Error('아직 관리자가 없어. ledger.cmd team --manager=me 로 먼저 정해 줘.');
    if (!managers.includes(myId())) throw new Error('팀 보관함 관리자만 할 수 있어. 설정 → 팀 보관함 → 팀 전체 설정에서 관리자를 볼 수 있어.');
  };

  const commands = {
    status: () => open((ledger, cache) => {
      const h = cache.health();
      const info = ledger.info();
      const list = ledger.projects({ all: true });
      const filled = cache.segments().filter((s) => s.size); // 저장소 확인이 비워 둔 시험 파일은 세지 않는다
      const months = filled.map((s) => parseName(s.name).month).sort();
      const stages = Object.entries(STAGES).map(([k, label]) => [label, list.filter((p) => p.stage === k).length]).filter(([, n]) => n).map(([l, n]) => `${l} ${n}`);
      const lost = lostRecords(ledger, cache);
      return done([
        `저장소: ${storage.id === 'folder' ? '공유 폴더' : '사내 API'} · ${storage.where}`,
        `팀 이름: ${info.name || '(없음)'} · 관리자 ${info.managers.length}명 · 끝난 과제 보존 ${info.keepMonths ? `${info.keepMonths}개월` : '계속'}`,
        `과제 ${list.length}개${stages.length ? ` (${stages.join(', ')})` : ''} · 기록 ${h.records}건 · 열린 일 ${list.reduce((n, p) => n + p.open, 0)}건`,
        `파일 ${filled.length}개, ${size(h.bytes)}${months.length ? ` · ${months[0]} ~ ${months.at(-1)}` : ''}`,
        h.broken || h.cut ? `살펴볼 것: 깨진 줄 ${h.broken}개, 빠지거나 바뀐 곳 ${h.cut}곳 → ledger.cmd verify` : '깨지거나 빠진 줄 없음',
        ...(h.newer ? [`더 새 버전의 CE몽이 쓴 줄 ${h.newer}개 → 이 폴더의 CE몽도 새 버전으로 바꿔 줘`] : []),
        ...(lost ? [`갈 곳 없는 기록 ${lost}건 → 과제를 만든 사람의 파일이 사라졌을 수 있어. ledger.cmd restore로 되살릴 수 있는지 봐 줘`] : [])
      ]);
    }),

    // 빈 저장소면 약속을 모두, 이미 쓰는 저장소면 읽기만 본다. 공유 폴더는 시험 폴더를 따로 만들어 언제나 모두 본다.
    async check() {
      if (storage.id === 'folder') {
        const reach = await storage.check();
        if (!reach.ok) return done([`막힘: ${reach.error}`], false);
        const area = path.join(storage.where, `.cemong-check-${process.pid}-${Date.now()}`);
        try { fs.mkdirSync(area); } catch (e) { return done([`막힘: 폴더를 만들지 못했어(${e.code}). 팀원 모두에게 "수정" 권한이 있어야 해.`], false); }
        let r;
        try { r = await checkStorage(() => openStorage({ kind: 'folder', dir: area })); } finally { fs.rmSync(area, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
        return done(r.ok ? [`좋아! 저장소가 약속 ${r.steps}가지를 모두 지켜.`] : ['약속과 다른 것:', ...r.problems.map((p) => `  - ${p}`)], r.ok);
      }
      const reach = await storage.check();
      if (!reach.ok) return done([`막힘: ${reach.error}`], false);
      const used = (await storage.list({ from: '' })).some((f) => f.size > 0) || Boolean(await storage.readInfo());
      const r = used ? await checkReading(storage) : await checkStorage(() => storage, { prefix: `check-${randomUUID().slice(0, 6)}` });
      const more = r.ok ? await also() : [];
      return done(r.ok ? [used ? `좋아! 읽기는 약속대로야(파일 ${r.files}개). 이미 쓰는 저장소라 쓰기는 시험하지 않았어. 쓰기까지 보려면 빈 저장소를 이어서 해 줘.` : `좋아! 저장소가 약속 ${r.steps}가지를 모두 지켜. 시험 파일의 내용은 비워 뒀어.`, ...more]
        : ['약속과 다른 것 (specs/ledger-storage.json과 견줘 봐):', ...r.problems.map((p) => `  - ${p}`)], r.ok);
    },

    async verify() {
      const files = (await storage.list({ from: '' })).filter((f) => f.size);
      const owner = new Map();
      const bad = [];
      let lines = 0;
      let newer = 0;
      for (const f of files) {
        const bytes = await storage.read(f.name, 0);
        const r = readLines(bytes, { name: f.name });
        const { author } = parseName(f.name);
        let copied = 0;
        for (const e of r.events) { if (owner.has(e.id) && owner.get(e.id) !== author) copied += 1; else owner.set(e.id, author); }
        lines += r.events.length;
        newer += r.newer;
        const why = [r.broken && `읽지 못하는 줄 ${r.broken}개`, r.cut && `빠지거나 바뀐 곳 ${r.cut}곳`, copied && `다른 파일과 번호가 겹치는 줄 ${copied}개`, bytes.length > r.used && '쓰다 끊긴 줄'].filter(Boolean);
        if (why.length) bad.push(`  ${f.name}: ${why.join(', ')}`);
      }
      return done([`파일 ${files.length}개, 줄 ${lines}개를 처음부터 읽어 봤어.`, ...(newer ? [`더 새 버전이 쓴 줄 ${newer}개는 건너뛰었어.`] : []),
        ...(bad.length ? [`살펴볼 파일 ${bad.length}개:`, ...some(bad, 30), '앱은 이런 줄을 건너뛰고 나머지를 그대로 보여 줘. 앱 밖에서 고친 적이 있는지 확인하고, 필요하면 ledger.cmd restore로 되살려 줘.'] : ['모두 온전해!'])], !bad.length);
    },

    privacy: ({ yes = false }) => open(async (ledger, cache) => {
      const kinds = new Map();
      const found = new Map();
      let total = 0;
      for (const row of cache.texts()) {
        const e = cache.read(row);
        total += 1;
        const hits = [e.by, ...Object.entries(e.set).filter(([k]) => ['name', 'aliases', 'customer', 'goal', 'title', 'text', 'tags'].includes(k)).flatMap(([, v]) => v)]
          .filter((v) => typeof v === 'string').flatMap((v) => redact(v, { extraPatterns: policy().redactPatterns || [] }).hits);
        if (privateError(e.set.title ?? e.set.name, e.set.text ?? e.set.goal)) hits.push({ type: '사적인 내용', count: 1 });
        if (!hits.length) continue;
        for (const h of hits) count(kinds, h.type, h.count);
        found.set(e.on, e.op.startsWith('project.') ? 'project' : 'record');
      }
      const records = [...found].filter(([, k]) => k === 'record').map(([id]) => id);
      const projects = [...found].filter(([, k]) => k === 'project').map(([id]) => id);
      if (!found.size) return done([`적힌 것 ${total}개를 지금 규칙으로 다시 봤어. 걸린 것이 없어!`]);
      const lines = [`적힌 것 ${total}개를 지금 규칙으로 다시 봤어. 걸린 것: 기록 ${records.length}건, 과제 ${projects.length}개`, `  ${[...kinds].map(([k, n]) => `${k} ${n}곳`).join(', ')} (값은 보여 주지 않아)`,
        ...some(records.map((id) => `  기록 ${id}`), 30), ...some(projects.map((id) => `  과제 ${id}`), 30)];
      const open2 = records.filter((id) => cache.record(id) && !cache.record(id).hidden);
      const note = '남긴 사람의 CE몽이 새 규칙으로 켜지면 스스로 고쳐 적어. 과제 글은 팀 보관함에서 바로 고칠 수도 있어.';
      if (!yes) return done([...lines, note, ...(open2.length ? [`기록 ${open2.length}건을 지금 모두에게 안 보이게 가리려면 끝에 --yes를 붙여 줘. 가린 지 ${REPORT_DAYS}일이 지나면 ledger.cmd keep이 내용을 지워.`] : [])], false);
      needMe();
      const left = await open(async (mine) => { const out = []; for (const id of open2) { const r = await mine.report(id); if (!r.ok || !r.verified) out.push(id); } return out; }, { me: true });
      return done([...lines, left.length ? `${open2.length - left.length}건을 가렸고 ${left.length}건은 저장하지 못했어. 다시 해 줘.` : `${open2.length}건을 모두에게 안 보이게 가렸어. 남긴 사람의 CE몽이 고쳐 달라고 알려 줘.`], !left.length);
    }),

    export: ({ dir }) => {
      if (!dir) throw new Error('저장할 폴더를 적어 줘. 예: ledger.cmd export D:\\보관\\과제장부');
      return open(async (ledger) => {
        fs.mkdirSync(dir, { recursive: true });
        const made = [];
        for (const format of Object.keys(FORMATS)) { const r = await buildExport(ledger, { format }); const file = path.join(dir, r.name); fs.writeFileSync(file, r.bytes); if (!fs.readFileSync(file).equals(r.bytes)) throw new Error(`${r.name}을(를) 다시 읽어 보니 달라. 저장할 곳을 바꿔 줘.`); made.push(r); }
        return done([`과제 ${made[0].projects}개, 기록 ${made[0].records}건을 내보냈어: ${dir}`, ...made.map((r) => `  ${r.name}`), '가려 둔 기록은 넣지 않았어. 파일에는 업무 내용이 그대로 있으니 함께 보는 사람을 생각해서 둘 곳을 골라 줘.']);
      });
    },

    import: ({ file, yes = false }) => {
      if (!file) throw new Error('CSV 파일을 적어 줘. 예: ledger.cmd import 과제목록.csv');
      needMe();
      const table = readTable(fs.readFileSync(file), { today: today() });
      if (!table.ok) return done([`막힘: ${table.error}`], false);
      return open(async (ledger) => {
        const known = new Map(ledger.projects({ all: true }).flatMap((p) => [p.name, ...p.aliases].map((n) => [squash(n), p.id])));
        const ids = new Map();
        const fresh = [];
        const problems = [...table.problems];
        let washed = 0;
        for (const { key, project } of table.projects) {
          const old = known.get(key);
          if (old) { ids.set(key, old); continue; }
          const p = ledger.prepareProject(project);
          if (p.ok) { fresh.push({ key, project: p.value }); washed += p.removed; } else problems.push({ line: 0, reason: `과제 하나를 넣을 수 없어: ${p.errors.join(' ')}` });
        }
        // 과제가 아직 없으니 기록은 아무 과제 번호로 먼저 살펴본다.
        const probe = randomUUID();
        const ready = [];
        let same = 0;
        const marks = new Set();
        for (const { line, project: key, record } of table.records) {
          if (!ids.has(key) && !fresh.some((f) => f.key === key)) { problems.push({ line, reason: '과제를 넣을 수 없어 함께 뺐어' }); continue; }
          if (ledger.byMark(record.mark) || marks.has(record.mark)) { same += 1; continue; }
          const p = ledger.prepareRecord({ ...record, project: ids.get(key) || probe });
          const errors = p.errors.filter((e) => ids.has(key) || !e.startsWith('그 과제를 찾지 못했어'));
          if (errors.length) { problems.push({ line, reason: errors.join(' ') }); continue; }
          marks.add(record.mark); washed += p.removed; ready.push({ key, record });
        }
        const bytes = Buffer.byteLength(JSON.stringify([fresh, ready])) + 400 * (fresh.length + ready.length);
        const month = now().toISOString().slice(0, 7);
        const mine = (await storage.list({ from: month })).find((f) => f.name === `${myId()}/${month}.jsonl`)?.size || 0;
        if (storage.id === 'api' && mine + bytes > FILE_MAX) return done([`막힘: 한 달에 한 사람이 넣을 수 있는 양(${size(FILE_MAX)})을 넘어. 파일을 나눠 다음 달에 마저 넣거나 다른 사람이 나눠 넣어 줘.`], false);
        const kinds = new Map();
        for (const { record } of ready) count(kinds, KINDS[record.kind].label);
        const lines = [`새 과제 ${fresh.length}개, 이미 있는 과제 ${ids.size}개(내용은 그대로 둠), 새 기록 ${ready.length}건${same ? `, 이미 넣은 기록 ${same}건` : ''}`,
          ...some(fresh.map((f) => `  + ${f.project.name}${f.project.customer ? ` (${f.project.customer})` : ''} · ${STAGES[f.project.stage]}`)), ...(kinds.size ? [`  기록 종류: ${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ')}`] : []),
          ...(washed ? [`개인정보 같은 것 ${washed}곳은 빼고 넣어.`] : []), ...(table.long ? [`4000자를 넘는 내용 ${table.long}건은 앞부분만 넣어.`] : []), ...(table.unread.length ? [`읽지 않은 칸: ${table.unread.join(', ')}`] : []),
          ...(problems.length ? [`넣지 못하는 줄 ${problems.length}개:`, ...some(problems.map((p) => `  ${p.line ? `${p.line}번째 줄` : '-'}: ${p.reason}`), 20)] : [])];
        if (!fresh.length && !ready.length) return done([...lines, '새로 넣을 것이 없어.'], !problems.length);
        if (!yes) return done([...lines, `남긴 사람은 내 별명(${ledger.alias() || '이름 없음'})으로 적혀. ${YES}`]);
        if (fresh.length) {
          const r = await ledger.addProjects(fresh.map((f) => f.project));
          if (!r.ok || !r.verified) throw new Error(r.error || ledger.status().error || '과제를 저장하지 못했어.');
          r.ids.forEach((id, i) => ids.set(fresh[i].key, id));
        }
        if (ready.length) {
          const r = await ledger.addRecords(ready.map(({ key, record }) => ({ ...record, project: ids.get(key) })));
          if (!r.ok || !r.verified) throw new Error(`기록을 다 저장하지 못했어. 같은 파일로 다시 하면 빠진 것만 넣어. ${r.error || ledger.status().error || ''}`.trim());
        }
        return done([...lines, '저장하고 다시 읽어 확인했어!']);
      }, { me: true });
    },

    keep: ({ yes = false }) => open(async (ledger, cache) => {
      const info = ledger.info();
      const due = expired({ cache, root: ledger.root, now, keepMonths: info.keepMonths });
      const lines = [info.keepMonths ? `끝난 지 ${info.keepMonths}개월이 지난 과제 ${due.projects}개와 거기 남긴 기록 ${due.records}건` : '끝난 과제의 보존 기간을 정하지 않아서 과제는 지우지 않아(정하는 법: ledger.cmd team --keep=24).', `개인정보로 신고된 지 ${REPORT_DAYS}일이 지난 기록 ${due.reports}건`, `관리자가 지웠는데 내용이 남아 있는 기록 ${due.erased}건`];
      if (!due.ids.length) return done([...lines, '지울 것이 없어.']);
      if (!yes) return done([...lines, `떠난 사람이 남긴 것까지 저장소에서 내용을 지워. 되돌릴 수 없어. ${YES}`]);
      needBoss(ledger);
      cache.purge([...new Set(due.ids)], { over: true });
      const r = await ledger.sync();
      const left = cache.wipes().length;
      return left ? done([...lines, `${left}줄을 지우지 못했어: ${r.error || '저장소가 받아 주지 않아.'}`, '다른 사람의 파일을 고칠 수 있는 권한이 있는 PC에서 다시 해 줘.'], false) : done([...lines, '내용을 지우고 다시 읽어 확인했어.']);
    }),

    async backup({ dir, days = 0 }) {
      if (!dir) throw new Error('사본을 둘 폴더를 적어 줘. 예: ledger.cmd backup E:\\백업');
      const stamp = `${today().replaceAll('-', '')}-${now().toTimeString().slice(0, 8).replaceAll(':', '')}`; // 이 PC의 시각
      const to = path.join(dir, `cemong-ledger-${stamp}`);
      if (path.resolve(to).toLowerCase().startsWith(`${path.resolve(String(storage.where)).toLowerCase()}${path.sep}`) && storage.id === 'folder') throw new Error('팀 폴더 안에는 사본을 두지 않아. 그 폴더가 사라지면 사본도 함께 사라져. 다른 곳을 골라 줘.');
      const files = {};
      let total = 0;
      for (const f of await storage.list({ from: '' })) {
        const bytes = await storage.read(f.name, 0);
        const whole = bytes.subarray(0, bytes.lastIndexOf(10) + 1); // 쓰는 중인 줄은 다음 사본에 담는다
        if (!whole.length) continue;
        const file = path.join(to, 'log', ...f.name.split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, whole);
        files[f.name] = { size: whole.length, sha256: hash(whole) };
        total += whole.length;
      }
      if (!total) return done(['저장소가 비어 있어서 사본을 만들지 않았어.'], false);
      for (const [name, f] of Object.entries(files)) if (hash(fs.readFileSync(path.join(to, 'log', ...name.split('/')))) !== f.sha256) throw new Error('적은 사본을 다시 읽어 보니 달라. 다른 곳에 해 줘.');
      fs.writeFileSync(path.join(to, 'about.json'), `${JSON.stringify({ what: MARK, at: now().toISOString(), info: await storage.readInfo() || '', files }, null, 1)}\n`);
      const old = days > 0 ? backupsIn(dir).filter((b) => (now() - new Date(b.at)) / 86400000 >= days) : [];
      for (const b of old) fs.rmSync(b.dir, { recursive: true, force: true });
      return done([`사본을 만들었어: ${to}`, `  파일 ${Object.keys(files).length}개, ${size(total)}`, ...(old.length ? [`${days}일이 지난 사본 ${old.length}개를 지웠어.`] : []),
        ...(days > 0 ? [] : ['나중에 장부에서 지운 내용도 사본에는 남아 있어. 오래된 사본을 스스로 지우게 하려면 --days=30처럼 붙여 줘.'])]);
    },

    // 없어졌거나 뒤가 잘린 파일만 되살린다. 내용이 달라진 파일은 누가 지운 것일 수 있어 건드리지 않는다.
    async restore({ dir, yes = false }) {
      const from = dir && readBackup(dir);
      if (!from) throw new Error('사본 폴더를 적어 줘(about.json이 들어 있는 cemong-ledger-… 폴더).');
      const live = new Map((await storage.list({ from: '' })).map((f) => [f.name, f]));
      const todo = [];
      let same = 0;
      const changed = [];
      for (const [name, f] of Object.entries(from.files)) {
        if (!parseName(name)) continue;
        const bytes = fs.readFileSync(path.join(dir, 'log', ...name.split('/')));
        if (hash(bytes) !== f.sha256) throw new Error(`사본 파일이 상했어: ${name}`);
        const now2 = live.has(name) ? await storage.read(name, 0) : Buffer.alloc(0);
        if (now2.length >= bytes.length && now2.subarray(0, bytes.length).equals(bytes)) same += 1;
        else if (now2.length < bytes.length && bytes.subarray(0, now2.length).equals(now2)) todo.push({ name, at: now2.length, bytes });
        else changed.push(name);
      }
      const info = from.info && !await storage.readInfo() ? from.info : '';
      const lines = [`사본 ${dayKey(new Date(from.at))}: 그대로인 파일 ${same}개, 되살릴 파일 ${todo.length}개${info ? ', 팀 설정' : ''}`, ...some(todo.map((t) => `  + ${t.name} (${t.at ? '뒤가 잘림' : '없어짐'})`)),
        ...(changed.length ? [`내용이 달라진 파일 ${changed.length}개는 그대로 둬. 누군가 지운 내용이 사본에서 되살아나지 않게 하려는 거야.`] : [])];
      if (!todo.length && !info) return done([...lines, '되살릴 것이 없어.']);
      if (!yes) return done([...lines, YES]);
      for (const { name, at, bytes } of todo) {
        for (let start = at; start < bytes.length;) {
          let end = Math.min(bytes.length, start + PART);
          if (end < bytes.length) end = bytes.lastIndexOf(10, end) + 1 || bytes.length;
          if (end <= start) end = bytes.indexOf(10, start) + 1 || bytes.length;
          const r = await storage.append(name, bytes.subarray(start, end), start);
          if (!r.ok) throw new Error(`${name}이(가) 그사이 바뀌었어. 다시 해 줘.`);
          start = end;
        }
        if (!(await storage.read(name, 0)).subarray(0, bytes.length).equals(bytes)) throw new Error(`${name}을(를) 다시 읽어 보니 달라.`);
      }
      if (info) await storage.writeInfo(info);
      return done([...lines, '되살리고 다시 읽어 확인했어. 팀원의 CE몽은 다음에 맞출 때 스스로 받아.', '사본을 만든 뒤에 지웠던 내용이 함께 돌아왔을 수 있어. 쓴 사람의 CE몽이 켜지면 다시 지우고, 떠난 사람의 것은 ledger.cmd keep과 privacy로 봐 줘.']);
    },

    team: ({ name, keep, manager }) => open(async (ledger) => {
      const show = (i) => [`팀 이름: ${i.name || '(없음)'}`, `끝난 과제 보존: ${i.keepMonths ? `${i.keepMonths}개월` : '계속'}`, `관리자: ${i.managers.map((m) => (m === myId() ? `${m} (나)` : m)).join(', ') || '(없음)'}`, `내 번호: ${myId() || '(CE몽을 한 번 켜면 생겨)'}`];
      if (name === undefined && keep === undefined && manager === undefined) return done(show(ledger.info()));
      needMe();
      const add = manager === undefined ? [] : String(manager).split(',').map((m) => (m.trim() === 'me' ? myId() : m.trim()));
      const r = await ledger.setInfo({ ...(name === undefined ? {} : { name }), ...(keep === undefined ? {} : { keepMonths: keep }), ...(add.length ? { managers: [...ledger.info().managers, ...add] } : {}) });
      return r.ok ? done([...show(r.info), '저장하고 다시 읽어 확인했어.']) : done([`막힘: ${r.error}`], false);
    }, { me: true })
  };

  async function run(name, args = {}) {
    if (!Object.hasOwn(commands, name)) return done(['모르는 일이야.'], false);
    try { return await commands[name](args); } catch (error) { return done([`막힘: ${error.message}`], false); }
  }
  return { run };
}

function lostRecords(ledger, cache) { return cache.totals().filter((t) => !ledger.root(t.project)).reduce((n, t) => n + t.count, 0); }
function readBackup(dir) {
  try { const a = JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')); return a.what === MARK && a.files && !Number.isNaN(Date.parse(a.at)) ? a : null; } catch { return null; }
}
function backupsIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && /^cemong-ledger-\d{8}-\d{6}$/.test(d.name))
    .map((d) => ({ dir: path.join(dir, d.name), at: readBackup(path.join(dir, d.name))?.at })).filter((b) => b.at);
}
const ADMIN_COMMANDS = ['status', 'check', 'verify', 'privacy', 'export', 'import', 'keep', 'backup', 'restore', 'team'];
module.exports = { createLedgerAdmin, ADMIN_COMMANDS };
