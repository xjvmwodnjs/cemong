'use strict';
// 연습 회사의 서버들이 함께 쓰는 작은 도우미.
const crypto = require('node:crypto');

const token = (name) => `practice-${name}-${crypto.randomBytes(12).toString('hex')}`;
const json = (res, status, value, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(value)); };
const go = (res, location, headers = {}) => { res.writeHead(302, { location, 'cache-control': 'no-store', ...headers }); res.end(); };
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const bearer = (req) => /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1] || '';
const day = (n, time = '09:00:00') => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${time}+09:00`; };

async function read(req) {
  let text = '';
  for await (const c of req) { text += c; if (text.length > 4e6) throw Object.assign(new Error('너무 큰 요청'), { status: 413 }); }
  if (/x-www-form-urlencoded/i.test(req.headers['content-type'] || '')) return Object.fromEntries(new URLSearchParams(text));
  try { return JSON.parse(text || '{}'); } catch { throw Object.assign(new Error('JSON이 아니에요'), { status: 400 }); }
}

function page(res, title, body, { status = 200, headers = {}, head = '' } = {}) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>${escape(title)}</title>${head}<style>body{font:16px/1.7 'Malgun Gothic',sans-serif;max-width:560px;margin:12vh auto;padding:0 24px;color:#222}b{display:block;padding:10px 14px;background:#fff3cd;border-radius:8px}button{font:inherit;padding:10px 20px;border:0;border-radius:8px;background:#2f6fed;color:#fff;cursor:pointer}</style><b>연습용이에요. 진짜 회사 화면이 아니에요.</b><h1>${escape(title)}</h1>${body}</html>`);
}
const form = (action, fields, button) => `<form method="post" action="${escape(action)}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${escape(v)}">`).join('')}${button ? `<button>${button}</button></form>` : '</form><script>document.forms[0].submit()</script>'}`;

module.exports = { token, json, go, bearer, day, read, page, form, escape };
