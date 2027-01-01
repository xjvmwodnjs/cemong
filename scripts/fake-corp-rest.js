'use strict';
const { answerMail } = require('./fake-corp-mail');
const { sendJson, readJsonBody } = require('./fake-corp-http');
const { answerCrm } = require('./fake-corp-crm');

let eucKrTable = null;

// 외부 패키지 없이 Node 내장 TextDecoder('euc-kr')로 한글→EUC-KR 바이트 표를 한 번만 만든다.
function encodeEucKr(text) {
  if (!eucKrTable) {
    const decoder = new TextDecoder('euc-kr');
    const map = new Map();
    const pair = new Uint8Array(2);
    for (let hi = 0x81; hi <= 0xfe; hi += 1) {
      pair[0] = hi;
      for (let lo = 0x41; lo <= 0xfe; lo += 1) {
        if (lo > 0x5a && lo < 0x61) continue;
        if (lo > 0x7a && lo < 0x81) continue;
        pair[1] = lo;
        const ch = decoder.decode(pair);
        if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) {
          map.set(ch, [hi, lo]);
        }
      }
    }
    eucKrTable = map;
  }
  const bytes = [];
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    if (code < 0x80) {
      bytes.push(code);
    } else {
      const found = eucKrTable.get(ch);
      if (found) bytes.push(found[0], found[1]);
      else bytes.push(0x3f);
    }
  }
  return Buffer.from(bytes);
}

function createRest({ state, timers, slowMs, checkBearer }) {
  function filterIssues({ keyword = '', status = '', limit = 50 }) {
    const q = String(keyword || '').trim().toLowerCase();
    const st = String(status || '').trim().toLowerCase();
    const max = Math.max(1, Math.min(100, Number(limit) || 50));
    const matched = state.issues.filter((it) => {
      if (st && it.status.toLowerCase() !== st) return false;
      if (!q) return true;
      return [it.id, it.title, it.customer, it.body].some((v) => String(v).toLowerCase().includes(q));
    });
    return matched.slice(0, max);
  }

  return async function handleRest(req, res, url) {
    const pathname = url.pathname;
    if (!checkBearer(req)) {
      return sendJson(res, 401, { error: 'unauthorized', message: 'Bearer token required' });
    }

    if (req.method === 'GET' && pathname === '/api/v1/health') {
      return sendJson(res, 200, { ok: true, service: 'fake-corp' });
    }
    if (req.method === 'HEAD' && (pathname === '/api/v1' || pathname === '/api/v1/')) {
      return res.writeHead(200).end();
    }
    if (pathname.startsWith('/api/v1/crm/')) return answerCrm(req, res, url, state.crm);
    const mail = req.method === 'GET' && answerMail(url, state.startedAt);
    if (mail) return sendJson(res, ...mail);

    // 일부러 오류·지연을 내는 연습용 경로
    if (req.method === 'GET' && pathname === '/api/v1/debug/401') {
      return sendJson(res, 401, { error: 'forced_401' });
    }
    if (req.method === 'GET' && pathname === '/api/v1/debug/500') {
      return sendJson(res, 500, { error: 'forced_500' });
    }
    if (req.method === 'GET' && pathname === '/api/v1/debug/slow') {
      const requested = Number(url.searchParams.get('ms'));
      const waitMs = Number.isFinite(requested) && requested > 0 ? Math.min(15000, Math.max(50, requested)) : slowMs;
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          resolve();
        }, waitMs);
        timers.add(timer);
        req.once('close', () => {
          clearTimeout(timer);
          timers.delete(timer);
          resolve();
        });
      });
      if (res.writableEnded || req.destroyed) return;
      return sendJson(res, 200, { ok: true, delayedMs: waitMs });
    }

    // EUC-KR 한글 응답 연습 경로
    if (req.method === 'GET' && pathname === '/api/v1/legacy/notice') {
      const payload = JSON.stringify({
        title: '정기 점검 공지',
        notice: '오늘 밤 10시 연습 서버 한글 인코딩 확인'
      });
      const buf = encodeEucKr(payload);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=euc-kr',
        'Content-Length': buf.byteLength
      });
      return res.end(buf);
    }
    // 이슈 목록 조회 (GET)
    if (req.method === 'GET' && pathname === '/api/v1/issues') {
      const items = filterIssues({
        keyword: url.searchParams.get('q') || '',
        status: url.searchParams.get('status') || '',
        limit: url.searchParams.get('limit') || 50
      });
      return sendJson(res, 200, { items, total: items.length });
    }

    // 이슈 검색 (POST, 조회 전용)
    if (req.method === 'POST' && pathname === '/api/v1/issues/search') {
      const body = await readJsonBody(req);
      const items = filterIssues({
        keyword: body.keyword ?? body.q ?? '',
        status: body.status ?? '',
        limit: body.limit ?? 50
      });
      return sendJson(res, 200, { items, total: items.length });
    }

    // 댓글 등록 (POST, 쓰기)
    const commentMatch = /^\/api\/v1\/issues\/([^/]+)\/comments$/.exec(pathname);
    if (req.method === 'POST' && commentMatch) {
      const issueId = decodeURIComponent(commentMatch[1]);
      const issue = state.issues.find((it) => it.id === issueId);
      if (!issue) return sendJson(res, 404, { error: 'issue_not_found' });
      const body = await readJsonBody(req);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return sendJson(res, 422, { error: 'text_required' });
      const comment = {
        id: 'cmt-' + state.nextCommentSeq++,
        issueId: issue.id,
        text,
        createdAt: new Date().toISOString()
      };
      issue.comments.push(comment);
      return sendJson(res, 201, comment);
    }

    // 이슈 상세 조회 (GET)
    const detailMatch = /^\/api\/v1\/issues\/([^/]+)$/.exec(pathname);
    if (req.method === 'GET' && detailMatch) {
      const issueId = decodeURIComponent(detailMatch[1]);
      const issue = state.issues.find((it) => it.id === issueId);
      if (!issue) return sendJson(res, 404, { error: 'issue_not_found' });
      return sendJson(res, 200, { item: issue });
    }

    return sendJson(res, 404, { error: 'not_found' });
  };
}

module.exports = { createRest, encodeEucKr };
