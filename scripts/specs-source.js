'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const json = (file) => JSON.parse(source(file).replace(/^\uFEFF/, ''));
const sorted = (values) => [...new Set(values)].sort();
const captures = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);

function files(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = dir ? dir + '/' + entry.name : entry.name;
    if (entry.isDirectory()) return files(file);
    return entry.isFile() ? [file] : [];
  }).sort();
}

function find(file, pattern) {
  const match = source(file).match(pattern);
  if (!match) throw new Error(file + '에서 ' + pattern + ' 부분을 찾지 못했어. 규격 생성 코드를 확인해 줘.');
  return match[1];
}

function anchors(file, values) {
  const text = source(file);
  for (const value of values) {
    if (!text.includes(value)) throw new Error(file + '에서 ' + value + ' 부분을 찾지 못했어. 규격의 표를 확인해 줘.');
  }
}

function revisions(...paths) {
  return Object.fromEntries(paths.map((file) => [file, createHash('sha256').update(source(file)).digest('hex')]));
}

module.exports = { root, source, json, sorted, captures, files, find, anchors, revisions };
