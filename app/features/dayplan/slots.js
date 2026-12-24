'use strict';

const DAY_END_MIN = 18 * 60;
const LUNCH_START = 12 * 60;
const LUNCH_END = 13 * 60;
const SLOT_MIN = 60;
const STEP_MIN = 30;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatTime(totalMin) {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

function ceilStep(min, step = STEP_MIN) {
  return Math.ceil(min / step) * step;
}

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!sorted.length) return [];
  const merged = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [s, e] = sorted[i];
    const last = merged[merged.length - 1];
    if (s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

function buildBlocked(events, dayStartMs) {
  const raw = [[LUNCH_START, LUNCH_END]];
  for (const ev of events || []) {
    if (!ev?.start) continue;
    const s = new Date(ev.start);
    if (Number.isNaN(s.getTime())) continue;
    const startMin = Math.floor((s.getTime() - dayStartMs) / 60000);
    let endMin = startMin + 60;
    if (ev.end) {
      const e = new Date(ev.end);
      if (!Number.isNaN(e.getTime()) && e.getTime() > s.getTime()) {
        endMin = Math.ceil((e.getTime() - dayStartMs) / 60000);
      }
    }
    if (endMin <= 0 || startMin >= 24 * 60) continue;
    raw.push([Math.max(0, startMin), Math.min(24 * 60, endMin)]);
  }
  return mergeIntervals(raw);
}

function findSlots({ now, events = [], count = 6, endMin = DAY_END_MIN, slotMin = SLOT_MIN }) {
  if (!now || count <= 0) return [];
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayStartMs = dayStart.getTime();
  const nowMin = now.getHours() * 60 + now.getMinutes() + (now.getSeconds() > 0 ? 1 : 0);
  const blocked = buildBlocked(events, dayStartMs);
  const times = [];
  let cursor = ceilStep(nowMin);
  while (cursor + slotMin <= endMin && times.length < count) {
    const hit = blocked.find(([s, e]) => cursor < e && cursor + slotMin > s);
    if (hit) {
      cursor = Math.max(cursor + STEP_MIN, ceilStep(hit[1]));
      continue;
    }
    times.push(formatTime(cursor));
    cursor += slotMin;
  }
  return times;
}

function rankTodos(todos, todayKey, keyOf, limit = 6) {
  const rankOf = (t) => {
    const k = t.due ? keyOf(t.due) : '';
    if (k && k < todayKey) return 0;
    if (k && k === todayKey) return 1;
    if (!k) return 2;
    return 3;
  };
  return [...(todos || [])]
    .sort((a, b) => {
      const ra = rankOf(a);
      const rb = rankOf(b);
      if (ra !== rb) return ra - rb;
      if (a.due && b.due && a.due !== b.due) return String(a.due).localeCompare(String(b.due));
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    })
    .slice(0, limit);
}

function planDay({ now, todayKey, keyOf, todos = [], events = [], limit = 6 }) {
  const picked = rankTodos(todos, todayKey, keyOf, limit);
  const times = findSlots({ now, events, count: picked.length });
  const slots = times.map((time, i) => ({
    time,
    todo: picked[i].id,
    title: picked[i].title
  }));
  return { slots, leftover: Math.max(0, picked.length - slots.length) };
}

module.exports = { formatTime, mergeIntervals, buildBlocked, findSlots, rankTodos, planDay };
