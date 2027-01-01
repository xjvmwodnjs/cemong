'use strict';

const fs = require('node:fs');
const path = require('node:path');
const core = require('../../release-notes.json');
const { sitePath } = require('../site');
const { PREV_SUFFIX } = require('../install');
const { readJson } = require('./service');

const KEY = 'update.news';
const VERSION = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/;
const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const line = (s, limit) => typeof s === 'string' && s.trim().length > 0 && s.length <= limit;
function goodDate(s) {
  return typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    new Date(s).toJSON()?.slice(0, 10) === s;
}

function readSiteNews(file = sitePath('news.json')) {
  const items = [], problems = [];
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code !== 'ENOENT') problems.push('팀에서 더한 소식을 읽지 못했어. 담당자에게 site/news.json을 확인해 달라고 해 줘.');
    return { items, problems };
  }
  if (!Array.isArray(raw)) return { items, problems: ['site/news.json에는 판별 소식을 목록으로 적어 줘.'] };

  const ids = new Set();
  raw.forEach((entry, index) => {
    const where = `site/news.json의 ${index + 1}번째 소식`;
    if (typeof entry?.version !== 'string' || !VERSION.test(entry.version) || !goodDate(entry.date) || !Array.isArray(entry.items) || !entry.items.length) {
      problems.push(`${where}: 판 번호, 날짜, 바뀐 일을 확인해 줘.`);
      return;
    }
    const id = `site:${entry.version}:${entry.date}`;
    if (ids.has(id)) { problems.push(`${where}: 같은 판 번호와 날짜가 이미 있어.`); return; }
    const notes = [];
    entry.items.forEach((item, at) => {
      if (!line(item?.text, 500) || (item.ask !== undefined && !line(item.ask, 300))) {
        problems.push(`${where}: ${at + 1}번째 바뀐 일과 해 볼 말을 확인해 줘.`);
        return;
      }
      notes.push({ text: item.text.trim(), ...(item.ask ? { ask: item.ask.trim() } : {}) });
    });
    if (notes.length) { ids.add(id); items.push({ id, version: entry.version, date: entry.date, items: notes, site: true }); }
  });
  return { items, problems };
}

function hadProfile(dir) {
  return ['cemong.db', 'settings.json'].some((name) => fs.existsSync(path.join(dir, name)));
}

function installedPrevious(exe) {
  return readJson(path.join(path.dirname(exe) + PREV_SUFFIX, 'manifest.json'))?.version;
}

function createReleaseNews({ kv, version, existing, previous, site = readSiteNews() }) {
  const releases = [...core.map((r) => ({ ...r, id: `core:${r.version}` })), ...site.items]
    .filter((r) => compare(r.version, version) <= 0)
    .sort((a, b) => compare(b.version, a.version) || b.date.localeCompare(a.date));
  const saved = kv.get(KEY);
  const baseline = existing ? (typeof previous === 'string' && VERSION.test(previous) && compare(previous, version) <= 0 ? previous : '0.0.0') : version;
  const state = saved || {
    baseline,
    seen: releases.filter((r) => r.site && (!existing || compare(r.version, baseline) < 0)).map((r) => r.id)
  };
  if (!saved) kv.set(KEY, state);
  const unread = (r) => (r.site || compare(r.version, state.baseline) > 0) && !state.seen.includes(r.id);
  return {
    list(auto) {
      const pending = releases.filter(unread);
      return {
        ok: true, releases: auto ? pending : releases, unread: pending.map((r) => r.id),
        problems: site.problems
      };
    },
    seen(ids) {
      if (!Array.isArray(ids)) return;
      const shown = new Set(ids);
      const read = releases.filter((r) => unread(r) && shown.has(r.id));
      if (read.length) {
        const seen = state.seen.concat(read.map((r) => r.id));
        kv.set(KEY, { ...state, seen });
        state.seen = seen;
      }
    }
  };
}

function registerReleaseNewsIpc(on, { news, features, windows }) {
  on('update:news', ({ auto, withFeatures }) => {
    const result = news.list(auto === true);
    const briefs = withFeatures === true && (!auto || result.releases.length)
      ? features.news().filter((n) => !auto || !n.seen).map(({ id, label, text, at, seen }) => ({ id, label, text, at, seen }))
      : [];
    return { ...result, features: briefs };
  });
  on('update:newsSeen', (ids) => news.seen(ids));
  on('update:tryNote', (text) => {
    if (line(text, 300)) windows.openWith('chat', 'chat:prefill', { text });
  });
}

module.exports = { createReleaseNews, hadProfile, installedPrevious, readSiteNews, registerReleaseNewsIpc };
