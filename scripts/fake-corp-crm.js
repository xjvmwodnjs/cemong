'use strict';
const { sendJson, readJsonBody } = require('./fake-corp-http');

// 연습용으로 정해 둔 조회문 한 모양만 읽는다.
const FIND = /^SELECT Id, Name, ExternalKey FROM (Project|Voc) WHERE Name = '([^']*)' OR ExternalKey = '([^']*)'$/;
const FIELDS = ['Name', 'ExternalKey', 'Account', 'Status', 'Due', 'Body', 'Priority'];
const missing = (res) => sendJson(res, 404, { error: '기록을 찾지 못했어.' });

async function answerCrm(req, res, url, crm) {
  const route = url.pathname.slice('/api/v1/crm/'.length);
  const method = req.method;
  if (route === 'health' && method === 'GET') return sendJson(res, 200, { ok: true });
  if (route === 'query' && method === 'GET') {
    const found = FIND.exec(url.searchParams.get('q') || '');
    if (!found) return sendJson(res, 400, { error: '연습용 조회문을 확인해 줘.' });
    const [, kind, name, key] = found;
    const records = [...crm[kind].values()]
      .filter((row) => (name && row.Name === name) || (key && row.ExternalKey === key))
      .map(({ Id, Name, ExternalKey }) => ({ Id, Name, ExternalKey }));
    return sendJson(res, 200, { records });
  }

  const [, kind, id, notes] = /^objects\/(Project|Voc)(?:\/([0-9]+)(\/notes)?)?$/.exec(route) || [];
  if (!kind) return missing(res);
  const rows = crm[kind];
  const row = id && rows.get(id);
  if (row && !notes && method === 'GET') return sendJson(res, 200, row);
  if (row && notes && method === 'POST') {
    const body = await readJsonBody(req);
    if (typeof body?.text !== 'string' || !body.text.trim()) {
      return sendJson(res, 400, { error: '덧붙일 글을 적어 줘.' });
    }
    row.Notes.push(body.text);
    return res.writeHead(204).end();
  }

  const create = !id && method === 'POST';
  if (!create && !(row && !notes && method === 'PATCH')) return missing(res);
  const body = await readJsonBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !FIELDS.includes(key)) ||
      ((create || Object.hasOwn(body, 'Name')) && (typeof body.Name !== 'string' || !body.Name.trim()))) {
    return sendJson(res, 400, { error: '기록에 적을 칸과 이름을 확인해 줘.' });
  }
  if (create) {
    const Id = String(rows.size + 1);
    rows.set(Id, { Id, ...body, Notes: [] });
    return sendJson(res, 201, { id: Id });
  }
  Object.assign(row, body);
  return res.writeHead(204).end();
}

module.exports = { answerCrm };
