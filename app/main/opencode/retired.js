'use strict';

const KEEP = 200;

function trackRetired() {
  const stale = new Set();
  const inherited = new Set();
  const failedRemoves = new Map();
  function drop(id) {
    stale.delete(id);
    inherited.delete(id);
    failedRemoves.delete(id);
  }
  function retire(id, old = false) {
    stale.add(id);
    if (old) inherited.add(id);
    if (stale.size > KEEP) drop(stale.values().next().value);
  }
  function failed(id) {
    if (stale.has(id)) failedRemoves.set(id, (failedRemoves.get(id) || 0) + 1);
  }
  return { stale, inherited, failedRemoves, retire, drop, failed };
}

module.exports = { trackRetired, KEEP };
