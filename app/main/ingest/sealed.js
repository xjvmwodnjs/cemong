'use strict';
/* 문서 보안(DRM)이 걸린 파일. CE몽은 보안을 풀지 않는다. 회사에서 되는 길로만 연다.
   1. site/sealed.js: 사내 OpenCode가 이미 하는 방식(사내 도구, MCP, 명령)을 사내에서 적어 둔 것. 없으면 건너뛴다(docs/SITE.md)
   2. 열 권한이 있는 사내 OpenCode에게 그 파일을 읽어 달라고 한다. 이것도 안 되면 못 읽은 것으로 끝낸다
   이렇게 읽은 자료에는 표시(meta.sealed)를 남긴다. 보안이 풀린 글이므로 팀 정책이 허락하기 전에는 이 PC에서 나가지 않는다. */
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { isPractice } = require('./practice');
const { sitePath } = require('../site');
const MOST = 100 * 1024 * 1024;
const WAIT = 120000;
const STILL = '사내 OpenCode로도 안 열려. 이 문서를 볼 권한이 없거나 파일이 깨졌을 수 있어. 문서를 연 다음 필요한 글을 끌어 고르고 Ctrl+Alt+M으로 물어봐 줘.';
const HERE = '문서 보안(DRM)이 걸려 있던 자료라 이 PC 밖으로 내보내지 않아. 올려도 되는 내용이면 직접 적어 줘.';

// 사내에서 적은 길. 하나: open(파일) → { bytes } 또는 { text } 또는 null. 골라 넣기: protect(파일) → 새로 저장한 파일에 보안을 다시 걸었으면 true
function readOwn(file = sitePath('sealed.js')) {
  if (!fs.existsSync(file)) return { way: null, problems: [] };
  try {
    const way = require(file);
    if (typeof way.open === 'function' || typeof way.protect === 'function') return { way, problems: [] };
  } catch (e) { console.error('[sealed]', e.name); }
  return { way: null, problems: ['site/sealed.js를 읽지 못했어. open(파일)이나 protect(파일) 함수를 내보내는지 봐 줘.'] };
}
// 사내 명령을 창 없이 돌려 표준 출력을 받는다. 글자를 이어 붙인 명령줄이 아니라 인자 목록으로만
const run = (exe, args = [], { signal, timeoutMs = 60000, input } = {}) => new Promise((resolve, reject) => {
  const child = execFile(exe, args, { signal, timeout: timeoutMs, windowsHide: true, encoding: 'buffer', maxBuffer: MOST }, (e, out) => (e ? reject(e) : resolve(out)));
  child.stdin?.on('error', () => {}); child.stdin?.end(input);
});

// openCode: 엔진을 주는 함수, useOpenCode: 지금 사내 OpenCode로 일하는가. 답은 { ok, bytes } 또는 { ok: false, error }. plain이 참이면 bytes는 원래 형식이 아니라 글만 뽑은 것
function createOpener({ getConfig, openCode, useOpenCode, own = () => readOwn().way, waitMs = WAIT }) {
  const no = (error) => ({ ok: false, error });
  async function ask(name, file, signal) {
    const way = own(); if (typeof way?.[name] !== 'function') return null;
    const until = AbortSignal.any([AbortSignal.timeout(waitMs), ...(signal ? [signal] : [])]);
    try { return await Promise.race([way[name](file, { signal: until, run }), new Promise((_, stop) => { until.addEventListener('abort', () => stop(until.reason), { once: true }); })]); } catch (e) {
      signal?.throwIfAborted();
      console.error('[sealed]', name, e.name); // 파일 이름과 내용은 적지 않는다
      return null;
    }
  }
  async function openSealed(file, { signal } = {}) {
    if (getConfig().documents.sealed === 'off') return no('회사 설정이 문서 보안(DRM)이 걸린 파일을 읽지 않게 해 두었어. 보안을 푼 파일을 줘.');
    const got = await ask('open', file, signal);
    if (got?.bytes?.length && got.bytes.length <= MOST) return { ok: true, bytes: Buffer.from(got.bytes) };
    if (typeof got?.text === 'string' && got.text.trim()) return { ok: true, bytes: Buffer.from(got.text, 'utf8'), plain: true };
    if (!useOpenCode()) return no('문서 보안(DRM)이 걸린 파일은 사내 OpenCode로만 열 수 있어. 설정의 "사내 AI"에서 OpenCode를 연결해 줘.');
    let bytes = null;
    try { bytes = await openCode().openFile(file, { signal, most: MOST }); } catch (e) {
      signal?.throwIfAborted();
      if (e.name === 'LlmError') return no(`문서 보안(DRM)이 걸린 파일이라 사내 OpenCode로 열어야 하는데 안 됐어. ${e.message}`);
      console.error('[sealed]', e.name);
    }
    return bytes?.length ? { ok: true, bytes } : no(STILL);
  }
  return Object.assign(openSealed, { canProtect: () => typeof own()?.protect === 'function', protect: async (file, { signal } = {}) => (await ask('protect', file, signal)) === true });
}
// 이 자료는 이 PC에만 두는가. 연습용은 지어낸 것이라 늘 여기에만 둔다. 보안 문서는 정책이 "팀까지"로 풀면 보통 자료처럼 다룬다.
const staysHere = (feed, config) => isPractice(feed) || feed?.meta?.sealed === true && config.documents?.sealed !== 'team';

module.exports = { createOpener, readOwn, staysHere, STILL, HERE };
