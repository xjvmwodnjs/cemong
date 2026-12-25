'use strict';
// 둘러보기. 사내에 무엇이 있는지 모를 때 이 PC의 단서를 모으고, 아는 주소가 무엇인지 알려 준다.
// 사용자가 준 주소에만, 로그인하지 않고 GET으로만 물어본다. 답의 내용은 보여 주지도 남기지도 않는다(API 문서만 맞춤표에 쓰려고 저장한다).
const fs = require('node:fs');
const path = require('node:path');
const { DIR, FILE, readSheet, render, decode } = require('./align/sheet');
const { sectionOf: known } = require('./align/fields');
const { keepCopy, writeSafe } = require('./align/files');
const { createGetter } = require('./scout/http');
const { identify } = require('./scout/identify');
const { lookPc } = require('./scout/pc');
const { lines, pcLines, fieldsOf, sectionOf, kindOf } = require('./scout/report');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(DIR, '둘러본것.txt');
const MAX = 30;
const HELP = `둘러보기: 사내에 무엇이 있는지 알아봐요
  scout.cmd                   이 PC에서 알 수 있는 것(도메인, 쓰고 있는 서버, OpenCode와 모델, 프록시)
  scout.cmd 주소              그 주소가 무엇이고 어떻게 로그인하는지
  scout.cmd 주소 --as=위키    알아낸 것을 맞춤표의 [연결 위키] 빈칸에 적어 줘요
  scout.cmd 주소들.txt        한 줄에 하나씩 적은 주소를 차례로 봐요(최대 ${MAX}개)
브라우저 주소창에서 복사한 주소면 돼요. 로그인하지 않고 읽기만 하고, 다른 서버로는 가지 않아요.
답의 내용은 남기지 않아요. API 문서를 찾았을 때만 그 문서를 align 폴더에 저장해요.`;

// 비밀값이 섞이기 쉬운 물음표 뒤와 아이디·비밀번호는 떼고 쓴다.
function cleanUrl(text) {
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `//${text}`, 'https://localhost'); } catch { return ''; }
  return /^https?:$/.test(u.protocol) && /[.:]|^localhost$/.test(u.host) ? u.origin + u.pathname : '';
}

function parseArgs(argv, root) {
  const options = argv.filter((a) => a.startsWith('--'));
  const wrong = options.find((a) => !/^--as=./.test(a) && a !== '--help');
  if (wrong) throw new Error(`모르는 말이에요: ${wrong}\n\n${HELP}`);
  const as = options.find((a) => a.startsWith('--as='))?.slice(5).replace(/^연결\s*/, '').trim() || '';
  const urls = argv.filter((a) => !a.startsWith('--')).flatMap((given) => {
    const file = /\.txt$/i.test(given) && [path.resolve(root, given), path.join(root, DIR, given)].find((f) => fs.existsSync(f));
    const list = file ? decode(fs.readFileSync(file)).replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : [given];
    return list.map((x) => { const u = cleanUrl(x); if (!u) throw new Error(`주소가 아니에요: ${x.slice(0, 80)}\nhttps로 시작하는 주소나, 주소를 한 줄에 하나씩 적은 .txt 파일을 줘요.`); return u; });
  });
  const all = [...new Set(urls)];
  if (all.length > MAX) throw new Error(`주소는 한 번에 ${MAX}개까지 볼 수 있어요.`);
  if (as && all.length !== 1) throw new Error('--as는 주소 하나와 함께 써요.');
  if (as && known(`연결 ${as}`)?.database) throw new Error('업무 DB는 주소로 알아볼 수 없어요. 맞춤표에 직접 적어요.');
  return { help: options.includes('--help'), urls: all, as };
}

// 같은 주소의 앞 결과만 바꾸고 나머지는 둔다. 달라지는 구역이 있으면 사람이 적은 메모일 수 있어 전의 것을 사본으로 남긴다.
function save(root, parts) {
  const file = path.join(root, OUT);
  let old = '';
  try { old = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { /* 처음 */ }
  const kept = new Map(old.split(/^(?==== )/m).filter((x) => x.startsWith('=== ')).map((x) => [/^=== (.*) \(/.exec(x)?.[1] || x, x.trimEnd()]));
  const now = new Date().toLocaleString('sv-SE').slice(0, 16);
  const inside = (text = '') => text.split('\n').slice(1).join('\n').trim();
  if (parts.some(([title, body]) => kept.has(title) && inside(kept.get(title)) !== body.join('\n').trim())) keepCopy(root, [OUT]);
  for (const [title, body] of parts) kept.set(title, `=== ${title} (${now}) ===\n${body.join('\n')}`);
  writeSafe(file, `\uFEFF둘러본 것. scout.cmd가 적어요.\n\n${[...kept.values()].join('\n\n')}\n`.replace(/\n/g, '\r\n'));
}

// 파일과 연결의 이름. wiki.사내도메인 → wiki, 이름이 없는 서버는 주소와 포트로
function slug(r) {
  const { hostname, port } = new URL(r.origin);
  const name = /^[\d.]+$|:/.test(hostname) ? hostname.replace(/[^\da-f]+/gi, '-') : hostname.split('.')[0].replace(/[^a-z0-9-]/g, '');
  return [name, port].filter(Boolean).join('-') || 'api';
}
function saveDoc(root, r) {
  if (!r.doc) return '';
  const name = `${slug(r)}-api.json`;
  writeSafe(path.join(root, DIR, name), r.doc.text);
  return name;
}

// 빈칸만 채운다. 사람이 적은 값은 그대로 둔다.
function fill(root, as, r, docFile) {
  const fields = fieldsOf(r, { docFile, as });
  if (!Object.keys(fields).length) return '맞춤표에 적을 만큼 확실한 것이 없어 그대로 뒀어요.';
  const sheet = readSheet(root);
  if (sheet?.problems.length) return '맞춤표에 고칠 것이 있어 적지 않았어요. align.cmd로 먼저 봐요.';
  const name = `연결 ${as}`;
  const section = known(name);
  const raw = structuredClone(sheet?.raw || {});
  const cells = { ...raw[name] };
  if (!section && !cells['영문 이름']) cells['영문 이름'] = `s-${slug(r)}`.slice(0, 30);
  const added = Object.keys(fields).filter((k) => !cells[k] && (!section || section.fields.some((f) => f.key === k)));
  if (!added.length) return `맞춤표의 [${name}]은 이미 채워져 있어 그대로 뒀어요.`;
  for (const k of added) cells[k] = fields[k];
  raw[name] = cells;
  if (sheet) keepCopy(root, [FILE]);
  writeSafe(path.join(root, FILE), render(raw));
  return `맞춤표의 [${name}]에 적었어요: ${added.join(', ')}. align.cmd로 확인해 봐요.`;
}

async function main(argv, { root = ROOT, say = console.log, pc = lookPc, getter = createGetter } = {}) {
  const { help, urls, as } = parseArgs(argv, root);
  if (help) { say(HELP); return { code: 0, results: [] }; }
  if (!urls.length) {
    say('이 PC를 보고 있어요. 20초쯤 걸려요.\n');
    const all = pcLines(await pc());
    say(all.join('\n'));
    save(root, [['이 PC', all]]);
    say(`\n저장한 곳: ${OUT}\n다른 쓰는 법: scout.cmd --help`);
    return { code: 0, results: [] };
  }
  const results = [];
  for (const url of urls) {
    const r = await identify(url, getter({ origin: new URL(url).origin }), { expect: kindOf(as) });
    const docFile = saveDoc(root, r);
    const { short, long } = lines(r, { docFile, as, filled: as && !r.error ? fill(root, as, r, docFile) : '' });
    say(`${short.join('\n')}\n`);
    if (!as && sectionOf(r) && Object.keys(fieldsOf(r)).length) say(`맞춤표에 바로 적으려면: scout.cmd ${url} "--as=${sectionOf(r)}"\n`);
    save(root, [[r.address, long]]);
    results.push({ ...r, docFile });
  }
  say(`자세한 것: ${OUT}`);
  return { code: results.every((r) => r.error) ? 1 : 0, results };
}
module.exports = { main, parseArgs, cleanUrl };

if (require.main === module) main(process.argv.slice(2)).then(({ code }) => { process.exitCode = code; }, (e) => { console.error(e.message || e); process.exitCode = 2; });
