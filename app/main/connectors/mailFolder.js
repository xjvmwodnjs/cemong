'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { mailExtensions } = require('../ingest/text');
const { tag } = require('../privacy/clean');

const ageLimit = 14 * 24 * 60 * 60 * 1000;
const pollLimit = 50;

// 사용자가 폴더를 골랐을 때만 읽기를 켠다.
function isConfigured(config) {
  return typeof config?.mail?.folder === 'string' && Boolean(config.mail.folder.trim());
}

// 디렉터리 링크를 따라가지 않고 확인된 한 단계의 하위 폴더까지만 훑는다.
async function collect(root, directory, extensions, cutoff, store, signal, candidates, result) {
  if (signal?.aborted) return;
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || path.relative(directory, await fs.realpath(directory))) return;
  if (signal?.aborted) return;
  const entries = await fs.opendir(directory);
  for await (const entry of entries) {
    if (signal?.aborted) break;
    if (entry.isSymbolicLink()) continue;
    const full = path.join(directory, entry.name);
    try {
      if (entry.isDirectory() && directory === root) {
        await collect(root, full, extensions, cutoff, store, signal, candidates, result);
      }
      if (!entry.isFile() || !extensions.has(path.extname(entry.name).toLowerCase())) continue;
      const file = await fs.lstat(full);
      if (!file.isFile() || file.mtimeMs < cutoff) continue;
      const key = 'mailFolder:' + tag(full); // 파일 이름에는 제목과 사람 이름이 들어 있다
      const seen = store.kv.get(key);
      if (seen?.mtimeMs === file.mtimeMs && seen.size === file.size) {
        result.skipped += 1;
        continue;
      }
      candidates.push({ full, key, file });
    } catch {
      if (!signal?.aborted) result.errors.push('메일 파일을 확인할 수 없어. 폴더의 읽기 권한과 파일 상태를 확인해 줘.');
    }
  }
}

// 확인한 파일만 읽고 성공하거나 중복인 파일의 상태를 다음 확인까지 기억한다.
async function poll({ config, store, feeder, signal }) {
  const result = { added: [], skipped: 0, errors: [] };
  if (!isConfigured(config) || signal?.aborted) return result;
  const extensions = mailExtensions(config.mail.extensions);
  const candidates = [];
  let root;
  try {
    const selected = path.resolve(config.mail.folder);
    if (!(await fs.lstat(selected)).isDirectory()) throw new Error('메일 폴더 경로가 맞지 않아.');
    root = await fs.realpath(selected);
    await collect(root, root, extensions, Date.now() - ageLimit, store, signal, candidates, result);
  } catch {
    if (!signal?.aborted) result.errors.push('메일 폴더를 읽을 수 없어. 폴더를 다시 선택하거나 읽기 권한을 확인해 줘.');
  }
  candidates.sort((a, b) => b.file.mtimeMs - a.file.mtimeMs || a.full.localeCompare(b.full));
  for (const { full, key, file } of candidates.slice(0, pollLimit)) {
    if (signal?.aborted) break;
    try {
      const saved = await feeder.addFile(full, { root, expected: file, signal, extensions: [...extensions] });
      if (!saved.ok && !saved.private) {
        if (!signal?.aborted) result.errors.push(saved.error);
        continue;
      }
      store.kv.set(key, { mtimeMs: file.mtimeMs, size: file.size });
      if (saved.private || saved.duplicate) result.skipped += 1;
      else result.added.push(saved.feed);
    } catch {
      if (!signal?.aborted) result.errors.push('메일을 저장할 수 없어. 파일 상태를 확인하고 다시 읽어 줘.');
    }
  }
  return result;
}

module.exports = {
  id: 'mailFolder',
  label: '메일 폴더',
  description: '고른 폴더에서 최근 메일 파일을 읽어.',
  isConfigured,
  poll,
};
