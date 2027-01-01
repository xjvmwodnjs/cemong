'use strict';
const { crc32, deflateRawSync } = require('node:zlib');
const { openZip } = require('../ingest/zip');
const { decodeBytes } = require('../ingest/mime');

function xmlEncoding(bytes) {
  if (!bytes) return '';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  return '';
}
function xmlText(zip, name) {
  const bytes = zip.bytes(name);
  const encoding = xmlEncoding(bytes);
  return encoding ? new TextDecoder(encoding).decode(bytes) : bytes ? decodeBytes(bytes) : '';
}
function encodeXml(value, encoding) {
  if (encoding.startsWith('utf-16')) {
    const bytes = Buffer.from('\ufeff' + value, 'utf16le');
    return encoding === 'utf-16be' ? bytes.swap16() : bytes;
  }
  return encoding ? '\ufeff' + value : value;
}
function record(name, value, now) {
  const key = Buffer.from(name), plain = Buffer.from(value);
  const method = name === 'mimetype' ? 0 : 8;
  const data = method ? deflateRawSync(plain) : plain;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x800, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE((now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1), 10);
  local.writeUInt16LE(((Math.max(1980, Math.min(2107, now.getUTCFullYear())) - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate(), 12);
  local.writeUInt32LE(crc32(plain), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(plain.length, 22);
  local.writeUInt16LE(key.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(20, 4);
  local.copy(central, 6, 4, 30);
  return { payload: Buffer.concat([local, key, data]), central: Buffer.concat([central, key]) };
}

function assemble(records, comment = Buffer.alloc(0)) {
  if (records.length > 10000) throw new Error('ZIP 항목이 너무 많아.');
  const locals = [], directory = [];
  let offset = 0, length = 0;
  for (const entry of records) {
    const central = Buffer.from(entry.central);
    central.writeUInt32LE(offset, 42);
    offset += entry.payload.length;
    length += central.length;
    locals.push(entry.payload);
    directory.push(central);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(records.length, 8);
  end.writeUInt16LE(records.length, 10);
  end.writeUInt32LE(length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, ...directory, end, comment]);
}

function writeZip(parts, now = new Date()) {
  return assemble(Object.entries(parts).map(([name, value]) => record(name, value, now)));
}

function editableZip(buffer) {
  const zip = openZip(buffer);
  let e = buffer.length - 22;
  while (buffer.readUInt32LE(e) !== 0x06054b50 || e + 22 + buffer.readUInt16LE(e + 20) !== buffer.length) e -= 1;
  const start = buffer.readUInt32LE(e + 16);
  let at = start;
  const entries = zip.names.map((name) => {
    const end = at + 46 + buffer.readUInt16LE(at + 28) + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    const central = buffer.subarray(at, end);
    at = end;
    return { name, central, offset: central.readUInt32LE(42) };
  });
  const physical = [...entries].sort((a, b) => a.offset - b.offset);
  physical.forEach((entry, i) => {
    const { offset, central } = entry;
    const next = physical[i + 1]?.offset ?? start;
    if (offset + 30 > next || buffer.readUInt32LE(offset) !== 0x04034b50 ||
        offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28) + central.readUInt32LE(20) > next) {
      throw new Error('ZIP 항목이 깨졌어.');
    }
    entry.payload = buffer.subarray(offset, next);
  });
  const pending = new Map(), now = new Date(), original = new Set(zip.names);
  return {
    ...zip,
    text: (name) => pending.has(name) ? pending.get(name) ?? '' : xmlText(zip, name),
    has: (name) => pending.has(name) ? pending.get(name) !== null : zip.has(name),
    set(name, value) {
      if (value === (pending.has(name) ? pending.get(name) : zip.has(name) ? xmlText(zip, name) : null)) return;
      pending.set(name, value);
      if (value === null) this.names = this.names.filter((n) => n !== name);
      else if (!this.names.includes(name)) this.names.push(name);
    },
    finish() {
      if (!pending.size) return buffer;
      const records = [];
      for (const entry of entries) {
        if (!pending.has(entry.name)) records.push(entry);
        else if (pending.get(entry.name) !== null) records.push(record(entry.name,
          encodeXml(pending.get(entry.name), xmlEncoding(zip.bytes(entry.name))), now));
      }
      for (const [name, value] of pending) if (value !== null && !original.has(name)) records.push(record(name, value, now));
      return assemble(records, buffer.subarray(e + 22));
    }
  };
}
module.exports = { writeZip, editableZip, xmlText };
