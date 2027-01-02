"""누가 어느 파일에 쓸 수 있는지. 로그인 이름은 그대로 두지 않고 이 저장 폴더만의 열쇠로 섞은 값으로 둔다.

사람 번호(앱이 무작위로 만든 값)는 처음 쓴 로그인과 짝지어진다. 그 뒤로는 그 로그인과 관리자만 쓸 수 있다.
워커가 여럿이라 짝(people.json)은 바뀔 때마다 다시 읽는다.
"""
import base64
import datetime
import hashlib
import hmac
import json
import os
import secrets
from contextlib import contextmanager

from .admins import Admins
from .disk import ID, Fault
from .jsonfile import Watched, write_json

MAX_IDS = 10  # 한 사람이 PC를 바꾸며 갖게 되는 번호의 수
SEALED = 'sealed'


def team_of(text):
    """앱이 적은 팀 설정. 모양이 틀렸으면 ValueError"""
    v = json.loads(text or '{}')
    if not isinstance(v, dict) or any(v.get(k) is not None and not isinstance(v[k], list) for k in ('managers', 'former')):
        raise ValueError('팀 설정의 모양이 올바르지 않아요.')
    return v


class Tokens:
    """들어올 때 쓰는 키. 섞은 값만 두어 파일이 새어도 쓸 수 없다. 서버를 켜 둔 채로 만들고 없앤다"""

    def __init__(self, data_dir, locks):
        self.locks = locks
        self.file = Watched(os.path.join(data_dir, 'tokens.json'))

    def _all(self):
        return self.file.get() or []

    def find(self, token):
        h = hashlib.sha256(token.encode('utf-8', 'replace')).hexdigest()
        for t in self._all():
            if hmac.compare_digest(str(t.get('hash')), h):
                return t['id']
        return None

    def add(self, label):
        token = 'cml_' + base64.urlsafe_b64encode(secrets.token_bytes(24)).decode().rstrip('=')
        made = {'id': secrets.token_hex(4), 'label': str(label)[:40], 'hash': hashlib.sha256(token.encode()).hexdigest(),
                'at': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d')}
        with self.locks.hold('tokens'):
            write_json(self.file.file, self._all() + [made])
        return made['id'], token

    def drop(self, key):
        with self.locks.hold('tokens'):
            old = self._all()
            left = [t for t in old if t['id'] != key]
            if len(left) == len(old):
                return False
            write_json(self.file.file, left)
            return True

    def list(self):
        return [{k: t.get(k, '') for k in ('id', 'label', 'at')} for t in self._all()]


class People:
    def __init__(self, data_dir, managers, store, locks):
        self.store, self.locks = store, locks
        self.file = Watched(os.path.join(data_dir, 'people.json'))
        self.admins = Admins(data_dir, managers, self.mark, locks)

    def init(self):
        with self.locks.hold('people'):
            if self.file.get() is None:
                write_json(self.file.file, {'schema': 1, 'key': secrets.token_hex(32), 'ids': {}})

    def _data(self):
        v = self.file.get()
        if not isinstance(v, dict) or not isinstance(v.get('ids'), dict) or not v.get('key'):
            raise Fault(503, 'people.json이 없거나 깨져 있음. 서버 담당이 백업에서 되돌려야 함')  # 새로 만들면 모두의 짝이 풀린다
        return v

    def mark(self, login):
        return hmac.new(self._data()['key'].encode(), str(login).strip().lower().encode('utf-8', 'replace'), hashlib.sha256).hexdigest()[:32]

    def secret(self, purpose):
        """이 저장 폴더의 열쇠에서 쓰임새마다 따로 만든 열쇠"""
        return hmac.new(self._data()['key'].encode(), purpose.encode(), hashlib.sha256).digest()

    def owner_of(self, person):
        return self._data()['ids'].get(person)

    def pairs(self):
        return self._data()['ids'].items()

    def ids_of(self, who):
        return [i for i, w in self._data()['ids'].items() if w == who]

    def is_listed(self, who):
        return self.admins.has(who)

    def _team(self):
        """앱이 적은 팀 설정의 관리자 번호. 예전 관리자의 번호로 한 일도 앱이 인정하므로 함께 지킨다"""
        try:
            info = team_of(self.store.read_info())
        except ValueError:  # 못 읽은 것을 "관리자 없음"으로 보면 아무나 관리자가 된다
            raise Fault(503, '팀 설정 파일이 깨져 있음. 서버 담당이 백업에서 되돌려야 함')
        bosses = [str(x) for x in info.get('managers') or []]
        return bosses, bosses + [str(x) for x in info.get('former') or []]

    def _is_boss(self, who, bosses):
        return self.is_listed(who) or any(i in bosses for i in self.ids_of(who))

    @contextmanager
    def _changing(self):
        """짝을 고친다. 잠근 채로 새로 읽어, 다른 워커가 방금 지은 짝을 덮지 않는다"""
        with self.locks.hold('people'):
            v = self._data()
            data = dict(v, ids=dict(v['ids']))
            yield data['ids']
            write_json(self.file.file, data)

    def may_write(self, who, person, own=False):
        """이 사람이 이 번호의 파일에 써도 되는지. 처음 쓰는 번호면 짝짓고 True를 준다. 쓰기가 실패하면 부른 쪽이 undo로 푼다.

        own: 본인만 하는 일(우편함, 게시판). 관리자도 남의 번호로는 못 하고, 자기 번호면 관리자도 짝짓는다.
        """
        if self.owner_of(person) == who or (self.is_listed(who) and not own):
            return False  # 서버 설정에 적힌 관리자는 남의 파일을 되살리는 일을 하므로 짝짓지 않는다
        bosses, kept = self._team()
        old = self.store.holds(person)
        with self.locks.hold('people'):  # 확인과 짝짓기 사이에 다른 요청이 끼어들지 못하게 한다
            v = self._data()
            ids = v['ids']
            owner = ids.get(person)
            if owner == who:
                return False
            boss = self._is_boss(who, bosses)
            if boss and not own:
                return False
            if owner:
                raise Fault(403, '다른 사람의 파일')
            if not boss and person in kept:
                raise Fault(403, '팀 보관함 관리자의 번호. 서버 담당이 pair 명령으로 짝지어 줘야 함')
            mine = [i for i, w in ids.items() if w == who]
            # 옮겨 온 기록의 번호는 한 로그인이 하나만 이어받는다. 이미 자기 번호가 있는 사람이 남의 옛 기록을 차지하지 못하게
            if not boss and old and mine:
                raise Fault(403, '기록이 있는 번호를 하나 더 이어받을 수 없음. 서버 담당이 pair 명령으로 짝지어 줘야 함')
            if len(mine) >= MAX_IDS:
                raise Fault(403, '한 사람이 쓸 수 있는 번호가 다 참. 서버 담당이 pair 명령으로 정리해 줘야 함')
            write_json(self.file.file, dict(v, ids=dict(ids, **{person: who})))
        return True

    def undo(self, person, who):
        """방금 지은 짝을 푼다. 그사이에 서버 담당이 pair로 다른 사람에게 준 번호면 그대로 둔다"""
        with self._changing() as ids:
            if ids.get(person) == who:
                del ids[person]

    def release(self, person):
        """저장소 시험(ledger.cmd check)이 쓰고 비운 번호만 푼다. 사람의 번호는 기록이 비어도 그대로 둔다"""
        who = person.startswith('check-') and self.owner_of(person)
        if who and not self.store.holds(person):
            self.undo(person, who)

    def may_manage(self, who, text):
        try:
            following = team_of(text).get('managers') or []
        except ValueError:
            raise Fault(400, '팀 설정의 모양이 올바르지 않음')
        if self.is_listed(who):
            return
        bosses, _ = self._team()
        if bosses and not following:
            raise Fault(400, '관리자를 모두 없앨 수 없음')
        if not self._is_boss(who, bosses) if bosses else self.admins.all():
            raise Fault(403, '팀 보관함 관리자만 바꿀 수 있음')
        if bosses or self.ids_of(who):
            return
        # 기록을 남기기 전에 팀 설정부터 저장한 첫 관리자. 그 자리에서 짝지어 다른 사람이 관리자 번호를 차지하지 못하게 한다
        if len(following) == 1 and isinstance(following[0], str) and ID.fullmatch(following[0]) and not self.owner_of(following[0]):
            with self._changing() as ids:
                ids.setdefault(following[0], who)

    def crown(self, add=(), drop=()):
        """관리자가 바뀌면 앱의 팀 설정(info.json)에 적힌 관리자 번호도 함께 맞춘다. 관리자의 명단은 하나로 보인다.

        물러난 사람의 번호는 former에 남긴다. 그 사람이 예전에 지우고 가린 것이 되살아나지 않게 앱이 기억한다.
        """
        with self.locks.hold('manage'):
            try:
                v = team_of(self.store.read_info())
            except ValueError:
                return  # 깨진 팀 설정은 관리자가 앱에서 다시 저장해 고친다
            have = [str(x) for x in v.get('managers') or []]
            left = [i for i in have if i not in drop] + [i for i in add if i not in have]
            if left == have:
                return
            former = [str(x) for x in v.get('former') or []] + [i for i in have if i in drop]
            former = [i for i in dict.fromkeys(former) if i not in left]
            v.update(schema=v.get('schema') or 1, managers=left[:50], former=former[:50])
            self.store.write_info(json.dumps(v, ensure_ascii=False))

    # ── 서버 담당이 쓰는 것 ──
    def pair(self, person, login=''):
        if not ID.fullmatch(person):
            raise ValueError('사람 번호가 올바르지 않아요.')
        who = self.mark(login) if login else ''
        with self.locks.hold('id', person), self._changing() as ids:
            if who:
                ids[person] = who
            else:
                ids.pop(person, None)

    def seal(self):
        """옮겨 담은 뒤 끝내 아무도 짝짓지 않은 번호(떠난 사람)를 잠근다"""
        found = self.store.owners()
        with self._changing() as ids:
            left = [i for i in found if i not in ids]
            ids.update({i: SEALED for i in left})
        return len(left)

    def count(self):
        all_ = list(self._data()['ids'].values())
        sealed = all_.count(SEALED)
        return {'paired': len(all_) - sealed, 'sealed': sealed}
