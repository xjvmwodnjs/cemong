'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sitePath } = require('../site');

// 연결 하나가 로드에 실패해도 나머지를 사용할 수 있게 따로 기록한다.
function loadConnectors(dirs = [__dirname, sitePath('connectors')]) {
  const connectors = [];
  const errors = [];
  const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).map((entry) => ({ entry, dir })); } catch { return []; } }; // 사내 폴더는 없을 수 있다
  for (const { entry, dir } of dirs.flatMap(list)) {
    if (!entry.isFile() || entry.name.startsWith('_') || entry.name === 'index.js'
      || !entry.name.endsWith('.js')) continue;
    try {
      const connector = require(path.join(dir, entry.name));
      if (!connector.id || typeof connector.isConfigured !== 'function' || typeof connector.poll !== 'function') {
        throw new Error('연결 형식이 맞지 않아.');
      }
      connectors.push(connector);
    } catch {
      errors.push('연결 모듈을 열 수 없어. 연결 구성을 확인해 줘.');
    }
  }
  return { connectors, errors };
}

// 같은 설정 읽기를 공유하되 연결마다 실패를 따로 처리한다.
// sync는 사내 연결의 자동 수집(app/main/sync). 메일 폴더와 따로 자기 간격으로 돈다.
function createConnectors({ store, feeder, getConfig, sync = null, dirs }) {
  const { connectors, errors } = loadConnectors(dirs);

  // 화면에서 쓸 연결 정보만 반환한다.
  function list() {
    const config = getConfig();
    return connectors.map(({ id, label, description, isConfigured }) => {
      let configured = false;
      try {
        configured = Boolean(isConfigured(config));
      } catch {
        // 설정을 확인할 수 없는 연결도 목록에서 확인할 수 있게 한다.
      }
      return { id, label, description, configured };
    });
  }

  // 취소하거나 실패한 연결이 있어도 이미 수집한 결과는 남긴다.
  async function pollAll({ signal, folders = true } = {}) {
    const result = { added: [], skipped: 0, errors: [...errors] };
    if (signal?.aborted) return result;
    const config = getConfig();
    for (const connector of folders ? connectors : []) {
      if (signal?.aborted) break;
      try {
        if (!connector.isConfigured(config)) continue;
        const polled = await connector.poll({ config, store, feeder, signal });
        result.added = result.added.concat(polled.added);
        result.skipped += polled.skipped;
        result.errors = result.errors.concat(polled.errors);
      } catch {
        if (!signal?.aborted) result.errors.push(connector.label + ' 연결에 실패했어. 설정을 확인하고 다시 읽어 줘.');
      }
    }
    if (sync && !signal?.aborted) {
      const synced = await sync.poll({ signal });
      result.added = result.added.concat(synced.added);
      result.errors = result.errors.concat(synced.errors);
    }
    return result;
  }

  return { list, pollAll, syncDue: (d) => Boolean(sync?.due(d)) };
}

module.exports = { createConnectors };
