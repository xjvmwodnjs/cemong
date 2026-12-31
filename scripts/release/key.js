'use strict';
/* 배포 열쇠. 새 판에 서명하는 비밀 열쇠는 담당자의 PC(%APPDATA%\CEmong-release)에만 있고, 담당자가 정한 암호로 잠겨 있다.
   서버, 공유 폴더, 저장소, 배포본에는 두지 않는다. 배포본에는 확인만 할 수 있는 공개 열쇠가 policy.json에 들어간다. */
const fs = require('node:fs');
const path = require('node:path');
const { generateKeyPairSync, createPrivateKey, createPublicKey, sign, scryptSync, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { message } = require('../../app/main/update/envelope');

const KEY_FILE = 'release-key.json';
const SHORT = 10; // 암호의 가장 짧은 길이
const home = () => path.join(process.env.APPDATA || '', 'CEmong-release');
const stop = (text) => Object.assign(new Error(text), { friendly: true });
// 암호를 하나 맞혀 보는 데 0.5초쯤 걸리게 한다. 파일이 새어 나가도 암호를 마구 넣어 볼 수 없다
const lockOf = (pass, salt) => scryptSync(String(pass).normalize('NFC'), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });
const publicOf = (key) => createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64');
const hasKey = (dir) => fs.existsSync(path.join(dir, KEY_FILE));

function makeKey(dir, pass) {
  if (hasKey(dir)) throw stop(`열쇠가 이미 있어요: ${path.join(dir, KEY_FILE)}\n새로 만들면 지금 쓰는 모두가 새 판을 받지 못해요. 그래도 만들려면 이 파일을 다른 곳으로 옮긴 뒤 다시 해요.`);
  if (String(pass).length < SHORT) throw stop(`암호는 ${SHORT}자보다 길게 정해요.`);
  const { privateKey } = generateKeyPairSync('ed25519');
  fs.mkdirSync(dir, { recursive: true });
  const [salt, iv] = [randomBytes(16), randomBytes(12)];
  const cipher = createCipheriv('aes-256-gcm', lockOf(pass, salt), iv);
  const data = Buffer.concat([cipher.update(privateKey.export({ format: 'der', type: 'pkcs8' })), cipher.final()]);
  const text = Object.fromEntries(Object.entries({ salt, iv, tag: cipher.getAuthTag(), data }).map(([k, v]) => [k, v.toString('base64')]));
  fs.writeFileSync(path.join(dir, KEY_FILE), JSON.stringify({ note: 'CE몽 새 판에 서명하는 열쇠. 암호로 잠겨 있음. 사본을 안전한 곳에 하나 더 두기', schema: 1, ...text }, null, 1), { flag: 'wx', mode: 0o600 });
  return publicOf(privateKey);
}
// 열쇠를 열어 서명하는 함수로 준다. 열쇠 자체는 밖으로 내보내지 않는다.
function openKey(dir, pass) {
  if (!hasKey(dir)) throw stop(`배포 열쇠가 없어요. 먼저 release.cmd key로 만들어요. 다른 PC에서 만들었다면 그 PC의 ${KEY_FILE}을 같은 자리에 복사해요.`);
  let key;
  try {
    const file = JSON.parse(fs.readFileSync(path.join(dir, KEY_FILE), 'utf8'));
    const [salt, iv, tag, data] = ['salt', 'iv', 'tag', 'data'].map((k) => Buffer.from(file[k], 'base64'));
    const open = createDecipheriv('aes-256-gcm', lockOf(pass, salt), iv, { authTagLength: 16 });
    open.setAuthTag(tag);
    key = createPrivateKey({ key: Buffer.concat([open.update(data), open.final()]), format: 'der', type: 'pkcs8' });
  } catch { throw stop('암호가 맞지 않거나 열쇠 파일이 상했어요.'); }
  return { publicKey: publicOf(key), seal: (payload) => { const bytes = Buffer.from(JSON.stringify(payload)); return { sealed: bytes.toString('base64'), sign: sign(null, message(bytes), key).toString('base64') }; } };
}

// 글자를 보이지 않고 받는다. 창이 아닌 곳(다른 프로그램, AI)에서는 받지 않는다. 새 판을 내보내는 일은 사람이 한다.
function askHidden(question, { input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY || typeof input.setRawMode !== 'function') return Promise.reject(stop('암호는 사람이 직접 쳐야 해요. 명령 프롬프트 창을 열고 그 안에서 실행해요.'));
  return new Promise((done, fail) => {
    let text = '';
    output.write(question);
    input.setRawMode(true); input.setEncoding('utf8'); input.resume();
    const end = (run) => { input.setRawMode(false); input.pause(); input.removeListener('data', hear); output.write('\n'); run(); };
    function hear(part) {
      for (const c of part) {
        if (c === '\r' || c === '\n') { end(() => done(text)); return; }
        if (c === '\u0003') { end(() => fail(stop('그만뒀어요. 바뀐 것은 없어요.'))); return; }
        if (c === '\b' || c === '\u007f') text = text.slice(0, -1); else if (c >= ' ') text += c;
      }
    }
    input.on('data', hear);
  });
}
module.exports = { KEY_FILE, home, hasKey, makeKey, openKey, askHidden, stop };
