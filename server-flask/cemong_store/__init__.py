"""CE몽 과제 저장 서버의 Flask판. 쓰는 법은 docs/FLASK.md"""
from .web import create_app, create_blueprint

__all__ = ['create_app', 'create_blueprint']
