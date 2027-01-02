"""백업과 되살리기. 맡은 사람이 잊어도 저절로 되고, 다른 사람이 이어받아도 명령 하나로 되살린다. 자세한 것은 docs/FLASK.md 6-1절

작은 백업: 저장 폴더 안의 backup/날짜/. 자리, 관리자, 키, 번호의 주인처럼 잃으면 모두가 막히는 파일만. 하루에 한 번, 그날 처음 적기 바로 앞에.
전체 백업: 설정의 backupDir. 과제 기록과 이슈, 팀 지식까지 zip 하나. 하루에 한 번. 저장 폴더가 통째로 사라졌을 때를 위한 것이라 다른 디스크에 둔다.
"""
import datetime
import json
import logging
import os
import re
import shutil
import threading
import time
import uuid
import zipfile

from .disk import MARK, Fault, known, names_in, only_me, read_bytes, retry, swap
from .store import NAME, name_on

SMALL = ('info.json', 'team.json', 'org.json', 'entry.json', 'admins.json', 'people.json', 'tokens.json')
WHOLE = ('log', 'issues', 'knowledge')  # 그 밖의 폴더(새 버전, 우편함, 접속 기록)는 잃어도 다시 만들 수 있다
DATE = re.compile(r'\d{4}-\d{2}-\d{2}')
ZIP = re.compile(r'cemong-(\d{4}-\d{2}-\d{2})(?:-\d{6})?\.zip')
DAYS, MONTHS = 30, 12  # 최근 것은 날마다, 그 앞은 달마다 하나씩
FULL = 14
PEOPLE = 'entry.json'  # 이름, 직급, 부서가 든 명단. 오래된 사본에는 남기지 않는다
AGAIN = 600  # 백업이 안 됐을 때 다시 해 볼 때까지의 초
STATE = 'full.json'
log = logging.getLogger('cemong_store')


def today():
    return datetime.datetime.now().strftime('%Y-%m-%d')  # 사람이 폴더 이름으로 찾는 것이라 이 서버의 날짜로 적는다


def readable(data):
    try:
        json.loads(data.decode('utf-8'))
        return True
    except ValueError:
        return False


def slim(data):
    """전체 백업에 넣을 명단. 직급, 부서, 적은 말은 뺀다. 되살리면 그 사람이 다음에 들어올 때 회사 정보에서 다시 채워진다"""
    v = json.loads(data.decode('utf-8'))
    rows = v.get('rows') if isinstance(v, dict) else None
    if not isinstance(rows, dict):
        return data
    v['rows'] = {a: {k: x for k, x in r.items() if k not in ('rank', 'dept', 'word')} for a, r in rows.items() if isinstance(r, dict)}
    return (json.dumps(v, indent=1, ensure_ascii=False) + '\n').encode('utf-8')


def to_keep(dates, days):
    """남길 날짜. 최근 days개와 그 앞 열두 달의 첫 것"""
    dates = sorted(set(dates), reverse=True)
    first = {}
    for d in dates:
        first[d[:7]] = d
    return set(dates[:days]) | set(sorted(first.values(), reverse=True)[:MONTHS])


class Keep:
    def __init__(self, data_dir, folder, store, locks):
        self.dir, self.folder, self.store, self.locks = data_dir, folder, store, locks
        self.small = os.path.join(data_dir, 'backup')
        self.done, self.wait = '', 0  # 마친 날, 다시 해 볼 때
        self.working = None

    # ── 저절로 ──
    def tick(self):
        """적는 요청이 올 때마다 부른다. 그날 한 번만 일한다. 백업이 안 돼도 하던 일은 막지 않는다"""
        now = today()
        if self.done == now or time.monotonic() < self.wait:
            return
        self.wait = time.monotonic() + AGAIN
        try:
            with self.locks.hold('keep'):
                self._small(now)
        except (OSError, Fault) as e:
            log.error('[cemong] 작은 백업: %s', type(e).__name__)
            return
        if not self.folder:
            self.done = now
        elif not (self.working and self.working.is_alive()):
            self.working = threading.Thread(target=self._quiet_full, args=(now,), name='cemong-backup', daemon=True)
            self.working.start()

    def _small(self, now):
        to = os.path.join(self.small, now)
        if os.path.isdir(to):
            return
        temp = os.path.join(self.small, '.' + uuid.uuid4().hex)
        os.makedirs(temp)
        only_me(temp, folder=True)
        try:
            for name in SMALL:
                data = read_bytes(os.path.join(self.dir, name))
                if data is not None and readable(data):  # 깨진 것으로 성한 백업을 밀어내지 않는다
                    swap(os.path.join(temp, name), data, mine=True)
            retry(lambda: os.rename(temp, to))
        finally:
            shutil.rmtree(temp, ignore_errors=True)
        dates = [d for d in names_in(self.small) if DATE.fullmatch(d)]
        for d in set(dates) - to_keep(dates, DAYS):
            shutil.rmtree(os.path.join(self.small, d), ignore_errors=True)
        for d in sorted(dates, reverse=True)[DAYS:]:  # 달마다 하나씩 남기는 것에서는 명단을 뺀다
            try:
                os.unlink(os.path.join(self.small, d, PEOPLE))
            except OSError:
                pass

    def _quiet_full(self, now):
        try:
            self.full(once=now)
            self.done = now
        except Fault:
            pass  # 다른 워커가 만들고 있다
        except Exception as e:  # 뒤에서 도는 일이다. 까닭은 점검표에 보인다
            log.error('[cemong] 전체 백업: %s', type(e).__name__)

    # ── 전체 ──
    def _names(self):
        """(저장 폴더 안의 자리, 기록 파일이면 그 이름). 임시 파일은 뺀다"""
        for name in SMALL + (MARK,):
            if os.path.isfile(os.path.join(self.dir, name)):
                yield name, ''
        for base in WHOLE:
            for d in sorted(names_in(os.path.join(self.dir, base))):
                for f in sorted(names_in(os.path.join(self.dir, base, d))) if known(d) else []:
                    name = '%s/%s' % (known(d), name_on(f)) if base == 'log' else ''
                    if NAME.fullmatch(name) if base == 'log' else f.endswith('.json') and not f.startswith('.'):
                        yield '%s/%s/%s' % (base, d, f), name

    def full(self, folder='', once=''):
        """저장 폴더를 zip 하나로. 서버를 켜 둔 채로 해도 된다. 다 만든 뒤 열어서 확인하고 이름을 붙인다. once는 그날 것이 이미 있으면 그만두라는 뜻"""
        folder, now = os.path.abspath(folder or self.folder), datetime.datetime.now()
        os.makedirs(folder, exist_ok=True)
        if os.path.normcase(os.path.realpath(folder)).startswith(os.path.normcase(os.path.realpath(self.dir)) + os.sep):
            raise ValueError('백업은 저장 폴더 밖에 둬요. 저장 폴더를 잃으면 함께 사라져요.')
        file = os.path.join(folder, now.strftime('cemong-%Y-%m-%d-%H%M%S.zip'))
        temp = os.path.join(folder, '.%s.tmp' % uuid.uuid4())
        count = 0
        try:
            with self.locks.hold('keep-full'):
                if once and any((ZIP.fullmatch(f) or [None, ''])[1] == once for f in names_in(folder)):
                    return '', 0
                with zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED) as z:
                    only_me(temp)
                    for rel, name in self._names():
                        path = os.path.join(self.dir, *rel.split('/'))
                        if name:  # 적는 사이에 읽으면 줄이 반만 담긴다
                            with self.locks.hold('file', name):
                                data = read_bytes(path)
                        else:
                            data = read_bytes(path)
                        if data is not None and rel == PEOPLE and readable(data):
                            data = slim(data)
                        if data is not None:
                            z.writestr(rel, data)
                            count += 1
                with zipfile.ZipFile(temp) as z:
                    if z.testzip() or len(z.namelist()) != count:
                        raise ValueError('만든 백업을 다시 열어 보니 온전하지 않아요.')
                retry(lambda: os.replace(temp, file))
                have = {f: ZIP.fullmatch(f).group(1) for f in names_in(folder) if ZIP.fullmatch(f)}
                keep = to_keep(have.values(), FULL)
                for f, d in have.items():
                    if d not in keep:
                        os.unlink(os.path.join(folder, f))
            self._say({'at': now.strftime('%Y-%m-%d'), 'ok': True, 'files': count, 'size': os.stat(file).st_size})
        except Fault:
            raise
        except Exception as e:
            self._say({'at': now.strftime('%Y-%m-%d'), 'ok': False, 'why': type(e).__name__})
            raise
        finally:
            try:
                os.unlink(temp)
            except OSError:
                pass
        return file, count

    def _say(self, v):
        try:
            os.makedirs(self.small, exist_ok=True)
            swap(os.path.join(self.small, STATE), json.dumps(v).encode())
        except OSError:
            pass

    def state(self):
        dates = sorted(d for d in names_in(self.small) if DATE.fullmatch(d))
        try:
            last = json.loads((read_bytes(os.path.join(self.small, STATE)) or b'null').decode('utf-8'))
        except ValueError:
            last = None
        return {'small': dates[-1] if dates else '', 'set': bool(self.folder), 'full': last if isinstance(last, dict) else None}

    # ── 되살리기 ──
    def dates(self, name):
        """이 파일이 성하게 남아 있는 날짜. 새것부터"""
        out = []
        for d in sorted((d for d in names_in(self.small) if DATE.fullmatch(d)), reverse=True):
            data = read_bytes(os.path.join(self.small, d, name))
            if data is not None and readable(data):
                out.append(d)
        return out

    def bring_back(self, name, date=''):
        """작은 백업에서 파일 하나를 되돌린다. 지금 것은 옆에 남긴다"""
        if name not in SMALL:
            raise ValueError('되살릴 수 있는 것은 %s 예요.' % ', '.join(SMALL))
        have = self.dates(name)
        date = date or (have[0] if have else '')
        if date not in have:
            raise ValueError('그날의 백업이 없어요. 있는 날: %s' % (', '.join(have[:10]) or '없음'))
        file, kept = os.path.join(self.dir, name), ''
        old = read_bytes(file)
        if old is not None:
            kept = '%s.before-%s' % (name, datetime.datetime.now().strftime('%Y%m%d-%H%M%S'))
            swap(os.path.join(self.dir, kept), old)
        swap(file, read_bytes(os.path.join(self.small, date, name)))
        return date, kept

    def unpack(self, file):
        """전체 백업을 빈 저장 폴더에 푼다. 우리가 만든 이름만 꺼낸다"""
        if any(names_in(os.path.join(self.dir, base)) for base in WHOLE) or any(os.path.exists(os.path.join(self.dir, n)) for n in SMALL if n != 'people.json') or len(self._ids()):
            raise ValueError('빈 저장 폴더에만 풀 수 있어요. 설정의 dataDir에 새 폴더를 적고 python serve.py init 을 먼저 해요.')
        count = 0
        with zipfile.ZipFile(file) as z:
            names = z.namelist()
            if MARK not in names or z.testzip():
                raise ValueError('CE몽 서버의 백업이 아니거나 상한 파일이에요.')
            for rel in names:
                parts = rel.split('/')
                top = len(parts) == 1 and rel in SMALL + (MARK,)
                deep = len(parts) == 3 and parts[0] in WHOLE and known(parts[1]) and '\\' not in rel
                deep = deep and (bool(NAME.fullmatch('%s/%s' % (known(parts[1]), name_on(parts[2])))) if parts[0] == 'log' else parts[2].endswith('.json') and bool(known(parts[2][:-5])))
                if not top and not deep:
                    raise ValueError('백업에 모르는 파일이 있어요: %s' % rel[:80])
            for rel in names:
                to = os.path.join(self.dir, *rel.split('/'))
                os.makedirs(os.path.dirname(to), exist_ok=True)
                swap(to, z.read(rel))
                count += 1
        self.store.listing.changed()
        return count

    def _ids(self):
        data = read_bytes(os.path.join(self.dir, 'people.json'))
        try:
            return json.loads(data.decode('utf-8')).get('ids') or {} if data else {}
        except (ValueError, AttributeError):
            return {'?': ''}
