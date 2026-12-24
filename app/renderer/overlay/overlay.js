'use strict';

const ring = document.getElementById('ring');
const caption = document.getElementById('caption');
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

// 가장자리 근처에서도 고리와 안내문이 주 화면에 남도록 배치한다.
window.renderGuide = ({ box, text, frame = false }) => {
  const width = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  const [x1, y1, x2, y2] = box.map((n, i) => n * ((i % 2 ? height : width) - 1) / 1000);
  const w = Math.min(width - 12, Math.max(36, x2 - x1 + 12));
  const h = Math.min(height - 16, Math.max(36, y2 - y1 + 12));
  const left = clamp((x1 + x2 - w) / 2, 6, width - w - 6);
  const top = clamp((y1 + y2 - h) / 2, 8, height - h - 8);
  Object.assign(ring.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
  ring.classList.toggle('frame', frame);
  ring.hidden = false;
  caption.textContent = text;
  caption.hidden = false;
  const captionLeft = clamp((x1 + x2 - caption.offsetWidth) / 2, 8, width - caption.offsetWidth - 8);
  const below = top + h + 9;
  const captionTop = below + caption.offsetHeight <= height - 8 ? below : top - caption.offsetHeight - 9;
  caption.style.left = `${captionLeft}px`;
  caption.style.top = `${clamp(captionTop, 8, height - caption.offsetHeight - 8)}px`;
  return ring.offsetWidth > 0 && caption.offsetHeight > 0;
};
