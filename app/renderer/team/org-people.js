/* 조직 탭의 사람 목록: 자리 옮기기, 조직장과 관리자로 정하기, 후임 추천, 자리 거두기. 관리자나 조직장에게만 보인다. 규칙은 docs/ORG.md 2, 6절 */
(function (root) {
  'use strict';
  const { el } = root.CEmongUI;
  const L = root.CEmongLedger;
  const K = L.orgKit;
  const { S, HEAD, help } = K;
  const MANY = 12; // 이보다 많으면 찾는 칸을 함께 보인다
  const api = () => root.cemong.org;
  const lead = () => root.cemong.lead;
  const nameOf = (p) => p.alias || '아직 CE몽을 안 켠 사람';

  function moveForm(p) {
    const select = K.units((u) => K.invites(u.id), p.unit);
    const save = L.button('옮기기', async () => { if (await K.done(await lead().place({ id: p.id, unit: select.value, role: 'member' }), `${nameOf(p)}님을 옮겼어.`)) s.close(); }, { cls: 'btn btn-primary' });
    const s = L.sheet({ title: `${nameOf(p)}님을 어디로 옮길까?`, foot: [L.button('그만', () => s.close(), { cls: 'btn' }), save],
      body: el('div', { className: 'pr-form' }, L.field('조직', select), help('옮기면 그 조직의 과제가 보이고, 지금 조직의 과제는 안 보여. 담당자 자리로 들어가. 본인에게는 CE몽이 알려 줘.')) });
  }
  async function crown(p, u) {
    const title = HEAD[u.kind];
    if (!(await L.ask({ title: `${nameOf(p)}님을 ${K.label(u.id)} ${title}으로 정할까?`, text: `${K.meaning({ unit: u.id, role: 'lead' })} 지금 ${title}이 있어도 그대로 있어. 바꾸는 것이면 전 ${title}의 자리는 따로 거둬 줘.`, yes: '정할래' }))) return;
    await K.done(await lead().place({ id: p.id, unit: u.id, role: 'lead' }), `이제 ${nameOf(p)}님이 ${K.label(u.id)} ${title}이야.`);
  }
  async function admin(p) {
    if (!(await L.ask({ title: `${nameOf(p)}님을 관리자로 정할까?`, text: '관리자는 팀의 모든 과제를 보고, 조직장과 다른 관리자를 정하고, 조직도를 고쳐. 언제든 내려놓게 할 수 있어.', yes: '정할래' }))) return false;
    return K.done(await lead().admin({ id: p.id, name: p.alias }), `이제 ${nameOf(p)}님도 관리자야!`);
  }
  async function next(p, u) {
    if (!(await L.ask({ title: `${nameOf(p)}님을 다음 ${HEAD[u.kind]}으로 추천할까?`, text: '관리자가 확인하면 자리가 생겨. 내 자리는 그대로 있으니, 넘긴 뒤에 "내 자리"에서 내려오면 돼.', yes: '추천할래' }))) return;
    await K.done(await lead().next({ id: p.id, unit: u.id }), '추천했어! 관리자에게 알렸어.');
  }
  async function remove(p) {
    if (!(await L.ask({ title: `${nameOf(p)}님의 자리를 거둘까?`, text: `${p.name} 자리가 없어져서, 본인이 만든 과제만 보이게 돼. 다시 신청하면 돌려줄 수 있어.`, yes: '거둘래', danger: true }))) return;
    await K.done(await api().remove(p.id), '자리를 거뒀어.');
  }

  function acts(p) {
    const v = S.view;
    const at = K.unit(p.unit);
    const mine = K.above(p.unit).filter((u) => v.leads.includes(u.id)); // 내가 맡은, 이 사람의 조직과 그 위
    const more = v.modern ? [
      { label: '다른 조직으로 옮기기', name: 'next', run: () => moveForm(p) },
      v.boss && at && p.role === 'member' ? { label: `${HEAD[at.kind]}으로 정하기`, name: 'user', run: () => crown(p, at) } : null,
      v.boss && !p.boss ? { label: '관리자로 정하기', name: 'shield', run: () => admin(p) } : null,
      ...(v.boss ? [] : mine.map((u) => ({ label: `다음 ${K.label(u.id)} ${HEAD[u.kind]}으로 추천`, name: 'user', run: () => next(p, u) })))
    ] : [];
    return L.button('바꾸기', (e, b) => L.menu(b, [...more, { label: '자리 거두기', name: 'trash', danger: true, run: () => remove(p) }]), { cls: 'btn btn-ghost btn-sm', title: `${nameOf(p)}의 자리 바꾸기` });
  }

  let words = '';
  function peopleCard() {
    const rows = el('div', { className: 'og-people' });
    const order = S.view.units.map((u) => u.id);
    const draw = () => {
      const hit = S.people.filter((p) => !words || root.CEmongSeek.hits([p.alias, p.name], words)).sort((a, b) => order.indexOf(a.unit) - order.indexOf(b.unit) || (a.role === 'member') - (b.role === 'member') || a.alias.localeCompare(b.alias, 'ko'));
      rows.replaceChildren(...(hit.length ? hit.map((p) => el('div', { className: 'og-person' }, el('b', { text: nameOf(p) }), el('span', null, p.name, p.boss ? el('i', { className: 'og-tag', text: '관리자' }) : null, p.via === 'code' ? el('i', { className: 'og-tag is-soft', text: '초대로 들어옴' }) : null),
        p.me ? el('small', { text: '나' }) : acts(p))) : [help(words ? '맞는 사람이 없어.' : '아직 아무도 없어.')]));
    };
    const find = S.people.length > MANY ? el('input', { type: 'search', className: 'input', value: words, placeholder: '별명이나 조직으로 찾기', 'aria-label': '사람 찾기' }) : null;
    find?.addEventListener('input', () => { words = find.value.trim(); draw(); });
    if (!find) words = '';
    draw();
    return [find, rows];
  }
  Object.assign(K, { peopleCard, makeAdmin: admin });
})(window);
