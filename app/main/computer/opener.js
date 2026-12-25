'use strict';
// 아는 프로그램을 열고, 창을 앞으로 가져온다. 무엇을 누르거나 적지는 않는다. task.js가 쓴다.
const guard = require('./guard');
const { names } = require('./direct');
const { SAY } = require('./words');
const stop = (message) => Object.assign(new Error(message), { friendly: true });

// need: 지금 해도 되는지. release(handle): 다른 창을 맡고 있으면 손을 뗀다. rest: 다 썼다고 알린다.
function createOpener({ need, settings, windows, tools, launch, now, pause, release, rest }) {
  // 창이 뜰 때까지 기다린다. 무엇을 열어도 되는지는 부르는 쪽(direct.js의 programOf)과 modes.js가 본다.
  async function openApp(app, { signal } = {}) {
    need();
    const no = guard.refuseWindow({ title: app, app, site: '' }, { apps: settings().apps });
    if (no || !launch) throw stop(no || '프로그램을 열 수 없어.');
    const had = new Set((await windows({ small: true })).map((w) => String(w.handle)));
    const r = await launch(app);
    if (!r?.ok) throw stop(`${names(app)[0]}을(를) 열지 못했어. 사용자에게 직접 열어 달라고 할 것.`);
    for (const late = now() + 15000; now() < late;) {
      signal?.throwIfAborted();
      const w = (await windows()).find((x) => !had.has(String(x.handle)) && names(x.app).includes(names(app)[0]));
      if (w) return w;
      await pause(250);
    }
    throw stop('열었지만 창이 아직 안 보여. 잠시 뒤에 다시 할 것.');
  }
  async function show(handle) {
    need();
    try {
      release(handle);
      if ((await tools().ask({ op: 'bind', handle: Number(handle), browser: false })).code !== 'ok') throw stop(SAY.gone);
      const r = await tools().ask({ op: 'show' }, 15000);
      if (r.code !== 'ok') throw stop(SAY[r.code] ?? '창을 앞으로 가져오지 못했어.');
    } finally { rest(); }
  }
  return { openApp, show };
}
module.exports = { createOpener };
