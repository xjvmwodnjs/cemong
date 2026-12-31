'use strict';
/* 캐릭터 지킴이. 앱이 켜져 있고 "바탕화면에 보이기"도 켜져 있는데 캐릭터가 안 보이면, 까닭을 기록에 남기고 되살린다.
   사라지는 까닭은 여럿이다: 창이 닫히거나 최소화되거나 숨겨짐, 다른 창들 뒤로 밀림, 모니터가 바뀌어 화면 밖에 남음,
   절전에서 돌아오거나 그래픽 장치가 다시 시작돼 창은 있는데 그림만 비어 있음. 사람이 숨긴 것은 건드리지 않는다. */
const EVERY_MS = 2000; // 창이 제대로 있는지 보는 사이. 값 몇 개만 물어보므로 아주 가볍다
const SETTLE_MS = 4000; // 그래픽 장치나 화면이 바뀐 뒤 그림을 살펴볼 때까지
const LOADED_MS = 20000; // 화면을 막 불러왔을 때. 느린 PC에서 그림을 읽는 중인 것을 비었다고 보지 않게 넉넉히 둔다
const PAINT_MS = 5 * 60000; // 아무 일이 없어도 그림이 그려지고 있는지 가끔 본다
const FIGHT = 6; // 같은 일이 1분에 이만큼 되풀이되면 다른 프로그램과 다투는 것이다. 그때는 1분에 한 번만 고친다
const FILLED = 0.03; // 캐릭터 자리에서 이만큼도 칠해져 있지 않으면 빈 그림으로 본다(그림자만 남으면 0.02쯤이다)

const within = (p, a) => p.x >= a.x && p.x <= a.x + a.width && p.y >= a.y && p.y <= a.y + a.height;
// 진하게 칠해진 점의 몫(0~1). 그림자는 옅어서 빠진다
function filled(image) {
  const { width, height } = image.getSize();
  if (!width || !height) return null; // 찍지 못했다. 비었다고 볼 수 없다
  const bits = image.toBitmap();
  let n = 0;
  for (let i = 3; i < bits.length; i += 4) if (bits[i] > 150) n += 1;
  return n / (bits.length / 4);
}

/* pet() 캐릭터 창   box() 창 속 캐릭터 자리   wanted() 보여야 하는가   onTop() 맨 위여야 하는가   moving() 사람이 옮기는 중인가
   show/raise/place/rebuild() 고치는 방법 */
function createPetKeeper({ pet, box, wanted, onTop, moving, show, raise, place, rebuild, screen, now = () => Date.now(), log = console }) {
  const past = new Map(); // 까닭 → 고친 때들
  let nextLook = 0;
  let nextPaint = 0;
  let gone = false;
  let locked = false;
  let looking = false;
  let closed = false;

  function fix(why, act) {
    const t = now();
    const times = (past.get(why) || []).filter((at) => t - at < 60000);
    if (times.length >= FIGHT) { past.set(why, times); return; }
    past.set(why, [...times, t]);
    if (!times.length) log.warn('[pet]', `캐릭터가 안 보여서 되살립니다: ${why}`);
    try { act(); } catch (e) { log.error('[pet]', why, e.message); }
  }
  const usable = () => { const w = pet(); return w && !w.isDestroyed() && !w.webContents.isLoading() ? w : null; };

  async function paint() {
    const w = usable();
    if (!w || looking || closed || locked || !wanted() || !w.isVisible() || moving()) return;
    looking = true;
    let timer = null;
    try {
      const { x, y, size } = box();
      const shot = await Promise.race([w.webContents.capturePage({ x, y, width: size, height: size }), new Promise((done) => { timer = setTimeout(() => done(null), 3000); })]);
      const share = shot && filled(shot);
      if (share !== null && share < FILLED && usable() === w && !closed) fix('그림이 비어 있음', () => w.webContents.reload());
    } catch { /* 찍는 사이에 창이 바뀌었다. 다음에 다시 본다 */ } finally { clearTimeout(timer); looking = false; }
  }

  return {
    // 창 관리자가 마우스를 확인할 때마다 부른다
    look() {
      const t = now();
      if (closed || t < nextLook) return;
      nextLook = t + EVERY_MS;
      const old = pet();
      // 앱이 끝나는 중에도 창부터 없어진다. 1초 뒤에도 앱이 살아 있으면 그때 다시 만든다
      if (!old || old.isDestroyed()) { if (gone) fix('창이 없어짐', rebuild); else nextLook = t + 1000; gone = !gone; return; }
      gone = false;
      const w = usable();
      if (!w || !wanted()) return;
      if (w.isMinimized()) fix('최소화됨', show); else if (!w.isVisible()) fix('숨겨짐', show);
      if (onTop() && !w.isAlwaysOnTop()) fix('다른 창 뒤로 밀림', raise);
      if (!moving()) {
        const b = w.getBounds(); const c = box(); const at = { x: Math.round(b.x + c.x + c.size / 2), y: Math.round(b.y + c.y + c.size / 2) };
        if (!within(at, screen.getDisplayNearestPoint(at).workArea)) fix('화면 밖에 있음', place);
      }
      if (t >= nextPaint) { nextPaint = t + PAINT_MS; void paint(); }
    },
    loaded() { nextPaint = now() + LOADED_MS; },
    soon() { nextLook = 0; }, // 창에 무슨 일이 있었다. 기다리지 말고 바로 본다
    // 그래픽 장치나 화면이 바뀌었다. 한 번 새로 그리게 하고, 자리를 잡을 때쯤 그림을 살펴본다
    shaken() {
      nextLook = 0;
      nextPaint = now() + SETTLE_MS;
      const w = usable();
      if (w) w.webContents.invalidate();
    },
    locked(on) { locked = on; }, // 잠긴 화면에서는 그림이 멈춰 있는 것이 맞다
    close() { closed = true; }
  };
}
module.exports = { createPetKeeper, filled };
