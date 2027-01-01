"""조직장과 관리자가 하는 일: 부르기(코드), 자리 옮기기, 관리자 정하기, 자리 넘기기, 살펴보기, 들어올 때 쓰는 키. 약속은 docs/ORG.md

규칙(누가 무엇을 보고 누구의 자리를 정하나)은 org.py에 있고, 여기서는 그 규칙을 지나온 일만 한다.
"""
import threading
import time

from .admins import day, make_code, read_code
from .disk import ID, Fault

CODE_MOST = 200  # 한 번에 살아 있는 부르기 코드
MANY, DAYS = (30, 200), (7, 30)  # (안 적으면, 가장 많이)
TRIES, TRY_SEC = 10, 600  # 코드를 마구 넣어 보지 못하게. 워커마다 따로 센다
NEWS_DAYS = 7  # 코드로 들어온 사람을 조직장에게 알리는 동안


def whole(v, given):
    base, most = given
    if v is None:
        return base
    if not isinstance(v, int) or isinstance(v, bool) or not 1 <= v <= most:
        raise Fault(400, '숫자가 올바르지 않음')
    return v


class Leading:
    """Org에 얹는 부분. self.admins, self.people, self.changing() 따위는 Org의 것이다"""

    def _leading(self):
        self.tries, self.try_lock = {}, threading.Lock()
        return {'join': self._join, 'codes': self._codes, 'code': self._code, 'uncode': self._uncode, 'place': self._place,
                'admins': self._admins, 'admin': self._admin, 'unadmin': self._unadmin, 'handover': self._handover,
                'state': self._state, 'done': self._done, 'log': self._log, 'keys': self._keys, 'key': self._key, 'unkey': self._unkey}

    def _boss(self, who):
        if not self.admins.has(who):
            raise Fault(403, '관리자만 할 수 있음')

    def _slow(self, who):
        """틀린 코드를 거듭 넣으면 쉬게 한다"""
        now = time.monotonic()
        with self.try_lock:
            if len(self.tries) > 5000:
                self.tries.clear()
            self.tries[who] = [t for t in self.tries.get(who, []) if now - t < TRY_SEC]
            if len(self.tries[who]) >= TRIES:
                raise Fault(429, '틀린 코드를 너무 많이 넣었음. 10분 뒤에 다시')

    def _miss(self, who):
        with self.try_lock:
            self.tries.setdefault(who, []).append(time.monotonic())
        raise Fault(404, '그런 코드가 없거나 기한이 지났음')

    # ── 부르기: 조직장이 먼저 확인해 두는 것이라, 코드를 넣은 사람은 기다리지 않고 들어온다 ──
    def _live(self, v, code):
        """아직 쓸 수 있는 코드인지. 만든 사람이 그 자리에서 내려왔으면 함께 죽는다"""
        return bool(code) and code['until'] >= day() and code['left'] > 0 and code['unit'] in self.tree(v).up and self.rules(v, code['who'], code['unit'], 'member')

    def _join(self, body, who, _login):
        """text는 {code, alias, also, look}. look이면 어디로 들어가는 코드인지만 본다"""
        t = self._json(body['text'])
        code, alias = read_code(t.get('code')), self.line(t.get('alias'), 40)
        self._slow(who)
        if not code:
            self._miss(who)
        if self.admins.holds_code(code):
            if t.get('look') is True:
                return {'admin': True}
            self.admins.use_code(code, who, alias)
            self.people.crown(add=self.people.ids_of(who))
            self.write_down('admin.code', who=alias)
            return {'ok': True, 'admin': True}
        v, key = self.data(), self.people.mark('code:' + code)
        if v is None or not self._live(v, (v.get('codes') or {}).get(key)):
            self._miss(who)
        unit = v['codes'][key]['unit']
        here = [s for s in v['seats'].get(who) or [] if s['unit'] == unit]
        if t.get('look') is True:
            return {'unit': unit, 'here': bool(here), 'seated': bool(v['seats'].get(who))}
        if here:  # 이미 그곳에 있으면 코드의 몫을 쓰지 않는다
            return {'ok': True, 'unit': unit}
        with self.changing() as v:
            c = (v.get('codes') or {}).get(key)
            if not self._live(v, c):  # 기다리는 사이에 마지막 몫이 나갔거나 지워졌다
                raise Fault(404, '그런 코드가 없거나 기한이 지났음')
            c['left'] -= 1
            if not c['left']:
                v['codes'].pop(key)
            self.seat(v, who, unit, 'member', alias, t.get('also') is True)['via'] = 'code'
            for k in [k for k, a in v['asks'].items() if a['who'] == who and a['unit'] == unit and a['role'] == 'member']:
                v['asks'].pop(k)
            name = self.label(v, unit)
        self.write_down('join', by=c.get('by', ''), who=alias, unit=name, role='member')
        return {'ok': True, 'unit': unit}

    def _codes(self, _body, who, _login):
        v = self._on()
        return {'items': [{'id': k[:16], 'unit': c['unit'], 'left': c['left'], 'until': c['until'], 'by': c.get('by', ''), 'me': c['who'] == who}
                          for k, c in (v.get('codes') or {}).items() if self._live(v, c) and self.rules(v, who, c['unit'], 'member')]}

    def _code(self, body, who, _login):
        t = self._json(body['text'])
        unit, many, days, code = t.get('unit'), whole(t.get('many'), MANY), whole(t.get('days'), DAYS), make_code()
        with self.changing() as v:
            self.fits(v, unit if isinstance(unit, str) else '', 'member')
            if not self.rules(v, who, unit, 'member'):
                raise Fault(403, '그 조직의 조직장이나 관리자만 부를 수 있음')
            codes = {k: c for k, c in (v.get('codes') or {}).items() if self._live(v, c)}
            if len(codes) >= CODE_MOST:
                raise Fault(429, '살아 있는 코드가 너무 많음. 안 쓰는 것을 지워야 함')
            key = self.people.mark('code:' + read_code(code))
            codes[key] = {'unit': unit, 'left': many, 'until': day(-days), 'who': who, 'by': self.call_name(v, who)}
            v['codes'] = codes
            by, name = self.call_name(v, who), self.label(v, unit)
        self.write_down('code', by=by, unit=name)
        return {'ok': True, 'id': key[:16], 'code': code, 'until': day(-days), 'left': many}

    def _uncode(self, body, who, _login):
        with self.changing() as v:
            codes = v.get('codes') or {}
            hit = [k for k, c in codes.items() if k[:16] == body['id'] and self.rules(v, who, c['unit'], 'member')]
            if len(hit) != 1:
                raise Fault(404, '그 코드가 없음')
            codes.pop(hit[0])
        return {'ok': True}

    # ── 자리 정하기 ──
    def owner_of_seat(self, v, key):
        return next(((w, s) for w, seats in v['seats'].items() for s in seats if s['id'] == key), (None, None))

    def _place(self, body, who, _login):
        """이미 있는 사람의 자리를 옮기거나 바꾼다. 옛 자리와 새 자리를 모두 정할 수 있는 사람만"""
        t = self._json(body['text'])
        unit, role = t.get('unit'), t.get('role')
        with self.changing() as v:
            w, s = self.owner_of_seat(v, body['id'])
            if not w or not self.rules(v, who, s['unit'], s['role']):
                raise Fault(404, '그 자리가 없음')
            self.fits(v, unit if isinstance(unit, str) else '', role if isinstance(role, str) else '')
            if not self.rules(v, who, unit, role):
                raise Fault(403, '조직장과 스태프의 자리는 관리자만 정함')
            s.update(unit=unit, role=role, at=day())
            s.pop('via', None)
            v['seats'][w] = [x for x in v['seats'][w] if x is s or x['unit'] != unit]
            self.adopt(v, w, unit)
            row = {'by': self.call_name(v, who), 'who': s.get('alias', ''), 'unit': self.label(v, unit), 'role': role}
        self.write_down('place', **row)
        return {'ok': True}

    # ── 관리자 ──
    def _admins(self, _body, who, _login):
        self._boss(who)
        return {'items': self.admins.rows(who)}

    def _target(self, v, key):
        """자리 번호나 사람 번호로 그 사람을 찾는다. (섞은 로그인, 별명)"""
        w, s = self.owner_of_seat(v, key) if v else (None, None)
        if w:
            return w, s.get('alias', '')
        w = self.people.owner_of(key) if ID.fullmatch(key) else None
        if not w or w == 'sealed':
            raise Fault(404, '그 사람을 찾지 못함. CE몽을 켜서 이 서버에 한 번 이어진 사람만 됨')
        return w, ''

    def _admin(self, body, who, _login):
        """id는 자리 번호나 사람 번호, name은 별명"""
        self._boss(who)
        v = self.data()
        w, alias = self._target(v, body['id'])
        alias = alias or self.line(body['name'], 40)
        by = self.call_name(v, who)
        self.admins.grant(w, alias, by)
        self.people.crown(add=self.people.ids_of(w))
        self.write_down('admin', by=by, who=alias)
        return {'ok': True}

    def _unadmin(self, body, who, _login):
        self._boss(who)
        w = self.admins.find(body['id'])
        if not w:
            raise Fault(404, '그 관리자가 없음')
        by, name = self.call_name(self.data(), who), self.admins.name_of(w)
        self.admins.drop(w)
        self.people.crown(drop=self.people.ids_of(w))
        self.write_down('unadmin', by=by, who=name)
        return {'ok': True}

    def _handover(self, body, who, _login):
        """내 조직장 자리와 관리자를 한 사람에게 한꺼번에 넘긴다. id는 이어받을 사람의 자리 번호, text는 {leave}. leave면 나는 내려온다"""
        self._boss(who)
        leave = self._json(body['text']).get('leave') is True
        with self.changing() as v:
            to, s = self.owner_of_seat(v, body['id'])
            if not to or to == who:
                raise Fault(404, '이어받을 사람의 자리를 찾지 못함')
            alias, by = s.get('alias', ''), self.call_name(v, who)
            # 관리자부터 정한다. 여기서 막히면 아무것도 바뀌지 않는다
            self.admins.grant(to, alias, by)
            heads = [x for x in v['seats'].get(who) or [] if x['role'] != 'member']
            for x in heads:
                self.seat(v, to, x['unit'], x['role'], alias, True)
            if leave:
                v['seats'][who] = [x for x in v['seats'].get(who) or [] if x['role'] == 'member']
                if not v['seats'][who]:
                    v['seats'].pop(who)
            names = ', '.join(self.label(v, x['unit']) for x in heads)
        self.people.crown(add=self.people.ids_of(to))
        if leave:
            self.admins.drop(who)
            self.people.crown(drop=self.people.ids_of(who))
        self.write_down('handover', by=by, who=alias, unit=names)
        return {'ok': True}

    # ── 살펴보기 ──
    def _state(self, _body, who, _login):
        """관리 화면의 점검표가 볼 것. 사람이 언제 켰는지, 얼마나 썼는지는 여기에도 없다"""
        self._boss(who)
        out = dict(self.look(), admins=len(self.admins.all()), done=self.admins.data()['done'])
        v = self.data()
        if v is not None:
            led = {s['unit'] for seats in v['seats'].values() for s in seats if s['role'] == 'lead'}
            out.update(empty=[u['id'] for u in v['units'] if u['id'] not in led],
                       old=sum(day(60) <= a['at'] <= day(3) for a in v['asks'].values()),
                       loose=sum(not s['at'] for s in v['scopes'].values()))
        return out

    def _done(self, body, who, _login):
        self._boss(who)
        self.admins.check_off(body['id'], body['text'] == 'yes', self.call_name(self.data(), who))
        return {'ok': True}

    def _log(self, _body, who, _login):
        self._boss(who)
        return {'items': self.admins.log()}

    def write_down(self, do, **row):
        try:
            self.admins.note(do, **row)
        except (OSError, Fault):
            pass  # 일은 이미 끝났다

    # ── 들어올 때 쓰는 키(로그인이 키 방식인 서버만) ──
    def _tokens(self, who):
        self._boss(who)
        if self.tokens is None:
            raise Fault(409, '이 서버는 키로 들어오지 않음')
        return self.tokens

    def _keys(self, _body, who, _login):
        t = self._tokens(who)
        return {'items': [dict(x, me=self.people.mark('token:' + x['id']) == who) for x in t.list()]}

    def _key(self, body, who, _login):
        """새 사람의 키를 만든다. text는 {label, unit}. unit을 적으면 자리까지 함께 준다. 키는 이 답에서만 보인다"""
        tokens, t = self._tokens(who), self._json(body['text'])
        label, unit, v = self.line(t.get('label'), 40), t.get('unit') or '', self.data()
        if not label:
            raise Fault(400, '누구의 키인지 이름표를 적어야 함')
        if unit:
            self.fits(self._on(), unit if isinstance(unit, str) else '', 'member')
        key, token = tokens.add(label)
        name = ''
        if unit:
            with self.changing() as v:
                self.seat(v, self.people.mark('token:' + key), unit, 'member', label)
                name = self.label(v, unit)
        self.write_down('key', by=self.call_name(v, who), who=label, unit=name)
        return {'ok': True, 'id': key, 'token': token}

    def _unkey(self, body, who, _login):
        tokens, mark = self._tokens(who), self.people.mark('token:' + body['id'])
        if mark == who:
            raise Fault(409, '지금 쓰는 내 키는 없앨 수 없음')
        row = next((x for x in tokens.list() if x['id'] == body['id']), None)
        if not row or not tokens.drop(body['id']):
            raise Fault(404, '그 키가 없음')
        if self.admins.has(mark):  # 들어올 수 없는 사람이 관리자나 조직장으로 남지 않게 한다
            self.admins.drop(mark)
            self.people.crown(drop=self.people.ids_of(mark))
        if mark in (self.data() or {}).get('seats', {}):
            with self.changing() as v:
                v['seats'].pop(mark, None)
        self.write_down('unkey', by=self.call_name(self.data(), who), who=row['label'])
        return {'ok': True}

