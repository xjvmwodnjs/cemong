'use strict';
// 인계 도구. 지금 사정을 읽어 인계서 한 장을 만들고, 키트의 사본을 팀이 함께 쓰는 곳에 둔다. 안내서는 docs/HANDOVER.md
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { NOTES, gather, gaps, memo, remember } = require('./handover/facts');
const { page } = require('./handover/page');
const { keep, secretIn } = require('./handover/keep');
const { home } = require('./release/key');
const { runInApp } = require('../work/lib/try');

const ROOT = path.resolve(__dirname, '..');
const HELP = `인계 도구 (내가 없어도 CE몽이 돌아가게)
  handover.cmd                  지금 사정을 살펴 인계서를 만들어요(인계 폴더의 HTML. 인쇄할 수 있어요)
  handover.cmd check            챙길 것만 봐요
  handover.cmd note             사람만 아는 것 여덟 칸을 봐요
  handover.cmd note "칸" "내용"   칸을 채워요. 예: handover.cmd note "서버가 있는 곳" "3층 서버실의 과제 서버"
  handover.cmd keep "폴더"       키트의 사본과 인계서를 팀이 함께 쓰는 폴더에 둬요. 다음부터는 handover.cmd keep만
비밀번호, 열쇠, 사람 이름, 과제 내용은 인계서에도 사본에도 넣지 않아요. 자세한 것은 docs/HANDOVER.md`;
const MARK = { bad: '먼저', warn: '챙김', hand: '확인', ok: '좋음' };
const stop = (text) => Object.assign(new Error(text), { friendly: true });
const localDay = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// 서버가 아는 것(관리자 수, 조직장, 백업)은 비밀값을 가진 앱만 물어볼 수 있다. 관리자의 PC가 아니거나 앱이 켜져 있으면 없이 만든다
async function askServer(root) {
  const before = process.exitCode; let text = '';
  await runInApp(root, { name: 'lead' }, (t) => { text += `${t}\n`; }, { limitMs: 60000 });
  process.exitCode = before;
  const line = text.split('\n').find((l) => l.startsWith('LEAD ['));
  try { return JSON.parse(line.slice(5)); } catch { return null; }
}

async function main(argv, { root = ROOT, dataDir = path.join(process.env.APPDATA || '', 'CEmong'), releaseDir = home(), say = console.log, now = () => new Date(), ask = askServer, show = open } = {}) {
  const [name = 'make', ...rest] = argv.filter((a) => a !== '--ok'); const ok = argv.includes('--ok');
  const look = async () => { const f = gather({ root, dataDir, releaseDir, now: now() }); return { f, items: gaps(f) }; };
  const print = (items) => say(items.map((g) => `  [${MARK[g.how]}] ${g.title}\n         ${g.text}`).join('\n'));
  const server = async (f) => { if (f.team.store !== 'api') return null; say('서버에도 물어보는 중이에요(1분쯤)...'); const r = await ask(root); if (!r) say('서버의 사정은 함께 적지 못했어요. 관리자의 PC에서 CE몽을 끄고 하면 적어요. 없어도 괜찮아요.'); return r; };
  const commands = {
    async check() { const { f, items } = await look(); const more = await server(f) || []; print([...items, ...more]); return [...items, ...more].some((g) => g.how === 'bad') ? 1 : 0; },
    async make() {
      const { f, items } = await look(); const served = await server(f);
      const file = path.join(root, '인계', `CE몽_인계서_${localDay(f.now)}.html`);
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, page(f, { gaps: items, served }));
      print([...items, ...(served || [])].filter((g) => g.how !== 'ok'));
      say(`\n인계서를 만들었어요: ${file}\n팀이 아는 곳에 두거나 인쇄해요. handover.cmd keep "폴더"를 하면 키트의 사본과 함께 둬요.`);
      show(file); return 0;
    },
    async note() {
      const { notes } = memo(root); const [key, ...words] = rest; const value = words.join(' ').trim();
      if (!key) { say(NOTES.map(([k, hint]) => `  ${k}: ${notes[k] || `(비어 있음) ${hint}`}`).join('\n')); return 0; }
      const hit = NOTES.find(([k]) => k === key) || NOTES.filter(([k]) => k.replace(/\s/g, '').includes(key.replace(/\s/g, '')))[0];
      if (!hit) throw stop(`그런 칸이 없어요. 쓸 수 있는 칸: ${NOTES.map(([k]) => k).join(', ')}`);
      if (!value) throw stop(`내용을 함께 적어요. 예: handover.cmd note "${hit[0]}" "…"`);
      if (secretIn(value)) throw stop('비밀번호나 열쇠처럼 보여서 적지 않았어요. 어디에 보관했는지만 적어요.');
      remember(root, { notes: { ...notes, [hit[0]]: value.slice(0, 500) } }); say(`적었어요. ${hit[0]}: ${value.slice(0, 500)}`); return 0;
    },
    async keep() {
      const to = rest[0] || memo(root).copy?.to; if (!to) throw stop('어디에 둘지 적어요. 예: handover.cmd keep "\\\\files.example.internal\\ce-team"');
      const { f } = await look(); say('사본을 만드는 중이에요(몇 분 걸려요)...');
      const copied = keep({ root, to, version: f.kit.version, now: f.now, ok, write(file) {
        remember(root, { copy: { to: path.resolve(to), at: f.now.toISOString(), version: f.kit.version } });
        const again = gather({ root, dataDir, releaseDir, now: f.now }); fs.writeFileSync(file, page(again, { gaps: gaps(again) }));
      } });
      say(`키트의 사본과 인계서를 뒀어요.\n  ${copied.at} (파일 ${copied.files}개)\n${copied.cleaned ? `  오래된 사본 ${copied.cleaned}개는 치웠어요.\n` : ''}새 버전을 내보낼 때마다 handover.cmd keep을 한 번 하면 늘 새것이 있어요.`); return 0;
    }
  };
  try { if (!Object.hasOwn(commands, name)) { say(HELP); return name === 'help' || name === '--help' ? 0 : 1; } return await commands[name](); } catch (e) { if (!e.friendly) throw e; say(e.message); return 1; }
}
// 사람이 창에서 열었을 때만 브라우저로 보여 준다. 사내 AI가 부르면 파일만 만든다
function open(file) { if (process.stdout.isTTY && process.platform === 'win32') spawn('explorer.exe', [file], { detached: true, stdio: 'ignore' }).unref(); }

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 2; });
module.exports = { main };
