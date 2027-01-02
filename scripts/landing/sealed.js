'use strict';
// 문서 보안(DRM)이 걸린 파일 하나가 site/sealed.js에 적은 길이나 사내 OpenCode로 열리는지 본다. AI는 부르지 않고, 문서의 내용은 보여 주지도 남기지도 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extractText } = require('../../app/main/ingest/text');
const { createOpenCodeEngine } = require('../../app/main/opencode/engine');
const { createOpener, readOwn } = require('../../app/main/ingest/sealed');
const { createBus } = require('../../app/main/bus');
const { ok, warn, fail } = require('./checks');

const ASK = '보안 담당에게 "opencode.exe가 문서 보안을 여는 프로그램으로 등록돼 있나요?"를 물어요. OpenCode가 직접이 아니라 따로 켠 프로그램(파이썬 등)으로 열고 있었다면 그 이름도 함께 알려 줘요.';

// 읽은 결과를 내용 없이 한 줄로
function tell(r) {
  if (!r.ok) return '';
  const length = r.text.trim().length; const pictures = r.looks?.length || 0;
  return [length ? `글자 ${length.toLocaleString('ko-KR')}자` : '', pictures ? `그림으로 읽을 곳 ${pictures}군데` : ''].filter(Boolean).join(', ') || '글자가 없는 문서';
}
async function checkSealed({ file, config, add, makeEngine = createOpenCodeEngine, route = readOwn }) {
  const at = path.resolve(file);
  if (!fs.statSync(at, { throwIfNoEntry: false })?.isFile()) return add({ id: 'sealed_file', label: '문서 찾기', ...fail('그 자리에 파일이 없음', '파일을 창에 끌어다 놓으면 전체 위치가 적혀요. 빈칸이 있으면 큰따옴표로 감싸요.') });
  const plain = extractText(at);
  if (plain.ok) return add({ id: 'sealed_plain', label: 'CE몽이 바로 읽기', ...ok(`읽힘(${tell(plain)}). 보안이 안 걸렸거나 CE몽에게도 열어 주는 문서예요. 따로 할 일이 없어요`) });
  add({ id: 'sealed_plain', label: 'CE몽이 바로 읽기', ...(plain.sealed ? ok('못 읽음. 보안이 걸린 문서가 맞아 보여요') : warn('못 읽음. 문서 보안 때문이 아닐 수 있어요', plain.error)) });
  if (config.documents.sealed === 'off') return add({ id: 'sealed_open', label: '사내 OpenCode로 읽기', ...warn('팀 설정이 꺼 둠', '맞춤표의 "보안 문서"를 "내 PC에만"으로 바꾸고 align.cmd apply를 해요.') });
  const site = route(); const label = 'site/sealed.js에 적은 길로 읽기';
  if (site.problems.length) return add({ id: 'sealed_own', label, ...fail(site.problems[0], 'docs/SITE.md의 site/sealed.js 절에 모양이 있어요.') });
  if (typeof site.way?.open === 'function') {
    const r = await createOpener({ getConfig: () => config, own: () => site.way, useOpenCode: () => false })(at); // 여기서는 적은 길만 본다
    const got = r.ok ? extractText(r.plain ? 'sealed.txt' : at, { bytes: r.bytes }) : null;
    if (got?.ok) return add({ id: 'sealed_own', label, ...ok(`열림(${tell(got)}). CE몽에 끌어다 놓으면 돼요`) });
    add({ id: 'sealed_own', label, ...warn(r.ok ? '준 것을 읽지 못함' : '이 길로는 안 열림', 'open이 { bytes }나 { text }를 돌려주는지 봐요. 안 되면 CE몽은 사내 OpenCode로 다시 해 봐요.') });
  }
  // 파일을 읽는 데는 모델이 필요 없다. 아직 안 골랐어도 볼 수 있게 빈 이름을 넣는다.
  const own = structuredClone(config); if (!own.opencode.model) Object.assign(own.opencode, { model: 'check/none', allowedProviders: ['check'] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-sealed-'));
  const engine = makeEngine({ getConfig: () => own, registry: { specs: () => [] }, gate: {}, store: {}, bus: createBus(), baseCtx: {}, dir });
  try {
    const bytes = await engine.openFile(at, { most: 100 * 1024 * 1024 });
    const got = bytes?.length ? extractText(at, { bytes }) : null;
    const same = bytes?.length && !plain.ok && (() => { try { return bytes.equals(fs.readFileSync(at)); } catch { return false; } })();
    return add({ id: 'sealed_open', label: '사내 OpenCode로 읽기', ...(got?.ok ? ok(`열림(${tell(got)}). CE몽에 끌어다 놓으면 돼요`)
      : !bytes?.length ? fail('OpenCode가 파일을 주지 않음', '이 문서를 볼 권한이 있는지, 문서 프로그램으로는 열리는지 봐요.')
        : fail(same ? 'OpenCode도 보안이 걸린 그대로 받음' : 'OpenCode가 준 것을 읽지 못함', ASK)) });
  } catch (e) { return add({ id: 'sealed_open', label: '사내 OpenCode로 읽기', ...fail(e.name === 'LlmError' ? e.message : '물어보다가 멈춤', 'landing.cmd --only=opencode부터 정상으로 만들어요.') }); } finally {
    await engine.close(); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 임시 폴더라 남아도 된다 */ }
  }
}
module.exports = { checkSealed };
