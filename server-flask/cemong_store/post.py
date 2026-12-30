"""동료 CE몽끼리 주고받는 봉한 쪽지를 맡아 두는 우편함(POST /mail). 약속은 specs/ledger-storage.json의 mail.

글은 앱이 받는 사람의 열쇠로 봉해서 오므로 서버는 내용을 모른다. 명함은 post/cards, 쪽지는 post/box/<받는 사람>, 꺼져 있을 때 볼 묶음은 post/shelf에 둔다.
"""
import os
import re
import time

from .disk import ID, TEMP, Fault, each, folder_of, known, names_in, read_text, remove, swap, to_bytes

UUID = r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
LETTER = re.compile(r'([A-Za-z0-9_-]{1,64})\.(' + UUID + r')\.json')
ON_DISK = re.compile(r'([a-z0-9_~-]+)\.(' + UUID + r')\.json')
MAX = {'card': 32 * 1024, 'letter': 64 * 1024, 'shelf': 1024 * 1024}
MOST = 2000  # 한 사람의 칸에 쌓아 두는 쪽지의 수. 고장 난 프로그램이 디스크를 채우지 못하게 한다
PAGE = 900000  # 명함을 한 번에 돌려주는 바이트. 따옴표가 늘어나도 응답이 2MB를 넘지 않는다
KEEP_DAYS = 30  # 앱은 2주 지난 쪽지를 스스로 거둔다. 그래도 남은 것(더 쓰지 않는 PC)은 서버가 치운다
DAY = 86400


def id_text(v):
    if not isinstance(v, str) or not ID.fullmatch(v):
        raise Fault(400, '사람 번호가 올바르지 않음')
    return v


def letter(v):
    m = LETTER.fullmatch(str(v))
    if not m:
        raise Fault(400, '쪽지 이름이 올바르지 않음')
    return m.group(1), '%s.%s.json' % (folder_of(m.group(1)), m.group(2))


def small(v, limit):
    if not isinstance(v, str):
        raise Fault(400, '글이 올바르지 않음')
    data = to_bytes(v)
    if len(data) > limit:
        raise Fault(413, '너무 큼')
    return data


def name_of(file):
    """디스크의 이름을 앱이 쓰는 이름으로. 서버가 만들지 않은 파일이면 빈 글"""
    m = ON_DISK.fullmatch(file)
    person = known(m.group(1)) if m else ''
    return '%s.%s.json' % (person, m.group(2)) if person else ''


class Post:
    def __init__(self, data_dir, locks):
        self.locks = locks
        base = os.path.join(data_dir, 'post')
        self.cards, self.box, self.shelf = (os.path.join(base, n) for n in ('cards', 'box', 'shelf'))
        self.swept = 0
        self.routes = {'cards': self._cards, 'card': self._card, 'shelf': self._shelf, 'open': self._open,
                       'put': self._put, 'names': self._names, 'read': self._read, 'drop': self._drop}

    def run(self, body, who):
        run = self.routes.get(body.get('do')) if isinstance(body.get('do'), str) else None
        if not run:
            raise Fault(400, 'do가 올바르지 않음')
        if time.time() - self.swept > DAY:
            self._sweep()
        return run(body, who)

    @staticmethod
    def _one(folder, person):
        return os.path.join(folder, folder_of(person) + '.json')

    def _box(self, person):
        return os.path.join(self.box, folder_of(person))

    def _keep(self, folder, person, data):
        """사람마다 하나인 파일. 빈 글이면 거둔다"""
        if not data:
            remove(self._one(folder, person))
            return {'ok': True}
        os.makedirs(folder, exist_ok=True)
        swap(self._one(folder, person), data)
        return {'ok': True}

    def _sweep(self):
        """하루에 한 번, 오래된 쪽지와 쓰다 만 임시 파일을 치운다"""
        self.swept = now = time.time()

        def old(file):
            try:
                return now - os.stat(file).st_mtime
            except OSError:
                return 0
        for folder in [self.cards, self.shelf] + [os.path.join(self.box, f) for f in names_in(self.box)]:
            letters = os.path.dirname(folder) == self.box
            for f in names_in(folder):
                file = os.path.join(folder, f)
                if old(file) > (DAY if TEMP.fullmatch(f) else KEEP_DAYS * DAY if letters else float('inf')):
                    try:
                        os.unlink(file)
                    except OSError:
                        pass
            if letters:
                try:
                    os.rmdir(folder)  # 빈 칸만 지워진다
                except OSError:
                    pass

    def _cards(self, body, _who):
        after = str(body.get('name') or '')
        ids = sorted(i for i in (known(f[:-5]) for f in names_in(self.cards) if f.endswith('.json')) if i and i > after)
        items, size = [], 0
        for at in range(0, len(ids), 32):
            for person, text in each(ids[at:at + 32], lambda i: (i, read_text(self._one(self.cards, i)))):
                if not text:
                    continue
                size += len(text.encode('utf-8'))
                if items and size > PAGE:
                    return {'items': items, 'next': items[-1]['id']}
                items.append({'id': person, 'text': text})
        return {'items': items}

    def _card(self, body, who):
        data = small(body.get('text'), MAX['card'])
        person = id_text(body.get('id'))
        return who.writing(person, lambda: self._keep(self.cards, person, data))

    def _shelf(self, body, who):
        data = small(body.get('text'), MAX['shelf'])
        person = id_text(body.get('id'))
        return who.writing(person, lambda: self._keep(self.shelf, person, data))

    def _open(self, body, _who):
        return {'text': read_text(self._one(self.shelf, id_text(body.get('id'))))}

    def _put(self, body, who):
        """보낸 사람 번호는 쪽지 이름에 있다. 남의 이름으로는 넣지 못한다"""
        sender, file = letter(body.get('name'))
        to = id_text(body.get('id'))
        data = small(body.get('text'), MAX['letter'])
        if not data:
            raise Fault(400, '빈 쪽지')

        def run():
            if not os.path.isfile(self._one(self.cards, to)):
                raise Fault(409, '우편함을 거둔 사람')
            there = names_in(self._box(to))
            if file in there:
                return {'ok': True}  # 답을 못 받아 다시 보낸 것
            if len(there) >= MOST:
                raise Fault(423, '받는 사람의 칸이 가득 참')
            os.makedirs(self._box(to), exist_ok=True)
            swap(os.path.join(self._box(to), file), data)
            return {'ok': True}

        def in_line():
            with self.locks.hold('box', folder_of(to)):  # 세어 보고 넣는 동안에는 이 칸에 한 사람씩. 여럿이 함께 넣어도 상한을 넘지 않는다
                return run()
        return who.writing(sender, in_line)

    def _names(self, body, who):
        person = id_text(body.get('id'))
        return who.writing(person, lambda: {'items': [n for n in map(name_of, names_in(self._box(person))) if n]})

    def _read(self, body, who):
        _, file = letter(body.get('name'))
        person = id_text(body.get('id'))
        return who.writing(person, lambda: {'text': read_text(os.path.join(self._box(person), file))})

    def _drop(self, body, who):
        """받은 사람이 읽고 치우거나, 보낸 사람이 거둔다"""
        sender, file = letter(body.get('name'))
        person = id_text(body.get('id'))
        if not who.owns(person) and not who.owns(sender):
            raise Fault(403, '다른 사람의 쪽지')
        remove(os.path.join(self._box(person), file))
        return {'ok': True}
