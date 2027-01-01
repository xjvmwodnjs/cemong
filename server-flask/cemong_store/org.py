"""조직별로 나눠 보기(POST /org). 누가 어느 기록을 볼 수 있는지는 모두 여기서 정한다. 부르기, 관리자, 넘기기는 lead.py. 약속은 docs/ORG.md

규칙은 하나다. 내 자리와 과제의 자리가 조직도에서 위아래로 이어져 있으면 보인다. 아래쪽까지 보는 것은 조직장과 스태프뿐이다.
"""
import json
import os
import re
import secrets
from contextlib import contextmanager

from .admins import day
from .disk import ID, MARK, Fault, digest, read_bytes
from .jsonfile import Watched, write_json
from .lead import NEWS_DAYS, Leading
from .people import SEALED
from .store import NAME as FILE

LEVELS = ('팀', '그룹', '파트')
ROLES = ('member', 'lead', 'staff')
MOST = {'units': 300, 'asks': 1000, 'mine': 5, 'seats': 10, 'page': 2000, 'text': 65536}
ASK_DAYS = 60
UP_DAYS = 2  # 이만큼 답이 없는 신청은 그 위의 조직장과 관리자에게도 알린다
POST = re.compile(r'(?:issues|knowledge)/[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,64}')


def one_line(v, limit):
    return re.sub(r'\s+', ' ', re.sub(r'[\x00-\x1f\x7f]', ' ', v if isinstance(v, str) else '')).strip()[:limit]


def tidy_units(raw):
    """조직도를 살펴 고른다. 팀 하나 아래로 그룹, 파트까지"""
    if not isinstance(raw, list) or not 0 < len(raw) <= MOST['units']:
        raise Fault(400, '조직도가 올바르지 않음')
    units = []
    for u in raw:
        u = u if isinstance(u, dict) else {}
        name, key, up = one_line(u.get('name'), 40), u.get('id'), u.get('up') or ''
        if not name or not isinstance(key, str) or not ID.fullmatch(key) or not isinstance(up, str):
            raise Fault(400, '조직 이름을 모두 적어야 함')
        units.append({'id': key, 'name': name, 'up': up})
    ids = {u['id']: u for u in units}
    if len(ids) != len(units) or sum(not u['up'] for u in units) != 1:
        raise Fault(400, '팀은 하나여야 함')
    if len({(u['up'], u['name']) for u in units}) != len(units):
        raise Fault(400, '같은 곳에 이름이 같은 조직이 있음')
    for u in units:
        depth, at = 0, u
        while at['up']:
            at, depth = ids.get(at['up']), depth + 1
            if not at or depth >= len(LEVELS):
                raise Fault(400, '조직은 팀, 그룹, 파트의 세 층까지')
    return units


class Tree:
    """조직도에서 위와 아래를 찾는다"""

    def __init__(self, units):
        self.up = {u['id']: u['up'] for u in units}
        self.root = next((u['id'] for u in units if not u['up']), '')

    def above(self, unit):
        """자기를 넣어 꼭대기까지"""
        out = []
        while unit in self.up and unit not in out:
            out.append(unit)
            unit = self.up[unit]
        return out

    def below(self, unit):
        return {u for u in self.up if unit in self.above(u)}


class Org(Leading):
    WRITES = ('ask', 'cancel', 'answer', 'remove', 'units', 'scope', 'join', 'code', 'uncode', 'place', 'admin', 'unadmin', 'handover', 'done', 'key', 'unkey')
    line = staticmethod(one_line)

    def __init__(self, data_dir, people, locks):
        self.people, self.admins, self.locks = people, people.admins, locks
        self.tokens, self.look = None, dict  # 키 방식이면 키의 목록, 점검표에 보일 서버의 사정. web.py가 넣는다
        self.file = Watched(os.path.join(data_dir, 'org.json'))
        self.mark = Watched(os.path.join(data_dir, MARK))
        self.known = (None, None, {})  # (자료, 조직도, 사람마다 셈해 둔 것)
        self.routes = {'me': self._me, 'ask': self._ask, 'cancel': self._cancel, 'asks': self._asks, 'answer': self._answer,
                       'people': self._people, 'remove': self._remove, 'units': self._units, 'scopes': self._scopes, 'scope': self._scope,
                       'roster': self._roster, **self._leading()}

    # ── 자료 ──
    def data(self):
        """조직 기능을 켜지 않았으면 None"""
        v = self.file.get()
        if v is None:
            if (self.mark.get() or {}).get('org'):  # 파일이 사라진 것을 "안 켬"으로 보면 모두가 모두의 것을 보게 된다
                raise Fault(503, 'org.json이 없음. 서버 담당이 백업에서 되돌려야 함')
            return None
        shape = (('units', list), ('seats', dict), ('asks', dict), ('scopes', dict), ('posts', dict))
        if not isinstance(v, dict) or any(not isinstance(v.get(k), t) for k, t in shape):
            raise Fault(503, 'org.json이 깨져 있음. 서버 담당이 백업에서 되돌려야 함')
        return v

    def _on(self):
        v = self.data()
        if v is None:
            raise Fault(409, '조직 기능이 꺼져 있음')
        return v

    def _known(self, v):
        k = self.known
        if k[0] is not v:
            k = self.known = (v, Tree(v['units']), {})
        return k

    def tree(self, v):
        return self._known(v)[1]

    @contextmanager
    def changing(self):
        """잠근 채로 새로 읽어 고친다. 다른 워커가 방금 바꾼 것을 덮지 않는다"""
        with self.locks.hold('org'):
            v = json.loads(json.dumps(self._on()))
            yield v
            write_json(self.file.file, v)

    # ── 누가 무엇을 보나 ──
    def open_to(self, v, who):
        """이 사람에게 열린 조직들. 모두 볼 수 있으면 None"""
        if self.people.is_listed(who):
            return None
        _, tree, seen = self._known(v)
        key = ('open', who)
        if key not in seen:
            out = set()
            for s in v['seats'].get(who) or []:
                out.update(tree.above(s['unit']))
                if s['role'] != 'member':
                    out.update(tree.below(s['unit']))
            seen[key] = out
        return seen[key]

    def sight(self, who):
        """(볼 수 있는 기록 파일인지 보는 함수, 지금 보이는 범위의 지문). 조직 기능이 꺼져 있으면 None"""
        v = self.data()
        if v is None:
            return None
        open_, mine, scopes = self.open_to(v, who), set(self.people.ids_of(who)), v['scopes']
        seen, key = self._known(v)[2], ('mark', who, tuple(sorted(mine)))  # 내 번호가 늘어도 옛 달까지 다시 맞춰야 한다
        if key not in seen:
            shown = sorted((p, s['at']) for p, s in scopes.items() if open_ is None or s['at'] in open_)
            seen[key] = digest(json.dumps([open_ is None, sorted(open_ or []), shown, key[2]]).encode(), 16)

        def see(person, project):
            return open_ is None or person in mine or (scopes.get(project) or {}).get('at') in open_
        return see, seen[key]

    def post_sight(self, who):
        """볼 수 있는 이슈와 팀 지식인지 보는 함수"""
        v = self.data()
        if v is None:
            return None
        open_, mine, posts = self.open_to(v, who), set(self.people.ids_of(who)), v['posts']
        return lambda shelf, name: open_ is None or name.split('/')[0] in mine or posts.get('%s/%s' % (shelf, name)) in open_

    @staticmethod
    def home(v, who):
        """새로 만든 것이 보일 곳. 겸임이면 먼저 받은 자리, 아직 자리가 없으면 빈 글"""
        seats = v['seats'].get(who) or []
        return seats[0]['unit'] if seats else ''

    @staticmethod
    def label(v, unit):
        """"1그룹 A파트"처럼. 팀의 이름은 팀 자체를 부를 때만"""
        units, out = {u['id']: u for u in v['units']}, []
        while unit in units and len(out) < len(LEVELS):
            out.append(units[unit]['name'])
            unit = units[unit]['up']
        return ' '.join(reversed(out[:-1] or out))

    def call_name(self, v, who):
        """기록과 추천에 적을 별명"""
        return next((s['alias'] for s in (v or {}).get('seats', {}).get(who) or [] if s.get('alias')), '') or self.admins.name_of(who)

    def admit(self, who, person, project, at, text):
        """이 과제의 파일에 적어도 되는지. 처음 보는 과제면 어디까지 보이는지 함께 적어 둔다"""
        v = self.data()
        if v is None:
            return
        if not project:
            if person.startswith('check-'):  # ledger.cmd check가 쓰고 비우는 시험 파일
                return
            raise Fault(403, '조직별로 나눠 보는 서버임. CE몽을 새 판으로 바꿔야 함', reason='old')
        scope, open_ = v['scopes'].get(project), self.open_to(v, who)
        if scope:
            if open_ is None or scope['at'] in open_ or (not scope['at'] and scope['by'] in self.people.ids_of(who)):
                return
            raise Fault(403, '볼 수 없는 과제', reason='scope')
        try:
            first = json.loads(text.split('\n', 1)[0])
            made = not at and first.get('op') == 'project.add' and first.get('on') == project
        except (ValueError, AttributeError):
            made = False
        if not made:
            raise Fault(403, '모르는 과제', reason='scope')
        with self.changing() as v:
            v['scopes'].setdefault(project, {'at': self.home(v, who), 'by': person})

    def posted(self, who, shelf, name):
        v, key = self.data(), '%s/%s' % (shelf, name)
        if v is not None and key not in v['posts']:
            with self.changing() as v:
                v['posts'].setdefault(key, self.home(v, who))

    def unposted(self, shelf, name):
        v, key = self.data(), '%s/%s' % (shelf, name)
        if v is not None and key in v['posts']:
            with self.changing() as v:
                v['posts'].pop(key, None)

    # ── 자리 ──
    @staticmethod
    def leads(v, who):
        return [s['unit'] for s in v['seats'].get(who) or [] if s['role'] == 'lead']

    def rules(self, v, who, unit, role):
        """이 자리를 확인하거나 거둘 수 있는지. 조직장과 스태프의 자리는 관리자만"""
        if self.people.is_listed(who):
            return True
        return role == 'member' and any(u in self.tree(v).above(unit) for u in self.leads(v, who))

    def fits(self, v, unit, role):
        tree = Tree(v['units'])
        if unit not in tree.up or role not in ROLES:
            raise Fault(400, '그런 자리가 없음')
        if role == 'staff' and unit != tree.root:
            raise Fault(400, '스태프는 팀에만 있음')

    def seat(self, v, who, unit, role, alias='', also=False):
        """자리를 준다. 아직 자리가 없을 때 만들어 둔 과제와 글도 그 조직에 보이게 한다"""
        made = {'id': secrets.token_hex(6), 'unit': unit, 'role': role, 'alias': alias, 'at': day()}
        old = [s for s in v['seats'].get(who) or [] if also and s['unit'] != unit]
        v['seats'][who] = (old + [made])[-MOST['seats']:]
        self.adopt(v, who, unit)
        return made

    def adopt(self, v, who, unit):
        mine = set(self.people.ids_of(who))
        for s in v['scopes'].values():
            if not s['at'] and s['by'] in mine:
                s['at'] = unit
        for key, at in v['posts'].items():
            if not at and key.split('/')[1] in mine:
                v['posts'][key] = unit

    # ── 요청 ──
    def run(self, body, who, login):
        run = self.routes.get(body.get('do')) if isinstance(body.get('do'), str) else None
        if not run:
            raise Fault(400, 'do가 올바르지 않음')
        given = {k: body.get(k) or '' for k in ('id', 'name', 'text')}
        if any(not isinstance(x, str) or len(x) > MOST['text'] for x in given.values()):
            raise Fault(400, '글이 올바르지 않음')
        return run(given, who, login)

    @staticmethod
    def _json(text, kind=dict):
        try:
            v = json.loads(text)
        except (ValueError, RecursionError):
            v = None
        if not isinstance(v, kind):
            raise Fault(400, 'text가 올바르지 않음')
        return v

    def _waiting(self, v, who):
        """내가 답할 수 있는 신청. 내 것은 내가 답하지 못한다"""
        return [(k, a) for k, a in v['asks'].items() if a['at'] >= day(ASK_DAYS) and a['who'] != who and self.rules(v, who, a['unit'], a['role'])]

    def heads(self, v):
        """조직마다 조직장의 (섞은 로그인, 별명)"""
        seen = self._known(v)[2]
        if 'heads' not in seen:
            out = {}
            for w, seats in v['seats'].items():
                for s in seats:
                    if s['role'] == 'lead':
                        out.setdefault(s['unit'], []).append((w, s.get('alias', '')))
            seen['heads'] = out
        return seen['heads']

    def nearest(self, v, a):
        """이 신청을 먼저 볼 조직. 그 조직의 장, 없으면 그 위의 장. 조직장 신청이거나 위에 아무도 없으면 빈 글(관리자)"""
        if a['role'] != 'member':
            return ''
        heads = self.heads(v)
        return next((u for u in self.tree(v).above(a['unit']) if any(w != a['who'] for w, _ in heads.get(u, []))), '')

    def due(self, v, who, a):
        """나에게 알릴 신청인지. 먼저 볼 사람에게만 알리고, 며칠 답이 없으면 답할 수 있는 모두에게 알린다"""
        if a['at'] <= day(UP_DAYS):
            return True
        unit = self.nearest(v, a)
        return any(w == who for w, _ in self.heads(v).get(unit, [])) if unit else self.admins.has(who)

    def _claim(self, who, person):
        """앱이 알려 준 사람 번호를 이 로그인과 짝짓는다. 처음 쓸 때와 같은 규칙이고, 안 되면 그냥 둔다(남의 번호, 잠근 번호)"""
        if not ID.fullmatch(person) or person.startswith('check-') or self.people.owner_of(person):
            return False
        try:
            self.people.store.guard()
            with self.locks.hold('id', person):
                return self.people.may_write(who, person, own=True) and self.people.store.holds(person)
        except Fault:
            return False

    def _loose(self, v, who):
        """내가 만들었는데 아직 어느 조직에도 안 보이는 것이 있는지"""
        seen = self._known(v)[2]
        if 'loose' not in seen:
            seen['loose'] = {s['by'] for s in v['scopes'].values() if not s['at']} | {k.split('/')[1] for k, at in v['posts'].items() if not at}
        return not seen['loose'].isdisjoint(self.people.ids_of(who))

    def _me(self, body, who, _login):
        """name은 지금 쓰는 별명. 바뀌었으면 확인하는 사람이 알아보게 함께 고친다. id는 그 PC의 사람 번호다.

        옛 저장소에서 옮겨 온 기록은 본인이 새 글을 적기 전까지 주인을 모른다. 들어오기만 해도 주인을 찾아 본인과 그 조직에 보이게 한다.
        """
        v, boss, alias = self.data(), self.people.is_listed(who), one_line(body['name'], 40)
        if boss:
            self._greet_boss(who, alias, body['id'])
        base = {'boss': boss, 'bosses': self.admins.names(), 'v': 2}  # v: 이 서버가 아는 요청의 판. 앱이 단추를 보일지 정한다
        if v is None:
            return dict(base, on=False)
        fresh = self._claim(who, body['id'])  # 방금 내 것이 된 기록이 있으면 앱이 바로 한 번 더 맞춘다
        if self.home(v, who) and self._loose(v, who):
            fresh = True
            self.people.store.guard()
            with self.changing() as v:
                if self.home(v, who):
                    self.adopt(v, who, self.home(v, who))
        if alias and any(s.get('alias') != alias for s in v['seats'].get(who) or []):
            with self.changing() as v:
                for s in v['seats'].get(who) or []:
                    s['alias'] = alias
        out = dict(base, on=True, fresh=fresh, units=v['units'], seats=[{k: s[k] for k in ('id', 'unit', 'role')} for s in v['seats'].get(who) or []],
                   asks=[dict({x: a[x] for x in ('unit', 'role', 'at')}, id=k, to=self.nearest(v, a), by=a.get('by', '')) for k, a in v['asks'].items() if a['who'] == who],
                   leads=self.leads(v, who), waiting=sum(self.due(v, who, a) for _, a in self._waiting(v, who)),
                   heads={u: [name for _, name in rows] for u, rows in self.heads(v).items()})
        if out['leads']:  # 부르기 코드로 막 들어온 사람. 조직장이 모르는 사람이 들어와 있지 않게 알린다
            under = set().union(*(self.tree(v).below(u) for u in out['leads']))
            out['came'] = [[s['id'], s.get('alias', ''), s['unit']] for w, seats in v['seats'].items() if w != who
                           for s in seats if s.get('via') == 'code' and s['at'] >= day(NEWS_DAYS) and s['unit'] in under]
        return out

    def _greet_boss(self, who, alias, person):
        """관리자의 별명을 적어 두고, 지금 쓰는 PC의 번호를 앱의 관리자 번호에도 넣는다. 못 해도 들어오는 일은 그대로 된다"""
        try:
            self.admins.call(who, alias)
            if ID.fullmatch(person) and self.people.owner_of(person) == who:
                self.people.crown(add=[person])
        except (OSError, Fault):
            pass

    def _ask(self, body, who, login):
        t = self._json(body['text'])
        unit, role, key = t.get('unit'), t.get('role'), secrets.token_hex(6)
        if not isinstance(unit, str) or not isinstance(role, str):
            raise Fault(400, '그런 자리가 없음')
        if t.get('for'):
            return self._name_next(t, unit, role, who, key)
        if self.people.is_listed(who):  # 관리자의 자리는 확인할 사람이 자기뿐일 수 있다. 어차피 모두 보는 사람이라 바로 준다
            with self.changing() as v:
                self.fits(v, unit, role)
                self.seat(v, who, unit, role, one_line(t.get('alias'), 40), t.get('also') is True)
                name = self.label(v, unit)
            self.write_down('place', by=one_line(t.get('alias'), 40), who=one_line(t.get('alias'), 40), unit=name, role=role)
            return {'ok': True, 'done': True}
        with self.changing() as v:
            self.fits(v, unit, role)
            if any(s['unit'] == unit and s['role'] == role for s in v['seats'].get(who) or []):
                raise Fault(409, '이미 그 자리임')
            mine = [k for k, a in v['asks'].items() if a['who'] == who]
            drop = {k for k in mine if v['asks'][k]['unit'] == unit}  # 같은 곳의 앞 신청은 바꾼 것으로 본다
            drop |= {k for k, a in v['asks'].items() if a['at'] < day(ASK_DAYS)}  # 로그인 이름을 오래 두지 않는다
            for k in drop:
                v['asks'].pop(k)
            if len(v['asks']) >= MOST['asks'] or len(set(mine) - drop) >= MOST['mine']:
                raise Fault(429, '기다리는 신청이 너무 많음')
            v['asks'][key] = {'who': who, 'login': one_line(login, 80), 'alias': one_line(t.get('alias'), 40), 'unit': unit, 'role': role,
                              'word': one_line(t.get('word'), 200), 'also': t.get('also') is True, 'at': day()}
        return {'ok': True, 'id': key}

    def _name_next(self, t, unit, role, who, key):
        """조직장이 후임을 추천한다. for는 그 사람의 자리 번호. 정하는 것은 여전히 관리자다"""
        with self.changing() as v:
            to, s = self.owner_of_seat(v, t.get('for'))
            above = self.tree(v).above(unit)
            if not to or to == who or role != 'lead' or not any(u in above for u in self.leads(v, who)) or not self.rules(v, who, s['unit'], s['role']):
                raise Fault(404, '그 사람을 추천할 수 없음')
            self.fits(v, unit, role)
            for k in [k for k, a in v['asks'].items() if a['who'] == to and a['unit'] == unit]:
                v['asks'].pop(k)
            if len(v['asks']) >= MOST['asks']:
                raise Fault(429, '기다리는 신청이 너무 많음')
            v['asks'][key] = {'who': to, 'login': '', 'alias': s.get('alias', ''), 'unit': unit, 'role': role, 'word': one_line(t.get('word'), 200),
                              'also': True, 'at': day(), 'by': self.call_name(v, who)}
        return {'ok': True, 'id': key}

    def _cancel(self, body, who, _login):
        with self.changing() as v:
            if (v['asks'].get(body['id']) or {}).get('who') == who:
                v['asks'].pop(body['id'])
        return {'ok': True}

    def _asks(self, _body, who, _login):
        v = self._on()
        return {'items': [dict({x: a[x] for x in ('login', 'alias', 'unit', 'role', 'word', 'also', 'at')}, id=k, by=a.get('by', ''), due=self.due(v, who, a), to=self.nearest(v, a),
                               now=[{x: s[x] for x in ('unit', 'role')} for s in v['seats'].get(a['who']) or []]) for k, a in self._waiting(v, who)]}

    def _answer(self, body, who, _login):
        if body['text'] not in ('yes', 'no'):
            raise Fault(400, 'text는 yes나 no')
        with self.changing() as v:
            a = v['asks'].get(body['id'])
            if not a or a['who'] == who or not self.rules(v, who, a['unit'], a['role']):
                raise Fault(404, '그 신청이 없음. 다른 사람이 이미 답했을 수 있음')
            v['asks'].pop(body['id'])
            if body['text'] == 'yes':
                self.fits(v, a['unit'], a['role'])
                self.seat(v, a['who'], a['unit'], a['role'], a['alias'], a['also'])
            row = {'by': self.call_name(v, who), 'who': a['alias'], 'unit': self.label(v, a['unit']), 'role': a['role']}
        self.write_down(body['text'], **row)
        return {'ok': True}

    def _people(self, _body, who, _login):
        v = self._on()
        bosses = self.admins.all() if self.people.is_listed(who) else ()
        return {'items': [dict({x: s[x] for x in ('id', 'alias', 'unit', 'role', 'at')}, me=w == who, via=s.get('via', ''), boss=w in bosses)
                          for w, seats in v['seats'].items() for s in seats if self.rules(v, who, s['unit'], s['role'])]}

    def _remove(self, body, who, _login):
        with self.changing() as v:
            w = next((w for w, seats in v['seats'].items() for s in seats
                      if s['id'] == body['id'] and (w == who or self.rules(v, who, s['unit'], s['role']))), None)
            if not w:
                raise Fault(404, '그 자리가 없음')
            gone = next(s for s in v['seats'][w] if s['id'] == body['id'])
            row = {'by': self.call_name(v, who), 'who': gone.get('alias', ''), 'unit': self.label(v, gone['unit']), 'role': gone['role']}
            v['seats'][w] = [s for s in v['seats'][w] if s is not gone]
            if not v['seats'][w]:
                v['seats'].pop(w)
        self.write_down('leave' if w == who else 'remove', **row)
        return {'ok': True}

    def _units(self, body, who, _login):
        if not self.people.is_listed(who):
            raise Fault(403, '관리자만 고칠 수 있음')
        units = tidy_units(self._json(body['text'], list))
        left = {u['id'] for u in units}
        with self.changing() as v:
            gone = {u['id']: u['name'] for u in v['units'] if u['id'] not in left}
            # 기간이 지나 내용을 모두 지운 과제는 줄만 남아 있다. 아무도 볼 수 없는 것 때문에 조직을 못 지우는 일이 없게 뺀다
            here = {p for p, s in v['scopes'].items() if s['at'] in gone}
            for p in here - self._alive(here):
                v['scopes'].pop(p)
            used = {s['unit'] for seats in v['seats'].values() for s in seats} | {a['unit'] for a in v['asks'].values()}
            used |= {s['at'] for s in v['scopes'].values()} | set(v['posts'].values())
            v['codes'] = {k: c for k, c in (v.get('codes') or {}).items() if c['unit'] in left}
            kept = [name for u, name in gone.items() if u in used]
            if kept:
                raise Fault(409, '사람이나 과제가 남아 있는 조직은 지울 수 없음: ' + ', '.join(kept[:5]))
            v['units'] = units
        self.write_down('units', by=self.call_name(v, who))
        return {'ok': True}

    def _alive(self, projects):
        """이 과제들 가운데 내용이 남아 있는 것. 읽을 수 없는 줄이 있으면 남은 것으로 본다"""
        store, out = self.people.store, set()
        for name in [x['name'] for x in store.all() if x['size']] if projects else []:
            project = FILE.fullmatch(name).group(3)
            if project not in projects or project in out:
                continue
            for raw in (read_bytes(store.file_of(name)) or b'').decode('utf-8', 'replace').split('\n'):
                try:
                    e = json.loads(raw) if raw.strip() else {}
                    lives = bool(e.get('set')) and str(e.get('op')).endswith(('.add', '.set'))
                except (ValueError, AttributeError):
                    lives = True
                if lives:
                    out.add(project)
                    break
        return out

    # ── 보이는 곳 ──
    def _may_move(self, v, who, at, owner):
        if self.people.is_listed(who) or owner in self.people.ids_of(who):
            return True
        return any(u in self.tree(v).above(at) for u in self.leads(v, who))

    def _scopes(self, body, who, _login):
        """볼 수 있는 과제와 글이 어디까지 보이는지. name은 앞쪽의 마지막 이름"""
        v = self._on()
        open_, mine = self.open_to(v, who), set(self.people.ids_of(who))
        rows = [(p, s['at'], s['by']) for p, s in v['scopes'].items()] + [(k, at, k.split('/')[1]) for k, at in v['posts'].items()]
        rows = sorted(r for r in rows if r[0] > body['name'] and (open_ is None or r[1] in open_ or r[2] in mine))
        out = {'items': [[key, at, self._may_move(v, who, at, by)] for key, at, by in rows[:MOST['page']]]}
        if len(rows) > MOST['page']:
            out['next'] = rows[MOST['page'] - 1][0]
        return out

    def _scope(self, body, who, _login):
        key, unit = body['id'], body['text']
        with self.changing() as v:
            open_, post = self.open_to(v, who), bool(POST.fullmatch(key))
            found = v['scopes'].get(key) or {}
            at, owner = (v['posts'].get(key), key.split('/')[1]) if post else (found.get('at'), found.get('by') or body['name'])
            if at is None and ID.fullmatch(key.split('/')[-1]) and owner in self.people.ids_of(who) and (open_ is None or unit in open_):
                at = unit  # 곧 만들 것의 자리를 먼저 정해 둔다. 적은 뒤에 바꾸면 그사이 다른 곳에 보인다
                v['scopes'].update({} if post else {key: {'at': unit, 'by': owner}})
            if at is None or not (open_ is None or at in open_ or owner in self.people.ids_of(who)):
                raise Fault(404, '그 과제가 없음')
            if not self._may_move(v, who, at, owner):
                raise Fault(403, '만든 사람이나 그 위의 조직장만 바꿀 수 있음')
            if unit not in self.tree(v).up or not (open_ is None or unit in open_):
                raise Fault(403, '내 조직과 이어진 곳만 고를 수 있음')
            if post:
                v['posts'][key] = unit
            else:
                v['scopes'][key]['at'] = unit
        return {'ok': True}

    def _roster(self, _body, _who, _login):
        """사람 번호마다 어느 조직인지. 동료 목록에서 파트를 보여 주는 데 쓴다"""
        v, ids = self._on(), {}
        for person, w in self.people.pairs():
            if w != SEALED:
                ids.setdefault(w, []).append(person)
        return {'items': [[person, s['unit'], s['role']] for w, seats in v['seats'].items() for s in seats for person in ids.get(w, [])]}
