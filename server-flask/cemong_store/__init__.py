"""CE몽 과제 저장 서버의 Flask판. 쓰는 법은 docs/FLASK.md"""
VERSION = '0.25.0'  # 키트의 판과 같다(tests/org-lead.test.js). 관리 화면이 앱과 견줘 서버가 옛 판이면 알린다

from .web import create_app, create_blueprint  # noqa: E402

__all__ = ['VERSION', 'create_app', 'create_blueprint']
