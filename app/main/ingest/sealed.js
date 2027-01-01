'use strict';
// 문서 보안(DRM)이 걸린 파일. CE몽은 보안을 풀지 않는다. 열 권한이 있는 사내 OpenCode에게 읽어 달라고 하고, OpenCode도 못 열면 못 읽은 것으로 끝낸다.
// 이렇게 읽은 자료에는 표시(meta.sealed)를 남긴다. 보안이 풀린 글이므로 팀 정책이 허락하기 전에는 이 PC에서 나가지 않는다.
const { isPractice } = require('./practice');
const MOST = 100 * 1024 * 1024;
const STILL = '사내 OpenCode로도 안 열려. 이 문서를 볼 권한이 없거나 파일이 깨졌을 수 있어. 문서를 연 다음 필요한 글을 끌어 고르고 Ctrl+Alt+M으로 물어봐 줘.';
const HERE = '문서 보안(DRM)이 걸려 있던 자료라 이 PC 밖으로 내보내지 않아. 올려도 되는 내용이면 직접 적어 줘.';

// openCode: 엔진을 주는 함수, useOpenCode: 지금 사내 OpenCode로 일하는가. 답은 { ok, bytes } 또는 { ok: false, error }
function createOpener({ getConfig, openCode, useOpenCode }) {
  const no = (error) => ({ ok: false, error });
  return async function openSealed(file, { signal } = {}) {
    if (getConfig().documents.sealed === 'off') return no('회사 설정이 문서 보안(DRM)이 걸린 파일을 읽지 않게 해 두었어. 보안을 푼 파일을 줘.');
    if (!useOpenCode()) return no('문서 보안(DRM)이 걸린 파일은 사내 OpenCode로만 열 수 있어. 설정의 "사내 AI"에서 OpenCode를 연결해 줘.');
    let bytes = null;
    try { bytes = await openCode().openFile(file, { signal, most: MOST }); } catch (e) {
      signal?.throwIfAborted();
      if (e.name === 'LlmError') return no(`문서 보안(DRM)이 걸린 파일이라 사내 OpenCode로 열어야 하는데 안 됐어. ${e.message}`);
      console.error('[sealed]', e.name);
    }
    return bytes?.length ? { ok: true, bytes } : no(STILL);
  };
}
// 이 자료는 이 PC에만 두는가. 연습용은 지어낸 것이라 늘 여기에만 둔다. 보안 문서는 정책이 "팀까지"로 풀면 보통 자료처럼 다룬다.
const staysHere = (feed, config) => isPractice(feed) || feed?.meta?.sealed === true && config.documents?.sealed !== 'team';

module.exports = { createOpener, staysHere, STILL, HERE };
