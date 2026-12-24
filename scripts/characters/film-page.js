/* 동작을 정해진 시간 간격으로 찍어 한 장의 필름으로 만든다. 시계를 직접 돌리므로 언제 찍어도 같은 그림이 나온다. */
(function () {
  'use strict';
  let clock = 1000; const wait = [];
  Object.defineProperty(window, 'performance', { value: { now: () => clock } });
  window.requestAnimationFrame = (fn) => { wait.push(fn); return wait.length; };
  window.cancelAnimationFrame = () => { wait.length = 0; };
  const run = (ms) => { for (let i = 0; i < ms; i += 16) { clock += 16; wait.splice(0).forEach((fn) => fn(clock)); } };
  const settle = () => new Promise((done) => setTimeout(done, 60));
  // rows: [{ character, state, before, stage, dress, act }] → 한 줄에 frames장
  window.film = async function film(rows, { size = 180, frames = 10, every = 160, dark = false } = {}) {
    const sheet = document.createElement('canvas'); sheet.width = size * frames; sheet.height = size * rows.length; const ctx = sheet.getContext('2d');
    ctx.fillStyle = dark ? '#23262f' : '#eef4f1'; ctx.fillRect(0, 0, sheet.width, sheet.height);
    let seed = 7; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let r = 0; r < rows.length; r += 1) {
      const row = rows[r]; const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size; wait.length = 0;
      const m = new window.CEmong.Mascot(canvas, { character: row.character || 'sprout', state: row.before || 'idle', stage: row.stage || 0, dress: row.dress || '', random });
      for (const pose of Object.keys(window.CEmongPoses[m.character])) m.image(pose);
      Object.values(window.CEmongEffects.NEEDS).flat().concat('bud', 'budpink', 'flower', 'bloom', 'santa', 'party').forEach((name) => m.shelf.get('props/' + name, 128));
      await settle(); await settle(); run(600); m.setState(row.state);
      for (let i = 0; i < frames; i += 1) {
        if (row.act === 'press') m.press(i > 1 && i < 6); if (row.act === 'shake') m.nudge(i % 2 ? 40 : -40);
        run(row.every || every); ctx.drawImage(canvas, i * size, r * size);
      }
      ctx.fillStyle = dark ? '#fff' : '#445'; ctx.font = '12px sans-serif'; ctx.fillText(`${m.character} ${row.state}`, 6, r * size + 14); m.destroy();
    }
    return sheet.toDataURL('image/png');
  };
})();
