/* 화면마다 쓰는 캐릭터 조종기. 화면 배율·절전·움직임 줄이기·창 숨김을 챙기고, 설정에서 친구나 모자를 바꾸면 모든 창의 그림과 이름을 같이 바꾼다. */
(function (root) {
  'use strict';
  const cast = root.CEmongCast;
  const api = root.cemong;
  const followers = new Set();
  let pet = null; // 지금 고른 친구: { character, name, dress }. 설정이 오기 전에는 비어 있다
  const outfit = () => (pet ? cast.wear(pet, new Date()) : '');

  // data-pet-name="{이름}{이/가} 도와줄게" 같은 틀을 가진 요소의 글자를 지금 이름으로 채운다.
  function writeNames(scope) {
    const name = cast.nameOf(pet);
    for (const node of (scope || document).querySelectorAll('[data-pet-name]')) {
      const text = cast.fill(node.dataset.petName, name);
      if (node.dataset.petAttr) node.setAttribute(node.dataset.petAttr, text); else node.textContent = text;
    }
  }
  function applyPet(settings) {
    if (!settings || !settings.pet) return;
    pet = { character: settings.pet.character, name: settings.pet.name, dress: settings.pet.dress };
    followers.forEach((ctrl) => { ctrl.setCharacter(pet.character); ctrl.setDress(outfit()); });
    writeNames();
  }

  // opts: { state, size, shadow, stage, lowPower, character(고정할 때만), dress(고정할 때만), onPlaybackChange }
  function createMascotController(canvas, opts = {}) {
    const motionQuery = root.matchMedia('(prefers-reduced-motion: reduce)');
    const onPlaybackChange = typeof opts.onPlaybackChange === 'function' ? opts.onPlaybackChange : null;
    let cssSize = opts.size || 150; let lowPower = Boolean(opts.lowPower); let reduced = motionQuery.matches;
    const still = () => lowPower || reduced;

    // 캔버스 픽셀 크기를 기기 배율에 맞춰 선명하게 잡는다.
    function applySize(size) {
      cssSize = size; const px = Math.round(size * Math.max(1, root.devicePixelRatio || 1));
      if (canvas.width !== px) canvas.width = px;
      if (canvas.height !== px) canvas.height = px;
      canvas.style.width = `${size}px`; canvas.style.height = `${size}px`;
    }
    applySize(cssSize);
    const mascot = new root.CEmong.Mascot(canvas, { state: root.CEmong.states[opts.state] ? opts.state : 'idle', shadow: opts.shadow !== false, stage: opts.stage || 0,
      character: opts.character || (pet && pet.character) || 'sprout', dress: opts.dress === undefined ? outfit() : opts.dress });

    function syncPlayback() {
      mascot.setPaused(document.hidden || still());
      if (still() && !document.hidden) mascot.renderStill();
      if (onPlaybackChange) onPlaybackChange({ hidden: document.hidden, lowPower, reducedMotion: reduced });
    }
    function onMotionChange(event) { reduced = event.matches; syncPlayback(); }
    document.addEventListener('visibilitychange', syncPlayback);
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', onMotionChange);
    syncPlayback();

    const ctrl = {
      mascot,
      setState(next) { if (root.CEmong.states[next] && mascot.state !== next) mascot.setState(next); },
      setStage: (next) => mascot.setStage(next),
      setCharacter(id) { if (!opts.character) mascot.setCharacter(id); },
      setDress(id) { if (opts.dress === undefined && mascot.dress !== id) mascot.setDress(id); },
      updateLayout(patch = {}) {
        if (patch.size > 0) { applySize(patch.size); mascot.resized(); }
        if (typeof patch.lowPower === 'boolean') lowPower = patch.lowPower;
        syncPlayback();
      },
      getState: () => mascot.state, getStage: () => mascot.stage, getSize: () => cssSize, isLowPower: () => lowPower, isReducedMotion: () => reduced,
      destroy() {
        document.removeEventListener('visibilitychange', syncPlayback);
        if (motionQuery.removeEventListener) motionQuery.removeEventListener('change', onMotionChange);
        followers.delete(ctrl); mascot.destroy();
      }
    };
    if (!opts.character) followers.add(ctrl);
    return ctrl;
  }

  Object.assign(root.CEmongUI, { createMascotController, writeNames, applyPet, petName: () => cast.nameOf(pet), petCharacter: () => cast.find(pet && pet.character).id, petDress: outfit, petText: (text) => cast.fill(text, cast.nameOf(pet)) });
  if (api && api.on) api.on('settings:changed', applyPet);
  if (api && api.settings && api.settings.get) Promise.resolve(api.settings.get()).then((r) => { if (r && r.ok) applyPet(r.item); }).catch(() => {});
  writeNames();
  if (root.setInterval) root.setInterval(() => followers.forEach((ctrl) => ctrl.setDress(outfit())), 1800000); // 자정을 넘기면 계절 모자를 바꿔 쓴다
})(window);
