"""과제 장부의 파일. 약속은 specs/ledger-storage.json. 파일마다 한 줄로 세워 "크기 확인과 붙이기"가 갈라지지 않게 한다."""
import bisect
import json
import os
import re
import time

from .disk import (HALFWAY, MARK, SPLITTING, TEMP, Fault, digest, each, folder_of, id_of, known, names_in, read_bytes, read_text,
                   remove, retry, stamp, swap, sync_folder, to_bytes)
from .listing import Listing

# 조직 기능을 켜면 달 뒤에 ~과제 번호가 붙는다(docs/ORG.md). 두 모양을 늘 함께 읽는다
NAME = re.compile(r'([A-Za-z0-9_-]{1,64})/([0-9]{4}-(?:0[1-9]|1[0-2]))(?:~([A-Za-z0-9_-]{1,64}))?\.jsonl')
FILE_MAX = 8 * 1024 * 1024  # 한 사람의 한 달치. 내용을 지울 때는 파일을 통째로 주고받으므로 한 요청에 담길 만큼만 쌓는다
PER_PAGE = 1000
RESCAN = 60  # 서버 담당이 폴더에서 직접 되돌린 파일도 이 안에는 보인다
OWNED = ('log', 'issues', 'knowledge')  # 사람마다 폴더가 있는 곳


def name_on(file):
    """디스크의 파일 이름을 앱이 쓰는 이름으로. 서버가 만들 수 없는 이름이면 빈 글"""
    month, _, project = file[:-6].partition('~')
    return file if not project else '%s~%s.jsonl' % (month, known(project)) if file.endswith('.jsonl') and known(project) else ''


class Store:
    def __init__(self, data_dir, locks):
        self.dir = data_dir
        self.locks = locks
        self.log = os.path.join(data_dir, 'log')
        self.info_file = os.path.join(data_dir, 'info.json')
        self.seen = {}  # 이름 → (바뀌었는지 보는 값, 크기, tag). 바뀌지 않은 파일은 다시 읽지 않는다
        self.guard = lambda: None  # 적기 바로 앞에서 부른다. 줄을 오래 서는 사이에 다른 서버가 이 폴더를 맡았으면 던진다
        self.listing = Listing(locks, 'log', self._scan, RESCAN)

    # ── 저장 폴더 자체 ──
    def alive(self):
        """저장 폴더가 제자리에 있는지. 공유 스토리지가 떨어지면 그 자리에 빈 폴더만 남는데, 거기에 새로 쌓으면 기록이 둘로 갈린다"""
        if not os.path.isfile(os.path.join(self.dir, MARK)):
            raise Fault(503, '저장 폴더가 이어져 있지 않음. 공유 스토리지를 확인해야 함')
        if os.path.exists(os.path.join(self.dir, HALFWAY)) or os.path.exists(os.path.join(self.dir, SPLITTING)):
            raise Fault(503, '기록을 옮겨 담는 중이거나 옮기다 멈춘 저장 폴더')

    def init(self):
        """처음 한 번. 이미 쓰던 폴더(Node판 서버의 폴더도)면 표시만 둔다"""
        os.makedirs(self.log, exist_ok=True)
        mark = os.path.join(self.dir, MARK)
        if not os.path.isfile(mark):
            swap(mark, json.dumps({'schema': 1, 'what': 'CEmong 과제 저장 폴더. 이 파일을 지우면 서버가 이 폴더를 쓰지 않아요.'}, ensure_ascii=False).encode('utf-8'))

    def tidy(self):
        """쓰다 만 임시 파일을 치운다. 다른 워커가 쓰는 중일 수 있어 하루 지난 것만 치운다. 못 치워도 켜는 데는 지장이 없다"""
        folders = [self.dir] + [os.path.join(self.dir, base, d) for base in OWNED for d in names_in(os.path.join(self.dir, base))]
        for folder in folders:
            for f in names_in(folder):
                if TEMP.fullmatch(f):
                    file = os.path.join(folder, f)
                    try:
                        if time.time() - os.stat(file).st_mtime > 86400:
                            os.unlink(file)
                    except OSError:
                        pass

    # ── 과제 장부 ──
    def file_of(self, name, log=None):
        m = NAME.fullmatch(name)
        if not m:
            raise Fault(400, '파일 이름이 올바르지 않음')
        return os.path.join(log or self.log, folder_of(m.group(1)), m.group(2) + ('~' + folder_of(m.group(3)) if m.group(3) else '') + '.jsonl')

    def _describe(self, name):
        file = self.file_of(name)
        s = stamp(file)
        if s is None:
            self.seen.pop(name, None)
            if os.path.lexists(file):
                raise Fault(500, '저장 폴더의 구조가 올바르지 않음')
            return None
        old = self.seen.get(name)
        if old and old[0] == s[0]:
            return old
        data = read_bytes(file)
        now = (s[0], s[1], digest(data or b''))
        self.seen[name] = now
        return now

    def _note(self, name, file, size, tag):
        """방금 적은 것은 무엇인지 알고 있으니 다시 읽지 않는다"""
        try:
            s = stamp(file)
        except OSError:
            return
        if s and s[1] == size:
            self.seen[name] = (s[0], size, tag)

    def _one(self, name):
        d, s = self.seen.get(name), stamp(self.file_of(name))
        if not d or not s or d[0] != s[0]:  # 바뀌지 않은 파일은 줄을 서지 않고 답한다
            with self.locks.hold('file', name):
                d = self._describe(name)
        return d and {'name': name, 'size': d[1], 'tag': d[2]}

    def _scan(self):
        folders = [e.name for e in os.scandir(self.log) if e.is_dir() and known(e.name)]  # log가 없으면 빈 목록이 아니라 오류다

        def files(folder):
            names = ['%s/%s' % (id_of(folder), name_on(f)) for f in names_in(os.path.join(self.log, folder))]
            return [n for n in names if NAME.fullmatch(n)]
        return [x for x in each(sorted(n for part in each(folders, files) for n in part), self._one) if x]

    def list(self, since='', page='', see=None):
        """see(사람, 과제)를 주면 볼 수 있는 파일만"""
        items = self.listing.get()
        if since or see:
            rows = ((x, NAME.fullmatch(x['name'])) for x in items)
            items = [x for x, m in rows if m.group(2) >= since and (not see or see(m.group(1), m.group(3)))]
        # 쪽 표시는 번호가 아니라 마지막으로 준 이름이다. 읽는 사이에 파일이 늘어도 빠지지 않는다.
        start = bisect.bisect_right([x['name'] for x in items], page) if page else 0
        out = {'items': items[start:start + PER_PAGE]}
        if start + PER_PAGE < len(items):
            out['next'] = out['items'][-1]['name']
        return out

    def all(self):
        page = ''
        while True:
            r = self.list(page=page)
            for x in r['items']:
                yield x
            page = r.get('next')
            if not page:
                return

    def read(self, name, start, limit):
        with self.locks.hold('file', name):
            d = self._describe(name)
            if not d:
                raise Fault(404, '없는 파일')
            size = max(0, min(limit, d[1] - start))
            with open(self.file_of(name), 'rb') as f:
                f.seek(start)
                data = f.read(size + 1)  # 한 바이트 더 읽어 글자 가운데서 잘리는지 본다
        end = min(size, len(data))
        while 0 < end < len(data) and (data[end] & 0xC0) == 0x80:
            end -= 1
        return {'text': data[:end].decode('utf-8', 'replace'), 'size': d[1], 'tag': d[2]}  # tag로 나눠 읽는 사이에 바뀐 것을 알아본다

    def append(self, name, at, text):
        file = self.file_of(name)
        data = to_bytes(text)
        with self.locks.hold('file', name):
            d = self._describe(name)
            size = d[1] if d else 0
            if size != at:
                raise Fault(409, '크기가 다름', size=size)
            if size + len(data) > FILE_MAX:
                raise Fault(413, '한 달치 파일이 너무 큼')
            before = (read_bytes(file) or b'') if at else b''
            os.makedirs(os.path.dirname(file), exist_ok=True)
            self.guard()
            self.seen.pop(name, None)
            f = retry(lambda: open(file, 'ab', buffering=0))
            try:
                try:
                    left = memoryview(data)
                    while left:
                        left = left[f.write(left):]
                    os.fsync(f.fileno())
                except BaseException:  # 디스크가 차서 반만 적혔으면 되돌린다
                    try:
                        os.ftruncate(f.fileno(), at)
                    except OSError:
                        pass
                    raise
            finally:
                try:
                    f.close()
                finally:
                    self.listing.changed()
            if not at:
                sync_folder(os.path.dirname(file))
            tag = digest(before + data)
            self._note(name, file, at + len(data), tag)
        return {'size': at + len(data), 'tag': tag}

    def replace(self, name, tag, text):
        data = to_bytes(text)
        with self.locks.hold('file', name):
            d = self._describe(name)
            if not d or d[2] != tag:
                raise Fault(409, 'tag가 다름')
            self.guard()
            self.seen.pop(name, None)
            tag = digest(data)
            try:
                swap(self.file_of(name), data)  # 예전 내용은 어디에도 남기지 않는다
            finally:
                self.listing.changed()
            self._note(name, self.file_of(name), len(data), tag)
        return {'size': len(data), 'tag': tag}

    def drop(self, name):
        with self.locks.hold('file', name):
            self.seen.pop(name, None)
            try:
                remove(self.file_of(name))
            finally:
                self.listing.changed()

    # ── 사람 ──
    def holds(self, person):
        """이 사람 번호에 내용이 하나라도 있는지. 팀 게시판에 올린 글도 친다"""
        for base in OWNED:
            folder = os.path.join(self.dir, base, folder_of(person))
            for f in names_in(folder):
                try:
                    if os.stat(os.path.join(folder, f)).st_size:
                        return True
                except FileNotFoundError:
                    continue
        return False

    def owners(self):
        ids = {known(d) for base in OWNED for d in names_in(os.path.join(self.dir, base))} - {''}
        return {x for x in ids if self.holds(x)}

    # ── 팀 설정 ──
    def read_info(self):
        with self.locks.hold('info'):
            return read_text(self.info_file)

    def write_info(self, text):
        with self.locks.hold('info'):
            swap(self.info_file, to_bytes(text))
