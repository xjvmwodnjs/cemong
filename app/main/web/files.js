'use strict';
// 웹에서 받은 파일. 평소처럼 다운로드 폴더에 두고 CE몽에게도 먹인다. 실행되는 파일은 받지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const MOST = 60 * 1024 * 1024;
const RUNS = /\.(?:exe|msi|msix|appx|bat|cmd|com|scr|ps1|vbs|vbe|js|jse|wsf|hta|lnk|url|reg|jar|iso|img|dll|docm|xlsm|pptm)$/i;
const tidy = (v) => path.basename(String(v || '받은 파일')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || '받은 파일';

function createFiles({ dir, downloads = path.join(os.homedir(), 'Downloads'), addFile = null, cancel = () => {}, onPrivate = () => {} }) {
  const box = path.join(dir, 'down'); // 다 받을 때까지 두는 곳
  function clear() {
    try {
      if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) fs.rmSync(box, { recursive: true, force: true });
    } catch { /* 다음에 켜거나 닫을 때 다시 치운다 */ }
  }
  clear();
  function keep(from, name) { // 같은 이름이 있으면 (1)을 붙인다
    const ext = path.extname(name); const stem = path.basename(name, ext); let to = path.join(downloads, name);
    for (let n = 1; fs.existsSync(to); n += 1) to = path.join(downloads, `${stem} (${n})${ext}`);
    fs.mkdirSync(downloads, { recursive: true }); fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL); fs.rmSync(from, { force: true }); return to;
  }
  return {
    clear,
    box() {
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.lstatSync(dir).isDirectory()) throw new Error('받는 폴더를 열 수 없어.');
      clear();
      fs.mkdirSync(box, { recursive: true });
      if (!fs.lstatSync(box).isDirectory()) throw new Error('받는 폴더를 열 수 없어.');
      return box;
    },
    begin(list, p) { const name = tidy(p.suggestedFilename); const refused = RUNS.test(name); list.push({ guid: p.guid, name, state: refused ? 'refused' : 'going' }); if (refused) cancel(p.guid); },
    async progress(list, p, signal) {
      const f = list.find((x) => x.guid === p.guid); if (f?.state !== 'going' || !/^[\w-]+$/.test(p.guid)) return;
      if (p.receivedBytes > MOST || p.state === 'canceled') { f.state = 'failed'; if (p.state !== 'canceled') cancel(p.guid); return; }
      if (p.state !== 'completed') return;
      f.state = 'saving';
      try {
        const at = keep(path.join(box, p.guid), f.name);
        f.name = path.basename(at);
        const fed = await addFile?.(at, { signal });
        f.feed = fed?.ok ? fed.feed?.id || '' : '';
        f.state = fed?.private ? 'private' : 'done';
      } catch (e) { console.error('[web] file', e.code || e.message); f.state = 'failed'; }
      if (f.state === 'private' && !signal?.aborted) onPrivate();
    }
  };
}
module.exports = { createFiles };
