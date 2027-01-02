"""저장 폴더를 다루는 기본 도구: 이름 바꾸기, 안전하게 갈아 끼우기, 한 줄로 세우기, 저장 폴더가 제자리에 있는지 보기.

저장 폴더(dataDir)는 공유 스토리지를 붙인 경로여도 된다. 디스크의 모양은 Node판 서버(server/)와 같다.
"""
import errno
import hashlib
import json
import os
import platform
import re
import stat
import tempfile
import threading
import time
import uuid
import zlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None
    import msvcrt

ID = re.compile(r'[A-Za-z0-9_-]{1,64}')
TEMP = re.compile(r'\.[0-9a-f-]{36}\.tmp')
MARK = 'cemong-store.json'  # 저장 폴더라는 표시. 공유 스토리지가 떨어져 빈 폴더만 남았을 때 거기에 새로 쌓지 않게 한다
HALFWAY = 'import-unfinished'  # 옮겨 담는 동안 두는 표시. 이것이 있으면 서버는 받지 않는다
SPLITTING = 'org-unfinished'  # 과제별로 나누는 동안 두는 표시. 뜻은 위와 같고, 되돌리는 방법만 다르다
BUSY = {errno.EBUSY, errno.EPERM, errno.EACCES, errno.EMFILE, errno.ENFILE}
RESERVED = re.compile(r'(?:con|prn|aux|nul|com[0-9]|lpt[0-9])')


class Fault(Exception):
    """요청한 쪽에 그대로 알려 줄 오류"""

    def __init__(self, status, message, **more):
        super().__init__(message)
        self.status, self.message, self.more = status, message, more


def folder_of(name):
    """Windows와 일부 스토리지는 대소문자를 가리지 않고, con 같은 이름을 쓸 수 없다. 그대로 두면 ABC라는 번호로 abc의 파일에 쓸 수 있다."""
    s = re.sub(r'[A-Z]', lambda m: '~' + m.group().lower(), name)
    return s + '~' if RESERVED.fullmatch(s) else s


def id_of(folder):
    s = folder[:-1] if folder.endswith('~') else folder
    return re.sub(r'~([a-z])', lambda m: m.group(1).upper(), s)


def known(folder):
    """디스크의 이름을 앱이 쓰는 번호로. 서버가 만들 수 없는 이름이면 빈 글"""
    name = id_of(folder)
    return name if ID.fullmatch(name) and folder_of(name) == folder else ''


def to_bytes(text):
    """짝이 없는 반쪽 글자는 UTF-8로 적을 수 없어 물음표 글자로 바꾼다(Node판과 같다)."""
    return re.sub('[\ud800-\udfff]', '\ufffd', text).encode('utf-8')


def digest(data, length=32):
    return hashlib.sha256(data).hexdigest()[:length]


def retry(run):
    """백신이나 백업 프로그램이 잠깐 잡고 있을 때"""
    for n in range(5):
        try:
            return run()
        except OSError as e:
            if n == 4 or e.errno not in BUSY:
                raise
            time.sleep(0.04 * (n + 1))


def read_bytes(file):
    """없는 파일이면 None"""
    def run():
        with open(file, 'rb') as f:
            return f.read()
    try:
        return retry(run)
    except FileNotFoundError:
        return None


def read_text(file):
    data = read_bytes(file)
    return '' if data is None else data.decode('utf-8', 'replace')


def names_in(folder):
    try:
        return os.listdir(folder)
    except (FileNotFoundError, NotADirectoryError):
        return []


def remove(file):
    try:
        retry(lambda: os.unlink(file))
    except FileNotFoundError:
        pass


def sync_folder(folder):
    """새 이름이 디스크에 남게 한다. Windows는 폴더를 이렇게 열 수 없어 넘어간다"""
    if os.name == 'nt':
        return
    try:
        fd = os.open(folder, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass  # 지원하지 않는 스토리지
    finally:
        os.close(fd)


def only_me(path, folder=False):
    """리눅스에서 다른 계정이 못 읽게. 윈도우와 일부 공유 스토리지는 이 표시를 모르므로 폴더 권한을 따로 정해야 한다(docs/FLASK.md)"""
    try:
        os.chmod(path, 0o700 if folder else 0o600)
    except OSError:
        pass


def swap(file, data, mine=False):
    """임시 파일에 다 적은 뒤 이름을 바꿔 끼운다. 읽는 쪽은 늘 옛것이나 새것 하나를 통째로 본다"""
    folder = os.path.dirname(file)
    temp = os.path.join(folder, '.%s.tmp' % uuid.uuid4())
    try:
        with open(temp, 'xb') as f:
            if mine:
                only_me(temp)
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        retry(lambda: os.replace(temp, file))
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise
    sync_folder(folder)


def stamp(file):
    """바뀌었는지 알아보는 값과 크기. 보통 파일이 아니면 None. 갈아 끼우면 파일의 번호(ino)가 달라져 같은 순간, 같은 크기로 바뀐 것도 안다"""
    try:
        s = os.lstat(file)
    except FileNotFoundError:
        return None
    return ((s.st_mtime_ns, s.st_size, s.st_ino), s.st_size) if stat.S_ISREG(s.st_mode) else None


def each(items, run, wide=16):
    """네트워크 너머의 파일 여럿을 함께 살핀다. 하나씩 하면 오가는 시간이 파일 수만큼 쌓인다"""
    items = list(items)
    if len(items) < 4:
        return [run(x) for x in items]
    with ThreadPoolExecutor(min(wide, len(items))) as pool:
        return list(pool.map(run, items))


class Locks:
    """같은 서버에서 도는 여러 프로세스(워커)와 스레드를 한 줄로 세운다.

    공유 스토리지의 잠금은 스토리지마다 믿을 만한 정도가 달라 쓰지 않는다. 잠금 파일은 이 서버의 디스크(lockDir)에 두고,
    다른 서버가 같은 저장 폴더에 함께 쓰는 것은 Lease가 막는다.
    """
    WIDE = 64
    WAIT = 60

    def __init__(self, folder):
        self.folder = folder
        os.makedirs(folder, mode=0o700, exist_ok=True)
        if hasattr(os, 'getuid') and (os.path.islink(folder) or os.stat(folder).st_uid != os.getuid()):
            raise RuntimeError('잠금 폴더를 다른 계정이 만들었어요. 서버와 같은 계정으로 실행하거나 설정의 lockDir을 바꿔요: %s' % folder)
        self._reset()
        if hasattr(os, 'register_at_fork'):
            os.register_at_fork(after_in_child=self._reset)  # 워커가 갈라질 때 열린 잠금 파일을 함께 쓰지 않게
        self.kept = -1e9
        self.id = self._own_id()

    def _reset(self):
        self.guard = threading.Lock()
        self.slots = {}

    def _own_id(self):
        """이 잠금 폴더의 이름표. 같은 이름표면 서로 줄을 설 수 있는 프로세스들이다"""
        file = os.path.join(self.folder, 'id')
        with self.hold('id-file'):
            text = read_text(file)
            if not re.fullmatch(r'[0-9a-f]{32}', text):
                text = uuid.uuid4().hex
                with open(file, 'w') as f:
                    f.write(text)
        return text

    def keep(self):
        """이름표를 가끔 새로 만진다. 임시 폴더를 청소하는 프로그램이 오래된 파일로 보고 지우면, 나중에 뜬 워커가 다른 이름표를 달고 형제를 남의 서버로 여긴다"""
        if time.monotonic() - self.kept < 60:
            return
        self.kept = time.monotonic()
        file = os.path.join(self.folder, 'id')
        try:
            os.utime(file)
        except FileNotFoundError:
            with self.hold('id-file'):
                if not read_text(file):
                    with open(file, 'w') as f:
                        f.write(self.id)
        except OSError:
            pass

    @contextmanager
    def hold(self, kind, name=''):
        # id → box·file·info·people·org 차례로만 겹쳐 잡는다. 같은 종류를 겹쳐 잡으면 서로 기다리다 멈춘다.
        key = '%s-%02d' % (kind, zlib.crc32(name.encode()) % self.WIDE) if name else kind
        with self.guard:
            slot = self.slots.setdefault(key, {'lock': threading.Lock(), 'file': None})
        until = time.monotonic() + self.WAIT
        if not slot['lock'].acquire(timeout=self.WAIT):
            raise Fault(503, '저장소가 바쁨. 잠시 뒤에 다시')
        try:
            self._take(slot, os.path.join(self.folder, key + '.lock'), until)
            try:
                yield
            finally:
                self._free(slot['file'])
        finally:
            slot['lock'].release()

    def _take(self, slot, path, until):
        pause = 0.001
        while True:
            if slot['file'] is None:
                os.makedirs(self.folder, mode=0o700, exist_ok=True)  # 폴더째 지워졌을 수 있다
                slot['file'] = open(path, 'a+b')
            f = slot['file']
            if self._try(f):
                if fcntl is None or self._same(f, path):
                    return
                self._free(f)  # 임시 폴더를 청소하는 프로그램이 잠금 파일을 지웠다. 새로 연다
                f.close()
                slot['file'] = None
                continue
            if time.monotonic() > until:
                raise Fault(503, '저장소가 바쁨. 잠시 뒤에 다시')
            time.sleep(pause)
            pause = min(0.02, pause * 2)

    @staticmethod
    def _same(f, path):
        try:
            a, b = os.fstat(f.fileno()), os.stat(path)
        except FileNotFoundError:
            return False
        return (a.st_ino, a.st_dev) == (b.st_ino, b.st_dev)

    @staticmethod
    def _try(f):
        try:
            if fcntl:
                fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError as e:
            if e.errno in (errno.EACCES, errno.EAGAIN, errno.EWOULDBLOCK, errno.EDEADLK):
                return False
            raise

    @staticmethod
    def _free(f):
        if fcntl:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
        else:
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)


def lock_folder(data_dir, chosen=''):
    """잠금 파일을 둘 곳. 적지 않으면 이 서버의 임시 폴더 안"""
    if chosen:
        return chosen
    real = os.path.normcase(os.path.realpath(data_dir))
    who = str(os.getuid()) if hasattr(os, 'getuid') else 'win'
    return os.path.join(tempfile.gettempdir(), 'cemong-store-%s-%s' % (who, digest(real.encode('utf-8', 'surrogatepass'), 16)))


class Lease:
    """이 저장 폴더를 맡은 서버가 한 대인지 본다. 두 대가 함께 쓰면 줄이 섞여 기록이 사라진다.

    맡은 서버는 쓸 때마다(많아야 RENEW초에 한 번) lease.json의 시각을 새로 적는다. 그 시각이 LAST초보다 오래되어야 다른 서버가 이어받는다.
    """
    RENEW = 10
    LAST = 45

    def __init__(self, data_dir, locks):
        self.file = os.path.join(data_dir, 'lease.json')
        self.locks = locks
        self.at = -1e9

    def _read(self):
        try:
            v = json.loads(read_text(self.file) or 'null')
            return v if isinstance(v, dict) and isinstance(v.get('at'), (int, float)) else None
        except ValueError:
            return None

    def _write(self):
        swap(self.file, json.dumps({'id': self.locks.id, 'host': platform.node(), 'pid': [os.getpid(), os.getppid()], 'at': round(time.time(), 1)}).encode())

    def _gone(self, v):
        """같은 컴퓨터에서 돌다가 꺼진 서버가 남긴 것인지. Windows에서는 프로세스를 이렇게 물어볼 수 없어 시각만 본다"""
        if os.name == 'nt' or v.get('host') != platform.node() or not v.get('pid'):
            return False
        for pid in v['pid']:
            try:
                os.kill(int(pid), 0)
                return False
            except ProcessLookupError:
                continue
            except (OSError, ValueError, TypeError):
                return False
        return True

    def other(self):
        """이 폴더를 지금 맡고 있는 다른 서버. 없으면 None"""
        v = self._read()
        if not v or v.get('id') == self.locks.id or time.time() - v['at'] > self.LAST or self._gone(v):
            return None
        return v

    @staticmethod
    def clash(v):
        if v.get('host') == platform.node():  # 컴퓨터는 같은데 잠금 폴더가 다르다: 서비스마다 임시 폴더를 따로 주는 설정(systemd의 PrivateTmp 등)
            return '이 컴퓨터에서 켠 다른 서버가 같은 저장 폴더를 쓰고 있음. 한 대만 켜야 함. 한 번만 켰다면 설정의 lockDir에 폴더를 적어 잠금 폴더를 함께 쓰게 해야 함'
        return '다른 서버(%s)가 같은 저장 폴더를 쓰고 있음. 한 대만 켜야 함' % v.get('host')

    def take(self):
        if time.monotonic() - self.at < self.RENEW:
            return
        with self.locks.hold('lease'):
            v = self.other()
            if v:
                raise Fault(503, self.clash(v))
            old = self._read()
            if not old or old.get('id') != self.locks.id or time.time() - old['at'] >= self.RENEW - 1:
                self._write()
                if not old or old.get('id') != self.locks.id:  # 맡는 순간에 둘이 겹쳤는지 한 번 더 본다
                    time.sleep(0.5)
                    if self.other():
                        raise Fault(503, '다른 서버가 같은 저장 폴더를 맡았음. 한 대만 켜야 함')
        self.at = time.monotonic()

    def release(self):
        with self.locks.hold('lease'):
            v = self._read()
            if v and v.get('id') == self.locks.id:
                remove(self.file)
        self.at = -1e9
