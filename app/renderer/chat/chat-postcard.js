/* 마음 엽서: 답 아래에 엽서 한 장을 그려 주고, 받는 사람과 문구를 고쳐 그림으로 복사하거나 저장한다. 적은 말은 어디에도 남기지 않는다. */
(function (root) {
  'use strict';
  const W = 1200; const H = 800;
  const FONT = '"Malgun Gothic", "맑은 고딕", sans-serif';
  // props: 친구 둘레에 놓는 장식. [이름, 가로, 세로, 크기, 기울기]
  const KINDS = {
    thanks: { tint: '#ffe6ea', line: '#dd7f90', pose: 'heart', stamp: 'heart', props: [['heart', 730, 250, 96, -0.3], ['petal', 1060, 330, 74, 0.5], ['flower', 700, 620, 92, -0.2], ['sparkle', 1075, 560, 78, 0.1], ['heart', 1050, 440, 62, 0.35]],
      lines: [['고마워요!', '덕분에 일이 술술 풀렸어요.\n정말 큰 힘이 됐어요.'], ['덕분이에요', '바쁘신데도 챙겨 주셔서 감사해요.\n다음엔 제가 도울게요!'], ['감사합니다', '말씀해 주신 대로 하니 잘 됐어요.\n커피는 제가 살게요!']] },
    birthday: { tint: '#fff0cf', line: '#dc9a3c', pose: 'gift', stamp: 'gift', props: [['party', 735, 255, 100, -0.35], ['star', 1065, 330, 80, 0.3], ['gift', 705, 630, 104, -0.12], ['sparkle', 1080, 545, 78, 0], ['heart', 740, 430, 58, -0.2]],
      lines: [['생일 축하해요!', '오늘은 좋은 일만 가득하길.\n맛있는 것도 꼭 챙겨 드세요!'], ['오늘의 주인공!', '태어나 줘서 고마워요.\n행복한 하루 보내세요.'], ['생일 축하드려요', '올해도 건강하고 웃는 날이\n많으시길 바랄게요.']] },
    welldone: { tint: '#e0f4ec', line: '#4f9c86', pose: 'proud', stamp: 'star', props: [['star', 735, 260, 92, -0.25], ['sparkle', 1070, 320, 84, 0.1], ['star', 1075, 540, 66, 0.35], ['bloom', 705, 625, 96, -0.1], ['sparkle', 740, 440, 60, 0]],
      lines: [['수고했어요!', '끝까지 해낸 모습, 정말 멋졌어요.\n오늘은 푹 쉬어요.'], ['고생 많으셨어요', '덕분에 무사히 마쳤어요.\n편안한 저녁 보내세요.'], ['진짜 대단해요!', '어려운 일을 해냈네요.\n박수 보내요, 짝짝짝!']] },
    congrats: { tint: '#ebe6fb', line: '#8a76c9', pose: 'jump', stamp: 'flower', props: [['party', 735, 255, 100, -0.35], ['flower', 1070, 320, 90, 0.3], ['sparkle', 1080, 545, 80, 0], ['star', 705, 620, 88, -0.2], ['petal', 745, 440, 62, 0.4]],
      lines: [['축하해요!', '그동안의 노력이 빛났네요.\n앞으로도 응원할게요!'], ['축하드려요', '좋은 소식 듣고 저도 기뻤어요.\n늘 좋은 일만 있으시길!'], ['해냈다!', '이럴 줄 알았어요.\n진심으로 축하해요!']] },
    cheerup: { tint: '#e2f0fc', line: '#5b8fc9', pose: 'wave1', stamp: 'bloom', props: [['bloom', 735, 265, 96, -0.2], ['sparkle', 1070, 325, 82, 0.1], ['leaf', 705, 625, 90, -0.3], ['heart', 1075, 545, 70, 0.3], ['cloud', 750, 440, 70, 0]],
      lines: [['힘내요!', '지금도 충분히 잘하고 있어요.\n천천히 가도 괜찮아요.'], ['응원해요', '잠깐 쉬었다 가도 돼요.\n제가 도울 일 있으면 말해 줘요.'], ['할 수 있어요!', '어려운 고비도 곧 지나갈 거예요.\n우리가 옆에 있을게요.']] },
    sorry: { tint: '#efe9e2', line: '#a88762', pose: 'shy', stamp: 'petal', props: [['petal', 735, 270, 84, -0.3], ['flower', 1065, 330, 84, 0.3], ['heart', 705, 625, 80, -0.2], ['petal', 1075, 545, 64, 0.5]],
      lines: [['미안해요', '제가 놓친 부분이 있었어요.\n바로잡고 다시 알려 드릴게요.'], ['죄송해요', '기다리게 해서 미안해요.\n다음에는 미리 말씀드릴게요.'], ['마음 풀어요', '제가 더 살폈어야 했어요.\n너그럽게 봐 줘서 고마워요.']] },
    season: { tint: '#dfeefa', line: '#5f8fb8', pose: 'gift', stamp: 'snow', props: [['snow', 735, 260, 92, -0.2], ['star', 1070, 325, 80, 0.2], ['gift', 705, 630, 102, -0.12], ['snow', 1080, 545, 70, 0.3], ['sparkle', 745, 440, 58, 0]],
      lines: [['올해도 고마웠어요', '함께 일해서 든든했어요.\n따뜻한 연말 보내세요.'], ['새해 복 많이 받으세요', '새해에도 건강하고\n좋은 일만 가득하시길!'], ['메리 크리스마스!', '포근하고 행복한\n성탄절 보내세요.'], ['즐거운 명절 보내세요', '가족과 함께 넉넉하고\n편안한 시간 되시길.']] }
  };
  // 연말 인사는 철에 맞는 것부터 보여 준다.
  function firstLine(kind, date) {
    if (kind !== 'season') return 0;
    const m = date.getMonth() + 1; const d = date.getDate();
    if (m === 12) return d >= 15 && d <= 25 ? 2 : 0;
    return m <= 2 ? 1 : 3;
  }
  // 낱말 사이에서 줄을 바꾸고, 한 낱말이 너무 길 때만 글자 사이에서 바꾼다.
  function wrap(text, width, measure, most) {
    const out = [];
    for (const given of String(text).split('\n')) {
      let line = '';
      for (const word of given.trim().split(/\s+/)) {
        const next = line ? line + ' ' + word : word;
        if (measure(next) <= width) { line = next; continue; }
        if (line) out.push(line);
        line = '';
        for (const ch of word) { if (line && measure(line + ch) > width) { out.push(line); line = ''; } line += ch; }
      }
      out.push(line);
    }
    if (out.length > most) { out.length = most; out[most - 1] = out[most - 1].replace(/.$/u, '…'); }
    return out;
  }

  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
  function put(g, image, x, y, size, turn) { g.save(); g.translate(x, y); g.rotate(turn || 0); g.drawImage(image, -size / 2, -size / 2, size, size); g.restore(); }

  // 지금 쓴 모자를 엽서 속 친구에게도 씌운다. 바탕화면의 친구와 같은 자리표를 쓴다(assets/characters/puppet.js의 decorate).
  function hatAt(character, pose, dress) {
    const cast = root.CEmongCast; const sheet = root.CEmongPoses; const at = sheet && sheet[character] && sheet[character][pose];
    if (!dress || !cast || !at) return null;
    const [x, y, tilt] = cast.seatOf(character, pose) || [at[3], at[4], 0]; const [size, dx, dy, lean] = cast.placeOf(dress, character); const unit = 1 / root.CEmong.K;
    return { x: x + (dx * Math.cos(tilt) - dy * Math.sin(tilt)) * unit, y: y + (dx * Math.sin(tilt) + dy * Math.cos(tilt)) * unit, size: (size / 0.62) * unit, turn: tilt + lean };
  }

  function paint(canvas, kind, words, art, date) {
    const g = canvas.getContext('2d'); const k = KINDS[kind];
    g.clearRect(0, 0, W, H);
    // 바탕과 항공 엽서 같은 줄무늬 테두리
    g.fillStyle = k.tint; g.fillRect(0, 0, W, H);
    g.save(); g.globalAlpha = 0.5; g.strokeStyle = '#ffffff'; g.lineWidth = 26;
    for (let x = -H; x < W; x += 74) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.stroke(); }
    g.restore();
    g.save(); g.shadowColor = 'rgba(40, 60, 60, 0.16)'; g.shadowBlur = 34; g.shadowOffsetY = 10; g.fillStyle = '#fffdf8'; roundRect(g, 44, 44, W - 88, H - 88, 40); g.fill(); g.restore();
    g.save(); g.strokeStyle = k.line; g.globalAlpha = 0.45; g.lineWidth = 4; g.setLineDash([14, 12]); roundRect(g, 66, 66, W - 132, H - 132, 28); g.stroke(); g.restore();
    // 우표와 소인
    g.save(); g.translate(1046, 152); g.rotate(0.06); g.fillStyle = '#ffffff'; g.strokeStyle = k.line; g.lineWidth = 5; g.setLineDash([2, 11]); g.lineCap = 'round'; roundRect(g, -56, -56, 112, 112, 12); g.fill(); g.stroke(); g.setLineDash([]); g.fillStyle = k.tint; roundRect(g, -42, -42, 84, 84, 8); g.fill(); g.restore();
    put(g, art.props[k.stamp], 1046, 152, 92, 0.06);
    g.save(); g.globalAlpha = 0.4; g.strokeStyle = k.line; g.fillStyle = k.line; g.lineWidth = 3; g.translate(906, 158); g.rotate(-0.12); g.beginPath(); g.arc(0, 0, 52, 0, Math.PI * 2); g.stroke();
    g.textAlign = 'center'; g.font = `700 20px ${FONT}`; g.fillText(`${date.getFullYear()}`, 0, -8); g.fillText(`${date.getMonth() + 1}. ${date.getDate()}`, 0, 20); g.restore();
    // 친구
    g.save(); g.fillStyle = k.tint; g.beginPath(); g.ellipse(896, 672, 190, 30, 0, 0, Math.PI * 2); g.fill(); g.restore();
    g.drawImage(art.friend, 656, 228, 480, 480);
    if (art.hat) { const { at, image } = art.hat; const s = 480 / 512; put(g, image, 656 + at.x * s, 228 + at.y * s, at.size * s, at.turn); }
    for (const [name, x, y, size, turn] of k.props) put(g, art.props[name], x, y, size, turn);
    // 글
    const left = 118; const width = 540; const measure = (t) => g.measureText(t).width;
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    let y = 176;
    if (words.to) { g.fillStyle = k.line; g.font = `800 36px ${FONT}`; g.fillText(wrap(`To. ${words.to}`, width, measure, 1)[0], left, y); }
    y = 300; g.fillStyle = '#2b4241'; g.font = `800 68px ${FONT}`;
    for (const line of wrap(words.title, width, measure, 2)) { g.fillText(line, left, y); y += 84; }
    y += 6; g.fillStyle = '#4a605f'; g.font = `500 36px ${FONT}`;
    for (const line of wrap(words.body, width, measure, Math.min(5, Math.floor((640 - y) / 56) + 1))) { g.fillText(line, left, y); y += 56; }
    if (words.from) { g.fillStyle = k.line; g.font = `800 34px ${FONT}`; g.fillText(wrap(`From. ${words.from}`, width, measure, 1)[0], left, 686); }
  }

  function createPostcards(opts) {
    const { api, ui } = opts; const now = opts.now || (() => new Date());
    const load = async (url) => { const image = new root.Image(); image.src = url; await image.decode(); return image; };

    // card: { kind, to }
    async function show(row, card) {
      const kind = KINDS[card.kind] ? card.kind : 'thanks'; const k = KINDS[kind]; const date = now();
      const settings = await Promise.resolve(api.settings.get()).catch(() => null); const user = (settings && settings.item && settings.item.user) || {};
      const character = ui.petCharacter(); const dress = ui.petDress ? ui.petDress() : ''; const at = hatAt(character, k.pose, dress);
      const names = [...new Set([k.stamp, ...k.props.map((p) => p[0]), ...(at ? [dress] : [])])];
      const res = api.postcard ? await api.postcard.art({ character: character, pose: k.pose, props: names }) : null;
      if (!res || !res.ok) { opts.onToast((res && res.error) || '엽서 그림을 못 불러왔어.', 'error'); return; }
      const art = { friend: await load(res.item.friend), props: {} };
      for (const name of names) art.props[name] = await load(res.item.props[name]);
      if (at) art.hat = { at: at, image: art.props[dress] };

      let turn = firstLine(kind, date);
      const canvas = ui.el('canvas', { className: 'card-canvas', width: W, height: H, role: 'img', 'aria-label': '엽서 미리보기' });
      const field = (label, tag, value, max) => { const node = ui.el(tag, { className: 'learned-input', maxLength: max, rows: tag === 'textarea' ? 2 : undefined, type: tag === 'input' ? 'text' : undefined, value: value, 'aria-label': label, placeholder: label, onInput: draw }); return node; };
      const to = field('받는 사람', 'input', card.to || '', 20); const from = field('보내는 사람', 'input', user.nickname || user.name || '', 20);
      const title = field('큰 글씨', 'input', k.lines[turn][0], 24); const body = field('하고 싶은 말', 'textarea', k.lines[turn][1], 120);
      function draw() { paint(canvas, kind, { to: to.value.trim(), from: from.value.trim(), title: title.value.trim(), body: body.value.trim() }, art, date); }
      const act = async (button, done, run) => {
        button.disabled = true; const r = await Promise.resolve(run()).catch(() => null); button.disabled = false;
        if (r && r.ok) { const was = button.dataset.name; button.textContent = done; setTimeout(() => { button.textContent = was; }, 1800); } else if (!r || !r.canceled) opts.onToast((r && r.error) || '앗, 잠깐 엉켰어. 다시 눌러 줘.', 'error');
      };
      const copy = ui.el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: '그림 복사', dataset: { name: '그림 복사' }, title: '메일이나 메신저에 붙여 넣을 수 있어', onClick: () => act(copy, '복사했어!', () => api.postcard.copy(canvas.toDataURL('image/png'))) });
      const save = ui.el('button', { type: 'button', className: 'btn btn-sm', text: '파일로 저장', dataset: { name: '파일로 저장' }, onClick: () => act(save, '저장했어!', () => api.postcard.save(canvas.toDataURL('image/png'))) });
      const other = ui.el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '다른 문구', onClick: () => { turn = (turn + 1) % k.lines.length; [title.value, body.value] = k.lines[turn]; draw(); } });
      row.appendChild(ui.el('section', { className: 'card-box', 'aria-label': '마음 엽서' }, canvas,
        ui.el('div', { className: 'card-pair' }, to, from), title, body, ui.el('div', { className: 'learned-actions' }, copy, save, other)));
      draw();
      if (opts.onScroll) opts.onScroll();
    }
    return { show: show };
  }

  const exported = { createPostcards: createPostcards, wrap: wrap, firstLine: firstLine, KINDS: KINDS };
  if (root && typeof root === 'object') root.CEmongPostcards = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})(typeof window !== 'undefined' ? window : globalThis);
