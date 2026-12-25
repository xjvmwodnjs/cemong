'use strict';
// 아웃룩 메일(.msg). 아웃룩에서 끌어다 저장하면 이 모양이다. 메일(eml)과 같은 칸을 돌려준다.
const { htmlToText, decodeBytes } = require('./mime');
const { rtfText, unpackRtf } = require('./rtf');

function msg(files, at = '') {
  const raw = (id, type) => files.read(`${at}__substg1.0_${id}${type}`);
  const text = (id) => { const w = raw(id, '001F'); if (w) return w.toString('utf16le').replace(/\0+$/, ''); const a = raw(id, '001E'); return a ? decodeBytes(a).replace(/\0+$/, '') : ''; };
  // 바뀌지 않는 길이의 값(날짜 등)은 한 파일에 줄지어 있다. 머리글의 길이는 겉 메일과 속 메일이 다르다.
  const table = files.read(`${at}__properties_version1.0`) || Buffer.alloc(0); let date = '';
  for (let p = at ? 24 : 32; p + 16 <= table.length; p += 16) if ([0x00390040, 0x0e060040].includes(table.readUInt32LE(p))) { const ms = Number(table.readBigUInt64LE(p + 8) / 10000n) - 11644473600000; if (ms > 0 && (!date || table.readUInt32LE(p) === 0x00390040)) date = new Date(ms).toISOString(); }
  let body = text('1000'); if (!body.trim()) { const html = raw('1013', '0102'); body = html ? htmlToText(decodeBytes(html, /charset=["']?([\w-]+)/i.exec(html.toString('latin1', 0, 2000))?.[1])) : text('1013') ? htmlToText(text('1013')) : ''; }
  if (!body.trim() && raw('1009', '0102')) body = rtfText(unpackRtf(raw('1009', '0102')));
  const attachments = files.folders.filter((f) => f.startsWith(`${at}__attach_version1.0_`) && !f.slice(at.length).includes('/')).map((f) => {
    const get = (id, type) => files.read(`${f}/__substg1.0_${id}${type}`); const name = (get('3707', '001F') || get('3704', '001F') || get('3001', '001F'))?.toString('utf16le').replace(/\0+$/, '') || (get('3707', '001E') || get('3704', '001E') ? decodeBytes(get('3707', '001E') || get('3704', '001E')).replace(/\0+$/, '') : '');
    const bytes = get('3701', '0102'); const inner = `${f}/__substg1.0_3701000D/`; const mail = files.folders.includes(inner.slice(0, -1)) ? () => msg(files, inner) : null;
    return { name: name || (mail ? '전달한 메일' : '첨부파일'), size: bytes?.length || 0, bytes: bytes ? () => bytes : null, mail };
  });
  const sender = text('0C1A') || text('0042'); const address = text('5D01') || (/@/.test(text('0C1F')) ? text('0C1F') : '');
  return { subject: text('0037'), from: [sender, address && `<${address}>`].filter(Boolean).join(' '), to: text('0E04'), cc: text('0E03'), date, text: body.trim(), attachments };
}
const isMsg = (files) => files.has('__properties_version1.0');
module.exports = { msg, isMsg };
