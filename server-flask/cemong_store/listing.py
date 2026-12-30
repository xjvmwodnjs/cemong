"""여러 워커가 저마다 갖고 있는 목록의 사본. 바뀐 것이 없으면 저장 폴더를 건드리지 않고 답한다.

어느 워커가 무엇을 바꾸면 잠금 폴더의 표시(rev-이름)를 새로 적는다. 다른 워커는 그 표시가 달라진 것을 보고 다시 살핀다.
"""
import os
import threading
import time
import uuid

from .disk import read_text


class Listing:
    def __init__(self, locks, name, scan, keep):
        """scan: 저장 폴더를 살펴 목록을 만드는 함수. keep초가 지나면 표시가 그대로여도 다시 살핀다(서버 담당이 폴더에서 직접 바꾼 것)"""
        self.locks, self.name, self.scan, self.keep = locks, 'rev-' + name, scan, keep
        self.have = None  # (표시, 살핀 때, 목록)
        self.one = threading.Lock()

    def _rev(self):
        with self.locks.hold(self.name):
            return read_text(os.path.join(self.locks.folder, self.name))

    def changed(self):
        with self.locks.hold(self.name):
            with open(os.path.join(self.locks.folder, self.name), 'w') as f:
                f.write(uuid.uuid4().hex)

    def _fresh(self):
        h = self.have
        return h if h and time.monotonic() - h[1] < self.keep and h[0] == self._rev() else None

    def get(self):
        h = self._fresh()
        if not h:
            with self.one:  # 여럿이 함께 물어도 한 번만 살핀다
                h = self._fresh()
                if not h:
                    rev = self._rev()  # 살피기 전에 읽는다. 살피는 사이에 바뀌면 다음에 다시 본다
                    h = self.have = (rev, time.monotonic(), self.scan())
        return h[2]
