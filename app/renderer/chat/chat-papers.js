/* 뒤에서 쓰는 문서의 상태 줄. 창을 띄우지 않고 쓰다가, "보기"를 누르면 지금 모습이 나온다(main의 papers/, 화면은 renderer/papers) */
(function (root) {
  'use strict';

  // 지금 모습에 맞는 말과 단추. 단추는 [이름, 하는 일, 강조]. leaving: 저장하지 않은 것을 닫으려고 한 번 누른 뒤
  function lineOf(v, leaving, sealed) {
    if (!v || !v.on) return null;
    if (sealed && v.dirty && !v.running) return { ask: true, name: v.name, text: sealed, buttons: [['저장', 'sure'], ['그만두기', 'stay', true]] };
    if (leaving && v.dirty && !v.running) return { ask: true, name: v.name, text: '저장하지 않고 닫을까? 쓴 것이 사라져.', buttons: [['닫기', 'close'], ['그대로 두기', 'stay', true]] };
    if (v.running) return { busy: true, name: v.name, text: v.step || '쓰는 중', buttons: [['보기', 'show']] };
    if (v.dirty) return { name: v.name, text: '아직 저장 안 했어', buttons: [['보기', 'show', true], ['저장', 'save'], ['닫기', 'leave']] };
    if (v.saved) return { name: v.name, text: '저장했어', buttons: [['열기', 'launch', true], ['폴더에서 보기', 'reveal'], ['닫기', 'close']] };
    return { name: v.name, text: '뒤에 열어 뒀어', buttons: [['보기', 'show'], ['닫기', 'close']] };
  }

  function createPapersController(opts) {
    const { api, ui, slot } = opts;
    let now = null; let leaving = false; let sealed = ''; let busy = false; let last = '';
    async function press(what) {
      if (what === 'leave' || what === 'stay') { leaving = what === 'leave'; sealed = ''; draw(now); return; }
      if (busy) return;
      busy = true; leaving = false; sealed = '';
      const res = await (what === 'sure' ? api.papers.save(true) : api.papers[what]());
      busy = false;
      if (res && res.sealed) { sealed = res.error; draw(now); return; }
      if (res && res.ok && res.file) opts.onToast('저장했어: ' + res.file);
      if (res && res.ok === false) opts.onToast(res.error || '지금은 할 수 없어.', 'error');
    }
    function draw(v) {
      if (!now || !v || now.id !== v.id || v.running) { leaving = false; sealed = ''; }
      now = v;
      const line = lineOf(v, leaving, sealed); const key = JSON.stringify(line);
      if (key === last) return;
      last = key; ui.clear(slot);
      slot.classList.toggle('hidden', !line); slot.classList.toggle('is-ask', Boolean(line && line.ask)); slot.classList.toggle('is-busy', Boolean(line && line.busy));
      if (!line) return;
      slot.appendChild(ui.el('span', { className: 'folder-name' }, ui.icon('file', 14), ui.el('span', { className: 'folder-name-text', text: line.name, title: line.name })));
      slot.appendChild(ui.el('span', { className: 'folder-how', text: line.text }));
      slot.appendChild(ui.el('span', { className: 'folder-more' }, ...line.buttons.map(([text, what, main]) => ui.el('button', { type: 'button', className: 'btn btn-sm ' + (main ? 'btn-primary' : 'btn-ghost'), text: text, onClick: () => press(what) }))));
    }
    if (!api || !api.papers) return { draw: draw };
    if (api.on) api.on('papers:state', draw);
    api.papers.state().then((r) => { if (r && r.ok) draw(r.item); });
    return { draw: draw };
  }

  const exported = { createPapersController: createPapersController, lineOf: lineOf };
  if (root && typeof root === 'object') root.CEmongChatPapers = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
