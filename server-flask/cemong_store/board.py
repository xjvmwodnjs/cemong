"""팀 게시판: 이슈와 팀 지식을 팀 폴더 대신 서버에 둔다(POST /board). 약속은 specs/ledger-storage.json의 board.

디스크의 모양은 팀 공유 폴더와 같다: issues/<사람>/<번호>.json, knowledge/<사람>/<번호>.json, team.json, releases/.
뒤의 둘은 서버 담당이 둔다(releases는 release.cmd가 만든다).
"""
import base64
import bisect
import json
import os
import re

from .disk import Fault, digest, each, folder_of, known, names_in, read_bytes, read_text, remove, retry, stamp, swap, to_bytes
from .listing import Listing

SHELVES = ('issues', 'knowledge')
NAME = re.compile(r'([A-Za-z0-9_-]{1,64})/([A-Za-z0-9_-]{1,64})')
ITEM_MAX = 256 * 1024
MOST = 5000  # 한 사람이 한 선반에 올려 두는 수
PER_PAGE = 5000  # 이름과 지문만 주므로 한 번에 많이 준다
ASK = 500  # 한 번에 달라고 할 수 있는 글의 수
PAGE = 900000
PART = 700000  # 새 판의 파일을 한 번에 주는 바이트. base64로 늘어나도 응답이 2MB를 넘지 않는다
RESCAN = 5 * 60  # 서버 담당이 폴더에서 직접 지우거나 되돌린 것도 이 안에는 보인다


def shelf_of(v):
    if v not in SHELVES:
        raise Fault(400, '선반 이름이 올바르지 않음')
    return v


def name_of(v):
    m = NAME.fullmatch(v) if isinstance(v, str) else None
    if not m:
        raise Fault(400, '글 이름이 올바르지 않음')
    return m.group(1), m.group(2)


class Board:
    def __init__(self, data_dir, locks, org):
        self.dir, self.org = data_dir, org
        self.views = {}  # 조직별로 나눠 볼 때, 사람마다 골라 둔 목록
        self.seen = {}  # 선반 → 이름 → (바뀌었는지 보는 값, 지문). 바뀌지 않은 글은 다시 읽지 않는다
        self.shelves = {s: Listing(locks, s, lambda s=s: self._scan(s), RESCAN) for s in SHELVES}
        self.routes = {'list': self._list, 'read': self._read, 'put': self._put, 'drop': self._drop, 'about': self._about, 'part': self._part}

    def run(self, body, who):
        run = self.routes.get(body.get('do')) if isinstance(body.get('do'), str) else None
        if not run:
            raise Fault(400, 'do가 올바르지 않음')
        return run(body, who)

    def _file(self, shelf, at):
        return os.path.join(self.dir, shelf, folder_of(at[0]), folder_of(at[1]) + '.json')

    def _scan(self, shelf):
        old = self.seen.get(shelf, {})
        base = os.path.join(self.dir, shelf)
        people = [d for d in names_in(base) if known(d)]
        found = [x for part in each(people, lambda d: [('%s/%s' % (known(d), known(f[:-5])), os.path.join(base, d, f))
                                                       for f in names_in(os.path.join(base, d)) if f.endswith('.json') and known(f[:-5])]) for x in part]

        def look(x):
            name, file = x
            s = stamp(file)
            if not s or s[1] > ITEM_MAX:
                return None
            before = old.get(name)
            return name, (before if before and before[0] == s[0] else (s[0], digest(read_bytes(file) or b'', 16)))
        files = self.seen[shelf] = dict(x for x in each(found, look) if x)
        items = [[name, files[name][1]] for name in sorted(files)]
        return {'items': items, 'names': [x[0] for x in items], 'mark': digest('\n'.join(' '.join(x) for x in items).encode())}

    def _view(self, shelf, who):
        s, see = self.shelves[shelf].get(), self.org.post_sight(who.mark)
        if not see:
            return s
        names = [n for n in s['names'] if see(shelf, n)]
        key = digest('\n'.join([s['mark']] + names).encode())
        have = self.views.get((shelf, who.mark))
        if not have or have[0] != key:
            ok = set(names)
            items = [x for x in s['items'] if x[0] in ok]
            have = key, {'items': items, 'names': names, 'mark': digest('\n'.join(' '.join(x) for x in items).encode())}
            if len(self.views) > 500:
                self.views.clear()
            self.views[(shelf, who.mark)] = have
        return have[1]

    def _list(self, body, who):
        """text에 전에 받은 mark를 적어 보내면, 그대로일 때 목록 대신 same만 준다"""
        s = self._view(shelf_of(body.get('shelf')), who)
        after, text = body.get('name') or '', body.get('text') or ''
        if not after and text and text == s['mark']:
            return {'mark': s['mark'], 'same': True}
        start = bisect.bisect_right(s['names'], str(after)) if after else 0
        out = {'mark': s['mark'], 'items': s['items'][start:start + PER_PAGE]}
        if start + PER_PAGE < len(s['items']):
            out['next'] = out['items'][-1][0]
        return out

    def _read(self, body, who):
        """text는 이름 목록(JSON). 앞에서부터 한 번에 담길 만큼만 주므로 나머지는 다시 묻는다. 없는 글은 빈 글로 준다"""
        shelf = shelf_of(body.get('shelf'))
        try:
            names = json.loads(body.get('text'))
        except (ValueError, TypeError):
            names = None
        if not isinstance(names, list) or not 0 < len(names) <= ASK:
            raise Fault(400, '이름 목록이 올바르지 않음')
        files, see = [(n, self._file(shelf, name_of(n))) for n in names], self.org.post_sight(who.mark)
        items, size = [], 0
        for at in range(0, len(files), 16):
            for name, text in each(files[at:at + 16], lambda x: (x[0], read_text(x[1]) if not see or see(shelf, x[0]) else '')):
                size += len(text.encode('utf-8'))
                if items and size > PAGE:
                    return {'items': items}
                items.append({'name': name, 'text': text})
        return {'items': items}

    def _put(self, body, who):
        at = name_of(body.get('name'))
        file = self._file(shelf_of(body.get('shelf')), at)
        text = body.get('text')
        if not isinstance(text, str) or not text:
            raise Fault(400, '글이 올바르지 않음')
        data = to_bytes(text)
        if len(data) > ITEM_MAX:
            raise Fault(413, '너무 큼')

        def run():
            there = names_in(os.path.dirname(file))
            if len(there) >= MOST and os.path.basename(file) not in there:
                raise Fault(409, '올려 둔 글이 너무 많음')
            os.makedirs(os.path.dirname(file), exist_ok=True)
            self.org.posted(who.mark, body['shelf'], body['name'])  # 적기 전에. 먼저 적으면 잠깐 아무 데도 속하지 않는다
            try:
                swap(file, data)
            finally:
                self.shelves[body['shelf']].changed()
            return {'ok': True}
        return who.writing(at[0], run)

    def _drop(self, body, who):
        at = name_of(body.get('name'))
        file = self._file(shelf_of(body.get('shelf')), at)

        def run():
            try:
                remove(file)
                self.org.unposted(body['shelf'], body['name'])
            finally:
                self.shelves[body['shelf']].changed()
            return {'ok': True}
        return who.writing(at[0], run)

    def _about(self, _body, _who):
        """서버 담당이 손으로 둔 팀 이름·분류표와 새 버전 소식"""
        def text(*at):
            data = read_bytes(os.path.join(self.dir, *at)) or b''
            return data.decode('utf-8-sig', 'replace') if len(data) <= ITEM_MAX else ''
        return {'team': text('team.json'), 'release': text('releases', 'latest.json')}

    def _part(self, body, _who):
        """새 판의 파일을 text 바이트부터 한 조각. name은 지문이다. 없는 파일은 size 0으로 답한다. 누가 받았는지는 적지 않는다"""
        name, text = body.get('name'), body.get('text')
        if not isinstance(name, str) or not re.fullmatch(r'[0-9a-f]{64}', name):
            raise Fault(400, '파일 이름이 올바르지 않음')
        if not isinstance(text, str) or not re.fullmatch(r'[0-9]{1,12}', text):
            raise Fault(400, '숫자가 올바르지 않음')
        try:
            f = retry(lambda: open(os.path.join(self.dir, 'releases', 'files', name + '.gz'), 'rb'))
        except (FileNotFoundError, NotADirectoryError):
            return {'size': 0, 'data': ''}
        with f:
            size = os.fstat(f.fileno()).st_size
            f.seek(min(int(text), size))
            return {'size': size, 'data': base64.b64encode(f.read(PART)).decode('ascii')}
