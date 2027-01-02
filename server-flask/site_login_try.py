"""사내 로그인을 채우기 전에 흐름을 연습하는 파일. 메일 주소를 적으면 그 사람으로 들어온다. 이 서버와 같은 PC에서만 된다.

config.json에  "auth": { "type": "sso", "file": "site_login_try.py" }  라고 적고 켠다. 진짜로 쓸 때는 site_login.py로 바꾼다.
"""
from flask import Response

FORM = """<!doctype html><html lang="ko"><meta charset="utf-8"><title>로그인 연습</title><body style="font-family:sans-serif;max-width:30em;margin:15vh auto">
<h2>로그인 연습</h2><p>진짜 회사 로그인이 아니에요. 아무 메일 주소나 적어요.</p>
<form method="post" action="%s"><input type="hidden" name="state" value="%s"><input name="mail" value="kim.ce@mail.example.internal" size="34" autofocus> <button>로그인</button></form>"""


def sign_in(request, back, state):
    if request.remote_addr not in ('127.0.0.1', '::1') or request.headers.get('X-Forwarded-For'):
        raise PermissionError('연습은 이 서버와 같은 PC에서만')
    return request.form.get('mail') or Response(FORM % (back, state), content_type='text/html; charset=utf-8')


def person(account):
    return {'name': '연습' + account[:3], 'rank': '연습 직급', 'dept': '연습 1그룹'}
