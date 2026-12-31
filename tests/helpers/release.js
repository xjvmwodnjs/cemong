'use strict';
// 자동 업데이트 시험에 쓰는 작은 배포본과 열쇠. 진짜 배포본은 300MB라 시험마다 만들 수 없다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync, sign } = require('node:crypto');
const { buildManifest } = require('../../scripts/package');
const { pack } = require('../../scripts/release/pack');
const place = require('../../scripts/release/place');
const { message } = require('../../app/main/update/envelope');

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { key: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    seal(payload) { const bytes = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)); return { sealed: bytes.toString('base64'), sign: sign(null, message(bytes), privateKey).toString('base64') }; } };
};
const temp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-update-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })); return dir; };
const put = (dir, files) => { for (const [rel, data] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), data); } };
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch { return null; } };
const json = (...p) => { const text = read(...p); return text === null ? null : JSON.parse(text); };

// 배포본 하나. more로 파일을 더하거나 바꾼다
function makeApp(dir, { version = '1.0.0', release = 100, more = {} } = {}) {
  put(dir, { 'CEmong.exe': 'exe', 'resources/app/package.json': JSON.stringify({ version }), 'resources/app/app/main/main.js': `// ${version}`, 'resources/app/app/main/update/helper.js': '//', 'resources/big.bin': Buffer.alloc(1500000, 7), ...more });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(buildManifest(dir, { version, release, dbSchemaVersion: 1 })));
  return dir;
}
// 새 판을 만들어 보낼 곳(to)에 둔다. card로 안내문의 값을 바꾼다
async function publish({ t, to, keys, version = '1.1.0', release = 200, more, card = {}, turn = 1000 }) {
  const app = makeApp(temp(t), { version, release, more });
  fs.mkdirSync(path.join(to, 'releases', 'files'), { recursive: true });
  const out = temp(t);
  const packed = await pack({ app, out, version, release, turn, over: 0 });
  Object.assign(packed.card, card);
  await place.put({ to, from: out, packed, seal: keys.seal });
  return { app, packed, again: (change) => { Object.assign(packed.card, change, { turn: change.turn || packed.card.turn + 1 }); place.announce(to, packed.card, keys.seal); } };
}
module.exports = { pair, temp, put, read, json, makeApp, publish };
