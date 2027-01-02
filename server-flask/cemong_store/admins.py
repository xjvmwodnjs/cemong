"""관리자의 명단과 바뀐 일의 기록. 약속은 docs/ORG.md 6절

관리자는 두 길로 정해진다. 서버 설정(config.json의 managers)에 적힌 사람과, 관리자가 앱에서 정한 사람이다. 앱에서 내려놓게 한 사람은
설정에 이름이 남아 있어도 관리자가 아니다. 그래서 담당자가 팀을 떠나도 서버의 파일을 고치지 않고 이어받을 수 있다.
"""
import datetime
import os
import re
import secrets

from .disk import Fault
from .jsonfile import Watched, write_json

LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'  # 0과 O, 1과 I와 L은 헷갈려서 뺀다
CODE = re.compile(r'CE([%s]{5})([%s]{5})' % (LETTERS, LETTERS))
CODE_DAYS = 3  # 관리자가 되는 코드가 살아 있는 날
LOG = 300
LOG_DAYS = 365  # 누가 누구를 허용했는지의 기록. 사람 이름이 있어 한 해만 남긴다
DONE = ('kit', 'paper', 'server', 'key')  # 사람이 눈으로 보고 "확인했어"라고 적는 것


def now():
    return datetime.datetime.now(datetime.timezone.utc)


def day(back=0):
    return (now() - datetime.timedelta(days=back)).strftime('%Y-%m-%d')


def make_code():
    s = ''.join(secrets.choice(LETTERS) for _ in range(10))
    return 'CE-%s-%s' % (s[:5], s[5:])


def read_code(text):
    """사람이 옮겨 적은 코드를 한 모양으로. 코드가 아니면 빈 글"""
    s = re.sub(r'[\s-]+', '', text if isinstance(text, str) else '').upper()
    return s if CODE.fullmatch(s) else ''


class Admins:
    def __init__(self, data_dir, listed, mark, locks):
        self.listed, self.mark, self.locks = listed, mark, locks
        self.file = Watched(os.path.join(data_dir, 'admins.json'))

    def data(self):
        v = self.file.get() or {}
        shape = (('add', dict), ('off', list), ('names', dict), ('codes', dict), ('log', list), ('done', dict))
        if not isinstance(v, dict) or any(not isinstance(v.get(k, t()), t) for k, t in shape):
            raise Fault(503, 'admins.json이 깨져 있음. 서버 담당이 백업에서 되돌려야 함')
        return {k: v.get(k, t()) for k, t in shape}

    def _change(self, edit):
        """잠근 채로 새로 읽어 고친다. 같은 잠금을 겹쳐 잡지 않는다"""
        with self.locks.hold('admins'):
            v = self.data()
            v = {k: (dict(x) if isinstance(x, dict) else list(x)) for k, x in v.items()}
            out = edit(v)
            write_json(self.file.file, dict(v, schema=1))
            return out

    def _all(self, v):
        """섞은 로그인 → 어디에서 정했는지. 설정에 적힌 사람이 먼저"""
        out = {m: 'config' for m in map(self.mark, self.listed) if m not in v['off']}
        for m in v['add']:
            out.setdefault(m, 'app')
        return out

    def all(self):
        return self._all(self.data())

    def has(self, who):
        return who in self.all()

    def rows(self, me=''):
        v = self.data()
        return [{'id': m[:16], 'alias': v['names'].get(m, ''), 'at': (v['add'].get(m) or {}).get('at', ''), 'from': src, 'me': m == me} for m, src in self._all(v).items()]

    def names(self):
        """누구에게 물어볼지 모두에게 보여 주는 별명"""
        v = self.data()
        return [v['names'][m] for m in self._all(v) if v['names'].get(m)]

    def name_of(self, who):
        return self.data()['names'].get(who, '')

    def call(self, who, alias):
        """관리자의 별명을 적어 둔다. 로그인 이름은 적지 않는다"""
        if alias and self.has(who) and self.data()['names'].get(who) != alias:
            self._change(lambda v: v['names'].update({who: alias}))

    def grant(self, who, alias='', by=''):
        def edit(v):
            v['off'] = [m for m in v['off'] if m != who]
            if who not in self._all(v):
                v['add'][who] = {'at': day(), 'by': by}
            if alias:
                v['names'][who] = alias
        if not self.has(who):
            self._change(edit)

    def drop(self, who):
        def edit(v):
            left = [m for m in self._all(v) if m != who]
            if not left:
                raise Fault(409, '관리자가 한 명뿐이라 내려놓을 수 없음. 먼저 다른 사람을 관리자로 정해야 함')
            v['add'].pop(who, None)
            v['names'].pop(who, None)
            if who in map(self.mark, self.listed) and who not in v['off']:
                v['off'].append(who)
        self._change(edit)

    def find(self, key):
        """rows가 준 번호로 섞은 로그인을 찾는다"""
        hit = [m for m in self.all() if m[:16] == key]
        return hit[0] if len(hit) == 1 else None

    # ── 서버에서 만들어 주는 관리자 코드. 관리자가 아무도 없을 때도 이것으로 다시 시작한다 ──
    def make_code(self):
        code = make_code()

        def edit(v):
            v['codes'] = {k: c for k, c in v['codes'].items() if c.get('until', '') >= day()}
            v['codes'][self.mark('code:' + read_code(code))] = {'until': day(-CODE_DAYS)}
        self._change(edit)
        return code

    def holds_code(self, code):
        c = self.data()['codes'].get(self.mark('code:' + code))
        return bool(c) and c.get('until', '') >= day()

    def use_code(self, code, who, alias):
        """한 번 쓰면 없어진다. 둘이 함께 쓰면 먼저 온 한 사람만 된다"""
        key = self.mark('code:' + code)

        def edit(v):
            if not (v['codes'].pop(key, None) or {}).get('until', '') >= day():
                raise Fault(404, '그런 코드가 없거나 기한이 지났음')
            v['off'] = [m for m in v['off'] if m != who]
            if who not in self._all(v):
                v['add'][who] = {'at': day(), 'by': ''}
            if alias:
                v['names'][who] = alias
        self._change(edit)

    # ── 바뀐 일 ──
    def note(self, do, by='', who='', unit='', role=''):
        """누가 누구의 자리를 어떻게 했는지. 별명으로만 적고, 관리자에게만 보인다"""
        row = {k: x for k, x in (('at', now().strftime('%Y-%m-%dT%H:%MZ')), ('do', do), ('by', by), ('who', who), ('unit', unit), ('role', role)) if x}
        self._change(lambda v: v.update(log=([r for r in v['log'] if str(r.get('at', '')) > day(LOG_DAYS)] + [row])[-LOG:]))

    def log(self):
        return self.data()['log'][::-1]

    def check_off(self, key, yes, by):
        if key not in DONE:
            raise Fault(400, 'id가 올바르지 않음')
        self._change(lambda v: v['done'].update({key: {'at': day(), 'by': by}}) if yes else v['done'].pop(key, None))
