'use strict';
// 서버 설정(server/config.json)을 읽고, 위험한 조합이면 켜지 않는다.
const fs = require('node:fs');
const path = require('node:path');

const LOCAL = ['127.0.0.1', '::1', 'localhost'];
const DEFAULTS = { host: '127.0.0.1', port: 43200, basePath: '/api/v1', dataDir: 'data', auth: { type: 'token' }, managers: [], accessLog: true };
const KEYS = [...Object.keys(DEFAULTS), 'tls', 'plainHttp'];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const texts = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim());

function check(raw, base = __dirname) {
  if (!isObject(raw)) throw new Error('서버 설정은 { } 모양이어야 해요.');
  const bad = [];
  const c = { ...DEFAULTS, ...raw };
  const auth = isObject(c.auth) ? c.auth : {};
  const strange = [...Object.keys(raw).filter((k) => !KEYS.includes(k)), ...Object.keys(auth).filter((k) => !['type', 'header', 'from'].includes(k)).map((k) => `auth.${k}`), ...(isObject(c.tls) ? Object.keys(c.tls).filter((k) => !['pfx', 'passphraseEnv'].includes(k)).map((k) => `tls.${k}`) : [])];
  if (strange.length) bad.push(`모르는 칸이 있어요: ${strange.join(', ')}`);
  if (typeof c.host !== 'string' || !c.host) bad.push('host에 이 서버가 받을 주소를 적어요. 이 PC에서만이면 127.0.0.1, 모두에게 열려면 0.0.0.0이에요.');
  if (!Number.isInteger(c.port) || c.port < 0 || c.port > 65535) bad.push('port는 0~65535 사이의 숫자예요.');
  if (typeof c.basePath !== 'string' || !/^(\/[\w-][\w.-]*)+$/.test(c.basePath)) bad.push('basePath는 /api/v1처럼 적어요.');
  if (typeof c.dataDir !== 'string' || !c.dataDir) bad.push('dataDir에 저장할 폴더를 적어요.');
  if (!['token', 'proxy', 'none'].includes(auth.type)) bad.push('auth.type은 token, proxy, none 가운데 하나예요.');
  if (auth.header !== undefined && !/^[A-Za-z0-9-]+$/.test(auth.header)) bad.push('auth.header에는 프록시가 로그인 이름을 넣는 헤더의 이름을 적어요.');
  if (auth.from !== undefined && !(texts(auth.from) && auth.from.length)) bad.push('auth.from에는 프록시의 IP 주소 목록을 적어요.');
  if (!texts(c.managers)) bad.push('managers는 따옴표로 묶은 목록이에요. 프록시 방식이면 로그인 이름, 키 방식이면 키의 번호를 적어요.');
  if (c.tls !== undefined && !(isObject(c.tls) && typeof c.tls.pfx === 'string')) bad.push('tls는 { "pfx": "인증서.pfx", "passphraseEnv": "환경 변수 이름" } 모양이에요. 암호는 파일에 적지 않아요.');
  if (!LOCAL.includes(c.host)) {
    if (auth.type === 'none') bad.push('로그인 없이(none) 다른 PC에 열 수 없어요. 시험은 127.0.0.1에서만 해요.');
    if (auth.type === 'proxy' && !auth.from) bad.push('프록시 방식으로 다른 PC에 열려면 auth.from에 프록시의 IP를 적어요. 안 그러면 누구나 남의 이름으로 들어올 수 있어요.');
    if (!c.tls && c.plainHttp !== true) bad.push('암호화하지 않고 다른 PC에 열려고 해요. tls에 인증서를 적어요. 앞에 https 프록시가 있어서 괜찮다면 plainHttp를 true로 적어요.');
  }
  if (bad.length) throw new Error(`서버 설정을 고쳐 주세요.\n- ${bad.join('\n- ')}`);
  return {
    ...c, dataDir: path.resolve(base, c.dataDir), ...(c.tls ? { tls: { ...c.tls, pfx: path.resolve(base, c.tls.pfx) } } : {}),
    managers: c.managers.map((m) => (auth.type === 'token' ? `token:${m.replace(/^token:/, '')}` : m))
  };
}

function readConfig(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw new Error(`설정 파일을 읽지 못했어요. 쉼표와 따옴표를 봐요. 역슬래시(\\)는 두 번 적어요.\n${file}\n${e.message.slice(0, 160)}`); }
  return check(raw, path.dirname(file));
}
module.exports = { readConfig, check, DEFAULTS };
