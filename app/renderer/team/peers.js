/* 동료 탭의 뼈대. 왼쪽은 동료와 대화 목록(peers-list.js), 오른쪽은 대화방(peers-room.js)이나 내 프로필(peers-me.js).
   여기서는 자료를 받아 오고, 지금 무엇을 보고 있는지 기억하고, 꺼져 있거나 막힌 때를 알린다. 방을 모으는 셈은 peers-rooms.js */
(function (root) {
  'use strict';
  const { el, icon } = root.CEmongUI;
  const L = root.CEmongLedger;
  const R = root.CEmongRooms;
  const api = () => root.cemong.peers;
  // at: 오른쪽에 보이는 것. '' 처음 화면, 'me' 내 프로필, 그 밖에는 방(동료 번호나 'all')   goal: 열자마자 짚어 줄 질문
  const S = { data: null, rooms: [], at: '', goal: null, timer: 0, shell: null, shown: '' };
  const box = () => document.getElementById('peers');
  const LOOKS = ['sprout', 'cat', 'bear', 'bot'];

  const nameOf = (p) => (p.twin ? `${p.alias} · ${p.number}` : p.alias); // 별명이 같은 사람은 확인 번호로 가린다
  const personOf = (id) => S.data?.people?.find((p) => p.id === id) || null;
  const roomOf = (id) => S.rooms.find((r) => r.id === id) || { id, all: id === R.ALL, person: personOf(id), alias: id === R.ALL ? '모두에게' : personOf(id)?.alias || '', events: [], unread: 0 };
  const help = (text) => el('p', { className: 'pr-help', text });
  const told = (r, text) => { L.toast(r.ok ? text : L.failed(r), r.ok ? undefined : 'error'); return r.ok; };
  // 동그란 얼굴. 그 사람이 고른 캐릭터를 알면 캐릭터로, 모르면(옛 판) 별명 첫 글자로
  function face({ id = '', alias = '', look = '', all = false }, cls = '') {
    const inside = all ? icon('team', 20) : LOOKS.includes(look) ? el('img', { src: `../../assets/characters/${look}/idle.webp`, alt: '', draggable: 'false' }) : [...alias.trim()][0] || '?';
    return el('span', { className: `pk-face${all ? ' is-all' : ` tint-${R.tintOf(id)}`}${cls}`, 'aria-hidden': 'true' }, inside);
  }
  const P = { S, api, face, help, told, nameOf, personOf, roomOf, reload: (fresh) => load(fresh), go: goTo };
  root.CEmongPeers = P;

  // ── 꺼져 있거나 못 쓰는 때 ──
  function intro(status) {
    const point = (name, title, text) => el('li', null, icon(name, 18), el('div', null, el('b', { text: title }), el('span', { text })));
    const turnOn = L.button('동료 기능 켜기', async () => {
      const r = await root.cemong.settings.set({ capabilities: { peers: true } });
      const now = await api().status();
      if (!r.ok || now.off) { L.toast(r.ok ? '회사 정책으로 꺼 둔 기능이야. 관리자에게 물어봐 줘.' : L.failed(r), 'error'); return; }
      L.act('success'); await load(true);
    }, { cls: 'btn btn-primary' });
    const setup = L.button('설정 열기', () => root.cemong.app.openSettings('team'), { cls: 'btn btn-primary' });
    return el('div', { className: 'pr-intro' }, trouble({ left: status.left, stranded: status.stranded }),
      L.empty(status.off ? 'greet' : 'sleep', status.off ? '동료의 CE몽이랑 이야기해 볼까?' : '아직 우편함이 없어', status.off ? '동료가 회의 중이거나 퇴근했어도, 그 CE몽에게 물어보면 허락해 둔 자료에서 찾아 줘.' : status.why || ''),
      status.off ? el('ul', { className: 'pr-points' },
        point('send', '자리에 없어도 물어볼 수 있어', '동료 PC만 켜져 있으면 그 PC의 CE몽이 바로 찾아서 답해.'),
        point('lock', '허락한 것만 나가', '처음에는 아무것도 안 열려 있어. 주제와 사람을 네가 정하고, 이름과 연락처는 늘 빼고 보내.'),
        point('bell', '없으면 본인에게 전해', '허락한 자료에 없는 질문은 주인에게 보여 주고, 주인이 답하면 알려 줘.')) : null,
      status.off ? turnOn : setup);
  }
  const LEFT = '전에 쓰던 우편함에서 내 자료를 아직 거두지 못했어. 그 우편함에 이어지면 저절로 거둘게. 그때까지는 앱을 지우지 말아 줘.';
  function trouble(status) {
    const say = (title, text, act) => el('div', { className: 'pr-alert', role: 'alert' }, el('b', { text: title }), el('p', { text }), act);
    if (status.left) return [say('두고 온 자료가 있어', LEFT), trouble({ ...status, left: 0 })].flat();
    if (status.stranded) {
      return [say('전에 쓰던 서버에 내 자료가 남아 있어', '저장 서버가 바뀌어서 이제 내가 거둘 수 없어. 지우고 싶으면 전에 쓰던 서버를 맡은 사람에게 말해 줘.',
        L.button('알겠어', async () => { await api().letGo(); await load(); })), trouble({ ...status, stranded: 0 })].flat();
    }
    if (status.conflict) {
      return say('다른 PC에서도 이 번호로 동료 기능을 쓰고 있어', '한 번호는 한 PC에서만 답할 수 있어. 이 PC에서 쓰려면 눌러 줘. 다른 PC는 저절로 멈춰.',
        L.button('이 PC에서 쓰기', async () => { told(await api().takeOver(), '이제 이 PC가 답할게!'); await load(true); }));
    }
    return status.error ? say('지금은 주고받을 수 없어', `${status.error} 이어지면 밀린 것부터 주고받을게.`) : null;
  }

  // ── 처음 화면 ──
  function start() {
    const { people, topics, role } = S.data;
    const key = `start:${people.length > 0}:${Boolean(role || topics.length)}`;
    if (S.shown === key) return;
    S.shown = key;
    const me = L.button('내 프로필', () => goTo('me'), { cls: 'btn' });
    L.fill(S.shell.view, people.length
      ? L.empty('greet', '누구에게 물어볼까?', '왼쪽에서 동료를 누르면 바로 물어볼 수 있어. 누가 아는지 모르겠으면 모두에게 물어봐.', L.button('모두에게 물어보기', () => goTo(R.ALL), { cls: 'btn btn-primary' }), role || topics.length ? null : me)
      : L.empty('sleep', '아직 동료 기능을 켠 사람이 없어', '동료도 같은 팀 보관함을 쓰면서 이 탭에서 켜면 왼쪽에 별명이 보여. 그동안 내 프로필을 적어 둘래?', me));
  }

  // ── 그리기 ──
  function goTo(at, { draft, focus = true } = {}) {
    S.at = at;
    if (draft !== undefined) P.room.draft(at, draft);
    draw();
    if (focus) P.room.focus();
  }
  function aim() { // 말풍선의 "볼래"나 모두 찾기에서 넘어왔다
    const { what, id } = S.goal;
    const rec = what === 'sent' ? S.data.sent.find((x) => x.id === id) : what === 'got' ? S.data.got.find((x) => x.id === id) : null;
    if (what === 'peer' && personOf(id)) S.at = id;
    else if (rec) S.at = rec.wide && what === 'sent' ? R.ALL : what === 'sent' ? rec.to[0].peer : rec.peer;
    else if (what === 'got' || what === 'me') S.at = 'me'; // 대신 알려 준 것 모아 보기, CE몽이 물어볼 것
    S.goal = rec ? { id, reply: what === 'got' && rec.state === 'waiting' } : null;
  }
  function draw() {
    const { status } = S.data;
    if (!status.on) { S.shell = null; S.shown = ''; P.room.leave(); L.fill(box(), intro(status)); return; }
    S.rooms = R.roomsOf(S.data);
    if (S.goal?.what !== undefined) aim();
    if (S.at && S.at !== 'me' && S.at !== R.ALL && !personOf(S.at) && !S.rooms.some((r) => r.id === S.at)) S.at = '';
    if (!S.shell) {
      const [side, alerts, view] = [P.list.make(), el('div', { className: 'pk-alerts' }), el('div', { className: 'pk-view' })];
      S.shell = { alerts, view };
      S.shown = '';
      L.fill(box(), el('div', { className: 'pk-cols' }, side, el('section', { className: 'pk-main' }, alerts, view)));
    }
    S.shell.alerts.replaceChildren(...[trouble(status)].flat().filter(Boolean));
    P.list.paint();
    if (!['', 'me'].includes(S.at)) { S.shown = 'room'; P.room.paint(S.shell.view, roomOf(S.at)); return; }
    P.room.leave();
    if (S.at === 'me') { S.shown = 'me'; P.me.paint(S.shell.view); } else start();
  }
  async function load(fresh = false) {
    const r = await api().all({ fresh });
    if (!r.ok) { S.shell = null; L.fill(box(), L.empty('error', '동료 화면을 못 열었어', L.failed(r), L.button('다시 해 보기', () => load(true), { cls: 'btn' }))); return; }
    S.data = r;
    badge(r.status);
    draw();
  }
  function badge(status) { // 탭 이름 옆에 나를 기다리는 것의 수
    const n = (status?.waiting || 0) + (status?.fresh || 0);
    document.getElementById('tab-peers').replaceChildren('동료', ...(n ? [el('span', { className: 'tab-count', text: String(n), 'aria-label': `새 소식 ${n}개` })] : []));
  }
  // 소식이 와도 적던 글은 그대로 둔다(적는 칸은 다시 그리지 않는다). 창이나 메뉴를 열어 둔 때만 조금 뒤에 본다.
  function changed() {
    clearTimeout(S.timer);
    S.timer = setTimeout(async () => {
      if (document.getElementById('view-peers').hidden) { badge(await api().status()); return; }
      if (document.querySelector('.sheet-cover, .pop-menu')) { S.timer = setTimeout(changed, 1500); return; }
      await load();
    }, 120);
  }
  L.peers = {
    async show() { await load(); if (S.data?.status.on) await load(true); }, // 있는 것부터 보여 주고 새로 받아 온다. 방금 켠 동료도 바로 보인다
    go(at) { S.goal = at?.what ? at : null; }
  };
  root.cemong.on('data:changed', (p) => { if (p && ['peers', 'all'].includes(p.kind)) changed(); });
  root.addEventListener('focus', () => { if (S.shell && S.data && !document.getElementById('view-peers').hidden) P.room.look(); });
  void Promise.resolve(api().status()).then(badge).catch(() => {});
})(window);
