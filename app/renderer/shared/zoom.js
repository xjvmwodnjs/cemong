/* 글자 크기(보통·크게·아주 크게). 글자만 키우면 단추와 칸이 어긋나서 화면을 통째로 키운다. 배율은 theme.css의 --zoom 하나다.
   창 배율(setZoomFactor)은 캐릭터 창까지 함께 커져서 쓰지 않는다.
   키운 화면에서는 getBoundingClientRect와 innerWidth가 키운 뒤의 값을 준다. 자리를 계산해 left·top에 적을 때는 여기의 rect와 view를 쓴다. */
(function (root) {
  'use strict';
  const doc = root.document;
  const html = doc && doc.documentElement;
  const BIG = ['large', 'xlarge'];
  const now = () => (html && html.currentCSSZoom) || 1;

  function apply(size) {
    if (!html || !html.dataset) return;
    if (BIG.includes(size)) html.dataset.text = size; else delete html.dataset.text;
  }
  function rect(node) {
    const r = node.getBoundingClientRect(); const z = now();
    return { left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z };
  }
  const view = () => ({ width: root.innerWidth / now(), height: root.innerHeight / now() });

  // 창을 만들 때 메인이 주소에 적어 준다. 나중에 물어보면 보통 크기로 떴다가 커지는 것이 보인다.
  if (root.location && root.location.search) apply(new root.URLSearchParams(root.location.search).get('text'));
  if (root.cemong && root.cemong.on) root.cemong.on('settings:changed', (s) => { if (s && s.app) apply(s.app.textSize); });

  root.CEmongZoom = { rect: rect, view: view, apply: apply };
})(window);
