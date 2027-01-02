'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const TOP = /^(?:Crashpad$|BrowserMetrics)/i;
const DEFAULT = /^(?:Cache$|Visited Links$|Sessions$|History|Top Sites|Favicons|Shortcuts|Web Data|Login Data|Network Action Predictor|Media History)/i;
const WORKER = /^(?:CacheStorage|ScriptCache)$/i;
const remove = (at) => fs.rm(at, { force: true, recursive: true }).catch(() => {});
const directory = async (at) => (await fs.lstat(at).catch(() => null))?.isDirectory() === true;

async function removeMatching(at, names) {
  if (!(await directory(at))) return;
  const entries = await fs.readdir(at).catch(() => []);
  await Promise.all(entries.filter((name) => names.test(name)).map((name) => remove(path.join(at, name))));
}

async function scrubProfile(dir) {
  // web 또는 브라우저 폴더가 junction이면 그 아래를 열지 않는다.
  if (!(await directory(path.dirname(dir))) || !(await directory(dir))) return;
  const profile = path.join(dir, 'Default');
  await Promise.all([
    removeMatching(dir, TOP),
    removeMatching(profile, DEFAULT),
    directory(profile).then((ok) => ok && removeMatching(path.join(profile, 'Service Worker'), WORKER))
  ]);
}

const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
async function preferences(dir) {
  const profile = path.join(dir, 'Default');
  if (!(await directory(path.dirname(dir)))) return;
  await fs.mkdir(dir, { recursive: true });
  if (!(await directory(dir))) return;
  await fs.mkdir(profile, { recursive: true });
  if (!(await directory(profile))) return;
  const file = path.join(profile, 'Preferences');
  const stat = await fs.lstat(file).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) return;
  const prefs = stat ? JSON.parse(await fs.readFile(file, 'utf8')) : {};
  if (!object(prefs) || ['profile', 'autofill'].some((key) => key in prefs && !object(prefs[key]))) return;
  prefs.credentials_enable_service = false;
  prefs.profile = { ...prefs.profile, password_manager_enabled: false };
  prefs.autofill = { ...prefs.autofill, profile_enabled: false, credit_card_enabled: false };
  await fs.writeFile(file, JSON.stringify(prefs), { flag: stat ? 'w' : 'wx' });
}

async function prepareProfile(dir) {
  await fs.mkdir(path.dirname(dir), { recursive: true }).catch(() => {});
  await Promise.all([scrubProfile(dir), preferences(dir).catch(() => {})]);
}

module.exports = { prepareProfile, scrubProfile };
